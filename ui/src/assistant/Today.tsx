import { useState, type ReactNode } from 'react';
import { ArrowRight, BellOff, BookHeart, Brain, CalendarCheck2, CalendarClock, Check, CheckCircle2, ChevronRight, Circle, Clock3, Compass, FilePenLine, Goal, ListChecks, MessageCircle, Plus, Sparkles, Sunrise } from 'lucide-react';
import { categories, dateTime, examples, greeting, interval, monthDay, weekday, type Plan, type Step, type Todo, type Workspace } from './domain';
import { PlanRow, type Actions } from './Plans';
import { Sky } from './Sky';

export function Brief({ now, user, caption, children }: { now: string; user: string; caption: string; children: ReactNode }) {
  return <section className="pa-hero">
    <Sky />
    <div className="pa-hello">
      <div className="pa-row"><Sunrise size={17} />{monthDay(now)}&ensp;星期{weekday(now)}</div>
      <h1>{greeting(now)}，{user}</h1>
      <p>{caption}</p>
    </div>
    {children}
  </section>;
}

function Composer({ plan, chat, remember }: { plan: (value: string) => void; chat?: (value: string) => void; remember: (value: string) => void }) {
  const [text, setText] = useState('');
  const [hint, showHint] = useState(false);
  return <div className="pa-composer">
    <div className="pa-composer-top"><Sparkles size={22} />
      <textarea aria-label="告诉 Aide 你的想法" placeholder="想做什么？比如，周五前准备一次项目分享…" rows={2}
        value={text} onChange={e => setText(e.target.value)}
        onKeyDown={e => { if ((e.ctrlKey || e.metaKey) && !e.nativeEvent.isComposing && e.key === 'Enter') plan(text); }} />
    </div>
    <div className="pa-between">
      <button className="pa-plain pa-examples" aria-expanded={hint} onClick={() => showHint(!hint)}><Compass size={16} />试试这些</button>
      <div className="pa-row">
        <button className="pa-plain" onClick={() => remember(text)}><Brain size={17} />记下来</button>
        {chat && <button className="pa-plain" onClick={() => chat(text)}><MessageCircle size={17} />问 Aide</button>}
        <button className="a-btn a-primary" onClick={() => plan(text)}>拆成计划<ArrowRight size={16} /></button>
      </div>
    </div>
    {hint && <div className="pa-suggestions">{examples.map(e => <button key={e} onClick={() => { setText(e); showHint(false); }}>{e}<ArrowRight size={14} /></button>)}</div>}
  </div>;
}

export function SectionHeading({ title, icon, more, click }: { title: string; icon: ReactNode; more?: string; click?: () => void }) {
  return <div className="pa-between pa-section-head">
    <h2>{icon}{title}</h2>
    {click && <button className="pa-plain" onClick={click}>{more}<ChevronRight size={15} /></button>}
  </div>;
}

export function Focus({ plan, step, reason, late, now, actions }: {
  plan: Plan; step: Step; reason: string; late: boolean; now: string; actions: Actions;
}) {
  return <section className="pa-card pa-focus">
    <SectionHeading title="建议先做" icon={<Sparkles size={19} />} more="查看计划" click={() => actions.view(plan.key)} />
    <div className="pa-row"><span className="pa-tag">{plan.title}</span><small>第 {step.position + 1} / {plan.steps.length} 步</small></div>
    <h3>{step.title}</h3>
    <div className="pa-row pa-meta"><Clock3 size={15} />{interval(step, now)} · {step.minutes} 分钟</div>
    <p>{step.detail}</p>
    <div className={late ? 'pa-warn' : 'pa-hint'}>{reason}</div>
    <div className="pa-between">
      <div className="pa-row">
        {late ? <button className="a-btn a-primary" onClick={() => actions.edit({ kind: 'move', current: plan })}><CalendarClock size={16} />重排时间</button>
          : !step.delivered && <button className="a-btn a-primary" onClick={() => actions.edit({ kind: 'delivery', step, plan })}><FilePenLine size={16} />起草笔记</button>}
        <button className="a-btn" onClick={() => actions.complete(plan, step)} disabled={actions.busy}><Check size={16} />标为完成</button>
      </div>
      <button className="pa-plain" disabled={actions.busy} onClick={() => actions.quiet(plan, 'snooze')}><BellOff size={15} />今天不再提醒</button>
    </div>
  </section>;
}

function DayList({ data, actions, finish }: { data: Workspace; actions: Actions; finish: (task: Todo) => void }) {
  const rows = data.plans.filter(p => p.state !== 'draft').flatMap(plan =>
    plan.steps.filter(s => !s.removed && s.start?.slice(0, 10) === data.now.slice(0, 10))
      .map(step => ({ step, plan }))).sort((a, b) => (a.step.start ?? '').localeCompare(b.step.start ?? ''));
  return <section className="pa-card pa-day">
    <SectionHeading title="今天的安排" icon={<CalendarClock size={18} />} more="全部计划" click={() => actions.view()} />
    {rows.length ? <ol>{rows.map(({ step, plan }) => <li key={plan.key + step.position} data-done={step.done}>
      <button className="pa-day-row" onClick={() => actions.view(plan.key)}>
        <time>{step.start?.slice(11, 16)}</time>
        <span>{step.done ? <CheckCircle2 size={16} /> : <Circle size={13} />}</span>
        <div><strong>{step.title}</strong><small>{step.minutes} 分钟 · {plan.title}</small></div>
      </button>
    </li>)}</ol> :
      <div className="pa-idle"><CalendarCheck2 size={26} /><p>今天没有排定的步骤</p>
        <button className="pa-plain" onClick={() => actions.edit({ kind: 'plan' })}><Plus size={15} />安排一个目标</button></div>}
    {!!data.standalone.length && <div className="pa-loose"><h3>其他待办</h3>
      {data.standalone.slice(0, 5).map(t => <button key={t.id} aria-label={'完成待办 ' + t.title} disabled={actions.busy} onClick={() => finish(t)}>
        <Circle size={16} /><div>{t.title}<small>{t.end ? dateTime(t.end, data.now) : '未设期限'}</small></div>
      </button>)}
      <button className="pa-plain" onClick={actions.records}>前往我的记录<ChevronRight size={14} /></button></div>}
  </section>;
}

export function Today({ user, data, chat, actions, memory, finish }: {
  user: string; data: Workspace; actions: Actions; chat?: (text: string) => void; memory: () => void; finish: (task: Todo) => void;
}) {
  const { now, plans, suggestion: pick } = data;
  const plan = plans.find(p => p.key === pick?.plan);
  const step = plan?.steps[pick?.position ?? -1];
  const draft = plans.find(p => p.state === 'draft');
  const active = plans.filter(p => p.state === 'active');
  const latest = data.memories.filter(m => m.enabled).slice(0, 2);
  const dueToday = active.flatMap(p => p.steps.filter(s => !s.done && !s.removed && s.end?.slice(0, 10) === now.slice(0, 10)));
  const caption = dueToday.length ? `今天还有 ${dueToday.length} 个步骤，预计需要 ${dueToday.reduce((n, s) => n + s.minutes, 0)} 分钟。` :
    active.length ? '回顾一下手上的进度，给下一步留点时间。' : '今天，想从哪件事开始？';
  const reason = pick && ({
    late: `有 ${pick.late} 步已错过原定时间。可以先看看剩余步骤怎样调整。`,
    now: '现在正是计划里的专注时段，这一步还没完成。',
    today: '这是今天最早需要推进的计划步骤，先把用到的材料准备好。',
    next: '今天没有更早的计划步骤，可以提前准备，也可以到时再做。',
  })[pick.kind];
  return <div className="pa-stack pa-today">
    <Brief now={now} user={user} caption={caption}>
      <Composer plan={initial => actions.edit({ kind: 'plan', initial })} chat={chat}
        remember={initial => actions.edit({ kind: 'memory', initial })} />
    </Brief>
    <div className="pa-columns">
      <div className="pa-stack">
        {pick && plan && step && reason ? <Focus plan={plan} step={step} now={now} reason={reason} late={pick.kind === 'late'} actions={actions} />
          : <section className="pa-card pa-start">
            <SectionHeading title={draft ? '继续上次的草稿' : active.length ? '今日提醒已暂停' : plans.length ? '计划已告一段落' : '从一个小目标开始'}
              icon={<Goal size={19} />} />
            {draft ? <><p>{draft.title}</p><button className="a-btn" onClick={() => actions.edit({ kind: 'plan', current: draft })}>继续编辑<ArrowRight size={15} /></button></>
              : active.length ? <p>明天会根据你的进度重新建议。也可以在计划详情里提前恢复。</p>
              : <><p>写下目标，选一个适合你的时间。Aide 会先给出可修改的步骤，等你确认再创建待办。</p>
                {examples.map(e => <button key={e} className="pa-sample" onClick={() => actions.edit({ kind: 'plan', initial: e })}>{e}<ArrowRight size={16} /></button>)}</>}
          </section>}
        {!!plans.length && <section className="pa-card pa-ongoing">
          <SectionHeading title="近期计划" icon={<ListChecks size={19} />} more="管理计划" click={() => actions.view()} />
          {plans.slice(0, 3).map(p => <PlanRow key={p.key} plan={p} now={now} actions={actions} />)}
        </section>}
      </div>
      <div className="pa-stack">
        <DayList data={data} actions={actions} finish={finish} />
        <section className="pa-card pa-mini">
          <SectionHeading title="长期记忆" icon={<BookHeart size={18} />} more="管理" click={memory} />
          {latest.length ? latest.map(m => <button key={m.key} onClick={() => actions.edit({ kind: 'memory', current: m })}>
            <span className="pa-tag" data-tone={m.category}>{categories[m.category]}</span><span>{m.body}</span>
          </button>) : <p>告诉我你的工作习惯或偏好，下一次对话和规划时就能直接选用。</p>}
          <button className="pa-plain" onClick={() => actions.edit({ kind: 'memory' })}><Plus size={15} />添加记忆</button>
        </section>
      </div>
    </div>
    <p className="pa-foot">北京时间 · 根据应用内待办和计划更新 · 未读取外部日历</p>
  </div>;
}
