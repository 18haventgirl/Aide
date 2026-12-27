"""Test the freshly extracted bundle with its own Python and no source imports.

Invoked from package_release.py --verify. Do not run on a user's data folder.
"""
from datetime import date, timedelta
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

        def send(path, data, token=None, *, method="POST"):
            headers = {"Content-Type": "application/json"}
            if token:
                headers["Authorization"] = "Bearer " + token
            request = Request(base + path, method=method, headers=headers, data=json.dumps(data).encode())
            with direct.open(request, timeout=10) as response:
                result = json.load(response)
                return result.get("data", result)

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
        login = send("/api/auth/login", {"username": "release-user", "password": password})
        token = login["access_token"]
        assert get("/aide-dawn.webp")[:4] == b"RIFF"
        personal = "/api/assistant"
        memory = send(personal + "/memories", {
            "body": "分享前先列提纲", "category": "preference", "enabled": True, "pinned": False,
        }, token)
        workspace = json.loads(get(personal, token))
        assert [m["key"] for m in workspace["memories"]] == [memory["key"]]
        tomorrow = date.fromisoformat(workspace["now"][:10]) + timedelta(days=1)
        plan = {"goal": "准备项目分享", "title": "分享准备", "source": "manual",
                "schedule": {"start": tomorrow.isoformat(), "clock": "10:00", "minutes": 45, "weekdays": False},
                "steps": [{"title": "列提纲", "minutes": 20}, {"title": "写讲稿", "minutes": 25}]}
        preview = send(personal + "/preview", plan, token)
        assert not json.loads(get(personal, token))["plans"]
        approval = {"plan": plan, "version": 0, "activate": True, "preview": preview["preview"]}
        route = personal + "/plans/" + secrets.token_hex(16)
        saved_plan = send(route, approval, token, method="PUT")
        assert send(route, approval, token, method="PUT")["steps"] == saved_plan["steps"]
        step = saved_plan["steps"][0]
        send(route + "/steps/0", {"operation": "deliver", "version": saved_plan["version"],
                                 "task_stamp": step["task_stamp"], "title": "提纲", "body": "开场、案例与问答"}, token)
        draft = send("/api/medical-documents/parse-text", {
            "text": "虚构门诊病历\n就诊日期：2026-11-20\n主诉：这是测试用的虚构记录。"
        }, token)
        fields = {k: v["value"] for k, v in draft["result"]["fields"].items()}
        send(f"/api/medical-documents/{draft['id']}/confirm",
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
        assert connection.exec_driver_sql("SELECT COUNT(*) FROM assistant_memories").scalar() == 1
        assert connection.exec_driver_sql("SELECT COUNT(*) FROM assistant_plans").scalar() == 1
        assert connection.exec_driver_sql("SELECT COUNT(*) FROM assistant_steps").scalar() == 2
        assert connection.exec_driver_sql("SELECT COUNT(*) FROM todos").scalar() == 2
        assert connection.exec_driver_sql("SELECT COUNT(*) FROM todos WHERE completed = 1").scalar() == 1
        assert connection.exec_driver_sql("SELECT COUNT(*) FROM notes").scalar() == 1
        print("PASS  Restored approved plan, memory, completed step, note and sample health record.")
finally:
    db.close()
