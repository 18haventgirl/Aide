import { useId, useRef, useState } from 'react';
import { FileText, CheckSquare, Activity } from 'lucide-react';
import { NotesPanel } from './notes-panel';
import { TodosPanel } from './todos-panel';
import type { PersonDataTab } from '../lib/types';
import { HealthRecordsPanel } from './health-records-panel';

const tabs = [
  ['notes', FileText, '笔记'],
  ['todos', CheckSquare, '待办'],
  ['health', Activity, '身体状况'],
] as const;

interface Props { userId: number; initial?: PersonDataTab; refresh: () => void }

export function PersonDataPanel({ userId, initial = 'notes', refresh }: Props) {
  const [active, choose] = useState<PersonDataTab>(initial);
  const id = useId();
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  return <div className="pa-scroll pa-records">
    <div className="pa-wrap">
      <header className="pa-heading"><h1>我的记录</h1>
        <p>查看计划中的待办、保存的笔记和日常测量。</p></header>
      <div className="pa-record-tabs" role="tablist" aria-label="个人数据分类">
        {tabs.map(([tab, Icon, label], i) => <button key={tab} ref={node => { buttons.current[i] = node; }}
          role="tab" id={id + tab} aria-selected={active === tab} tabIndex={active === tab ? 0 : -1}
          aria-controls={id + '-panel-' + tab} onClick={() => choose(tab)} onKeyDown={e => {
            const n = tabs.length;
            const target = ({ ArrowLeft: (i + n - 1) % n, ArrowRight: (i + 1) % n, Home: 0, End: n - 1 } as Record<string, number>)[e.key];
            if (target === undefined) return;
            e.preventDefault();
            choose(tabs[target][0]); buttons.current[target]?.focus();
          }}>
          <Icon size={17} />{label}
        </button>)}
      </div>
      {tabs.map(([tab]) => <section key={tab} role="tabpanel" id={id + '-panel-' + tab} aria-labelledby={id + tab}
        hidden={tab !== active} className={tab === 'health' ? 'pa-card pa-health-log' : 'pa-record-pane'}>
        {tab === active && (tab === 'notes' ? <NotesPanel userId={userId} changed={refresh} /> :
          tab === 'todos' ? <TodosPanel userId={userId} changed={refresh} /> :
            <HealthRecordsPanel userId={userId} />)}
      </section>)}
    </div>
  </div>;
}
