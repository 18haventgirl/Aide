import { useState } from 'react';
import { CalendarDays, Download, ShieldCheck } from 'lucide-react';
import { Modal } from '../studio/Reader';
import { personalApi, useOperation } from './api';
import { alertPossible, calendarFile, calendarItems } from './calendar';
import { interval, type Plan } from './domain';

function download(contents: string) {
  const url = URL.createObjectURL(new Blob([contents], { type: 'text/calendar;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'Aide-schedule.ics';
  document.body.appendChild(link);
  try { link.click(); } finally {
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
}

export function CalendarDialog({ plan, now, close, refresh }: {
  plan: Plan; now: string; close: () => void; refresh: () => void;
}) {
  const [titles, include] = useState(false);
  const [alert, remind] = useState(false);
  const [preview] = useState(() => calendarItems(plan, now));
  const [stale, changed] = useState(false);
  const { run, busy, error, stop } = useOperation();
  const possible = preview.filter(s => alertPossible(s.start, now)).length;
  function cancel() { stop(); close(); }
  function exportPlan() {
    void run('calendar', async signal => {
      const latest = await personalApi.read(signal);
      if (signal.aborted) return;
      const current = latest.plans.find(p => p.key === plan.key);
      if (!current || current.version !== plan.version || JSON.stringify(preview) !== JSON.stringify(calendarItems(current, latest.now))
        || (alert && possible !== preview.filter(s => alertPossible(s.start, latest.now)).length)) {
        changed(true);
        return;
      }
      download(calendarFile(current, latest.now, { titles, alert }));
      close();
    });
  }
  return <Modal title="导出到日历" subtitle="在设备日历中打开 .ics 文件即可导入" close={cancel}
    footer={<>
      <button className="a-btn" onClick={cancel}>取消</button>
      {stale ? <button className="a-btn a-primary" onClick={() => { cancel(); refresh(); }}>返回并刷新</button> :
        <button className="a-btn a-primary" disabled={!!busy || !preview.length} onClick={exportPlan}>
          <Download size={16} />{busy ? '正在核对…' : '下载日历文件'}</button>}
    </>}>
    <div className="pa-form pa-export">
      <strong><CalendarDays size={18} />{preview.length} 个未开始的步骤 · 北京时间</strong>
      <ol>{preview.map(s => <li key={s.position}><span>{titles ? s.title : '专注时间'}</span><time>{interval(s, now)}</time></li>)}</ol>
      <label className="pa-check"><input disabled={!!busy || stale} type="checkbox" checked={titles} onChange={e => include(e.target.checked)} />
        在日历中显示步骤名称</label>
      {possible > 0 && <label className="pa-check"><input disabled={!!busy || stale} type="checkbox" checked={alert} onChange={e => remind(e.target.checked)} />
        提前 10 分钟提醒（{possible} 个时段，取决于日历设置）</label>}
      <p className="pa-help"><ShieldCheck size={17} />不含步骤说明、笔记或长期记忆。导入后不会自动同步，改期后请在日历中核对，避免重复。</p>
      {stale && <p role="alert" className="pa-warn">计划或可用时段有变化，本次没有下载。请重新核对。</p>}
      {error && <p role="alert" className="pa-warn">{error}</p>}
    </div>
  </Modal>;
}
