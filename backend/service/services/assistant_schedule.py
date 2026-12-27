"""Deterministic planning. All moments are naive China Standard Time, like the local Todo store."""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator


class AssistantProblem(Exception):
    def __init__(self, message: str, status: int = 409, *, code: str | None = None):
        super().__init__(message)
        self.status = status
        self.code = code


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True, allow_inf_nan=False)


Key = Annotated[str, StringConstraints(pattern=r"^[0-9a-f]{32}$")]
Stamp = Annotated[str, StringConstraints(pattern=r"^[0-9a-f]{64}$")]


class MemoryRef(Input):
    key: Key
    version: int = Field(strict=True, ge=1)


class MemoryInput(Input):
    category: Literal["preference", "goal", "routine", "context"]
    body: str = Field(min_length=1, max_length=360)
    source: Literal["manual", "chat"] = "manual"
    enabled: bool = Field(strict=True)
    pinned: bool = Field(strict=True)
    version: int = Field(default=0, ge=0, strict=True)


class StepInput(Input):
    title: str = Field(min_length=1, max_length=140)
    detail: str = Field(default="", max_length=800)
    minutes: int = Field(ge=5, le=240, strict=True)


class StepList(Input):
    title: str = Field(min_length=1, max_length=100)
    steps: list[StepInput] = Field(min_length=1, max_length=10)

    @model_validator(mode="after")
    def unique(self):
        if len({step.title.casefold() for step in self.steps}) != len(self.steps):
            raise ValueError("Duplicate step")
        return self


class Schedule(Input):
    start: date
    clock: str = Field(pattern=r"^(?:[01]\d|2[0-3]):[0-5]\d$")
    minutes: int = Field(ge=15, le=240, strict=True)
    weekdays: bool = Field(strict=True)
    deadline: date | None = None

    @model_validator(mode="after")
    def window(self):
        t = time.fromisoformat(self.clock)
        if t.hour * 60 + t.minute + self.minutes >= 24 * 60:
            raise ValueError("Choose a window that ends before midnight")
        if self.deadline is not None and self.deadline < self.start:
            raise ValueError("Deadline before start")
        return self


class PlanInput(StepList):
    goal: str = Field(min_length=1, max_length=800)
    source: Literal["ai", "template", "manual"]
    schedule: Schedule


class SavePlan(Input):
    version: int = Field(default=0, ge=0, strict=True)
    plan: PlanInput
    activate: bool = Field(strict=True)
    preview: Stamp


class Version(Input):
    version: int = Field(ge=1, strict=True)


class Reflow(Version):
    schedule: Schedule
    preview: Stamp | None = None


class Action(Version):
    task_stamp: Stamp
    operation: Literal["complete", "reopen", "deliver"]
    title: str = Field(default="", max_length=140)
    body: str = Field(default="", max_length=9000)

    @model_validator(mode="after")
    def require_note(self):
        if self.operation == "deliver" and (not self.title or not self.body):
            raise ValueError("An approved note needs both a title and a body")
        return self


def digest(value) -> str:
    raw = json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"), default=str)
    return hashlib.sha256(raw.encode()).hexdigest()


@dataclass(frozen=True)
class Reservation:
    end: datetime
    minutes: int


def allocate(schedule: Schedule, durations: list[int], busy: list[Reservation], now: datetime) -> dict:
    """First fit in step order, avoiding existing time boxes. Preserve whole steps."""
    if schedule.start > now.date() + timedelta(days=366):
        raise AssistantProblem("请从未来一年内选择开始日期。", 422)
    if not durations:
        raise AssistantProblem("当前没有需要安排的步骤。")
    if any(n > schedule.minutes for n in durations):
        raise AssistantProblem("有步骤超过每日可用时长，请拆小这一步或增加每日时长。", 422)
    first = max(schedule.start, now.date())
    start_time = time.fromisoformat(schedule.clock)
    rounded = now.replace(second=0, microsecond=0)
    if rounded < now:
        rounded += timedelta(minutes=1)
    rounded += timedelta(minutes=(-rounded.minute) % 5)
    blocked = {}
    for entry in busy:
        a, b = entry.end - timedelta(minutes=entry.minutes), entry.end
        for day in {a.date(), b.date()}:
            if day >= first:
                blocked.setdefault(day, []).append((a, b))
    day, slots, shifted = first, [], 0
    while day <= first + timedelta(days=366) and len(slots) < len(durations):
        if not schedule.weekdays or day.weekday() < 5:
            window = datetime.combine(day, start_time)
            limit = window + timedelta(minutes=schedule.minutes)
            cursor = max(rounded, window)
            conflicts = sorted(blocked.get(day, []))
            while len(slots) < len(durations):
                length = timedelta(minutes=durations[len(slots)])
                for start, end in conflicts:
                    if end <= cursor:
                        continue
                    if cursor + length <= start or cursor + length > limit:
                        break
                    cursor = end
                    shifted += 1
                if cursor + length > limit:
                    break
                finish = cursor + length
                slots.append({"start": cursor.isoformat(timespec="minutes"),
                              "end": finish.isoformat(timespec="minutes")})
                cursor = finish
        day += timedelta(days=1)
    if len(slots) != len(durations):
        raise AssistantProblem("一年内没有足够的时段，请改用其他时间或增加每日时长。", 422)
    last = date.fromisoformat(slots[-1]["end"][:10])
    return {
        "slots": slots, "conflicts": shifted,
        "minutes": sum(durations), "days": len({slot["end"][:10] for slot in slots}),
        "late_days": max(0, (last - schedule.deadline).days) if schedule.deadline else 0,
    }
