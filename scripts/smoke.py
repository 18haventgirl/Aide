"""Run the real Aide frontend and API together, using a throwaway local account.

Usage after building ui/dist:
    python scripts/smoke.py [--browser] [--artifacts output/playwright]

Only the core runtime and Node.js are required. Set AIDE_BROWSER_CHANNEL=chrome
to use an installed Chrome instead of Playwright's Chromium.
"""
from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import secrets
import socket
import subprocess
import sys
import tempfile
import threading
import time
from urllib.error import URLError
from urllib.request import ProxyHandler, build_opener

import uvicorn

ROOT = Path(__file__).resolve().parents[1]
BACKEND, UI = ROOT / "backend", ROOT / "ui"


def wait_for_health(base: str, thread: threading.Thread) -> None:
    direct = build_opener(ProxyHandler({}))
    for _ in range(150):
        if not thread.is_alive():
            raise RuntimeError("Local server exited during startup")
        try:
            with direct.open(base + "/api/health", timeout=1) as response:
                if json.load(response).get("database") == "healthy":
                    return
        except (URLError, TimeoutError):
            pass
        time.sleep(0.2)
    raise TimeoutError("The smoke server did not become ready")


def run(browser: bool, artifacts: Path | None) -> None:
    static = Path(os.getenv("AIDE_SMOKE_STATIC") or UI / "dist")
    if not (static / "index.html").exists():
        raise SystemExit("Build the frontend in ui/ before running the smoke test.")
    with tempfile.TemporaryDirectory(prefix="aide-smoke-") as tmp:
        with socket.socket() as listener:
            listener.bind(("127.0.0.1", 0))
            port = listener.getsockname()[1]
        base = f"http://127.0.0.1:{port}"
        password = secrets.token_urlsafe(24)
        env = {**os.environ, "PYTHONUTF8": "1", "PYTHONDONTWRITEBYTECODE": "1",
               "NODE_ENV": "test", "DB_TYPE": "sqlite", "DB_ECHO": "false",
               "SQLITE_PATH": str(Path(tmp) / "aide.sqlite"),
               "AIDE_STATIC_DIR": str(static), "AIDE_PUBLIC_ORIGIN": base,
               "AIDE_ENABLE_AGENTS": "false", "AIDE_PARSER_MODE": "local",
               "AIDE_ENABLE_NOTE_EMBEDDINGS": "false", "AIDE_ENABLE_LOCAL_TEST_LOGIN": "false",
               "OPENAI_AGENTS_DISABLE_TRACING": "1", "PYTHON_DOTENV_DISABLED": "1"}
        subprocess.run([sys.executable, "accounts.py", "create", "smoke-user", "--password-stdin"],
                       cwd=BACKEND, input=password + "\n", text=True, env=env, check=True)
        # A Windows venv launcher can spawn a separate python.exe. Keep
        # uvicorn in a thread so shutdown also closes every SQLite handle.
        os.environ.update(env)
        sys.path.insert(0, str(BACKEND))
        server = uvicorn.Server(uvicorn.Config("main:app", host="127.0.0.1", port=port,
                                               access_log=False, log_level="warning"))
        thread = threading.Thread(target=server.run, daemon=True)
        thread.start()
        try:
            wait_for_health(base, thread)
            env.update(AIDE_SMOKE_USERNAME="smoke-user", AIDE_SMOKE_PASSWORD=password,
                       AIDE_SMOKE_BASE_URL=base, AIDE_SMOKE_WS="0")
            if artifacts:
                env["AIDE_SMOKE_ARTIFACTS"] = str(artifacts.resolve())
            if browser:
                subprocess.run(["node", "e2e/studio.mjs"], cwd=UI, env=env, check=True, timeout=200)
            subprocess.run(["node", "--test", "tests/frontend-api-smoke.test.mjs"],
                           cwd=UI, env=env, check=True, timeout=60)
        finally:
            server.should_exit = True
            thread.join(timeout=10)
            if thread.is_alive():
                raise RuntimeError("Smoke server did not release the database")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--browser", action="store_true")
    parser.add_argument("--artifacts", type=Path, help="Save screenshots and a PDF of fictional records")
    args = parser.parse_args()
    run(args.browser, args.artifacts)
