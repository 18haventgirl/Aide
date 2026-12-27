from io import BytesIO
import os
from contextlib import closing
from pathlib import Path
import sqlite3
import tempfile
import unittest

from backup import copy_database, restore_stream, verify
from core.auth_core.auth import AuthService
from core.database_core import DatabaseClient, DatabaseConfig
from service.services.note_service import NoteService


class BackupTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name)
        self.live = root / "正在使用.sqlite"
        self.snapshot = root / "trusted copy.sqlite"
        self.restored = root / "restored.sqlite"
        self.db = self.open(self.live)
        self.auth = AuthService(self.db)
        self.password = "synthetic backup example"
        self.user = self.auth.create_account("archive-owner", self.password)

    def open(self, path):
        config = DatabaseConfig()
        config.db_type, config.sqlite_path = "sqlite", str(path)
        client = DatabaseClient(config)
        self.addCleanup(client.close)
        self.assertTrue(client.initialize() and client.create_tables())
        return client

    def test_wal_roundtrip_without_extending_access_or_replacing_files(self):
        with self.db.engine.connect() as connection:
            self.assertEqual(connection.exec_driver_sql("PRAGMA journal_mode=WAL").scalar(), "wal")
            token = self.auth.login("archive-owner", self.password).access_token
            uid = int(self.user["user_id"])
            NoteService(self.db).create_note(uid, "fictional", "retained")
            copy_database(self.live, self.snapshot)
            self.assertIsNotNone(self.auth.verify_token(token))
            verify(self.snapshot)
            copy_database(self.snapshot, self.restored, restore=True)
            with self.assertRaises(FileExistsError):
                copy_database(self.snapshot, self.live, restore=True)
            with self.assertRaises(FileExistsError):
                copy_database(self.live, self.snapshot)
        if os.name != "nt":
            self.assertEqual(self.snapshot.stat().st_mode & 0o077, 0)
        restored = self.open(self.restored)
        self.assertIsNone(AuthService(restored).verify_token(token))
        self.assertIsNotNone(AuthService(restored).login("archive-owner", self.password))
        self.assertEqual(NoteService(restored).get_user_notes(uid)[0].content, "retained")

    def test_missing_unrelated_or_damaged_databases_leave_no_new_destination(self):
        missing = self.live.parent / "missing.sqlite"
        with self.assertRaises(FileNotFoundError):
            copy_database(missing, self.snapshot)
        self.assertFalse(missing.exists())
        with closing(sqlite3.connect(missing)) as other:
            other.execute("CREATE TABLE unrelated (id int)")
        with self.assertRaisesRegex(ValueError, "schema"):
            copy_database(missing, self.snapshot)
        self.assertFalse(self.snapshot.exists())
        missing.write_bytes(b"not a SQLite file")
        with self.assertRaises(sqlite3.Error):
            copy_database(missing, self.restored, restore=True)
        self.assertFalse(self.restored.exists())

    def test_streamed_restore_rejects_damaged_and_existing_files_and_removes_staging(self):
        copy_database(self.live, self.snapshot)
        content = self.snapshot.read_bytes()
        with self.assertRaises(sqlite3.Error):
            restore_stream(BytesIO(content[:120]), self.restored)
        self.assertFalse(self.restored.exists())
        restore_stream(BytesIO(content), self.restored)
        verify(self.restored)
        with self.assertRaises(FileExistsError):
            restore_stream(BytesIO(content), self.restored)
        self.assertFalse(list(self.live.parent.glob(".aide-*-*")))
        db = self.open(self.restored)
        self.assertIsNotNone(AuthService(db).login("archive-owner", self.password))

    def test_live_sessions_disqualify_raw_copy_from_restore(self):
        self.assertIsNotNone(self.auth.login("archive-owner", self.password))
        with self.assertRaisesRegex(ValueError, "login sessions"):
            copy_database(self.live, self.restored, restore=True)
        self.assertFalse(self.restored.exists())
