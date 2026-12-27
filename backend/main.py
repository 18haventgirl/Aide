"""Aide API and optional same-origin single-page application."""

import asyncio
import logging
import mimetypes
import os
import sys
from contextlib import asynccontextmanager, suppress
from pathlib import Path
from uuid import uuid4

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from core.runtime import ROOT, agents_enabled, enabled, validate_config
from core.auth_core.middleware import production, trusted_origin
from api import (admin_router, auth_router, conversation_router, health_record_router,
                 medical_document_router, note_router, system_router, todo_router)
from api.evidence_api import evidence_router
from service.service_manager import service_manager

logger = logging.getLogger("aide")
mcp_server_process = None


async def start_mcp_server():
    global mcp_server_process
    if enabled("AIDE_EXTERNAL_MCP"):
        return True
    mcp_server_process = await asyncio.create_subprocess_exec(
        sys.executable, str(ROOT / "mcp-serve" / "mcp_server.py"), cwd=ROOT,
    )
    return True


async def stop_mcp_server():
    global mcp_server_process
    process, mcp_server_process = mcp_server_process, None
    if process and process.returncode is None:
        with suppress(ProcessLookupError):
            process.terminate()
        try:
            await asyncio.wait_for(process.wait(), timeout=10)
        except TimeoutError:
            process.kill()
            await process.wait()


async def periodic_cleanup():
    while True:
        await asyncio.sleep(1800)
        try:
            await asyncio.to_thread(service_manager.clear_expired_cache)
        except Exception as exc:
            logger.warning("Session cleanup deferred (%s)", type(exc).__name__)


@asynccontextmanager
async def lifespan(app: FastAPI):
    validate_config()
    if not service_manager.initialize():
        raise RuntimeError("Cannot initialize the Aide database")
    cleanup = asyncio.create_task(periodic_cleanup())
    try:
        if agents_enabled():
            from core.web_socket_core import connection_manager
            await start_mcp_server()
            connection_manager.heartbeat_task = asyncio.create_task(connection_manager._heartbeat_loop())
        yield
    finally:
        cleanup.cancel()
        await asyncio.gather(cleanup, return_exceptions=True)
        if agents_enabled():
            from core.performance_manager import performance_manager
            from api.websocket_api import custom_message_handler
            if connection_manager.heartbeat_task:
                connection_manager.heartbeat_task.cancel()
                await asyncio.gather(connection_manager.heartbeat_task, return_exceptions=True)
                connection_manager.heartbeat_task = None
            await custom_message_handler.cancel_tasks()
            await performance_manager.aclose()
            await stop_mcp_server()
        service_manager.close()


app = FastAPI(title="Aide", version="2.0.0", lifespan=lifespan,
              docs_url=None if production() else "/docs", redoc_url=None,
              openapi_url=None if production() else "/openapi.json")


@app.exception_handler(RequestValidationError)
async def invalid_request(request, exc):
    # Validation exceptions can contain passwords and the complete uploaded text.
    return JSONResponse({"detail": "输入格式有误，请检查必填项、长度和日期。"}, status_code=422)


@app.middleware("http")
async def web_policy(request: Request, call_next):
    request_id = uuid4().hex
    if request.method not in {"GET", "HEAD", "OPTIONS"} and not trusted_origin(request):
        response = JSONResponse({"detail": "请从本站发起请求"}, status_code=403)
    else:
        try:
            response = await call_next(request)
        except Exception as exc:
            logger.error("Request %s failed (%s)", request_id, type(exc).__name__)
            response = JSONResponse({"detail": "服务暂时不可用", "request_id": request_id}, status_code=500)
    response.headers["X-Request-ID"] = request_id
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()"
    if request.url.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store"
    elif request.url.path.startswith("/assets/") and response.status_code == 200:
        response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
    else:
        response.headers["Cache-Control"] = "no-cache"
    if production():
        response.headers["Content-Security-Policy"] = (
            "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; "
            "img-src 'self' blob: data:; font-src 'self' data:; worker-src 'self' blob:; "
            "connect-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
        )
    return response


for router in (system_router, auth_router, admin_router, conversation_router, note_router,
               todo_router, health_record_router, medical_document_router, evidence_router):
    app.include_router(router, prefix="/api")

if agents_enabled():
    from api.websocket_api import websocket_router
    app.include_router(websocket_router)

# Never concatenate untrusted paths with a filesystem directory. StaticFiles
# performs containment checks. Only the SPA's own routes fall back to index.
static_dir = Path(os.getenv("AIDE_STATIC_DIR", ROOT / "static")).resolve()
if (static_dir / "index.html").is_file():
    # Some Windows registry mappings serve .mjs as text/plain. Module workers
    # require the correct media type, especially with nosniff enabled.
    mimetypes.add_type("text/javascript", ".mjs")
    mimetypes.add_type("text/javascript", ".js")
    mimetypes.add_type("application/wasm", ".wasm")
    mimetypes.add_type("text/css", ".css")

    @app.get("/", include_in_schema=False)
    @app.get("/login", include_in_schema=False)
    @app.get("/demo", include_in_schema=False)
    @app.get("/workspace", include_in_schema=False)
    async def frontend():
        return FileResponse(static_dir / "index.html")

    app.mount("/", StaticFiles(directory=static_dir), name="static")


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="127.0.0.1", port=8000, access_log=False, ws_max_size=131072)
