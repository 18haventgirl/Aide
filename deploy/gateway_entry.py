"""Container entry point for the opt-in, OpenAI-compatible gateway image."""
from __future__ import annotations

import os
from pathlib import Path
import re

from core.model_target import ModelTarget


SECRET = Path("/run/secrets/aide_model_key")


def _model(name: str) -> str:
    value = os.environ.get(name, "").removeprefix("openai/")
    if not re.fullmatch(r"[A-Za-z0-9_./:+-]{1,128}", value) or value.lower().startswith("sk-"):
        raise ValueError(f"Set {name} to a model identifier.")
    return value


def _credential(path: Path) -> str:
    # Never print the file's bytes, an exception with their repr, or the URL.
    try:
        if not path.is_file():
            raise OSError()
        with path.open("rb") as stream:
            raw = stream.read(4099)
        value = raw.removesuffix(b"\n").removesuffix(b"\r")
        if not (1 <= len(value) <= 4096) or any(c < 33 or c > 126 for c in value):
            raise ValueError()
        return value.decode("ascii")
    except OSError:
        raise ValueError("Mount a readable model key file for container UID 10001.") from None
    except ValueError:
        raise ValueError("The model key file must contain one nonempty ASCII token.") from None


def configure(path: Path = SECRET) -> None:
    if os.getenv("OPENAI_API_KEY"):
        raise ValueError("Use the mounted model key file only. Remove OPENAI_API_KEY from container configuration.")
    base = os.getenv("OPENAI_API_BASE_URL", "").rstrip("/")
    protocol = os.getenv("AIDE_TOOL_PROTOCOL", "native")
    if protocol not in {"native", "structured"}:
        raise ValueError("AIDE_TOOL_PROTOCOL must be native or structured.")
    tools = _model("OPENAI_CHAT_MODEL")
    text = _model("AIDE_TEXT_CHAT_MODEL")
    try:
        target = ModelTarget(base, tools)
        target.describe()
        if os.getenv("NODE_ENV", "").lower() == "production" and not base.startswith("https://"):
            raise RuntimeError()
    except RuntimeError:
        raise ValueError("Set an explicit HTTPS gateway base URL without credentials, query or fragment.") from None
    key = _credential(path)
    os.environ.update(
        OPENAI_API_KEY=key, OPENAI_API_BASE_URL=base, OPENAI_BASE_URL=base,
        OPENAI_CHAT_MODEL=tools, AIDE_TEXT_CHAT_MODEL=text, AIDE_ENABLE_AGENTS="true", AIDE_TOOL_PROTOCOL=protocol,
        PYTHON_DOTENV_DISABLED="1", AIDE_MODEL_ADAPTER="openai", AIDE_PARSER_MODE="local",
        OPENAI_AGENTS_DISABLE_TRACING="1", AIDE_EXTERNAL_MCP="false",
        MEDICAL_WARMUP="false", MEDICAL_USE_RERANKER="false",
        AIDE_ENABLE_NOTE_EMBEDDINGS="false", NOTE_DENSE_SEARCH="false",
        HF_HUB_OFFLINE="1", ANONYMIZED_TELEMETRY="False", FASTMCP_CHECK_FOR_UPDATES="off",
    )


if __name__ == "__main__":
    try:
        configure()
    except ValueError as exc:
        raise SystemExit(str(exc)) from None

    import uvicorn
    uvicorn.run("main:app", host="0.0.0.0", port=8000, workers=1, access_log=False, proxy_headers=False)
