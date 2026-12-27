import { useCallback, useEffect, useState } from 'react';
import type { ApiResponse } from '../services/apiService';
import { toApiError } from '../lib/api-errors';

export const PER_PAGE = 24;

/** Ask for one extra row rather than treating a page length as the entire account's count. */
export function useRecordPage<T>(load: (offset: number, signal: AbortSignal) => Promise<T[]>, searching = false) {
  const [page, select] = useState(0);
  const [revision, bump] = useState(0);
  const [items, show] = useState<T[]>([]);
  const [loading, wait] = useState(true);
  const [error, problem] = useState('');
  const refresh = useCallback(() => bump(n => n + 1), []);
  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    problem(''); wait(true); show([]);
    const timer = window.setTimeout(async () => {
      try {
        const data = await load(page * PER_PAGE, signal);
        if (signal.aborted) return;
        if (!data.length && page > 0) select(page - 1);
        else show(data);
      } catch (e) {
        if (!signal.aborted) problem(toApiError(e).message);
      } finally {
        if (!signal.aborted) wait(false);
      }
    }, searching ? 250 : 0);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [load, page, revision, searching]);
  return { items: searching ? items : items.slice(0, PER_PAGE), more: !searching && items.length > PER_PAGE,
    page, select, error, loading, refresh, revision };
}

export async function saveRecord(request: Promise<ApiResponse<unknown>>) {
  const response = await request;
  if (response?.success !== true) throw new Error(response?.message || '未能确认保存结果，请刷新核对。');
}
