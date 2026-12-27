"""Small authenticated record operations shared by chat and explicit quick actions."""

from datetime import datetime, timedelta
import json
import re
from typing import Literal

from pydantic import Field, field_validator, model_validator
from sqlalchemy import Boolean, DateTime, String, literal, or_, select, union_all

from service.models.assistant import PlanStep, RecordCapture
from service.models.note import Note
from service.models.todo import Todo
from service.services.assistant_schedule import AssistantProblem, Input, digest
from service.services.assistant_service import iso, todo_stamp
from service.services.health_time import china_local_datetime


class Capture(Input):
    kind: Literal["note", "todo"]
    title: str = Field(min_length=1, max_length=200)
    body: str = Field(default="", max_length=10000)
    priority: Literal["low", "medium", "high"] | None = None
    due_at: datetime | None = None

    @field_validator("due_at", mode="before")
    @classmethod
    def explicit_date(cls, value):
        if value is None:
            return None
        if isinstance(value, str) and "T" in value:
            value = datetime.fromisoformat(value)
        if not isinstance(value, datetime) or not 1900 <= value.year <= 9998:
            raise ValueError("An explicit date and time is required")
        return china_local_datetime(value)

    @model_validator(mode="after")
    def task_fields(self):
        if self.kind == "note" and (self.due_at or self.priority):
            raise ValueError("Only tasks have due dates or priority")
        return self


class RecordQuery(Input):
    phrase: str = Field(default="", max_length=120)
    kind: Literal["all", "note", "todo", "pending", "done"] = "all"
    period: Literal["any", "today", "tomorrow", "overdue", "finished_today", "finished_yesterday"] = "any"
    offset: int = Field(default=0, ge=0, le=10000, strict=True)

    @model_validator(mode="after")
    def task_period(self):
        if self.period.startswith("finished_") and self.kind != "done":
            raise ValueError("A completion window requires completed tasks")
        if self.kind == "done" and self.period == "overdue":
            raise ValueError("Only unfinished tasks can be overdue")
        if self.period != "any" and self.kind not in {"todo", "pending", "done"}:
            raise ValueError("Only tasks have due dates")
        return self


def _result(row, kind: str, key: str, repeated: bool):
    task = kind == "todo"
    return {
        "key": key, "repeated": repeated, "kind": kind, "id": row.id, "title": row.title,
        "body": (row.description if task else row.content) or "",
        "due_at": iso(row.due_date) if task else None, "priority": row.priority if task else None,
        "completed": bool(row.completed) if task else False,
        "completed_at": iso(row.completed_at) if task else None,
        "task_stamp": todo_stamp(row) if task and not row.completed else None,
    }


def _linked(db, owner, receipt):
    if not receipt or receipt.record_id is None:
        raise AssistantProblem("这条记录不存在或已删除。", 404)
    model = Note if receipt.kind == "note" else Todo
    row = db.query(model).filter_by(user_id=owner, id=receipt.record_id).one_or_none()
    if not row:
        raise AssistantProblem("这条记录不存在或已删除。", 404)
    return _result(row, receipt.kind, receipt.key, True)


def view_capture(workspace, owner: int, key: str):
    with workspace.db.get_session() as db:
        receipt = db.query(RecordCapture).filter_by(user_id=owner, key=key).one_or_none()
        return _linked(db, owner, receipt)


def capture(workspace, owner: int, key: str, request: Capture):
    """Create the canonical row and its receipt in one transaction, never replay a write."""
    fingerprint = digest(request.model_dump(mode="json"))
    with workspace.write(owner) as db:
        existing = db.query(RecordCapture).filter_by(user_id=owner, key=key).one_or_none()
        if existing is not None:
            if existing.fingerprint != fingerprint:
                raise AssistantProblem("这次操作已经提交。请先核对原记录。")
            return _linked(db, owner, existing)
        if request.kind == "note":
            row = Note(user_id=owner, title=request.title, content=request.body, status="published")
        else:
            row = Todo(user_id=owner, title=request.title, description=request.body, completed=False,
                       due_date=request.due_at, priority=request.priority or "medium")
        db.add(row)
        db.flush()
        db.add(RecordCapture(user_id=owner, key=key, kind=request.kind, record_id=row.id, fingerprint=fingerprint))
        return _result(row, request.kind, key, False)


def search_records(workspace, owner: int, request: RecordQuery):
    """Bounded search across this account's notes and todos. Avoid putting queries in access logs."""
    page_size = 12
    now = workspace.clock()
    day = now.replace(hour=0, minute=0, second=0, microsecond=0)
    if request.period == "tomorrow":
        day += timedelta(days=1)
    elif request.period == "finished_yesterday":
        day -= timedelta(days=1)
    statements = []
    for kind, model, body in (("note", Note, Note.content), ("todo", Todo, Todo.description)):
        task = kind == "todo"
        if request.kind not in ("all", kind) and not (task and request.kind in {"pending", "done"}):
            continue
        stmt = select(
            literal(kind).label("kind"), model.id, model.title, body.label("body"),
            (Todo.due_date if task else literal(None, DateTime())).label("due_at"),
            (Todo.priority if task else literal(None, String())).label("priority"),
            (Todo.completed if task else literal(False, Boolean())).label("completed"),
            (Todo.completed_at if task else literal(None, DateTime())).label("completed_at"),
            model.last_updated.label("updated"),
        ).where(model.user_id == owner)
        if request.kind == "pending" or request.period == "overdue":
            stmt = stmt.where(Todo.completed.is_(False))
        elif request.kind == "done":
            stmt = stmt.where(Todo.completed.is_(True))
        if request.period == "overdue":
            stmt = stmt.where(Todo.due_date < now)
        elif request.period in {"today", "tomorrow"}:
            stmt = stmt.where(Todo.due_date >= day, Todo.due_date < day + timedelta(days=1))
        elif request.period.startswith("finished_"):
            stmt = stmt.where(Todo.completed_at >= day, Todo.completed_at < day + timedelta(days=1))
        if request.phrase:
            stmt = stmt.where(or_(model.title.contains(request.phrase, autoescape=True),
                                  body.contains(request.phrase, autoescape=True)))
        statements.append(stmt)
    items = union_all(*statements).subquery()
    order = [items.c.updated.desc(), items.c.id.desc(), items.c.kind.asc()]
    if request.kind == "done":
        order = [items.c.completed_at.is_(None), items.c.completed_at.desc(), *order]
    elif request.kind == "pending" or request.period != "any":
        order = [items.c.due_at.is_(None), items.c.due_at.asc(), *order]
    query = select(items).order_by(*order).offset(request.offset).limit(page_size + 1)
    with workspace.db.get_session() as db:
        rows = db.execute(query).mappings().all()
        ids = [row.id for row in rows[:page_size] if row.kind == "todo" and not row.completed]
        # Only standalone tasks can be completed here. Plan steps have their own approval flow.
        stamps = {
            task.id: todo_stamp(task) for task in db.query(Todo).filter(
                Todo.user_id == owner, Todo.id.in_(ids), Todo.completed.is_(False),
                ~select(PlanStep.id).where(PlanStep.todo_id == Todo.id).exists(),
            )
        } if ids else {}
        return {"more": len(rows) > page_size, "items": [
            {"kind": row.kind, "id": row.id, "title": row.title,
             "body": (row.body or "")[:10000], "clipped": len(row.body or "") > 10000,
             "due_at": iso(row.due_at), "priority": row.priority,
             "completed": bool(row.completed), "completed_at": iso(row.completed_at),
             "task_stamp": stamps.get(row.id) if row.kind == "todo" else None}
            for row in rows[:page_size]
        ]}


def attach_review_receipts(workspace, owner: int, messages: list[dict]):
    """Resolve all past review buttons on this page in one owner-scoped query.

    Keep the original immutable chat transcript and any model history intact.
    A deleted capture must not re-open the form and recreate a deleted item.
    """
    pending = {}
    for message in messages:
        raw = message.get("extra_data") or ""
        if message.get("sender_type") != "ai" or not isinstance(raw, str) or "record_action" not in raw:
            continue
        try:
            data = json.loads(raw)
        except (ValueError, RecursionError):
            continue
        action = data.get("record_action") if isinstance(data, dict) else None
        if not isinstance(action, dict) or action.get("kind") not in ("note", "todo"):
            continue
        key = action.get("key")
        if isinstance(key, str) and re.fullmatch("[a-f0-9]{32}", key):
            pending[key] = (message, data)
    if not pending:
        return
    with workspace.db.get_session() as db:
        records = db.query(RecordCapture).filter(
            RecordCapture.user_id == owner, RecordCapture.key.in_(list(pending)))
        for row in records:
            message, data = pending[row.key]
            if row.kind != data["record_action"]["kind"]:
                continue
            label = "笔记" if row.kind == "note" else "待办"
            del data["record_action"]
            if row.record_id is None:
                message["content"] = f"已确认保存的{label}已被删除。"
                data.pop("write_receipts", None)
            else:
                message["content"] = f"{label}已确认保存。"
                data.update(write_receipts=[row.kind + "_saved"], record_links=[row.key])
            message["extra_data"] = json.dumps(data, ensure_ascii=False)
