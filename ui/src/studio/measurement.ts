/** Parse explicit numeric filters. Only typed vitals can satisfy these predicates. */
import { numericReading, units, type Fact } from './model.ts';

type Operator = '<' | '≤' | '=' | '≥' | '>';
const operatorNames: Record<string, Operator> = {
  '大于等于': '≥', '不低于': '≥', '不少于': '≥', '至少': '≥', '达到': '≥', '>=': '≥', '≥': '≥',
  '超过': '>', '高于': '>', '大于': '>', '多于': '>', '>' : '>',
  '小于等于': '≤', '不高于': '≤', '不超过': '≤', '至多': '≤', '<=': '≤', '≤': '≤',
  '低于': '<', '小于': '<', '少于': '<', '不到': '<', '<': '<',
  '等于': '=', '正好': '=', '=': '=',
};
const operations = new RegExp('(' + Object.keys(operatorNames).sort((a, b) => b.length - a.length).join('|') + String.raw`)(\d+(?:\.\d+)?)`, 'g');
const comparator: Record<Operator, (value: number, threshold: number) => boolean> = {
  '>': (v, x) => v > x, '≥': (v, x) => v >= x, '=': (v, x) => v === x,
  '≤': (v, x) => v <= x, '<': (v, x) => v < x,
};

export function measurementFilter(query: string) {
  const text = query.replace(/\s+/g, '').replace(/第\d+次/g, '').toLowerCase();
  const temperature = /体温|温度|烧到|°c|\d度/.test(text);
  const pulse = /心率|脉搏|心跳|脉率|bpm|次\/分/.test(text);
  if ((!temperature && !pulse) || !/\d/.test(text)) return undefined;
  // Do not assign one threshold to two different metrics or convert units
  // implicitly. Compound questions should be split by the caller.
  if ((temperature && pulse) || /°f|华氏|摄氏转|或|不等于|≠|!=|约为|大约|左右/.test(text)) return null;
  const key = temperature ? 'temperature_c' : 'pulse_bpm';
  const label = temperature ? '体温' : '静息心率';
  const raw = text.replace(/摄氏度|°c|度|bpm|次\/分(?:钟)?/g, '');
  if (/[<>≤≥=]-|(?:负|减)\d/.test(raw)) return null;
  const values = raw.match(/\d+(?:\.\d+)?/g) ?? [];
  if (!values.length) return undefined;
  const bounds: [Operator, number][] = [];
  const range = raw.match(/(\d+(?:\.\d+)?)(?:到|至|~|–|—|-)(\d+(?:\.\d+)?)/);
  if (range) {
    if (+range[1] > +range[2] || /[<>≤≥=]|高于|低于|超过/.test(raw)) return null;
    bounds.push(['≥', +range[1]], ['≤', +range[2]]);
  } else {
    for (const match of raw.matchAll(operations)) bounds.push([operatorNames[match[1]], +match[2]]);
    if (!bounds.length && values.length === 1) {
      if (/以上|及以上/.test(raw)) bounds.push(['≥', +values[0]]);
      else if (/以下|及以下/.test(raw)) bounds.push(['≤', +values[0]]);
      else if (!/[<>≤≥=]|超过|高于|低于|大于|小于|至少|至多|不到|不满|比|前\d|每\d|[-+]\d/.test(raw)) {
        bounds.push(['=', +values[0]]);
      }
    }
  }
  if (bounds.length !== values.length || bounds.length > 2 || bounds.some(([, n]) => !Number.isFinite(n))) return null;
  return {
    key,
    label: label + ' ' + bounds.map(([op, value]) => `${op} ${value} ${units[key]}`).join(' 且 '),
    matches(fact: Fact) {
      const value = numericReading(fact);
      return fact.key === key && value !== undefined && bounds.every(([op, n]) => comparator[op](value, n));
    },
  };
}
