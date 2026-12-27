"""Conservative commands for the authenticated tool chat, independent of model uptime.

Only a single explicit create with literal content may write. Ambiguous entries
open a review form. Search, review and save do not run an SDK model.
"""

import re
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Literal

from service.services.record_tools import Capture, RecordQuery


@dataclass(frozen=True)
class Review:
    kind: Literal["note", "todo"]


_PREFIX = re.compile(r"^(?:请|麻烦)?(?:帮我|给我|为我)?(?:调用(?:个人助手的)?(?:笔记|待办)?工具[，,]?)?\s*")
_CREATE = re.compile(
    r"^(?:新建|创建|添加|新增|加|保存|记下|记录|记|写)(?:一下)?(?:一个|一份|一项|一篇|一条|个|条|篇)?"
    r"(?:新的?)?(笔记|备忘录|待办(?:事项)?|任务)(.*)$", re.S)
_RECORD = r"(?:个人记录|我的记录|记录|笔记|备忘录|待办(?:事项|清单)?|任务)"
_FIND = re.compile(r"^(?:查询|查找|查一下|查查|查|找一找|找一下|找找|找|搜索|搜一下|搜|列出|显示|看看|查看|打开|看一下|回顾)")
_QUOTES = {"「": "」", "“": "”", "《": "》", '"': '"', "'": "'"}
_TITLE = re.compile(r"标题(?:是|为)?[：:\s]*(.{1,200}?)[，,\n。]\s*(?:内容|正文|描述)(?:是|为)?[：:\s]*(.+)", re.S)
_TIME = re.compile(
    r"(今天|明天|后天|\d{4}-\d{2}-\d{2}|[下本这]?周[一二三四五六日天])\s*"
    r"(上午|下午|晚上|中午|早上|凌晨)?\s*(\d{1,2}|十[一二]?|[零一二两三四五六七八九])"
    r"(?:[：:](\d{2})(?!\d)|[点时](?:(半)|(\d{1,2})分?)?)(?!\d)")
_HOURS = "零 一 二 三 四 五 六 七 八 九 十 十一 十二".split()
_SUSPECT = re.compile(r"先不|不要|不用|无需|禁止|暂不|别(?:再|帮|给|写|记|存|保|创|加)|如果|假如|能否|如何|怎么|是否|[?？]|"
                      r"改成|修改|删除|移除|覆盖|清空|取消|撤销|撤回|(?:并|再|同时|然后)(?:帮我)?(?:创建|保存|添加|新建|查|发|记|写)|"
                      r"(?:先|帮我|请)?(?:总结|整理|生成|翻译|润色|起草|改写)|上一条|上面的|刚才的|以上内容|下面的内容")


def _unquote(text):
    value = text.strip()
    return value[1:-1].strip() if value and _QUOTES.get(value[0]) == value[-1] else value


def _query(text: str) -> RecordQuery | None:
    verb = _FIND.match(text)
    if not verb and not re.match(
        r"^(?:我(?:的|有|还|已|完成|做完|[今明昨][天日]|(?:刚刚|刚才|之前)?(?:保存|创建|添加)的)"
        r"|还有|有哪些|[未已]完成|待办清单|[今明昨][天日]|已?逾期)", text
    ):
        return None
    text = text[verb.end():] if verb else text
    text = re.sub(r"(?:并)?列出(?:笔记|待办)?标题[。.!！]?$", "", text)
    quoted = re.search(r'[「“"《](.{1,120}?)[」”"》]', text)
    subject = text.replace(quoted[0], "") if quoted else text
    subject = re.sub(r"(?:我)?(?:之前|刚刚|刚才)?(?:保存|创建|添加|新建)(?:过|了)?的", "", subject)
    if re.search(r"健康|身体|用药|病历|症状|测量|天气|新闻|食谱|偏好|删除|修改|保存|创建|添加|聊天记录|消费记录", subject):
        return None
    note = re.search("笔记|备忘录", subject)
    todo = re.search("待办|任务", subject)
    pending = re.search("未完成|没(?:有)?完成|没做完|未做|没做|还要做|逾期|过期", subject)
    done = not pending and re.search(r"已(?:经)?(?:完成|做完)|(?:完成|做完)(?:了|的|哪些)", subject)
    if not re.search(_RECORD, subject) and not ((pending or done) and re.search(r"哪些|什么|还有|几条", subject)):
        return None
    if pending or done:
        kind = "pending" if pending else "done"
    elif bool(note) == bool(todo):
        kind = "all"
    else:
        kind = "note" if note else "todo"
    period = "any"
    if kind in {"todo", "pending", "done"}:
        if "逾期" in subject or "过期" in subject:
            period = "overdue"
        elif done and re.search(r"昨[天日]", subject):
            period = "finished_yesterday"
        elif "今天" in subject or "今日" in subject:
            period = "finished_today" if done and "到期" not in subject else "today"
        elif "明天" in subject or "明日" in subject:
            period = "tomorrow"
    if quoted:
        phrase = quoted[1]
    else:
        # Remove only framing words, preserving the literal search phrase.
        residue = re.sub(r"^(?:一下|下|我(?:的)?|个人|最近|全部|所有|的|还|有(?:哪些|什么|多少条?|几条)?|哪些|什么)+", "", subject)
        if period != "any":
            residue = re.sub(r"[今明昨][天日]|已?逾期|已?过期|到期", "", residue)
        residue = re.sub(r"还?(?:未完成|没(?:有)?完成|没做完|未做|没做|还要做)的?", "", residue)
        if done:
            residue = re.sub(r"(?:已(?:经)?)?(?:完成|做完)了?的?", "", residue)
        residue = re.sub(r"(?:有关|相关)?的?" + _RECORD + r"(?:里|中)?", "", residue)
        residue = re.sub(r"^(?:我|还|有(?:哪些|什么|多少条?|几条)?|哪些|什么|所有|的|关于|标题或正文|包含|含有|带有|关键词(?:为|是)?|与|和|事项)+", "", residue)
        phrase = re.sub(r"(?:是什么|清单|列表|标题|了吗|呢|吗)?[。？?！!]*$", "", residue).strip(" ：:，,")
    if len(phrase) > 120 or re.search(r"然后|帮我|如何|怎么|并|能否|是否|写一|提醒我", phrase):
        return None
    return RecordQuery(kind=kind, phrase=phrase, period=period)


def _deadline(match, now):
    when, part, value, minutes, half, short = match.groups()
    if "周" in when:
        delta = "一二三四五六日".index(when[-1].replace("天", "日")) - now.weekday()
        if when.startswith("下") or (when.startswith("周") and delta < 0):
            delta += 7
        day = now + timedelta(days=delta)
    elif "-" in when:
        day = datetime.fromisoformat(when)
    else:
        day = now + timedelta(days=["今天", "明天", "后天"].index(when))
    hour = int(value) if value.isdigit() else _HOURS.index(value.replace("两", "二"))
    minute = 30 if half else int(minutes or short or 0)
    if (part == "晚上" and hour == 12) or (part and hour > 12) or (not part and hour < 12 and minutes is None):
        raise ValueError("Ambiguous clock")
    if part in {"下午", "晚上"} or part == "中午" and hour < 4:
        if hour < 12:
            hour += 12
    elif part == "凌晨" and hour == 12:
        hour = 0
    return day.replace(hour=hour, minute=minute, second=0, microsecond=0)


def _task(raw, now):
    priority = "high" if re.search("优先级高|高优先级|紧急", raw) else "low" if re.search("优先级低|低优先级", raw) else "medium"
    text = re.sub(r"(?:优先级[高中低]|[高中低]优先级|紧急)", "", raw)
    matches = list(_TIME.finditer(text))
    due = None
    if len(matches) == 1:
        match = matches[0]
        try:
            due = _deadline(match, now)
        except (ValueError, OverflowError):
            return Review("todo")
        if due <= now or due.year > 9998:
            return Review("todo")
        text = text[:match.start()] + re.sub(r"^(?:之前|前)?(?:完成)?", "", text[match.end():])
    if re.search(r"截止|截至|提醒|每天|每周|每月|明早|明晚|今晚|今天|明天|后天|上午|下午|晚上|周[一二三四五六日天末]|"
                 r"星期|\d+月\d+|\d{4}-\d\d-|[零一二三四五六七八九十两\d]+点|\d[:：]\d|下个月", text):
        return Review("todo")
    title = _unquote(re.sub(r"^(?:标题|内容|任务)(?:是|为)?[：:\s]*", "", text.strip(" ，,。")))
    if not title or len(title) > 100:
        return Review("todo")
    return Capture(kind="todo", title=title, body=raw if raw != title else "", due_at=due, priority=priority)


def record_command(message: str, now: datetime) -> RecordQuery | Capture | Review | None:
    """Route only tool mode. Never guess the content of contextual or compound requests."""
    text = _PREFIX.sub("", message.strip(), count=1)
    create = _CREATE.fullmatch(text)
    if not create:
        return _query(text) if len(text) <= 260 else None
    kind = "note" if create[1] in ("笔记", "备忘录") else "todo"
    payload = create[2]
    if text.startswith("写") or not payload.strip() or len(payload) > 10000 or _SUSPECT.search(payload):
        return Review(kind)
    if not re.match(r"^[\s，,。:：「“《]|^标题|^内容", payload):
        return Review(kind)
    raw = re.sub(r"[，,]只保存一次[。.]?$", "", payload.lstrip(" ，,。:：\n\t")).strip()
    if not raw or re.search(r"笔记|待办|备忘录", raw):
        return Review(kind)
    if kind == "todo":
        return _task(raw, now)
    titled = _TITLE.fullmatch(raw)
    if titled:
        title, body = map(_unquote, titled.groups())
    else:
        body = _unquote(re.sub(r"^(?:内容|正文)(?:是|为)?[：:\s]+", "", raw))
        title = body.split("\n")[0].strip()[:60]
        if raw.startswith("标题") or len(raw) > 500:
            return Review("note")
    if not title or not body or len(title) > 200:
        return Review("note")
    return Capture(kind=kind, title=title, body=body)


def read_only_request(message: str) -> bool:
    """Queries and examples do not grant permission to mutate account data."""
    text = _PREFIX.sub("", message.strip(), count=1)
    return bool(_FIND.match(text) or re.search(
        r"[？?]|如何|怎么|是否|假如|如果|能否|能不能|假设|不要执行|不执行|示例|教程|用法|演示一下|解释"
        r"|(?:创建|保存|新建|修改|更新|添加)(?:过|了)?的(?:笔记|待办|任务)|(?:我有|还有)?哪些|多少条"
        r"|^(?:how|what|when|which|show|find|list|search|look up|check|explain)\b"
        r"|\b(?:do not|don't|never|without)\s+(?:save|create|add|write|update|edit|finish|complete|set|remember)\b",
        text, re.I))


def named_item(message: str, kind: str, item_id: int) -> bool:
    """An existing item must be identified by the user, not guessed by the model."""
    label = r"笔记|备忘录|\bnote\b" if kind == "note" else r"待办(?:事项)?|任务|\btodo\b|\btask\b"
    if item_id <= 0 or not re.search(label, message, re.I):
        return False
    ids = re.findall(r"(?:" + label + r"|编号|#|\bid\b)\s*(?:[号为:：#]\s*)?([0-9]+)(?![0-9])", message, re.I)
    return ids == [str(item_id)]


def requested_write(message: str) -> str | None:
    """Keep write claims off screen until a matching server receipt exists."""
    value = message[:500]
    if read_only_request(message):
        return None
    for name, nouns in (("note", r"笔记|备忘录"), ("todo", r"待办|任务")):
        action = r"(?:新建|创建|添加|记下|保存|存为|存成|记为|写入|新增|存入|修改|更新|更改)"
        target = "(?:" + nouns + ")"
        refusal = r"(?:不要|不用|无需|不必|别|禁止|暂不|不能|不想|不需要|取消|停止)"
        if re.search(refusal + ".{0,8}" + action + ".{0,10}" + target, message, re.S):
            continue
        if re.search(target + r"[^，,。！!；;\n]{0,5}" + refusal + ".{0,4}" + action, message, re.S):
            continue
        if re.search(action + ".{0,8}" + target + "|" + target + ".{0,4}(?:记下|保存)", value):
            return name
        label = r"notes?" if name == "note" else r"to-?dos?|tasks?"
        if re.search(r"\b(?:save|create|add|update|edit)\b.{0,36}\b(?:" + label + r")\b", value, re.I):
            return name
    return None
