import type { EvidenceRecord } from './model.ts';
import { createIndex, type Answer, type SearchRequest, type SearchResponse } from './search.ts';

declare const __AIDE_INLINE_WORKER__: string;

function createWorker() {
  if (typeof __AIDE_INLINE_WORKER__ === 'string') {
    const url = URL.createObjectURL(new Blob([__AIDE_INLINE_WORKER__], { type: 'text/javascript' }));
    try { return new Worker(url); } finally { URL.revokeObjectURL(url); }
  }
  return new Worker(new URL('./search.worker.ts', import.meta.url), { type: 'module' });
}

export interface SearchEngine { search: (question: string) => void; close: () => void }

// One immutable snapshot per worker. Replacing the owner or snapshot retires
// it. A reply queued before termination must not repaint the new workspace.
export function openEngine(records: EvidenceRecord[], today: string, receive: (answer: Answer, threaded: boolean) => void,
  create = createWorker): SearchEngine {
  let worker: Worker | undefined;
  let fallback: ReturnType<typeof createIndex> | undefined;
  let closed = false;
  let serial = 0;
  let pending: string | undefined;

  function local() {
    if (closed) return;
    worker?.terminate();
    worker = undefined;
    fallback ??= createIndex(records, today);
    if (pending !== undefined) {
      const result = fallback.search(pending);
      pending = undefined;
      receive(result, false);
    }
  }

  try {
    worker = create();
    worker.onmessage = ({ data }: MessageEvent<SearchResponse>) => {
      if (closed || pending === undefined || !worker || data.id !== serial) return;
      pending = undefined;
      receive(data.result, true);
    };
    worker.onerror = event => { event.preventDefault(); local(); };
    worker.onmessageerror = local;
    worker.postMessage({ type: 'index', records, today } satisfies SearchRequest);
  } catch { local(); }

  return {
    search(question) {
      if (closed) return;
      pending = question;
      try {
        if (worker) worker.postMessage({ type: 'search', id: ++serial, question } satisfies SearchRequest);
        else local();
      } catch { local(); }
    },
    close() {
      closed = true;
      pending = undefined;
      worker?.terminate();
      worker = fallback = undefined;
    },
  };
}
