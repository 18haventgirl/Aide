import { useEffect, useState } from 'react';
import { toApiError } from '../lib/api-errors';
import { ArrowLeft, ArrowRight, Bell, BellOff, CalendarClock, CalendarDays, Check, ChevronRight, Circle, CircleCheck, Clock3, ExternalLink, FilePenLine, FileText, History, ListChecks, Plus, RotateCcw, Search, Sparkles, Trash2, Undo2 } from 'lucide-react';
import type { ModelTarget } from '../studio/Navigation';
import { Modal } from '../studio/Reader';
import { personalApi, useOperation } from './api';
import { calendarItems } from './calendar';
import { activeRefs, dateTime, examples, interval, stepInput, type Manage, type Memory, type MemoryRef, type Plan, type Step } from './domain';
import { Destination, Generating, type PlanRequest } from './Planner';
import { MemoryPicker, type MemoryRequest } from './Memory';

export type Request = PlanRequest | MemoryRequest | { kind: 'delivery' | 'note'; plan: Plan; step: Step } |
  { kind: 'calendar'; plan: Plan; now: string } |
  { kind: 'confirm'; plan: Plan; action: 'delete' | 'undo' };

export type Actions = {
  edit: (request: Request) => void; view: (key?: string) => void; records: (tab?: 'notes' | 'todos') => void; busy: boolean;
  complete: (plan: Plan, step: Step) => void; quiet: (plan: Plan, op: 'snooze' | 'resume') => void;
};
const states = { active: '进行中', draft: '草稿', closed: '已结束' } as const;
const labels: Record<string, string> = {
  draft: '保存草稿', approved: '批量创建待办', complete: '完成待办', reopen: '重新打开待办', deliver: '笔记已保存并完成待办',
  undo: '撤回待办，恢复草稿', snooze: '今天暂停建议', resume: '恢复建议', rescheduled: '重排剩余待办',
};
const sources = { ai: 'AI 拆解', template: '快速拆分', manual: '手动创建' };
const paused = (plan: Plan, now: string) => !!plan.quiet_until && plan.quiet_until > now;
const pending = (plan: Plan) => plan.steps.filter(s => !s.done && !s.removed);
const state = (plan: Plan) => plan.done === plan.steps.length ? '已完成' : states[plan.state];

function Progress({ plan }: { plan: Plan }) {
  const n = plan.done, all = plan.steps.length;
  return <div className="pa-progress">
    <progress value={n} max={all} aria-label="完成进度" />
    <span>{n} / {all}</span>
  </div>;
}

export function PlanRow({ plan, now, actions }: { plan: Plan; now: string; actions: Actions }) {
  const next = pending(plan)[0];
  return <button className="pa-plan-row" onClick={() => actions.view(plan.key)}>
    <div className="pa-row"><strong>{plan.title}</strong>
      {plan.state !== 'active' && <span className="pa-tag" data-tone={plan.state}>{state(plan)}</span>}
      {paused(plan, now) && <BellOff size={14} aria-label="今日已暂停" />}
    </div>
    <Progress plan={plan} />
    <span>{plan.state === 'draft' ? '上次保存于 ' + dateTime(plan.changed, now)
      : next ? interval(next, now) + ' · ' + next.title : plan.steps.some(s => s.removed) ? '没有剩余待办，部分待办已移除。' : '全部步骤都已完成。'}</span>
    <ChevronRight size={17} />
  </button>;
}

function PlanCard({ plan, now, actions }: { plan: Plan; now: string; actions: Actions }) {
  const steps = pending(plan), next = steps[0], draft = plan.state === 'draft';
  const minutes = steps.reduce((n, s) => n + s.minutes, 0);
  const status = paused(plan, now) && plan.state === 'active';
  const delivered = plan.steps.filter(s => s.delivered).length;
  const Icon = draft ? FilePenLine : next ? ListChecks : CircleCheck;
  return <article className="pa-card pa-project" data-state={plan.state}>
    <div className="pa-between">
      <div className="pa-row">
        <span className="pa-stamp"><Icon size={21} /></span>
        <div><small>{sources[plan.source]}</small><h2><button onClick={() => actions.view(plan.key)}>{plan.title}</button></h2></div>
      </div>
      <span className="pa-tag" data-tone={plan.state}>{state(plan)}</span>
    </div>
    {plan.goal !== plan.title && <p>{plan.goal}</p>}
    {draft ? <div className="pa-row pa-meta"><Clock3 size={15} />{plan.steps.length} 步 · 共 {minutes} 分钟 · 未写入待办</div>
      : <Progress plan={plan} />}
    <div className="pa-between pa-project-foot">
      <div className="pa-row">
        {status && <small><BellOff size={15} />今天已静音</small>}
        <small><CalendarClock size={15} />{draft ? dateTime(plan.changed, now) + ' 保存' :
          next ? '还需 ' + minutes + ' 分钟' : dateTime(plan.changed, now) + ' 更新'}</small>
        {!!delivered && <small><FileText size={15} />{delivered} 篇已交付</small>}
      </div>
      {draft ? <button className="pa-plain" onClick={() => actions.edit({ kind: 'plan', current: plan })}>继续编辑<ArrowRight size={15} /></button>
        : <button className="pa-plain" onClick={() => actions.view(plan.key)}>查看计划<ArrowRight size={15} /></button>}
    </div>
  </article>;
}

function Upcoming({ plans, actions, now }: { plans: Plan[]; actions: Actions; now: string }) {
  const items = plans.filter(p => p.state === 'active').flatMap(plan =>
    pending(plan).filter(s => !!s.start).map(step => ({ step, plan })))
    .sort((a, b) => a.step.start!.localeCompare(b.step.start!)).slice(0, 6);
  if (!items.length) return null;
  return <aside className="pa-card pa-upcoming">
    <h2><CalendarClock size={19} />待办时间线</h2>
    <ol>{items.map(({ plan, step }) => {
      const late = !!step.end && step.end <= now;
      return <li key={plan.key + step.position} data-late={late}>
        <button onClick={() => actions.view(plan.key)}>
          <small>{interval(step, now)}{late && ' · 已过时段'}</small>
          <strong>{step.title}</strong>
          <span>{plan.title} · {step.minutes} 分钟</span>
        </button>
      </li>;
    })}</ol>
  </aside>;
}

export function Plans({ plans, current, actions, now }: { plans: Plan[]; current?: Plan; actions: Actions; now: string }) {
  const [tab, setTab] = useState<'all' | Plan['state']>('all');
  const [query, search] = useState('');
  if (current) return <Detail plan={current} actions={actions} now={now} />;
  const matches = plans.filter(p => [p.title, p.goal, ...p.steps.map(s => s.title)]
    .some(s => s.toLowerCase().includes(query.trim().toLowerCase())));
  const filtered = matches.filter(plan => tab === 'all' || tab === plan.state);
  const timed = filtered.some(p => p.state === 'active' && pending(p).some(s => s.start));
  return <>
    <div className="pa-between pa-heading pa-library-title"><div><h1>行动计划</h1><p>从一个目标到每一步安排，随时调整进度。</p></div>
      <button className="a-btn a-primary" onClick={() => actions.edit({ kind: 'plan' })}><Plus size={17} />新建计划</button></div>
    {plans.length > 0 && <div className="pa-between pa-filters">
      <div className="pa-row">{(['all', 'active', 'draft', 'closed'] as const).map(k => <button className="pa-chip"
        key={k} aria-pressed={tab === k} onClick={() => setTab(k)}>{k === 'all' ? '全部' : states[k]} {k === 'all' ? matches.length : matches.filter(p => p.state === k).length}</button>)}</div>
      <label className="pa-search"><Search size={17} /><input value={query} onChange={e => search(e.target.value)} aria-label="搜索计划或步骤" type="search" placeholder="搜索计划或步骤" /></label>
    </div>}
    {!plans.length ? <div className="pa-card pa-center">
      <span className="pa-stamp"><ListChecks size={26} /></span><h2>从一个具体目标开始</h2>
      <p>选个例子试试，或写下自己的目标。确认后才会创建待办。</p>
      {examples.map(goal => <button key={goal} className="pa-sample" onClick={() => actions.edit({ kind: 'plan', initial: goal })}>{goal}<ArrowRight size={16} /></button>)}
    </div> : !filtered.length ? <div className="pa-card pa-center">
      <Search size={23} /><h2>{query.trim() ? '找不到匹配的计划' : '这个分类里还没有计划'}</h2>
      <button className="a-btn" onClick={() => { setTab('all'); search(''); }}>查看全部</button>
    </div> : <div className="pa-library" data-side={timed}>
      <div className="pa-projects">{filtered.map(plan => <PlanCard key={plan.key} plan={plan} now={now} actions={actions} />)}</div>
      <Upcoming plans={filtered} now={now} actions={actions} />
    </div>}
  </>;
}

function Detail({ plan, actions, now }: { plan: Plan; actions: Actions; now: string }) {
  const draft = plan.state === 'draft', open = plan.state === 'active';
  const quiet = paused(plan, now), remaining = pending(plan), next = remaining[0];
  return <div className="pa-stack">
    <div className="pa-between">
      <button className="pa-plain" onClick={() => actions.view()}><ArrowLeft size={16} />全部计划</button>
      <div className="pa-row">
        {open && <button className="pa-plain" disabled={actions.busy} onClick={() => actions.quiet(plan, quiet ? 'resume' : 'snooze')}>
          {quiet ? <><Bell size={15} />恢复建议</> : <><BellOff size={15} />今天不再提醒</>}</button>}
        {draft && <button className="a-btn a-primary" onClick={() => actions.edit({ kind: 'plan', current: plan })}><FilePenLine size={16} />继续编辑</button>}
        {open && <button className="a-btn" onClick={() => actions.edit({ kind: 'move', current: plan })}><CalendarClock size={16} />重排时间</button>}
      </div>
    </div>
    <section className="pa-card pa-plan-head">
      <div className="pa-row"><span className="pa-tag" data-tone={plan.state}>{state(plan)}</span><small>{sources[plan.source]} · {dateTime(plan.changed, now)} 更新</small></div>
      <h1>{plan.title}</h1>
      {plan.goal !== plan.title && <p>{plan.goal}</p>}
      <div className="pa-row pa-meta"><Clock3 size={15} />{plan.schedule.weekdays ? '周一至周五' : '每天'} {plan.schedule.clock} 起 · {plan.schedule.minutes} 分钟
        {plan.schedule.deadline && ' · 截止 ' + plan.schedule.deadline}</div>
      {draft ? <p className="pa-hint">草稿中的时间仅为预估，确认后才会生成待办。</p> : <Progress plan={plan} />}
    </section>
    <div className="pa-columns">
      <section className="pa-card">
        <div className="pa-between"><h2>计划步骤</h2><small>{open ? `还有 ${remaining.length} 步` : `共 ${plan.steps.length} 步`}</small></div>
        <ol className="pa-timeline">{plan.steps.map(step => {
          const late = open && step.end && step.end < now && !step.done && !step.removed;
          return <li key={step.position} data-status={step.done ? 'done' : step.removed ? 'removed' : next === step ? 'next' : ''}>
            <div className="pa-dot">{step.done ? <CircleCheck size={21} /> : <span>{step.position + 1}</span>}</div>
            <div>
              <div className="pa-row"><h3>{step.title}</h3>
                {step.removed ? <small>待办已删除</small> : step.done ? <small>已完成</small> : late && <span className="pa-tag" data-tone="late">已错过</span>}
              </div>
              <div className="pa-meta">{interval(step, now)} · {step.minutes} 分钟</div>
              {step.detail && <p>{step.detail}</p>}
              {!draft && <div className="pa-row pa-step-actions">
                {!step.removed && <button className="pa-plain" disabled={actions.busy} onClick={() => actions.complete(plan, step)}>
                  {step.done ? <><RotateCcw size={15} />重新打开</> : <><Circle size={15} />标为完成</>}</button>}
                {step.note_id ? <button className="pa-plain" onClick={() => actions.edit({ kind: 'note', plan, step })}><FileText size={15} />查看笔记<ExternalLink size={13} /></button>
                  : step.delivered ? <small>笔记已移除</small> :
                    !step.done && !step.removed && <button className="pa-plain" onClick={() => actions.edit({ kind: 'delivery', plan, step })}>
                      <FilePenLine size={15} />起草笔记</button>}
              </div>}
            </div>
          </li>;
        })}</ol>
      </section>
      <div className="pa-stack">
        <section className="pa-card"><h2><History size={18} />执行记录</h2>
          <ol className="pa-log">{plan.events.map(e => <li key={e.version}><b>{labels[e.kind] ?? '更新计划'}</b>
            <span>{dateTime(e.at, now)}
              {['complete', 'reopen', 'deliver'].includes(e.kind) ? ` · 第 ${e.amount} 步` :
                ['approved', 'undo', 'rescheduled'].includes(e.kind) ? ` · ${e.amount} 条` : ''}</span></li>)}</ol>
          {plan.events.length === 10 && <small>显示最近 10 次操作</small>}
        </section>
        <section className="pa-card pa-stack pa-control">
          {open && calendarItems(plan, now).length > 0 && <button className="pa-plain" onClick={() => actions.edit({ kind: 'calendar', plan, now })}>
            <CalendarDays size={16} />导出到日历</button>}
          {plan.can_undo && <button className="pa-plain" onClick={() => actions.edit({ kind: 'confirm', plan, action: 'undo' })}><Undo2 size={15} />撤回整批待办</button>}
          <button className="pa-plain" onClick={() => actions.edit({ kind: 'confirm', plan, action: 'delete' })}><Trash2 size={15} />删除计划</button>
          {!draft && <p>删除计划会保留所有已创建的待办和笔记。{!plan.can_undo && '待办已发生变化，整批撤回已关闭。'}</p>}
        </section>
      </div>
    </div>
  </div>;
}

export function ConfirmPlan({ plan, action, close, saved }: {
  plan: Plan; action: Extract<Manage, 'delete' | 'undo'>; close: () => void; saved: (notice: string, key?: string) => void;
}) {
  const undo = action === 'undo';
  const { busy, error, run } = useOperation();
  return <Modal title={undo ? '撤回整批待办？' : '删除计划？'} close={() => { if (!busy) close(); }} footer={<>
    <button className="a-btn" disabled={!!busy} onClick={close}>取消</button>
    <button className="a-btn pa-danger" disabled={!!busy} onClick={() => run('save', async () => {
      await personalApi.manage(plan, action);
      saved(undo ? '已撤回待办，原计划恢复为草稿。' : '已删除计划，原有待办和笔记已保留。', undo ? plan.key : undefined);
    })}>{undo ? '确认撤回' : '确认删除计划'}</button>
  </>}>
    <div className="pa-form"><strong>{plan.title}</strong>
      <p>{undo ? `撤回会删除这 ${plan.steps.length} 条尚未改动的待办，并保留计划草稿。` :
        '计划及其执行记录将永久删除。已创建的待办和笔记仍在「我的记录」中。'}</p>
      {error && <p className="pa-warn" role="alert">{error}</p>}</div>
  </Modal>;
}

export function LinkedNote({ plan, step, close, records }: {
  plan: Plan; step: Step; close: () => void; records: () => void;
}) {
  const [note, setNote] = useState<{ title: string; body: string }>();
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    personalApi.linkedNote(plan, step, controller.signal).then(data => {
      if (!controller.signal.aborted) setNote(data);
    }).catch(e => { if (!controller.signal.aborted) setError(toApiError(e).message); });
    return () => controller.abort();
  }, [plan, step]);
  return <Modal title={note?.title ?? '查看笔记'} subtitle={plan.title + ' · 第 ' + (step.position + 1) + ' 步'} wide close={close}
    footer={<><button className="a-btn" onClick={close}>返回计划</button>
      <button className="a-btn" onClick={() => { close(); records(); }}>前往我的记录<ArrowRight size={15} /></button></>}>
    {error ? <p className="pa-warn" role="alert">{error}</p> : note ?
      <article className="pa-note-body">{note.body}</article> : <p role="status">正在读取笔记…</p>}
  </Modal>;
}

export function Delivery({ plan, step, items, target, close, saved }: {
  plan: Plan; step: Step; items: Memory[]; target?: ModelTarget; close: () => void; saved: (notice: string) => void;
}) {
  const [title, setTitle] = useState(step.title.slice(0, 140));
  const [body, setBody] = useState('');
  const [selected, setSelected] = useState<MemoryRef[]>([]);
  const [suggested, setSuggested] = useState('');
  const { error, busy, run, stop } = useOperation();
  const generating = busy === 'generating';
  const generate = () => {
    if (!target) return;
    void run('generating', async signal => {
      const result = await personalApi.note(plan.goal, plan.schedule.minutes, stepInput(step), activeRefs(items, selected), target.revision, signal);
      if (signal.aborted) return;
      if (body.trim()) setSuggested(result.body); else setBody(result.body);
    });
  };
  return <Modal title="起草笔记" subtitle={`${plan.title} · 第 ${step.position + 1} 步`} wide
    close={() => { if (generating) stop(); if (!busy || generating) close(); }}
    footer={<div className="pa-footer">
      {error && <p role="alert" className="pa-warn">{error}</p>}
      <div className="pa-between">
        {generating ? <Generating stop={stop} /> :
          target ? <button className="a-btn" disabled={!!busy || !!suggested} onClick={generate}><Sparkles size={15} />AI 起草</button> :
            <button className="pa-plain" disabled={!!busy} onClick={close}>取消</button>}
        {!generating && <button className="a-btn a-primary" disabled={!!busy || !!suggested || !title.trim() || !body.trim()} onClick={() => run('save', async () => {
          await personalApi.act(plan, step, { operation: 'deliver', title: title.trim(), body: body.trim() });
          saved('笔记已保存，关联待办已完成。');
        })}><Check size={15} />保存为笔记并完成</button>}
      </div>
    </div>}>
    <fieldset disabled={!!busy} className="pa-form">
      <div className="pa-hint"><strong>{step.title}</strong>{step.detail && <p>{step.detail}</p>}</div>
      {target && <>
        <MemoryPicker items={items} query={plan.goal + ' ' + step.title} value={selected} change={setSelected} />
        <Destination target={target}>「AI 起草」只发送计划目标、当前步骤和勾选的记忆。请核对草稿，保存后会同时完成这一步。</Destination>
      </>}
      <label className="pa-label">笔记标题<input className="pa-field" maxLength={140} value={title} onChange={e => setTitle(e.target.value)} /></label>
      <label className="pa-label">笔记正文<textarea className="pa-field" rows={8} maxLength={9000} value={body}
        placeholder="写下这一步的成果，保存前可以随时修改。" onChange={e => setBody(e.target.value)} /></label>
      {suggested && <div className="pa-form"><h3>新草稿</h3><blockquote>{suggested}</blockquote>
        <div className="pa-row"><button className="a-btn" onClick={() => setSuggested('')}>保留原文</button>
          <button className="a-btn" onClick={() => { setBody(suggested); setSuggested(''); }}>用新草稿替换</button></div></div>}
    </fieldset>
  </Modal>;
}
