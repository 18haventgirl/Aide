"""Opt-in live, synthetic chat smoke test. Uses provider credits. Never run in CI.

No credentials on the command line. No user database, external search or
medical questions. Only stage names, counts and timing are printed.
"""
from __future__ import annotations

import argparse
import asyncio
import json
import logging
import os
from pathlib import Path
import secrets
import subprocess
import sys
import tempfile
import time
from unittest.mock import patch

import httpx
from websockets.asyncio.client import connect

from assistant import BACKEND, configure, options, profile_key, target_from, text_model_from
from smoke_agents import browser_roundtrip, serving


class TestFailure(Exception):
    """Only hardcoded, non-sensitive stage labels are allowed here."""


def require(predicate, stage):
    if not predicate:
        raise TestFailure(stage)


async def read_event(ws):
    event = json.loads(await asyncio.wait_for(ws.recv(), 110))
    if event.get("type") in ("error", "auth_error"):
        raise TestFailure("socket auth")
    return event


async def turn(ws, prompt, stage, cid=None, *, cancel=False, memories=None):
    metadata = {"mode": "general"} if memories is None else {"mode": "text", "memories": memories}
    if cid:
        metadata["conversation_id"] = cid
    started, first, parts = time.monotonic(), None, []
    await ws.send(json.dumps({"type": "chat", "content": prompt, "metadata": metadata}))
    while True:
        event = await read_event(ws)
        msg = event.get("content", {})
        if event["type"] == "ai_error":
            if cancel and "停止" in msg.get("error", ""):
                print("PASS cancel acknowledged", flush=True)
                return
            problem = msg.get("error", "")
            labels = {
                "权限": "authentication", "额度": "quota", "频繁": "rate-limit",
                "连接": "connection", "配置": "request", "繁忙": "provider-unavailable", "超时": "timeout",
            }
            kind = next((v for k, v in labels.items() if k in problem), "SDK or provider failure")
            raise TestFailure(stage + " " + kind)
        if event["type"] != "ai_response":
            continue
        kind = msg.get("type")
        if kind == "started" and cancel:
            await ws.send(json.dumps({"type": "cancel_chat", "content": ""}))
        if kind == "text_delta":
            require("raw_response" not in msg and "context" not in msg, "delta exposure")
            first = first or time.monotonic() - started
            parts.append(msg["delta"])
        if kind == "completion":
            require(not cancel, "unexpected completion after cancel")
            result = msg["final_response"]
            require(not result.get("is_error") and result.get("messages"), stage + " empty")
            require(not cid or result["conversation_id"] == cid, stage + " conversation changed")
            full = "".join(m["content"] for m in result["messages"])
            require(parts and "".join(parts).strip() == full.strip(), stage + " delta mismatch")
            print(f"TEST {stage} events={len(parts)} first={first:.2f}s total={time.monotonic()-started:.2f}s", flush=True)
            return result, full


async def exercise(base, service, profile):
    user, password = "isolated-live-check", secrets.token_urlsafe(24)
    service.create_account(user, password)
    marker = "纸鸢" + secrets.token_hex(3)
    async with httpx.AsyncClient(base_url=base, trust_env=False) as http:
        login = await http.post("/api/auth/login", json={"username": user, "password": password},
                                headers={"Origin": base, "X-Aide-Session": "cookie"})
        login.raise_for_status()
        data = login.json()["data"]
        require("access_token" not in data, "cookie login")
        uid = data["user_info"]["user_id"]
        caps = (await http.get("/api/capabilities")).json()
        require(caps.get("chatTarget") == profile.describe() and caps["parser"] == "local", "target")
        headers = {"Cookie": "aide_session=" + http.cookies["aide_session"]}

        def socket():
            return connect(base.replace("http:", "ws:") + "/ws", origin=base, additional_headers=headers, proxy=None)

        async with socket() as ws:
            require((await read_event(ws))["type"] == "connect", "welcome")
            first, text = await turn(ws, f"请只回复“收到{marker}”，这是本轮聊天的代号，无需保存笔记或使用工具。", "stream")
            require(marker in text and not first["events"], "first marker or unexpected tool")
            cid = first["conversation_id"]
        async with socket() as ws:
            require((await read_event(ws))["type"] == "connect", "reconnect")
            _, text = await turn(ws, "刚才的代号是什么？只回复原代号，不调用工具。", "context", cid)
            require(marker in text, "reconnect lost context")
            messages = (await http.get(f"/api/conversations/{cid}/messages")).json()["data"]
            require(len(messages) == 4 and sum(marker in item["content"] for item in messages) == 3,
                    "persisted history")
            print("PASS restored context and four committed messages", flush=True)
            await turn(ws, "请写一段关于星空的短文。", "cancel", cid, cancel=True)
            _, text = await turn(ws, "当前任务只需回复四个汉字「继续成功」，无需重复此前的聊天代号。", "resubmit", cid)
            require("继续成功" in text and "星空" not in text and len(text) < 35, "resubmit content")
            saved = (await http.get(f"/api/conversations/{cid}/messages")).json()["data"]
            require(len(saved) == 7, "cancelled reply must not be committed")
            print("PASS no partial reply persisted", flush=True)
            note = "彩纸" + secrets.token_hex(3)
            result, _ = await turn(ws, f"请立即调用个人助手的笔记工具，新建一条笔记。标题是“折纸练习”，正文只有“{note}”。保存一次即可，不要创建待办。请用一句中文确认。", "tool")
            events = result["events"]
            require({"tool_call", "tool_output"} <= {e["type"] for e in events}, "missing tool invocation")
            require(result["current_agent"] == "Personal Assistant Agent", "wrong agent")
            require(len(result["record_links"]) == 1, "missing link")
            require(any(e["content"] == "personal_save" for e in events), "missing save")
            require(result.get("write_receipts") == ["note_saved"], "missing save confirmation")
            require(note not in str(events), "tool data exposure")
            notes = await http.get(f"/api/notes/{uid}")
            notes.raise_for_status()
            require(notes.text.count(note) == 1, "note not saved exactly once")
            print("PASS scoped SDK tool invocation and one verified owner-scoped note", flush=True)
            require((await http.post("/api/auth/logout")).status_code == 200, "logout")
            require((await http.get("/api/auth/me")).status_code == 401, "revocation")
    print("PASS live chat workflow", flush=True)


def draft_failure(response):
    """Report a finite error category, never user input, model output or the response body."""
    try:
        code = response.json().get("code")
    except (ValueError, AttributeError):
        return "unexpected_response"
    known = ("record_shape", "plan_json", "plan_shape", "plan_duration", "note_size", "provider_stream",
             "provider_limit", "provider_status", "provider_size", "provider_timeout", "provider_network")
    return code if code in known else "rejected"


async def personal_journey(base, service, profile):
    """Three synthetic, tool-free calls. All writes go to a disposable account."""
    username, password = "isolated-planning-test", secrets.token_urlsafe(24)
    service.create_account(username, password)
    headers = {"Origin": base, "X-Aide-Session": "cookie"}
    async with httpx.AsyncClient(base_url=base, headers=headers, timeout=100, trust_env=False) as http:
        login = await http.post("/api/auth/login", json={"username": username, "password": password})
        login.raise_for_status()
        uid = login.json()["data"]["user_info"]["user_id"]
        caps = (await http.get("/api/capabilities")).json()
        target = caps.get("textChatTarget")
        require(target and caps.get("chatTarget") == profile.describe(), "text target")
        root = "/api/assistant"
        marker = "星帆" + secrets.token_hex(3)
        saved = await http.post(root + "/memories", json={
            "category": "context", "body": "我正在筹备分享，项目代号是" + marker + "。我喜欢先写提纲。",
            "version": 0, "enabled": True, "pinned": False, "source": "manual",
        })
        saved.raise_for_status()
        refs = [{key: saved.json()[key] for key in ("key", "version")}]
        async with connect(base.replace("http:", "ws:") + "/ws", origin=base, proxy=None,
                           additional_headers={"Cookie": "aide_session=" + http.cookies["aide_session"]}) as ws:
            require((await read_event(ws))["type"] == "connect", "personal welcome")
            response, answer = await turn(ws, "只用我选择的背景信息回答，我的项目代号是什么？只输出代号。",
                                          "personal-memory", memories=refs)
            require(marker.lower() in answer.lower() and not response.get("write_receipts"), "selected memory")

        prompt = {"goal": "为同学准备一场五分钟的项目分享，拆成三个步骤，先准备提纲。",
                  "minutes": 45, "target_revision": target["revision"]}
        async def compose(purpose, **fields):
            start = time.monotonic()
            res = await http.post(root + "/compose", json={**prompt, "purpose": purpose, **fields})
            print(f"TEST personal-{purpose} http={res.status_code} total={time.monotonic()-start:.2f}s", flush=True)
            if res.status_code != 200:
                raise TestFailure(f"{purpose} {draft_failure(res)}")
            return res.json()

        draft = await compose("plan", memories=refs)
        require(2 <= len(draft["steps"]) <= 7, "step count")
        account = (await http.get(root)).json()
        require(not account["plans"] and not account["standalone"], "premature plan write")
        spec = {**draft, "source": "ai", "goal": prompt["goal"],
                "schedule": {"start": account["now"][:10], "minutes": 45, "clock": "19:00", "weekdays": False}}
        preview = await http.post(root + "/preview", json=spec)
        preview.raise_for_status()
        route = root + "/plans/" + secrets.token_hex(16)
        commit = {"plan": spec, "version": 0, "preview": preview.json()["preview"], "activate": True}
        plan = (await http.put(route, json=commit)).json()
        repeated = (await http.put(route, json=commit)).json()
        require(plan["steps"] == repeated["steps"], "write replay")
        step = plan["steps"][0]
        note = await compose("note", step=draft["steps"][0], memories=[])
        require(bool(note["body"].strip()), "empty note")
        require(not (await http.get(f"/api/notes/{uid}")).json()["data"]["data"], "premature note")
        receipt = (await http.post(route + "/steps/0", json={
            "version": plan["version"], "task_stamp": step["task_stamp"], "operation": "deliver",
            "title": step["title"], "body": note["body"],
        })).json()
        notes = (await http.get(f"/api/notes/{uid}")).json()["data"]["data"]
        todos = (await http.get(f"/api/todos/{uid}")).json()["data"]
        require(receipt["done"] == 1 and len(notes) == 1 and notes[0]["content"] == note["body"], "approved note")
        require(len(todos) == len(draft["steps"]) and sum(bool(t["completed"]) for t in todos) == 1, "approved steps")
        await http.post("/api/auth/logout")
        print(f"PASS live personal workflow steps={len(todos)} completed=1 notes=1", flush=True)


async def record_journey(base, service, profile, budget):
    """Three private chat commands, then one separate, opt-in AI drafting request."""
    from datetime import timedelta
    from service.services.health_time import china_local_datetime

    username, password = "isolated-record-check", secrets.token_urlsafe(24)
    service.create_account(username, password)
    root = "/api/assistant"
    marker = "帆船" + secrets.token_hex(3)
    headers = {"Origin": base, "X-Aide-Session": "cookie"}
    async with httpx.AsyncClient(base_url=base, headers=headers, timeout=100, trust_env=False) as http:
        login = await http.post("/api/auth/login", json={"username": username, "password": password})
        login.raise_for_status()
        caps = (await http.get("/api/capabilities")).json()
        require(caps.get("chatTarget") == profile.describe() and caps.get("textChatTarget"), "record targets")

        async def receipt(response, kind):
            require(response.get("write_receipts") == [kind + "_saved"], "write receipt")
            require(len(response.get("record_links", [])) == 1, "link count")
            require(any(e["content"] == "personal_save" for e in response["events"]), "record tool")
            require(marker not in str(response["events"]), "private event data")
            linked = await http.get(root + "/captures/" + response["record_links"][0])
            require(linked.status_code == 200 and linked.json()["kind"] == kind, "receipt read")
            return linked.json()

        async with connect(base.replace("http:", "ws:") + "/ws", origin=base, proxy=None,
                           additional_headers={"Cookie": "aide_session=" + http.cookies["aide_session"]}) as ws:
            require((await read_event(ws))["type"] == "connect", "welcome")
            note, _ = await turn(ws, f"帮我保存一条笔记，标题为「分享会」，内容是「{marker}」", "save-note")
            require((await receipt(note, "note"))["body"] == marker, "note content")
            cid = note["conversation_id"]
            now = china_local_datetime()
            todo, _ = await turn(ws, f"创建待办：明天下午三点检查{marker}，优先级高", "create-todo", cid)
            row = await receipt(todo, "todo")
            days = {(date + timedelta(days=1)).date().isoformat() for date in (now, china_local_datetime())}
            require(row["due_at"] in {day + "T15:00:00" for day in days} and row["priority"] == "high", "todo date")
            result, _ = await turn(ws, f"查询包含「{marker}」的个人记录", "search-records", cid)
            require(not result["write_receipts"] and result["record_action"]["kind"] == "search", "read-only")
            require(any(e["content"] == "personal_search" for e in result["events"]), "search tool")
            require(budget.count == 0, "record commands called a provider")
            history = (await http.get(f"/api/conversations/{cid}/messages")).json()["data"]
            require(len(history) == 6, "record history")
            print("PASS private records, receipts and Beijing time with zero model calls", flush=True)

        draft = await http.post(root + "/compose", json={
            "goal": "整理这次小组分享。请保留代号" + marker + "，先写提纲，然后彩排。",
            "purpose": "capture-note", "target_revision": caps["textChatTarget"]["revision"]})
        if draft.status_code != 200:
            raise TestFailure("record draft " + draft_failure(draft))
        suggestion = draft.json()
        require(set(suggestion) == {"title", "body"} and marker.lower() in str(suggestion).lower(), "draft shape")
        result = (await http.post(root + "/records/search", json={"phrase": marker})).json()
        require(len(result["items"]) == 2 and {i["kind"] for i in result["items"]} == {"note", "todo"},
                "draft must not write")
        route = root + "/captures/" + secrets.token_hex(16)
        rows = [(await http.put(route, json={"kind": "note", **suggestion})).json() for _ in range(2)]
        require(rows[0]["id"] == rows[1]["id"] and rows[1]["repeated"], "idempotent approval")
        require((await http.post("/api/auth/logout")).status_code == 200, "logout")
        print("PASS one real AI draft, explicit save, safe retry", flush=True)


class ProviderBudget:
    """Protect a paid smoke run against unplanned destinations and tool loops."""
    def __init__(self, profile, limit=10):
        self.url = httpx.URL(profile.base_url + "/chat/completions")
        self.count = 0
        self.limit = limit

    async def before(self, request):
        require(request.method == "POST" and request.url == self.url, "unexpected provider destination")
        self.count += 1
        require(self.count <= self.limit, "provider request limit")

    async def after(self, response):
        print(f"STATUS request={self.count} http={response.status_code}", flush=True)

    def client(self, **kwargs):
        return httpx.AsyncClient(**kwargs, event_hooks={"request": [self.before], "response": [self.after]})


async def run(profile, browser, personal=False, records=False):
    from main import app
    from core.auth_core import auth_service
    budget = ProviderBudget(profile, limit=1 if records else 3 if personal else 2 if browser else 10)
    with patch("agent.personal_assistant_manager.AsyncClient", budget.client), \
            patch("service.services.assistant_generation._client", budget.client):
        async with serving(app) as base:
            if records:
                await asyncio.wait_for(record_journey(base, auth_service, profile, budget), timeout=140)
                require(budget.count == 1, "record request budget")
            elif personal:
                await asyncio.wait_for(personal_journey(base, auth_service, profile), timeout=305)
                require(budget.count == 3, "personal request budget")
            elif browser:
                try:
                    await browser_roundtrip(base, auth_service, "星河" + secrets.token_hex(3))
                except (subprocess.CalledProcessError, subprocess.TimeoutExpired):
                    raise TestFailure("browser roundtrip") from None
                require(1 <= budget.count <= 2, "no browser model request")
            else:
                await asyncio.wait_for(exercise(base, auth_service, profile), timeout=285)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    options(parser)
    parser.add_argument("--live", action="store_true", required=True, help="Allow real paid model calls")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--records", action="store_true", help="Verify private tools and one AI record draft")
    mode.add_argument("--personal", action="store_true", help="Test memory, planning and note drafting with three calls")
    mode.add_argument("--browser", action="store_true", help="Run one browser turn instead of the API workflow")
    args = parser.parse_args()
    try:
        profile = target_from(args)
        print(f"PROFILE {profile.origin} {profile.model}", flush=True)
        text_model = text_model_from(args) if args.browser or args.personal or args.records else ""
        if (args.personal or args.records) and not text_model:
            raise TestFailure("specify --text-model for this workflow")
        if text_model:
            print(f"PROFILE text-only {profile.origin} {text_model}", flush=True)
        key = profile_key(args, profile)
        logging.disable(logging.CRITICAL)
        with tempfile.TemporaryDirectory(prefix="aide-live-") as data:
            bundle = Path(os.environ["AIDE_SMOKE_STATIC"]) if os.getenv("AIDE_SMOKE_STATIC") else None
            configure(Path(data), profile, key, testing=True, text_model=text_model,
                      static=bundle, tool_protocol=args.tool_protocol)
            os.chdir(BACKEND)
            asyncio.run(run(profile, args.browser, args.personal, args.records))
    except TestFailure as exc:
        print("FAIL", exc, flush=True)
        return 1
    except Exception as exc:
        print("FAIL", type(exc).__name__, flush=True)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
