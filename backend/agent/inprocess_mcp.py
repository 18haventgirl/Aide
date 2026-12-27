"""Agents SDK adapter for the FastMCP in-memory transport.

The registry is identical to the optional HTTP service. Use the SDK's tool
filter on each lookup, since one client serves several specialist agents.
"""
from contextlib import AsyncExitStack
from importlib import import_module

from agents.mcp import MCPServer, ToolFilterContext
from fastmcp import Client


class InProcessMCP(MCPServer):
    name = "aide_local_tools"

    def __init__(self, tool_filter):
        super().__init__()
        self._filter = tool_filter
        self._stack = AsyncExitStack()
        self._client: Client | None = None

    async def connect(self):
        factory = import_module("mcp-serve.mcp_server").create_mcp_server
        server = await factory()
        self._client = await self._stack.enter_async_context(Client(server, timeout=30))

    async def cleanup(self):
        self._client = None
        await self._stack.aclose()

    @property
    def client(self) -> Client:
        if self._client is None:
            raise RuntimeError("MCP client is not connected")
        return self._client

    async def list_tools(self, run_context=None, agent=None):
        if agent is None:
            return []
        ctx = ToolFilterContext(run_context=run_context, agent=agent, server_name=self.name)
        return [tool for tool in await self.client.list_tools() if self._filter(ctx, tool)]

    async def call_tool(self, tool_name, arguments, meta=None):
        return await self.client.call_tool_mcp(tool_name, arguments or {}, meta=meta)

    async def list_prompts(self):
        return await self.client.list_prompts_mcp()

    async def get_prompt(self, name, arguments=None):
        return await self.client.get_prompt_mcp(name, arguments)
