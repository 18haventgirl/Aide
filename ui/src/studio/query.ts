import { dateNumber, day, type EvidenceRecord } from './model.ts';

const cnDigits = '零一二三四五六七八九';
const number = (value: string) => {
  if (/^\d+$/.test(value)) return Number(value);
  if (value === '两') return 2;
  const parts = value.split('十');
  if (parts.length === 1) return cnDigits.indexOf(value);
  return (parts[0] ? cnDigits.indexOf(parts[0]) : 1) * 10 + (parts[1] ? cnDigits.indexOf(parts[1]) : 0);
};

function isoDay(value: number) {
  return new Date(value * 86400000).toISOString().slice(0, 10);
}

interface TimeScope {
  text: string;
  days?: string[];
  label: string;
  matches: (at: string) => boolean;
}

function calendarRange(text: string, start: string, end: string): TimeScope {
  // Date.parse normalizes some impossible dates (for example February 30).
  const valid = [start, end].every(value => Number.isFinite(dateNumber(value)) && isoDay(dateNumber(value)) === value);
  return { text, label: start === end ? start : start + ' 至 ' + end,
    matches: at => valid && day(at) >= start && day(at) <= end };
}

// Resolve relative dates against the supplied local day, never the host's time
// zone. A rolling seven-day window differs from the previous calendar week.
export function timeScope(query: string, today: string): TimeScope {
  const current = dateNumber(today);
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  const relativeYear = { 今年: year, 去年: year - 1, 前年: year - 2 };
  const expanded = query.replace(/\s+/g, '')
    .replace(/今年|去年|前年/g, name => relativeYear[name as keyof typeof relativeYear] + '年')
    .replace(/(\d{1,2}月)(\d{1,2}[日号]?)((?:[、与和及]\d{1,2}[日号]?)+)(?!\d|月)/g,
      (_, month: string, first: string, others: string) => month + first + others.replace(/\d+/g, value => month + value))
    .replace(/(\d{1,2}月)(\d{1,2}[日号]?)(至|到|~|—|–)(\d{1,2})([日号])/g, '$1$2$3$1$4$5');
  const dates = [...expanded.matchAll(/(?<!\d)(?:(\d{4})[-./年])?(\d{1,2})([-./月])(\d{1,2})(?!\d)(?:日|号)?/g)]
    .filter(m => m[1] || m[3] !== '.' || Number(m[2]) <= 12);
  const part = (m: RegExpMatchArray) => m[2].padStart(2, '0') + '-' + m[4].padStart(2, '0');
  const text = dates.reduce((value, m) => value.replace(m[0], ' '), expanded);
  if (dates.length === 2 && /到|至|~|—|–/.test(expanded.slice(dates[0].index! + dates[0][0].length, dates[1].index))) {
    const [first, last] = dates;
    const wrap = Number(last[2]) < Number(first[2]);
    const endYear = last[1] ? +last[1] : first[1] ? +first[1] + Number(wrap) : year;
    const startYear = first[1] ? +first[1] : endYear - Number(wrap);
    return calendarRange(text, startYear + '-' + part(first), endYear + '-' + part(last));
  }
  if (dates.length === 1) {
    const date = dates[0];
    const suffix = expanded.slice(date.index! + date[0].length);
    const boundary = suffix.match(/^(之前|以前|之后|以后|以来|起至今|至今|前|后)/)?.[1];
    if (boundary) {
      const target = (date[1] ?? year) + '-' + part(date);
      const valid = Number.isFinite(dateNumber(target)) && isoDay(dateNumber(target)) === target;
      const before = boundary.endsWith('前'), after = boundary.endsWith('后');
      return {
        text, label: target + boundary,
        matches: at => valid && (before ? day(at) < target : after ? day(at) > target : day(at) >= target && day(at) <= today),
      };
    }
  }
  if (dates.length) {
    const explicitYear = dates.find(m => m[1])?.[1];
    const exact = dates.map(m => (m[1] || explicitYear ? (m[1] ?? explicitYear) + '-' : '') + part(m));
    return { text, days: exact, label: exact.join('、'), matches: at => exact.some(date => day(at).endsWith(date)) };
  }
  const offsets = { 今天: 0, 今日: 0, 昨天: 1, 昨日: 1, 前天: 2, 明天: -1, 后天: -2 };
  const relative = Object.keys(offsets).filter(key => expanded.includes(key)) as (keyof typeof offsets)[];
  if (relative.length) {
    const precise = [...new Set(relative.map(name => isoDay(current - offsets[name])))].sort();
    const stripped = relative.reduce((value, key) => value.replace(key, ' '), expanded);
    if (precise.length > 1 && /到|至|~|—/.test(expanded)) return calendarRange(stripped, precise[0], precise.at(-1)!);
    return { text: stripped, days: precise, label: precise.join('、'), matches: at => precise.includes(day(at)) };
  }
  const absoluteMonth = expanded.match(/(?:(\d{4})年)?(\d{1,2})月(?!\d)/);
  if (absoluteMonth) {
    const mm = absoluteMonth[2].padStart(2, '0');
    const yyyy = absoluteMonth[1];
    return { text: expanded.replace(absoluteMonth[0], ' '), label: (yyyy ? yyyy + '-' : '') + mm + ' 月',
      matches: at => (!yyyy || at.slice(0, 4) === yyyy) && at.slice(5, 7) === mm };
  }
  const absoluteYear = expanded.match(/(\d{4})年/);
  if (absoluteYear) return { text: expanded.replace(absoluteYear[0], ' '), label: absoluteYear[0],
    matches: at => at.slice(0, 4) === absoluteYear[1] };
  const span = expanded.match(/(?:最近|近|过去|这)(\d{1,3}|[零一二两三四五六七八九十]{1,3})(天|日|周|个星期)/);
  if (span) {
    const days = number(span[1]) * (/周|星期/.test(span[2]) ? 7 : 1);
    return calendarRange(expanded.replace(span[0], ' '), isoDay(current - days + 1), today);
  }
  const week = expanded.match(/(上上|上|本|这|下)(?:个?星期|周)([一二三四五六日天])?/);
  if (week) {
    const index = ['上上', '上', '本', '下'].indexOf(week[1] === '这' ? '本' : week[1]) - 2;
    const monday = current - (new Date(current * 86400000).getUTCDay() + 6) % 7 + index * 7;
    const offset = '一二三四五六日'.indexOf(week[2] === '天' ? '日' : week[2]);
    const start = monday + Math.max(0, offset);
    const end = offset >= 0 ? start : index === 0 ? current : monday + 6;
    return calendarRange(expanded.replace(week[0], ' '), isoDay(start), isoDay(end));
  }
  const namedMonth = expanded.match(/(上上|上|本|这|下)个?月/);
  if (namedMonth) {
    const index = ['上上', '上', '本', '下'].indexOf(namedMonth[1] === '这' ? '本' : namedMonth[1]) - 2;
    const start = Date.UTC(year, month - 1 + index, 1) / 86400000;
    const end = index === 0 ? today : isoDay(Date.UTC(year, month + index, 0) / 86400000);
    return calendarRange(expanded.replace(namedMonth[0], ' '), isoDay(start), end);
  }
  return { text: query, label: '', matches: () => true };
}

export function visitScope(query: string, records: EvidenceRecord[]) {
  const visits = records.filter(r => r.type === 'visit' && r.precision !== 'unknown').sort((a, b) => a.at.localeCompare(b.at) || a.id - b.id);
  const specified = query.match(/第(\d{1,3}|[一二两三四五六七八九十]{1,3})(?:次|回)(?:去)?(?:的)?(?:就诊|门诊|看诊)/);
  if (specified) return visits[number(specified[1]) - 1]?.id ?? -1;
  if (/上上次(?:的)?(?:就诊|门诊|看诊)/.test(query)) return visits.at(-2)?.id ?? -1;
  if (/(?:上次|最后一次|这次|最近一次|最新)(?:的)?(?:就诊|门诊|看诊|病历)|末次就诊/.test(query)) return visits.at(-1)?.id ?? -1;
  if (/初诊|首次(?:的)?(?:就诊|门诊|看诊)/.test(query)) return visits[0]?.id ?? -1;
  return undefined;
}
