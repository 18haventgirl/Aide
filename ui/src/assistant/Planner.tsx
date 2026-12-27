import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, CalendarClock, Check, ChevronRight, CircleHelp, FilePenLine, ListPlus, LoaderCircle, Plus, Sparkles, Trash2, WandSparkles } from 'lucide-react';
import type { ModelTarget } from '../studio/Navigation';
import { Modal } from '../studio/Reader';
import { MemoryPicker } from './Memory';
import { personalApi, useOperation } from './api';
import { activeRefs, checkDraft, checkSchedule, examples, interval, keyFor, quickDraft, routineChoices, stepInput, suggestedSchedule,
  type Draft, type Memory, type MemoryRef, type Plan, type PlanInput, type Preview, type Schedule, type StepInput } from './domain';

export type PlanRequest = { kind: 'plan'; current?: Plan; initial?: string; start?: string; routine?: Schedule } | { kind: 'move'; current: Plan };
export type PlanProps = {
  request: PlanRequest; now: string; items: Memory[]; target?: ModelTarget;
  close: () => void; saved: (notice: string, key: string) => void;
};

export function Generating({ stop, plan = false }: { stop: () => void; plan?: boolean }) {
  const [seconds, count] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => count(n => n + 1), 1000);
    return () => clearInterval(timer);
  }, []);
  return <div className="pa-between pa-generating">
    <div>
      <div className="pa-row"><LoaderCircle size={17} className="animate-spin" />
        <span role="status">{plan ? '正在起草步骤' : '正在起草笔记'}</span><small>{seconds} 秒</small>
      </div>
      {seconds >= 10 && <span className="pa-faint">{plan ? '停止后保留目标和时段，可选择快速拆分。' : '停止后会保留已写的正文。'}</span>}
    </div>
    <button className="a-btn" onClick={stop}>停止起草</button>
  </div>;
}

export function Destination({ target, children }: { target: ModelTarget; children: ReactNode }) {
  return <div className="pa-destination"><Sparkles size={16} /><div><b>{target.model}</b> · {target.origin}<p>{children}</p></div></div>;
}

function ScheduleFields({ value: s, change }: { value: Schedule; change: (s: Schedule) => void }) {
  return <div className="pa-schedule">
    <label className="pa-label">开始日期<input type="date" className="pa-field" value={s.start}
      onChange={e => change({ ...s, start: e.target.value })} /></label>
    <label className="pa-label">每天从几点开始<input type="time" step={60} className="pa-field" value={s.clock}
      onChange={e => change({ ...s, clock: e.target.value.slice(0, 5) })} /></label>
    <label className="pa-label">每天可用（分钟）<input type="number" className="pa-field" min={15} max={240}
      value={s.minutes || ''} onChange={e => change({ ...s, minutes: Number(e.target.value) })} /></label>
    <label className="pa-label">截止日期（可选）<input type="date" className="pa-field" value={s.deadline ?? ''} min={s.start}
      onChange={e => change({ ...s, deadline: e.target.value || null })} /></label>
    <label className="pa-check"><input type="checkbox" checked={s.weekdays} onChange={e => change({ ...s, weekdays: e.target.checked })} />只排周一至周五</label>
    <span className="pa-faint">按北京时间安排，避开已有待办。普通待办预留 15 分钟。</span>
  </div>;
}

function StepEditor({ draft, change, minutes }: { draft: Draft; change: (next: Draft) => void; minutes: number }) {
  const id = useId();
  function update(index: number, patch: Partial<StepInput>) {
    change({ ...draft, steps: draft.steps.map((s, i) => index === i ? { ...s, ...patch } : s) });
  }
  function move(old: number, next: number) {
    const copy = [...draft.steps];
    copy.splice(next, 0, ...copy.splice(old, 1));
    change({ ...draft, steps: copy });
    requestAnimationFrame(() => document.getElementById(id + next)?.focus());
  }
  function add() {
    change({ ...draft, steps: [...draft.steps, { title: '', detail: '', minutes: Math.min(20, minutes) }] });
    requestAnimationFrame(() => document.getElementById(id + draft.steps.length)?.focus());
  }
  return <>
    <label className="pa-label">计划名称<input className="pa-field" maxLength={100} value={draft.title}
      onChange={e => change({ ...draft, title: e.target.value })} /></label>
    <ol className="pa-edit-steps">{draft.steps.map((step, i) => <li key={i}>
      <div className="pa-step-tools"><b>{i + 1}</b>
        <button className="a-icon" onClick={() => move(i, i - 1)} disabled={!i} aria-label={`上移第 ${i + 1} 步`}><ArrowUp size={15} /></button>
        <button className="a-icon" onClick={() => move(i, i + 1)} disabled={i === draft.steps.length - 1} aria-label={`下移第 ${i + 1} 步`}><ArrowDown size={15} /></button>
        <button className="a-icon" onClick={() => change({ ...draft, steps: draft.steps.filter((_, j) => i !== j) })}
          disabled={draft.steps.length === 1} aria-label={`移除第 ${i + 1} 步`}><Trash2 size={15} /></button>
      </div>
      <div className="pa-step-inputs">
        <input className="pa-field" id={id + i} value={step.title} placeholder="要做什么" maxLength={140}
          aria-label={`第 ${i + 1} 步名称`} onChange={e => update(i, { title: e.target.value })} />
        <label><input className="pa-field" type="number" min={5} max={minutes} aria-label={`第 ${i + 1} 步分钟数`}
          value={step.minutes || ''} onChange={e => update(i, { minutes: Number(e.target.value) })} /> 分钟</label>
        <textarea className="pa-field" rows={2} value={step.detail} maxLength={800} placeholder="完成标准或具体说明（可选）"
          aria-label={`第 ${i + 1} 步说明`} onChange={e => update(i, { detail: e.target.value })} />
      </div>
    </li>)}</ol>
    {draft.steps.length < 10 && <button type="button" className="a-btn" onClick={add}><Plus size={15} />添加一步</button>}
  </>;
}

export function TimePreview({ preview, steps, now, before }: {
  preview: Preview; steps: StepInput[]; now: string; before?: Plan;
}) {
  return <div className="pa-form">
    <div className="pa-summary"><CalendarClock size={19} />
      <strong>{preview.slots.length} 个步骤 · {preview.days} 天 · 共 {preview.minutes} 分钟</strong>
      {preview.conflicts > 0 && <span>避开了 {preview.conflicts} 个冲突时段</span>}
    </div>
    {preview.late_days > 0 && <div role="alert" className="pa-warn">预计比截止日多用 {preview.late_days} 天。请调整时间、缩短步骤或放宽期限后再确认。</div>}
    <ol className="pa-preview">{preview.slots.map((slot, i) => {
      const pos = preview.positions?.[i] ?? i;
      const step = steps[pos];
      return <li key={pos}><b>{pos + 1}</b>
        <div><strong>{step.title}</strong>
          <div className="pa-row">{before && <><del>{interval(before.steps[pos], now)}</del><ArrowRight size={15} /></>}
            <time>{interval(slot, now)}</time><span>· {step.minutes} 分钟</span>
          </div>
          {step.detail && <p>{step.detail}</p>}
        </div>
      </li>;
    })}</ol>
  </div>;
}

const pages = { goal: '从目标开始', edit: '编辑步骤', preview: '确认时间表' } as const;
type Stage = keyof typeof pages;

export function Planner({ request, items, target, now, saved, close }: PlanProps) {
  const { current } = request;
  const routine = request.kind === 'plan' ? request.routine : undefined;
  const moving = request.kind === 'move';
  const [key] = useState(() => current?.key ?? keyFor());
  const [goal, setGoal] = useState(current?.goal ?? (request.kind === 'plan' && request.initial || ''));
  const initialSchedule = (value: string) => {
    const result = suggestedSchedule(now, value);
    return request.kind === 'plan' && request.start ? { ...result, start: request.start } : result;
  };
  const [schedule, setSchedule] = useState<Schedule>(() => current ?
    { ...current.schedule, start: current.schedule.start < now.slice(0, 10) ? now.slice(0, 10) : current.schedule.start }
    : routine ?? initialSchedule(goal));
  const [customized, setCustomized] = useState(!!current || !!routine);
  const [draft, setDraft] = useState<Draft>(() => ({ title: current?.title ?? '', steps: current?.steps.map(stepInput) ?? [] }));
  const [source, setSource] = useState<PlanInput['source']>(current?.source ?? 'manual');
  const [stage, setStage] = useState<Stage>(current ? 'edit' : 'goal');
  const [selected, setSelected] = useState<MemoryRef[]>([]);
  const [preview, setPreview] = useState<Preview>();
  const { busy, run, error, setError, stop } = useOperation();
  const anchor = useRef<HTMLDivElement>(null);
  const generating = busy === 'generating';
  const proposal: PlanInput = { title: draft.title.trim(), goal: goal.trim(), source, steps: draft.steps.map(stepInput), schedule };
  const goalError = !goal.trim() || goal.trim().length > 800 ? '请用 1 到 800 字描述目标。' : checkSchedule(schedule);
  const actionError = moving ? checkSchedule(schedule) : stage === 'goal' ? goalError : checkDraft(proposal);
  function to(next: Stage) {
    setError(''); setStage(next);
    requestAnimationFrame(() => anchor.current?.closest('.a-dialog-body')?.scrollTo({ top: 0 }));
  }
  function updateGoal(text: string) {
    setGoal(text); setError('');
    if (!customized) setSchedule(initialSchedule(text));
  }
  function fill(next: Draft, by: PlanInput['source']) {
    setSource(by); setDraft(next); to('edit');
  }
  function generate() {
    if (!target || goalError) return;
    void run('generating', async signal => {
      const next = await personalApi.plan(goal.trim(), schedule.minutes, activeRefs(items, selected), target.revision, signal);
      if (!signal.aborted) fill(next, 'ai');
    });
  }
  function previewPlan() {
    if (actionError) return;
    void run('preview', async () => {
      setPreview(moving ? await personalApi.reflow(request.current, schedule) : await personalApi.preview(proposal));
      to('preview');
    });
  }
  function submit(activate: boolean) {
    if (!preview) return;
    void run('saving', async () => {
      const plan = moving ? await personalApi.move(request.current, schedule, preview.preview) :
        await personalApi.save(key, proposal, current?.version ?? 0, activate, preview.preview);
      saved(moving ? '已更新未完成待办的时间。' : activate ? `已创建 ${plan.steps.length} 条待办，可在「我的记录」中核对。` : '草稿已保存，尚未创建待办。', key);
    });
  }
  const disable = !!busy || !!actionError;
  const updateSchedule = (s: Schedule) => { setSchedule(s); setCustomized(true); setError(''); };
  const windows = routineChoices(items, schedule);
  const scheduleFields = <>
    <ScheduleFields value={schedule} change={updateSchedule} />
    {windows.length > 0 && (stage === 'goal' || moving) && <div className="pa-routines">
      <div className="pa-between"><strong>记忆中的时间偏好</strong><small>填入时段不会勾选记忆原文</small></div>
      {windows.map(({ memory, next, same }) => <div key={memory.key} className="pa-between">
        <div><span>{memory.body}</span><small>{next.weekdays ? '周一至周五' : '每天'} {next.clock} 开始 · {next.minutes} 分钟</small></div>
        <button className="a-btn" disabled={same} onClick={() => updateSchedule(next)}>{same ? '时段一致' : '填入时段'}</button>
      </div>)}
    </div>}
  </>;
  const footer = <div className="pa-footer">
    {(error || (actionError && (stage !== 'goal' || !!goal.trim()))) && <p role="alert" className="pa-warn">{error || actionError}</p>}
    <div className="pa-between">
      {generating ? <Generating stop={stop} plan /> :
        <>
          <button className="pa-plain" disabled={!!busy} onClick={() => stage === 'goal' || (moving && stage === 'edit') ? close() : to(stage === 'edit' ? 'goal' : 'edit')}>
            <ArrowLeft size={15} />{stage === 'goal' || (moving && stage === 'edit') ? '取消' : stage === 'edit' ? '修改目标' : '返回编辑'}
          </button>
          {stage === 'goal' && <div className="pa-row">
            {draft.steps.length ? <button className="a-btn" disabled={disable} onClick={() => to('edit')}>保留已有步骤</button> :
              <button className="pa-plain" disabled={disable} onClick={() => fill({ title: goal.trim().slice(0, 48), steps: [
                { title: '', detail: '', minutes: Math.min(20, schedule.minutes) },
              ] }, 'manual')}><FilePenLine size={15} />手动填写</button>}
            <button className={target ? 'a-btn' : 'a-btn a-primary'} disabled={disable}
              onClick={() => fill(quickDraft(goal, schedule.minutes), 'template')}><ListPlus size={16} />快速拆分</button>
            {target && <button className="a-btn a-primary" disabled={disable} onClick={generate}><WandSparkles size={16} />AI 拆解</button>}
          </div>}
          {stage === 'edit' && <button className="a-btn a-primary" disabled={disable} onClick={previewPlan}>
            {busy ? '正在安排…' : moving ? '预览重排' : '预览时间表'}<ArrowRight size={16} /></button>}
          {stage === 'preview' && preview && <div className="pa-row">
            {!moving && <button className="a-btn" disabled={!!busy} onClick={() => submit(false)}>仅存草稿</button>}
            <button className="a-btn a-primary" disabled={!!busy || !!preview.late_days} onClick={() => submit(true)}>
              <Check size={16} />{busy ? '正在保存…' : moving ? '确认重排' : `确认创建 ${preview.slots.length} 条待办`}</button>
          </div>}
        </>}
    </div>
  </div>;
  return <Modal wide title={moving ? '重排剩余步骤' : current ? '编辑计划草稿' : '新建行动计划'}
    close={() => { if (generating) stop(); if (!busy || generating) close(); }} footer={footer}>
    <div ref={anchor} className="pa-form">
      <div className="pa-stages">{(Object.keys(pages) as Stage[]).filter(s => !moving || s !== 'goal').map((s, index) =>
        <span key={s} aria-current={s === stage ? 'step' : undefined}>{index > 0 && <ChevronRight size={15} />}{index + 1} · {moving && s === 'edit' ? '调整时段' : pages[s]}</span>)}</div>
      <fieldset className="pa-form" disabled={!!busy}>
        {stage === 'goal' && <>
          <label className="pa-label">想完成什么？
            <textarea className="pa-field" rows={3} value={goal} placeholder={examples[0]} onChange={e => updateGoal(e.target.value)} />
          </label>
          {!goal && <div className="pa-row">{examples.map(e => <button key={e} className="pa-chip" onClick={() => updateGoal(e)}>{e}</button>)}</div>}
          {scheduleFields}
          {target && <>
            <MemoryPicker items={items} query={goal} value={selected} change={setSelected} />
            <Destination target={target}>点击「AI 拆解」会发送目标、每天可用时长和勾选的记忆。请先移除敏感内容。</Destination>
          </>}
          <p className="pa-help"><CircleHelp size={16} />快速拆分使用内置模板，手动填写从空白开始。两者都不会调用模型。{draft.steps.length > 0 && '重新拆分会替换正在编辑的步骤。'}</p>
        </>}
        {stage === 'edit' && (moving ? <>
          <strong>{request.current.title}</strong>
          <p>只会移动仍未完成的待办。已完成的步骤和笔记保持原样。</p>
          {scheduleFields}
        </> : <>
          <div className="pa-between"><span className="pa-tag">{source === 'ai' ? 'AI 草稿' : source === 'template' ? '快速拆分' : '手动填写'}</span>
            <span className="pa-faint">{draft.steps.length} 步 · 约 {draft.steps.reduce((n, s) => n + s.minutes, 0)} 分钟</span></div>
          {scheduleFields}
          <StepEditor draft={draft} change={setDraft} minutes={schedule.minutes} />
        </>)}
        {stage === 'preview' && preview && <>
          <h3>{draft.title}</h3>
          <TimePreview now={now} preview={preview} steps={draft.steps} before={moving ? current : undefined} />
          <p className="pa-help"><CircleHelp size={16} />{moving ? '确认后会直接修改这些待办的时间，不会生成副本。' :
            '确认后会写入「我的记录」的待办。整批待办尚未改动时，可从计划详情撤回。'}</p>
        </>}
      </fieldset>
    </div>
  </Modal>;
}
