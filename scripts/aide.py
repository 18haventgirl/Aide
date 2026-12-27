"""Aide local core launcher. Use Python 3.11. One foreground, loopback-only server.

On first run it installs the hashed core dependencies into .venv-core beside
the project. A release ships with prebuilt assets. A source checkout also
needs Node 24.14+ and npm for the first build. Extended profiles and production
deployments use the explicit commands in docs/deployment.md.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys
from urllib.request import ProxyHandler, build_opener

ROOT = Path(__file__).resolve().parents[1]
BACKEND = ROOT / "backend"
LOCK = BACKEND / "requirements-core.lock"
ENV = ROOT / ".venv-core"
PYTHON = ENV / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
STAMP = ENV / ".aide-core-version"
BUNDLED = BACKEND / "static"
UI = ROOT / "ui"
STATIC = BUNDLED if BUNDLED.is_dir() else UI / "dist"


def command(args, *, cwd=ROOT, env=None):
    subprocess.run([str(arg) for arg in args], cwd=cwd, env=env, check=True)


def npm_command():
    """Allow a known-good local npm CLI without touching the system installation."""
    custom = os.getenv("AIDE_NPM_CLI")
    if custom:
        cli = Path(custom)
        node = shutil.which("node")
        if not node or not cli.is_absolute() or cli.name != "npm-cli.js" or not cli.is_file():
            raise SystemExit("AIDE_NPM_CLI requires Node.js and an absolute path to npm-cli.js.")
        return [node, cli]
    npm = shutil.which("npm.cmd" if os.name == "nt" else "npm")
    if not npm:
        raise SystemExit("Install Node.js 24.14+ with npm, set AIDE_NPM_CLI, or use the prebuilt release.")
    return [npm]


def prepare(*, rebuild=False):
    if sys.version_info < (3, 11):
        raise SystemExit("Aide requires Python 3.11 or newer. Use Python 3.11 for the tested runtime.")
    fingerprint = hashlib.sha256(LOCK.read_bytes().replace(b"\r\n", b"\n")).hexdigest()
    if rebuild or not PYTHON.is_file() or not STAMP.is_file() or STAMP.read_text().strip() != fingerprint:
        print("Preparing Aide in .venv-core ...", flush=True)
        uv = shutil.which("uv")
        if not PYTHON.is_file():
            if uv:
                command([uv, "venv", "--python", sys.executable, ENV])
            else:
                command([sys.executable, "-m", "venv", ENV])
        if not (ENV / "pyvenv.cfg").is_file():
            raise SystemExit("Expected a virtual environment at .venv-core")
        install = [uv, "pip", "install", "--python", PYTHON] if uv else [PYTHON, "-m", "pip", "install"]
        command([*install, "--only-binary=:all:", "--require-hashes", "-r", LOCK])
        STAMP.write_text(fingerprint + "\n", encoding="ascii")

    if not (STATIC / "index.html").is_file() or (rebuild and STATIC != BUNDLED):
        if not (UI / "package-lock.json").is_file():
            raise SystemExit("Missing prebuilt interface. Extract the entire Aide release into a new folder.")
        npm = npm_command()
        if not (UI / "node_modules/vite").is_dir():
            command([*npm, "ci", "--no-fund", "--no-audit"], cwd=UI)
        command([*npm, "run", "build"], cwd=UI)


def settings(data_dir: Path):
    # Never load inherited development providers or a different account DB.
    return {**os.environ, "PYTHONUTF8": "1", "PYTHONDONTWRITEBYTECODE": "1",
            "PYTHON_DOTENV_DISABLED": "1", "NODE_ENV": "development",
            "DB_TYPE": "sqlite", "DB_ECHO": "false", "SQLITE_PATH": str(data_dir / "aide.sqlite"),
            "AIDE_STATIC_DIR": str(STATIC), "AIDE_PUBLIC_ORIGIN": "",
            "AIDE_ENABLE_AGENTS": "false", "AIDE_PARSER_MODE": "local",
            "AIDE_ENABLE_NOTE_EMBEDDINGS": "false", "AIDE_ENABLE_LOCAL_TEST_LOGIN": "false",
            "NOTES_LOCAL_SEARCH": "false", "NOTE_DENSE_SEARCH": "false"}


def status(port: int):
    url = f"http://127.0.0.1:{port}"
    direct = build_opener(ProxyHandler({}))
    with direct.open(url + "/api/health", timeout=3) as response:
        health = json.load(response)
    with direct.open(url + "/demo", timeout=3) as response:
        if b"<title>Aide" not in response.read(16384):
            raise SystemExit("That port is not serving the Aide interface.")
    if health.get("database") != "healthy" or health.get("status") != "healthy":
        raise SystemExit("Aide is not ready.")
    print(f"Aide is ready at {url}/ (database OK)")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", nargs="?", default="serve",
                        choices=("setup", "check", "serve", "status", "create", "reset", "backup"))
    parser.add_argument("value", nargs="?", help="Username for create/reset, or fresh backup path for backup")
    parser.add_argument("--password-stdin", action="store_true", help="For a trusted local pipe only")
    parser.add_argument("--data-dir", type=Path, default=Path(os.getenv("AIDE_DATA_DIR") or ROOT / "data"))
    parser.add_argument("--port", type=int, default=8000)
    args = parser.parse_args()
    if not 1024 <= args.port <= 65535:
        parser.error("Choose a port from 1024 to 65535")
    if (args.action in {"create", "reset", "backup"}) != bool(args.value):
        parser.error("Specify one value only for create, reset or backup")
    if args.password_stdin and args.action not in {"create", "reset"}:
        parser.error("--password-stdin requires create or reset")
    if args.action == "status":
        return status(args.port)
    if args.action != "check":
        prepare(rebuild=args.action == "setup")
    if not PYTHON.is_file() or not (STATIC / "index.html").is_file():
        raise SystemExit("Run the setup command first.")
    data = args.data_dir.expanduser().resolve()
    env = settings(data)
    if args.action in {"setup", "check"}:
        command([PYTHON, "-c", "import main; main.validate_config(); print('Aide core and UI ready')"],
                cwd=BACKEND, env=env)
        return
    if args.action == "backup":
        return command([PYTHON, "backup.py", "create", Path(args.value).resolve()], cwd=BACKEND, env=env)
    data.mkdir(exist_ok=True, parents=True, mode=0o700)
    if args.action in {"create", "reset"}:
        options = ["--password-stdin"] if args.password_stdin else []
        return command([PYTHON, "accounts.py", args.action, args.value, *options], cwd=BACKEND, env=env)
    # Do not reuse, stop, or reconfigure an unrelated listener.
    with socket.socket() as probe:
        try:
            probe.bind(("127.0.0.1", args.port))
        except OSError:
            parser.error(f"Port {args.port} is unavailable. Select another with --port.")
    print(f"Aide   http://127.0.0.1:{args.port}/\nData   {data}\nCtrl+C to stop.", flush=True)
    command([PYTHON, "-m", "uvicorn", "main:app", "--host", "127.0.0.1", "--port", args.port,
             "--no-access-log", "--no-proxy-headers"], cwd=BACKEND, env=env)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        pass
    except subprocess.CalledProcessError as error:
        raise SystemExit(error.returncode) from None
    except (OSError, ValueError) as error:
        raise SystemExit(f"Aide could not start: {error}") from None
