import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, RefreshCw, X } from 'lucide-react';
import type { Page, ModelTarget } from '../studio/Navigation';
import { personalApi, useOperation, type useAssistant } from './api';
import { MemoryEditor, MemoryLibrary } from './Memory';
import { Planner } from './Planner';
import { ConfirmPlan, Delivery, LinkedNote, Plans, type Actions, type Request } from './Plans';
import { CalendarDialog } from './CalendarDialog';
import { Today } from './Today';

type Props = {
  page: Page; navigate: (next: Page, tab?: 'notes' | 'todos') => void; user: string; target?: ModelTarget; chat?: (value: string) => void;
  context: ReturnType<typeof useAssistant>; request?: Request; edit: (r?: Request) => void;
  planKey?: string; view: (key?: string) => void;
};

export function PersonalSpace({ page, navigate, user, target, chat, context, request, edit, planKey, view }: Props) {
  const { data, error, refresh } = context;
  const [notice, setNotice] = useState('');
  const op = useOperation();
  const scroller = useRef<HTMLDivElement>(null);
  const visible = page === 'today' || page === 'plans' || page === 'memory';
  useEffect(() => { scroller.current?.scrollTo({ top: 0 }); }, [page, planKey]);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(''), 4800);
    return () => clearTimeout(timer);
  }, [notice]);
  function close() { edit(); }
  function saved(message: string) {
    close(); setNotice(message); op.setError('');
    void refresh();
  }
  function savedPlan(message: string, key?: string) {
    saved(message); view(key);
  }
  const actions: Actions = {
    edit, view, busy: !!op.busy, records: tab => navigate('personal', tab),
    complete: (plan, step) => void op.run('step', async () => {
      await personalApi.act(plan, step, { operation: step.done ? 'reopen' : 'complete' });
      saved(step.done ? '已重新打开这一步。' : '已完成，待办状态已同步。');
    }),
    quiet: (plan, operation) => void op.run('quiet', async () => {
      await personalApi.manage(plan, operation);
      saved(operation === 'snooze' ? '今天暂停这个计划的建议，明天自动恢复。' : '已恢复这个计划的建议。');
    }),
  };
  const problem = op.error || error;
  if (!data && !visible && !request) return null;
  if (!data) return <div className="a-empty" role={error ? 'alert' : 'status'}>{error || '正在整理今天的安排…'}
    {error && <button className="a-btn" onClick={() => { close(); void refresh(); }}>重试</button>}</div>;
  const { plans, memories: items, now } = data;
  return <>
    {visible && <div ref={scroller} className="pa-scroll" tabIndex={-1}>
      <div className="pa-wrap">
        {problem && <div role="alert" className="pa-between pa-warn">{problem}
          <button className="pa-plain" onClick={() => { op.setError(''); void refresh(); }}><RefreshCw size={15} />刷新</button></div>}
        {page === 'today' && <Today data={data} user={user} chat={chat} actions={actions} memory={() => navigate('memory')}
          finish={task => void op.run('complete', async () => { await personalApi.complete(task); saved('待办已完成。'); })} />}
        {page === 'plans' && <Plans plans={plans} current={plans.find(p => p.key === planKey)} actions={actions} now={now} />}
        {page === 'memory' && <MemoryLibrary items={items} now={now} edit={edit} saved={saved} />}
      </div>
    </div>}
    {!!notice && <div className="pa-feedback" role="status"><CheckCircle2 size={18} />{notice}
      <button aria-label="收起提示" onClick={() => setNotice('')}><X size={16} /></button></div>}
    {request?.kind === 'memory' && <MemoryEditor request={request} close={close} saved={saved} />}
    {(request?.kind === 'plan' || request?.kind === 'move') && <Planner request={request} now={now} items={items} target={target} close={close} saved={savedPlan} />}
    {request?.kind === 'note' && <LinkedNote plan={request.plan} step={request.step} close={close} records={actions.records} />}
    {request?.kind === 'delivery' && <Delivery plan={request.plan} step={request.step} target={target} items={items} close={close} saved={saved} />}
    {request?.kind === 'calendar' && <CalendarDialog plan={request.plan} now={request.now} close={close} refresh={refresh} />}
    {request?.kind === 'confirm' && <ConfirmPlan plan={request.plan} action={request.action} close={close} saved={savedPlan} />}
  </>;
}
