import { useState } from 'react';
import { CalendarClock, CheckCircle2, ChevronLeft, ChevronRight, Circle, Coffee, Plus } from 'lucide-react';
import { addDays, dateTime, monthDay, weekday, type Plan, type Todo, type Workspace } from './domain';
import type { Actions } from './Plans';

function weekOf(day: string) {
  const current = new Date(day + 'T00:00:00Z').getUTCDay();
  return addDays(day, 1 - (current || 7));
}
function timedSteps(plans: Plan[], first: string) {
  const limit = addDays(first, 7);
  return plans.filter(p => p.state !== 'draft').flatMap(plan =>
    plan.steps.filter(s => !s.removed && s.start && s.start >= first && s.start < limit)
      .map(step => ({ step, plan, day: step.start!.slice(0, 10) })))
    .sort((a, b) => a.step.start!.localeCompare(b.step.start!));
}

export function Agenda({ data, actions, finish }: { data: Workspace; actions: Actions; finish: (task: Todo) => void }) {
  const [chosen, setChosen] = useState('');
  const today = data.now.slice(0, 10);
  const day = chosen || today;
  const first = weekOf(day);
  const week = Array.from({ length: 7 }, (_, n) => addDays(first, n));
  const all = timedSteps(data.plans, first);
  const rows = all.filter(r => r.day === day);
  const label = day === today ? '今天' : monthDay(day);
  const title = day.slice(0, 4) === today.slice(0, 4) ? label : day.slice(0, 4) + '年' + label;
  return <section className="pa-card pa-day">
    <div className="pa-between pa-section-head">
      <h2><CalendarClock size={18} />{title}的安排</h2>
      <div className="pa-row pa-week-tools">
        {day !== today && <button className="pa-plain" onClick={() => setChosen('')}>回今天</button>}
        <button className="a-icon" onClick={() => setChosen(addDays(day, -7))} aria-label="上周日程" disabled={day < '0001-01-08'}><ChevronLeft size={16} /></button>
        <button className="a-icon" onClick={() => setChosen(addDays(day, 7))} aria-label="下周日程" disabled={day > '9999-12-17'}><ChevronRight size={16} /></button>
      </div>
    </div>
    <div role="group" className="pa-week" aria-label="一周日程">
      {week.map(d => {
        const count = all.filter(r => r.day === d).length;
        return <button key={d} aria-pressed={day === d} aria-current={d === today ? 'date' : undefined}
          onClick={() => setChosen(d)} data-items={count > 0}>
          <span><span className="sr-only">星期</span>{weekday(d)}</span>
          <b>{+d.slice(-2)}</b><span className="sr-only">日，{monthDay(d)}，{count} 个步骤</span>
        </button>;
      })}
    </div>
    <div aria-live="polite">
      {rows.length ? <ol>{rows.map(({ step, plan }) => <li key={plan.key + step.position} data-done={step.done}>
        <button className="pa-day-row" onClick={() => actions.view(plan.key)}>
          <time>{step.start?.slice(11, 16)}</time>
          <span>{step.done ? <CheckCircle2 size={16} /> : <Circle size={12} />}</span>
          <div><strong>{step.title}</strong><small>{step.minutes} 分钟 · {plan.title}</small></div>
        </button>
      </li>)}</ol> :
        <div className="pa-idle"><Coffee size={18} /><p>{label}没有排定的步骤</p>
          {day >= today && day <= addDays(today, 366) &&
            <button className="pa-plain" onClick={() => actions.edit({ kind: 'plan', start: day })}><Plus size={15} />安排计划</button>}</div>}
    </div>
    {!!data.standalone.length && <div className="pa-loose"><h3>其他待办</h3>
      {data.standalone.slice(0, 5).map(t => <button key={t.id} aria-label={'完成待办 ' + t.title} disabled={actions.busy} onClick={() => finish(t)}>
        <Circle size={16} /><div>{t.title}<small>{t.end ? dateTime(t.end, data.now) : '未设期限'}</small></div>
      </button>)}
      <button className="pa-plain" onClick={() => actions.records('todos')}>前往我的记录<ChevronRight size={14} /></button></div>}
  </section>;
}
