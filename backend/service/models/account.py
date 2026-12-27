"""Local identities and revocable sessions. Only session digests are persisted."""

from sqlalchemy import Boolean, Column, DateTime, ForeignKey, Integer, String

from core.database_core.models import Base


class Account(Base):
    __tablename__ = "accounts"
    id = Column(Integer, primary_key=True, autoincrement=False)
    username = Column(String(64), nullable=False, unique=True)
    password_hash = Column(String(256), nullable=False)
    role = Column(String(16), nullable=False, default="user")
    enabled = Column(Boolean, nullable=False, default=True)

    def public(self) -> dict:
        return {"user_id": str(self.id), "username": self.username, "name": self.username,
                "email": "", "role": self.role}


class LoginSession(Base):
    __tablename__ = "login_sessions"
    digest = Column(String(64), primary_key=True)
    user_id = Column(Integer, ForeignKey("accounts.id"), index=True, nullable=False)
    expires_at = Column(DateTime, nullable=False, index=True)
    deadline = Column(DateTime, nullable=False)
