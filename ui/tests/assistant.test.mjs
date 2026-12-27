import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';

const source = buildSync({
  entryPoints: [fileURLToPath(new URL('../src/assistant/domain.ts', import.meta.url))],
  platform: 'node', format: 'esm', bundle: true, write: false,
}).outputFiles[0].text;
const {
  activeRefs, rankMemories, addDays, suggestedSchedule, quickDraft, checkDraft, checkSchedule,
  dateTime, interval, weekday, greeting, keyFor, examples, stepInput, routineChoices,
} = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));

const sunday = '2026-12-27T22:30:00';
const monday = '2026-12-28T08:12:00';
test('wall times honor the account calendar across month, leap day and year boundaries', () => {
  assert.equal(addDays('2028-02-28', 1), '2028-02-29');
  assert.equal(addDays('2026-12-31T23:59:59', 1), '2027-01-01');
  assert.equal(weekday(sunday), '日');
  assert.equal(greeting(monday), '早上好');
  assert.equal(dateTime(monday, sunday), '明天 08:12');
  assert.equal(dateTime('2027-01-05T02:01', monday), '2027年1月5日 02:01');
  assert.equal(interval({ start: '2026-12-28T09:00', end: '2026-12-28T09:15' }, monday), '今天 09:00 – 09:15');
});

test('common Chinese constraints are editable defaults for time, dates and weekdays', () => {
  assert.deepEqual(suggestedSchedule(sunday, '周五前要做分享，工作日晚上7点半，每天最多腾出 45 分钟。'), {
    start: '2026-12-27', clock: '19:30', minutes: 45, weekdays: true, deadline: '2027-01-01',
  });
  assert.deepEqual(suggestedSchedule(monday, '明天开始，早上 8:20， 每天半小时， 下周一前完成'), {
    start: '2026-12-29', clock: '08:20', minutes: 30, weekdays: false, deadline: '2027-01-04',
  });
  assert.equal(suggestedSchedule(monday, '每天2小时').minutes, 120);
  assert.equal(suggestedSchedule(monday, '用一周练习').deadline, '2027-01-03');
  assert.equal(suggestedSchedule(monday, '只用周末旅行').weekdays, false);
});

test('template and explicit step drafts can be previewed at every supported daily budget', () => {
  for (const goal of [...examples, '写文章', '开发一个网站', '自由主题', '先看资料，然后写提纲，最后整理']) {
    for (const minutes of [15, 30, 45, 240]) {
      const draft = quickDraft(goal, minutes);
      assert.equal(checkDraft({ ...draft, goal, schedule: { ...suggestedSchedule(monday, goal), minutes }, source: 'template' }), '');
      assert(draft.steps.every(row => row.minutes <= minutes));
    }
  }
  assert.deepEqual(quickDraft('先看资料，然后写提纲，最后整理', 50).steps.map(s => s.title), ['看资料', '写提纲', '整理']);
  assert.deepEqual(stepInput({ title: ' 示例 ', detail: ' 内容 ', minutes: 10, task_stamp: 'private' }),
    { title: '示例', detail: '内容', minutes: 10 });
});

test('infeasible windows, duplicates and oversized estimates are rejected before review', () => {
  const schedule = suggestedSchedule(monday, '');
  assert(checkSchedule({ ...schedule, clock: '23:15' }));
  assert(checkSchedule({ ...schedule, minutes: 30.5 }));
  assert(checkSchedule({ ...schedule, deadline: '2026-12-27' }));
  const plan = { schedule, title: 'Test', goal: 'Test', steps: [{ title: 'Try', minutes: 22 }, { title: ' try ', minutes: 30 }] };
  assert.match(checkDraft(plan), /重名/);
  assert.match(checkDraft({ ...plan, steps: [{ title: 'A', minutes: 46 }] }), /拆小/);
});

test('memory ranking is local, never selects paused items and keeps explicit versions only', () => {
  const items = [
    { key: 'a', version: 2, body: '政治课复习', enabled: true, pinned: true },
    { key: 'b', version: 3, body: '英语口语', enabled: true },
    { key: 'c', version: 1, body: '英语口语学习', enabled: false, pinned: true },
    { key: 'd', version: 1, body: 'React', enabled: true },
  ];
  assert.deepEqual(rankMemories(items, '英语口语学习').map(x => x.memory.key), ['b', 'a', 'd']);
  assert.equal(rankMemories(items, 'react')[0].memory.key, 'd');
  assert.deepEqual(activeRefs(items, []), []);
  assert.deepEqual(activeRefs(items, [{ key: 'c', version: 1 }, { key: 'b', version: 2 }, { key: 'a', version: 2 }]),
    [{ key: 'a', version: 2 }]);
});

test('client request identifiers are distinct and safe to retry', () => {
  const ids = Array.from({length: 100}, () => keyFor());
  assert(ids.every(key => /^[a-f0-9]{32}$/.test(key)));
  assert.equal(new Set(ids).size, 100);
});

test('opt-in routine hints apply to local schedules without selecting or overriding other fields', () => {
  const weekend = suggestedSchedule(monday, '下周一前结束，早上八点');
  const items = ['工作日晚上七点半后有 30 分钟', '不希望在上午九点开始', '每天 5 分钟', '普通偏好', '晚上十点']
    .map((body, i) => ({ body, enabled: i !== 4, category: 'routine' }));
  const options = routineChoices(items, weekend);
  assert.equal(options.length, 1);
  assert.deepEqual(options[0].next, { ...weekend, weekdays: true, clock: '19:30', minutes: 30 });
  assert.equal(weekend.clock, '08:00');
  assert(!options[0].same);
  assert(routineChoices(items, options[0].next)[0].same);
  assert.deepEqual(activeRefs(items, []), []);
});

const calModule = buildSync({
  entryPoints: [fileURLToPath(new URL('../src/assistant/calendar.ts', import.meta.url))],
  platform: 'node', format: 'esm', bundle: true, write: false,
}).outputFiles[0].text;
const { calendarFile, calendarItems } = await import('data:text/javascript;base64,' + Buffer.from(calModule).toString('base64'));
const when = '2026-12-31T23:00:00';
const session = { position: 1, start: '2027-01-01T00:05:00', end: '2027-01-01T00:45:00', title: '列出提纲', detail: '私密文字' };
const project = { version: 7, key: 'a'.repeat(32), state: 'active', goal: '私密目标', steps: [session] };

test('local calendar emits only upcoming pending events and defaults to anonymous titles without alarms', () => {
  const steps = [session, { ...session, done: true }, { ...session, removed: true }, { ...session, end: null },
    { ...session, start: when }, { ...session, start: '2027-02-31T20:00:00' }, { ...session, end: when }];
  const file = calendarFile({ ...project, steps }, when, {});
  assert.equal(file.match(/BEGIN:VEVENT/g).length, 1);
  assert.match(file, /DTSTART:20261231T160500Z\r\nDTEND:20261231T164500Z/);
  assert.match(file, /DTSTAMP:20261231T150000Z/);
  assert.match(file, /SUMMARY:专注时间/);
  assert.doesNotMatch(file, /列出提纲|私密|VALARM|ATTENDEE|ORGANIZER/);
  assert.equal(calendarItems({ ...project, state: 'draft' }, when).length, 0);
  assert.throws(() => calendarFile({ ...project, steps: [] }, when, {}));
  assert.throws(() => calendarFile({ ...project, key: '\n' }, when, {}));
});

test('calendar text escapes line injection and folds UTF-8 without splitting a code point', () => {
  const title = '演示🙂'.repeat(30) + ',预算;文件\\名\r\nEND:VEVENT\r\nBEGIN:VALARM';
  const file = calendarFile({ ...project, steps: [{ ...session, title }] }, when, { titles: true });
  for (const line of file.split('\r\n')) assert(Buffer.byteLength(line) <= 75);
  const lines = file.replaceAll('\r\n ', '').split('\r\n');
  assert(lines.includes('SUMMARY:' + '演示🙂'.repeat(30) + '\\,预算\\;文件\\\\名\\nEND:VEVENT\\nBEGIN:VALARM'));
  assert.equal(lines.filter(x => x === 'END:VEVENT').length, 1);
  assert(!lines.includes('BEGIN:VALARM'));
  assert(file.endsWith('END:VCALENDAR\r\n'));
});

test('calendar reminders are opt-in, skip expired triggers and retain event identity on reflow', () => {
  const soon = { ...session, position: 0, start: '2026-12-31T23:08:00', end: '2026-12-31T23:35:00' };
  const file = calendarFile({ ...project, steps: [session, soon] }, when, { alert: true });
  assert.equal(file.match(/BEGIN:VALARM/g).length, 1);
  assert.match(file, /TRIGGER:-PT10M\r\nACTION:DISPLAY/);
  assert(file.indexOf('T150800Z') < file.indexOf('T160500Z'));
  const shifted = { ...project, version: 9, steps: [{ ...session, start: '2027-01-01T00:10:00' }] };
  const uid = line => line.match(/UID:([^\r]+)/)[1];
  assert.equal(uid(calendarFile(project, when, {})), uid(calendarFile(shifted, when, {})));
  assert.match(calendarFile(shifted, when, {}), /SEQUENCE:9\r\n/);
});
