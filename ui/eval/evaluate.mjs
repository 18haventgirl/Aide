import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { performance } from 'node:perf_hooks';
import cases from './questions.json' with { type: 'json' };
import data from '../src/studio/demo.json' with { type: 'json' };
import { allCitations, citationKey } from '../src/studio/model.ts';
import { createIndex } from '../src/studio/search.ts';

export function evaluate(mode) {
  const corpus = new Set(allCitations(data.records).map(citationKey));
  const engine = createIndex(data.records, cases.asOf);
  const missed = [];
  const run = query => {
    const result = engine.search(query, mode);
    for (const key of result.keys) assert(corpus.has(key), 'Unresolvable result ' + key);
    return result;
  };
  let hit1 = 0, hit3 = 0, exactSets = 0, absent = 0, outside = 0;
  for (const [query, target] of cases.lookup) {
    assert(corpus.has(target), 'Bad ground truth ' + target);
    const answer = run(query);
    if (answer.keys[0] === target) hit1++;
    else missed.push({ query, expected: target, first: answer.keys[0] ?? answer.outcome });
    if (answer.keys.slice(0, 3).includes(target)) hit3++;
  }
  for (const [query, targets] of cases.sets) {
    for (const target of targets) assert(corpus.has(target));
    const { keys } = run(query);
    if (keys.length === targets.length && targets.every(key => keys.includes(key))) exactSets++;
    else missed.push({ query, expected: targets, first: keys });
  }
  for (const query of cases.absent) {
    const { keys, outcome } = run(query);
    if (!keys.length && outcome === 'no_match') absent++;
    else missed.push({ query, expected: 'no_match', first: keys[0] ?? outcome });
  }
  for (const query of cases.outside) {
    const { keys, outcome } = run(query);
    if (!keys.length && outcome === 'out_of_scope') outside++;
    else missed.push({ query, expected: 'out_of_scope', first: keys[0] ?? outcome });
  }
  return { mode, hit1, hit3, lookups: cases.lookup.length, exactSets, sets: cases.sets.length,
    absent, missing: cases.absent.length, outside, blocked: cases.outside.length, missed };
}

function profile(records) {
  const queries = [...cases.lookup, ...cases.sets].map(([q]) => q);
  const started = performance.now();
  const engine = createIndex(records, cases.asOf);
  const build = performance.now() - started;
  const elapsed = [];
  for (let repeat = 0; repeat < 25; repeat++) {
    for (const query of queries) {
      const before = performance.now();
      engine.search(query);
      if (repeat >= 5) elapsed.push(performance.now() - before);
    }
  }
  elapsed.sort((a, b) => a - b);
  const number = value => +value.toFixed(3);
  return { records: records.length, facts: allCitations(records).length, samples: elapsed.length,
    buildMs: number(build), p50Ms: number(elapsed[Math.ceil(elapsed.length * 0.50) - 1]),
    p95Ms: number(elapsed[Math.ceil(elapsed.length * 0.95) - 1]) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const results = ['bm25', 'hybrid'].map(evaluate);
  const repetitions = Array.from({ length: 10 }, (_, i) =>
    data.records.map(record => ({ ...record, id: record.id + 10000 * i }))).flat();
  const latency = [profile(data.records), profile(repetitions)];
  if (process.argv.includes('--json')) console.log(JSON.stringify({ results, latency }, null, 2));
  else {
    console.log('Synthetic regression set. Same date, scope and safety rules for both modes.');
    console.table(results, Object.keys(results[0]).filter(key => key !== 'missed'));
    console.log('Hybrid misses:', results[1].missed);
    console.log('Warm Node.js search only, excluding network, rendering and worker transfer. Large case repeats the same records.');
    console.table(latency);
  }
}
