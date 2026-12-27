import React, { useState, useRef, useEffect, useCallback } from "react";
import { MemoryPicker } from '../assistant/Memory';
import { activeRefs, type Memory, type MemoryRef, type Prompt } from '../assistant/domain';
import type { ModelTarget } from '../studio/Navigation';
import type { Message } from "../lib/types";
import { readCitations, writeReceiptLabels } from '../lib/chat-payload';
import { ChatMarkdown } from "./ChatMarkdown";
import type { WebSocketConnectionStatus } from "../lib/websocket";
import { CircleAlert, CheckCircle2, PencilLine, WifiOff, Send, History, Loader2, Bot, FileText, CheckSquare, MessageCircle, ArrowUpRight, User as UserIcon } from "lucide-react";
import { WorkspaceHeader } from './workspace-header';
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
}

function ReplyStatus() {
  const [waiting, setWaiting] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setWaiting(true), 12000);
    return () => window.clearTimeout(timer);
  }, []);
  return <span role="status">{waiting ? '仍在等待模型回复，你可以继续等待或停止本轮。' : '正在等待模型回复…'}</span>;
}

export function Chat({
  target, textTarget, messages, remember, plan, prompt, memories = [], onSendMessage, isLoading, streamingResponse, onStop,
  wsStatus = 'disconnected', conversationId, onSelectConversation, conversationListKey,
}: ChatProps) {
  const { user } = useAppSelector(s => s.auth);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const [inputText, setInputText] = useState("");
  const [selected, select] = useState<MemoryRef[]>([]);
  const lastPrompt = useRef<Prompt | undefined>(undefined);
  const [isComposing, setIsComposing] = useState(false);
  const [toolsSelected, setToolsSelected] = useState(false);
  const textOnly = !!textTarget && !toolsSelected;
  const activeTarget = textOnly ? textTarget : target;
  const composer = useRef<HTMLTextAreaElement>(null);
  const [showConversationList, setShowConversationList] = useState(false);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "instant" });
  }, [messages, streamingResponse]);

  useEffect(() => {
    if (!prompt || lastPrompt.current === prompt) return;
    lastPrompt.current = prompt;
    select([]);
    setToolsSelected(false);
    if (prompt.text.trim()) setInputText(old => old.trim() ? old + '\n' + prompt.text : prompt.text);
    composer.current?.focus();
  }, [prompt]);

  const handleSend = useCallback(() => {
    if (!inputText.trim() || wsStatus !== 'connected' || isLoading) return;
    if (onSendMessage(inputText, textOnly ? 'text' : 'general', textOnly ? activeRefs(memories, selected) : [])) {
      setInputText(''); select([]);
    }
  }, [inputText, onSendMessage, wsStatus, isLoading, textOnly, selected, memories]);

  const handleKeyDown = useCallback((e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !isComposing) {
      e.preventDefault();
      handleSend();
    }
  }, [handleSend, isComposing]);

  const connected = wsStatus === 'connected';

  return (
    <div className="relative flex h-full min-h-0 flex-col">
      <WorkspaceHeader title="智能对话" description={activeTarget
        ? `${activeTarget.origin} · ${activeTarget.model}。${textOnly
          ? '发送本轮内容、勾选的记忆及相关历史，不调用工具。'
          : '发送本轮内容、相关历史及调用的工具结果。'}请勿输入敏感信息。`
        : '消息会发送到已配置的模型服务，请勿输入敏感信息。'} actions={<>
        {textTarget && (
          <div role="group" aria-label="对话模式" className="flex gap-0.5 rounded-xl border bg-muted p-1">
            {([true, false] as const).map(plain => (
              <button key={String(plain)} type="button" aria-pressed={textOnly === plain}
                disabled={isLoading} onClick={() => { setToolsSelected(!plain); select([]); }}
                className={`rounded-lg px-3 py-1.5 text-sm font-medium disabled:opacity-60 ${textOnly === plain
                  ? 'bg-background text-primary shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}>
                {plain ? '纯对话' : '工具助手'}
              </button>
            ))}
          </div>
        )}
        <Button variant="outline" size="sm" onClick={() => setShowConversationList(true)}><History className="h-4 w-4" />会话记录</Button>
      </>} />

      {/* Connection warning */}
      {!connected && (
        <div className="mx-5 mb-3 flex shrink-0 items-center gap-2 rounded-lg border border-amber-200/60 bg-amber-50 px-3 py-2 text-xs text-amber-800 sm:mx-8">
          <WifiOff className="w-3.5 h-3.5" />
          <span>{wsStatus === 'connecting' ? '正在连接对话服务…' : '对话服务暂未连接，请稍后重试'}</span>
        </div>
      )}

      {/* Messages */}
      <div className="min-h-0 flex-1 overflow-y-auto scrollbar-thin px-5 py-4 sm:px-8">
        {messages.length === 0 && !streamingResponse && (
          <div className="mx-auto flex min-h-full max-w-3xl flex-col items-center justify-center py-8 text-center">
            <span className="mb-6 flex h-14 w-14 items-center justify-center rounded-2xl border border-primary/10 bg-primary/5 text-primary"><Bot className="h-7 w-7" strokeWidth={1.5} /></span>
            <p className="mb-3 text-sm font-medium tracking-[0.12em] text-muted-foreground">AIDE · 个人助理</p>
            <h2 className="text-[1.75rem] font-semibold tracking-tight sm:text-3xl">{textOnly ? '想从什么话题开始？' : '从今天想记录的事开始'}</h2>
            <p className="mt-3 max-w-md text-base leading-7 text-muted-foreground">{textOnly
              ? '直接提问或接着上次的话题聊。需要读写笔记或待办时，请选择工具助手。'
              : '整理待办、留下灵感，也能回顾就诊与身体状况。'}</p>
            <div className="mt-8 grid w-full gap-3 text-left sm:grid-cols-3">
              {(textOnly ? [
                { title: '拆解计划', text: '帮我把周末的读书计划分成三个步骤', icon: CheckSquare },
                { title: '整理思路', text: '我想准备一次简短的分享，请先问我三个问题', icon: FileText },
                { title: '聊聊近况', text: '今天我想随便聊一聊', icon: MessageCircle },
              ] : [
                { title: '整理待办', text: '帮我整理今天需要完成的事情', icon: CheckSquare },
                { title: '记录灵感', text: '帮我把接下来的想法整理成笔记', icon: FileText },
                { title: '聊聊近况', text: '我想记录一下最近的身体状况', icon: MessageCircle },
              ]).map(({ title, text, icon: Icon }) => <button key={title} onClick={() => setInputText(text)} disabled={!connected} className="surface-card group p-4 text-left transition-colors hover:border-primary/30 disabled:opacity-60">
                <span className="flex items-center justify-between text-primary"><Icon className="h-5 w-5" strokeWidth={1.5} /><ArrowUpRight className="h-4 w-4 text-slate-300 group-hover:text-primary" /></span>
                <span className="mt-3 block text-base font-medium">{title}</span><span className="mt-1 block text-sm leading-6 text-muted-foreground">{text}</span>
              </button>)}
            </div>
          </div>
        )}
        <div className="mx-auto max-w-4xl">

        {messages.map((msg, idx) => {
          if (msg.type === 'system') {
            const last = messages[idx - 1];
            return <div key={msg.id} role="status" className="msg-error mb-4 flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
              <CircleAlert className="size-4 shrink-0" aria-hidden />
              <div className="min-w-36 flex-1">
                <p>{msg.content}</p>
                <p className="mt-1 text-xs">涉及保存或更正时，请先核对记录，以免重复操作。</p>
              </div>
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
          const previous = messages[idx - 1];
          const aboutNotes = /笔记|备忘|待办|记下来|\bnotes?\b|\bto-?dos?\b/iu;
          const unconfirmed = Array.isArray(msg.metadata?.write_receipts) && receipts.length === 0
            && (aboutNotes.test(msg.content) || (previous?.type === 'user' && aboutNotes.test(previous.content)));
          return (
            <div key={msg.id || idx} className={`flex mb-4 msg-enter ${isUser ? 'justify-end' : 'justify-start'}`} style={{ animationDelay: `${Math.min(idx * 30, 300)}ms` }}>
              {!isUser && (
                <div className="w-7 h-7 rounded-lg bg-primary/10 flex items-center justify-center flex-shrink-0 mr-2.5 mt-0.5">
                  <Bot className="w-4 h-4 text-primary" />
                </div>
              )}
              <div className={`min-w-0 ${isUser ? 'max-w-[86%] sm:max-w-[78%]' : 'max-w-[92%] sm:max-w-[85%]'} overflow-hidden px-4 py-3 text-base leading-7 break-words ${
                isUser
                  ? 'msg-user'
                  : 'msg-ai'
              }`}>
                <ChatMarkdown content={msg.content} />
                {msg.content.trim() && <div className="pa-message-actions">
                  {remember && <button onClick={() => remember(msg.content)}>存为记忆</button>}
                  {plan && <button onClick={() => plan(msg.content)}>转成计划</button>}
                </div>}
                {!isUser && receipts.length > 0 && (
                  <div className="mt-3 flex items-center gap-2 border-t pt-2 text-xs text-primary">
                    <CheckCircle2 aria-hidden className="size-4 shrink-0" />
                    <span>系统回执 · {receipts.join('、')}</span>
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
              {isUser && (
                <div className="w-7 h-7 rounded-full bg-primary flex items-center justify-center flex-shrink-0 ml-2.5 mt-0.5">
                  <UserIcon className="w-4 h-4 text-white" />
                </div>
              )}
            </div>
          );
        })}

        {/* Streaming response */}
        {streamingResponse && (
          <div className="flex mb-4 justify-start animate-fade-in">
            <div className="w-7 h-7 rounded-lg bg-primary/10 flex items-center justify-center flex-shrink-0 mr-2.5 mt-0.5">
              <Bot className="w-4 h-4 text-primary" />
            </div>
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
            <div className="w-7 h-7 rounded-lg bg-primary/10 flex items-center justify-center flex-shrink-0 mr-2.5 mt-0.5">
              <Bot className="w-4 h-4 text-primary" />
            </div>
            <div className="max-w-[78%] px-5 py-3 msg-ai">
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="w-4 h-4 animate-spin text-primary" />
                {onStop ? <ReplyStatus /> : '正在恢复会话…'}
              </div>
            </div>
          </div>
        )}
        <div ref={messagesEndRef} />
        </div>
      </div>

      {/* Input area */}
      <div className="shrink-0 px-5 pb-5 pt-3 sm:px-8">
        {textOnly && <div className="mx-auto max-w-4xl">
          <MemoryPicker items={memories} query={inputText} value={selected} change={select} disabled={isLoading} compact />
        </div>}
        <div className="chat-input-container mx-auto max-w-4xl">
          <div className="flex items-end gap-1.5">
            <textarea
              ref={composer}
              aria-label="聊天消息"
              rows={2}
              placeholder={connected ? "输入消息，Enter 发送，Shift + Enter 换行" : "等待聊天服务连接…"}
              className={`min-w-0 flex-1 resize-none bg-transparent px-3 py-2.5 text-base leading-7 outline-none placeholder:text-muted-foreground min-h-[48px] max-h-[144px] ${
                !connected && 'text-muted-foreground/50'
              }`}
              value={inputText}
              onChange={e => setInputText(e.target.value)}
              onKeyDown={handleKeyDown}
              onCompositionStart={() => setIsComposing(true)}
              onCompositionEnd={() => setIsComposing(false)}
              disabled={!connected}
            />
            {onStop ? <Button variant="outline" aria-label="停止生成" onClick={onStop}>停止</Button> : <button
              aria-label="发送消息"
              disabled={!connected || !inputText.trim() || isLoading}
              onClick={handleSend}
              className={`h-10 w-10 flex items-center justify-center rounded-xl transition-all duration-200 flex-shrink-0 ${
                connected && inputText.trim()
                  ? 'bg-primary text-white hover:bg-primary/90'
                  : 'bg-muted text-muted-foreground cursor-not-allowed'
              }`}
            >
              <Send className="w-4 h-4" />
            </button>}
          </div>
        </div>
      </div>

      {/* Conversation List Drawer */}
      <ConversationList
        isOpen={showConversationList}
        onClose={() => setShowConversationList(false)}
        onSelectConversation={(id) => { select([]); onSelectConversation?.(id); setShowConversationList(false); }}
        currentConversationId={conversationId || null}
        userId={user?.user_id ? parseInt(String(user.user_id)) : 1}
        refreshKey={conversationListKey}
      />
    </div>
  );
}
