import { useState } from 'react';
import { ArrowRight, BellOff, BookHeart, Brain, CalendarClock, Check, ChevronRight, BookOpen, Map, Presentation, Clock3, Compass, FilePenLine, Goal, ListChecks, MessageCircle, Plus, Sparkles } from 'lucide-react';
import { categories, examples, interval, type Plan, type Step, type Todo, type Workspace } from './domain';
import { PlanRow, type Actions } from './Plans';
import { Brief, SectionHeading } from './Brief';
import { Agenda } from './Agenda';

const starters = [
  { icon: Presentation, label: '项目分享', tone: 'blue' },
  { icon: BookOpen, label: '学习复习', tone: 'violet' },
  { icon: Map, label: '旅行安排', tone: 'green' },
];

function Composer({ plan, chat, remember }: { plan: (value: string) => void; chat?: (value: string) => void; remember: (value: string, clear: () => void) => void }) {
  const [text, setText] = useState('');
  const [hint, showHint] = useState(false);
  return <div className="pa-composer">
    <div className="pa-composer-top"><Sparkles size={22} />
      <textarea aria-label="告诉 Aide 你的想法" placeholder="告诉 Aide 你想做的事…" rows={2}
        value={text} onChange={e => setText(e.target.value)}
        onKeyDown={e => { if ((e.ctrlKey || e.metaKey) && !e.nativeEvent.isComposing && e.key === 'Enter') plan(text); }} />
    </div>
    <div className="pa-between">
      <button className="pa-plain pa-examples" aria-expanded={hint} onClick={() => showHint(!hint)}><Compass size={16} />试试这些</button>
      <div className="pa-row">
        <button className="pa-plain" onClick={() => remember(text, () => setText(''))}><Brain size={17} />记下来</button>
        {chat && <button className="pa-plain" onClick={() => chat(text)}><MessageCircle size={17} />问 Aide</button>}
        <button className="a-btn a-primary" onClick={() => plan(text)}>拆成计划<ArrowRight size={16} /></button>
      </div>
    </div>
    {hint && <div className="pa-suggestions">{examples.map(e => <button key={e} onClick={() => { setText(e); showHint(false); }}>{e}<ArrowRight size={14} /></button>)}</div>}
  </div>;
}

export function Focus({ plan, step, reason, late, now, actions }: {
  plan: Plan; step: Step; reason: string; late: boolean; now: string; actions: Actions;
}) {
  return <section className="pa-card pa-focus">
    <SectionHeading title="建议先做" icon={<Sparkles size={19} />} more="查看计划" click={() => actions.view(plan.key)} />
    <div className="pa-between pa-step-head"><div className="pa-row"><span className="pa-tag">{plan.title}</span><small>第 {step.position + 1} / {plan.steps.length} 步</small></div>
      <div className="pa-mini-progress" aria-hidden="true">{plan.steps.map(s => <i data-done={s.done} data-now={s.position === step.position} key={s.position} />)}</div></div>
    <h3>{step.title}</h3>
    <div className="pa-row pa-meta"><Clock3 size={15} />{interval(step, now)} · {step.minutes} 分钟</div>
    {step.detail && <p>{step.detail}</p>}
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
        remember={(initial, onSaved) => actions.edit({ kind: 'memory', initial, onSaved })} />
    </Brief>
    <div className="pa-columns">
      <div className="pa-stack">
        {pick && plan && step && reason ? <Focus plan={plan} step={step} now={now} reason={reason} late={pick.kind === 'late'} actions={actions} />
          : <section className="pa-card pa-start">
            <SectionHeading title={draft ? '继续上次的草稿' : active.length ? '今日提醒已暂停' : plans.length ? '计划已告一段落' : '从一个小目标开始'}
              icon={<Goal size={19} />} />
            {draft ? <><p>{draft.title}</p><button className="a-btn" onClick={() => actions.edit({ kind: 'plan', current: draft })}>继续编辑<ArrowRight size={15} /></button></>
              : active.length ? <p>明天会根据你的进度重新建议。也可以在计划详情里提前恢复。</p>
              : <><p>选个例子试试。你可以先编辑每一步，再确认时间。</p>
                <div className="pa-starters">{starters.map(({ icon: Icon, label, tone }, i) => <button key={tone} className="pa-preset"
                  data-tone={tone} onClick={() => actions.edit({ kind: 'plan', initial: examples[i] })}>
                  <span><Icon size={20} /></span><div><strong>{label}</strong><small>{examples[i]}</small></div><ChevronRight size={16} />
                </button>)}</div></>}
          </section>}
        {!!plans.length && <section className="pa-card pa-ongoing">
          <SectionHeading title="近期计划" icon={<ListChecks size={19} />} more="管理计划" click={() => actions.view()} />
          {plans.slice(0, 3).map(p => <PlanRow key={p.key} plan={p} now={now} actions={actions} />)}
        </section>}
      </div>
      <div className="pa-stack">
        <Agenda data={data} actions={actions} finish={finish} />
        <section className="pa-card pa-mini">
          <SectionHeading title="长期记忆" icon={<BookHeart size={18} />} more="管理" click={memory} />
          {latest.length ? latest.map(m => <button key={m.key} onClick={() => actions.edit({ kind: 'memory', current: m })}>
            <span className="pa-tag" data-tone={m.category}>{categories[m.category]}</span><span>{m.body}</span>
          </button>) : <p>告诉我你的工作习惯或偏好，下一次对话和规划时就能直接选用。</p>}
          <button className="pa-plain" onClick={() => actions.edit({ kind: 'memory' })}><Plus size={15} />添加记忆</button>
        </section>
      </div>
    </div>
    <p className="pa-foot">日程使用北京时间 · 仅包含 Aide 内的安排</p>
  </div>;
}
