/** Deterministic generated cases. Expectations come from numeric arrays,
 * not a second call into the query parser. No production data is used. */
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { createIndex } from '../src/studio/search.ts';

const iso = ms => new Date(ms).toISOString().slice(0, 10);
const day = 86400000;
const key = (row, field) => `${row.id}:${row.revision}:${field}`;

export function verifyCalendar() {
  let checks = 0;
  const archives = 24;
  for (let seed = 0; seed < archives; seed++) {
    // Include Jan 1 and the days immediately after Feb 29. Two measurements
    // on the same local date deliberately have different values and versions.
    const anchor = Date.UTC(2024 + Math.floor(seed / 12), seed % 12, 1 + (seed % 2));
    const today = iso(anchor);
    const data = Array.from({ length: 32 }, (_, i) => ({
      date: iso(anchor - Math.floor(i / 2) * day), time: i % 2 ? '07:40' : '20:15',
      id: 5000 + seed * 100 + (i * 7 % 32), revision: 1 + (seed + i) % 4,
      temperature_c: (360 + (seed * 7 + i * 13) % 30) / 10,
      pulse_bpm: 58 + (seed * 11 + i * 17) % 46,
    }));
    const records = data.map(row => ({
      id: row.id, revision: row.revision, at: `${row.date}T${row.time}:00`, precision: 'minute',
      type: 'vital', title: '合成测量', source: 'manual', document: null, facts: [
        { key: 'temperature_c', label: '体温', value: row.temperature_c + (row.id % 2 ? ' ℃' : ''), kind: 'entry', refs: [] },
        { key: 'pulse_bpm', label: '静息心率', value: row.pulse_bpm + (row.id % 2 ? ' bpm' : ''), kind: 'entry', refs: [] },
        { key: 'summary', label: '备注', value: '备注提到体温 39.9 ℃ 和心率 120', kind: 'entry', refs: [] },
      ],
    }));
    const unknown = { ...records[0], id: -1, precision: 'unknown' };
    const engine = createIndex([unknown, ...records.reverse()], today);
    const temp = 'temperature_c', pulse = 'pulse_bpm';
    const expected = (question, field, rows) => {
      const result = engine.search(question);
      const target = rows.map(row => key(row, field));
      assert.equal(result.outcome, target.length ? 'matches' : 'no_match', question + ' @ ' + today);
      assert.deepEqual(result.keys, target, question + ' @ ' + today);
      checks++;
    };
    const sorted = (rows, field, sign) => [...rows].sort((a, b) => sign * (a[field] - b[field]));
    const monday = anchor - (new Date(anchor).getUTCDay() + 6) % 7 * day;
    const lastWeek = data.filter(r => r.date >= iso(monday - 7 * day) && r.date < iso(monday));
    const lastMonth = iso(Date.UTC(new Date(anchor).getUTCFullYear(), new Date(anchor).getUTCMonth(), 0)).slice(0, 7);
    const threshold = data[seed % 12].temperature_c;
    expected(`体温超过 ${threshold} ℃`, temp, data.filter(r => r.temperature_c > threshold));
    expected(`体温 ≥ ${threshold} 度`, temp, data.filter(r => r.temperature_c >= threshold));
    expected('体温低于 36.0℃', temp, []);
    expected('最近 3 天体温大于 36.3 且小于 38.5', temp,
      data.slice(0, 6).filter(r => r.temperature_c > 36.3 && r.temperature_c < 38.5));
    expected('过去七天心率不超过 80 次/分', pulse, data.slice(0, 14).filter(r => r.pulse_bpm <= 80));
    expected('心率 70 至 85 次/分', pulse, data.filter(r => r.pulse_bpm >= 70 && r.pulse_bpm <= 85));
    expected('上周心率最高的时候', pulse, sorted(lastWeek, pulse, -1).slice(0, 1));
    expected('本周最低心率', pulse, sorted(data.filter(r => r.date >= iso(monday)), pulse, 1).slice(0, 1));
    expected('上个月最后一次体温', temp, data.filter(r => r.date.startsWith(lastMonth)).slice(0, 1));
    expected('昨天的最高体温', temp, sorted(data.slice(2, 4), temp, -1).slice(0, 1));
    expected('今天和昨天的体温', temp, [data[2], data[0]]);
    expected(`${iso(anchor - 2 * day)} 至 ${today} 最低心率`, pulse, sorted(data.slice(0, 6), pulse, 1).slice(0, 1));
    expected('心率超过 110', pulse, []);
    expected('明天体温', temp, []);
  }
  return { archives, checks };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const { archives, checks } = verifyCalendar();
  console.log(`PASS  ${checks} generated date and numeric checks across ${archives} synthetic archives.`);
}
