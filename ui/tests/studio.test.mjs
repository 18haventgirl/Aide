import assert from 'node:assert/strict';
import { test } from 'node:test';
import sample from '../src/studio/demo.json' with { type: 'json' };
import { evaluate } from '../eval/evaluate.mjs';
import { verifyCalendar } from '../eval/calendar.mjs';
import { allCitations, citationKey, compareFields, getFact, displayFact } from '../src/studio/model.ts';
import { matchesSelection, suggestPins, resolvePins, toMarkdown } from '../src/studio/checklist.ts';
import { axis, period, readings } from '../src/studio/trends.ts';
import { openEngine } from '../src/studio/engine.ts';
import { createIndex } from '../src/studio/search.ts';

const today = '2026-11-15';
const records = sample.records;
const index = createIndex(records, today);
const citations = new Map(allCitations(records).map(c => [citationKey(c), c]));
const find = q => index.search(q).keys.map(k => citations.get(k));
const recordById = id => records.find(record => record.id === id);

test('the synthetic lookup, sequence and abstention regression set has no misses', () => {
  const report = evaluate('hybrid');
  assert.deepEqual(report.missed, []);
  assert.equal(report.hit3, report.lookups);
});

test('every returned reference can be read back as a complete stored field', () => {
  const sequence = find('这几次就诊的咳嗽变化');
  assert.deepEqual(sequence.map(({record}) => record.id), [3, 8, 15]);
  for (const { record, fact } of sequence) {
    assert.equal(fact.kind, 'source');
    const source = sample.sources[record.document];
    assert(fact.refs.length);
    const lines = source.filter(line => fact.refs.includes(line.id));
    assert.equal(lines.length, fact.refs.length);
    assert(lines.map(l => l.text).join('').includes(fact.value));
  }
});

test('edits and negative / uncertain expressions survive retrieval unaltered', () => {
  const history = find('每次就诊的过敏史');
  assert.equal(history[0].fact.value, '未详。');
  assert.equal(history[1].fact.kind, 'edited');
  assert.match(history[1].fact.value, /本人补充/);
  assert.equal(find('哮喘病史')[0].fact.value, '否认哮喘病史。');
  assert.match(find('第一次就诊的诊断')[0].fact.value, /待排/);
  assert.equal(find('最近一次就诊的诊断').length, 0);
});

test('calendar scopes use the supplied reference day and ignore other years', () => {
  const newYear = { ...recordById(815), at: '2027-01-01T06:05:00', id: 2030 };
  const previous = { ...recordById(814), at: '2026-12-31T08:00:00', id: 2031 };
  const other = { ...previous, id: 2032, at: '2025-12-31T08:00:00' };
  const engine = createIndex([other, newYear, previous], '2027-01-01');
  assert.deepEqual(engine.search('最近两天的体温变化').keys, ['2031:1:temperature_c','2030:1:temperature_c']);
  assert.deepEqual(engine.search('昨天体温').keys, ['2031:1:temperature_c']);
  assert.deepEqual(engine.search('2025/12/31体温').keys, ['2032:1:temperature_c']);
  assert.deepEqual(engine.search('12月31日体温').keys.sort(), ['2031:1:temperature_c', '2032:1:temperature_c']);
  assert.equal(engine.search('2027-02-29体温').outcome, 'no_match');
  assert.equal(engine.search('最近三天平均体温是多少').outcome, 'no_match');
});

test('extremes are restricted to measured values and have traceable dates', () => {
  assert.equal(find('体温峰值')[0].record.id, 804);
  assert.equal(find('11月8日至11月13日最高体温')[0].record.id, 810);
  assert.equal(find('11/6心跳最快多少')[0].fact.value, '84');
  assert(find('体温有什么变化').every(c => c.record.type === 'vital'));
  assert.equal(find('36.6')[0].fact.value, '36.6');
  assert.equal(find('11月15日的医嘱')[0].fact.key, 'discharge_advice');
  assert.equal(find('11月18号心跳')[0], undefined);
});

test('date-filtered multi-intent answers reserve a result per requested field', () => {
  const answers = find('最近一次体温和脉搏分别是多少');
  assert.equal(answers.length, 2);
  assert.deepEqual(new Set(answers.map(c => c.fact.key)), new Set(['pulse_bpm', 'temperature_c']));
  assert.equal(find('上次就诊时测的心率').length, 0);
  assert.equal(find('11月3日开了药吗')[0].fact.value, '本次未开药。');
});

test('a failed or disabled worker runs the same engine on the local thread', () => {
  const replies = [];
  const session = openEngine(records, today, (a, threaded) => replies.push({a, threaded}), () => { throw new Error(); });
  session.search('最高体温');
  session.close();
  session.search('过敏史');
  assert.equal(replies.length, 1);
  assert.deepEqual(replies[0].a.keys, ['804:1:temperature_c']);
  assert.equal(replies[0].threaded, false);
});

test('out-of-order worker events and a late reply after logout are ignored', () => {
  const sent = [], replies = [];
  const worker = { postMessage: msg => sent.push(msg), terminate() { this.terminated = true; } };
  const engine = openEngine(records, today, a => replies.push(a), () => worker);
  engine.search('第一问');
  engine.search('第二问');
  assert.equal(sent[0].type, 'index');
  assert.equal(sent[0].today, today);
  assert.deepEqual(sent.slice(1).map(m => m.id), [1, 2]);
  worker.onmessage({data: { id: 1, result: 'first' }});
  worker.onmessage({data: { id: 2, result: 'second' }});
  engine.search('第三问');
  engine.close();
  worker.onmessage({data: { id: 3, result: 'third' }});
  assert.deepEqual(replies, ['second']);
  assert(worker.terminated);
});

test('asynchronous worker failure replays only the pending question once', () => {
  const replied = [];
  const worker = { postMessage() {}, terminate() {} };
  const engine = openEngine(records, today, a => replied.push(a), () => worker);
  engine.search('过敏史');
  engine.search('最低体温');
  worker.onerror({preventDefault() {}});
  worker.onmessage({data: { id: 2, result: 'late' }});
  assert.deepEqual(replied.map(r => r.keys), [['814:1:temperature_c']]);
  engine.close();
});

test('citations are invalidated by revision, field removal or record deletion', () => {
  const original = recordById(8);
  const keys = ['8:1:allergies', '15:1:department', '3:1:past_history'];
  assert.equal(resolvePins(keys, citations).length, 3);
  const changed = [{...original, revision: 2}, {...recordById(15), facts: []}];
  const newIndex = new Map(allCitations(changed).map(c => [citationKey(c), c]));
  assert.deepEqual(resolvePins(keys, newIndex), []);
});

test('pre-export checks catch revisions, missing fields and same-version source changes', () => {
  const item = citations.get('15:1:discharge_advice');
  const {record, fact} = item;
  const matches = (r, f) => matchesSelection([item], [{ ...record, ...r, facts: [{ ...fact, ...f }] }]);
  assert(matchesSelection([item], [...records].reverse()));
  assert(matches({}, {refs: [...fact.refs]}));
  assert(!matchesSelection([item], []));
  assert(!matchesSelection([item], [{...record, facts: []}]));
  assert(!matches({revision: record.revision + 1}, {}));
  assert(!matches({document: null}, {}));
  assert(!matches({}, {value: '已修订'}));
  assert(!matches({}, {kind: 'detached'}));
  assert(!matches({}, {refs: ['p1-l999']}));
});

test('a missing diagnosis is distinct from an unchanged value or an edit', () => {
  const comparison = compareFields(recordById(8), recordById(15));
  assert.equal(comparison.find(r => r.key === 'diagnosis').change, 'missing');
  assert.equal(comparison.find(r => r.key === 'hospital').change, 'same');
  assert.equal(comparison.find(r => r.key === 'allergies').change, 'changed');
});

test('export only includes chosen fields, labels edits and neutralizes Markdown', () => {
  const item = citations.get('8:1:allergies');
  const text = toMarkdown([item], ['<img src="x"> [click](https://x.test)\n# injected'], false);
  assert.match(text, /人工更正/);
  assert(!text.includes('第 1 页'));
  assert(!text.includes('<img'));
  assert(!text.includes('](https:'));
  assert(!text.includes('\n# injected'));
  assert(!text.includes('呼吸内科'));
  assert(!text.includes('sample-8'));
  assert.match(toMarkdown([citations.get('15:1:discharge_advice')], [], true), /第 1 页第/);
  const suggested = suggestPins(records);
  assert.equal(new Set(suggested).size, suggested.length);
  assert.equal(resolvePins(suggested, citations).length, suggested.length);
});

test('chart selection is daily, supports legacy units, and never interpolates missing dates', () => {
  const copy = structuredClone(recordById(815));
  copy.at = '2026-11-15T21:00:00';
  getFact(copy, 'temperature_c').value = '37.3℃';
  const results = readings([copy, recordById(814), recordById(815), recordById(803)], 'temperature_c');
  assert.equal(results.length, 3);
  assert.equal(results.at(-1).value, 37.3);
  assert.equal(results.at(-1).sameDay, 2);
  assert.equal(displayFact(results.at(-1).fact), '37.3℃');
  assert.equal(period(results, 7).length, 2);
  assert.equal(period(results, 0).length, 3);
  assert.equal(period([], 14).length, 0);
});

test('chart scale includes all points for flat, narrow and non-round ranges', () => {
  for (const metric of ['temperature_c', 'pulse_bpm']) {
    for (const values of [[36.6], [36, 36], [36.3, 38.3], [68, 81], [0, 32, 44], [54, 64.1, 120]]) {
      const { ratio, ticks } = axis(values.map(value => ({value})), metric);
      assert.equal(ticks.length, 5);
      assert(values.every(n => ratio(n) >= 0 && ratio(n) <= 1));
    }
  }
});

test('generated archives across calendar boundaries obey all numeric predicates', () => {
  assert.deepEqual(verifyCalendar(), { archives: 24, checks: 336 });
});

test('multi-day scopes, mobile shorthand and mixed metric clauses keep the intended dates', () => {
  assert.deepEqual(index.search('昨天的体温和今天的心率').keys, ['814:1:temperature_c', '815:1:pulse_bpm']);
  assert.deepEqual(index.search('今天和昨天的体温和心率').keys.sort(),
    ['814:1:pulse_bpm', '814:1:temperature_c', '815:1:pulse_bpm', '815:1:temperature_c']);
  assert.equal(find('今年11月3日至8日的最高心率')[0].record.id, 804);
  assert.equal(find('上周五的心率')[0].record.id, 806);
  assert.equal(find('11月5日至11月15日第一次就诊主诉')[0].record.id, 8);
  assert.equal(find('11月31日到12月1日体温').length, 0);
  // With no year, a range that wraps December ends in the reference year.
  assert.deepEqual(find('12月1日到11月2日的体温').map(c => c.record.id), [802]);
  assert.equal(find('2026年12月1日到2026年11月2日的体温').length, 0);
  assert.equal(find('11月4日之前的最高体温')[0].record.id, 803);
  assert.equal(find('11月14日之后的体温')[0].record.id, 815);
  assert.deepEqual(find('11月3日、4日的体温').map(c => c.record.id), [803, 804]);
  assert.equal(find('上月体温').length, 0);
});

test('typed measurement conditions respect boundaries and abstain on ambiguous units', () => {
  assert.equal(index.search('哪些体温超过 37.5 ℃？').question, '哪些体温超过 37.5 ℃？');
  assert.deepEqual(find('哪些体温超过37.5度').map(c => c.record.id), [807,805,804,803]);
  assert.equal(find('11月2日体温超过37.5度').length, 0);
  assert.equal(find('11月2日体温至少37.5度').length, 1);
  assert.equal(find('心率是80次/分')[0].record.id, 810);
  assert.equal(find('最近七天体温高于 37.0°C')[0].record.id, 810);
  assert.equal(find('体温>=38°C').length, 2);
  assert.equal(find('体温在37到38度之间').length, 6);
  assert.equal(index.search('体温高于37或低于36').outcome, 'unsupported');
  assert.equal(index.search('体温大于99°F').outcome, 'unsupported');
  assert.equal(index.search('心率正常范围是多少').outcome, 'out_of_scope');
  assert.equal(index.search('体温超过38应该怎么治疗').outcome, 'out_of_scope');
});
