"""Public probes reveal service readiness, never user or connection details."""

from importlib.util import find_spec

from fastapi import APIRouter, HTTPException
from sqlalchemy import text

from core.runtime import agents_enabled, parser_mode
from service.service_manager import service_manager

system_router = APIRouter(tags=["系统"])


@system_router.get("/health")
def health_check():
    try:
        with service_manager.get_db_client().engine.connect() as connection:
            connection.execute(text("SELECT 1"))
    except Exception:
        raise HTTPException(503, "存储暂不可用") from None
    return {"status": "healthy", "database": "healthy"}


@system_router.get("/capabilities")
def capabilities():
    return {"agents": agents_enabled(), "parser": parser_mode(),
            "ocr": all(find_spec(name) is not None for name in ("rapidocr_onnxruntime", "PIL", "pypdfium2"))}
