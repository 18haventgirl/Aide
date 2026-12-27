import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Brain, CalendarDays, Check, CheckCircle2, Circle, Clock3, FileText, RefreshCcw, Sparkles, Sunrise } from 'lucide-react';
import { AppLogo } from '../components/app-logo';
import { Modal } from '../studio/Reader';
import { addDays, interval, quickDraft, type Slot } from './domain';
import { Brief, SectionHeading } from './Brief';

const stories = [
  { name: '项目分享', goal: '周五前准备一场项目分享', first: '面向第一次接触项目的同事，用一个真实问题引出方案。\n\n一、以前怎样解决，哪里最花时间？\n二、用一个具体例子演示新的做法。\n三、比较过程和结果，说明还需要验证的部分。' },
  { name: '英语复习', goal: '这周开始复习英语', first: '今日摸底练习\n\n用英语描述最近解决的一件小事，录音一分钟。\n回听时标出三个停顿，尝试用更简单的词重述。' },
  { name: '周末旅行', goal: '安排一次周末旅行', first: '两天一夜 · 出发前要确认\n\n周六上午出发，周日傍晚返回。\n预算分为往返交通、住宿、餐食和机动四项。优先确定可退订住宿，再核对往返班次。' },
];
const now = '2026-04-13T08:30:00';

function Sample({ offline }: { offline: boolean }) {
  const [story, choose] = useState(0);
  const [remember, toggle] = useState(true);
  const [started, start] = useState(false);
  const [done, setDone] = useState(0);
  const [note, show] = useState(false);
  const [hasNote, keep] = useState(false);
  const current = stories[story];
  const budget = remember ? 45 : 60;
  const { steps } = quickDraft(current.goal, budget);
  const step = steps[done];
  let day = 0, elapsed = 0;
  const slot = (offset: number) => addDays(now, day) + 'T' + (remember ? '19' : '09') + ':' + String(offset).padStart(2, '0');
  const slots: Slot[] = steps.map(s => {
    if (elapsed + s.minutes > budget) { day++; elapsed = 0; }
    const start = slot(elapsed);
    elapsed += s.minutes;
    return { start, end: elapsed === 60 ? addDays(now, day) + 'T10:00' : slot(elapsed) };
  });
  function reset() { start(false); toggle(true); setDone(0); keep(false); show(false); }
  return <div className="pa-stack">
    <Brief now={now} user="小林" caption={!started ? '选一件想做的事，看看 Aide 会怎样安排。' : step ? '按你的节奏，接着做下一步吧。' : '全部完成，今天又向前走了一步。'}>
      <div className="pa-composer pa-trial">
        <div className="pa-row"><Sparkles size={21} /><strong>{current.goal}</strong></div>
        <div className="pa-between">
          {started ? <span className="pa-row"><CheckCircle2 size={16} />示例进度 · 已完成 {done} / {steps.length} 步</span> :
            <div className="pa-row">{stories.map((s, i) => <button key={s.name} className="pa-chip" onClick={() => choose(i)} aria-pressed={story === i}>{s.name}</button>)}</div>}
          {!started ? <button className="a-btn a-primary" onClick={() => start(true)}>确认示例计划<ArrowRight size={16} /></button> :
            <button className="a-btn" onClick={reset}><RefreshCcw size={16} />重新体验</button>}
        </div>
      </div>
    </Brief>
    <div className="pa-columns">
      <div className="pa-stack">
        {started && <section className="pa-card pa-focus" aria-live="polite">
          <SectionHeading title={step ? '建议先做' : '全部步骤已完成'} icon={<Sunrise size={19} />} />
          {step ? <><h3>{step.title}</h3><div className="pa-row pa-meta"><Clock3 size={15} />{interval(slots[done], now)}</div><p>{step.detail}</p>
            <div className="pa-row">{!done && <button className="a-btn a-primary" onClick={() => show(true)}><FileText size={16} />查看示例草稿</button>}
              <button className="a-btn" onClick={() => setDone(done + 1)}><Check size={16} />标为完成</button></div>
          </> : <p>登录后就能用自己的目标、偏好和真实待办继续。</p>}
          {hasNote && <button className="pa-plain" onClick={() => show(true)}><FileText size={15} />查看已保存的示例笔记</button>}
        </section>}
        <section className="pa-card">
          <SectionHeading title={started ? '行动计划' : '时间表预览'} icon={<CalendarDays size={18} />} />
          <ol className="pa-preview">{steps.map((s, i) => <li key={s.title} data-complete={done > i}>
            <b>{done > i ? <Check size={16} /> : i + 1}</b><div><strong>{s.title}</strong>
              <div className="pa-row"><time>{interval(slots[i], now)}</time><span>· {s.minutes} 分钟</span></div>{!started && <p>{s.detail}</p>}</div>
          </li>)}</ol>
        </section>
      </div>
      <div className="pa-stack">
        <section className="pa-card pa-start"><SectionHeading title="长期记忆" icon={<Brain size={18} />} />
          <p>我晚上七点开始专注，每次留出 45 分钟。</p>
          {!started ? <label className="pa-check pa-pref"><input type="checkbox" checked={remember} onChange={() => toggle(!remember)} />这次参考这条记忆</label>
            : <div className="pa-row pa-meta">{remember ? <CheckCircle2 size={16} /> : <Circle size={16} />}{remember ? '已参考偏好' : '这次没有参考偏好'}</div>}
          <div className="pa-hint">{remember ? '按这个习惯安排在 19:00 至 19:45。' : '使用默认时段 09:00 至 10:00。'}共需 {day + 1} 天。</div>
        </section>
        <section className="pa-card pa-start"><h2>这是虚构示例</h2>
          <p>体验按记忆排程、确认和完成步骤。内容仅保留在当前页面，不调用模型。{offline ? '离线版无需账号，刷新后重置。' : '登录后可使用个人空间。'}</p>
          <Link className="pa-plain" to="/demo">体验健康档案 <ArrowRight size={16} /></Link>
        </section>
      </div>
    </div>
    {note && <Modal title={hasNote ? '示例笔记' : '示例草稿'} close={() => show(false)}
      footer={<><button className="a-btn" onClick={() => show(false)}>返回</button>
        {!hasNote && <button className="a-btn a-primary" onClick={() => { keep(true); setDone(1); show(false); }}>保存示例笔记并完成</button>}</>}>
      <div className="pa-form"><strong>{steps[0].title}</strong><blockquote>{current.first}</blockquote></div>
    </Modal>}
  </div>;
}

export default function Tour({ signedIn, offline = false }: { signedIn: boolean; offline?: boolean }) {
  return <div className="app-shell a-shell pa-tour">
    <header><div className="pa-wrap pa-between">
      <div className="pa-row"><AppLogo /><span className="pa-tag">虚构示例</span></div>
      {offline ? <a className="a-btn a-primary" href="https://github.com/18haventgirl/Aide/tree/feature/aide-personal-agent"
        target="_blank" rel="noreferrer noopener">查看项目<ArrowRight size={16} /></a> :
        <Link className="a-btn a-primary" to={signedIn ? '/workspace' : '/login'}>{signedIn ? '返回个人空间' : '登录个人空间'}<ArrowRight size={16} /></Link>}
    </div></header>
    <main className="pa-scroll"><div className="pa-wrap"><Sample offline={offline} /></div></main>
  </div>;
}
