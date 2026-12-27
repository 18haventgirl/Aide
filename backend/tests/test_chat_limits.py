"""Exercise admission, cancellation and transport authorization without a model."""

import asyncio
import json
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock, patch

from agents import RunContextWrapper
from agents.tool_context import ToolContext
from fastapi import FastAPI
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from api.websocket_api import CustomMessageHandler, _conversation_input, _friendly_ai_error, websocket_router
from core.auth_core import get_current_user
from core.web_socket_core import WebSocketMessage, MessageType
from agent.agent_session import AgentSession
from agent.personal_tools import _run, personal_finish, personal_function_tools, personal_preferences, personal_save
from service.services.record_commands import requested_write


def connection(cid):
    return SimpleNamespace(user_info=SimpleNamespace(user_id=cid[0]))


class ConversationInputTests(unittest.TestCase):
    def test_interrupted_requests_stay_in_history_but_are_not_replayed(self):
        messages = [{"role": role, "content": text} for role, text in [
            ("user", "A"), ("assistant", "B"), ("user", "cancelled write"),
            ("user", "failed request"), ("user", "C"), ("assistant", "D"), ("user", "E"),
        ]]
        self.assertEqual([m["content"] for m in _conversation_input(messages)], list("ABCDE"))
        self.assertEqual(len(messages), 7, "Reading model input must not change stored history")
        self.assertEqual(_conversation_input(messages[:2] + messages[-1:]), messages[:2] + messages[-1:])

    def test_truncated_history_never_starts_with_an_orphan_reply(self):
        first = {"role": "assistant", "content": "older"}
        current = {"role": "user", "content": "new"}
        self.assertEqual(_conversation_input([first, current]), [current])
        self.assertEqual(_conversation_input([current]), [current])
        for invalid in ([], [first]):
            with self.assertRaises(ValueError):
                _conversation_input(invalid)

    def test_reopening_a_session_does_not_replay_private_records(self):
        with patch("agent.agent_session.service_manager.get_service"):
            session = AgentSession("fixture", 7, Mock())
        session._message_cache = [
            SimpleNamespace(sender_type=sender, content=value, extra_data=data)
            for sender, value, data in [
                ("human", "hello", None), ("ai", "ok", '{"write_receipts":[]}'),
                ("human", "private note", '{"private_record":true}'),
                ("ai", "saved", '{"private_record":true,"record_links":["test"]}'),
                ("human", "invalid metadata", '{"private_record":'),
                ("human", "new question", "{}"),
            ]
        ]
        session._build_initial_state()
        session._initialized = True
        history = _conversation_input(session.get_state()["input_items"])
        self.assertEqual([row["content"] for row in history], ["hello", "ok", "new question"])
        self.assertEqual(len(session._message_cache), 6)

    def test_gateway_errors_are_actionable_without_echoing_sensitive_details(self):
        for code, fragment in [(401, "密钥"), (403, "权限"), (402, "额度"), (429, "频繁"),
                               (400, "模型名称"), (422, "模型名称"), (503, "繁忙"), (504, "超时")]:
            error = RuntimeError("secret-token / users private question")
            error.status_code = code
            text = _friendly_ai_error(error)
            self.assertIn(fragment, text)
            self.assertNotIn("secret-token", text)
            self.assertNotIn("private question", text)


class AccountWriteReceiptTests(unittest.IsolatedAsyncioTestCase):
    async def test_unrequested_sdk_writes_cannot_reach_storage(self):
        note = {"kind": "note", "title": "title", "body": "body"}
        cases = [
            ("给我查一下之前保存的笔记", personal_save, note),
            ("请写入笔记", personal_save, {**note, "kind": "todo"}),
            ("保存一条笔记", personal_save, {**note, "item_id": 5}),
            ("修改笔记 6", personal_save, {**note, "item_id": 5}),
            ("我已经完成了哪些待办？", personal_finish, {"item_id": 5}),
            ("待办 5 完成了吗？", personal_finish, {"item_id": 5}),
            ("请完成待办 51", personal_finish, {"item_id": 5}),
            ("保存一条笔记", personal_preferences, {"preferences_json": "{}"}),
            ("不用更新我的偏好", personal_preferences, {"preferences_json": "{}"}),
        ]
        for instruction, tool, args in cases:
            context = SimpleNamespace(user_id=7, write_receipts=[], record_links=[],
                                      requested_write=requested_write(instruction), record_instruction=instruction)
            raw = json.dumps(args)
            runtime = ToolContext.from_agent_context(RunContextWrapper(context=context), tool_call_id="check",
                                                     tool_name=tool.name, tool_arguments=raw)
            with self.subTest(instruction=instruction), patch("agent.personal_tools.service_manager.get_service") as db:
                outcome = json.loads(await tool.on_invoke_tool(runtime, raw))
                self.assertFalse(outcome["success"])
                self.assertIn(outcome["error"], ("operation_mismatch", "explicit_request_required"))
                db.assert_not_called()
                self.assertFalse(context.write_receipts or context.record_links)

    async def test_receipts_require_a_successful_owner_scoped_write(self):
        owner = SimpleNamespace(user_id=7, write_receipts=[])
        wrapper = SimpleNamespace(context=owner)
        await _run(wrapper, lambda uid: {"note_saved": "just text"})
        for result in (None, False):
            await _run(wrapper, lambda uid: result, receipt="note_saved")
        await _run(wrapper, Mock(side_effect=ValueError), receipt="todo_saved")
        await _run(wrapper, Mock(side_effect=RuntimeError), receipt="todo_completed")
        self.assertEqual(owner.write_receipts, [])
        await _run(wrapper, lambda uid: {"private": uid}, receipt="note_saved")
        await _run(wrapper, lambda uid: True, receipt="todo_completed")
        self.assertEqual(owner.write_receipts, ["note_saved", "todo_completed"])
        owner.user_id = None
        untrusted = Mock()
        await _run(wrapper, untrusted, receipt="todo_saved")
        untrusted.assert_not_called()
        self.assertEqual(owner.write_receipts, ["note_saved", "todo_completed"])


class ChatLimits(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.manager = SimpleNamespace(register_message_handler=Mock(), get_connection_info=AsyncMock(side_effect=connection),
                                       send_to_connection=AsyncMock())
        self.handler = CustomMessageHandler(self.manager, capacity=2, timeout=5)

    async def send(self, cid, owner=None, text="test"):
        await self.handler.handle_chat(cid, WebSocketMessage(type=MessageType.CHAT, content=text),
                                       {"user_id": owner or cid[0]})

    async def test_owner_and_global_admission_disconnect_cleanup(self):
        event = asyncio.Event()
        async def hold(*args):
            await event.wait()
        with patch("api.websocket_api.handle_stream_chat", side_effect=hold) as stream:
            await self.send("a1")
            await self.send("a2")
            await self.send("b1")
            await self.send("c1")
            await asyncio.sleep(0)
            self.assertEqual(stream.await_count, 2)
            self.assertEqual(self.handler.get_stats()["busy"], 2)
            await self.handler.cancel_tasks("a2")
            self.assertEqual(self.handler.get_stats()["active_tasks"], 2)
            await self.handler.cancel_tasks("a1")
            self.assertEqual(self.handler.get_stats()["active_tasks"], 1)
            await self.send("c1")
            await self.handler.cancel_tasks()
            self.assertEqual(self.handler.get_stats()["active_tasks"], 0)

    async def test_timeout_releases_slot_and_reports_a_terminal_error(self):
        async def hold(*args):
            await asyncio.Event().wait()
        self.handler.timeout = 0.01
        with patch("api.websocket_api.handle_stream_chat", side_effect=hold):
            await self.send("a1")
            await asyncio.sleep(0.1)
            self.assertEqual(self.handler.get_stats()["timeouts"], 1)
            self.assertEqual(self.handler.get_stats()["active_tasks"], 0)
            self.assertEqual(self.manager.send_to_connection.await_args.args[1].type, MessageType.AI_ERROR)

    async def test_unavailable_or_unknown_mode_cannot_fall_back_to_tool_execution(self):
        with patch("api.websocket_api.handle_stream_chat") as stream, patch("api.websocket_api.text_chat_target", return_value=None):
            for mode in ("text", "unexpected", ["text"]):
                request = WebSocketMessage(type=MessageType.CHAT, content="test", metadata={"mode": mode})
                await self.handler.handle_chat("a1", request, {"user_id": "a"})
            stream.assert_not_called()
            self.assertEqual(self.manager.send_to_connection.await_count, 3)
            self.assertEqual(self.handler.get_stats()["admitted"], 0)

    async def test_bad_metadata_and_spoofed_owner_never_reach_runner(self):
        with patch("api.websocket_api.handle_stream_chat") as stream:
            await self.send("a1", owner="b")
            await self.send("a1", text=" ")
            await self.send("a1", text="x" * 40001)
            stream.assert_not_called()
            self.assertEqual(self.handler.get_stats()["active_tasks"], 0)


class TransportAuthorization(unittest.TestCase):
    def setUp(self):
        self.app = FastAPI()
        self.app.include_router(websocket_router)
        self.client = self.enterContext(TestClient(self.app))

    def test_untrusted_origin_and_query_credentials_are_rejected(self):
        for path, headers in [("/ws?token=old", {}), ("/ws", {"origin": "https://other.example"}), ("/ws", {})]:
            with self.assertRaises(WebSocketDisconnect) as raised:
                with self.client.websocket_connect(path, headers=headers):
                    self.fail("unexpected connection")
            self.assertIn(raised.exception.code, {4001, 4003})

    def test_management_routes_require_admin(self):
        self.app.dependency_overrides[get_current_user] = lambda: {"user_id": "1", "role": "user"}
        for method, path in [("GET", "/connections"), ("GET", "/rooms"), ("POST", "/broadcast"),
                             ("POST", "/performance/cleanup"), ("POST", "/performance/refresh_user_context/2")]:
            self.assertEqual(self.client.request(method, path).status_code, 403, path)

    def test_personal_tool_schemas_cannot_override_identity(self):
        for tool in personal_function_tools():
            self.assertFalse({"user_id", "owner_id"}.intersection(tool.params_json_schema["properties"]))
