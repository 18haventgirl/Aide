"""Test the freshly extracted bundle with its own Python and no source imports.

Invoked from package_release.py --verify. Do not run on a user's data folder.
"""
import json
import os
from pathlib import Path
import re
import secrets
import socket
import subprocess
import sys
import threading
import time
from urllib.error import HTTPError
from urllib.request import ProxyHandler, Request, build_opener

import uvicorn

root = Path.cwd()
if not (root / "manifest.json").is_file() or not root.parent.name.startswith("Aide package "):
    raise SystemExit("Run scripts/package_release.py --verify")
sys.path.insert(0, str(root / "scripts"))
import aide

directory = Path(os.environ["AIDE_DATA_DIR"])
assert directory == root.parent / "test data" and not directory.exists()
password = secrets.token_urlsafe(24)
cli = [sys.executable, "scripts/aide.py"]
subprocess.run(cli + ["create", "release-user", "--password-stdin"], input=(password + "\n").encode(), check=True)
os.environ.update(aide.settings(directory))
sys.path.insert(0, str(root / "backend"))
from main import app
from backup import copy_database
from core.auth_core.auth import AuthService
from core.database_core import DatabaseClient, DatabaseConfig

direct = build_opener(ProxyHandler({}))
with socket.socket() as listener:
    listener.bind(("127.0.0.1", 0))
    port = listener.getsockname()[1]
    base = f"http://127.0.0.1:{port}"
    server = uvicorn.Server(uvicorn.Config(app, access_log=False, log_level="warning"))
    thread = threading.Thread(target=server.run, kwargs={"sockets": [listener]}, daemon=True)
    thread.start()
    try:
        deadline = time.monotonic() + 12
        while not server.started:
            if time.monotonic() > deadline or not thread.is_alive():
                raise RuntimeError("Packaged server failed to start")
            time.sleep(.02)
        subprocess.run(cli + ["status", "--port", str(port)], check=True, timeout=8)
        conflict = subprocess.run(cli + ["serve", "--port", str(port)], capture_output=True, timeout=8)
        assert conflict.returncode != 0 and b"unavailable" in conflict.stderr

        def get(path, token=None):
            headers = {"Authorization": "Bearer " + token} if token else {}
            with direct.open(Request(base + path, headers=headers), timeout=5) as response:
                return response.read()

        def post(path, data, token=None):
            headers = {"Content-Type": "application/json"}
            if token:
                headers["Authorization"] = "Bearer " + token
            request = Request(base + path, headers=headers, data=json.dumps(data).encode())
            with direct.open(request, timeout=10) as response:
                return json.load(response)["data"]

        html = get("/workspace").decode()
        assets = re.findall(r'(?:href|src)="(/[^"]+)"', html)
        assert len(assets) >= 3 and all(get(path) for path in assets)
        assert json.loads(get("/api/capabilities")) == {"parser": "local", "agents": False, "ocr": False}
        try:
            get("/api/evidence")
        except HTTPError as exc:
            assert exc.code == 401
        else:
            raise AssertionError("Unauthenticated request unexpectedly succeeded")
        login = post("/api/auth/login", {"username": "release-user", "password": password})
        token = login["access_token"]
        draft = post("/api/medical-documents/parse-text", {
            "text": "虚构门诊病历\n就诊日期：2026-11-20\n主诉：这是测试用的虚构记录。"
        }, token)
        fields = {k: v["value"] for k, v in draft["result"]["fields"].items()}
        post(f"/api/medical-documents/{draft['id']}/confirm",
             {"fields": fields, "observed_date": "2026-11-20"}, token)
        assert len(json.loads(get("/api/evidence", token))["data"]["records"]) == 1
        saved = directory / "saved.sqlite"
        subprocess.run(cli + ["backup", str(saved)], timeout=15, check=True)
        assert json.loads(get("/api/auth/me", token))["user_info"]["username"] == "release-user"
    finally:
        server.should_exit = True
        thread.join(timeout=10)
        assert not thread.is_alive()

restored = directory / "restored.sqlite"
copy_database(saved, restored, restore=True)
config = DatabaseConfig()
config.sqlite_path = str(restored)
db = DatabaseClient(config)
try:
    assert db.initialize()
    service = AuthService(db)
    assert not service.verify_token(token)
    assert service.login("release-user", password)
    with db.engine.connect() as connection:
        assert connection.exec_driver_sql("SELECT COUNT(*) FROM health_records").scalar() == 1
finally:
    db.close()
