import { useState } from 'react';
import { ArrowRight, ArrowUpRight, Columns2, ScanLine } from 'lucide-react';
import { compareFields, day, displayFact, provenance, recordTitle, type Citation, type EvidenceRecord, type Fact } from './model';

function Cell({ record, fact, inspect }: { record: EvidenceRecord; fact?: Fact; inspect: (c: Citation) => void }) {
  if (!fact) return <span className="a-missing">未记录</span>;
  return <button onClick={() => inspect({ record, fact })} className="a-compare-value">
    <span>{displayFact(fact)}</span>
    <small><em data-kind={fact.kind}>{provenance[fact.kind]}</em><ArrowUpRight size={14} /></small>
  </button>;
}

export function Compare({ records, inspect, start }: { records: EvidenceRecord[]; inspect: (c: Citation) => void; start: () => void }) {
  const visits = records.filter(r => r.type === 'visit');
  const [choice, choose] = useState<number[]>([]);
  const [changes, showChanges] = useState(true);
  if (visits.length < 2) return <section className="a-empty a-card a-blank">
    <Columns2 /><h2>至少需要两次就诊记录</h2><p>目前有 {visits.length} 次。导入病历或手动添加就诊记录后，就可以逐项核对了。</p>
    <button className="a-btn a-primary" onClick={start}><ScanLine size={17} />导入病历</button>
  </section>;
  const right = visits.find(v => v.id === choice[1]) ?? visits[0];
  const left = visits.find(v => v.id === choice[0] && v !== right) ?? visits.find(v => v !== right)!;
  const pairs = [left, right];
  const rows = compareFields(left, right);
  const filtered = rows.filter(r => !changes || r.change !== 'same');
  return <section className="a-card a-compare">
    <div className="a-pair">
      {pairs.map((v, i) => <label key={i}>
        <small>{i ? '对照记录' : '基准记录'}</small>
        <select aria-label={i ? '对照记录' : '基准记录'} value={v.id}
          onChange={event => choose(pairs.map((r, n) => n === i ? Number(event.target.value) : r.id))}>
          {visits.map((entry, index) => <option key={entry.id} value={entry.id} disabled={entry === pairs[1 - i]}>
            {day(entry.at)} · {recordTitle(entry)} #{visits.length - index}
          </option>)}
        </select>
      </label>)}
      <button className="a-icon" aria-label="交换两次就诊" title="交换两次就诊" onClick={() => choose([right.id, left.id])}>
        <ArrowRight size={19} />
      </button>
    </div>
    <div className="a-between a-comparison-options">
      <p>文字不同 <b>{rows.filter(r => r.change === 'changed').length}</b> 项 · 单侧缺失 <b>{rows.filter(r => r.change === 'missing').length}</b> 项</p>
      <label className="a-check"><input type="checkbox" checked={changes} onChange={e => showChanges(e.target.checked)} />隐藏相同项</label>
    </div>
    {filtered.length ? <div className="a-compare-table">
      {filtered.map(row => <div className="a-compare-row" key={row.key}>
        <h3>{row.label}<small data-change={row.change}>{{ missing: '单侧缺失', same: '文字相同', changed: '文字不同' }[row.change]}</small></h3>
        <Cell record={left} fact={row.left} inspect={inspect} />
        <Cell record={right} fact={row.right} inspect={inspect} />
      </div>)}
    </div> : <div className="a-empty"><h3>{rows.length ? '所选字段的文字完全一致' : '没有可对比的字段'}</h3></div>}
    <p className="a-privacy">只对比字段文字。未记录的内容不能视为否认，也不能据此推断病情变化。</p>
  </section>;
}
