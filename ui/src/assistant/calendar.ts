import type { Plan } from './domain';

type Entry = { position: number; title: string; start: string; end: string };
type Options = { titles: boolean; alert: boolean };
const encoder = new TextEncoder();

/** Aide stores China wall times at second precision. Never apply the browser's time zone. */
function millis(instant: string) {
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d)?$/.test(instant)) return NaN;
  const local = Date.parse(instant + 'Z');
  if (!Number.isFinite(local) || !new Date(local).toISOString().startsWith(instant)) return NaN;
  return local - 8 * 60 * 60 * 1000;
}
function utc(instant: string) {
  return new Date(millis(instant)).toISOString().slice(0, 19).replace(/[-:]/g, '') + 'Z';
}

export function calendarItems(plan: Plan, now: string): Entry[] {
  if (plan.state !== 'active') return [];
  const at = millis(now);
  return plan.steps.flatMap(s => {
    if (s.done || s.removed || !s.start || !s.end || !(millis(s.start) > at && millis(s.end) > millis(s.start))) return [];
    return [{ position: s.position, title: s.title, start: s.start, end: s.end }];
  }).sort((a, b) => a.start.localeCompare(b.start));
}

/** RFC 5545 sections 3.1, 3.3.11. Fold UTF-8 on code point boundaries. A continuation space counts as one octet. */
function fold(line: string) {
  let count = 0, out = '';
  for (const c of line) {
    const size = encoder.encode(c).length;
    if (count + size > 75) { out += '\r\n '; count = 1; }
    count += size;
    out += c;
  }
  return out;
}
const escapeText = (value: string) => value.replace(/[\\;,]/g, '\\$&').replace(/\r\n|[\r\n]/g, '\\n')
  .replace(/\p{Cc}/gu, ' ').replace(/[\u2028\u2029]/g, ' ');

export const alertPossible = (start: string, now: string) => millis(start) - millis(now) > 10 * 60000;

export function calendarFile(plan: Plan, now: string, options: Options) {
  const items = calendarItems(plan, now);
  if (!items.length || !/^[0-9a-f]{32}$/.test(plan.key) || !Number.isSafeInteger(plan.version) || plan.version < 0)
    throw new Error('请重新核对计划。');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Aide//Personal Planner//ZH-CN', 'CALSCALE:GREGORIAN'];
  for (const s of items) {
    if (!Number.isSafeInteger(s.position) || s.position < 0) throw new Error('步骤编号无效。');
    const title = options.titles ? escapeText(s.title) : '专注时间';
    lines.push('BEGIN:VEVENT', `UID:${plan.key}-${s.position}@aide.local`, 'DTSTAMP:' + utc(now), 'SEQUENCE:' + plan.version,
      'DTSTART:' + utc(s.start), 'DTEND:' + utc(s.end), 'CLASS:PRIVATE', 'SUMMARY:' + title);
    if (options.alert && alertPossible(s.start, now)) {
      lines.push('BEGIN:VALARM', 'TRIGGER:-PT10M', 'ACTION:DISPLAY', 'DESCRIPTION:专注时间即将开始', 'END:VALARM');
    }
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}
