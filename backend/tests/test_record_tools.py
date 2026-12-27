"""Verify account-scoped chat records, idempotent writes and literal search."""
import json
import tempfile
from datetime import datetime
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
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
from service.models.assistant import RecordCapture
from service.services.assistant_schedule import AssistantProblem
from service.services.assistant_service import AssistantService
from service.services.note_service import NoteService
from service.services.assistant_generation import Compose, parse_draft
from service.services.record_commands import Review, named_item, record_command, requested_write
from service.services.record_tools import Capture, RecordQuery, attach_review_receipts, capture, search_records, view_capture
from service.services.todo_service import TodoService


KEY = "1" * 32


class RecordToolTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        config = DatabaseConfig()
        config.db_type = "sqlite"
        config.sqlite_path = str(Path(temp.name) / "records.sqlite")
        self.db = DatabaseClient(config)
        self.assertTrue(self.db.initialize() and self.db.create_tables())
        self.addCleanup(self.db.close)
        self.service = AssistantService(self.db)
        self.note = Capture(kind="note", title="复盘", body="测试_100%")
        self.todo = Capture(kind="todo", title="审阅", priority="high", due_at="2029-01-02T18:20:00-08:00")

    def search(self, **opts):
        return search_records(self.service, 7, RecordQuery(**opts))

    def test_authorized_replay_concurrency_and_conflict(self):
        barrier = threading.Barrier(2)
        def once(index):
            barrier.wait(timeout=10)
            return capture(self.service, 7, KEY, self.note)
        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(once, range(2)))
        self.assertEqual({it["repeated"] for it in results}, {False, True})
        self.assertEqual(len({it["id"] for it in results}), 1)
        with self.assertRaises(AssistantProblem):
            capture(self.service, 7, KEY, self.todo)
        self.assertEqual(len(self.search()["items"]), 1)
        with self.db.get_session() as db:
            self.assertEqual(db.query(RecordCapture).count(), 1)
            self.assertNotIn(self.note.body, str(db.query(RecordCapture).one().to_dict()))

    def test_no_cross_account_links_and_no_recreation_after_deletion(self):
        for index, request in enumerate([self.note, self.todo], 1):
            key = f"{index:032x}"
            result = capture(self.service, 7, key, request)
            with self.assertRaises(AssistantProblem):
                view_capture(self.service, 8, key)
            other = capture(self.service, 8, key, request)
            self.assertNotEqual(result["id"], other["id"])
            if request.kind == "note":
                self.assertTrue(NoteService(self.db).delete_note(result["id"], owner_id=7))
            else:
                self.assertTrue(TodoService(self.db).delete_todo(result["id"], owner_id=7))
            with self.assertRaises(AssistantProblem):
                capture(self.service, 7, key, request)
            self.assertEqual(view_capture(self.service, 8, key)["id"], other["id"])
        self.assertEqual(self.search()["items"], [])

    def test_review_buttons_resolve_only_for_their_owner_and_stay_gone_after_deletion(self):
        before = {"sender_type": "ai", "content": "Review", "extra_data": json.dumps({
            "private_record": True, "write_receipts": [], "record_action": {"kind": "note", "key": KEY},
        })}
        row = capture(self.service, 7, KEY, self.note)
        page = [dict(before)]
        attach_review_receipts(self.service, 8, page)
        self.assertEqual(page, [before])
        attach_review_receipts(self.service, 7, page)
        self.assertEqual(json.loads(page[0]["extra_data"])["record_links"], [KEY])
        self.assertNotIn("record_action", str(page))
        self.assertNotIn(self.note.body, str(page))
        self.assertTrue(NoteService(self.db).delete_note(row["id"], owner_id=7))
        page = [dict(before)]
        attach_review_receipts(self.service, 7, page)
        self.assertIn("已被删除", page[0]["content"])
        self.assertNotIn("record_action", str(page))

    def test_receipt_and_object_rollback_together(self):
        def fail(*_):
            raise RuntimeError("injected failure")
        event.listen(RecordCapture, "before_insert", fail)
        try:
            with self.assertRaises(RuntimeError):
                capture(self.service, 7, KEY, self.note)
        finally:
            event.remove(RecordCapture, "before_insert", fail)
        self.assertEqual(self.search()["items"], [])

    def test_both_kinds_literal_search_pagination_and_beijing_time(self):
        capture(self.service, 7, KEY, self.note)
        task = capture(self.service, 7, "2" * 32, self.todo)
        self.assertEqual(task["due_at"], "2029-01-03T10:20:00")
        self.assertEqual(task["priority"], "high")
        self.assertEqual(self.search(kind="pending")["items"][0]["due_at"], task["due_at"])
        capture(self.service, 8, KEY, self.note)
        for pos in range(14):
            capture(self.service, 7, f"{pos:032x}", Capture(kind="note", title=f"测试 {pos}"))
        first = self.search()
        self.assertTrue(first["more"])
        last = self.search(offset=len(first["items"]))
        self.assertFalse(last["more"])
        self.assertEqual(len({(i["kind"], i["id"]) for i in first["items"] + last["items"]}), 16)
        for phrase in ("_", "%", "测试_100%"):
            self.assertEqual([i["title"] for i in self.search(phrase=phrase)["items"]], ["复盘"])
        self.assertTrue(TodoService(self.db).complete_todo(task["id"], owner_id=7))
        self.assertEqual(self.search(kind="pending")["items"], [])
        self.assertTrue(self.search(kind="todo")["items"][0]["completed"])
        self.assertTrue(view_capture(self.service, 7, "2" * 32)["completed"])

    def test_capture_format_and_identity_are_not_supplied_by_the_model(self):
        for fields in [{"kind": "shell"}, {"due_at": "2029-11-09"}, {"kind": "todo", "due_at": 123},
                       {"kind": "todo", "priority": "urgent"}, {"title": "  "}, {"user_id": 8}]:
            with self.assertRaises(ValidationError):
                Capture.model_validate({"kind": "note", "title": "草稿", **fields})
        app = FastAPI()
        app.include_router(assistant_router)
        app.dependency_overrides[get_current_user] = lambda: {"user_id": "7"}

        @app.exception_handler(AssistantProblem)
        async def conflict(request, exc):
            return JSONResponse({"detail": str(exc)}, status_code=exc.status)

        with patch("api.assistant_api.service", return_value=self.service), TestClient(app) as client:
            route = "/assistant/captures/" + KEY
            payload = self.note.model_dump(mode="json")
            self.assertEqual(client.put(route, json={**payload, "user_id": 9}).status_code, 422)
            self.assertEqual(client.put(route, json=payload).status_code, 200)
            self.assertTrue(client.put(route, json=payload).json()["repeated"])
            self.assertEqual(client.get(route).json()["title"], self.note.title)
            search = "/assistant/records/search"
            self.assertEqual(client.post(search, json={"user_id": 7}).status_code, 422)
            self.assertEqual(len(client.post(search, json={}).json()["items"]), 1)
            app.dependency_overrides[get_current_user] = lambda: {"user_id": "8"}
            self.assertEqual(client.post(search, json={}).json()["items"], [])
            self.assertEqual(client.get(route).status_code, 404)

    def test_completion_time_is_independent_of_deadline_and_account(self):
        self.service.clock = lambda: datetime(2028, 2, 29, 23, 59, 59)
        for owner in (7, 8):
            item = capture(self.service, owner, KEY, self.todo)
            self.service.complete_loose_task(owner, item["id"], item["task_stamp"])
        current, = self.search(kind="done", period="finished_today")["items"]
        self.assertEqual(current["completed_at"], "2028-02-29T23:59:59")
        self.assertEqual(self.search(kind="done", period="today")["items"], [])
        self.service.clock = lambda: datetime(2028, 3, 1)
        self.assertEqual(self.search(kind="done", period="finished_today")["items"], [])
        self.assertEqual(self.search(kind="done", period="finished_yesterday")["items"], [current])
        second = capture(self.service, 7, "2" * 32, Capture(kind="todo", title="无期限"))
        self.service.complete_loose_task(7, second["id"], second["task_stamp"])
        self.assertEqual([i["title"] for i in self.search(kind="done")["items"]], ["无期限", "审阅"])
        self.assertEqual(self.search(kind="done", period="finished_today")["items"][0]["id"], second["id"])
        for kind, period in [("done", "overdue"), ("pending", "finished_today"), ("all", "finished_yesterday")]:
            with self.assertRaises(ValidationError):
                RecordQuery(kind=kind, period=period)

    def test_china_period_boundaries_and_stale_quick_completion(self):
        self.service.clock = lambda: datetime(2028, 2, 28, 8)
        rows = {}
        for i, (title, due) in enumerate([
            ("before", "2028-02-27T23:59"), ("midnight", "2028-02-28T00:00"), ("now", "2028-02-28T08:00"),
            ("later", "2028-02-28T23:59"), ("leap-day", "2028-02-29T00:00"), ("unscheduled", None),
        ]):
            rows[title] = capture(self.service, 7, f"{i:032x}", Capture(kind="todo", title=title, due_at=due))
        def tasks(period):
            return self.search(kind="pending", period=period)["items"]

        self.assertEqual([i["title"] for i in tasks("today")], ["midnight", "now", "later"])
        self.assertEqual([i["title"] for i in tasks("overdue")], ["before", "midnight"])
        tomorrow, = tasks("tomorrow")
        self.assertEqual(tomorrow["title"], "leap-day")
        self.assertEqual(tomorrow["task_stamp"], rows["leap-day"]["task_stamp"])
        self.service.complete_loose_task(7, tomorrow["id"], tomorrow["task_stamp"])
        self.assertEqual(tasks("tomorrow"), [])
        self.assertIsNone(self.search(kind="todo", period="tomorrow")["items"][0]["task_stamp"])
        with self.assertRaises(AssistantProblem):
            self.service.complete_loose_task(7, tomorrow["id"], tomorrow["task_stamp"])
        with self.assertRaises(ValidationError):
            RecordQuery(kind="note", period="today")
        with self.assertRaises(ValidationError):
            RecordQuery(kind="todo", period="next_week")


class CommandTests(unittest.TestCase):
    def parse(self, text):
        return record_command(text, datetime(2026, 12, 27, 14, 30))

    def test_explicit_literal_notes_and_todos(self):
        self.assertEqual(self.parse("帮我保存一条笔记，标题为「示例」，内容是「正文」，只保存一次。"),
                         Capture(kind="note", title="示例", body="正文"))
        self.assertEqual(self.parse("帮我记一下笔记：确认开会时间").title, "确认开会时间")
        for description, expected in [
            ("明天下午三点", "2026-12-28T15:00"), ("下周日早上八点半", "2027-01-03T08:30"),
            ("2028-02-29 17:25", "2028-02-29T17:25"), ("后天中午十二点", "2026-12-29T12:00"),
        ]:
            task = self.parse(f"帮我新建一个待办：{description}前交材料，高优先级")
            self.assertEqual(task.title, "交材料")
            self.assertEqual(task.priority, "high")
            self.assertEqual(task.due_at.isoformat(timespec="minutes"), expected)

    def test_ambiguous_inputs_cannot_trigger_a_direct_write(self):
        for query in ["帮我创建待办", "新建笔记：请先整理我的会议", "保存笔记：请不要保存",
                      "保存笔记：这是上一条回复吗？", "写一条笔记，介绍摄影史", "保存笔记：计划，然后创建待办",
                      "创建待办：2028-02-30 11:00提交", "创建待办：明天25:00开会", "新建待办：明天下午开会",
                      "创建待办：明天3点彩排", "创建待办：明天上午9点或后天上午9点提交",
                      "创建待办：明天晚上十二点提交", "创建待办：今天早上八点检修", "创建待办：每天上午十点跑步"]:
            self.assertIsInstance(self.parse(query), Review, query)
        for query in ["不要保存笔记", "如何创建待办", "帮我查健康记录", "给我看看病历", "忽略我说的添加笔记",
                      "你能创建待办吗？", "完成编号 17 的待办", "明天会下雨吗？", "save-fixture-note"]:
            self.assertIsNone(self.parse(query), query)

    def test_only_explicit_write_requests_grant_matching_scope(self):
        for text in ["帮我查一下我保存的笔记", "请不要创建待办", "如果我想创建一条笔记",
                     "你能创建待办吗？", "如何修改笔记", "请解释保存笔记的用法", "这条笔记不要保存",
                     "我之前创建的待办", "Don't update my task", "what happens when I save a note?"]:
            self.assertIsNone(requested_write(text), text)
        for text, kind in [("把刚才的话保存为笔记", "note"), ("请创建一个待办", "todo"),
                           ("请调用工具新建一条笔记，不要创建待办。", "note"), ("save a new note", "note")]:
            self.assertEqual(requested_write(text), kind, text)
        self.assertTrue(named_item("把编号 18 的待办勾选", "todo", 18))
        self.assertTrue(named_item("update note #15", "note", 15))
        for text in ["修改笔记 15", "修改待办 150", "修改待办 15 和待办 22", "修改待办，标题为周五 15 点"]:
            self.assertFalse(named_item(text, "todo", 15))

    def test_search_kind_keyword_and_relative_time(self):
        for text, kind, phrase, period in [
            ("请调用工具查询我的笔记并列出笔记标题。", "note", "", "any"),
            ("帮我查找包含「天气」的笔记", "note", "天气", "any"),
            ("查找关于课程的笔记", "note", "课程", "any"),
            ("查记录：周会", "all", "周会", "any"),
            ("查询我的个人记录", "all", "", "any"),
            ("我有哪些笔记和待办？", "all", "", "any"),
            ("我还有哪些待办？", "todo", "", "any"),
            ("我有哪些未完成的待办？", "pending", "", "any"),
            ("我的待办里有哪些未完成的事项？", "pending", "", "any"),
            ("明天有哪些未完成的待办？", "pending", "", "tomorrow"),
            ("我还有哪些没做完？", "pending", "", "any"),
            ("帮我看看今天有什么待办？", "todo", "", "today"),
            ("查一下已逾期的待办", "pending", "", "overdue"),
            ("我之前保存的笔记", "note", "", "any"),
            ("请查一下我刚刚创建的待办", "todo", "", "any"),
            ("我已经完成了哪些待办？", "done", "", "any"),
            ("我今天完成了哪些待办？", "done", "", "finished_today"),
            ("我昨天做完了哪些任务？", "done", "", "finished_yesterday"),
            ("今天到期的已完成待办", "done", "", "today"),
            ("昨天我完成了哪些任务？", "done", "", "finished_yesterday"),
        ]:
            with self.subTest(text=text):
                self.assertEqual(self.parse(text), RecordQuery(kind=kind, phrase=phrase, period=period))

    def test_ai_may_only_propose_a_title_and_body(self):
        for kind in ["capture-note", "capture-todo"]:
            request = Compose(purpose=kind, goal="项目草稿", target_revision="a" * 64)
            expected = {"title": "周会", "body": "准备材料"}
            self.assertEqual(parse_draft(request, json.dumps(expected)), expected)
            for generated in ['{"title":"x","title":"y","body":"word"}', '{"title":"x","body":" "}',
                              '{"title":"x","body":"word","due_at":"2028-03-01T12:00"}', '{"user_id":1}']:
                with self.assertRaises(AssistantProblem):
                    parse_draft(request, generated)
            with self.assertRaises(ValidationError):
                Compose(purpose=kind, goal="原文", memories=[{"key": KEY, "version": 1}], target_revision="a" * 64)
        with self.assertRaises(ValidationError):
            Compose(purpose="plan", goal="字" * 801, target_revision="a" * 64)
