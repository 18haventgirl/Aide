import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpRight, Check, CircleAlert, FilePlus2, FolderOpen, Plus, RefreshCw, ScanLine, Sparkles, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import { apiClient } from '../services/apiService';
import { chinaToday } from '../lib/health-records';
import sample from './demo.json';
import { allCitations, citationKey, day, type Citation, type EvidenceRecord, type Snapshot } from './model';
import { resolvePins, suggestPins } from './checklist';
import { Ask } from './Ask';
import { Brief } from './Brief';
import { Compare } from './Compare';
import { ImportSample, Modal, Reader } from './Reader';
import { Timeline } from './Timeline';
import { Trend } from './Trend';

const HealthRecordFormDialog = lazy(() => import('../components/health-record-dialogs').then(m => ({ default: m.HealthRecordFormDialog })));
const demoData = sample as Snapshot;
const none: EvidenceRecord[] = [];
const titles = { overview: '健康概览', compare: '就诊对比', brief: '复诊清单' };
export type StudioView = keyof typeof titles;
export interface StudioProps {
  demo: boolean;
  userId?: number;
  view: StudioView | null;
  navigate: (view: StudioView | 'medical-parser') => void;
  count: (total: number) => void;
  reset: number;
}

export function Studio({ demo, userId, view, navigate, count, reset }: StudioProps) {
  const [snapshot, setSnapshot] = useState<Snapshot | undefined>(demo ? demoData : undefined);
  const [retry, refresh] = useState(0);
  const [loading, setLoading] = useState(!demo);
  const [failure, setFailure] = useState(false);
  const [inspected, inspect] = useState<Citation>();
  const [preview, showPreview] = useState(false);
  const [manual, setManual] = useState<'vital' | 'symptom'>();
  const [pins, setPins] = useState<string[]>([]);
  const [questions, setQuestions] = useState<string[]>([]);
  const [notice, setNotice] = useState('');
  const [confirmReset, requestReset] = useState(false);
  const [generation, rebuild] = useState(0);
  const scroll = useRef<HTMLDivElement>(null);
  const visible = view !== null;
  const records = snapshot?.records ?? none;
  const citations = useMemo(() => new Map(allCitations(records).map(c => [citationKey(c), c])), [records]);
  const items = useMemo(() => resolvePins(pins, citations), [pins, citations]);

  useEffect(() => { if (reset) requestReset(true); }, [reset]);
  useEffect(() => { scroll.current?.scrollTo(0, 0); }, [view]);
  useEffect(() => { count(items.length); }, [items.length, count]);
  useEffect(() => {
    if (demo || !visible) return;
    const sync = () => refresh(value => value + 1);
    window.addEventListener('aide:health-records-changed', sync);
    window.addEventListener('focus', sync);
    return () => {
      window.removeEventListener('aide:health-records-changed', sync);
      window.removeEventListener('focus', sync);
    };
  }, [demo, visible]);
  useEffect(() => {
    if (demo || !visible) return;
    const controller = new AbortController();
    setLoading(true);
    setFailure(false);
    apiClient.get<{ data: Snapshot }>('/api/evidence', { signal: controller.signal }).then(({ data }) => {
      if (controller.signal.aborted) return;
      if (data.data.schema !== 'aide.evidence.v1' || !Array.isArray(data.data.records)) throw new Error('Unexpected snapshot');
      setSnapshot(data.data);
    }).catch(() => {
      if (!controller.signal.aborted) setFailure(true);
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [demo, userId, visible, retry]);
  useEffect(() => {
    if (!snapshot || loading || failure) return;
    if (items.length !== pins.length) {
      setPins(items.map(citationKey));
      setNotice('部分记录已更正、移除或超出本次范围，旧引用已从清单移除。');
    }
    if (inspected && !citations.has(citationKey(inspected))) inspect(undefined);
  }, [snapshot, citations, items, pins, loading, inspected, failure]);

  function start() {
    if (!demo) navigate('medical-parser');
    else if (snapshot?.preview) showPreview(true);
    else requestReset(true);
  }

  function addSample(record: EvidenceRecord) {
    const { lines } = demoData.preview!;
    setSnapshot({ ...demoData, preview: undefined, records: [record, ...demoData.records],
      sources: { ...demoData.sources, [record.document!]: lines } });
    showPreview(false);
    navigate('overview');
    rebuild(value => value + 1);
    setNotice('样例已加入当前档案。可在就诊对比中查看新旧记录。');
    scroll.current?.scrollTo(0, 0);
  }

  function toggle(c: Citation) {
    const key = citationKey(c);
    setPins(previous => previous.includes(key) ? previous.filter(v => v !== key) : [...previous, key]);
  }

  function resetAll() {
    setSnapshot(demoData);
    setPins([]);
    setQuestions([]);
    setNotice('');
    requestReset(false);
    navigate('overview');
    rebuild(value => value + 1);
    scroll.current?.scrollTo(0, 0);
  }

  if (!view) return null;
  const subtitle = view === 'overview'
    ? records.length ? `${day(records.at(-1)!.at).replaceAll('-', '.')} – ${day(records[0].at).replaceAll('-', '.')} · ${records.length} 条记录`
      : '集中整理就诊、症状、测量和用药记录'
    : view === 'compare' ? '选择两次就诊，逐项查看差异。点选内容即可核对出处。' : '把需要核对的记录和想问的问题放在一起。';
  const current = inspected && citations.get(citationKey(inspected));
  const valid = !failure && !!snapshot;
  return <div className="a-scroll" ref={scroll}>
    <div className="a-studio">
      <header className="a-page-head">
        <div><h1>{titles[view]}{demo && <span className="a-badge">虚构示例</span>}</h1>
          <p>{subtitle}</p>
        </div>
        <div className="a-actions a-no-print">
          {view === 'overview' && <>
            <button className="a-btn a-ask-link" onClick={() => {
              document.getElementById('ask-records')?.scrollIntoView({ block: 'start' });
              document.querySelector<HTMLInputElement>('#ask-records input')?.focus({ preventScroll: true });
            }} hidden={!records.length}><Sparkles size={17} />问档案</button>
            {!demo && <button className="a-btn" onClick={() => setManual('symptom')}><Plus size={17} />记一笔</button>}
          </>}
          {view === 'brief' ? <button className="a-btn" onClick={() => navigate('overview')}><Plus size={17} />从档案添加</button> :
            <button className="a-btn a-primary" onClick={start}>
              {demo && !snapshot?.preview ? <RefreshCw size={16} /> : <ScanLine size={17} />}
              {!demo ? '导入病历' : snapshot?.preview ? '导入示例病历' : '重置示例'}
            </button>}
        </div>
      </header>
      {notice && <div role="status" className="a-notice a-no-print">
        <Check size={17} /><span>{notice}</span><button className="a-icon" aria-label="关闭提示" onClick={() => setNotice('')}><X size={16} /></button>
      </div>}
      {snapshot?.limited && <p className="a-warning a-no-print">仅展示最近 200 条、最多 20 万字的档案。历史记录可在“我的记录”中查看。</p>}
      {failure ? <div className="a-card a-empty a-blank" role="alert">
        <CircleAlert /><h2>档案暂时无法加载</h2><p>请检查服务连接。恢复后可再次读取。</p>
        <button className="a-btn" onClick={() => refresh(n => n + 1)}>重新加载</button>
      </div> : !valid ? <p role="status" className="a-status">正在读取个人档案…</p> :
        view === 'overview' ? (records.length ? <div className="a-overview" key={generation}>
          <Trend records={records} inspect={inspect} add={() => setManual('vital')} />
          <Ask records={records} demo={demo} citations={citations} inspect={inspect} />
          <Timeline records={records} inspect={inspect} />
        </div> : <section className="a-card a-empty a-blank">
          <FolderOpen /><h2>开始整理第一条记录</h2><p>记录今天的测量，或导入一份已有病历。核对后保存的内容会出现在这里。</p>
          <div className="a-actions">
            <button className="a-btn" onClick={() => setManual('vital')}><Plus size={17} />记录测量</button>
            <button className="a-btn a-primary" onClick={start}><FilePlus2 size={17} />导入病历</button>
          </div><Link to="/demo" className="a-link">先体验虚构示例 <ArrowUpRight size={15} /></Link>
        </section>) : view === 'compare' ? <Compare records={records} inspect={inspect} start={start} /> :
          <Brief demo={demo} items={items} update={setPins} inspect={inspect} questions={questions} setQuestions={setQuestions}
            pending={loading} back={() => navigate('overview')} suggest={() => {
              const next = Array.from(new Set([...pins, ...suggestPins(records)]));
              setNotice(next.length === pins.length ? '当前没有可添加的新内容。' : `已添加 ${next.length - pins.length} 条近期记录，请逐项核对。`);
              setPins(next);
            }} />}
    </div>
    {current && valid && <Reader key={citationKey(current)} initial={current} sources={snapshot?.sources} close={() => inspect(undefined)}
      pins={pins} toggle={toggle} showBrief={() => { inspect(undefined); navigate('brief'); }} />}
    {manual && userId && !demo && <Suspense fallback={<div role="status">载入中…</div>}>
      <HealthRecordFormDialog userId={userId} selectedDate={chinaToday()} initialType={manual} onClose={() => setManual(undefined)}
        onSaved={() => { setManual(undefined); refresh(n => n + 1); setNotice('记录已保存。'); }} />
    </Suspense>}
    {demo && preview && snapshot?.preview && <ImportSample preview={snapshot.preview} close={() => showPreview(false)} save={addSample} />}
    {demo && confirmReset && <Modal title="恢复示例档案？" close={() => requestReset(false)} footer={<>
      <button className="a-btn" onClick={() => requestReset(false)}>取消</button>
      <button className="a-btn a-primary" onClick={resetAll}>恢复初始示例</button>
    </>}><p>本次体验中导入的示例病历、复诊清单和问题都会清空。个人空间中的数据不受影响。</p></Modal>}
  </div>;
}
