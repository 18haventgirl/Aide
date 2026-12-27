"""Exercise admission, cancellation and transport authorization without a model."""

import asyncio
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock, patch

from fastapi import FastAPI
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from api.websocket_api import CustomMessageHandler, websocket_router
from core.auth_core import get_current_user
from core.web_socket_core import WebSocketMessage, MessageType
from agent.personal_tools import personal_function_tools


def connection(cid):
    return SimpleNamespace(user_info=SimpleNamespace(user_id=cid[0]))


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
