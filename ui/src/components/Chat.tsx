import React, { useState, useRef, useEffect, useCallback } from "react";
import { MemoryPicker } from '../assistant/Memory';
import { activeRefs, type Memory, type MemoryRef, type Prompt } from '../assistant/domain';
import type { ModelTarget } from '../studio/Navigation';
import type { AgentEvent, Message } from "../lib/types";
import { readAction, shortcut, type QuickAction, type SavedEntry } from '../assistant/recordActions';
import { LatestMatches, QuickRecords } from '../assistant/QuickRecords';
import { readCitations, writeReceiptLabels } from '../lib/chat-payload';
import { ChatMarkdown } from "./ChatMarkdown";
import type { WebSocketConnectionStatus } from "../lib/websocket";
import { CircleAlert, CheckCircle2, PencilLine, WifiOff, ArrowUp, History, Loader2, FileText, CheckSquare, MessageCircle, ArrowUpRight, Copy, Check, BookHeart, ListPlus, Plus, ShieldCheck, Wrench, Search, NotebookPen, ListChecks, ChevronRight } from "lucide-react";
import { AppLogo } from './app-logo';
import { Sky } from '../assistant/Sky';
import { Button } from './ui/button';
import { ConversationList } from "./ConversationList";
import { useAppSelector } from "../store/hooks";

interface ChatProps {
  target?: ModelTarget;
  textTarget?: ModelTarget;
  messages: Message[];
  remember?: (text: string) => void;
  plan?: (text: string) => void;
  memories?: Memory[];
  prompt?: Prompt;
  onSendMessage: (message: string, mode: 'text' | 'general', memories?: MemoryRef[]) => boolean;
  isLoading?: boolean;
  onStop?: () => void;
  streamingResponse?: string;
  wsStatus?: WebSocketConnectionStatus;
  conversationId?: string | null;
  onSelectConversation?: (conversationId: string) => void;
  conversationListKey?: number;
  activity?: AgentEvent[];
  now?: string;
  refresh?: () => void;
  approved?: (item: SavedEntry) => void;
  records?: (tab: 'notes' | 'todos') => void;
}

const toolLabels: Record<string, string> = {
  personal_search: '正在查找你的记录', personal_save: '正在保存到我的记录',
  personal_finish: '正在更新待办', personal_preferences: '正在读取或更新偏好',
  medical_search: '正在查找资料',
};

function ReplyStatus({ events = [] }: { events?: AgentEvent[] }) {
  const [waiting, setWaiting] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setWaiting(true), 12000);
    return () => window.clearTimeout(timer);
  }, []);
  const event = events.at(-1);
  if (event?.type === 'handoff') return <span role="status">已选好工具，正在准备操作…</span>;
  if (event?.type === 'tool_call') return <span role="status">{Object.hasOwn(toolLabels, event.content) ? toolLabels[event.content] : '正在调用工具'}…</span>;
  if (event?.type === 'tool_output') return <span role="status">工具已返回，正在核对结果…</span>;
  return <span role="status">{waiting ? '仍在等待模型回复，你可以继续等待或停止本轮。' : '正在等待模型回复…'}</span>;
}

function CopyReply({ value }: { value: string }) {
  const [result, show] = useState<'ok' | 'error'>();
  useEffect(() => {
    if (!result) return;
    const timer = setTimeout(() => show(undefined), 2000);
    return () => clearTimeout(timer);
  }, [result]);
  return <button onClick={async () => {
    try { await navigator.clipboard.writeText(value); show('ok'); }
    catch { show('error'); }
  }}>{result === 'ok' ? <Check size={14} /> : <Copy size={14} />}
    {result === 'ok' ? '已复制' : result === 'error' ? '请手动复制' : '复制'}</button>;
}

export function Chat({
  target, textTarget, messages, remember, plan, prompt, memories = [], onSendMessage, isLoading, streamingResponse, onStop,
  wsStatus = 'disconnected', conversationId, onSelectConversation, conversationListKey, activity, now, records, refresh, approved,
}: ChatProps) {
  const { user } = useAppSelector(s => s.auth);
  const pinned = useRef(true);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const [inputText, setInputText] = useState("");
  const [quick, open] = useState<QuickAction>();
  const [recordVersion, bump] = useState(0);
  const [selected, select] = useState<MemoryRef[]>([]);
  const lastPrompt = useRef<Prompt | undefined>(undefined);
  const [isComposing, setIsComposing] = useState(false);
  const [toolsSelected, setToolsSelected] = useState(false);
  const textOnly = !!textTarget && !toolsSelected;
  const activeTarget = textOnly ? textTarget : target;
  const composer = useRef<HTMLTextAreaElement>(null);
  const [showConversationList, setShowConversationList] = useState(false);

  const scrollToEnd = useCallback(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "instant", block: "end" });
  }, []);
  useEffect(() => {
    pinned.current = true;
    scrollToEnd();
  }, [messages, scrollToEnd]);
  useEffect(() => {
    if (streamingResponse && pinned.current) scrollToEnd();
  }, [streamingResponse, scrollToEnd]);

  useEffect(() => {
    if (!prompt || lastPrompt.current === prompt) return;
    lastPrompt.current = prompt;
    select([]);
    setToolsSelected(false);
    if (prompt.text.trim()) setInputText(old => old.trim() ? old + '\n' + prompt.text : prompt.text);
    composer.current?.focus();
  }, [prompt]);

  const handleSend = useCallback(() => {
    if (!inputText.trim() || isLoading) return;
    const action = !textOnly && shortcut(inputText);
    if (action) { open(action); return; }
    if (wsStatus !== 'connected') return;
    if (onSendMessage(inputText, textOnly ? 'text' : 'general', textOnly ? activeRefs(memories, selected) : [])) {
      setInputText(''); select([]);
    }
  }, [inputText, onSendMessage, wsStatus, isLoading, textOnly, selected, memories]);

  const handleKeyDown = useCallback((e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !isComposing && !e.nativeEvent.isComposing) {
      e.preventDefault();
      handleSend();
    }
  }, [handleSend, isComposing]);

  const connected = wsStatus === 'connected';
  const quickCommand = !textOnly && !!shortcut(inputText);
  function quickLaunch(kind: 'note' | 'todo' | 'search') {
    const command = shortcut(inputText);
    if (command?.kind === kind) { open(command); return; }
    if (kind === 'search') open({ kind, phrase: inputText.trim().length <= 120 ? inputText.trim() : '' });
    else open({ kind, text: inputText, fromComposer: true });
  }

  const empty = !messages.length && !streamingResponse && !isLoading;
  const prompts = [
    { title: '拆解计划', text: '帮我把周末的读书计划分成三个步骤', icon: CheckSquare },
    { title: '整理思路', text: '我想准备一次简短的分享，请先问我三个问题', icon: FileText },
    { title: '聊聊近况', text: '今天我想随便聊一聊', icon: MessageCircle },
  ];
  function changeConversation(id: string) {
    select([]); onSelectConversation?.(id); setShowConversationList(false);
  }
  return (
    <div className="pa-chat" data-empty={empty}>
      <header className="workspace-header">
        <div className="pa-chat-title"><h1>智能对话</h1>
          {activeTarget && <span className="pa-model" data-connected={connected}>
            <i aria-hidden="true" />{activeTarget.model}
          </span>}
        </div>
        <div className="pa-row">
          <button className="pa-plain" aria-label="会话记录" title="会话记录" onClick={() => setShowConversationList(true)}>
            <History size={17} /><span>会话记录</span></button>
          <button className="a-btn" aria-label="新建对话" title="新建对话" disabled={isLoading || (!conversationId && !messages.length)}
            onClick={() => changeConversation('new')}><Plus size={17} /><span>新建对话</span></button>
        </div>
      </header>

      {/* Connection warning */}
      {!connected && (
        <div className="mx-5 mb-3 flex shrink-0 items-center gap-2 rounded-lg border border-amber-200/60 bg-amber-50 px-3 py-2 text-xs text-amber-800 sm:mx-8">
          <WifiOff className="w-3.5 h-3.5" />
          <span>{wsStatus === 'connecting' ? '正在连接对话服务…' : '对话服务暂未连接，请稍后重试'}</span>
        </div>
      )}

      <div className="pa-chat-content">
        {empty ? <div className="pa-chat-intro">
          <div className="pa-chat-postcard"><Sky className="pa-chat-scenery" /></div>
          <h2>{textOnly ? '今天想聊些什么？' : '需要我帮你做什么？'}</h2>
          <p>{!textOnly ? '可以读写笔记、整理待办，也能帮你回顾健康记录。' :
            memories.some(m => m.enabled) ? '分享一个想法，或选几条记忆，让回答更贴合你。' : '告诉我最近在忙什么，我们一起理清思路。'}</p>
        </div> : <div className="pa-thread scrollbar-thin" onScroll={e => {
          const box = e.currentTarget;
          pinned.current = Math.abs(box.scrollTop) < 50;
        }}>
        <div className="pa-transcript">
        {messages.map((msg, idx) => {
          if (msg.type === 'system') {
            const last = messages[idx - 1];
            return <div key={msg.id} role="status" className="msg-error mb-4 flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
              <CircleAlert className="size-4 shrink-0" aria-hidden />
              <div className="min-w-36 flex-1">
                <p>{msg.content}</p>
                <p className="mt-1 text-xs">涉及保存或更正时，请先核对记录，以免重复操作。</p>
              </div>
              {last?.type === 'user' && !isLoading && <div className="pa-recovery-actions">
                <button onClick={() => open({ kind: 'note', text: last.content })}>改存笔记</button>
                <button onClick={() => open({ kind: 'todo', text: last.content })}>改为待办</button>
                <button onClick={() => open({ kind: 'search' })}>核对记录</button>
              </div>}
              {last?.type === 'user' && <Button variant="outline" size="sm" disabled={!!inputText || isLoading || !connected}
                title={inputText ? '请先处理输入框中的草稿' : '放回输入框，确认后手动发送'}
                onClick={() => { setInputText(last.content); composer.current?.focus(); }}>
                <PencilLine className="mr-1 size-4" />重新编辑
              </Button>}
            </div>;
          }
          const isUser = msg.type === 'user';
          const citations = readCitations(msg.metadata?.citations);
          const receipts = writeReceiptLabels(msg.metadata?.write_receipts);
          const links = Array.isArray(msg.metadata?.record_links)
            ? msg.metadata.record_links.filter((key): key is string => typeof key === 'string' && /^[a-f0-9]{32}$/.test(key)) : [];
          const previous = messages[idx - 1];
          const action = isUser ? undefined : readAction(msg.metadata?.record_action, previous?.type === 'user' ? previous.content : undefined);
          const aboutNotes = /笔记|备忘|待办|记下来|\bnotes?\b|\bto-?dos?\b/iu;
          const unconfirmed = !action && Array.isArray(msg.metadata?.write_receipts) && receipts.length === 0
            && (aboutNotes.test(msg.content) || (previous?.type === 'user' && aboutNotes.test(previous.content)));
          return (
            <div key={msg.id || idx} className={`flex mb-4 msg-enter ${isUser ? 'justify-end' : 'justify-start'}`} style={{ animationDelay: `${Math.min(idx * 30, 300)}ms` }}>
              {!isUser && (
                <div className="pa-author"><AppLogo compact /></div>
              )}
              <div className={`min-w-0 ${isUser ? 'max-w-[86%] sm:max-w-[78%]' : 'max-w-[92%] sm:max-w-[85%]'} overflow-hidden px-4 py-3 text-base leading-7 break-words ${
                isUser
                  ? 'msg-user'
                  : 'msg-ai'
              }`}>
                <ChatMarkdown content={msg.content} />
                {msg.content.trim() && !action && !receipts.length && <div className="pa-message-actions">
                  <CopyReply value={msg.content} />
                  {remember && <button onClick={() => remember(msg.content)}><BookHeart size={14} />存为记忆</button>}
                  {plan && <button onClick={() => plan(msg.content)}><ListPlus size={14} />转成计划</button>}
                  {!isUser && <button onClick={() => open({ kind: 'note', text: msg.content })}><NotebookPen size={14} />存为笔记</button>}
                  {!isUser && <button onClick={() => open({ kind: 'todo', text: msg.content })}><CheckSquare size={14} />加为待办</button>}
                </div>}
                {action?.kind === 'search' && idx === messages.length - 1 &&
                  <LatestMatches key={msg.id + '-' + recordVersion} loaded={scrollToEnd} action={action} now={now} open={focus => open({ ...action, focus })} />}
                {action && <button className="pa-record-open" onClick={() => open(action)}>
                  {action.kind === 'search' ? <><Search size={15} />查看查询结果</> :
                    <><PencilLine size={15} />{action.kind === 'note' ? '核对笔记' : '核对待办'}</>}
                  <ChevronRight size={14} /></button>}
                {!isUser && receipts.length > 0 && (
                  <div className="pa-confirmed">
                    <CheckCircle2 aria-hidden className="size-4 shrink-0" />
                    <span>系统回执 · {receipts.join('、')}</span>
                    {links.map((key, n) => <button key={key} onClick={() => open({ kind: 'receipt', key })}>
                      查看记录{links.length > 1 ? n + 1 : ''}<ChevronRight size={14} /></button>)}
                    {!links.length && <button onClick={() => open({ kind: 'search', scope: receipts[0].includes('笔记') ? 'note' : 'todo' })}>核对记录<ChevronRight size={14} /></button>}
                  </div>
                )}
                {!isUser && unconfirmed && (
                  <p className="mt-3 border-t pt-2 text-xs text-muted-foreground">本轮没有笔记或待办的写入回执。</p>
                )}
                {!isUser && citations.length > 0 && (
                  <div className="mt-3 border-t border-blue-100 pt-2 space-y-1.5">
                    <p className="text-xs font-semibold text-slate-600">资料来源</p>
                    {citations.map((source, sourceIndex) => {
                      const url = typeof source.url === 'string' && /^https?:\/\//i.test(source.url)
                        ? source.url : null;
                      return (
                        <div key={`${source.doc_id}-${sourceIndex}`} className="rounded-lg border border-blue-100 bg-blue-50/70 px-2.5 py-2 text-xs">
                          {url ? (
                            <a href={url} target="_blank" rel="noopener noreferrer" className="font-medium text-blue-700 underline underline-offset-2 hover:text-blue-900">
                              [{source.evidence_id || sourceIndex + 1}] {source.title}
                            </a>
                          ) : <span>{source.title}</span>}
                          <p className="mt-0.5 text-slate-500">{source.source_org}{source.status === 'clinician_reviewed' ? ` · 医疗复核 ${source.reviewed_at || ''}` : ' · 原文核对，本机研究'}</p>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          );
        })}

        {/* Streaming response */}
        {streamingResponse && (
          <div className="flex mb-4 justify-start animate-fade-in">
            <div className="pa-author"><AppLogo compact /></div>
            <div className="min-w-0 max-w-[92%] sm:max-w-[85%] overflow-hidden px-4 py-3 msg-streaming text-base leading-7 break-words">
              <div className="flex items-center gap-2 mb-2 text-xs text-primary/70 font-medium">
                <div className="flex gap-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-primary animate-pulse-dot" />
                  <span className="w-1.5 h-1.5 rounded-full bg-primary animate-pulse-dot" style={{ animationDelay: '0.2s' }} />
                  <span className="w-1.5 h-1.5 rounded-full bg-primary animate-pulse-dot" style={{ animationDelay: '0.4s' }} />
                </div>
                正在回复...
              </div>
              <ChatMarkdown content={streamingResponse} />
              <span className="inline-block w-1.5 h-4 bg-primary/60 ml-0.5 animate-pulse rounded-sm align-text-bottom" />
            </div>
          </div>
        )}

        {/* Loading skeleton */}
        {isLoading && !streamingResponse && (
          <div className="flex mb-4 justify-start animate-fade-in">
            <div className="pa-author"><AppLogo compact /></div>
            <div className="max-w-[78%] px-5 py-3 msg-ai">
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="w-4 h-4 animate-spin text-primary" />
                {onStop ? <ReplyStatus events={activity} /> : '正在恢复会话…'}
              </div>
            </div>
          </div>
        )}
        <div ref={messagesEndRef} />
        </div>
      </div>}
      <div className="pa-chat-base">
        {!textOnly && <div className="pa-direct-tools" role="group" aria-label="个人快捷工具">
          <button title="记笔记 · /笔记" onClick={() => quickLaunch('note')} disabled={isLoading}><NotebookPen />记笔记</button>
          <button title="添加待办 · /待办" onClick={() => quickLaunch('todo')} disabled={isLoading}><ListChecks />加待办</button>
          <button title="查找记录 · /查找" onClick={() => quickLaunch('search')}><Search />查记录</button>
          <small><ShieldCheck size={14} />保存和查找无需模型</small>
        </div>}
        <div className="pa-prompt">
          <textarea ref={composer} aria-label="聊天消息" rows={2}
            placeholder={!textOnly ? '输入指令，或用 /笔记、/待办、/查找' : connected ? '给 Aide 发消息…' : '等待聊天服务连接…'} value={inputText}
            onChange={e => setInputText(e.target.value)} onKeyDown={handleKeyDown}
            onCompositionStart={() => setIsComposing(true)} onCompositionEnd={() => setIsComposing(false)}
            disabled={!connected && textOnly} />
          {textOnly && <MemoryPicker items={memories} query={inputText} value={selected} change={select} disabled={isLoading} compact />}
          <div className="pa-between pa-chat-controls">
            {textTarget ? <div role="group" aria-label="对话模式" className="pa-modes">
              {([true, false] as const).map(plain => (
                <button key={String(plain)} type="button" aria-pressed={textOnly === plain}
                  disabled={isLoading} onClick={() => { setToolsSelected(!plain); select([]); }}>
                  {plain ? <><MessageCircle size={15} />纯对话</> : <><Wrench size={15} />工具助手</>}
                </button>
              ))}
            </div> : <span className="pa-row pa-meta"><Wrench size={15} />工具助手</span>}
            <div className="pa-row"><small>Shift + Enter 换行</small>
              {onStop ? <button className="pa-send pa-stop" aria-label="停止生成" title="停止生成" onClick={onStop}><i /></button> :
                <button className="pa-send" aria-label="发送消息" title={quickCommand ? '打开快捷工具' : '发送消息'} disabled={(!connected && !quickCommand) || !inputText.trim() || isLoading}
                  onClick={handleSend}><ArrowUp size={21} /></button>}
            </div>
          </div>
        </div>
        {empty && textOnly && <div className="pa-icebreakers">
          {prompts.map(({ title, text, icon: Icon }) => <button key={title} onClick={() => { setInputText(text); composer.current?.focus(); }} disabled={!connected}>
            <Icon size={16} />{title}<ArrowUpRight size={14} />
          </button>)}
        </div>}
        <div className="pa-model-privacy"><ShieldCheck size={14} /><span>
          {activeTarget ? (textOnly ? '本轮消息、相关历史和所选记忆将发送至 ' : '快捷操作由 Aide 直接处理。其他请求和相关上下文会发送至 ') + activeTarget.origin
            : '消息会发送到已配置的模型服务'}。请勿输入敏感信息。</span></div>
      </div>
      </div>

      {quick && <QuickRecords action={quick} now={now} target={textTarget ?? target} close={() => open(undefined)}
        records={tab => { open(undefined); records?.(tab); }}
        saved={item => {
          if ('requestKey' in quick && quick.requestKey && quick.requestKey === item.key) approved?.(item);
          if ('fromComposer' in quick && quick.fromComposer && quick.kind !== 'search') setInputText('');
          bump(n => n + 1);
          refresh?.();
        }} />}
      {/* Conversation List Drawer */}
      <ConversationList
        isOpen={showConversationList}
        onClose={() => setShowConversationList(false)}
        onSelectConversation={changeConversation}
        currentConversationId={conversationId || null}
        userId={user?.user_id ? parseInt(String(user.user_id)) : 1}
        refreshKey={conversationListKey}
      />
    </div>
  );
}
