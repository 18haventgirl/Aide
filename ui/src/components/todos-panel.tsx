import { useCallback, useEffect, useState } from 'react';
import { BarChart3, CalendarClock, CheckCircle2, Circle, ListChecks, PencilLine, Plus, Trash2 } from 'lucide-react';
import { useOperation } from '../assistant/api';
import { Modal } from '../studio/Reader';
import { RecordList } from './record-layout';
import { PER_PAGE, saveRecord, useRecordPage } from '../hooks/useRecordPage';
import type { PersonDataFilter, Todo, TodoStatsResponse } from '../lib/types';
import { todoAPI } from '../services/apiService';

const priorities = { high: '高', medium: '中', low: '低' };
const empty = { title: '', description: '', priority: 'medium' as Todo['priority'], due: '' };
const wall = (time: string | null) => time ? time.slice(0, 16).replace('T', ' ') : '未设截止时间';
const due = (t: Todo) => t.is_overdue && !t.completed;
type Props = { userId: number; changed: () => void };
type Choice = 'all' | 'pending' | 'done' | 'late' | 'onTime';
const choices: Record<Choice, PersonDataFilter> = {
  all: {}, pending: { completed: false }, done: { completed: true }, late: { overdue: true }, onTime: { overdue: false },
};

export function TodosPanel({ userId, changed }: Props) {
  const uid = String(userId);
  const [choice, filter] = useState<Choice>('all');
  const [priority, byPriority] = useState<Todo['priority']>();
  const [stats, setStats] = useState<TodoStatsResponse['data']>();
  const [expanded, expand] = useState(false);
  const [open, setOpen] = useState<'show' | 'form' | 'delete'>();
  const [todo, current] = useState<Todo>();
  const [fields, edit] = useState(empty);
  const op = useOperation();
  const load = useCallback(async (offset: number) => {
    const r = await todoAPI.getTodos(uid, { ...choices[choice], priority, limit: PER_PAGE + 1, offset });
    if (!Array.isArray(r.data)) throw new Error('暂时无法读取待办，请重试。');
    return r.data.filter(t => String(t.user_id) === uid);
  }, [uid, choice, priority]);
  const list = useRecordPage(load);
  const filtered = !!priority || choice !== 'all';
  useEffect(() => {
    let active = true;
    todoAPI.getStats(uid).then(r => { if (active) setStats(r.data?.data); }).catch(() => { if (active) setStats(undefined); });
    return () => { active = false; };
  }, [uid, list.revision]);

  function reset() { byPriority(undefined); filter('all'); list.select(0); }
  function begin(t?: Todo) {
    current(t); op.setError('');
    edit(t ? { title: t.title, description: t.description || '', priority: t.priority, due: t.due_date?.slice(0, 16) ?? '' } : empty);
    setOpen('form');
  }
  function view(id: number) {
    void op.run('load', async signal => {
      const { data } = await todoAPI.getTodo(uid, String(id));
      if (signal.aborted) return;
      if (!data || String(data.user_id) !== uid) throw new Error('待办已变动，请刷新。');
      current(data); setOpen('show');
    });
  }
  function close() { if (!op.busy) { setOpen(undefined); current(undefined); op.setError(''); } }
  function sync() { changed(); list.refresh(); }
  function submit() {
    void op.run('save', async signal => {
      const { title, description, priority, due } = fields;
      const value = { title: title.trim(), description, priority };
      if (open === 'delete' && todo) await saveRecord(todoAPI.deleteTodo(uid, String(todo.id)));
      else if (todo) {
        // A title-only edit must not round seconds, shift a plan's deadline or overwrite a concurrent reschedule.
        const keepTime = due === (todo.due_date?.slice(0, 16) ?? '');
        await saveRecord(todoAPI.updateTodo(uid, String(todo.id), { ...value, ...(keepTime ? {} : { due_date: due || null }) }));
      } else await saveRecord(todoAPI.createTodo(uid, { ...value, due_date: due || undefined }));
      if (signal.aborted) return;
      if (!todo) reset();
      setOpen(undefined); current(undefined); edit(empty); sync();
    });
  }
  function toggle(t: Todo) {
    void op.run('toggle', async signal => {
      if (t.completed) await saveRecord(todoAPI.uncompleteTodo(uid, String(t.id)));
      else await saveRecord(todoAPI.completeTodo(uid, String(t.id)));
      if (!signal.aborted) sync();
    });
  }
  const message = op.error && <div className="pa-warn" role="alert">{op.error}</div>;
  const pending = !!op.busy;
  return <>
    <div className="pa-record-bar">
      <select className="pa-field" aria-label="待办状态筛选" value={choice} onChange={e => { filter(e.target.value as Choice); list.select(0); }}>
        <option value="all">全部待办</option><option value="pending">未完成</option><option value="done">已完成</option>
        <option value="late">已逾期</option><option value="onTime">未逾期</option>
      </select>
      <select className="pa-field" aria-label="待办优先级筛选" value={priority || ''}
        onChange={e => { byPriority((e.target.value || undefined) as Todo['priority'] | undefined); list.select(0); }}>
        <option value="">所有优先级</option>
        {Object.entries(priorities).map(([k, name]) => <option key={k} value={k}>{name}优先级</option>)}
      </select>
      <button className="pa-plain" aria-expanded={expanded} onClick={() => expand(!expanded)}><BarChart3 size={16} />统计</button>
      <button className="a-btn a-primary" onClick={() => begin()} disabled={pending}><Plus size={16} />新建待办</button>
    </div>
    {expanded && (stats ? <div className="pa-card pa-totals">
      {([['总计', stats.total], ['未完成', stats.pending], ['已完成', stats.completed], ['已逾期', stats.overdue]] as const)
        .map(([key, count]) => <span key={key}>{key}<strong>{count}</strong></span>)}
    </div> : <p className="pa-help">暂时无法获取统计。</p>)}
    {!open && message}
    <RecordList state={list} empty={<>
      <span className="pa-stamp"><ListChecks size={24} /></span>
      <h2>{filtered ? '没有符合条件的待办' : '还没有待办'}</h2>
      {filtered ? <button className="a-btn" onClick={reset}>清空筛选</button> : <p>可以新建一项待办，也可以在「行动计划」中一次安排多步。</p>}
    </>}>
      <ul className="pa-card pa-task-list">{list.items.map(t => <li key={t.id} data-complete={t.completed}>
        <button className="a-icon" disabled={pending} onClick={() => toggle(t)}
          aria-label={(t.completed ? '重新打开 ' : '完成待办 ') + t.title}>
          {t.completed ? <CheckCircle2 size={21} /> : <Circle size={21} />}</button>
        <button className="pa-task-open" onClick={() => view(t.id)} disabled={pending}>
          <span><strong>{t.title}</strong>{t.description && <small>{t.description}</small>}</span>
          <span className="pa-row">
            <small className="pa-due" data-late={due(t)}><CalendarClock size={15} />{due(t) && '已逾期 · '}{wall(t.due_date)}</small>
            <span className="pa-tag" data-tone={t.priority === 'high' ? 'late' : t.priority === 'low' ? 'routine' : 'normal'}>{priorities[t.priority]}优先级</span>
          </span>
        </button>
      </li>)}</ul>
      <p className="pa-help">时间按北京时间显示。在这里调整状态，也会更新对应计划。</p>
    </RecordList>
    {open === 'show' && todo && <Modal title="查看待办" close={close}
      footer={<><button className="pa-plain pa-remove" onClick={() => setOpen('delete')}><Trash2 size={15} />删除待办</button>
        <button className="a-btn" onClick={close}>返回列表</button>
        <button className="a-btn a-primary" onClick={() => begin(todo)}><PencilLine size={16} />编辑待办</button></>}>
      <div className="pa-form pa-full-record"><h3>{todo.title}</h3>
        <p className="pa-meta">{todo.completed ? '已完成' : due(todo) ? '已逾期' : '待完成'} · {priorities[todo.priority]}优先级 · {wall(todo.due_date)}</p>
        <div>{todo.description || '没有补充说明'}</div></div>
    </Modal>}
    {open === 'form' && <Modal title={todo ? '编辑待办' : '新建待办'} close={close} footer={<>
      <button className="a-btn" disabled={pending} onClick={close}>取消</button>
      <button className="a-btn a-primary" onClick={submit} disabled={pending || !fields.title.trim()}>{pending ? '保存中…' : '保存待办'}</button></>}>
      <fieldset className="pa-form" disabled={pending}>
        <label className="pa-label">待办标题<input className="pa-field" maxLength={200} value={fields.title} placeholder="接下来要做什么？"
          onChange={e => edit({ ...fields, title: e.target.value })} /></label>
        <label className="pa-label">补充说明<textarea className="pa-field" rows={3} maxLength={1000} value={fields.description}
          onChange={e => edit({ ...fields, description: e.target.value })} /></label>
        <div className="pa-entry-fields"><label className="pa-label">优先级<select className="pa-field" value={fields.priority}
          onChange={e => edit({ ...fields, priority: e.target.value as Todo['priority'] })}>
          {Object.entries(priorities).map(([k, name]) => <option key={k} value={k}>{name}</option>)}
        </select></label>
          <label className="pa-label">截止时间（北京时间）<input type="datetime-local" className="pa-field" value={fields.due}
            onChange={e => edit({ ...fields, due: e.target.value })} /></label></div>
        {message}
      </fieldset>
    </Modal>}
    {open === 'delete' && todo && <Modal title="删除待办？" close={close} footer={<>
      <button className="a-btn" disabled={pending} onClick={close}>取消</button>
      <button className="a-btn pa-danger" disabled={pending} onClick={submit}>确认删除待办</button></>}>
      <div className="pa-form"><blockquote>{todo.title}</blockquote><p>删除后无法恢复。所属计划里对应的步骤也会标为已移除。</p>{message}</div>
    </Modal>}
  </>;
}
