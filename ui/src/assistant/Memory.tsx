import { useId, useMemo, useState } from 'react';
import { ArrowRight, BookHeart, BookOpen, Brain, ChevronDown, Clock3, Flag, ListFilter, CirclePause, CirclePlay, LockKeyhole, PencilLine, Pin, Plus, Search, Trash2, X } from 'lucide-react';
import type { PlanRequest } from './Planner';
import { Modal } from '../studio/Reader';
import { personalApi, useOperation } from './api';
import { activeRefs, categories, dateTime, rankMemories, routineChoices, suggestedSchedule, type Category, type Memory, type MemoryInput, type MemoryRef } from './domain';

export type MemoryRequest = { kind: 'memory'; initial?: string; category?: Category; source?: 'chat' | 'manual'; current?: Memory; forget?: boolean; onSaved?: () => void };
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
  const [category, setCategory] = useState<Category>(current?.category ?? request.category ?? 'preference');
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

const seeds = [
  { id: 'preference', icon: ListFilter, label: '回答方式', body: '回答时先给出结论和下一步，再说明原因。' },
  { id: 'routine', icon: Clock3, label: '专注时间', body: '工作日晚上七点半有 45 分钟可以专注。' },
  { id: 'goal', icon: Flag, label: '近期目标', body: '这学期想练好英语口语，每周做一次复盘。' },
  { id: 'context', icon: BookOpen, label: '个人背景', body: '我刚开始学习编程，喜欢通过小项目理解概念。' },
] as const;

type LibraryProps = {
  items: Memory[]; now: string; edit: (request: MemoryRequest | PlanRequest) => void; saved: (notice: string) => void;
};

function RoutinePanel({ items, now, edit }: Omit<LibraryProps, 'saved'>) {
  const choices = routineChoices(items, suggestedSchedule(now, ''));
  const [selected, choose] = useState('');
  const pick = choices.find(c => c.memory.key === selected) ?? choices[0];
  return <aside className="pa-tools">
    <section className="pa-card pa-window">
      <h2><Clock3 size={18} />我的专注时段</h2>
      {pick ? <>
        {choices.length > 1 && <select className="pa-field" value={pick.memory.key} aria-label="选择时间偏好" onChange={e => choose(e.target.value)}>
          {choices.map(c => <option value={c.memory.key} key={c.memory.key}>{c.memory.body}</option>)}
        </select>}
        <div className="pa-clock"><strong>{pick.next.clock}</strong><span>开始 · {pick.next.minutes} 分钟</span></div>
        <div className="pa-days" aria-hidden="true">{[...'一二三四五六日'].map((d, i) =>
          <span key={d} data-on={!pick.next.weekdays || i < 5}>{d}</span>)}</div>
        <p>{pick.next.weekdays ? '仅工作日' : '每天'} · 按记忆试排，未说明的项目采用默认值。</p>
        <button className="pa-cite" onClick={() => edit({ kind: 'memory', current: pick.memory })}>
          <span>{pick.memory.body}</span><PencilLine size={14} />
        </button>
        <button className="a-btn" onClick={() => edit({ kind: 'plan', routine: pick.next })}>用这个时段规划<ArrowRight size={15} /></button>
      </> : <>
        <p>记下哪几天有空、几点开始、能用多久。下次做计划就能直接填入。</p>
        <button className="a-btn" onClick={() => edit({ kind: 'memory', category: 'routine', initial: seeds[1].body })}>
          <Plus size={16} />设置时间偏好</button>
      </>}
    </section>
    <section className="pa-card pa-protection">
      <h2><LockKeyhole size={18} />记忆由你管理</h2>
      <p>选用的原文会随消息发给模型。只填入时段不会发送记忆原文。</p>
      <p>停用或忘记可阻止下次选用，之前的对话和笔记仍会保留。</p>
    </section>
  </aside>;
}

export function MemoryLibrary({ items, now, edit, saved }: LibraryProps) {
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
    <div className="pa-between pa-heading pa-library-title">
      <div><h1>长期记忆</h1><p>记住你的偏好、习惯和目标。每次由你选择参考哪些记忆。</p></div>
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
    <div className="pa-library" data-side="true">
      <div className="pa-collection">
        {!items.length ? <div className="pa-card pa-seeds">
          <h2><BookHeart size={19} />你希望 Aide 记住什么？</h2>
          <p>从常说的一句话开始。选个示例，改成你的习惯再保存。</p>
          {seeds.map(({ id, body, label, icon: Icon }) => <button key={id} className="pa-seed" data-tone={id}
            onClick={() => edit({ kind: 'memory', category: id, initial: body })}>
            <span className="pa-stamp"><Icon size={19} /></span>
            <span><strong>{label}</strong><small>{body}</small></span><ArrowRight size={16} />
          </button>)}
        </div> : !filtered.length ? <div className="pa-card pa-center">
          <Search size={22} /><h2>没有匹配的记忆</h2>
          <button className="a-btn" onClick={() => { setFilter('all'); setText(''); }}>查看全部</button>
        </div> :
      <div className="pa-grid-memory" data-single={filtered.length === 1}>{filtered.map(m => <article className="pa-card pa-memory" key={m.key} data-on={m.enabled}>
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
      </div>
      <RoutinePanel items={items} edit={edit} now={now} />
    </div>
  </>;
}
