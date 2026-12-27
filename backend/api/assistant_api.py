"""Authenticated personal workspace. No operation accepts a user id or an arbitrary tool name."""

import asyncio
from typing import Literal

from fastapi import APIRouter, Path, Query, Request

from core.auth_core import CurrentUser
from service.service_manager import service_manager
from service.services.assistant_generation import Compose, generate
from service.services.assistant_schedule import (
    Action, AssistantProblem, Input, Key, MemoryInput, PlanInput, Reflow,
    SavePlan, Stamp, Version,
)
from service.services.assistant_service import AssistantService
from service.services.record_tools import Capture, RecordQuery, capture, search_records, view_capture

assistant_router = APIRouter(prefix="/assistant", tags=["个人助理"])
_generating: set[int] = set()


def service() -> AssistantService:
    return service_manager.get_service("personal_workspace", AssistantService)


@assistant_router.get("")
def home(user=CurrentUser):
    return service().workspace(int(user["user_id"]))


@assistant_router.put("/captures/{key}")
def capture_record(key: Key, payload: Capture, user=CurrentUser):
    return capture(service(), int(user["user_id"]), key, payload)


@assistant_router.get("/captures/{key}")
def read_capture(key: Key, user=CurrentUser):
    return view_capture(service(), int(user["user_id"]), key)


@assistant_router.post("/records/search")
def find_records(payload: RecordQuery, user=CurrentUser):
    return search_records(service(), int(user["user_id"]), payload)


@assistant_router.post("/memories")
def remember(payload: MemoryInput, user=CurrentUser):
    return service().remember(int(user["user_id"]), payload)


@assistant_router.put("/memories/{key}")
def revise(key: Key, payload: MemoryInput, user=CurrentUser):
    return service().remember(int(user["user_id"]), payload, key)


@assistant_router.delete("/memories/{key}")
def forget(key: Key, version: int = Query(ge=1), user=CurrentUser):
    return service().forget(int(user["user_id"]), key, version)


async def _while_connected(request: Request, operation):
    """Stop holding a user slot or reading an upstream stream after the tab aborts."""
    task = asyncio.create_task(operation)
    try:
        while not task.done():
            await asyncio.wait({task}, timeout=.25)
            if not task.done() and await request.is_disconnected():
                raise AssistantProblem("本次起草已取消。", 499)
        return task.result()
    finally:
        if not task.done():
            task.cancel()
        await asyncio.gather(task, return_exceptions=True)


@assistant_router.post("/compose")
async def compose(payload: Compose, request: Request, user=CurrentUser):
    owner = int(user["user_id"])
    if owner in _generating or len(_generating) >= 6:
        raise AssistantProblem("正在起草，请等本次结束再尝试。", 429)
    _generating.add(owner)
    try:
        memories = await asyncio.to_thread(service().resolve, owner, payload.memories)
        return await _while_connected(request, generate(payload, memories))
    finally:
        _generating.discard(owner)


@assistant_router.post("/preview")
def preview(payload: PlanInput, user=CurrentUser):
    return service().preview(int(user["user_id"]), payload)


@assistant_router.put("/plans/{key}")
def save(key: Key, payload: SavePlan, user=CurrentUser):
    return service().save(int(user["user_id"]), key, payload)


@assistant_router.post("/plans/{key}/reschedule")
def reschedule(key: Key, payload: Reflow, user=CurrentUser):
    return service().move(int(user["user_id"]), key, payload)


@assistant_router.get("/plans/{key}/steps/{position}/note")
def note(key: Key, position: int = Path(ge=0, le=9), user=CurrentUser):
    return service().note(int(user["user_id"]), key, position)


@assistant_router.post("/plans/{key}/steps/{position}")
def act(key: Key, payload: Action, position: int = Path(ge=0, le=9), user=CurrentUser):
    return service().execute(int(user["user_id"]), key, position, payload)


@assistant_router.post("/plans/{key}/{operation}")
def manage(key: Key, operation: Literal["snooze", "resume", "delete", "undo"], payload: Version,
           user=CurrentUser):
    return service().manage(int(user["user_id"]), key, payload, operation)


class CompleteTask(Input):
    task_stamp: Stamp


@assistant_router.post("/tasks/{task_id}/complete")
def complete(task_id: int, payload: CompleteTask, user=CurrentUser):
    return service().complete_loose_task(int(user["user_id"]), task_id, payload.task_stamp)
