import type { ReactNode } from 'react';
import { ChevronLeft, ChevronRight, RefreshCw } from 'lucide-react';
import type { useRecordPage } from '../hooks/useRecordPage';

export function RecordList({ state, empty, children }: {
  state: ReturnType<typeof useRecordPage>; empty: ReactNode; children: ReactNode;
}) {
  const { items, page, select, more, error, refresh, loading } = state;
  if (error) return <div role="alert" className="pa-warn pa-between">{error}
    <button className="pa-plain" onClick={refresh}><RefreshCw size={16} />重试</button></div>;
  if (loading) return <p className="pa-record-loading" role="status">正在加载记录…</p>;
  if (!items.length) return <div className="pa-center pa-record-empty">{empty}</div>;
  return <>
    {children}
    {(more || page > 0) && <div className="pa-between pa-page">
      <button className="a-btn" disabled={!page} onClick={() => select(page - 1)}><ChevronLeft size={15} />上一页</button>
      <span>第 {page + 1} 页</span>
      <button className="a-btn" disabled={!more} onClick={() => select(page + 1)}>下一页<ChevronRight size={15} /></button>
    </div>}
  </>;
}
