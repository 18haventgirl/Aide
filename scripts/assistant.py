"""Run Aide's optional, authenticated chat profile on loopback.

Run with Python 3.11 and backend/requirements-assistant.txt installed.
Provide OPENAI_API_BASE_URL, OPENAI_CHAT_MODEL and OPENAI_API_KEY in the
server environment, or use --endpoint, --model and --ask-key. The key is never
a command-line argument. No external document parser or model tracing.
"""
from __future__ import annotations

import argparse
import getpass
import os
from pathlib import Path
import re
import sys
import warnings

ROOT = Path(__file__).resolve().parents[1]
BACKEND = ROOT / "backend"
sys.path.insert(0, str(BACKEND))

from core.model_target import ModelTarget


def options(parser: argparse.ArgumentParser):
    parser.add_argument("--endpoint", default=os.getenv("OPENAI_API_BASE_URL"))
    parser.add_argument("--tool-protocol", choices=("native", "structured"),
                        default=os.getenv("AIDE_TOOL_PROTOCOL", "native"),
                        help="Use native function calls or explicitly enable validated JSON decisions")
    parser.add_argument("--model", default=os.getenv("OPENAI_CHAT_MODEL"))
    parser.add_argument("--text-model", default=os.getenv("AIDE_TEXT_CHAT_MODEL"),
                        help="Optional text-only model at the same endpoint, no tools or automatic failover")
    source = parser.add_mutually_exclusive_group()
    source.add_argument("--ask-key", action="store_true", help="Prompt without echo instead of reading OPENAI_API_KEY")
    source.add_argument("--stored-key", action="store_true", help="Use the current Windows account key for this endpoint")


def target_from(args: argparse.Namespace) -> ModelTarget:
    if not args.endpoint or not args.model:
        raise ValueError("Set --endpoint and --model explicitly or provide their environment variables.")
    target = ModelTarget(args.endpoint.rstrip("/"), args.model.removeprefix("openai/"))
    try:
        target.describe()
    except RuntimeError:
        raise ValueError("Use an HTTPS API base URL (or loopback HTTP) without credentials, query or fragment.") from None
    if not re.fullmatch(r"[A-Za-z0-9_./:+-]{1,128}", target.model) or target.model.lower().startswith("sk-"):
        raise ValueError("Invalid chat model name.")
    return target


def text_model_from(args: argparse.Namespace) -> str:
    if not args.text_model:
        return ""
    return target_from(argparse.Namespace(endpoint=args.endpoint, model=args.text_model)).model


def profile_key(args, target: ModelTarget) -> str:
    if args.stored_key:
        from windows_key import load_key
        return load_key(target.base_url)
    return read_key(args.ask_key)


def read_key(ask: bool) -> str:
    if ask:
        with warnings.catch_warnings():
            warnings.simplefilter("error", getpass.GetPassWarning)
            try:
                key = getpass.getpass("API key (hidden): ")
            except (getpass.GetPassWarning, EOFError, OSError):
                raise ValueError("A secure console is required for --ask-key.") from None
    else:
        key = os.getenv("OPENAI_API_KEY", "")
    key = key.strip()
    if not key or not key.isascii() or any(not 33 <= ord(c) <= 126 for c in key):
        raise ValueError("Supply OPENAI_API_KEY to the server or use --ask-key.")
    return key


def configure(data: Path, target: ModelTarget, key: str, *, text_model: str = "", testing: bool = False,
              static: Path | None = None, tool_protocol: str = "native"):
    """Configure before any Aide or provider imports that capture the environment."""
    target.describe()
    if tool_protocol not in {"native", "structured"}:
        raise ValueError("Invalid tool protocol")
    static = (static or ROOT / "ui/dist").resolve()
    if not (static / "index.html").is_file():
        raise ValueError("Provide a built UI with index.html before starting the chat profile.")
    data = data.resolve()
    if data.is_relative_to(static) or static.is_relative_to(data):
        raise ValueError("Keep the UI and private data in separate directories.")
    if any(static.glob(".env*")) or any(static.glob("*.sqlite*")) or (static / ".git").exists():
        raise ValueError("Only serve a directory of compiled public UI assets.")
    data.mkdir(parents=True, exist_ok=True, mode=0o700)
    os.environ.update(
        PYTHON_DOTENV_DISABLED="1", NODE_ENV="test" if testing else "development",
        DB_TYPE="sqlite", DB_ECHO="false", SQLITE_PATH=str(data / "aide.sqlite"),
        AIDE_STATIC_DIR=str(static), AIDE_PUBLIC_ORIGIN="", AIDE_ENABLE_LOCAL_TEST_LOGIN="false",
        AIDE_ENABLE_AGENTS="true", AIDE_MODEL_ADAPTER="openai", AIDE_PARSER_MODE="local",
        AIDE_TEXT_CHAT_MODEL=text_model, AIDE_TOOL_PROTOCOL=tool_protocol,
        AIDE_EXTERNAL_MCP="false", AIDE_ENABLE_NOTE_EMBEDDINGS="false",
        MEDICAL_WARMUP="false", MEDICAL_USE_RERANKER="false", NOTES_LOCAL_SEARCH="false",
        NOTE_DENSE_SEARCH="false", CHROMA_CLIENT_MODE="local", CHROMA_PERSIST_DIR=str(data / "vectors"),
        OPENAI_API_KEY=key, OPENAI_API_BASE_URL=target.base_url,
        OPENAI_BASE_URL=target.base_url, OPENAI_CHAT_MODEL=target.model,
        OPENAI_AGENTS_DISABLE_TRACING="1", OPENAI_AGENTS_DONT_LOG_MODEL_DATA="1",
        OPENAI_AGENTS_DONT_LOG_TOOL_DATA="1", LITELLM_LOCAL_MODEL_COST_MAP="True",
        HF_HUB_OFFLINE="1", ANONYMIZED_TELEMETRY="False", FASTMCP_CHECK_FOR_UPDATES="off",
    )
    for name in ("OPENAI_LOG", "OPENAI_ORG_ID", "OPENAI_PROJECT_ID", "OPENAI_ADMIN_KEY"):
        os.environ.pop(name, None)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8010)
    parser.add_argument("--static-dir", type=Path, help="Serve a dedicated compiled UI directory (default ui/dist)")
    parser.add_argument("--data-dir", type=Path, default=ROOT / "data/assistant")
    options(parser)
    args = parser.parse_args()
    if not 1024 <= args.port <= 65535:
        parser.error("Choose a port from 1024 to 65535.")
    try:
        target = target_from(args)
        print(f"Aide chat: {target.origin}  {target.model}", flush=True)
        text_model = text_model_from(args)
        if text_model:
            print(f"Text-only chat: {target.origin}  {text_model}", flush=True)
        configure(args.data_dir, target, profile_key(args, target), text_model=text_model,
                  static=args.static_dir, tool_protocol=args.tool_protocol)
    except ValueError as exc:
        parser.error(str(exc))

    import uvicorn
    os.environ["AIDE_PUBLIC_ORIGIN"] = f"http://127.0.0.1:{args.port}"
    os.chdir(BACKEND)
    uvicorn.run("main:app", host="127.0.0.1", port=args.port, access_log=False,
                proxy_headers=False, ws="websockets-sansio", ws_max_size=131072)


if __name__ == "__main__":
    main()
