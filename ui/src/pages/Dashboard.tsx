import React, { useEffect, useState, useCallback, useRef } from "react";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import { logout } from "../store/slices/authSlice";
import { lazy, Suspense } from 'react';
import { Studio } from '../studio/Studio';
import { accountTools } from '../studio/account';
import { Navigation, type Page, type Capabilities } from '../studio/Navigation';
import { useAssistant } from '../assistant/api';
import type { MemoryRef, Prompt } from '../assistant/domain';
import type { Request } from '../assistant/Plans';
import ErrorBoundary from "../components/ErrorBoundary";
import type { Agent, AgentEvent, GuardrailCheck, Message } from "../lib/types";
import { createWebSocketService, getWebSocketService, type WebSocketConnectionStatus, type WebSocketEvents, type ChatResponse } from "../lib/websocket";
import { historyMessages } from '../lib/chat-payload';
import { apiClient, messageAPI } from '../services/apiService';
import { useLatestRequest } from '../hooks/useLatestRequest';
const QuickFind = lazy(() => import('../assistant/QuickFind').then(m => ({ default: m.QuickFind })));
const PersonalSpace = lazy(() => import('../assistant/PersonalSpace').then(m => ({ default: m.PersonalSpace })));
const AgentPanel = lazy(() => import('../components/agent-panel').then(m => ({ default: m.AgentPanel })));
const Chat = lazy(() => import('../components/Chat').then(m => ({ default: m.Chat })));
const PersonDataPanel = lazy(() => import('../components/person-data-panel').then(m => ({ default: m.PersonDataPanel })));
const MedicalRecordParser = lazy(() => import('../components/medical-record-parser').then(m => ({ default: m.MedicalRecordParser })));

/* ================================================================
   Session Persistence Helpers
   ================================================================ */
const SIDEBAR_WIDTH_KEY = 'aide.sidebarWidth';
const DEFAULT_SIDEBAR_WIDTH = 234;
const MIN_SIDEBAR_WIDTH = 200;
const MAX_SIDEBAR_WIDTH = 420;

const clampSidebarWidth = (width: number) => {
  const available = typeof window === 'undefined' ? MAX_SIDEBAR_WIDTH : window.innerWidth - 640;
  return Math.max(MIN_SIDEBAR_WIDTH, Math.min(width, MAX_SIDEBAR_WIDTH, available));
};

const restoreSidebarWidth = () => {
  try {
    const saved = Number(localStorage.getItem(SIDEBAR_WIDTH_KEY));
    return clampSidebarWidth(saved > 0 ? saved : DEFAULT_SIDEBAR_WIDTH);
  } catch { return DEFAULT_SIDEBAR_WIDTH; }
};

/* ================================================================
   Dashboard Component
   ================================================================ */
const Dashboard: React.FC<{ demo: boolean }> = ({ demo }) => {
  const dispatch = useAppDispatch();
  const { user, token } = useAppSelector((s) => s.auth);

  const conversationKey = 'aide.conversation.' + user?.user_id;
  const saveConversationId = useCallback((id: string | null) => {
    try {
      if (id) sessionStorage.setItem(conversationKey, id);
      else sessionStorage.removeItem(conversationKey);
    } catch { /* History remains accessible from the conversation picker. */ }
  }, [conversationKey]);

  /* ---- UI state ---- */
  const [workspace, setWorkspace] = useState<Page>(demo ? 'overview' : 'today');
  const [finder, setFinder] = useState(false);
  useEffect(() => {
    if (demo) return;
    const handler = (event: KeyboardEvent) => {
      if (!event.isComposing && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k' &&
          !document.querySelector('dialog[open]')) {
        event.preventDefault();
        setFinder(true);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [demo]);
  const [archiveOpened, setArchiveOpened] = useState(demo);
  const [request, edit] = useState<Request>();
  const [recordTab, showRecords] = useState<'notes' | 'todos'>('notes');
  const [planKey, selectPlan] = useState<string>();
  const [prompt, ask] = useState<Prompt>();
  const assistant = useAssistant(!demo);
  const refreshAssistant = assistant.refresh;
  const [total, setTotal] = useState(0);
  const [reset, setReset] = useState(0);
  const [chatOpened, setChatOpened] = useState(false);
  const [capabilities, setCapabilities] = useState<Capabilities>();
  const [capabilityError, setCapabilityError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const chatEnabled = !demo && chatOpened && !!capabilities?.agents;

  useEffect(() => {
    if (demo) return;
    const controller = new AbortController();
    setCapabilityError(false);
    apiClient.get<Capabilities>('/api/capabilities', { signal: controller.signal }).then(({ data }) => {
      if (!['local', 'provider'].includes(data.parser) || (data.parser === 'provider' && !data.parserTarget?.revision)) {
        throw new Error('Unknown parser mode or destination');
      }
      if (!controller.signal.aborted) setCapabilities(data);
    }).catch(() => { if (!controller.signal.aborted) setCapabilityError(true); });
    return () => controller.abort();
  }, [demo, attempt]);
  const [parserOpened, setParserOpened] = useState(false);
  const [healthRevision, setHealthRevision] = useState(0);
  const [sidebarWidth, setSidebarWidth] = useState(restoreSidebarWidth);
  const sidebarDrag = useRef<{ pointerId: number; startX: number; startWidth: number; currentWidth: number } | null>(null);

  const saveSidebarWidth = (width: number) => {
    const next = clampSidebarWidth(width);
    setSidebarWidth(next);
    try { localStorage.setItem(SIDEBAR_WIDTH_KEY, String(next)); } catch { /* Storage may be unavailable. */ }
  };

  useEffect(() => {
    const fitSidebar = () => { if (!sidebarDrag.current) setSidebarWidth(restoreSidebarWidth()); };
    window.addEventListener('resize', fitSidebar);
    return () => window.removeEventListener('resize', fitSidebar);
  }, []);

  const beginSidebarDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    sidebarDrag.current = { pointerId: event.pointerId, startX: event.clientX, startWidth: sidebarWidth, currentWidth: sidebarWidth };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const moveSidebarDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = sidebarDrag.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    drag.currentWidth = clampSidebarWidth(drag.startWidth + event.clientX - drag.startX);
    setSidebarWidth(drag.currentWidth);
  };

  const finishSidebarDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = sidebarDrag.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    sidebarDrag.current = null;
    saveSidebarWidth(drag.currentWidth);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  };

  const handleSidebarKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const next = event.key === 'ArrowLeft' ? sidebarWidth - 16
      : event.key === 'ArrowRight' ? sidebarWidth + 16
      : event.key === 'Home' ? MIN_SIDEBAR_WIDTH
      : event.key === 'End' ? MAX_SIDEBAR_WIDTH : null;
    if (next === null) return;
    event.preventDefault();
    saveSidebarWidth(next);
  };

  /* ---- Data state ---- */
  const [messages, setMessages] = useState<Message[]>([]);
  const [events, setEvents] = useState<AgentEvent[]>([]);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [currentAgent, setCurrentAgent] = useState("");
  const [guardrails, setGuardrails] = useState<GuardrailCheck[]>([]);
  const [context, setContext] = useState<Record<string, unknown>>({});
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [conversationListKey, setConversationListKey] = useState(0);

  /* ---- Connection state ---- */
  const [wsStatus, setWsStatus] = useState<WebSocketConnectionStatus>('disconnected');
  const [wsError, setWsError] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [isRestoring, setIsRestoring] = useState(false);
  const [streamingResponse, setStreamingResponse] = useState("");
  const conversationIdRef = useRef<string | null>(null);
  const turnPending = useRef(false);

  useEffect(() => {
    conversationIdRef.current = conversationId;
  }, [conversationId]);

  const historyRequest = useLatestRequest();
  const loadHistory = useCallback(async (cid: string) => {
    const seq = historyRequest.next();
    setIsRestoring(true);
    try {
      const response = await messageAPI.getMessages(cid, 50, 0);
      if (!historyRequest.isCurrent(seq)) return;
      if (!response.success) throw new Error(response.message || '无法加载会话');
      setMessages(historyMessages(response.data || []));
    } catch {
      if (historyRequest.isCurrent(seq)) {
        setWsError('无法加载会话记录，请重试');
      }
    } finally {
      if (historyRequest.isCurrent(seq)) setIsRestoring(false);
    }
  }, [historyRequest]);

  useEffect(() => {
    if (!chatEnabled || !user || !token) return;
    let saved: string | null = null;
    try { saved = sessionStorage.getItem(conversationKey); } catch { /* Optional tab hint. */ }
    if (saved) {
      conversationIdRef.current = saved;
      setConversationId(saved);
      void loadHistory(saved);
    }
    return () => historyRequest.invalidate();
  }, [chatEnabled, user, token, loadHistory, historyRequest, conversationKey]);

  /* ---- WebSocket ---- */
  useEffect(() => {
    if (!chatEnabled || !user || !token) { setWsStatus('disconnected'); return; }

    const uid = String(user.user_id);
    const ws = createWebSocketService(uid, user.username, undefined, token);
    if (!ws) { setWsStatus('error'); return; }

    if (conversationIdRef.current) ws.setConversationId(conversationIdRef.current);

    const interrupt = (reason: string) => {
      if (!turnPending.current) return;
      turnPending.current = false;
      setIsLoading(false);
      setStreamingResponse('');
      setMessages(prev => [...prev, { id: 'err-' + Date.now(), type: 'system',
        content: reason, agent: 'Aide', timestamp: new Date() }]);
    };
    const onStatus = (s: WebSocketConnectionStatus) => {
      setWsStatus(s);
      if (s === 'connected') setWsError('');
      if (s === 'disconnected' || s === 'error') interrupt('对话连接中断。请先检查会话记录，再决定是否重新发送。');
    };
    const onError = (c: WebSocketEvents['error']) => {
      const reason = c?.error || '连接失败';
      setWsError(reason);
      interrupt(reason);
    };
    const onSwitched = (c: WebSocketEvents['conversation_switched']) => {
      const nid = c.conversation_id;
      if (nid) { setConversationId(nid); saveConversationId(nid); }
    };

    const onStream = (content: ChatResponse) => {
      if (!content || typeof content !== 'object') return;
      if (content.type === 'completion' || content.is_finished) {
        setStreamingResponse('');
        setIsLoading(false);
        if (content.current_agent) setCurrentAgent(content.current_agent);
        if (content.final_response) processResponse(content.final_response);
        else processResponse(content);
        return;
      }
      if (content.is_error) return interrupt(content.error_message || '本轮未完成，请重试。');
      const delta = content.delta;
      if (content.type === 'text_delta' && delta) setStreamingResponse(prev => prev + delta);
      else if (content.raw_response) setStreamingResponse(content.raw_response);
      if (content.conversation_id && !conversationIdRef.current) {
        conversationIdRef.current = content.conversation_id;
        setConversationId(content.conversation_id);
        ws?.setConversationId(content.conversation_id);
        saveConversationId(content.conversation_id);
        setConversationListKey(k => k + 1);
      }
      if (content.current_agent) setCurrentAgent(content.current_agent);
      if (content.events) setEvents(content.events);
      if (content.agents) setAgents(content.agents);
      if (content.guardrails) setGuardrails(content.guardrails);
      if (content.context) setContext(content.context);
    };

    const processResponse = (r: ChatResponse) => {
      if (!r) return;
      if (r.conversation_id && !conversationIdRef.current) {
        conversationIdRef.current = r.conversation_id;
        setConversationId(r.conversation_id);
        ws?.setConversationId(r.conversation_id);
        saveConversationId(r.conversation_id);
        setConversationListKey(k => k + 1);
      }
      if (r.current_agent) setCurrentAgent(r.current_agent);
      if (r.is_error) return interrupt(r.error_message || '本轮未完成，请重试。');
      turnPending.current = false;
      setIsLoading(false);
      setStreamingResponse('');
      if (r.write_receipts?.length) void refreshAssistant();
      if (r.messages && Array.isArray(r.messages)) {
        const newMsgs: Message[] = r.messages.map((m) => ({
          id: `${Date.now()}-${Math.random()}`,
          content: m.content, type: m.agent === 'user' ? 'user' : 'ai',
          agent: m.agent, timestamp: new Date(),
          metadata: { citations: r.citations || [], knowledge_status: r.knowledge_status },
        }));
        setMessages(prev => {
          const last = prev[prev.length - 1];
          const aiMsgs = newMsgs.filter((m: Message) => m.type === 'ai');
          if (aiMsgs.length && last?.type === 'user') {
            // Persisted history is one row per response, including multi-agent turns.
            const final = aiMsgs[aiMsgs.length - 1];
            return [...prev, {
              ...final, content: aiMsgs.map(item => item.content).join('\n'),
              metadata: { ...final.metadata, write_receipts: r.write_receipts, record_links: r.record_links, record_action: r.record_action },
            }];
          }
          return newMsgs;
        });
      }
      if (r.events) setEvents(r.events);
      if (r.agents) setAgents(r.agents);
      if (r.guardrails) setGuardrails(r.guardrails);
      if (r.context) setContext(r.context);
    };

    let active = true;
    const onConnected = () => { setWsStatus('connected'); setWsError(''); };
    ws.on('status', onStatus);
    ws.on('connected', onConnected);
    ws.on('error', onError);
    ws.on('auth_error', onError);
    const onAiError = (event: WebSocketEvents['ai_error']) => interrupt(event.error || '本轮未完成，请重试。');
    ws.on('ai_error', onAiError);
    ws.on('ai_response', onStream);
    ws.on('ai_thinking', onStream);
    ws.on('ai_finished', onStream);
    const onChatResponse = (r: ChatResponse) => processResponse(r);
    ws.on('chat_response', onChatResponse);
    ws.on('conversation_switched', onSwitched);

    ws.connect().catch(() => { if (active) setWsStatus('error'); });

    return () => {
      active = false;
      ws.off('connected', onConnected);
      ws.off('status', onStatus);
      ws.off('error', onError);
      ws.off('auth_error', onError);
      ws.off('ai_error', onAiError);
      ws.off('ai_response', onStream);
      ws.off('ai_thinking', onStream);
      ws.off('ai_finished', onStream);
      ws.off('chat_response', onChatResponse);
      ws.off('conversation_switched', onSwitched);
      ws.disconnect();
    };
  }, [chatEnabled, user, token, saveConversationId, refreshAssistant]);

  /* ---- Actions ---- */
  const handleSelectConversation = useCallback(async (cid: string) => {
    const ws = getWebSocketService();
    if (isLoading) return;
    if (cid === 'new') {
      historyRequest.invalidate(); setIsRestoring(false);
      conversationIdRef.current = null;
      setConversationId(null); setMessages([]); setEvents([]);
      setGuardrails([]); setContext({}); setCurrentAgent("");
      setIsLoading(false); setStreamingResponse('');
      ws?.setConversationId(null);
      saveConversationId(null);
      return;
    }
    conversationIdRef.current = cid;
    setConversationId(cid);
    saveConversationId(cid);
    if (ws?.status === 'connected') ws.switchConversation(cid);
    else ws?.setConversationId(cid);
    setMessages([]); setIsLoading(false); setStreamingResponse('');
    await loadHistory(cid);
  }, [loadHistory, historyRequest, isLoading, saveConversationId]);

  const handleSendMessage = useCallback((content: string, mode: 'general' | 'medical' | 'text' = 'general', memories?: MemoryRef[]) => {
    if (!content.trim() || isLoading || isRestoring || turnPending.current) return false;
    const ws = getWebSocketService();
    try {
      if (!ws?.sendChatMessage(content.trim(), mode, memories)) {
        setWsError('连接已断开，请重新连接后发送');
        return false;
      }
    } catch {
      setWsError('消息未发出，草稿已保留。请检查连接。');
      return false;
    }
    turnPending.current = true;
    setEvents([]);
    setIsLoading(true); setStreamingResponse('');
    setMessages(prev => [...prev, {
      id: 'user-' + Date.now(), content: content.trim(),
      type: 'user', agent: 'user', timestamp: new Date(),
    }]);
    return true;
  }, [isLoading, isRestoring]);

  const handleLogout = () => {
    saveConversationId(null);
    dispatch(logout());
  };

  function selectWorkspace(next: Page, tab: 'notes' | 'todos' = 'notes') {
    if (next === 'personal') showRecords(tab);
    if (next === 'overview' || next === 'compare' || next === 'brief') setArchiveOpened(true);
    if (next === 'plans') selectPlan(undefined);
    if (next === 'today' || next === 'plans' || next === 'memory') void refreshAssistant();
    if (next === 'medical-parser') setParserOpened(true);
    if (next === 'agents' || next === 'chat') setChatOpened(true);
    setWorkspace(next);
  }
  const active = workspace === 'overview' || workspace === 'compare' || workspace === 'brief' ? workspace : null;
  return <ErrorBoundary>
    <div className={demo ? 'app-shell a-shell' : 'app-shell a-shell pa-app'}>
      <Navigation search={() => setFinder(true)} width={sidebarWidth} demo={demo} username={user?.username} agents={!!capabilities?.agents}
        page={workspace} select={selectWorkspace} logout={handleLogout} total={total} reset={() => setReset(value => value + 1)}>
        <div role="separator" aria-label="调整左侧导航宽度" aria-orientation="vertical" tabIndex={0}
          aria-valuemin={MIN_SIDEBAR_WIDTH} aria-valuemax={Math.max(MIN_SIDEBAR_WIDTH, Math.min(MAX_SIDEBAR_WIDTH, window.innerWidth - 640))}
          aria-valuenow={sidebarWidth} aria-valuetext={`${sidebarWidth} 像素`}
          title="拖动调整宽度 · 双击恢复默认宽度"
          onPointerDown={beginSidebarDrag} onPointerMove={moveSidebarDrag} onPointerUp={finishSidebarDrag}
          onPointerCancel={finishSidebarDrag} onLostPointerCapture={finishSidebarDrag}
          onDoubleClick={() => saveSidebarWidth(DEFAULT_SIDEBAR_WIDTH)}
          onKeyDown={handleSidebarKeyDown} className="a-resize" />
      </Navigation>
      <main className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        {archiveOpened && <Studio account={demo ? undefined : accountTools} userId={demo ? undefined : Number(user?.user_id)} view={active}
          navigate={selectWorkspace} count={setTotal} reset={reset} />}
        {!demo && user && <Suspense fallback={<p className="a-status" role="status">正在加载工具…</p>}>
          {finder && <Suspense fallback={null}><QuickFind data={assistant.data} agents={!!capabilities?.agents}
            navigate={selectWorkspace} close={() => setFinder(false)} edit={edit} view={key => { selectPlan(key); setWorkspace('plans'); }} /></Suspense>}
          <PersonalSpace page={workspace} navigate={selectWorkspace} user={user.username} context={assistant}
            edit={edit} request={request} target={capabilities?.agents ? capabilities.textChatTarget ?? capabilities.chatTarget : undefined}
            chat={capabilities?.agents ? value => { ask({ text: value, id: Date.now() }); selectWorkspace('chat'); } : undefined}
            planKey={planKey} view={key => { selectPlan(key); setWorkspace('plans'); }} />
          {chatEnabled && <div className={`${workspace === 'chat' ? 'flex' : 'hidden'} min-h-0 flex-1 flex-col`}>
            {wsError && <p role="alert" className="a-warning">{wsError}</p>}
            <Chat prompt={prompt} memories={assistant.data?.memories} activity={events} now={assistant.data?.now}
              records={tab => selectWorkspace('personal', tab)} refresh={refreshAssistant}
              approved={item => setMessages(rows => rows.map(message => {
                const review = message.metadata?.record_action;
                if (!item.key || !review || typeof review !== 'object' || !('key' in review) || review.key !== item.key) return message;
                return { ...message, content: (item.kind === 'todo' ? '待办' : '笔记') + '已确认保存。',
                  metadata: { ...message.metadata, record_action: undefined, record_links: [item.key], write_receipts: [item.kind + '_saved'] } };
              }))}
              remember={initial => edit({ kind: 'memory', initial, source: 'chat' })}
              plan={initial => edit({ kind: 'plan', initial })} target={capabilities?.chatTarget} textTarget={capabilities?.textChatTarget} messages={messages} onSendMessage={handleSendMessage} isLoading={isLoading || isRestoring}
              onStop={isLoading ? () => getWebSocketService()?.send({ type: 'cancel_chat', content: '' }) : undefined}
              streamingResponse={streamingResponse} wsStatus={wsStatus} conversationId={conversationId}
              onSelectConversation={handleSelectConversation} conversationListKey={conversationListKey} />
          </div>}
          {parserOpened && <div className={`${workspace === 'medical-parser' ? 'flex' : 'hidden'} min-h-0 flex-1 flex-col`}>
            {capabilities ? <MedicalRecordParser options={capabilities} onSaved={() => setHealthRevision(value => value + 1)} /> :
              capabilityError ? <div className="a-empty" role="alert">无法确认当前解析方式，暂时不能导入。
                <button className="a-btn" onClick={() => setAttempt(value => value + 1)}>重试</button>
              </div> : <p className="a-status">正在读取解析配置…</p>}
          </div>}
          {workspace === 'personal' && <PersonDataPanel key={healthRevision} userId={Number(user.user_id)} initial={recordTab} refresh={assistant.refresh} />}
          {workspace === 'agents' && <AgentPanel agents={agents} currentAgent={currentAgent} events={events} guardrails={guardrails} context={context} />}
        </Suspense>}
      </main>
    </div>
  </ErrorBoundary>;
};

export default Dashboard;
