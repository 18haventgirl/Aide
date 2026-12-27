"""Exercise the actual Agents SDK, MCP transport, WebSockets and DB on loopback.

Only the upstream chat-completions provider is a deterministic fixture. No
provider credentials, paid requests or clinical records are needed. Run with
the optional requirements-assistant.txt environment.
"""
from __future__ import annotations

import argparse
import asyncio
from contextlib import asynccontextmanager
import json
import os
from pathlib import Path
import secrets
import socket
import subprocess
import sys
import tempfile
import time

import httpx
import uvicorn
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse, StreamingResponse
from websockets.asyncio.client import connect

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "backend"), str(ROOT / "backend/mcp-serve")]
provider = FastAPI()
observed = []
requests = []
blocked = asyncio.Event()


@asynccontextmanager
async def serving(app, port=0):
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", port))
        server = uvicorn.Server(uvicorn.Config(app, log_level="warning", access_log=False, ws="websockets-sansio"))
        task = asyncio.create_task(server.serve(sockets=[sock]))
        try:
            async with asyncio.timeout(20):
                while not server.started:
                    if task.done():
                        await task
                        raise RuntimeError("Service startup failed")
                    await asyncio.sleep(.02)
            yield f"http://127.0.0.1:{sock.getsockname()[1]}"
        finally:
            server.should_exit = True
            await asyncio.wait_for(task, timeout=15)


@provider.post("/v1/chat/completions")
async def completion(request: Request):
    if getattr(provider.state, "image_probe", False):
        if request.headers.get("Authorization") != "Bearer isolated-container-fixture":
            return JSONResponse({"error": "invalid synthetic mount"}, status_code=401)
    payload = await request.json()
    tools = [tool["function"]["name"] for tool in payload.get("tools", [])]
    assert "fixture-owner" not in str(payload["messages"]), "Identity leaked to provider"
    if payload.get("model") == "fixture-text":
        assert not tools and "tool_choice" not in payload
        assert "transfer_to" not in str(payload["messages"][0])
    observed.append(tools)
    requests.append(payload["messages"])
    meta = {"model": payload["model"], "created": int(time.time()), "id": "chatcmpl-fixture"}
    if ("fail-after-write" in str(payload["messages"]) and
            "personal_save" in str(payload["messages"]) and payload["messages"][-1]["role"] == "tool"):
        return JSONResponse({"error": {"message": "synthetic failure after write"}}, status_code=503)
    if payload["messages"][-1].get("content") == "trigger-upstream-error":
        return JSONResponse({"error": {"message": "private-test-marker", "type": "internal_error"}}, status_code=503)
    if not payload.get("stream"):
        assert payload["model"] == "fixture-parser"
        assert "仅为联调的虚构示例。" in str(payload["messages"][-1])
        content = json.dumps({"document_type": "outpatient", "fields": {
            "chief_complaint": {"value": "仅为联调的虚构示例。", "line_ids": ["p1-l2"]},
            "visit_date": {"value": "2026-10-09", "line_ids": ["p1-l3"]},
        }}, ensure_ascii=False)
        return {**meta, "object": "chat.completion", "choices": [{"index": 0, "finish_reason": "stop",
                "message": {"role": "assistant", "content": content}}]}

    def chunk(delta, finish=None):
        choice = {"index": 0, "delta": delta, "finish_reason": finish}
        return "data: " + json.dumps({**meta, "object": "chat.completion.chunk", "choices": [choice]}) + "\n\n"

    async def body():
        yield chunk({"role": "assistant", "content": ""})
        def tool_call(name, arguments):
            return chunk({"tool_calls": [{
                "index": 0, "id": "call-" + str(len(requests)), "type": "function",
                "function": {"name": name, "arguments": json.dumps(arguments)},
            }]})

        latest = payload["messages"][-1]
        instruction = payload["messages"][0].get("content", "")
        if instruction.startswith(("你是个人计划助理", "你是写作助理", "你是记录整理助理")):
            assert not tools and payload["model"] == "fixture-text"
            assert "不可选用的偏好" not in str(payload)
            if instruction.startswith("你是记录整理助理"):
                assert len(payload["messages"]) == 2 and set(json.loads(latest["content"])) == {"goal"}
                reply = json.dumps({"title": "周会跟进", "body": "整理会议要点，确认下次彩排时间。"}, ensure_ascii=False)
            elif instruction.startswith("你是个人计划助理") and "fixture-malformed-plan" in latest["content"]:
                assert len(payload["messages"]) == 2, "No implicit memory in a new plan"
                reply = '{"private-provider-marker":"unexpected",'
            elif instruction.startswith("你是个人计划助理"):
                assert "先给出分享提纲" in str(payload["messages"][:-1])
                reply = json.dumps({"title": "项目分享准备", "steps": [
                    {"title": "整理分享提纲", "detail": "围绕用户、难点和解决方案，先写出三个要点。", "minutes": 20},
                    {"title": "选择一个演示案例", "detail": "选择真实场景，说明改进前后的差异。", "minutes": 25},
                    {"title": "计时彩排", "detail": "完整演示一次并准备问题清单。", "minutes": 30},
                ]}, ensure_ascii=False)
            else:
                assert "先给出分享提纲" not in str(payload), "No unselected memory in writing request"
                reply = "分享提纲草稿\n一、用户与场景\n二、遇到的难点\n三、解决过程与下一步"
            yield chunk({"content": reply[:5]})
            yield chunk({"content": reply[5:]})
            yield chunk({}, "stop")
            yield "data: [DONE]\n\n"
            return
        if latest.get("content") == "参考偏好准备分享":
            assert not tools and payload["model"] == "fixture-text"
            assert "先给出分享提纲" in str(payload["messages"][:-1])
            assert "不可选用的偏好" not in str(payload)
            yield chunk({"content": "已看见选中的偏好，建议从三个要点开始。"})
            yield chunk({}, "stop")
            yield "data: [DONE]\n\n"
            return
        if "unverified-write" in str(latest) and latest["role"] == "user":
            yield chunk({"content": "模型错误地声称已保存笔记"})
            yield chunk({}, "stop")
            yield "data: [DONE]\n\n"
            return
        if "medical-boundary-test" in str(latest) and latest["role"] == "user":
            assert "medical_search" in tools and not any(t.startswith("news_") for t in tools)
            yield tool_call("medical_search", {"query": "sensitive-fixture-query", "audience": "unsupported"})
        elif "save-fixture-note" in str(latest) and latest["role"] == "user":
            assert "transfer_to_personal_assistant_agent" in tools
            yield tool_call("transfer_to_personal_assistant_agent", {})
        elif ("personal_save" in tools and latest["role"] == "tool" and
              not any(row.get("type") == "function" or "personal_save" in str(row.get("tool_calls", ""))
                      for row in payload["messages"])):
            yield tool_call("personal_save", {"kind": "note", "title": "Aide smoke", "body": "owner-only-fixture"})
        else:
            if "hold-for-stop" in str(latest):
                blocked.set()
                await asyncio.sleep(8)
            yield chunk({"content": "虚构测试"})
            yield chunk({"content": "回复完成"})
            yield chunk({}, "stop")
            yield "data: [DONE]\n\n"
            return
        yield chunk({}, "tool_calls")
        yield "data: [DONE]\n\n"

    return StreamingResponse(body(), media_type="text/event-stream")


async def until(ws, expected):
    async with asyncio.timeout(25):
        while True:
            message = json.loads(await ws.recv())
            if expected(message):
                return message
            if message["type"] in {"error", "ai_error", "auth_error"}:
                raise AssertionError("Unexpected WS event: " + message["type"])


async def check_record_tools(ws, http, headers):
    async def ask(message, session=None, mode="general"):
        meta = {"mode": mode}
        if session:
            meta["conversation_id"] = session
        await ws.send(json.dumps({"type": "chat", "content": message, "metadata": meta}))
        event = await until(ws, lambda msg: msg["type"] == "ai_response" and msg["content"].get("type") == "completion")
        return event["content"]["final_response"]

    calls = len(requests)
    first = await ask("帮我保存一条笔记，标题为「分享会」，内容是「direct-private-marker」，只保存一次。")
    cid = first["conversation_id"]
    assert first["write_receipts"] == ["note_saved"]
    assert first["context"] == {} and "direct-private-marker" not in str(first["events"])
    route = "/api/assistant/captures/"
    assert (await http.get(route + first["record_links"][0], headers=headers)).json()["body"] == "direct-private-marker"
    second = await ask("帮我新建一个待办：「准备分享」，明天下午三点前完成，优先级高。", cid)
    assert second["write_receipts"] == ["todo_saved"]
    saved = (await http.get(route + second["record_links"][0], headers=headers)).json()
    assert saved["title"] == "准备分享" and saved["due_at"].endswith("T15:00:00") and saved["priority"] == "high"
    found = await ask("查询包含「分享」的个人记录", cid)
    assert found["write_receipts"] == [] and "2 条" in found["raw_response"]
    assert found["record_action"] == {"kind": "search", "scope": "all", "phrase": "分享"}
    assert "direct-private-marker" not in str(found)
    assert any(e["content"] == "personal_search" for e in found["events"])
    review = await ask("添加待办：明天下午整理材料", cid)
    assert review["record_action"]["kind"] == "todo" and not review["write_receipts"]
    assert len(requests) == calls, "Direct actions must never request a model"
    after = await ask("继续之前的对话", cid, "text")
    assert not after["events"] and len(requests) == calls + 1
    assert len(requests[-1]) == 2 and "分享" not in str(requests[-1]), "Private turns leaked into model history"
    history = (await http.get("/api/conversations/" + cid + "/messages", headers=headers)).json()["data"]
    assert len(history) == 10 and sum(json.loads(m["extra_data"] or "{}").get("private_record") is True
                                      for m in history) == 8
    print("PASS  Direct note, Beijing todo, scoped search, ambiguity review and private history.")
    await ws.send(json.dumps({"type": "chat", "content": "请调用笔记助手保存一条笔记 unverified-write"}))
    event = await until(ws, lambda msg: msg["type"] == "ai_response" and msg["content"].get("type") == "text_delta")
    assert "模型错误地声称" not in event["content"]["delta"]
    event = await until(ws, lambda msg: msg["type"] == "ai_response" and msg["content"].get("type") == "completion")
    preview = event["content"]["final_response"]
    assert preview["record_action"]["kind"] == "note" and not preview["record_links"] and not preview["write_receipts"]
    assert "模型错误地声称" not in str(preview)
    print("PASS  Model-only claims cannot display a save, even transiently.")
    recovered = await ask("save-fixture-note fail-after-write")
    assert recovered["write_receipts"] == ["note_saved"] and len(recovered["record_links"]) == 1
    assert "系统确认" in recovered["raw_response"]
    assert (await http.get(route + recovered["record_links"][0], headers=headers)).status_code == 200
    print("PASS  A 503 after a confirmed tool write preserves the receipt.")


async def exercise(base, auth_service):
    user, password = "fixture-owner", secrets.token_urlsafe()
    auth_service.create_account(user, password)
    async with httpx.AsyncClient(base_url=base, trust_env=False) as http:
        assert "textChatTarget" not in (await http.get("/api/capabilities")).json()
        session = await http.post("/api/auth/login", json={"username": user, "password": password})
        session.raise_for_status()
        credentials = session.json()["data"]
        headers = {"Authorization": "Bearer " + credentials["access_token"]}
        caps = (await http.get("/api/capabilities", headers=headers)).json()
        assert caps["textChatTarget"]["origin"] == caps["chatTarget"]["origin"]
        assert caps["textChatTarget"]["model"] == "fixture-text"
        url = base.replace("http://", "ws://") + "/ws"
        async with connect(url, additional_headers=headers, origin=base, proxy=None, open_timeout=30) as ws:
            await until(ws, lambda event: event["type"] == "connect")
            await ws.send(json.dumps({"type": "chat", "content": "仅供测试的问候", "metadata": {"mode": "general"}}))
            for delta in ["虚构测试", "回复完成"]:
                event = await until(ws, lambda msg: msg["type"] == "ai_response" and msg["content"].get("type") == "text_delta")
                assert event["content"]["delta"] == delta
                assert "context" not in event["content"] and "raw_response" not in event["content"]
            result = await until(ws, lambda msg: msg["type"] == "ai_response" and msg["content"].get("type") == "completion")
            final = result["content"]["final_response"]
            assert not final.get("is_error"), final.get("error_message")
            assert "虚构测试回复完成" in str(final["messages"]), "Missing assembled content"
            assert final["write_receipts"] == []
            assert any("consult_news_agent" in tools for tools in observed)
            cid = final["conversation_id"]
            history = await http.get("/api/conversations/" + cid + "/messages", headers=headers)
            history.raise_for_status()
            assert history.text.count("虚构测试回复完成") == 1, "Completion must follow one committed reply"
            await ws.send(json.dumps({"type": "chat", "content": "hold-for-stop", "metadata": {"conversation_id": cid}}))
            await asyncio.wait_for(blocked.wait(), timeout=12)
            assert len(requests) == 2, "Titles should not need a second inference"
            assert [(row["role"], row["content"]) for row in requests[-1][-3:]] == [
                ("user", "仅供测试的问候"), ("assistant", "虚构测试回复完成"), ("user", "hold-for-stop"),
            ], "Lost or duplicated context"
            await ws.send(json.dumps({"type": "cancel_chat", "content": ""}))
            stopped = await until(ws, lambda msg: msg["type"] == "ai_error")
            assert "停止" in stopped["content"]["error"]
            await ws.send(json.dumps({"type": "chat", "content": "再次测试", "metadata": {"conversation_id": cid}}))
            await until(ws, lambda msg: msg["type"] == "ai_response" and msg["content"].get("type") == "completion")
            history = await http.get("/api/conversations/" + cid + "/messages", headers=headers)
            assert history.text.count("虚构测试回复完成") == 2
            assert "hold-for-stop" in history.text, "Keep the original message visible in history"
            assert "hold-for-stop" not in str(requests[-1]), "Do not replay a stopped instruction"
            assert requests[-1][-1]["content"] == "再次测试"
            await ws.send(json.dumps({"type": "chat", "content": "medical-boundary-test", "metadata": {"mode": "medical"}}))
            result = await until(ws, lambda msg: msg["type"] == "ai_response" and msg["content"].get("type") == "completion")
            final = result["content"]["final_response"]
            assert final["knowledge_status"] == "not_covered", final.get("knowledge_status")
            assert "sensitive-fixture-query" not in str(final)
            assert any(event["content"] == "medical_search" for event in final["events"])
            coverage = await http.get("/api/conversations/" + final["conversation_id"] + "/messages", headers=headers)
            coverage.raise_for_status()
            assert "not_covered" in coverage.text and "sensitive-fixture-query" not in coverage.text

            await ws.send(json.dumps({"type": "chat", "content": "save-fixture-note"}))
            result = await until(ws, lambda msg: msg["type"] == "ai_response" and msg["content"].get("type") == "completion")
            final = result["content"]["final_response"]
            assert final["current_agent"] == "Personal Assistant Agent"
            assert {"handoff", "tool_call", "tool_output"} <= {event["type"] for event in final["events"]}
            assert "owner-only-fixture" not in str(final["events"])
            assert final["write_receipts"] == ["note_saved"]
            stored = await http.get("/api/conversations/" + final["conversation_id"] + "/messages", headers=headers)
            stored.raise_for_status()
            saved = [json.loads(m["extra_data"]) for m in stored.json()["data"] if m.get("extra_data")]
            links = final["record_links"]
            assert len(links) == 1 and len(links[0]) == 32
            assert saved == [{"write_receipts": ["note_saved"], "record_links": links}]
            linked = await http.get("/api/assistant/captures/" + links[0], headers=headers)
            assert linked.json()["body"] == "owner-only-fixture"
            user_id = credentials["user_info"]["user_id"]
            notes = await http.get(f"/api/notes/{user_id}", headers=headers)
            notes.raise_for_status()
            assert "owner-only-fixture" in notes.text, "Personal tool did not persist the note"
            print("PASS  Medical scope result, agent handoff and owner-bound private write.")
            await ws.send(json.dumps({"type": "chat", "content": "text-only-test",
                                      "metadata": {"mode": "text", "model": "untrusted-model"}}))
            result = await until(ws, lambda msg: msg["type"] == "ai_response" and msg["content"].get("type") == "completion")
            plain = result["content"]["final_response"]
            assert plain["current_agent"] == "Conversation Agent" and observed[-1] == []
            assert plain["write_receipts"] == [] and plain["events"] == [] and plain["context"] == {}
            assert plain["agents"] == [] and "owner-only-fixture" not in str(requests[-1])
            print("PASS  Explicit text mode has no tools, handoffs, profile or write receipts.")
            await check_record_tools(ws, http, headers)
            assert (await http.post("/api/auth/logout", headers=headers)).status_code == 200
            await ws.send(json.dumps({"type": "chat", "content": "revoked-session"}))
            await asyncio.wait_for(ws.wait_closed(), timeout=5)
            assert ws.close_code == 4001
    print("PASS  Agent stream, persisted history, cancellation and session revocation.")


async def browser_roundtrip(base, auth_service, marker, personal=False):
    """Use a fresh synthetic owner. Only forward OS and browser paths to Node."""
    username, password = ("Yun" if personal else "roundtrip-user"), secrets.token_urlsafe()
    auth_service.create_account(username, password)
    allowed = {
        "PATH", "HOME", "USERPROFILE", "LOCALAPPDATA", "APPDATA", "SYSTEMROOT", "WINDIR",
        "PROGRAMFILES", "PROGRAMFILES(X86)", "PROGRAMW6432", "TEMP", "TMP", "TMPDIR", "COMSPEC",
        "PATHEXT", "LANG", "LC_ALL", "XDG_CACHE_HOME", "PLAYWRIGHT_BROWSERS_PATH", "AIDE_BROWSER_CHANNEL",
    }
    env = {name: value for name, value in os.environ.items() if name.upper() in allowed}
    env.update(AIDE_SMOKE_USERNAME=username, AIDE_SMOKE_PASSWORD=password,
               AIDE_SMOKE_MARKER=marker, AIDE_SMOKE_BASE_URL=base,
               AIDE_SMOKE_TEXT_MODE="yes" if os.getenv("AIDE_TEXT_CHAT_MODEL") else "no")
    if personal and os.getenv("AIDE_AGENT_ARTIFACTS"):
        env["AIDE_AGENT_ARTIFACTS"] = str(Path(os.environ["AIDE_AGENT_ARTIFACTS"]).resolve())
    script = "e2e/personal-agent.mjs" if personal else "e2e/chat-roundtrip.mjs"
    await asyncio.to_thread(subprocess.run, ["node", script], cwd=ROOT / "ui",
                            env=env, check=True, timeout=185)


async def browser_check(base, auth_service):
    username, password = "browser-fixture", secrets.token_urlsafe()
    auth_service.create_account(username, password)
    env = {**os.environ, "AIDE_SMOKE_USERNAME": username, "AIDE_SMOKE_PASSWORD": password,
           "AIDE_SMOKE_BASE_URL": base}
    await asyncio.to_thread(subprocess.run, ["node", "e2e/assistant.mjs"], cwd=ROOT / "ui", env=env,
                            check=True, timeout=120)
    # Exercise the non-browser Bearer path with the same compiled client after
    # the isolated browser has created a document and closed its cookie session.
    await asyncio.to_thread(subprocess.run, ["node", "--test", "tests/frontend-api-smoke.test.mjs"],
                            cwd=ROOT / "ui", env={**env, "AIDE_SMOKE_WS": "1"}, check=True, timeout=90)


async def run(tmp: Path, external: bool, browser: bool):
    async with serving(provider) as mock:
        os.environ.update(PYTHON_DOTENV_DISABLED="1", NODE_ENV="test", SQLITE_PATH=str(tmp / "agent.sqlite"),
                          AIDE_ENABLE_AGENTS="true", AIDE_MODEL_ADAPTER="openai", AIDE_TOOL_PROTOCOL="native", AIDE_EXTERNAL_MCP=str(external).lower(), AIDE_PUBLIC_ORIGIN="",
                          AIDE_PARSER_MODE="provider", MEDICAL_PARSER_MODEL="fixture-parser",
                          MEDICAL_PARSER_BASE_URL=mock + "/v1", MEDICAL_PARSER_API_KEY="fixture-test-only",
                          AIDE_STATIC_DIR=os.getenv("AIDE_SMOKE_STATIC") or str(ROOT / "ui/dist"), MEDICAL_WARMUP="false", MEDICAL_USE_RERANKER="false",
                          CHROMA_PERSIST_DIR=str(tmp / "vectors"), CHROMA_CLIENT_MODE="local",
                          NOTES_LOCAL_SEARCH="false", AIDE_ENABLE_NOTE_EMBEDDINGS="false",
                          AIDE_TEXT_CHAT_MODEL="fixture-text",
                          OPENAI_API_KEY="synthetic-loopback-only", OPENAI_CHAT_MODEL="openai/gpt-4o-mini",
                          OPENAI_API_BASE_URL=mock + "/v1", OPENAI_BASE_URL=mock + "/v1", DB_TYPE="sqlite",
                          OPENAI_AGENTS_DISABLE_TRACING="1", LITELLM_LOCAL_MODEL_COST_MAP="True",
                          NO_PROXY="localhost,127.0.0.1", HF_HUB_OFFLINE="1", ANONYMIZED_TELEMETRY="False",
                          FASTMCP_CHECK_FOR_UPDATES="off")
        from main import app
        from core.auth_core import auth_service

        async def check():
            async with serving(app) as base:
                await exercise(base, auth_service)
                if browser:
                    await browser_check(base, auth_service)
                    assert "trigger-upstream-error" not in str(requests[-1]), "Do not replay a failed instruction"
                    assert any(row.get("content") == "编辑后重试" for row in requests[-1])
                    await browser_roundtrip(base, auth_service, "虚构测试回复完成")
                    await browser_roundtrip(base, auth_service, "", personal=True)

        if not external:
            return await check()
        from mcp_server import create_mcp_server
        from fastmcp import Client
        tools = await create_mcp_server()
        async with serving(tools.http_app(path="/mcp", stateless_http=True)) as gateway:
            os.environ["AIDE_MCP_SERVER_URL"] = gateway + "/mcp"
            async with Client(os.environ["AIDE_MCP_SERVER_URL"]) as client:
                public = {tool.name for tool in await client.list_tools()}
                assert "medical_search" in public
                assert {name.split("_")[0] for name in public} == {"weather", "recipe", "news", "medical"}
                assert {name for name in public if name.startswith("medical_")} == {"medical_search"}
                print(f"PASS  MCP transport and {len(public)} public tools.")
            await check()


async def check_gateway(base, port):
    """Verify a running instance, not a new app imported into the test process."""
    from core.auth_core.auth import AuthService
    from core.database_core import DatabaseClient

    db = DatabaseClient()
    if not db.initialize():
        raise RuntimeError("The temporary gateway database is unavailable")
    provider.state.image_probe = True
    try:
        auth = AuthService(db)
        async with serving(provider, port):
            await exercise(base, auth)
            user, password = "draft-owner", secrets.token_urlsafe()
            auth.create_account(user, password)
            async with httpx.AsyncClient(base_url=base, trust_env=False, timeout=30) as client:
                login = await client.post("/api/auth/login", json={"username": user, "password": password})
                login.raise_for_status()
                headers = {"Authorization": "Bearer " + login.json()["data"]["access_token"]}
                caps = (await client.get("/api/capabilities", headers=headers)).json()
                assert caps["chatTarget"]["model"] == "fixture-tools"
                assert "isolated-container-fixture" not in str(caps)
                payload = {"goal": "准备项目分享", "purpose": "plan", "minutes": 45,
                           "target_revision": caps["textChatTarget"]["revision"]}
                saved = await client.post("/api/assistant/memories", headers=headers, json={
                    "category": "preference", "body": "我喜欢先给出分享提纲。", "version": 0,
                    "enabled": True, "pinned": False, "source": "manual",
                })
                saved.raise_for_status()
                refs = [{k: saved.json()[k] for k in ("key", "version")}]
                result = await client.post("/api/assistant/compose", headers=headers,
                                           json={**payload, "memories": refs})
                result.raise_for_status()
                assert len(result.json()["steps"]) == 3
                state = (await client.get("/api/assistant", headers=headers)).json()
                assert not state["plans"] and not state["standalone"]
                assert (await client.post("/api/auth/logout", headers=headers)).status_code == 200
                print("PASS  Mounted gateway key, Model SDK, owner-scoped tools and approval-free draft isolation.")
    finally:
        db.close()


async def image_probe():
    """For the disposable gateway image job only. No personal data or paid provider."""
    from importlib.util import find_spec
    port = 19101
    if (os.getenv("OPENAI_API_BASE_URL") != f"http://127.0.0.1:{port}/v1"
            or os.getenv("NODE_ENV") != "development" or os.getenv("OPENAI_API_KEY")
            or os.getenv("OPENAI_CHAT_MODEL") != "fixture-tools"
            or os.getenv("AIDE_TEXT_CHAT_MODEL") != "fixture-text"
            or Path("/run/secrets/aide_model_key").read_bytes().strip() != b"isolated-container-fixture"):
        raise RuntimeError("Only run the gateway check on a disposable image fixture.")
    assert os.getuid() == 10001
    assert all(find_spec(name) is None for name in ("torch", "transformers", "chromadb", "litellm"))
    await check_gateway("http://127.0.0.1:8000", port)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--external", action="store_true", help="Test HTTP instead of the in-process MCP transport")
    parser.add_argument("--browser", action="store_true", help="Check the production UI against the loopback provider")
    parser.add_argument("--gateway-image", action="store_true", help="Only for the isolated Compose fixture")
    options = parser.parse_args()
    if options.gateway_image:
        asyncio.run(image_probe())
        sys.exit(0)
    with tempfile.TemporaryDirectory(prefix="aide-transport-") as directory:
        asyncio.run(run(Path(directory), options.external, options.browser))
