import { useId, useMemo, useState } from 'react';
import { ArrowRight, BookHeart, Brain, Check, ChevronDown, CirclePause, CirclePlay, LockKeyhole, PencilLine, Pin, Plus, Search, Trash2, X } from 'lucide-react';
import { Modal } from '../studio/Reader';
import { personalApi, useOperation } from './api';
import { activeRefs, categories, dateTime, rankMemories, type Category, type Memory, type MemoryInput, type MemoryRef } from './domain';

export type MemoryRequest = { kind: 'memory'; initial?: string; source?: 'chat' | 'manual'; current?: Memory; forget?: boolean; onSaved?: () => void };
const labels = Object.keys(categories) as Category[];
const refOf = (m: Memory) => ({ key: m.key, version: m.version });

export function MemoryPicker({ items, query, value, change, disabled, compact }: {
  items: Memory[]; query: string; value: MemoryRef[]; change: (selected: MemoryRef[]) => void; disabled?: boolean; compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState('');
  const id = useId();
  const ranked = useMemo(() => rankMemories(items, query), [items, query]);
  const usable = activeRefs(items, value);
  const checked = (memory: Memory) => usable.some(ref => ref.key === memory.key);
  const suggested = ranked.filter(r => r.score > 0).slice(0, 3);
  const results = ranked.filter(r => r.memory.body.toLowerCase().includes(filter.trim().toLowerCase()));
  const select = (m: Memory) => change(checked(m) ? usable.filter(ref => ref.key !== m.key) : [...usable, refOf(m)]);
  if (!ranked.length && !value.length) return null;
  return <div className={`pa-pick${compact ? ' pa-pick-small' : ''}`}>
    <div className="pa-row">
      <button type="button" className="pa-plain" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
        <Brain size={16} />{usable.length ? `本次记忆 · ${usable.length}/4` : '选择记忆'}<ChevronDown size={14} />
      </button>
      {!open && !usable.length && suggested.length > 0 && <span className="pa-faint">有 {suggested.length} 条建议</span>}
      {usable.length > 0 && <button className="pa-plain" type="button" disabled={disabled} onClick={() => change([])}>清空选择</button>}
    </div>
    {usable.length !== value.length && <p role="alert" className="pa-warn">已排除变动或停用的记忆，请重新选择。</p>}
    {open ? <div id={id} className="pa-options">
      <div className="pa-between">
        <span>本次发送会附上勾选的原文，最多 4 条。</span>
        {suggested.length > 0 && <button className="pa-plain" type="button" disabled={disabled}
          onClick={() => change(suggested.map(r => refOf(r.memory)))}>选用建议</button>}
      </div>
      {ranked.length > 5 && <input className="pa-field" type="search" aria-label="筛选可用记忆" placeholder="查找记忆" value={filter} onChange={e => setFilter(e.target.value)} />}
      <div className="pa-choices">
        {results.map(({ memory: m, score }) => <label key={m.key}>
          <input type="checkbox" checked={checked(m)} onChange={() => select(m)} disabled={disabled || !checked(m) && usable.length >= 4} />
          <span>{m.body}{score > 1 && <small>相关</small>}{m.pinned && <small>置顶</small>}</span>
        </label>)}
        {!results.length && <p>没有找到匹配的记忆</p>}
      </div>
    </div> : usable.length > 0 && <div className="pa-picked">{ranked.filter(r => checked(r.memory)).map(({ memory: m }) =>
      <button key={m.key} type="button" disabled={disabled} onClick={() => select(m)} aria-label={'移除记忆 ' + m.body} title={m.body}>
        <span>{m.body}</span><X size={13} />
      </button>)}</div>}
  </div>;
}

export function MemoryEditor({ request, close, saved }: {
  request: MemoryRequest; close: () => void; saved: (notice: string) => void;
}) {
  const { current, forget, initial, source } = request;
  const [body, setBody] = useState(current?.body ?? initial ?? '');
  const [category, setCategory] = useState<Category>(current?.category ?? 'preference');
  const [pinned, setPinned] = useState(current?.pinned ?? false);
  const [enabled, setEnabled] = useState(current?.enabled ?? true);
  const { busy, run, error } = useOperation();
  const valid = !!body.trim() && body.trim().length <= 360;
  const submit = () => run('saving', async () => {
    if (forget && current) {
      await personalApi.forget(current);
      saved('已从长期记忆中删除。');
    } else {
      const input: MemoryInput = { body: body.trim(), category, pinned, enabled, source: current?.source ?? source ?? 'manual' };
      await personalApi.remember(input, current);
      request.onSaved?.();
      saved(current ? '已更新这条记忆。' : '已存入长期记忆，可在下一次对话或起草时选用。');
    }
  });
  return <Modal title={forget ? '忘记这条记忆？' : current ? '编辑记忆' : '添加长期记忆'} close={() => { if (!busy) close(); }}
    subtitle={forget ? '删除后无法撤销' : '只留下你希望 Aide 在以后帮忙时参考的信息。'}
    footer={<><button className="a-btn" onClick={close} disabled={!!busy}>取消</button>
      <button className={forget ? 'a-btn pa-danger' : 'a-btn a-primary'} onClick={submit} disabled={!!busy || !valid}>
        {busy ? '处理中…' : forget ? '确认忘记' : '保存记忆'}
      </button></>}>
    <div className="pa-form">
      {forget ? <><blockquote>{body}</blockquote><p>以后不能再选用这条记忆。此前的对话、笔记和已经发给模型的内容会保留。</p></> :
        <>
          <div className="pa-row">{labels.map(key => <button type="button" className="pa-chip" key={key}
            aria-pressed={key === category} onClick={() => setCategory(key)}>{categories[key]}</button>)}</div>
          <label className="pa-label">记忆内容
            <textarea className="pa-field" rows={4} value={body} onChange={e => setBody(e.target.value)}
              placeholder="例如，我喜欢先看结论，再看具体步骤。" />
            <span className={body.trim().length > 360 ? 'pa-warn' : 'pa-faint'}>{body.trim().length > 360 ? '请精简到 360 字以内 · ' : ''}{body.trim().length} / 360</span>
          </label>
          <label className="pa-check"><input type="checkbox" checked={pinned} onChange={e => setPinned(e.target.checked)} />置顶，让它更容易被找到</label>
          <label className="pa-check"><input type="checkbox" checked={enabled} onChange={e => setEnabled(e.target.checked)} />允许在纯对话和 AI 起草时选用</label>
          <p className="pa-help"><LockKeyhole size={15} />保存到当前账号。只有你勾选后，相关内容才会随请求发给模型。请勿保存密码、密钥等敏感信息。</p>
        </>}
      {error && <p role="alert" className="pa-warn">{error}</p>}
    </div>
  </Modal>;
}

export function MemoryLibrary({ items, now, edit, saved }: {
  items: Memory[]; now: string; edit: (request: MemoryRequest) => void; saved: (notice: string) => void;
}) {
  const [filter, setFilter] = useState<Category | 'all' | 'paused'>('all');
  const [text, setText] = useState('');
  const { run, busy, error } = useOperation();
  const filtered = items.filter(m => (filter === 'all' || (filter === 'paused' ? !m.enabled : m.category === filter))
    && m.body.toLowerCase().includes(text.trim().toLowerCase()));
  function toggle(m: Memory, prop: 'enabled' | 'pinned') {
    const { body, category, pinned, enabled, source } = m;
    void run(m.key, async () => {
      await personalApi.remember({ body, category, pinned, enabled, source, [prop]: !m[prop] }, m);
      saved(prop === 'enabled' ? enabled ? '已停用，之后无法选用这条记忆。' : '已恢复这条记忆。' : pinned ? '已取消置顶。' : '已置顶。');
    });
  }
  return <>
    <div className="pa-between pa-heading">
      <div><h1>长期记忆</h1><p>跨会话保留的偏好、习惯和目标。由你决定每次让 Aide 参考哪些内容。</p></div>
      <button className="a-btn a-primary" onClick={() => edit({ kind: 'memory' })}><Plus size={17} />添加记忆</button>
    </div>
    {items.length > 0 && <div className="pa-between pa-filters">
      <div className="pa-row">
        {(['all', ...labels, 'paused'] as const).map(k => <button className="pa-chip" key={k} aria-pressed={filter === k} onClick={() => setFilter(k)}>
          {k === 'all' ? `全部 ${items.length}` : k === 'paused' ? '已停用' : categories[k]}</button>)}
      </div>
      <label className="pa-search"><Search size={17} /><input value={text} onChange={e => setText(e.target.value)} aria-label="搜索记忆" type="search" placeholder="搜索记忆" /></label>
    </div>}
    {error && <p className="pa-warn" role="alert">{error}</p>}
    {!items.length ? <div className="pa-card pa-center">
      <BookHeart size={30} /><h2>先告诉 Aide 一件关于你的事</h2>
      <p>写一条经常需要重复交代的偏好，下一次就可以直接选用。</p>
      {['我希望先看到结论和下一步，再看背景。', '工作日晚上七点后有 45 分钟可以专注。'].map(s => <button key={s}
        className="pa-sample" onClick={() => edit({ kind: 'memory', initial: s })}>{s}<ArrowRight size={16} /></button>)}
    </div> : !filtered.length ? <p className="pa-card">没有匹配的记忆，请换个关键词或分类。</p> :
      <div className="pa-grid-memory">{filtered.map(m => <article className="pa-card pa-memory" key={m.key} data-on={m.enabled}>
        <div className="pa-between">
          <div className="pa-row"><span className="pa-tag" data-tone={m.category}>{categories[m.category]}</span>
            {!m.enabled && <span className="pa-faint">已停用</span>}{m.pinned && <span className="pa-faint">已置顶</span>}</div>
          <button className="a-icon" aria-label={m.pinned ? '取消置顶' : '置顶'} aria-pressed={m.pinned} onClick={() => toggle(m, 'pinned')} disabled={!!busy}>
            <Pin size={17} fill={m.pinned ? 'currentColor' : 'none'} /></button>
        </div>
        <p>{m.body}</p>
        <small>{m.source === 'chat' ? '来自对话' : '手动添加'} · {dateTime(m.changed, now)}</small>
        <div className="pa-row pa-divide">
          <button className="pa-plain" onClick={() => edit({ kind: 'memory', current: m })}><PencilLine size={15} />编辑</button>
          <button className="pa-plain" disabled={!!busy} onClick={() => toggle(m, 'enabled')}>
            {m.enabled ? <><CirclePause size={15} />停用</> : <><CirclePlay size={15} />恢复</>}</button>
          <button className="pa-plain pa-push" onClick={() => edit({ kind: 'memory', current: m, forget: true })}><Trash2 size={15} />忘记</button>
        </div>
      </article>)}</div>}
    {items.length > 0 && <p className="pa-help"><Check size={16} />置顶只影响排序。停用或忘记会阻止下一次引用，已发送的历史记录仍会保留。</p>}
  </>;
}
