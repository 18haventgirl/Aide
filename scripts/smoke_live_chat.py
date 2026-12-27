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

from assistant import BACKEND, configure, options, read_key, target_from, text_model_from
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


async def turn(ws, prompt, stage, cid=None, *, cancel=False):
    metadata = {"mode": "general"}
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
            require({"handoff", "tool_call", "tool_output"} <= {e["type"] for e in events}, "missing handoff or tool")
            require(any(e["content"] == "personal_save" for e in events), "missing save")
            require(result.get("write_receipts") == ["note_saved"], "missing save confirmation")
            require(note not in str(events), "tool data exposure")
            notes = await http.get(f"/api/notes/{uid}")
            notes.raise_for_status()
            require(notes.text.count(note) == 1, "note not saved exactly once")
            print("PASS handoff and one verified owner-scoped note", flush=True)
            require((await http.post("/api/auth/logout")).status_code == 200, "logout")
            require((await http.get("/api/auth/me")).status_code == 401, "revocation")
    print("PASS live chat workflow", flush=True)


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


async def run(profile, browser):
    from main import app
    from core.auth_core import auth_service
    budget = ProviderBudget(profile, limit=2 if browser else 10)
    with patch("agent.personal_assistant_manager.AsyncClient", budget.client):
        async with serving(app) as base:
            if browser:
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
    parser.add_argument("--browser", action="store_true", help="Run one browser turn instead of the API workflow")
    args = parser.parse_args()
    try:
        profile = target_from(args)
        print(f"PROFILE {profile.origin} {profile.model}", flush=True)
        text_model = text_model_from(args) if args.browser else ""
        if text_model:
            print(f"PROFILE text-only {profile.origin} {text_model}", flush=True)
        key = read_key(args.ask_key)
        logging.disable(logging.CRITICAL)
        with tempfile.TemporaryDirectory(prefix="aide-live-") as data:
            configure(Path(data), profile, key, testing=True, text_model=text_model)
            os.chdir(BACKEND)
            asyncio.run(run(profile, args.browser))
    except TestFailure as exc:
        print("FAIL", exc, flush=True)
        return 1
    except Exception as exc:
        print("FAIL", type(exc).__name__, flush=True)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
