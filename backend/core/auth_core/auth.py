"""Local accounts. Sessions can be revoked immediately, including after refresh."""

from __future__ import annotations

import hashlib
import re
import secrets
from datetime import datetime, timedelta, timezone

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError
from pydantic import BaseModel, Field
from sqlalchemy import delete, select, update
from sqlalchemy.exc import IntegrityError

from service.models.account import Account, LoginSession

SESSION_SECONDS = 4 * 3600
MAX_LIFETIME = timedelta(days=7)
PASSWORDS = PasswordHasher(time_cost=3, memory_cost=32768, parallelism=2)
# Equalize the work for a missing account and an incorrect password.
_DUMMY_HASH = PASSWORDS.hash(secrets.token_urlsafe(32))


def now_utc() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


def _digest(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def _username(value: str) -> str:
    return value.strip().casefold()


class Token(BaseModel):
    access_token: str = Field(repr=False)
    token_type: str = "bearer"
    expires_in: int
    user_info: dict


class AuthService:
    def __init__(self, db_client=None):
        self._db = db_client

    @property
    def db(self):
        if self._db is not None:
            return self._db
        from service.service_manager import service_manager
        return service_manager.get_db_client()

    def create_account(self, username: str, password: str, role: str = "user") -> dict:
        username = _username(username)
        if not re.fullmatch(r"[\w.-]{2,64}", username):
            raise ValueError("用户名须为 2–64 个字母、数字、中文、点、下划线或短横线")
        if not 12 <= len(password) <= 256 or not password.strip():
            raise ValueError("密码须为 12–256 个字符")
        if role not in {"admin", "user"}:
            raise ValueError("角色无效")
        # Do not grant new accounts ownership of the old numbered demo users.
        user_id = 1_000_000_000 + secrets.randbelow(1_000_000_000)
        account = Account(id=user_id, username=username, password_hash=PASSWORDS.hash(password), role=role)
        with self.db.get_session() as session:
            for table in Account.metadata.sorted_tables:
                if "user_id" in table.c and session.scalar(
                    select(table.c.user_id).where(table.c.user_id == user_id).limit(1)
                ) is not None:
                    raise ValueError("标识冲突，请重试")
            session.add(account)
            try:
                session.flush()
            except IntegrityError as exc:
                raise ValueError("用户名已存在或标识冲突") from exc
            public = account.public()
            session.commit()
            return public

    def reset_password(self, username: str, password: str) -> None:
        if not 12 <= len(password) <= 256 or not password.strip():
            raise ValueError("密码须为 12–256 个字符")
        with self.db.get_session() as session:
            account = session.scalar(select(Account).where(Account.username == _username(username)))
            if account is None:
                raise ValueError("用户不存在")
            account.password_hash = PASSWORDS.hash(password)
            session.execute(delete(LoginSession).where(LoginSession.user_id == account.id))
            session.commit()

    def login(self, username: str, password: str) -> Token | None:
        with self.db.get_session() as session:
            account = session.scalar(select(Account).where(Account.username == _username(username)))
            encoded = account.password_hash if account else _DUMMY_HASH
            try:
                PASSWORDS.verify(encoded, password)
            except (VerificationError, InvalidHashError):
                return None
            if account is None or not account.enabled:
                return None
            if PASSWORDS.check_needs_rehash(encoded):
                account.password_hash = PASSWORDS.hash(password)
            token = secrets.token_urlsafe(32)
            now = now_utc()
            session.execute(delete(LoginSession).where(LoginSession.expires_at <= now))
            session.add(LoginSession(digest=_digest(token), user_id=account.id,
                                     expires_at=now + timedelta(seconds=SESSION_SECONDS),
                                     deadline=now + MAX_LIFETIME))
            public = account.public()
            session.commit()
            return Token(access_token=token, expires_in=SESSION_SECONDS, user_info=public)

    def verify_token(self, token: str | None) -> dict | None:
        if not token or len(token) > 256:
            return None
        with self.db.get_session() as session:
            account = session.scalar(select(Account).join(LoginSession).where(
                LoginSession.digest == _digest(token), LoginSession.expires_at > now_utc(),
                Account.enabled.is_(True)))
            return account.public() if account else None

    def refresh_token(self, token: str) -> Token | None:
        """Extend the existing server-side session, never revive a logged-out session."""
        now = now_utc()
        with self.db.get_session() as session:
            pair = session.execute(select(Account, LoginSession).join(LoginSession).where(
                LoginSession.digest == _digest(token), LoginSession.expires_at > now,
                Account.enabled.is_(True))).first()
            if pair is None:
                return None
            account, state = pair
            seconds = min(SESSION_SECONDS, int((state.deadline - now).total_seconds()))
            if seconds < 1:
                return None
            changed = session.execute(update(LoginSession).where(
                LoginSession.digest == state.digest, LoginSession.expires_at > now,
            ).values(expires_at=now + timedelta(seconds=seconds)))
            if not changed.rowcount:
                return None
            public = account.public()
            session.commit()
            return Token(access_token=token, expires_in=seconds, user_info=public)

    def logout(self, token: str | None) -> None:
        if token:
            with self.db.get_session() as session:
                session.execute(delete(LoginSession).where(LoginSession.digest == _digest(token)))
                session.commit()


auth_service = AuthService()
