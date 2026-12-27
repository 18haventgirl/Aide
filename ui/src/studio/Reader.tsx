import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { BookmarkCheck, BookmarkPlus, Check, FileText, ListChecks, X } from 'lucide-react';
import type { AccountTools } from './account';
import type { SourceLine } from '../services/medicalDocumentAPI';
import { citationKey, day, displayFact, fullDate, labels, provenance, recordTitle,
  type Citation, type EvidenceRecord, type Fact, type Snapshot } from './model';

export function Modal({ title, subtitle, close, children, footer, wide = false }: {
  title: string; subtitle?: string; close: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  return <dialog ref={dialog} aria-labelledby={id} className={`a-dialog${wide ? ' a-wide' : ''}`}
    onCancel={event => { event.preventDefault(); close(); }}
    onClick={event => { if (event.target === event.currentTarget) close(); }}>
    <div className="a-dialog-surface">
      <header className="a-between">
        <div><h2 id={id}>{title}</h2>{subtitle && <p>{subtitle}</p>}</div>
        <button className="a-icon" aria-label="关闭" onClick={close}><X size={20} /></button>
      </header>
      <div className="a-dialog-body">{children}</div>
      {footer && <footer>{footer}</footer>}
    </div>
  </dialog>;
}

function Lines({ lines, fact }: { lines: SourceLine[]; fact: Fact }) {
  const focus = useRef<HTMLLIElement>(null);
  useEffect(() => { focus.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }, [fact, lines]);
  const cited = lines.filter(line => fact.refs.includes(line.id));
  const pages = [...new Set(cited.map(line => line.page))].join('、');
  return <section className="a-source">
    <h3><FileText size={17} />{fact.kind === 'edited' ? '更正前的原文' : '文档原文'}
      {pages && <span>第 {pages} 页 · {cited.length} 行</span>}</h3>
    {!cited.length && <p className="a-warning">该字段没有可定位的原文。</p>}
    <ol tabIndex={0} aria-label="提取的原文行">{lines.map(line => <li key={line.id}
      ref={line.id === cited[0]?.id ? focus : undefined} data-cited={cited.includes(line)}>
      <small>{line.id.replace(/^p(\d+)-l(\d+)$/, '$1 · $2')}</small>
      <span>{line.text}</span>
      {line.method === 'ocr' && <b>OCR</b>}
    </li>)}</ol>
    <p>行首为页码与行号。标为 OCR 的内容请与原件核对。</p>
  </section>;
}

export function Reader({ initial, sources, getDocument, close, pins, toggle, showBrief }: {
  initial: Citation; sources?: Snapshot['sources']; getDocument?: AccountTools['document']; close: () => void; pins: string[];
  toggle: (item: Citation) => void; showBrief: () => void;
}) {
  const { record } = initial;
  const [fact, choose] = useState(initial.fact);
  const [lines, setLines] = useState<SourceLine[] | undefined>(record.document ? sources?.[record.document] : undefined);
  const [error, setError] = useState(false);
  const [attempt, retry] = useState(0);
  const pinned = pins.includes(citationKey({ record, fact }));
  const date = fullDate(record.at) + (record.precision === 'minute' ? ` ${record.at.slice(11, 16)}` :
    record.precision === 'unknown' ? ' · 按记录时间' : '');
  useEffect(() => {
    if (!record.document || sources || !getDocument) return;
    let active = true;
    getDocument(record.document).then(document => {
      if (active && document.health_record_id === record.id) setLines(document.result.source_lines);
      else if (active) setError(true);
    }).catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, [getDocument, sources, record, attempt]);

  return <Modal title={recordTitle(record)} subtitle={`${date} · ${labels[record.type]} · 版本 ${record.revision}`} close={close}
    wide={!!record.document} footer={<>
      <button className="a-link" onClick={showBrief}><ListChecks size={16} />复诊清单 ({pins.length})</button>
      <button className={`a-btn ${pinned ? '' : 'a-primary'}`} onClick={() => toggle({ record, fact })}>
        {pinned ? <BookmarkCheck size={17} /> : <BookmarkPlus size={17} />}{pinned ? '从清单移除' : '加入复诊清单'}
      </button>
    </>}>
    <div className={record.document ? 'a-reader' : ''}>
      <div>
        <div className="a-chips" aria-label="选择字段">
          {record.facts.map(f => <button key={f.key} aria-pressed={fact.key === f.key} onClick={() => choose(f)}>
            {f.label}{pins.includes(citationKey({ record, fact: f })) && <Check size={13} />}
          </button>)}
        </div>
        <div className="a-quote">
          <span>{fact.label} <em data-kind={fact.kind}>{provenance[fact.kind]}</em></span>
          <p>{displayFact(fact)}</p>
        </div>
        {fact.kind === 'edited' && <p className="a-warning">这段内容经过人工修改。原文仅用于对照，不能证明修改后的内容。</p>}
        {fact.kind === 'detached' && <p className="a-warning">原文已移除，当前只保留确认过的字段。</p>}
        {fact.kind === 'entry' && <p className="a-privacy">来源为{record.source === 'conversation' ? '对话中的记录' : '手动填写的记录'}。没有对应的病历原文。</p>}
      </div>
      {record.document && (lines ? <Lines lines={lines} fact={fact} /> :
        error || sources ? <div className="a-empty" role="alert">暂时无法查看原文
          <button className="a-btn" onClick={() => { setError(false); retry(n => n + 1); }}>重试</button>
        </div> : <div role="status">读取原文中…</div>)}
    </div>
  </Modal>;
}

export function ImportSample({ preview, close, save }: {
  preview: NonNullable<Snapshot['preview']>; close: () => void; save: (record: EvidenceRecord) => void;
}) {
  const { record, lines } = preview;
  const [fields, update] = useState(record.facts.map(f => f.value));
  const [index, select] = useState(Math.max(0, record.facts.findIndex(f => f.key === 'chief_complaint')));
  const [verified, verify] = useState(false);
  function confirm() {
    const facts = record.facts.map((fact, i): Fact => {
      const value = fields[i].trim();
      return value === fact.value ? fact : { ...fact, value, kind: 'edited' };
    }).filter(f => f.value);
    save({ ...record, facts });
  }
  return <Modal title="核对示例病历" subtitle={`${day(record.at)} · 虚构门诊记录 · 本地规则提取`} close={close} wide
    footer={<>
      <label className="a-check"><input type="checkbox" checked={verified} onChange={e => verify(e.target.checked)} />已核对字段</label>
      <button className="a-btn a-primary" disabled={!verified || !fields.some(v => v.trim())} onClick={confirm}>
        <Check size={17} />确认导入
      </button>
    </>}>
    <p className="a-sample-tip">选择字段，对照原文并修改。体验仅使用预置样例，刷新后恢复。请勿填写真实个人信息。</p>
    <div className="a-reader">
      <div className="a-preview">
        {record.facts.map((f, i) => <label key={f.key} data-selected={i === index}>
          <span>{f.label}{fields[i].trim() !== f.value && <em data-kind="edited">{fields[i].trim() ? '已更正' : '将忽略'}</em>}</span>
          <input value={fields[i]} maxLength={500} onFocus={() => select(i)} onChange={e => {
            const next = e.target.value;
            update(values => values.map((v, n) => n === i ? next : v)); verify(false);
          }} />
        </label>)}
      </div>
      <Lines lines={lines} fact={record.facts[index]} />
    </div>
  </Modal>;
}
