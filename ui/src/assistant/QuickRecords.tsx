import { useEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, CheckCircle2, ChevronDown, Circle, Clock, FileText, Search, ShieldCheck, Sparkles, Undo2 } from 'lucide-react';
import { apiClient } from '../services/apiService';
import { toApiError } from '../lib/api-errors';
import { Modal } from '../studio/Reader';
import { personalApi, useOperation } from './api';
import type { ModelTarget } from '../studio/Navigation';
import { dateTime, keyFor } from './domain';
import { draftFrom, type Entry, type EntryKind, type Priority, type QuickAction, type RecordScope, type RecordPeriod, type SavedEntry } from './recordActions';

type Props = {
  action: QuickAction;
  now?: string;
  target?: ModelTarget;
  close: () => void;
  saved: (item: SavedEntry) => void;
  records: (tab: 'notes' | 'todos') => void;
};

const tabs = { all: '全部', note: '笔记', todo: '待办', pending: '未完成', done: '已完成' } as const;
const periods = { any: '全部时间', finished_today: '今天完成', finished_yesterday: '昨天完成',
  today: '今天到期', tomorrow: '明天到期', overdue: '已逾期' } as const;
const byDue: RecordPeriod[] = ['any', 'today', 'tomorrow', 'overdue'];
const byCompletion: RecordPeriod[] = ['any', 'finished_today', 'finished_yesterday', 'today', 'tomorrow'];
const priorities = { high: '高', medium: '中', low: '低' } as const;
const listFor = (kind: EntryKind) => kind === 'note' ? 'notes' : 'todos';
const url = '/api/assistant/captures/';

async function searchEntries(phrase: string, kind: RecordScope, period: RecordPeriod, offset: number, signal: AbortSignal) {
  return (await apiClient.post<{ items: SavedEntry[]; more: boolean }>(
    '/api/assistant/records/search', { kind, phrase: phrase.trim(), period, offset }, { signal, inlineError: true })).data;
}

function AccountBoundary() {
  return <p className="pa-direct-hint"><ShieldCheck size={15} />仅操作当前账号的记录，不发送给模型。</p>;
}

function EntryIcon({ item }: { item: SavedEntry }) {
  const Icon = item.kind === 'note' ? FileText : item.completed ? CheckCircle2 : Circle;
  return <span className="pa-entry-icon" data-note={item.kind === 'note'}><Icon size={17} /></span>;
}

function entryCaption(item: SavedEntry, now?: string) {
  if (item.kind === 'note') return '笔记';
  const status = item.completed_at ? dateTime(item.completed_at, now) + ' 完成' : item.completed ? '已完成' : '待办';
  return [status, item.due_at && dateTime(item.due_at, now) + (item.completed ? ' 到期' : ''),
    item.priority && priorities[item.priority] + '优先级'].filter(Boolean).join(' · ');
}

type Lookup = Extract<QuickAction, { kind: 'search' }>;

export function LatestMatches({ action, now, open, loaded }: { action: Lookup; now?: string; open: (focus: string) => void; loaded: () => void }) {
  const [items, set] = useState<SavedEntry[]>([]);
  const { phrase = '', scope = 'all', period = 'any' } = action;
  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    void searchEntries(phrase, scope, period, 0, signal).then(result => {
      if (!signal.aborted) set(result.items.slice(0, 3));
    }).catch(() => { /* The full search view handles retries and displays the error. */ });
    return () => controller.abort();
  }, [phrase, scope, period]);
  useEffect(() => { if (items.length) loaded(); }, [items, loaded]);
  if (!items.length) return null;
  return <div className="pa-latest-matches" role="group" aria-label="匹配的记录">
    {items.map(item => <button key={item.kind + item.id} onClick={() => open(item.kind + item.id)}>
      <EntryIcon item={item} />
      <span><strong>{item.title}</strong><small>{entryCaption(item, now)}</small></span>
      <ArrowRight size={14} aria-hidden />
    </button>)}
  </div>;
}

function FinishTask({ item, done }: { item: SavedEntry; done: (item: SavedEntry) => void }) {
  const { busy, run, error } = useOperation();
  const stamp = item.task_stamp;
  if (item.kind !== 'todo' || item.completed || !stamp) return null;
  return <div className="pa-record-task">
    <button className="pa-plain" disabled={!!busy} onClick={() => void run('finish', async () => {
      await personalApi.complete({ id: item.id, task_stamp: stamp });
      done({ ...item, completed: true, task_stamp: null });
    })}><Check size={15} />{busy ? '正在标记…' : '标为完成'}</button>
    {error && <p className="pa-warn" role="alert">{error}</p>}
  </div>;
}

function FindRecords({ action, records, close, now, saved }: Props & { action: Extract<QuickAction, { kind: 'search' }> }) {
  const [phrase, setPhrase] = useState(action.phrase?.slice(0, 120) ?? '');
  const [scope, filter] = useState<RecordScope>(action.scope ?? 'all');
  const [period, selectPeriod] = useState<RecordPeriod>(action.period ?? 'any');
  const tasks = scope === 'todo' || scope === 'pending' || scope === 'done';
  const [notice, announce] = useState('');
  const [offset, page] = useState(0);
  const [rows, change] = useState<SavedEntry[]>([]);
  const [more, next] = useState(false);
  const [loading, load] = useState(true);
  const [error, fail] = useState('');
  const [revision, retry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    load(true); fail(''); next(false);
    const timer = setTimeout(() => {
      void searchEntries(phrase, scope, period, offset, signal).then(result => {
        if (!signal.aborted) { change(result.items); next(result.more); }
      }).catch(err => {
        if (!signal.aborted) fail(toApiError(err).message);
      }).finally(() => { if (!signal.aborted) load(false); });
    }, phrase ? 220 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [phrase, scope, period, offset, revision]);
  function finish(item: SavedEntry) {
    saved(item);
    announce('已完成「' + item.title + '」');
    if (offset && rows.length === 1 && !more && (scope === 'pending' || period === 'overdue')) page(offset - 12);
    else retry(n => n + 1);
  }
  return <Modal title="查找我的记录" close={close} footer={<>
    <button className="pa-plain" onClick={() => records(tasks ? 'todos' : 'notes')}>前往我的记录<ArrowRight size={15} /></button>
    <button className="a-btn" onClick={close}>返回对话</button>
  </>}>
    <div className="pa-form pa-record-find">
      <label className="pa-direct-search"><Search size={17} />
        <input type="search" maxLength={120} className="pa-field" value={phrase} aria-label="搜索笔记和待办"
          placeholder="搜索标题或正文" onChange={e => { page(0); setPhrase(e.target.value); }} /></label>
      <div className="pa-scopes" role="group" aria-label="筛选记录">
        {(Object.keys(tabs) as RecordScope[]).map(kind => <button key={kind} aria-pressed={scope === kind}
          onClick={() => { page(0); filter(kind); selectPeriod('any'); announce(''); }}>{tabs[kind]}</button>)}
      </div>
      {tasks && <div className="pa-scopes pa-periods" role="group" aria-label={scope === 'done' ? '按完成或截止时间筛选' : '按截止时间筛选'}>
        {(scope === 'done' ? byCompletion : byDue).map(key => <button key={key} aria-pressed={period === key}
          onClick={() => { page(0); selectPeriod(key); announce(''); }}>{periods[key]}</button>)}
      </div>}
      {notice && <p role="status" className="pa-direct-hint"><CheckCircle2 size={15} />{notice}</p>}
      {loading ? <p className="pa-help" role="status">查找中…</p> : error ?
        <div role="alert" className="pa-warn">{error} <button className="pa-plain" onClick={() => retry(n => n + 1)}>重试</button></div> :
        !rows.length ? <p className="pa-help" role="status">没有找到相关记录。可以更换关键词或筛选条件。</p> :
        <div className="pa-direct-list">{rows.map(item =>
          <details key={item.kind + item.id} open={action.focus === item.kind + item.id || undefined}>
            <summary><EntryIcon item={item} />
              <span><strong>{item.title}</strong><small>{entryCaption(item, now)}</small></span>
              <ChevronDown size={16} /></summary>
            <div>{item.body || '暂无补充内容'}{item.clipped && '…（完整正文请在「我的记录」查看）'}</div>
            <FinishTask item={item} done={finish} />
          </details>)}</div>}
      {(more || offset > 0) && <div className="pa-between">
        <button className="pa-plain" disabled={loading || !offset} onClick={() => page(Math.max(0, offset - 12))}><ArrowLeft size={15} />上一页</button>
        <small>第 {offset / 12 + 1} 页</small>
        <button className="pa-plain" disabled={loading || !more} onClick={() => page(offset + rows.length)}>下一页<ArrowRight size={15} /></button>
      </div>}
      <AccountBoundary />
    </div>
  </Modal>;
}

function ReadEntry({ item: initial, close, records, now, created = false, saved }: Omit<Props, 'action'> & { item: SavedEntry; created?: boolean }) {
  const [item, change] = useState(initial);
  return <Modal title={created ? tabs[item.kind] + '已保存' : '核对记录'} close={close} footer={<>
    <button className="a-btn" onClick={() => records(listFor(item.kind))}>前往我的记录</button>
    <button className="a-btn a-primary" onClick={close}>返回对话</button></>}>
    <div className="pa-form pa-full-record">
      <h3>{item.title}</h3>
      <p className="pa-meta">{entryCaption(item, now)}</p>
      {item.body && <div>{item.body}</div>}
      <FinishTask item={item} done={value => { change(value); saved(value); }} />
      {created && <p role="status" className="pa-direct-hint"><CheckCircle2 size={15} />已写入「我的记录」，可随时查阅和编辑。</p>}
    </div>
  </Modal>;
}

function Receipt({ action, ...props }: Props & { action: Extract<QuickAction, { kind: 'receipt' }> }) {
  const [entry, set] = useState<SavedEntry>();
  const [error, fail] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    void apiClient.get<SavedEntry>(url + action.key, { signal, inlineError: true }).then(res => {
      if (!signal.aborted) set(res.data);
    }).catch(err => { if (!signal.aborted) fail(toApiError(err).message); });
    return () => controller.abort();
  }, [action.key]);
  return entry ? <ReadEntry {...props} item={entry} /> :
    <Modal title="核对记录" close={props.close}><p className="pa-help" role="status">{error || '读取记录中…'}</p></Modal>;
}

function CaptureEntry({ action, now, close, saved, records, target }: Props & { action: Extract<QuickAction, { text: string }> }) {
  const { kind } = action;
  const todo = kind === 'todo';
  const [key] = useState(() => action.requestKey || keyFor());
  const [draft, update] = useState<Entry>(() => draftFrom(kind, action.text, now));
  const [result, show] = useState<SavedEntry>();
  const [original, restore] = useState<Pick<Entry, 'title' | 'body'>>();
  const { busy, error, run, stop, setError } = useOperation();
  const source = draft.title.trim() === draft.body.trim() ? draft.body.trim() :
    [draft.title.trim(), draft.body.trim()].filter(Boolean).join('\n');
  const arranging = busy === 'arrange';
  function arrange() {
    if (!target || !source || source.length > 10000 || busy) return;
    void run('arrange', async signal => {
      const proposal = await personalApi.arrange(kind, source, target.revision, signal);
      if (signal.aborted) return;
      restore({ title: draft.title, body: draft.body });
      update({ ...draft, title: proposal.title, body: proposal.body });
    });
  }
  const disabled = !!busy || !draft.title.trim() || draft.title.length > 200 || draft.body.length > 10000;
  function edit(change: Partial<Entry>) { setError(''); update({ ...draft, ...change }); }
  function submit() {
    if (disabled) return;
    void run('saving', async () => {
      const res = await apiClient.put<SavedEntry>(url + key, draft, { inlineError: true });
      show(res.data); saved(res.data);
    });
  }
  if (result) return <ReadEntry item={result} saved={saved} created now={now} close={close} records={records} />;
  return <Modal title={todo ? '添加待办' : '记一条笔记'} subtitle="确认内容后，保存到「我的记录」。" close={() => { if (arranging) stop(); else if (!busy) close(); }} footer={<>
    {arranging ? <button className="a-btn" onClick={stop}>停止整理</button> :
      <button className="a-btn" onClick={close} disabled={!!busy}>取消</button>}
    <button className="a-btn a-primary" disabled={disabled} onClick={submit}><Check size={16} />{busy === 'saving' ? '正在保存…' : todo ? '确认添加' : '确认保存'}</button>
  </>}>
    <fieldset className="pa-form" disabled={!!busy}>
      <label className="pa-label">{todo ? '待办标题' : '笔记标题'}
        <input value={draft.title} maxLength={200} className="pa-field" placeholder={todo ? '要完成什么？' : '给笔记起个名字'}
          onChange={e => edit({ title: e.target.value })} /></label>
      <label className="pa-label">{todo ? '补充说明' : '正文'}
        <textarea rows={todo ? 3 : 6} className="pa-field" placeholder={todo ? '补充要点或验收标准（可选）' : '记下你的想法…'}
          value={draft.body} onChange={e => edit({ body: e.target.value })} /></label>
      {draft.body.length > 10000 && <p className="pa-warn" role="alert">正文超出 {draft.body.length - 10000} 个字符，请缩短后再保存。</p>}
      {todo && <>
        <div className="pa-entry-fields">
          <label className="pa-label">截止时间（北京时间）<input type="datetime-local" className="pa-field" value={draft.due_at || ''}
            onChange={e => edit({ due_at: e.target.value || null })} /></label>
          <label className="pa-label">优先级<select className="pa-field" value={draft.priority || 'medium'}
            onChange={e => edit({ priority: e.target.value as Priority })}>
            {(Object.keys(priorities) as Priority[]).map(level => <option key={level} value={level}>{priorities[level]}优先级</option>)}
          </select></label>
        </div>
        {draft.due_at && <p className="pa-direct-hint"><Clock size={15} />{dateTime(draft.due_at, now)} 到期{now && draft.due_at < now ? '，已早于当前时间' : ''}。
          <button className="pa-plain" onClick={() => edit({ due_at: null })}>清除时间</button></p>}
      </>}
      {target ? <div className="pa-arrange">
        <div className="pa-direct-hint">
          <Sparkles size={16} />
          <span role="status">{arranging ? '正在整理，原文已保留…' : original ? '已整理，请核对后再保存。' : '想把零散的想法理清楚？'}</span>
          {original ? <button type="button" className="pa-plain" onClick={() => { edit(original); restore(undefined); }}>
            <Undo2 size={14} />恢复原文</button> :
            <button type="button" className="pa-plain" disabled={!source || source.length > 10000} onClick={arrange}>AI 整理</button>}
        </div>
        <small>{source.length > 10000 ? '标题与正文合计超过 10000 字，缩短后可整理。' :
          '仅点击「AI 整理」时，标题和正文会发至 ' + target.origin + '。保存无需模型。'}</small>
      </div> : <AccountBoundary />}
      {error && <p className="pa-warn" role="alert">{error}</p>}
    </fieldset>
  </Modal>;
}

export function QuickRecords(props: Props) {
  const action = props.action;
  if (action.kind === 'search') return <FindRecords {...props} action={action} />;
  if (action.kind === 'receipt') return <Receipt {...props} action={action} />;
  return <CaptureEntry {...props} action={action} />;
}
