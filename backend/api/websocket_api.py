"""
WebSocket API模块

包含WebSocket连接、广播消息、连接管理等相关的API端点
"""

import asyncio
import json
import logging
from typing import Optional, Dict, Any, List
from datetime import datetime
from uuid import uuid4

from fastapi import APIRouter, WebSocket, WebSocketDisconnect, HTTPException
from pydantic import BaseModel, TypeAdapter, ValidationError
from service.services.assistant_schedule import AssistantProblem, MemoryRef
from service.services.assistant_generation import with_memory
from service.services.assistant_service import AssistantService
from service.services.record_commands import Review, record_command, requested_write
from service.services.record_tools import RecordQuery, capture, search_records

# 导入认证核心模块
from core.auth_core import AdminUser, auth_service
from core.model_target import text_chat_target
from core.auth_core.middleware import get_token_from_request, trusted_origin

# 导入服务管理器
from service.service_manager import service_manager
from service.services.health_time import china_local_datetime

# 导入agent相关模块
from agent.personal_assistant_manager import PersonalAssistantContext
from agent.agent_session import AgentSessionManager
from agent.personal_tools import literal_note_agent
from agents import Runner
from openai import APITimeoutError
from agents.items import ItemHelpers, MessageOutputItem, HandoffOutputItem, ToolCallItem, ToolCallOutputItem

# 导入WebSocket核心模块
from core.web_socket_core import (
    connection_manager,
    WebSocketMessageHandler,
    WebSocketMessage,
    MessageType,
    UserInfo,
    parse_websocket_message,
    validate_message,
    create_error_message,
    generate_connection_id
)

# 导入性能管理器
from core.performance_manager import performance_manager
from medical.runtime import retrieval_stats
from medical.grounding import medical_response_metadata

# 配置日志
logger = logging.getLogger(__name__)


def _friendly_ai_error(error: Exception) -> str:
    """Convert provider errors into messages that are useful to local testers."""
    # Provider response bodies may contain the request or a partially masked key.
    # Return stable local guidance instead of relaying their text.
    status = getattr(error, "status_code", None)
    if status in {408, 504} or isinstance(error, (TimeoutError, APITimeoutError)):
        return "模型服务响应超时，请稍后再试。"
    if status in {401, 403}:
        return "模型服务拒绝了访问，请检查服务端 API 密钥和模型权限。"
    if status == 402:
        return "当前模型账户可用额度不足，请检查余额。"
    if status == 429:
        return "模型请求过于频繁，请稍后再试。"
    if status in {400, 404, 422}:
        return "模型服务无法处理请求，请检查模型名称、工具配置或尝试新建会话。"
    if isinstance(status, int) and status >= 500:
        return "模型服务暂时繁忙，请稍后再试。"
    detail = str(error)
    lowered = detail.lower()
    if "credit insufficient" in lowered or "insufficient balance" in lowered or "balance=0" in lowered:
        return "当前 API 密钥或模型通道的可用额度不足，请检查密钥所属账户、分组及渠道额度。"
    if "connection error" in lowered:
        return "无法连接模型 API，请检查 OPENAI_API_BASE_URL、网络连接和代理设置。"
    if "llm provider not provided" in lowered:
        return "模型提供商配置无效，请检查 OPENAI_CHAT_MODEL。"
    return "模型服务暂时不可用，请稍后再试。"

# 创建WebSocket API路由器
websocket_router = APIRouter(tags=["WebSocket"])

# =========================
# 数据模型定义
# =========================

class MessageResponse(BaseModel):
    content: str
    agent: str

class AgentEvent(BaseModel):
    id: str
    type: str
    agent: str
    content: str
    metadata: Optional[Dict[str, Any]] = None
    timestamp: Optional[float] = None

class GuardrailCheck(BaseModel):
    id: str
    name: str
    input: str
    reasoning: str
    passed: bool
    timestamp: float

class ChatResponse(BaseModel):
    conversation_id: str
    current_agent: str
    messages: List[MessageResponse]
    events: List[AgentEvent]
    context: Dict[str, Any]
    agents: List[Dict[str, Any]]
    raw_response: str
    guardrails: List[GuardrailCheck] = []
    is_finished: bool = False
    is_error: bool = False
    error_message: str = ""
    write_receipts: List[str] = []
    record_links: List[str] = []
    record_action: Optional[Dict[str, str]] = None
    citations: List[Dict[str, Any]] = []
    knowledge_status: Optional[str] = None
    medical_preview: bool = False
    medical_urgency: Optional[str] = None
    medical_scope: Optional[str] = None

# =========================
# 辅助函数
# =========================

def initialize_context(user_id: int) -> PersonalAssistantContext:
    """初始化用户上下文（已优化使用缓存）"""
    try:
        return performance_manager.get_user_context(user_id)
    except Exception as e:
        logger.error(f"获取用户上下文失败: {type(e).__name__}")
        # 返回默认上下文
        return PersonalAssistantContext(
            user_id=user_id,
            user_name=f"User {user_id}",
            lat="Unknown",
            lng="Unknown",
            user_preferences={},
            todos=[]
        )

def _build_agents_list() -> List[Dict[str, Any]]:
    """Build a list of all available agents and their metadata."""
    try:
        assistant_manager = performance_manager.get_assistant_manager()
        
        def make_agent_dict(agent):
            handoffs = []
            for item in getattr(agent, "handoffs", []):
                name = getattr(item, "agent_name", getattr(item, "name", ""))
                if name and name not in handoffs:
                    handoffs.append(name)
            return {
                "name": agent.name,
                "description": getattr(agent, "handoff_description", ""),
                "handoffs": handoffs,
                "tools": [getattr(t, "name", getattr(t, "__name__", "")) for t in getattr(agent, "tools", [])],
                "input_guardrails": [_get_guardrail_name(g) for g in getattr(agent, "input_guardrails", [])],
            }
        
        return [
            make_agent_dict(assistant_manager.get_triage_agent()),
            make_agent_dict(assistant_manager.get_news_agent()),
            make_agent_dict(assistant_manager.get_recipe_agent()),
            make_agent_dict(assistant_manager.get_personal_agent()),
            make_agent_dict(assistant_manager.get_weather_agent()),
            make_agent_dict(assistant_manager.get_medical_agent()),
        ]
    except Exception as e:
        logger.error(f"构建agent列表失败: {type(e).__name__}")
        return []

def _get_guardrail_name(g) -> str:
    """Extract a friendly guardrail name."""
    name_attr = getattr(g, "name", None)
    if isinstance(name_attr, str) and name_attr:
        return name_attr
    guard_fn = getattr(g, "guardrail_function", None)
    if guard_fn is not None and hasattr(guard_fn, "__name__"):
        return guard_fn.__name__.replace("_", " ").title()
    fn_name = getattr(g, "__name__", None)
    if isinstance(fn_name, str) and fn_name:
        return fn_name.replace("_", " ").title()
    return str(g)

def _get_agent_by_name(name: str):
    """Return the agent object by name."""
    try:
        return performance_manager.get_agent_by_name(name)
    except Exception as e:
        logger.error(f"Error getting agent '{name}': {type(e).__name__}")
        raise RuntimeError(f"Failed to get agent '{name}': {e}")

# =========================
# 服务初始化函数
# =========================

async def ensure_services_initialized():
    """确保服务已初始化（已优化使用性能管理器）"""
    if not performance_manager._initialized:
        success = await performance_manager.initialize()
        if not success:
            raise RuntimeError("性能管理器初始化失败")

def get_session_manager_for_user(user_id: int) -> AgentSessionManager:
    """为特定用户获取会话管理器（已优化使用缓存）"""
    return performance_manager.get_session_manager(user_id)

# =========================
# 流式处理函数
# =========================

def _stream_update(event, response: ChatResponse) -> dict | None:
    """Accumulate the authoritative final answer, sending only incremental changes.

    Never echo raw tool arguments/results or user context with every token. The
    client receives tool names, handoffs and independently extracted citations.
    """
    if event.type in ("raw_response_event", "stream_event"):
        if getattr(event.data, "type", "") == "response.output_text.delta" and event.data.delta:
            return {"type": "text_delta", "delta": event.data.delta}
        return None
    if event.type != "run_item_stream_event":
        return None

    item = event.item
    if isinstance(item, MessageOutputItem):
        text = ItemHelpers.text_message_output(item)
        if text:
            response.messages.append(MessageResponse(content=text, agent=item.agent.name))
        return None
    if isinstance(item, HandoffOutputItem):
        source, target = item.source_agent.name, item.target_agent.name
        response.current_agent = target
        change = AgentEvent(
            id=uuid4().hex, type="handoff", agent=source, content=f"{source} → {target}",
            metadata={"source_agent": source, "target_agent": target},
        )
    elif isinstance(item, ToolCallItem):
        change = AgentEvent(id=uuid4().hex, type="tool_call", agent=item.agent.name,
                            content=getattr(item.raw_item, "name", None) or "tool")
    elif isinstance(item, ToolCallOutputItem):
        metadata = medical_response_metadata(item.output)
        if metadata:
            response.knowledge_status = metadata["knowledge_status"]
            response.citations = metadata["citations"]
            response.medical_urgency = metadata["medical_urgency"]
            response.medical_scope = metadata["medical_scope"]
        change = AgentEvent(id=uuid4().hex, type="tool_output", agent=item.agent.name,
                            content="工具已返回结果")
    else:
        return None
    response.events.append(change)
    return {"type": "activity", "events": [event.model_dump() for event in response.events]}


def _conversation_input(items: list[dict]) -> list[dict]:
    """Send completed exchanges and the current input, keeping the UI audit trail intact.

    An interrupted or failed request leaves its original user row in SQLite.
    Replaying it on the next turn could repeat a cancelled tool action. Rebuild
    from pairs so the same rule applies after a restart or window truncation.
    """
    if not items or items[-1].get("role") != "user":
        raise ValueError("Expected a new user message")
    history = []
    for previous, reply in zip(items, items[1:]):
        if previous.get("role") == "user" and reply.get("role") == "assistant":
            history.extend((previous, reply))
    history.append(items[-1])
    return history


async def _record_turn(command, response, context, send):
    """Run one bounded first-party operation. No provider, model history or tool arguments."""
    if isinstance(command, Review):
        response.record_action = {"kind": command.kind, "key": context.record_turn}
        label = "笔记" if command.kind == "note" else "待办"
        return f"请先核对这条{label}的内容。你可以编辑或用 AI 整理，确认后才会保存。"

    async def activity(kind, label):
        response.events.append(AgentEvent(
            id=uuid4().hex, type=kind, agent=response.current_agent, content=label))
        await send({"type": "activity", "events": [item.model_dump() for item in response.events]})

    workspace = service_manager.get_service("personal_workspace", AssistantService)
    if isinstance(command, RecordQuery):
        await activity("tool_call", "personal_search")
        result = await asyncio.to_thread(search_records, workspace, context.user_id, command)
        response.record_action = {"kind": "search", "scope": command.kind, "phrase": command.phrase}
        if command.period != "any":
            response.record_action["period"] = command.period
        count = len(result["items"])
        label = {"note": "笔记", "todo": "待办", "pending": "未完成的待办",
                 "done": "已完成的待办", "all": "记录"}[command.kind]
        if command.period.startswith("finished_"):
            label = "今天完成的待办" if command.period == "finished_today" else "昨天完成的待办"
        else:
            label = {"any": "", "today": "今天到期的", "tomorrow": "明天到期的",
                     "overdue": "已逾期的"}[command.period] + label
        if count:
            amount = f"超过 {count}" if result["more"] else str(count)
            reply = f"找到 {amount} 条{label}。打开结果可以查看正文，或继续筛选。"
        else:
            reply = f"没有找到匹配的{label}。可以换一个关键词或筛选条件。"
    else:
        await activity("tool_call", "personal_save")
        row = await asyncio.to_thread(capture, workspace, context.user_id, context.record_turn, command)
        context.record_links.append(row["key"])
        context.write_receipts.append(command.kind + "_saved")
        reply = "已保存到我的笔记。" if command.kind == "note" else "已添加到我的待办。"
        if command.due_at:
            reply += f"截止时间为北京时间 {command.due_at:%Y-%m-%d %H:%M}。"
    await activity("tool_output", "工具已返回结果")
    return reply


async def _model_turn(agent, history, context, response, send, *, write=None):
    result = Runner.run_streamed(agent, input=history, context=context)
    try:
        async for event in result.stream_events():
            update = _stream_update(event, response)
            if update and (not write or update.get("type") != "text_delta"):
                await send(update)
        if write:
            response.messages.clear()
            if write + "_saved" in context.write_receipts:
                return "笔记已写入我的记录。" if write == "note" else "待办已写入我的记录。"
            if not context.write_receipts:
                response.record_action = {"kind": write, "key": context.record_turn}
                return "这次没有收到写入回执。请核对原文，确认后再保存。"
            return "请核对下面的系统回执，其他操作尚未确认。"
        if not response.messages:
            raise RuntimeError("Empty assistant response")
    except (asyncio.CancelledError, Exception) as exc:
        # The SDK has its own producer. Never retry a committed action to obtain
        # the model's summary, or treat the lack of that summary as a failed write.
        result.cancel()
        if not context.write_receipts or isinstance(exc, (ConnectionError, asyncio.CancelledError)):
            raise
        response.messages.clear()
        return "以下操作已由系统确认。模型未完成后续回复，请核对回执后再处理其他事项。"
    return None


async def handle_stream_chat(
    user_id: str, message: str, connection_id: str, authenticated_user: Optional[Dict[str, Any]] = None,
    conversation_id: Optional[str] = None, mode: Optional[str] = None,
    memory_refs: list[MemoryRef] | None = None,
) -> None:
    """One owner task drives the SDK, socket backpressure and ordered persistence."""
    await ensure_services_initialized()
    selected = []
    if memory_refs:
        if mode != "text":
            raise AssistantProblem("记忆只用于纯对话和起草。")
        workspace = service_manager.get_service("personal_workspace", AssistantService)
        selected = await asyncio.to_thread(workspace.resolve, int(user_id), memory_refs)
    manager = get_session_manager_for_user(int(user_id))
    context = initialize_context(int(user_id)).model_copy(deep=True)
    now = china_local_datetime()
    direct = record_command(message, now) if mode in (None, "general") else None
    write = requested_write(message) if mode in (None, "general") and not direct else None
    literal = (write == "note" and "标题" in message and ("正文" in message or "内容" in message)
               and "调用" in message and "工具" in message and len(message) <= 10000)
    if literal:
        agent = literal_note_agent(_get_agent_by_name("Personal Assistant Agent"), message)
    elif direct:
        agent = _get_agent_by_name("Personal Assistant Agent")
    elif mode == "text":
        agent = performance_manager.get_assistant_manager().get_text_agent()
    else:
        agent = _get_agent_by_name("Medical Health Agent" if mode == "medical" else "Triage Agent")
    cid = conversation_id or uuid4().hex
    context.write_receipts.clear()
    context.record_links.clear()
    context.record_turn = uuid4().hex
    context.requested_write = write
    context.record_instruction = message if mode in (None, "general") else ""
    context.conversation_id = cid
    session = await manager.get_session(cid)
    if session is None:
        raise RuntimeError("Conversation unavailable")
    session.set_context(context)
    session.set_current_agent(agent.name)
    privacy = {"private_record": True} if direct else {}
    if not await session.save_message(message, "user", extra_data=privacy):
        raise RuntimeError("Cannot persist message before running tools")
    context.health_message_id = session.last_saved_user_message_id
    context.health_reference_at = now

    # save_message maintains the window. Never overwrite it with just the most
    # recent pair or append the answer twice via save_state.
    stored = session.get_state()["input_items"]
    if session.get_conversation_info()["message_count"] == 1:
        await session.update_conversation_title(" ".join(message.split())[:24])
    response = ChatResponse(
        conversation_id=cid, current_agent=agent.name, messages=[], events=[],
        context={} if mode == "text" or direct else context.model_dump(),
        agents=[] if mode == "text" else _build_agents_list(), raw_response="",
    )

    async def send(content: dict) -> None:
        sent = await connection_manager.send_to_connection(connection_id, WebSocketMessage(
            type=MessageType.AI_RESPONSE, sender_id="system", room_id=f"user_{user_id}_room",
            content={"conversation_id": cid, "current_agent": response.current_agent, **content},
        ))
        if not sent:
            raise ConnectionError("WebSocket disconnected")

    await send({"type": "started", "agents": response.agents, "events": []})
    if direct:
        reply = await _record_turn(direct, response, context, send)
    else:
        history = [stored[-1]] if literal else with_memory(_conversation_input(stored), selected)
        reply = await _model_turn(agent, history, context, response, send, write=write)
    if reply:
        response.messages.append(MessageResponse(content=reply, agent=response.current_agent))
        await send({"type": "text_delta", "delta": reply})
    response.raw_response = "\n".join(item.content for item in response.messages)
    # Only trust calls that completed on the server, not a model's claim
    # that something was saved. No note body or tool arguments in receipts.
    response.write_receipts = list(context.write_receipts)
    response.record_links = list(context.record_links)
    metadata = {"write_receipts": response.write_receipts, **privacy}
    if response.record_links:
        metadata["record_links"] = response.record_links
    if response.record_action:
        metadata["record_action"] = response.record_action
    if response.knowledge_status:
        metadata.update(response.model_dump(include={
            "citations", "knowledge_status", "medical_urgency", "medical_scope",
        }))
    session.set_current_agent(response.current_agent)
    if not await session.save_message(response.raw_response, "assistant", extra_data=metadata):
        raise RuntimeError("Cannot persist assistant response")

    # A completion is a commit acknowledgement. There must be no pending title
    # request, asynchronous write or further terminal event after this send.
    response.is_finished = True
    await send({"type": "completion", "final_response": response.model_dump(), "message": "对话完成"})


_memory_list = TypeAdapter(list[MemoryRef])


class CustomMessageHandler(WebSocketMessageHandler):
    """自定义消息处理器，支持流式输出和并行处理"""
    
    def __init__(self, connection_manager, capacity=8, timeout=120):
        super().__init__(connection_manager)
        self.capacity = capacity
        self.timeout = timeout
        self._running: dict[str, tuple[str, asyncio.Task]] = {}
        self._stats = {"admitted": 0, "busy": 0, "timeouts": 0, "cancelled": 0, "errors": 0}

    async def _error(self, connection_id: str, message: str):
        await self.connection_manager.send_to_connection(connection_id, WebSocketMessage(
            type=MessageType.AI_ERROR, content={"error": message}, sender_id="system"))

    async def handle_chat(self, connection_id, message, authenticated_user=None):
        conn = await self.connection_manager.get_connection_info(connection_id)
        if not conn or not conn.user_info or not authenticated_user:
            return await self._error(connection_id, "请先登录")
        owner = conn.user_info.user_id
        if owner != authenticated_user.get("user_id"):
            return await self._error(connection_id, "登录状态已变更")
        content = message.content.get("message") if isinstance(message.content, dict) else message.content
        if not isinstance(content, str) or not content.strip() or len(content) > 40000:
            return await self._error(connection_id, "请发送 1–40000 字的消息")
        mode = message.metadata.get("mode")
        if mode not in (None, "general", "medical", "text") or (mode == "text" and not text_chat_target()):
            return await self._error(connection_id, "当前对话模式不可用，请刷新页面后重新选择。")
        try:
            refs = _memory_list.validate_python(message.metadata.get("memories", []))
        except ValidationError:
            return await self._error(connection_id, "记忆选择无效，请刷新后重试。")
        if len(refs) > 4 or (refs and mode != "text"):
            return await self._error(connection_id, "只有纯对话可带入最多四条记忆。")
        cid = message.metadata.get("conversation_id")
        if cid is not None and (not isinstance(cid, str) or len(cid) > 64):
            return await self._error(connection_id, "会话标识无效")
        # No await between admission and registration. The per-owner slot also
        # serializes writes to the same session from multiple browser tabs.
        previous = self._running.get(owner)
        if previous is not None and previous[1].done():
            self._running.pop(owner)
        if owner in self._running or len(self._running) >= self.capacity:
            self._stats["busy"] += 1
            return await self._error(connection_id, "已有任务运行中，请稍后重试。")
        self._stats["admitted"] += 1
        task = asyncio.create_task(self._run(
            owner, content, connection_id, authenticated_user, cid, mode, refs))
        self._running[owner] = (connection_id, task)
        task.add_done_callback(lambda done: self._release(owner, done))

    def _release(self, owner, task):
        if owner in self._running and self._running[owner][1] is task:
            self._running.pop(owner)
        if not task.cancelled() and task.exception():
            logger.warning("Chat task failed (%s)", type(task.exception()).__name__)

    async def _run(self, owner, text, connection_id, user, conversation_id, mode, refs):
        try:
            async with asyncio.timeout(self.timeout):
                await handle_stream_chat(owner, text, connection_id, user, conversation_id, mode, refs)
        except AssistantProblem as error:
            await self._error(connection_id, str(error))
        except TimeoutError:
            self._stats["timeouts"] += 1
            await self._error(connection_id, "处理超时，本轮已停止。")
        except asyncio.CancelledError:
            self._stats["cancelled"] += 1
            raise
        except Exception as exc:
            self._stats["errors"] += 1
            logger.warning("Chat failed (%s)", type(exc).__name__)
            await self._error(connection_id, _friendly_ai_error(exc))

    async def cancel_tasks(self, connection_id=None):
        tasks = [task for cid, task in list(self._running.values())
                 if connection_id is None or connection_id == cid]
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)

    def get_stats(self):
        return {**self._stats, "active_tasks": len(self._running), "capacity": self.capacity}

    async def handle_switch_conversation(self, connection_id: str, message: WebSocketMessage, authenticated_user: Optional[Dict[str, Any]] = None):
        """处理会话切换消息"""
        logger.info(f"处理会话切换消息: {connection_id}")
        
        # 获取发送者信息
        conn_info = await self.connection_manager.get_connection_info(connection_id)
        if not conn_info or not conn_info.user_info:
            error_message = WebSocketMessage(
                type=MessageType.ERROR,
                content={"error": "未认证用户无法切换会话"},
                sender_id="system",
                receiver_id=None,
                room_id=None,
                timestamp=datetime.utcnow()
            )
            await self.connection_manager.send_to_connection(connection_id, error_message)
            return

        # 获取用户ID和会话ID
        user_id = conn_info.user_info.user_id
        
        # 从消息内容中获取会话ID
        conversation_id = None
        if isinstance(message.content, dict):
            conversation_id = message.content.get("conversation_id")
        elif isinstance(message.content, str):
            conversation_id = message.content
        
        from service.services.conversation_service import ConversationService
        service = service_manager.get_service("conversation_service", ConversationService)
        conversation = (await asyncio.to_thread(service.get_conversation_by_id_str, conversation_id)
                        if isinstance(conversation_id, str) and 0 < len(conversation_id) <= 64 else None)
        if not conversation or str(conversation.user_id) != user_id:
            error_message = WebSocketMessage(
                type=MessageType.ERROR,
                content={"error": "会话不可用"},
                sender_id="system",
                receiver_id=None,
                room_id=None,
                timestamp=datetime.utcnow()
            )
            await self.connection_manager.send_to_connection(connection_id, error_message)
            return
        
        logger.info(f"用户 {user_id} 切换到会话 {conversation_id}")
        
        # 发送切换成功消息
        success_message = WebSocketMessage(
            type=MessageType.NOTIFICATION,
            content={
                "message": f"成功切换到会话 {conversation_id}",
                "conversation_id": conversation_id,
                "type": "conversation_switched"
            },
            sender_id="system",
            receiver_id=None,
            room_id=f"user_{user_id}_room",
            timestamp=datetime.utcnow()
        )
        await self.connection_manager.send_to_connection(connection_id, success_message)

# 创建自定义消息处理器
custom_message_handler = CustomMessageHandler(connection_manager)

# =========================
# API端点
# =========================

@websocket_router.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket):
    if not trusted_origin(websocket) or "token" in websocket.query_params:
        await websocket.close(code=4003, reason="连接来源或认证方式无效")
        return
    token = get_token_from_request(websocket)
    authenticated_user = await asyncio.to_thread(auth_service.verify_token, token)
    if not authenticated_user:
        await websocket.close(code=4001, reason="请重新登录")
        return
    user_id = authenticated_user["user_id"]
    if websocket.query_params.get("user_id", user_id) != user_id:
        await websocket.close(code=4003, reason="身份不一致")
        return
    connection_id = generate_connection_id()
    user_info = UserInfo(user_id=user_id, username=authenticated_user["username"], roles=["user"])
    user_room_id = f"user_{user_id}_room"

    # 确保性能管理器已初始化
    try:
        await ensure_services_initialized()
    except Exception as e:
        logger.error(f"性能管理器初始化失败: {type(e).__name__}")
        await websocket.close(code=4000, reason="服务初始化失败")
        return
    
    try:
        # 建立新连接（允许同一用户多个连接）
        await connection_manager.connect(
            websocket=websocket,
            connection_id=connection_id,
            user_info=user_info
        )
        
        # 创建或获取用户房间
        from core.web_socket_core.models import RoomInfo
        user_room_info = RoomInfo(
            room_id=user_room_id,
            name=f"用户 {user_id} 的私人空间",
            description="用户专用聊天房间",
            created_by=user_id,
            max_members=5,  # 增加房间容量，允许多次连接
            is_private=True
        )
        
        # 尝试创建房间，如果已存在则忽略
        room_created = await connection_manager.create_room(user_room_info)
        if not room_created:
            logger.info(f"房间已存在，直接加入: {user_room_id}")
        
        # 加入房间
        join_success = await connection_manager.join_room(connection_id, user_room_id)
        if not join_success:
            logger.error(f"加入房间失败: {user_room_id}")
            await websocket.close(code=4002, reason="加入房间失败")
            return
        
        # 发送连接成功消息
        welcome_message = WebSocketMessage(
            type=MessageType.CONNECT,
            content={
                "message": "欢迎使用 AI 个人日常助手！",
                "connection_id": connection_id,
                "user_info": user_info.dict(),
                "room_id": user_room_id,
                "authenticated": True,  # 现在所有连接都需要认证
                "timestamp": datetime.utcnow().isoformat()
            },
            sender_id="system",
            receiver_id=None,
            room_id=user_room_id
        )
        
        await connection_manager.send_to_connection(connection_id, welcome_message)
        
        # 消息处理循环
        while True:
            try:
                # 接收消息
                try:
                    data = await asyncio.wait_for(websocket.receive_text(), timeout=30)
                except TimeoutError:
                    data = None
                if not await asyncio.to_thread(auth_service.verify_token, token):
                    await websocket.close(code=4001, reason="会话已结束")
                    break
                if data is None:
                    continue
                if len(data) > 131072:
                    await websocket.close(code=1009)
                    break
                
                # 解析消息
                try:
                    message_data = json.loads(data)
                    if isinstance(message_data, dict) and message_data.get("type") == "cancel_chat":
                        await custom_message_handler.cancel_tasks(connection_id)
                        await custom_message_handler._error(connection_id, "本轮已停止。")
                        continue
                    
                    # 验证消息格式
                    is_valid, error_msg = validate_message(message_data)
                    if not is_valid:
                        error_response = create_error_message(
                            "INVALID_MESSAGE", 
                            error_msg or "消息格式无效",
                            connection_id
                        )
                        await connection_manager.send_to_connection(
                            connection_id, 
                            error_response
                        )
                        continue
                    
                    # 解析消息
                    message, parse_error = parse_websocket_message(data)
                    if message is None:
                        error_response = create_error_message(
                            "PARSE_ERROR",
                            parse_error or "消息解析失败",
                            connection_id
                        )
                        await connection_manager.send_to_connection(
                            connection_id,
                            error_response
                        )
                        continue
                    
                    # 设置发送者信息和房间ID
                    message.sender_id = user_info.user_id
                    message.room_id = user_room_id
                    
                    # 使用自定义消息处理器处理聊天消息和会话切换消息
                    if message.type == MessageType.CHAT:
                        await custom_message_handler.handle_chat(connection_id, message, authenticated_user)
                    elif message.type == MessageType.SWITCH_CONVERSATION:
                        await custom_message_handler.handle_switch_conversation(connection_id, message, authenticated_user)
                    elif message.type in {MessageType.PING, MessageType.PONG}:
                        await connection_manager.handle_message(connection_id, message)
                    else:
                        await custom_message_handler._error(connection_id, "不支持此消息类型")
                    
                except json.JSONDecodeError:
                    logger.warning("无效的 JSON 消息")
                    error_response = create_error_message(
                        "INVALID_JSON",
                        "无效的 JSON 格式",
                        connection_id
                    )
                    await connection_manager.send_to_connection(
                        connection_id,
                        error_response
                    )
                except Exception as e:
                    logger.error(f"处理消息时发生错误: {type(e).__name__}")
                    error_response = create_error_message(
                        "MESSAGE_PROCESSING_ERROR",
                        "消息处理错误",
                        connection_id
                    )
                    await connection_manager.send_to_connection(
                        connection_id,
                        error_response
                    )
                    
            except WebSocketDisconnect:
                logger.info(f"WebSocket 连接断开: {connection_id}")
                break
            except Exception as e:
                logger.error(f"WebSocket 错误: {type(e).__name__}")
                break
                
    except Exception as e:
        logger.error(f"WebSocket 连接错误: {type(e).__name__}")
        
    finally:
        # 断开连接
        await custom_message_handler.cancel_tasks(connection_id)
        await connection_manager.disconnect(connection_id)
        logger.info(f"WebSocket 连接已清理: {connection_id}")

# 创建普通API路由器用于其他WebSocket相关的HTTP端点
websocket_http_router = APIRouter(tags=["WebSocket管理"])

@websocket_http_router.post("/broadcast")
async def broadcast_message(
    message_type: str,
    content: str,
    room_id: Optional[str] = None,
    user_id: Optional[str] = None,
    current_user: Dict[str, Any] = AdminUser
):
    """
    广播消息 API
    用于通过 HTTP 接口发送广播消息
    """
    try:
        # 验证消息类型
        if message_type not in [e.value for e in MessageType]:
            raise HTTPException(status_code=400, detail="无效的消息类型")
        
        # 创建消息
        message = WebSocketMessage(
            type=MessageType(message_type),
            content=content,
            sender_id="system",
            receiver_id=None,
            room_id=None
        )
        
        sent_count = 0
        
        # 根据目标发送消息
        if room_id:
            # 发送到指定房间
            sent_count = await connection_manager.broadcast_to_room(room_id, message)
        elif user_id:
            # 发送到指定用户
            sent_count = await connection_manager.send_to_user(user_id, message)
        else:
            # 广播到所有连接
            sent_count = await connection_manager.broadcast_to_all(message)
        
        return {
            "status": "success",
            "message": "消息发送成功",
            "sent_count": sent_count,
            "message_id": message.id
        }
        
    except Exception as e:
        logger.error(f"广播消息错误: {type(e).__name__}")
        raise HTTPException(status_code=500, detail="发送消息失败")


@websocket_http_router.get("/connections")
async def get_connections(current_user: Dict[str, Any] = AdminUser):
    """获取所有活跃连接信息"""
    connections = []
    for conn_id in connection_manager.active_connections.keys():
        conn_info = await connection_manager.get_connection_info(conn_id)
        if conn_info:
            connections.append(conn_info.dict())
    
    return {
        "total": len(connections),
        "connections": connections
    }


@websocket_http_router.get("/rooms")
async def get_rooms(current_user: Dict[str, Any] = AdminUser):
    """获取所有房间信息"""
    rooms = []
    for room_id, room_info in connection_manager.rooms.items():
        member_count = len(connection_manager.room_connections.get(room_id, set()))
        rooms.append({
            "room_id": room_id,
            "name": room_info.name,
            "description": room_info.description,
            "member_count": member_count,
            "created_at": room_info.created_at.isoformat(),
            "is_private": room_info.is_private
        })
    
    return {
        "total": len(rooms),
        "rooms": rooms
    }


@websocket_http_router.get("/performance/stats")
async def get_performance_stats(current_user: Dict[str, Any] = AdminUser):
    """获取性能统计信息"""
    try:
        # 获取性能管理器统计
        perf_stats = performance_manager.get_stats()
        
        # 获取消息处理器统计
        message_handler_stats = custom_message_handler.get_stats()
        
        # 获取service_manager统计
        service_stats = service_manager.get_stats()
        
        # 合并统计信息
        combined_stats = {
            "performance_manager": perf_stats,
            "message_handler": message_handler_stats,
            "service_manager": service_stats,
            "medical_retrieval": retrieval_stats(),
            "websocket_connections": {
                "total_active": len(connection_manager.active_connections),
                "total_rooms": len(connection_manager.rooms)
            },
            "optimization_status": {
                "agent_manager_singleton": performance_manager._assistant_manager_initialized,
                "session_manager_cache": len(performance_manager._session_managers) > 0,
                "user_context_cache": len(performance_manager._user_contexts) > 0,
                "async_message_processing": True
            }
        }
        
        return {
            "status": "success",
            "data": combined_stats
        }
        
    except Exception as e:
        logger.error(f"获取性能统计失败: {type(e).__name__}")
        raise HTTPException(status_code=500, detail="获取性能统计失败")


@websocket_http_router.post("/performance/cleanup")
async def cleanup_expired_caches(current_user: Dict[str, Any] = AdminUser):
    """清理过期缓存"""
    try:
        # 清理性能管理器的过期缓存
        performance_manager.cleanup_expired_caches()
        
        # 清理service_manager的过期缓存
        service_manager.clear_expired_cache()
        
        return {
            "status": "success",
            "message": "过期缓存已清理"
        }
        
    except Exception as e:
        logger.error(f"清理过期缓存失败: {type(e).__name__}")
        raise HTTPException(status_code=500, detail="清理过期缓存失败")


@websocket_http_router.post("/performance/refresh_user_context/{user_id}")
async def refresh_user_context(user_id: int, current_user: Dict[str, Any] = AdminUser):
    """刷新指定用户的上下文缓存"""
    try:
        # 使指定用户的上下文缓存失效
        performance_manager.invalidate_user_context(user_id)
        
        # 重新获取用户上下文（强制刷新）
        context = performance_manager.get_user_context(user_id, force_refresh=True)
        
        return {
            "status": "success",
            "message": f"用户 {user_id} 的上下文缓存已刷新",
            "user_context": {
                "user_id": context.user_id,
                "user_name": context.user_name,
                "preferences_count": len(context.user_preferences),
                "todos_count": len(context.todos)
            }
        }
        
    except Exception as e:
        logger.error(f"刷新用户 {user_id} 上下文失败: {type(e).__name__}")
        raise HTTPException(status_code=500, detail="刷新用户上下文失败")

# 导出路由器
websocket_router.include_router(websocket_http_router)
