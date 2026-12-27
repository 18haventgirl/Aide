"""
AI Personal Daily Assistant MCP Service Main Entry
Unified loading and registration of all MCP tool modules

Author: Andrew Wang
"""

import sys
import os
import asyncio

# Add backend directory to Python path so we can import remote_api modules
backend_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, backend_dir)

from fastmcp import FastMCP
from weather_tools import register_weather_tools
from news_tools import register_news_tools
from recipe_tools import register_recipe_tools
from medical_tools import register_medical_tools
from medical.runtime import warmup_medical_models

weather_mcp = FastMCP("Weather")
register_weather_tools(weather_mcp)    # Register weather tools
news_mcp = FastMCP("News")
register_news_tools(news_mcp)       # Register news tools
recipe_mcp = FastMCP("Recipe")
register_recipe_tools(recipe_mcp)     # Register recipe tools
medical_mcp = FastMCP("Medical")
register_medical_tools(medical_mcp)

mcp = FastMCP("MainApp")

async def create_mcp_server():
    """Only stateless public-information tools may be registered here."""
    await mcp.import_server(weather_mcp, prefix="weather")
    await mcp.import_server(news_mcp, prefix="news")
    await mcp.import_server(recipe_mcp, prefix="recipe")
    await mcp.import_server(medical_mcp, prefix="medical")
    # User health CRUD is executed by authenticated local SDK function tools.

    # Load the local embedding and reranking models before accepting health
    # queries. A failed warmup must not prevent the other assistants starting.
    try:
        warmup = await asyncio.to_thread(warmup_medical_models)
        print(f"✅ Medical retrieval warmup: {warmup}")
    except Exception as error:
        print(f"⚠️ Medical retrieval warmup failed; fallback remains available: {type(error).__name__}")
    
    print("📦 Registering tool modules...")
    
    # Register all tool modules
    # All tools are registered during import_server calls
    
    print("✅ All tool modules registered successfully!")
    print("🌟 MCP service is ready to handle requests")
    
    return mcp


def main():
    """
    Main function - Start MCP service
    """
    try:    
        # Start server
        print("🔌 Starting MCP server...")
        asyncio.run(create_mcp_server())
        mcp.run(
            transport="http",
            host="127.0.0.1", 
            port=int(os.getenv("AIDE_MCP_PORT", "8002")),
            path="/mcp",
            # Tools do not need server-side conversation state. Stateless mode
            # keeps backend clients valid across MCP process restarts.
            stateless_http=True,
        )
        
    except Exception as e:
        print(f"❌ Error starting MCP service: {str(e)}")
        raise


# =============================================================================
# Program Entry Point
# =============================================================================

if __name__ == "__main__":
    main()
