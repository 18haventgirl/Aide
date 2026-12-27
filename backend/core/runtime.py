"""Small runtime switches shared by the API, browser capabilities and CLI."""

import os
from pathlib import Path
from urllib.parse import urlsplit

from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parents[1]
load_dotenv(ROOT / ".env")
os.environ.setdefault("OPENAI_AGENTS_DISABLE_TRACING", "1")
os.environ.setdefault("LITELLM_LOCAL_MODEL_COST_MAP", "True")
os.environ.setdefault("ANONYMIZED_TELEMETRY", "False")
os.environ.setdefault("FASTMCP_CHECK_FOR_UPDATES", "off")


def enabled(name: str) -> bool:
    return os.getenv(name, "false").lower() == "true"


def agents_enabled() -> bool:
    return enabled("AIDE_ENABLE_AGENTS")


def parser_mode() -> str:
    return os.getenv("AIDE_PARSER_MODE", "local").lower()


def validate_config():
    if os.getenv("NODE_ENV", "development").lower() not in {"development", "test", "production"}:
        raise RuntimeError("Set NODE_ENV to development, test or production")
    if os.getenv("NODE_ENV", "").lower() == "production":
        origin = urlsplit(os.getenv("AIDE_PUBLIC_ORIGIN", ""))
        if (origin.scheme != "https" or not origin.hostname or origin.username or origin.password
                or origin.path not in ("", "/") or origin.query or origin.fragment):
            raise RuntimeError("Production requires an HTTPS AIDE_PUBLIC_ORIGIN without a path")
        if enabled("DB_ECHO") or enabled("AIDE_ENABLE_LOCAL_TEST_LOGIN"):
            raise RuntimeError("Disable debug SQL logs and the legacy demo login in production")
    if parser_mode() not in {"local", "provider"}:
        raise RuntimeError("AIDE_PARSER_MODE must be local or provider")
    if agents_enabled() and os.getenv("AIDE_MODEL_ADAPTER", "openai") not in {"openai", "litellm"}:
        raise RuntimeError("AIDE_MODEL_ADAPTER must be openai or litellm")
    if agents_enabled() and not os.getenv("OPENAI_API_KEY"):
        raise RuntimeError("Agent mode requires OPENAI_API_KEY")
    if parser_mode() == "provider" and not (os.getenv("MEDICAL_PARSER_API_KEY") or os.getenv("OPENAI_API_KEY")):
        raise RuntimeError("Provider parsing requires a configured API key")
