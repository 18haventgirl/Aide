"""Personal workspace tables. Existing notes, tasks and conversations stay canonical."""

from uuid import uuid4

from sqlalchemy import Boolean, Column, Date, DateTime, ForeignKey, Index, Integer, String, Text, UniqueConstraint

from core.database_core.models import BaseModel


class Memory(BaseModel):
    __tablename__ = "assistant_memories"
    user_id = Column(Integer, nullable=False, index=True)
    key = Column(String(32), nullable=False, unique=True, default=lambda: uuid4().hex)
    category = Column(String(16), nullable=False)
    body = Column(String(360), nullable=False)
    normalized = Column(String(64), nullable=False)
    source = Column(String(10), nullable=False)
    enabled = Column(Boolean, nullable=False)
    pinned = Column(Boolean, nullable=False)
    version = Column(Integer, nullable=False, default=1)
    changed = Column(DateTime, nullable=False)
    __table_args__ = (UniqueConstraint("user_id", "normalized"),)


class ActionPlan(BaseModel):
    __tablename__ = "assistant_plans"
    user_id = Column(Integer, nullable=False)
    key = Column(String(32), nullable=False)
    title = Column(String(100), nullable=False)
    goal = Column(Text, nullable=False)
    source = Column(String(12), nullable=False)
    version = Column(Integer, nullable=False, default=1)
    active = Column(Boolean, nullable=False)
    start = Column(Date, nullable=False)
    clock = Column(String(5), nullable=False)
    minutes = Column(Integer, nullable=False)
    weekdays = Column(Boolean, nullable=False)
    deadline = Column(Date)
    quiet_until = Column(DateTime)
    changed = Column(DateTime, nullable=False)
    last_request = Column(String(64))
    __table_args__ = (
        UniqueConstraint("user_id", "key"),
        Index("ix_assistant_plan_feed", "user_id", "changed", "id"),
    )


class PlanStep(BaseModel):
    __tablename__ = "assistant_steps"
    plan_id = Column(Integer, ForeignKey("assistant_plans.id"), nullable=False, index=True)
    position = Column(Integer, nullable=False)
    title = Column(String(140), nullable=False)
    detail = Column(String(800), nullable=False)
    minutes = Column(Integer, nullable=False)
    due = Column(DateTime, nullable=False)
    todo_id = Column(Integer, unique=True)
    original = Column(String(64))
    note_id = Column(Integer, unique=True)
    delivered = Column(Boolean, nullable=False, default=False)
    __table_args__ = (UniqueConstraint("plan_id", "position"),)


class PlanEvent(BaseModel):
    """Write outcomes only. No prompt text, model output or memory values."""
    __tablename__ = "assistant_events"
    plan_id = Column(Integer, ForeignKey("assistant_plans.id"), nullable=False, index=True)
    kind = Column(String(24), nullable=False)
    amount = Column(Integer, nullable=False)
    at = Column(DateTime, nullable=False)
    version = Column(Integer, nullable=False)
    __table_args__ = (UniqueConstraint("plan_id", "version"),)


class RecordCapture(BaseModel):
    """Only references and a digest. Never keep a second copy of the record body."""
    __tablename__ = "assistant_captures"
    user_id = Column(Integer, nullable=False)
    key = Column(String(32), nullable=False)
    kind = Column(String(8), nullable=False)
    record_id = Column(Integer)
    fingerprint = Column(String(64), nullable=False)
    __table_args__ = (
        UniqueConstraint("user_id", "key"),
        Index("ix_capture_resource", "kind", "record_id", "user_id"),
    )
