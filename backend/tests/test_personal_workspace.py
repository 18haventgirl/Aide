"""Real SQLite transactions and synthetic data, no gateway credentials or network."""

import asyncio
import json
import tempfile
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta
from pathlib import Path
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.responses import JSONResponse
from fastapi.testclient import TestClient
from pydantic import ValidationError
from sqlalchemy import event

from api.assistant_api import assistant_router
from core.auth_core import get_current_user
from core.database_core.client import DatabaseClient
from core.database_core.config import DatabaseConfig
from service.models.assistant import ActionPlan, Memory, PlanEvent, PlanStep
from service.models.note import Note
from service.models.todo import Todo
from service.services.assistant_generation import Compose, _stream_text, parse_draft, with_memory
from service.services.assistant_schedule import (
    Action, AssistantProblem, MemoryInput, MemoryRef, PlanInput, Reflow, Reservation, SavePlan,
    Schedule, Version, allocate,
)
from service.services.assistant_service import AssistantService, todo_stamp
from service.services.note_service import NoteService
from service.services.todo_service import TodoService

MONDAY = datetime(2026, 6, 1, 9, 0)
KEY = "c" * 32


def sample(**fields):
    return PlanInput(
        goal="准备一次十分钟的项目分享", title="准备分享", source="template",
        schedule=Schedule(**{"start": MONDAY.date(), "clock": "10:00", "minutes": 60,
                             "weekdays": True, **fields}),
        steps=[{"title": title, "detail": "明确检查项", "minutes": 30} for title in ["写提纲", "做演示", "排练"]],
    )


class ScheduleTests(unittest.TestCase):
    def test_today_rounding_weekend_and_deadline_overflow(self):
        friday = MONDAY + timedelta(days=4, hours=1, minutes=1)
        schedule = sample(deadline=friday.date()).schedule
        result = allocate(schedule, [30, 30, 30], [], friday)
        self.assertEqual(result["slots"][0]["start"], "2026-06-05T10:05")
        self.assertEqual(result["slots"][1]["start"], "2026-06-08T10:00")
        self.assertEqual(result["late_days"], 3)
        self.assertEqual(result["days"], 2)

    def test_overlap_and_back_to_back_blocks(self):
        schedule = sample().schedule
        busy = [Reservation(MONDAY + timedelta(minutes=m), 15) for m in [75, 80, 95]]
        result = allocate(schedule, [15, 10, 10], busy, MONDAY)
        self.assertEqual(result["slots"][0]["start"], "2026-06-01T10:35")
        self.assertEqual(result["slots"][1]["end"], "2026-06-01T11:00")
        self.assertEqual(result["slots"][2]["start"], "2026-06-02T10:00")
        self.assertEqual(result["conflicts"], 3)

    def test_no_out_of_window_or_silent_overbooking(self):
        with self.assertRaises(ValidationError):
            sample(clock="23:30")
        with self.assertRaises(ValidationError):
            sample(deadline=date(2026, 5, 31))
        for durations in ([65], []):
            with self.assertRaises(AssistantProblem):
                allocate(sample().schedule, durations, [], MONDAY)
        with self.assertRaises(AssistantProblem):
            allocate(sample(start=date(9999, 1, 1)).schedule, [20], [], MONDAY)

    def test_repeated_arbitrary_conflicts_keep_steps_in_order(self):
        for daily in (20, 45, 60, 180):
            busy = [Reservation(MONDAY + timedelta(minutes=65 + i * 9), 8) for i in range(15)]
            schedule = sample(minutes=daily).schedule
            durations = [10, 15, 5, 5, 20, 5, 5]
            planned = allocate(schedule, durations, busy, MONDAY)
            end = MONDAY
            for row, minutes in zip(planned["slots"], durations, strict=True):
                start, finish = map(datetime.fromisoformat, (row["start"], row["end"]))
                self.assertLessEqual(end, start)
                self.assertLess(start.weekday(), 5)
                self.assertGreaterEqual(start.hour, 10)
                self.assertLessEqual(finish.hour * 60 + finish.minute, 600 + daily)
                self.assertEqual(finish - start, timedelta(minutes=minutes))
                for item in busy:
                    self.assertTrue(start >= item.end or finish <= item.end - timedelta(minutes=item.minutes))
                end = finish


class WorkspaceTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        config = DatabaseConfig()
        config.db_type = "sqlite"
        config.sqlite_path = str(Path(tmp.name) / "workspace.sqlite")
        self.db = DatabaseClient(config)
        self.assertTrue(self.db.initialize() and self.db.create_tables())
        self.addCleanup(self.db.close)
        self.now = MONDAY
        self.service = AssistantService(self.db, lambda: self.now)

    def draft(self, spec=None, activate=True, version=0):
        spec = spec or sample()
        proposal = self.service.preview(7, spec)
        return SavePlan(plan=spec, preview=proposal["preview"], activate=activate, version=version)

    def counts(self):
        with self.db.get_session() as db:
            return [db.query(model).count() for model in (ActionPlan, PlanStep, Todo, Note, PlanEvent)]

    def task(self, plan, op="complete", index=0, **fields):
        row = plan["steps"][index]
        return Action(version=plan["version"], task_stamp=row["task_stamp"], operation=op, **fields)

    def test_saved_draft_survives_reload_then_approval_and_safe_undo(self):
        request = self.draft(activate=False)
        self.assertEqual(self.counts(), [0, 0, 0, 0, 0])
        self.service.save(7, KEY, request)
        self.assertEqual(self.counts(), [1, 3, 0, 0, 1])
        workspace = AssistantService(self.db, lambda: self.now).workspace(7)
        self.assertEqual(workspace["plans"][0]["state"], "draft")
        self.assertIsNone(workspace["suggestion"])
        applied = self.service.save(7, KEY, self.draft(version=1))
        self.assertTrue(applied["can_undo"])
        self.assertEqual(applied["events"][0]["kind"], "approved")
        self.assertEqual(self.counts(), [1, 3, 3, 0, 2])
        self.assertEqual(self.service.workspace(7)["suggestion"]["kind"], "today")
        back = self.service.manage(7, KEY, Version(version=2), "undo")
        self.assertEqual(back["state"], "draft")
        self.assertEqual(self.counts(), [1, 3, 0, 0, 3])
        with self.assertRaises(AssistantProblem):
            self.service.save(7, KEY, self.draft(version=1))

    def test_concurrent_double_click_creates_one_batch(self):
        request = self.draft()
        barrier = threading.Barrier(2)

        def send():
            barrier.wait(4)
            return self.service.save(7, KEY, request)

        with ThreadPoolExecutor(2) as executor:
            first, second = list(executor.map(lambda _: send(), range(2)))
        self.assertEqual(first, second)
        self.assertEqual(self.counts(), [1, 3, 3, 0, 1])

    def test_failure_halfway_undoes_the_whole_transaction(self):
        def fail(_mapper, _connection, target):
            if target.title == "做演示":
                raise RuntimeError("injected failure")
        event.listen(Todo, "before_insert", fail)
        try:
            with self.assertRaises(RuntimeError):
                self.service.save(7, KEY, self.draft())
        finally:
            event.remove(Todo, "before_insert", fail)
        self.assertEqual(self.counts(), [0, 0, 0, 0, 0])

    def test_overfull_deadline_and_changed_preview_require_new_approval(self):
        with self.assertRaises(AssistantProblem):
            self.service.save(7, KEY, self.draft(sample(deadline=MONDAY.date())))
        old = self.draft()
        with self.db.get_session() as db:
            db.add(Todo(user_id=7, title="other", due_date=MONDAY + timedelta(minutes=80)))
            db.commit()
        with self.assertRaises(AssistantProblem):
            self.service.save(7, KEY, old)
        self.assertEqual(self.counts(), [0, 0, 1, 0, 0])
        new = self.service.save(7, KEY, self.draft())
        self.assertEqual(new["steps"][0]["start"], "2026-06-01T10:20:00")
        self.assertEqual(len(self.service.workspace(7)["standalone"]), 1)

    def test_cross_account_reads_and_writes_are_rejected(self):
        plan = self.service.save(7, KEY, self.draft())
        empty = self.service.workspace(8)
        self.assertEqual(empty["plans"], [])
        self.assertEqual(empty["standalone"], [])
        self.assertIsNone(empty["suggestion"])
        for action in ("delete", "snooze", "undo", "resume"):
            with self.assertRaises(AssistantProblem):
                self.service.manage(8, KEY, Version(version=1), action)
        with self.assertRaises(AssistantProblem):
            self.service.execute(8, KEY, 0, self.task(plan))
        with self.assertRaises(AssistantProblem):
            self.service.save(8, KEY, self.draft())
        self.assertEqual(self.counts(), [1, 3, 3, 0, 1])

    def test_task_updates_keep_account_wall_time_and_allow_explicit_removal(self):
        plan = self.service.save(7, KEY, self.draft())
        task_id = plan["steps"][0]["todo_id"]
        service = TodoService(self.db)
        utc = datetime.fromisoformat("2027-01-01T16:37:00+00:00")
        self.assertTrue(service.update_todo(task_id, due_date=utc, owner_id=7))
        self.assertTrue(service.update_todo(task_id, title="保留时分", owner_id=7))
        edited = self.service.workspace(7)["plans"][0]["steps"][0]
        self.assertEqual(edited["end"], "2027-01-02T00:37:00")
        self.assertEqual(edited["start"], "2027-01-02T00:07:00")
        self.assertIsNone(service.update_todo(task_id, clear_due=True, owner_id=8))
        self.assertTrue(service.update_todo(task_id, clear_due=True, owner_id=7))
        self.assertIsNone(self.service.workspace(7)["plans"][0]["steps"][0]["end"])

    def test_due_filter_precedes_pagination_and_counts_use_beijing_time(self):
        service = TodoService(self.db)
        plan = self.service.save(7, KEY, self.draft())
        ids = [s["todo_id"] for s in plan["steps"]]
        service.update_todo(ids[0], due_date=MONDAY - timedelta(minutes=1), owner_id=7)
        service.update_todo(ids[1], clear_due=True, owner_id=7)
        with patch("service.services.todo_service.china_local_datetime", return_value=MONDAY):
            self.assertEqual([t.id for t in service.get_user_todos(7, overdue=True)], [ids[0]])
            self.assertEqual([t.id for t in service.get_user_todos(7, overdue=False, limit=1)], [ids[2]])
            self.assertEqual([t.id for t in service.get_user_todos(7, overdue=False, offset=1)], [ids[1]])
            self.assertEqual(len(service.get_overdue_todos(7)), 1)

    def test_live_edits_veto_undo_and_stale_task_actions(self):
        old = self.service.save(7, KEY, self.draft())
        todo = old["steps"][0]["todo_id"]
        service = TodoService(self.db)
        self.assertTrue(service.update_todo(todo, title="修订后的任务", owner_id=7))
        with self.assertRaises(AssistantProblem):
            self.service.manage(7, KEY, Version(version=1), "undo")
        with self.assertRaises(AssistantProblem):
            self.service.execute(7, KEY, 0, self.task(old))
        current = self.service.workspace(7)["plans"][0]
        self.assertEqual(current["steps"][0]["title"], "修订后的任务")
        self.assertFalse(current["can_undo"])
        self.assertEqual(self.counts(), [1, 3, 3, 0, 1])

    def test_reschedule_changes_only_pending_tasks_and_requires_unchanged_basis(self):
        first = self.service.save(7, KEY, self.draft())
        plan = self.service.execute(7, KEY, 0, self.task(first))
        self.now += timedelta(days=2)
        self.assertEqual(self.service.workspace(7)["suggestion"]["kind"], "late")
        command = Reflow(version=2, schedule=sample().schedule)
        preview = self.service.move(7, KEY, command)
        self.assertEqual(preview["positions"], [1, 2])
        self.assertEqual(self.counts(), [1, 3, 3, 0, 2])
        command.preview = preview["preview"]
        moved = self.service.move(7, KEY, command)
        self.assertEqual(moved["steps"][0], plan["steps"][0])
        self.assertEqual(moved["steps"][1]["start"], "2026-06-03T10:00:00")
        self.assertEqual(self.service.move(7, KEY, command), moved)
        self.assertEqual(self.counts(), [1, 3, 3, 0, 3])
        self.assertEqual(self.service.workspace(7)["suggestion"]["kind"], "today")
        command = Reflow(version=3, schedule=sample(clock="11:00").schedule)
        command.preview = self.service.move(7, KEY, command)["preview"]
        self.assertTrue(TodoService(self.db).complete_todo(moved["steps"][1]["todo_id"], owner_id=7))
        with self.assertRaises(AssistantProblem):
            self.service.move(7, KEY, command)

    def test_snooze_is_owner_scoped_and_expires_in_local_time(self):
        self.service.save(7, KEY, self.draft())
        self.service.manage(7, KEY, Version(version=1), "snooze")
        self.assertIsNone(self.service.workspace(7)["suggestion"])
        self.now += timedelta(days=1)
        self.assertEqual(self.service.workspace(7)["suggestion"]["kind"], "late")

    def test_delivered_note_can_change_and_clear_a_tag_without_changing_its_contents(self):
        plan = self.service.save(7, KEY, self.draft())
        task = self.task(plan, "deliver", title="项目提纲", body="交付内容")
        note_id = self.service.execute(7, KEY, 0, task)["steps"][0]["note_id"]
        notes = NoteService(self.db)
        self.assertEqual(notes.update_note(note_id, tag="lifestyle tips", owner_id=7).tag, "lifestyle tips")
        self.assertIsNone(notes.update_note(note_id, tag="unknown", title="不应写入", owner_id=7))
        self.assertIsNone(notes.update_note(note_id, tag="", owner_id=8))
        self.assertEqual(notes.get_note(note_id).tag, "lifestyle tips")
        self.assertIsNone(notes.update_note(note_id, tag="", owner_id=7).tag)
        saved = notes.get_note(note_id)
        self.assertEqual((saved.tag, saved.title, saved.content), (None, "项目提纲", "交付内容"))

    def test_artifact_is_committed_once_and_survives_plan_removal(self):
        plan = self.service.save(7, KEY, self.draft())
        request = self.task(plan, "deliver", title="项目提纲", body="交付内容，不出现在执行日志中")
        result = self.service.execute(7, KEY, 0, request)
        self.assertEqual(self.service.execute(7, KEY, 0, request), result)
        self.assertEqual(self.counts(), [1, 3, 3, 1, 2])
        self.assertEqual(result["done"], 1)
        self.assertNotIn("交付内容", str(result["events"]))
        self.assertEqual(self.service.note(7, KEY, 0)["body"], request.body)
        for owner, index in ((7, 1), (9, 0)):
            with self.assertRaises(AssistantProblem):
                self.service.note(owner, KEY, index)
        with self.db.get_session() as db:
            self.assertEqual(db.query(Note).one().content, request.body)
            self.assertTrue(db.get(Todo, result["steps"][0]["todo_id"]).completed)
        reopened = self.service.execute(7, KEY, 0, self.task(result, "reopen"))
        with self.assertRaises(AssistantProblem):
            self.service.execute(7, KEY, 0, self.task(reopened, "deliver", title="重复", body="副本"))
        self.service.manage(7, KEY, Version(version=3), "delete")
        self.assertEqual(self.counts(), [0, 0, 3, 1, 0])

    def test_deleted_rows_do_not_reattach_when_sqlite_reuses_ids(self):
        plan = self.service.save(7, KEY, self.draft())
        output = self.service.execute(7, KEY, 0, self.task(plan, "deliver", title="note", body="body"))
        self.assertTrue(NoteService(self.db).delete_note(output["steps"][0]["note_id"], owner_id=7))
        self.assertTrue(TodoService(self.db).delete_todo(plan["steps"][-1]["todo_id"], owner_id=7))
        with self.db.get_session() as db:
            db.add_all([Note(user_id=7, title="unrelated"), Todo(user_id=7, title="unrelated")])
            db.commit()
        after = self.service.workspace(7)["plans"][0]
        self.assertIsNone(after["steps"][0]["note_id"])
        with self.assertRaises(AssistantProblem):
            self.service.note(7, KEY, 0)
        self.assertTrue(after["steps"][2]["removed"])
        self.assertNotIn("unrelated", str(after))

    def test_memory_is_explicit_versioned_and_forgettable(self):
        payload = MemoryInput(body="  偏好简洁  ", category="preference", enabled=True, pinned=True)
        row = self.service.remember(7, payload)
        ref = MemoryRef(key=row["key"], version=1)
        self.assertEqual(self.service.resolve(7, [ref])[0]["text"], "偏好简洁")
        with self.assertRaises(AssistantProblem):
            self.service.remember(7, payload)
        with self.assertRaises(AssistantProblem):
            self.service.resolve(8, [ref])
        with self.assertRaises(AssistantProblem):
            self.service.resolve(7, [ref, ref])
        with self.assertRaises(AssistantProblem):
            self.service.forget(8, ref.key, 1)
        self.service.remember(7, payload.model_copy(update={"version": 1, "enabled": False}), ref.key)
        for ref.version in [1, 2]:
            with self.assertRaises(AssistantProblem):
                self.service.resolve(7, [ref])
        self.service.forget(7, ref.key, 2)
        with self.db.get_session() as db:
            self.assertEqual(db.query(Memory).count(), 0)
        self.assertEqual(self.service.workspace(7)["memories"], [])

    def test_standalone_task_cannot_be_completed_by_another_user(self):
        with self.db.get_session() as db:
            task = Todo(user_id=7, title="清空收件箱")
            db.add(task)
            db.flush()
            stamp, task_id = todo_stamp(task), task.id
            db.commit()
        with self.assertRaises(AssistantProblem):
            self.service.complete_loose_task(9, task_id, stamp)
        self.service.complete_loose_task(7, task_id, stamp)
        self.assertEqual(self.service.workspace(7)["standalone"], [])

    def test_rest_input_cannot_supply_an_owner_or_unreviewed_side_effect(self):
        app = FastAPI()
        app.include_router(assistant_router)
        app.dependency_overrides[get_current_user] = lambda: {"user_id": "7"}

        @app.exception_handler(AssistantProblem)
        async def conflict(request, exc):
            return JSONResponse({"detail": str(exc)}, status_code=exc.status)

        with patch("api.assistant_api.service", return_value=self.service), TestClient(app) as client:
            base = "/assistant"
            self.assertEqual(client.get(base).json()["plans"], [])
            body = sample().model_dump(mode="json")
            self.assertEqual(client.post(base + "/preview", json={**body, "user_id": 8}).status_code, 422)
            preview = client.post(base + "/preview", json=body).json()
            command = {"activate": True, "plan": body, "preview": preview["preview"]}
            path = base + "/plans/" + KEY
            self.assertEqual(client.put(path, json={**command, "shell": "untrusted"}).status_code, 422)
            self.assertEqual(client.put(path, json=command).status_code, 200)
            self.assertEqual(client.post(path + "/other", json={"version": 1}).status_code, 422)


class DraftTests(unittest.TestCase):
    def test_provider_is_only_allowed_to_propose_bounded_steps(self):
        request = Compose(purpose="plan", goal="test", target_revision="b" * 64)
        steps = {"title": "Plan", "steps": [{"title": "A", "minutes": 20}]}
        self.assertEqual(parse_draft(request, '```json\n' + json.dumps(steps) + '\n```')["title"], "Plan")
        for item in [{**steps, "execute": True}, {"title": "X", "steps": steps["steps"] * 2},
                     {"title": "X", "steps": [{"title": "A", "minutes": 80}]}, {}]:
            with self.assertRaises(AssistantProblem):
                parse_draft(request, json.dumps(item))
        history = [{"role": "user", "content": "chat"}]
        self.assertEqual(with_memory(history, []), history)
        prompt = with_memory(history, [{"text": "background"}])
        self.assertNotIn("background", str(history))
        self.assertIn("background", prompt[0]["content"])

    def test_planning_format_diagnostics_never_echo_the_untrusted_reply(self):
        request = Compose(purpose="plan", goal="test", minutes=15, target_revision="b" * 64)
        good = '{"title":"Plan","steps":[{"title":"step","minutes":15}]}'
        self.assertEqual(parse_draft(request, "\ufeff```JSON\n" + good + "\n```")["title"], "Plan")
        for text, code in [
            ("private-model-reply" + good, "plan_json"),
            (good.replace('"minutes":15', '"minutes":5,"minutes":15'), "plan_json"),
            (good.replace("15", '"15"'), "plan_shape"),
            (good.replace("15", "16"), "plan_duration"),
        ]:
            with self.subTest(code=code), self.assertRaises(AssistantProblem) as caught:
                parse_draft(request, text)
            self.assertEqual((caught.exception.status, caught.exception.code), (502, code))
            self.assertNotIn("private-model-reply", str(caught.exception))

    def test_stream_failure_or_tool_response_never_becomes_a_draft(self):
        class Response:
            status_code = 200

            async def aiter_bytes(self):
                yield self.raw

        response = Response()
        response.raw = b'data: {"choices":[{"delta":{"content":"OK"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n'
        self.assertEqual(asyncio.run(_stream_text(response)), "OK")
        response.raw = b'data: {"choices":[{"delta":{"content":"unfinished"}}]}\n\n'
        with self.assertRaises(ValueError):
            asyncio.run(_stream_text(response))
        response.status_code = 503
        with self.assertRaises(AssistantProblem):
            asyncio.run(_stream_text(response))


class GenerationCancellationTests(unittest.IsolatedAsyncioTestCase):
    async def test_disconnect_closes_upstream_and_frees_user_slot(self):
        from api.assistant_api import _generating, compose
        from unittest.mock import AsyncMock, Mock

        cancelled = asyncio.Event()

        async def upstream(*args):
            try:
                await asyncio.sleep(10)
            finally:
                cancelled.set()

        request = Mock(is_disconnected=AsyncMock(return_value=True))
        dto = Compose(purpose="plan", goal="test", target_revision="0" * 64)
        with patch("api.assistant_api.service", return_value=Mock(resolve=Mock(return_value=[]))), \
                patch("api.assistant_api.generate", upstream):
            with self.assertRaises(AssistantProblem) as exc:
                await asyncio.wait_for(compose(dto, request, {"user_id": "53"}), 2)
            self.assertEqual(exc.exception.status, 499)
        self.assertTrue(cancelled.is_set())
        self.assertNotIn(53, _generating)

    async def test_rejects_tools_in_both_response_formats(self):
        class Response:
            status_code = 200

            async def aiter_bytes(self):
                yield self.raw

        response = Response()
        for key in ("tool_calls", "function_call"):
            msg = {"content": "not a plain draft", key: [{"name": "example"}]}
            for form in ("message", "delta"):
                raw = json.dumps({"choices": [{form: msg, "finish_reason": "stop"}]})
                response.raw = (("data: " if form == "delta" else "") + raw).encode()
                with self.assertRaises(ValueError):
                    await _stream_text(response)
