"""Loopback MCP gateway for public information only.

Private note, task and health tools receive the authenticated SDK context in
the API process. No user database or session credential is used here.
"""
from __future__ import annotations

import asyncio
import logging
import os
from pathlib import Path
import sys

if not __package__:
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from fastmcp import FastMCP

from core.runtime import enabled
if __package__:
    from .medical_tools import register_medical_tools
    from .news_tools import register_news_tools
    from .recipe_tools import register_recipe_tools
    from .weather_tools import register_weather_tools
else:
    from medical_tools import register_medical_tools
    from news_tools import register_news_tools
    from recipe_tools import register_recipe_tools
    from weather_tools import register_weather_tools

logger = logging.getLogger(__name__)


def build_server() -> FastMCP:
    """Build a fresh registry on every start, preserving the agent tool prefixes."""
    server = FastMCP("Aide public tools")
    for namespace, register in (
        ("weather", register_weather_tools),
        ("news", register_news_tools),
        ("recipe", register_recipe_tools),
        ("medical", register_medical_tools),
    ):
        child = FastMCP(namespace)
        register(child)
        server.mount(child, namespace=namespace)
    return server


async def create_mcp_server() -> FastMCP:
    server = build_server()
    if enabled("MEDICAL_WARMUP"):
        from medical.runtime import warmup_medical_models
        try:
            await asyncio.to_thread(warmup_medical_models)
        except Exception as exc:
            logger.warning("Medical index warmup unavailable (%s)", type(exc).__name__)
    return server


def main():
    server = asyncio.run(create_mcp_server())
    server.run(transport="http", host="127.0.0.1", port=int(os.getenv("AIDE_MCP_PORT", "8002")),
               path="/mcp", stateless_http=True, show_banner=False)


if __name__ == "__main__":
    main()
