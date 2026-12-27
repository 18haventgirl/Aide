"""Create, verify and restore a trusted local Aide SQLite snapshot.

Copies are private, unencrypted files. Restores only create a new database.
A snapshot never carries login sessions forward. Use the account CLI to
reset credentials separately if a password changed since the backup.
"""

import argparse
from contextlib import closing
import os
from pathlib import Path
import shutil
import sqlite3
import sys
import tempfile

from core.database_core.config import DatabaseConfig

TABLES = {
    "accounts", "login_sessions", "conversations", "chat_messages", "notes",
    "todos", "medical_documents", "health_records", "health_record_versions",
    "health_record_revisions", "health_record_receipts", "user_preferences",
}


def _open(source: Path):
    path = source.resolve(strict=True)
    if not path.is_file():
        raise ValueError("Expected a SQLite file")
    connection = sqlite3.connect(path.as_uri() + "?mode=ro", uri=True, timeout=10)
    connection.execute("PRAGMA trusted_schema=OFF")
    return connection


def _check(db, *, snapshot):
    tables = {row[0] for row in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    if not TABLES.issubset(tables):
        raise ValueError("The database does not have the Aide 2.0 schema")
    if db.execute("PRAGMA integrity_check").fetchone() != ("ok",):
        raise ValueError("SQLite integrity check failed")
    if db.execute("PRAGMA foreign_key_check").fetchone() is not None:
        raise ValueError("SQLite foreign key check failed")
    if snapshot and db.execute("SELECT 1 FROM login_sessions LIMIT 1").fetchone():
        raise ValueError("Snapshot contains login sessions")


def verify(source: Path):
    with closing(_open(source)) as db:
        _check(db, snapshot=True)


def copy_database(source: Path, destination: Path, *, restore: bool = False):
    """Use SQLite's online backup API (including WAL), never a live file copy."""
    if destination.exists() or destination.is_symlink():
        raise FileExistsError("Destination already exists, choose a new file")
    if not destination.parent.is_dir():
        raise ValueError("Create the private destination directory first")
    with closing(_open(source)) as db:
        if restore:
            _check(db, snapshot=True)
        # Keep the temporary file beside the destination for atomic publication.
        # link() refuses to replace a file even if it appeared during the copy.
        with tempfile.TemporaryDirectory(dir=destination.parent, prefix=".aide-backup-") as tmp:
            working = Path(tmp) / "copy.sqlite"
            working.touch(mode=0o600, exist_ok=False)
            with closing(sqlite3.connect(working)) as copy:
                db.backup(copy, pages=256)
                copy.execute("PRAGMA trusted_schema=OFF")
                copy.execute("PRAGMA journal_mode=DELETE")
                _check(copy, snapshot=False)
                copy.execute("PRAGMA secure_delete=ON")
                copy.execute("DELETE FROM login_sessions")
                copy.commit()
                copy.execute("VACUUM")
                _check(copy, snapshot=True)
            os.link(working, destination)


def restore_stream(stream, destination: Path):
    """Accept a trusted snapshot piped into an unprivileged container."""
    if destination.exists() or destination.is_symlink():
        raise FileExistsError("Destination already exists, choose a new file")
    with tempfile.TemporaryDirectory(dir=destination.parent, prefix=".aide-input-") as tmp:
        source = Path(tmp) / "input.sqlite"
        with source.open("xb") as handle:
            shutil.copyfileobj(stream, handle, length=1024 * 1024)
        copy_database(source, destination, restore=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="action", required=True)
    commands.add_parser("create").add_argument("path", type=Path, help="New snapshot file")
    commands.add_parser("verify").add_argument("path", type=Path, help="Existing snapshot")
    restore = commands.add_parser("restore")
    restore.add_argument("path", type=Path, help="Trusted snapshot file or - for stdin")
    restore.add_argument("destination", type=Path, help="New, unused SQLite path")
    args = parser.parse_args()
    try:
        if args.action == "create":
            config = DatabaseConfig()
            if config.db_type != "sqlite":
                parser.error("Use the database vendor's backup tools for non-SQLite storage")
            copy_database(Path(config.sqlite_path), args.path)
        elif args.action == "restore":
            if args.path == Path("-"):
                if sys.stdin.isatty():
                    raise ValueError("Pipe a trusted snapshot or provide its path")
                restore_stream(sys.stdin.buffer, args.destination)
            else:
                copy_database(args.path, args.destination, restore=True)
        else:
            verify(args.path)
    except (ValueError, OSError, sqlite3.Error) as error:
        parser.error(str(error))
    print(f"{args.action} OK. SQLite integrity and foreign keys verified. No login sessions in snapshot.")


if __name__ == "__main__":
    main()
