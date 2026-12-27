"""The default transport does not spawn a service or open a listening port."""
import os
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from agent.inprocess_mcp import InProcessMCP
from agent.personal_assistant_manager import PersonalAssistantManager


class TransportTests(unittest.IsolatedAsyncioTestCase):
    async def test_local_registry_filters_specialists_and_keeps_private_tools_out(self):
        manager = PersonalAssistantManager.__new__(PersonalAssistantManager)
        with patch.dict(os.environ, {"AIDE_EXTERNAL_MCP": "false", "MEDICAL_WARMUP": "false"}):
            server = manager._create_mcp_server()
            self.assertIsInstance(server, InProcessMCP)
            await server.connect()
            try:
                self.assertEqual(await server.list_tools(), [])
                for name, prefix in [("Weather", "weather_"), ("News", "news_"), ("Recipe", "recipe_"),
                                     ("Medical Health", "medical_")]:
                    agent = SimpleNamespace(name=name + " Agent")
                    tools = await server.list_tools(agent=agent)
                    self.assertTrue(tools)
                    self.assertTrue(all(t.name.startswith(prefix) for t in tools))
                self.assertEqual([t.name for t in tools], ["medical_search"])
                self.assertEqual(await server.list_tools(agent=SimpleNamespace(name="Triage Agent")), [])
                result = await server.call_tool("medical_search", {"query": "fixture", "audience": "unsupported"})
                self.assertIn("not_covered", result.content[0].text)
            finally:
                await server.cleanup()
            with self.assertRaisesRegex(RuntimeError, "not connected"):
                await server.list_prompts()

    async def test_external_connection_never_owns_the_server(self):
        manager = PersonalAssistantManager.__new__(PersonalAssistantManager)
        manager.mcp_server_url = "http://127.0.0.1:8002/mcp"
        with patch.dict(os.environ, {"AIDE_EXTERNAL_MCP": "true"}), \
             patch("agent.personal_assistant_manager.MCPServerStreamableHttp") as client:
            self.assertIs(manager._create_mcp_server(), client.return_value)
            self.assertEqual(client.call_args.kwargs["params"]["url"], manager.mcp_server_url)
