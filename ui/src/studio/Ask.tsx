import { useEffect, useRef, useState } from 'react';
import { ArrowRight, ArrowUp, ChevronDown, FileSearch, LockKeyhole, ScanSearch, Sparkles, Waypoints } from 'lucide-react';
import { citationKey, displayFact, provenance, shortDate, type Citation, type EvidenceRecord } from './model';
import { openEngine, type SearchEngine } from './engine';
import type { Answer } from './search';
import { chinaToday } from '../lib/health-records';
import { Wave } from './Wave';

const examples = [
  ['咳嗽变化', '这几次就诊，咳嗽有什么变化？'],
  ['体温筛选', '哪些体温超过 37.5 ℃？'],
  ['上次医嘱', '最近一次的医嘱是什么？'],
  ['过敏史', '过敏史有变化吗？'],
];
const personal = [
  ['最新体温', '上次测得的体温是多少？'],
  ['上次医嘱', '最近一次的医嘱是什么？'],
  ['过敏史', '过敏史有变化吗？'],
];

export function Ask({ records, demo, citations, inspect }: {
  records: EvidenceRecord[]; demo: boolean; citations: Map<string, Citation>; inspect: (item: Citation) => void;
}) {
  const engine = useRef<SearchEngine | null>(null);
  const question = useRef(demo ? examples[0][1] : '');
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(demo);
  const [reply, setReply] = useState<{ answer: Answer; threaded: boolean; records: EvidenceRecord[] }>();
  const [sample, setSample] = useState(demo);
  const [open, setOpen] = useState(false);
  const [expanded, expand] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const search = openEngine(records, demo ? records[0].at.slice(0, 10) : chinaToday(), (answer, threaded) => {
      setReply({ answer, threaded, records });
      setBusy(false);
    });
    engine.current = search;
    if (question.current) search.search(question.current);
    return () => { search.close(); engine.current = null; };
  }, [records, demo]);

  function ask(value: string) {
    const normalized = value.trim();
    if (!normalized || !engine.current) return;
    question.current = normalized;
    setDraft('');
    setOpen(false);
    expand(false);
    setSample(false);
    setBusy(true);
    engine.current.search(normalized);
  }
  const answer = !busy && records === reply?.records ? reply.answer : undefined;
  const matches = answer?.keys.flatMap(key => citations.get(key) ?? []) ?? [];
  const trace = answer?.trace;
  const orders = { chronological: '时间顺序', latest: '最近记录', relevance: '相关程度', highest: '数值最高', lowest: '数值最低', extremes: '数值极值', earliest: '最早记录' };

  return <section className="a-card a-ask" aria-label="问问档案" id="ask-records">
    <div className="a-ask-hero">
      <Wave />
      <div className="a-between">
        <h2><Sparkles size={20} fill="currentColor" strokeWidth={1.3} />问问档案</h2>
        <span className="a-lock"><LockKeyhole size={13} />本机检索</span>
      </div>
      <form onSubmit={e => { e.preventDefault(); ask(draft); }} role="search">
        <input aria-label="搜索档案" ref={input} type="search" maxLength={160} value={draft} onChange={e => setDraft(e.target.value)}
          placeholder="输入问题，查找记录中的原文" autoComplete="off" spellCheck="false" />
        <button aria-label="提交问题" disabled={!draft.trim()}><ArrowUp size={20} strokeWidth={2.4} /></button>
      </form>
    </div>
    <div className="a-ask-content">
      <div className="a-chips">
        {(demo ? examples : personal).map(([label, query]) => <button key={label}
          onClick={() => ask(query)} aria-pressed={answer?.question === query}>{label}</button>)}
      </div>
      <div aria-live="polite" aria-busy={busy}>
        {answer ? <>
          <div className="a-question">
            <small>{sample ? '示例提问' : '你的问题'}</small>
            <h3>{answer.question}</h3>
            {answer.trace.range && <small>检索日期 · {answer.trace.range}</small>}
            {answer.trace.condition && <small>数值筛选 · {answer.trace.condition}</small>}
          </div>
          {matches.length ? <>
            <div className="a-answer-count"><span>找到 {matches.length} 条相关记录</span><span>{orders[answer.trace.order]}</span></div>
            <ol className="a-results">{(expanded ? matches : matches.slice(0, 5)).map((item, i) =>
              <li key={citationKey(item)}>
                <button onClick={() => inspect(item)}>
                  <span className="a-number">{i + 1}</span>
                  <span className="a-hit-info">
                    <b>{shortDate(item.record.at)}</b> · {item.fact.label}
                    {item.fact.kind !== 'source' && <em data-kind={item.fact.kind}>{provenance[item.fact.kind]}</em>}
                  </span>
                  <span className="a-hit-text">{displayFact(item.fact)}</span>
                  <ArrowRight className="a-open-hit" size={16} />
                </button>
              </li>)}</ol>
            {matches.length > 5 && <button className="a-link" aria-expanded={expanded}
              onClick={() => expand(value => !value)}>{expanded ? '收起' : '查看其余 ' + (matches.length - 5) + ' 条记录'}</button>}
          </> : <div className="a-empty a-no-answer">
            <FileSearch /><h3>{answer.outcome === 'out_of_scope' ? '这里只能查找已有记录' : answer.outcome === 'unsupported' ? '请拆分筛选条件' : '没有找到匹配的记录'}</h3>
            <p>{answer.outcome === 'out_of_scope' ? '无法提供诊断或用药建议。可以试着查找上次就诊的医嘱。' : answer.outcome === 'unsupported' ? '可以试试“体温高于 37.5 度”或“上周心率低于 80”。' : '试试病历里的关键词或具体日期。没有匹配结果并不代表没有发生。'}</p>
            <button className="a-link" onClick={() => { setDraft(answer.question); input.current?.focus(); }}>修改问题</button>
          </div>}
        </> : busy ? <p className="a-status" role="status">正在检索档案…</p> :
          <div className="a-empty"><ScanSearch /><h3>在档案中查找答案</h3><p>用关键词、日期或上方的问题开始检索。点击结果可核对原文与更正记录。</p></div>}
      </div>
      {trace && answer?.outcome !== 'out_of_scope' && <div className="a-trace">
        <button aria-expanded={open} onClick={() => setOpen(!open)}>
          <Waypoints size={16} />检索过程<span>{trace.elapsed < .01 ? '< 0.01' : trace.elapsed} ms</span><ChevronDown size={15} />
        </button>
        {open && <dl>
          <dt>执行环境</dt><dd>{reply?.threaded ? 'Web Worker' : '浏览器主线程'}</dd>
          <dt>索引规模</dt><dd>{trace.indexed} 个字段</dd>
          <dt>关键词匹配</dt><dd>BM25 · {trace.lexical}</dd>
          <dt>字段匹配</dt><dd>{trace.topic} · {trace.structured}</dd>
          <dt>合并与过滤</dt><dd>RRF · {trace.candidates} 个候选</dd>
          <dt>展示顺序</dt><dd>{orders[trace.order]}</dd>
        </dl>}
      </div>}
      <p className="a-privacy">问题在当前浏览器内处理。结果仅供核对记录，不能用于诊断。</p>
    </div>
  </section>;
}
