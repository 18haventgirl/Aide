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

// Relative dates are resolved against the actual local day in a personal
// workspace. The fictional demo has a fixed clock on its latest sample day.
export function timeScope(query: string, today: string) {
  const span = query.match(/(?:近|过去|这)(\d{1,3}|[零一二两三四五六七八九十]{1,3})(天|日|周)/);
  const offsets = { 今天: 0, 昨天: 1, 昨日: 1, 前天: 2 };
  const relative = (Object.keys(offsets) as (keyof typeof offsets)[]).find(key => query.includes(key));
  const todayNumber = dateNumber(today);
  const datePattern = /(?<!\d)(?:(\d{4})[-./年])?(\d{1,2})([-./月])(\d{1,2})(?!\d)(?:日|号)?/g;
  const dates = [...query.matchAll(datePattern)].filter(match => match[1] || match[3] !== '.' || Number(match[2]) <= 12);
  const datePart = (match: RegExpMatchArray) => `${match[2].padStart(2, '0')}-${match[4].padStart(2, '0')}`;
  const exact = dates.map(m => (m[1] ? m[1] + '-' : '') + datePart(m));
  const dateRange = exact.length === 2 && /到|至|~|—/.test(query);
  const absoluteMonth = query.match(/(?:(\d{4})年)?(\d{1,2})月(?!\d)/);
  let text = dates.reduce((s, m) => s.replace(m[0], ' '), query);
  if (span) text = text.replace(span[0], ' ');
  if (absoluteMonth) text = text.replace(absoluteMonth[0], ' ');

  if (dateRange) {
    const start = (dates[0][1] || dates[1][1] || today.slice(0, 4)) + '-' + datePart(dates[0]);
    const end = (dates[1][1] || start.slice(0, 4)) + '-' + datePart(dates[1]);
    return { text, label: `${start} 至 ${end}`, matches: (at: string) => day(at) >= start && day(at) <= end };
  }
  if (exact.length) return { text, label: exact.join('、'), matches: (at: string) => exact.some(part => day(at).endsWith(part)) };
  if (relative) {
    const target = isoDay(todayNumber - offsets[relative]);
    return { text, label: target, matches: (at: string) => day(at) === target };
  }
  if (absoluteMonth) {
    const month = absoluteMonth[2].padStart(2, '0');
    const year = absoluteMonth[1];
    return { text, label: (year ? year + '-' : '') + month + ' 月',
      matches: (at: string) => (!year || at.slice(0, 4) === year) && at.slice(5, 7) === month };
  }
  if (span || /这一周|近一周|过去一周/.test(query)) {
    const days = span ? number(span[1]) * (span[2] === '周' ? 7 : 1) : 7;
    const start = isoDay(todayNumber - days + 1);
    return { text, label: `${start} 至 ${today}`, matches: (at: string) => day(at) >= start && day(at) <= today };
  }
  return { text, label: '', matches: () => true };
}

export function visitScope(query: string, records: EvidenceRecord[]) {
  const visits = records.filter(r => r.type === 'visit').sort((a, b) => a.at.localeCompare(b.at) || a.id - b.id);
  const specified = query.match(/第(\d{1,3}|[一二两三四五六七八九十]{1,3})次(?:去)?(?:的)?(?:就诊|门诊|看诊)/);
  if (specified) return visits[number(specified[1]) - 1]?.id ?? -1;
  if (/上上次(?:的)?(?:就诊|门诊|看诊)/.test(query)) return visits.at(-2)?.id ?? -1;
  if (/(?:上次|最后一次|这次|最近一次|最新)(?:的)?(?:就诊|门诊|看诊|病历)|末次就诊/.test(query)) return visits.at(-1)?.id ?? -1;
  if (/初诊|首次(?:的)?(?:就诊|门诊|看诊)/.test(query)) return visits[0]?.id ?? -1;
  return undefined;
}
