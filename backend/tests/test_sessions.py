"""Use actual HTTP cookies, account hashes and a temporary SQLite database."""

import os
import tempfile
import unittest
from datetime import timedelta
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient
from sqlalchemy import select, update

from core.auth_core.auth import auth_service, now_utc
from core.runtime import validate_config
from service.models.account import Account, LoginSession
from api.auth_api import LoginBudget
from main import app


class SessionTests(unittest.TestCase):
    username = "synthetic-owner"
    password = "synthetic phrase only!"

    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        env = patch.dict(os.environ, SQLITE_PATH=str(Path(directory.name) / "accounts.sqlite"),
                         NODE_ENV="test", DB_TYPE="sqlite", AIDE_ENABLE_AGENTS="false",
                         AIDE_ENABLE_LOCAL_TEST_LOGIN="true", AIDE_PUBLIC_ORIGIN="")
        env.start()
        self.addCleanup(env.stop)
        budget = patch("api.auth_api._budget", LoginBudget())
        budget.start()
        self.addCleanup(budget.stop)
        from service.service_manager import service_manager
        service_manager.close()
        self.client = self.enterContext(TestClient(app))
        self.user = auth_service.create_account(self.username, self.password)
        self.other = auth_service.create_account("other-owner", self.password + "2", "admin")

    def login(self, user=None, password=None, browser=False):
        return self.client.post("/api/auth/login", json={"username": user or self.username,
            "password": password or self.password}, headers={"X-Aide-Session": "cookie"} if browser else {})

    def test_owner_password_isolation_no_demo_and_no_cleartext_at_rest(self):
        for name, phrase in [("admin", "admin123456"), (self.username, "admin123456"),
                             (self.username, self.password + "2"), ("owner", self.password)]:
            self.assertEqual(self.login(name, phrase).status_code, 401)
        token = self.login().json()["data"]["access_token"]
        with auth_service.db.get_session() as db:
            account = db.get(Account, int(self.user["user_id"]))
            self.assertTrue(account.password_hash.startswith("$argon2id$"))
            self.assertNotIn(self.password, account.password_hash)
            self.assertNotEqual(db.scalar(select(LoginSession.digest)), token)
        self.assertEqual(self.client.get("/api/auth/me", params={"token": token}).status_code, 401)
        self.assertEqual(self.client.get("/api/auth/me", headers={"Authorization": "Bearer " + token}).status_code, 200)

    def test_browser_session_privacy_expiry_and_immediate_logout(self):
        login = self.login(browser=True)
        self.assertEqual(login.status_code, 200)
        self.assertNotIn("access_token", login.text)
        self.assertIn("HttpOnly", login.headers["set-cookie"])
        self.assertIn("samesite=strict", login.headers["set-cookie"].lower())
        self.assertEqual(login.headers["cache-control"], "no-store")
        token = self.client.cookies["aide_session"]
        self.assertNotIn(token, login.text)
        self.assertEqual(self.client.get("/api/auth/me").json()["user_info"], self.user)
        response = self.client.post("/api/auth/refresh")
        self.assertEqual(response.status_code, 200)
        self.assertNotIn(token, response.text)
        self.assertEqual(self.client.post("/api/auth/logout").status_code, 200)
        self.assertIsNone(auth_service.verify_token(token))
        self.assertIsNone(auth_service.refresh_token(token))
        self.assertEqual(self.client.get("/api/auth/me").status_code, 401)
        self.login(browser=True)
        with auth_service.db.get_session() as db:
            db.execute(update(LoginSession).values(expires_at=now_utc() - timedelta(seconds=1)))
            db.commit()
        self.assertEqual(self.client.get("/api/auth/me").status_code, 401)
        self.assertEqual(self.client.post("/api/auth/refresh").status_code, 401)

    def test_stale_tab_cannot_read_mutate_extend_or_end_the_replacement_session(self):
        self.login(browser=True)
        stale = {"X-Aide-Expected-User": self.user["user_id"]}
        self.assertEqual(self.client.get("/api/evidence", headers=stale).status_code, 200)
        self.login("other-owner", self.password + "2", browser=True)
        for method, path in [("GET", "/api/evidence"), ("GET", "/api/auth/me"),
                             ("POST", "/api/admin/cache/clear"), ("POST", "/api/auth/refresh"),
                             ("POST", "/api/auth/logout")]:
            with self.subTest(path=path):
                response = self.client.request(method, path, headers=stale)
                self.assertEqual(response.status_code, 401)
                self.assertNotIn("set-cookie", response.headers)
        self.assertEqual(self.client.get("/api/auth/me").json()["user_info"], self.other)
        self.client.cookies.clear()
        self.assertEqual(self.client.get("/api/evidence", headers=stale).status_code, 401)

    def test_permission_and_owner_boundaries(self):
        self.login(browser=True)
        self.assertEqual(self.client.post("/api/admin/cache/clear").status_code, 403)
        self.assertEqual(self.client.get("/api/health-records/" + self.other["user_id"]).status_code, 403)
        self.assertEqual(self.client.get("/api/health-records/" + self.user["user_id"]).status_code, 200)
        self.login("other-owner", self.password + "2", browser=True)
        self.assertEqual(self.client.post("/api/admin/cache/clear").status_code, 200)
        self.assertEqual(self.client.get("/api/health-records/" + self.user["user_id"]).status_code, 403)

    def test_cookie_write_origin_and_redacted_validation(self):
        self.login(browser=True)
        res = self.client.post("/api/auth/logout", headers={"origin": "https://unrelated.example"})
        self.assertEqual(res.status_code, 403)
        self.assertEqual(self.client.get("/api/auth/me").status_code, 200)
        res = self.client.post("/api/auth/login", json={"username": "", "password": self.password})
        self.assertEqual(res.status_code, 422)
        self.assertNotIn(self.password, res.text)
        self.assertEqual(self.client.get("/api/health").json()["status"], "healthy")
        self.assertEqual(self.client.get("/api/missing").status_code, 404)

    def test_reset_revokes_all_devices_and_duplicate_creation_is_denied(self):
        tokens = [self.login().json()["data"]["access_token"] for _ in range(2)]
        with self.assertRaises(ValueError):
            auth_service.create_account(self.username.upper(), "different owner")
        auth_service.reset_password(self.username, "replacement phrase")
        for token in tokens:
            self.assertIsNone(auth_service.verify_token(token))
        self.assertEqual(self.login().status_code, 401)
        self.assertEqual(self.login(password="replacement phrase").status_code, 200)

    def test_production_origin_and_cookie_flags(self):
        with patch.dict(os.environ, NODE_ENV="production", AIDE_ENABLE_LOCAL_TEST_LOGIN="false", AIDE_PUBLIC_ORIGIN=""):
            with self.assertRaises(RuntimeError):
                validate_config()
            with patch.dict(os.environ, AIDE_PUBLIC_ORIGIN="https://aide.example"):
                validate_config()
                login = self.login(browser=True)
                self.assertIn("__Host-aide=", login.headers["set-cookie"])
                self.assertIn("Secure", login.headers["set-cookie"])
                self.assertNotIn("access_token", login.text)

    def test_public_probes_do_not_disclose_private_destinations_or_keys(self):
        with patch.dict(os.environ, AIDE_PARSER_MODE="provider", MEDICAL_PARSER_MODEL="openai/fixture",
                        MEDICAL_PARSER_API_KEY="unused-private-key",
                        MEDICAL_PARSER_BASE_URL="https://model.example:444/private-path/v1"):
            summary = self.client.get("/api/capabilities")
            self.assertNotIn("parserTarget", summary.json())
            self.assertNotIn("model.example", summary.text)
            self.login(browser=True)
            response = self.client.get("/api/capabilities")
            target = response.json()["parserTarget"]
            self.assertEqual(target["origin"], "https://model.example:444")
            self.assertEqual(target["model"], "fixture")
            self.assertEqual(len(target["revision"]), 64)
            self.assertNotIn("private-path", response.text)
            self.assertNotIn("unused-private-key", response.text)

    def test_invalid_public_origins_and_insecure_model_destinations_are_rejected(self):
        from core.model_target import ModelTarget
        with patch.dict(os.environ, NODE_ENV="production", AIDE_ENABLE_LOCAL_TEST_LOGIN="false"):
            for origin in ("https://example.invalid:bad", "https://example.invalid/path", "https://a b",
                           "https://user@example.invalid", " https://example.invalid", "https://example.invalid?"):
                with self.subTest(origin=origin), patch.dict(os.environ, AIDE_PUBLIC_ORIGIN=origin):
                    with self.assertRaises(RuntimeError):
                        validate_config()
        for url in ("http://models.example/v1", "https://a@models.example/v1", "https://host/v1?key=example",
                    "https://host:bad/v1", "http://127.0.0.1.example/v1"):
            with self.subTest(url=url), self.assertRaises(RuntimeError):
                ModelTarget(url, "fixture").describe()
        self.assertEqual(ModelTarget("http://127.0.0.1:8081/v1", "fixture").origin, "http://127.0.0.1:8081")

    def test_login_budget_includes_misses_and_is_bounded(self):
        with patch("api.auth_api._budget", LoginBudget(limit=1)):
            self.assertEqual(self.login(password="incorrect").status_code, 401)
            self.assertEqual(self.login().status_code, 429)
        budget = LoginBudget(limit=1, capacity=2)
        for key in ("a", "b", "c"):
            self.assertTrue(budget.allow(key))
        self.assertEqual(len(budget.hits), 2)
        self.assertFalse(budget.allow("c"))

    def test_local_account_can_create_private_notes_and_todos_without_external_lookup(self):
        self.login(browser=True)
        for resource in ("notes", "todos"):
            url = f"/api/{resource}/{self.user['user_id']}"
            response = self.client.post(url, json={"title": "合成记录", "content": "测试内容"})
            self.assertTrue(response.json().get("success"), response.text)
            self.assertIn("合成记录", self.client.get(url).text)

    def test_personal_updates_match_owner_in_the_write_query(self):
        from service.services.note_service import NoteService
        from service.services.todo_service import TodoService
        db = auth_service.db
        notes, todos = NoteService(db), TodoService(db)
        owner, other = int(self.user["user_id"]), int(self.other["user_id"])
        note = notes.create_note(owner, "自己的笔记")
        todo = todos.create_todo(owner, "自己的待办")
        self.assertIsNone(notes.update_note(note.id, title="other", owner_id=other))
        self.assertFalse(notes.delete_note(note.id, owner_id=other))
        self.assertIsNone(todos.update_todo(todo.id, title="other", owner_id=other))
        self.assertFalse(todos.complete_todo(todo.id, owner_id=other))
        self.assertFalse(todos.delete_todo(todo.id, owner_id=other))
        self.assertEqual(notes.get_note(note.id).title, "自己的笔记")
        self.assertFalse(todos.get_todo(todo.id).completed)
        self.assertTrue(todos.complete_todo(todo.id, owner_id=owner))
