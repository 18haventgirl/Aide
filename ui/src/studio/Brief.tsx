import { useLayoutEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, ArrowUpRight, BookmarkPlus, Download, ListChecks, Plus, Printer, X } from 'lucide-react';
import { citationKey, displayFact, type Citation } from './model';
import type { AccountTools } from './account';
import { matchesSelection, origin, toMarkdown } from './checklist';
import { Modal } from './Reader';

function download(text: string) {
  const file = new Blob([text], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'Aide-复诊清单.md';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function Brief({ load, onStale, items, update, inspect, suggest, back, questions, setQuestions, pending }: {
  load?: AccountTools['load']; onStale: () => void;
  pending: boolean; items: Citation[]; update: (keys: string[]) => void; inspect: (c: Citation) => void;
  suggest: () => void; back: () => void; questions: string[]; setQuestions: (v: string[]) => void;
}) {
  const demo = !load;
  const [draft, setDraft] = useState('');
  const [action, setAction] = useState<'print' | 'download'>();
  const [status, setStatus] = useState<'idle' | 'checking' | 'failed'>('idle');
  const checking = useRef<AbortController | null>(null);
  const printFrame = useRef(0);
  const keys = items.map(citationKey);
  const ready = !pending && !!(items.length || questions.length);
  function close() {
    checking.current?.abort();
    checking.current = null;
    setStatus('idle');
    setAction(undefined);
  }
  useLayoutEffect(() => {
    if (pending) close();
    return () => {
      checking.current?.abort();
      cancelAnimationFrame(printFrame.current);
    };
  }, [pending]);

  async function confirm() {
    if (!ready || !action || checking.current) return;
    if (load) {
      const controller = new AbortController();
      checking.current = controller;
      setStatus('checking');
      try {
        const latest = await load(controller.signal);
        if (controller.signal.aborted) return;
        if (!matchesSelection(items, latest.records)) {
          close();
          onStale();
          return;
        }
      } catch {
        if (!controller.signal.aborted) {
          checking.current = null;
          setStatus('failed');
        }
        return;
      }
    }
    close();
    if (action === 'print') printFrame.current = requestAnimationFrame(() => window.print());
    else download(toMarkdown(items, questions, demo));
  }

  function move(from: number, to: number) {
    const next = keys.slice();
    next.splice(to, 0, ...next.splice(from, 1));
    update(next);
  }
  return <div className="a-brief">
    <section className="a-card a-paper">
      <div className="a-between">
        <h2><ListChecks size={20} />选中的记录 <small>{items.length}</small></h2>
        <button className="a-link a-no-print" onClick={suggest}><BookmarkPlus size={16} />添加近期摘要</button>
      </div>
      <p className="a-print-only">{demo && '虚构样例 · '}个人整理的记录摘录，内容可能不完整。请核对原件，仅供就诊沟通。</p>
      {items.length === 0 && <div className="a-empty a-no-print"><ListChecks /><h3>准备下次就诊要带的内容</h3>
        <p>从档案中逐条选择，或添加最近的就诊、症状、测量和用药信息。</p>
        <button className="a-btn" onClick={back}>去档案挑选</button></div>}
      <ol>{items.map((item, i) => <li key={keys[i]}>
        <span className="a-number">{i + 1}</span>
        <button className="a-brief-entry" onClick={() => inspect(item)}>
          <small>{origin(item, demo)} <ArrowUpRight className="a-no-print" size={14} /></small>
          {displayFact(item.fact)}
        </button>
        <div className="a-order a-no-print">
          <button className="a-icon" aria-label={`上移第 ${i + 1} 条`} disabled={i === 0} onClick={() => move(i, i - 1)}><ArrowUp size={15} /></button>
          <button className="a-icon" aria-label={`下移第 ${i + 1} 条`} disabled={i === items.length - 1} onClick={() => move(i, i + 1)}><ArrowDown size={15} /></button>
          <button className="a-icon" aria-label={`移除第 ${i + 1} 条`} onClick={() => update(keys.filter(k => k !== keys[i]))}><X size={16} /></button>
        </div>
      </li>)}</ol>
      <h2 className="a-question-title">想问医生的问题</h2>
      <ul>{questions.map((q, i) => <li key={i}>
        <span className="a-box" />{q}
        <button aria-label={`删除问题 ${i + 1}`} className="a-icon a-no-print" onClick={() => setQuestions(questions.filter((_, n) => n !== i))}><X size={16} /></button>
      </li>)}</ul>
      <form className="a-no-print" onSubmit={e => {
        e.preventDefault(); if (!draft.trim()) return;
        setQuestions([...questions, draft.trim()]); setDraft('');
      }}>
        <input maxLength={400} aria-label="想问医生的问题" autoComplete="off" value={draft}
          onChange={e => setDraft(e.target.value)} placeholder="例如，下次就诊需要带哪些材料？" />
        <button aria-label="添加问题" className="a-btn" disabled={!draft.trim()}><Plus size={18} />添加</button>
      </form>
    </section>
    <aside className="a-card a-export a-no-print">
      <h2>带去就诊</h2><p>共 {items.length} 条记录，{questions.length} 个问题。请先核对内容，导出后妥善保管。</p>
      <button className="a-btn a-primary" disabled={!ready} onClick={() => setAction('print')}><Printer size={17} />打印或保存 PDF</button>
      <button className="a-btn" disabled={!ready} onClick={() => setAction('download')}><Download size={17} />下载 Markdown</button>
      <p className="a-privacy">清单仅在当前页面保留。刷新、切换空间或退出后会清空。</p>
    </aside>
    {action && <Modal title="确认导出内容" close={close} footer={<>
      <button className="a-btn" onClick={close}>取消</button>
      <button className="a-btn a-primary" disabled={!ready || status === 'checking'} onClick={confirm}>
        {status === 'checking' ? '正在核对…' : action === 'print' ? '继续打印' : '确认下载'}
      </button>
    </>}>
      <p>将导出清单中已添加的 {items.length} 条记录和 {questions.length} 个问题。自由文本可能包含姓名等隐私信息，文件没有加密，请仅在可信设备上保存。</p>
      {status === 'failed' && <p className="a-warning" role="alert">无法核对最新档案，已暂停导出。请检查连接后重试。</p>}
      {draft.trim() && <p className="a-warning">输入框中尚未添加的问题不会导出。</p>}
    </Modal>}
  </div>;
}
