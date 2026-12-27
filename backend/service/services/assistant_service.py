"""Owner-scoped memory, plan approval and task execution."""

from __future__ import annotations

from contextlib import contextmanager
from datetime import datetime, timedelta, time
from itertools import groupby
from unicodedata import normalize

from sqlalchemy import text
from sqlalchemy.exc import IntegrityError

from service.models.account import Account
from service.models.assistant import ActionPlan, Memory, PlanEvent, PlanStep
from service.models.note import Note
from service.models.todo import Todo
from service.services.assistant_schedule import (
    Action, AssistantProblem, MemoryInput, MemoryRef, PlanInput, Reflow, Reservation,
    SavePlan, Version, allocate, digest,
)
from service.services.health_time import china_local_datetime


def iso(value):
    return value.isoformat(timespec="seconds") if value else None


def memory_dict(row: Memory) -> dict:
    return {
        "key": row.key, "version": row.version, "body": row.body, "category": row.category,
        "pinned": row.pinned, "enabled": row.enabled, "source": row.source, "changed": iso(row.changed),
    }


def todo_stamp(task: Todo) -> str:
    return digest([task.id, task.user_id, task.title, task.description, task.priority, task.due_date,
                   task.note_id, task.completed, task.completed_at, task.last_updated, task.updated_at])


def options(plan):
    return {"start": plan.start.isoformat(), "clock": plan.clock, "weekdays": plan.weekdays,
            "minutes": plan.minutes, "deadline": plan.deadline.isoformat() if plan.deadline else None}


def plan_dict(plan, steps, tasks, events):
    rows = []
    for step in steps:
        task = tasks.get(step.todo_id)
        stamp = todo_stamp(task) if task is not None else None
        due = task.due_date if task else step.due
        rows.append({
            "position": step.position,
            "title": task.title if task else step.title,
            "detail": (task.description or "") if task else step.detail,
            "minutes": step.minutes,
            "start": iso(due - timedelta(minutes=step.minutes)) if due else None,
            "end": iso(due),
            "todo_id": task.id if task else None,
            "task_stamp": stamp,
            "done": bool(task and task.completed),
            "removed": bool(plan.active and not task),
            "delivered": step.delivered, "note_id": step.note_id,
            "edited": bool(task and stamp != step.original),
        })
    pending = [s for s in rows if not s["done"] and not s["removed"]]
    state = "draft" if not plan.active else "active" if pending else "closed"
    return {
        "key": plan.key, "version": plan.version, "state": state, "title": plan.title, "goal": plan.goal,
        "source": plan.source, "schedule": options(plan), "changed": iso(plan.changed),
        "quiet_until": iso(plan.quiet_until), "steps": rows,
        "done": sum(s["done"] for s in rows),
        "can_undo": bool(plan.active and rows and all(
            not (s["done"] or s["removed"] or s["edited"] or s["delivered"]) for s in rows
        )),
        "events": [{"kind": e.kind, "at": iso(e.at), "amount": e.amount, "version": e.version}
                   for e in events[:10]],
    }


def suggest(plans: list[dict], now: datetime) -> dict | None:
    """One nudge, computed from committed state without a provider or background writes."""
    candidates = []
    today = now.date().isoformat()
    instant = iso(now)
    for plan in plans:
        if plan["state"] != "active" or (plan["quiet_until"] and plan["quiet_until"] > instant):
            continue
        pending = [step for step in plan["steps"] if not (step["done"] or step["removed"])]
        if not pending:
            continue
        step = pending[0]
        late = sum(1 for row in pending if row["end"] and row["end"] < instant)
        if late:
            rank, kind = 0, "late"
        elif step["start"] and step["start"] <= instant:
            rank, kind = 1, "now"
        elif step["start"] and step["start"][:10] == today:
            rank, kind = 2, "today"
        else:
            rank, kind = 3, "next"
        candidates.append(((rank, step["end"] or "9999", plan["key"]),
                           {"kind": kind, "plan": plan["key"], "position": step["position"], "late": late}))
    return min(candidates, key=lambda item: item[0])[1] if candidates else None


class AssistantService:
    def __init__(self, db_client, clock=china_local_datetime):
        self.db = db_client
        self.clock = clock

    @contextmanager
    def write(self, owner):
        # Take the write lock before reading the version and reserving time slots.
        # No network, LLM calls or user think time inside this transaction.
        try:
            with self.db.get_session() as db:
                if db.get_bind().dialect.name == "sqlite":
                    db.execute(text("BEGIN IMMEDIATE"))
                else:
                    db.query(Account).filter_by(id=owner).with_for_update().one()
                yield db
                db.commit()
        except IntegrityError:
            raise AssistantProblem("内容已存在或状态已变化，请刷新后重试。") from None

    @staticmethod
    def _check(row, version):
        if not row:
            raise AssistantProblem("没有找到这条记录。", 404)
        if row.version != version:
            raise AssistantProblem("记录在其他页面有变化，请刷新后重新确认。")
        return row

    @staticmethod
    def _plan(db, owner, key):
        return db.query(ActionPlan).filter_by(user_id=owner, key=key).one_or_none()

    @staticmethod
    def _steps(db, plan):
        return db.query(PlanStep).filter_by(plan_id=plan.id).order_by(PlanStep.position).all()

    @staticmethod
    def _tasks(db, owner, steps, lock=False):
        ids = [s.todo_id for s in steps if s.todo_id is not None]
        if not ids:
            return {}
        q = db.query(Todo).filter(Todo.user_id == owner, Todo.id.in_(ids))
        return {t.id: t for t in (q.with_for_update() if lock else q).all()}

    def _snapshot(self, db, owner, plans):
        ids = [p.id for p in plans]
        if not ids:
            return []
        rows = db.query(PlanStep).filter(PlanStep.plan_id.in_(ids)).order_by(
            PlanStep.plan_id, PlanStep.position).all()
        tasks = self._tasks(db, owner, rows)
        events = db.query(PlanEvent).filter(PlanEvent.plan_id.in_(ids)).order_by(
            PlanEvent.plan_id, PlanEvent.version.desc()).all()
        steps_by = {k: list(v) for k, v in groupby(rows, lambda row: row.plan_id)}
        events_by = {k: list(v) for k, v in groupby(events, lambda row: row.plan_id)}
        return [plan_dict(p, steps_by.get(p.id, []), tasks, events_by.get(p.id, [])) for p in plans]

    def workspace(self, owner):
        now = self.clock()
        with self.db.get_session() as db:
            if db.get_bind().dialect.name == "sqlite":
                db.execute(text("BEGIN"))
            plans = self._snapshot(db, owner, db.query(ActionPlan).filter_by(user_id=owner)
                                   .order_by(ActionPlan.changed.desc(), ActionPlan.id.desc()).all())
            memories = db.query(Memory).filter_by(user_id=owner).order_by(
                Memory.pinned.desc(), Memory.changed.desc(), Memory.id.desc()).all()
            # Include pending tasks created in Notes & Todos, even when there is no plan.
            others = (db.query(Todo).outerjoin(PlanStep, PlanStep.todo_id == Todo.id)
                      .filter(Todo.user_id == owner, Todo.completed.is_(False), PlanStep.id.is_(None))
                      .order_by(Todo.due_date.is_(None), Todo.due_date, Todo.id.desc()).limit(12).all())
            return {
                "now": iso(now), "timezone": "Asia/Shanghai", "plans": plans,
                "memories": [memory_dict(row) for row in memories],
                "standalone": [{"id": t.id, "title": t.title, "end": iso(t.due_date),
                                "priority": t.priority, "task_stamp": todo_stamp(t)} for t in others],
                "suggestion": suggest(plans, now),
            }

    def remember(self, owner, payload: MemoryInput, key=None):
        fingerprint = digest(" ".join(normalize("NFKC", payload.body).casefold().split()))
        with self.write(owner) as db:
            if key:
                row = self._check(db.query(Memory).filter_by(user_id=owner, key=key).one_or_none(),
                                  payload.version)
                row.version += 1
            else:
                if payload.version:
                    raise AssistantProblem("新记忆的版本应为零。", 422)
                row = Memory(user_id=owner, source=payload.source)
                db.add(row)
            row.normalized, row.body, row.category = fingerprint, payload.body, payload.category
            row.enabled, row.pinned, row.changed = payload.enabled, payload.pinned, self.clock()
            db.flush()
            return memory_dict(row)

    def forget(self, owner, key, version):
        with self.write(owner) as db:
            row = db.query(Memory).filter_by(user_id=owner, key=key).one_or_none()
            db.delete(self._check(row, version))
            return {"forgotten": key}

    def resolve(self, owner, refs: list[MemoryRef]):
        """Only exact, enabled, approved versions may leave this account."""
        if not refs:
            return []
        keys = [ref.key for ref in refs]
        if len(keys) > 4 or len(set(keys)) != len(keys):
            raise AssistantProblem("每次最多选择四条不同的记忆。", 422)
        with self.db.get_session() as db:
            items = {m.key: m for m in db.query(Memory).filter(
                Memory.user_id == owner, Memory.key.in_(keys), Memory.enabled.is_(True)).all()}
            if any(ref.key not in items or ref.version != items[ref.key].version for ref in refs):
                raise AssistantProblem("所选记忆已变化，请刷新后确认。")
            return [{"category": items[k].category, "text": items[k].body} for k in keys]

    @staticmethod
    def _reservations(db, owner, now, exclude=()):
        # A legacy task has a due time but no duration. Reserve its last 15 minutes.
        rows = db.query(Todo.id, Todo.due_date, PlanStep.minutes).outerjoin(
            PlanStep, PlanStep.todo_id == Todo.id).filter(
            Todo.user_id == owner, Todo.completed.is_(False), Todo.due_date > now).all()
        return [Reservation(end, minutes or 15) for key, end, minutes in rows if key not in exclude]

    def _preview(self, db, owner, spec: PlanInput, now):
        result = allocate(spec.schedule, [s.minutes for s in spec.steps], self._reservations(db, owner, now), now)
        result["preview"] = digest([owner, spec.model_dump(mode="json"), result])
        return result

    def preview(self, owner, spec: PlanInput):
        with self.db.get_session() as db:
            return self._preview(db, owner, spec, self.clock())

    @staticmethod
    def _event(db, plan, kind, count, now, request_hash=None):
        plan.version = (plan.version or 0) + 1
        plan.changed, plan.last_request = now, request_hash
        db.flush()
        db.add(PlanEvent(plan_id=plan.id, kind=kind, amount=count, at=now, version=plan.version))
        db.flush()

    @staticmethod
    def _review(result, preview, activate=True):
        if preview != result["preview"]:
            raise AssistantProblem("日期、步骤或可用时段已改变，请重新预览。")
        if activate and result["late_days"]:
            raise AssistantProblem("步骤放不进当前期限。请调整安排或延后截止日期。", 422)

    def save(self, owner, key, command: SavePlan):
        token = digest(command.model_dump(mode="json"))
        spec = command.plan
        with self.write(owner) as db:
            plan = self._plan(db, owner, key)
            if plan and plan.last_request == token:
                return self._snapshot(db, owner, [plan])[0]
            if command.version:
                self._check(plan, command.version)
                if plan.active:
                    raise AssistantProblem("已执行的计划不能覆盖，请先撤回或重新排程。")
            elif plan:
                raise AssistantProblem("计划已存在，请刷新。")
            else:
                plan = ActionPlan(user_id=owner, key=key, version=0)
            now = self.clock()
            result = self._preview(db, owner, spec, now)
            self._review(result, command.preview, command.activate)
            plan.title, plan.goal, plan.source, plan.active = spec.title, spec.goal, spec.source, command.activate
            plan.quiet_until = None
            for field, value in spec.schedule.model_dump().items():
                setattr(plan, field, value)
            if plan.id is not None:
                db.query(PlanStep).filter_by(plan_id=plan.id).delete(synchronize_session=False)
            else:
                db.add(plan)
            self._event(db, plan, "approved" if plan.active else "draft", len(spec.steps), now, token)
            for i, (item, slot) in enumerate(zip(spec.steps, result["slots"])):
                due = datetime.fromisoformat(slot["end"])
                step = PlanStep(plan_id=plan.id, position=i, title=item.title, detail=item.detail,
                                minutes=item.minutes, due=due)
                if plan.active:
                    todo = Todo(user_id=owner, title=item.title, description=item.detail,
                                due_date=due, completed=False, priority="medium")
                    db.add(todo)
                    db.flush()
                    step.todo_id, step.original = todo.id, todo_stamp(todo)
                db.add(step)
            db.flush()
            return self._snapshot(db, owner, [plan])[0]

    def move(self, owner, key, command: Reflow):
        token = digest(command.model_dump(mode="json"))
        with self.write(owner) as db:
            plan = self._plan(db, owner, key)
            if command.preview and plan and plan.last_request == token:
                return self._snapshot(db, owner, [plan])[0]
            self._check(plan, command.version)
            if not plan.active:
                raise AssistantProblem("只能重排已开始的计划。")
            now = self.clock()
            steps = self._steps(db, plan)
            tasks = self._tasks(db, owner, steps, lock=True)
            open_steps = [s for s in steps if s.todo_id in tasks and not tasks[s.todo_id].completed]
            result = allocate(command.schedule, [s.minutes for s in open_steps],
                              self._reservations(db, owner, now, set(tasks)), now)
            result["positions"] = [s.position for s in open_steps]
            result["preview"] = digest([owner, key, plan.version, command.schedule.model_dump(mode="json"),
                                        [todo_stamp(tasks[s.todo_id]) for s in open_steps], result])
            if not command.preview:
                return result
            self._review(result, command.preview)
            for step, slot in zip(open_steps, result["slots"]):
                todo = tasks[step.todo_id]
                untouched = todo_stamp(todo) == step.original
                step.due = todo.due_date = datetime.fromisoformat(slot["end"])
                db.flush()
                if untouched:
                    step.original = todo_stamp(todo)
            for field, value in command.schedule.model_dump().items():
                setattr(plan, field, value)
            plan.quiet_until = None
            self._event(db, plan, "rescheduled", len(open_steps), now, token)
            return self._snapshot(db, owner, [plan])[0]

    def note(self, owner, key, index):
        # Look up the current link and its owner together. The browser never
        # guesses a note by title or relies on a potentially stale first page.
        with self.db.get_session() as db:
            row = (db.query(Note).join(PlanStep, PlanStep.note_id == Note.id)
                   .join(ActionPlan, ActionPlan.id == PlanStep.plan_id).filter(
                       ActionPlan.key == key, ActionPlan.user_id == owner, PlanStep.position == index,
                       Note.user_id == owner).one_or_none())
            if not row:
                raise AssistantProblem("没有找到这篇笔记，可能已被移除。", 404)
            return {"id": row.id, "title": row.title, "body": row.content}

    def execute(self, owner, key, index, action: Action):
        token = digest([index, action.model_dump(mode="json")])
        with self.write(owner) as db:
            plan = self._plan(db, owner, key)
            if plan and plan.last_request == token:
                return self._snapshot(db, owner, [plan])[0]
            self._check(plan, action.version)
            step = db.query(PlanStep).filter_by(plan_id=plan.id, position=index).one_or_none()
            if not step or not plan.active:
                raise AssistantProblem("该计划步骤不存在。", 404)
            task = self._tasks(db, owner, [step], lock=True).get(step.todo_id)
            if not task or todo_stamp(task) != action.task_stamp:
                raise AssistantProblem("这条待办已变动，请刷新后重新确认。")
            now = self.clock()
            done = action.operation != "reopen"
            if bool(task.completed) == done:
                raise AssistantProblem("这条待办已变更，请刷新。")
            if action.operation == "deliver":
                if step.delivered or task.note_id is not None:
                    raise AssistantProblem("此步骤已关联笔记，请在我的记录中编辑。")
                note = Note(user_id=owner, title=action.title, content=action.body, status="published")
                db.add(note)
                db.flush()
                step.delivered, step.note_id, task.note_id = True, note.id, note.id
            task.completed = done
            task.completed_at = now if done else None
            plan.quiet_until = None
            self._event(db, plan, action.operation, index + 1, now, token)
            return self._snapshot(db, owner, [plan])[0]

    def manage(self, owner, key, command: Version, operation):
        with self.write(owner) as db:
            plan = self._check(self._plan(db, owner, key), command.version)
            now = self.clock()
            if operation == "delete":
                # Removing a plan never deletes its associated notes or tasks.
                db.query(PlanEvent).filter_by(plan_id=plan.id).delete()
                db.query(PlanStep).filter_by(plan_id=plan.id).delete()
                db.delete(plan)
                return {"removed": key}
            if not plan.active:
                raise AssistantProblem("计划还没有执行。")
            steps = self._steps(db, plan)
            tasks = self._tasks(db, owner, steps, lock=True)
            if operation == "undo":
                for step in steps:
                    task = tasks.get(step.todo_id)
                    if (not task or step.delivered or task.completed or step.original != todo_stamp(task)):
                        raise AssistantProblem("待办已经更改或完成，无法整批撤回。未删除任何内容。")
                for step in steps:
                    db.delete(tasks[step.todo_id])
                    step.todo_id = step.original = None
                plan.active, plan.quiet_until = False, None
            elif operation in ("snooze", "resume"):
                plan.quiet_until = (datetime.combine(now.date() + timedelta(days=1), time.min)
                                    if operation == "snooze" else None)
            else:
                raise AssistantProblem("操作不存在。", 404)
            self._event(db, plan, operation, len(steps), now)
            return self._snapshot(db, owner, [plan])[0]

    def complete_loose_task(self, owner, task_id, stamp):
        with self.write(owner) as db:
            task = db.query(Todo).filter_by(id=task_id, user_id=owner).with_for_update().one_or_none()
            if not task or task.completed or todo_stamp(task) != stamp:
                raise AssistantProblem("待办已变化，请刷新。")
            if db.query(PlanStep).filter_by(todo_id=task_id).first():
                raise AssistantProblem("请从行动计划中完成这一步。")
            task.completed, task.completed_at = True, self.clock()
            return {"completed": task_id}
