import { createIndex, type SearchRequest, type SearchResponse } from './search';

let index = createIndex([]);
self.onmessage = ({ data }: MessageEvent<SearchRequest>) => {
  if (data.type === 'index') index = createIndex(data.records, data.today);
  else self.postMessage({ id: data.id, result: index.search(data.question) } satisfies SearchResponse);
};
