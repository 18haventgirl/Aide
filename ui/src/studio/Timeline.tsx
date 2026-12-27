import { useState } from 'react';
import { Activity, ChevronDown, ChevronRight, ClipboardList, HeartPulse, Pill } from 'lucide-react';
import { day, displayFact, labels, leadingFact, recordTitle, shortDate, type Citation, type EvidenceRecord } from './model';

const icons = { visit: ClipboardList, symptom: Activity, medication: Pill, vital: HeartPulse };
const kinds = ['visit', 'vital', 'symptom', 'medication'] as const;

export function Timeline({ records, inspect }: { records: EvidenceRecord[]; inspect: (c: Citation) => void }) {
  const [type, filter] = useState('');
  const [limit, more] = useState(5);
  const rows = records.filter(record => !type || record.type === type);
  const years = new Set(records.map(record => record.at.slice(0, 4))).size;
  return <section className="a-card a-timeline" aria-label="近期记录">
    <div className="a-between">
      <h2>近期记录<small>{rows.length}</small></h2>
      <label className="a-period"><select value={type} onChange={e => { filter(e.target.value); more(5); }} aria-label="记录类型">
        <option value="">全部类型</option>{kinds.map(key => <option key={key} value={key}>{labels[key]}</option>)}
      </select><ChevronDown size={14} /></label>
    </div>
    <ol>{rows.slice(0, limit).map(record => {
      const Icon = icons[record.type];
      const fact = leadingFact(record);
      const description = record.type === 'vital'
        ? record.facts.filter(f => ['temperature_c', 'pulse_bpm'].includes(f.key)).map(f => f.label + ' ' + displayFact(f)).join(' ')
        : fact?.value;
      return <li key={record.id}>
        <button onClick={() => fact && inspect({ record, fact })} disabled={!fact}>
          <time dateTime={record.at}>{years > 1 ? day(record.at) : shortDate(record.at)}
            <small>{record.precision === 'minute' ? record.at.slice(11, 16) : record.precision === 'day' ? '仅日期' : '记录时间'}</small>
          </time>
          <span className="a-type-icon" data-type={record.type}><Icon size={19} /></span>
          <span className="a-event-info"><strong>{recordTitle(record)}</strong><span>{description || '未填写详情'}</span></span>
          {record.facts.some(f => f.kind === 'edited') && <em data-kind="edited">有更正</em>}
          <ChevronRight size={17} />
        </button>
      </li>;
    })}</ol>
    {rows.length === 0 && <div className="a-empty">暂无此类记录</div>}
    {rows.length > limit && <button className="a-more" onClick={() => more(limit + 10)}>显示更多记录 <ChevronDown size={14} /></button>}
  </section>;
}
