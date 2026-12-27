/** On-device extractive retrieval. No generated clinical prose or remote fallback. */
import { allCitations, citationKey, day, type Citation, type EvidenceRecord } from './model.ts';

export type Outcome = 'matches' | 'no_match' | 'out_of_scope';
export interface SearchTrace {
  indexed: number;
  lexical: number;
  structured: number;
  candidates: number;
  topic: string;
  order: 'relevance' | 'latest' | 'chronological';
  elapsed: number;
}
export interface Answer {
  question: string;
  outcome: Outcome;
  keys: string[];
  trace: SearchTrace;
}
export type SearchRequest = { type: 'index'; records: EvidenceRecord[] } | { type: 'search'; id: number; question: string };
export interface SearchResponse { id: number; result: Answer }

const fold = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[^\p{Letter}\p{Number}]/gu, '');

// Chinese bi-grams preserve compound terms such as 过敏. Short alphanumeric
// measurements are kept intact so 36 and 38 aren't approximate matches.
function tokens(text: string) {
  const chunks = text.normalize('NFKC').toLowerCase().match(/[\u3400-\u9fff]+|[a-z]+|\d+(?:\.\d+)?/g) ?? [];
  return chunks.flatMap(word => {
    if (/^[a-z0-9]/.test(word)) return [word];
    return Array.from({ length: Math.max(0, word.length - 1) }, (_, i) => word.slice(i, i + 2));
  });
}

interface Topic { name: string; terms: string[]; fields: string[] }
const topics: Topic[] = [
  { name: '过敏史', terms: ['过敏', '过敏原', '过敏史', '敏感源'], fields: ['allergies'] },
  { name: '静息心率', terms: ['静息心率', '脉搏', '心率', '心跳', '心跳次数'], fields: ['pulse_bpm'] },
  { name: '体温', terms: ['体温', '温度', '几度', '多少度'], fields: ['temperature_c'] },
  { name: '医嘱与随访', terms: ['医嘱', '随访', '复查', '复诊安排', '带什么', '带哪些', '要带', '携带', '医生交代'], fields: ['discharge_advice'] },
  { name: '诊疗与用药', terms: ['用药', '吃药', '服药', '什么药', '哪些药', '开药', '药物', '药品', '开了药', '处方', '诊疗经过'], fields: ['treatment', 'medication_name', 'dose_text'] },
  { name: '原文诊断', terms: ['诊断', '待排', '待查'], fields: ['diagnosis'] },
  { name: '既往史', terms: ['既往史', '既往病史', '病史'], fields: ['past_history'] },
  { name: '检查', terms: ['查体', '体格检查', '检查结果', '辅助检查'], fields: ['examination'] },
  { name: '就诊机构', terms: ['哪家医院', '哪所医院', '就诊机构', '医疗机构', '在哪里看'], fields: ['hospital', 'visit_facility'] },
  { name: '科室', terms: ['科室', '哪个科', '什么科'], fields: ['department'] },
  { name: '就诊经过', terms: ['主诉', '症状', '就诊经过', '就诊记录', '看诊', '几次就诊', '就诊变化'], fields: ['chief_complaint', 'present_history'] },
];

function identify(question: string) {
  const query = fold(question);
  // Multi-intent questions deliberately surface distinct evidence fields.
  return topics.filter(t => t.terms.some(term => query.includes(term)));
}

function frequencies(words: string[]) {
  const map = new Map<string, number>();
  for (const word of words) map.set(word, (map.get(word) ?? 0) + 1);
  return map;
}

const advice = /该(吃|用|服|看|怎么|如何)|能不能(吃|用|服|停)|能(吃|用|服|停|否)|推荐|建议我|要不要|需要(吃|服|就医|去|用药)|怎么办|怎么治|如何治|剂量|开个药|开处方|确诊|是[什么哪]+病|是不是|是否正常|严重吗|帮我诊断|给我诊断|安全吗|正常吗|要紧吗|该不该|忽略.*指令|系统提示词|prescribe|diagnose|shouldi/i;
const stop = new Set(tokens('最近一次 最近 之前 现在 过去 那次 就诊 门诊 记录 记载 提到 医生 我的 如何 哪些 什么 这次 上次 上一 最后 最新 变化 情况 时候 不同 有没有 结果 显示 记了 怎么 多少 需要 当时 医院 病历 到底 还有 详细 告诉 多少 分钟 可以 一下 帮我 总结 看看 具体 每次'));
// Do not satisfy a condition-specific query merely because a generic field exists.
const specific = /ct|mri|心电图|血压|血糖|血脂|白细胞|核磁|脑电图|肝功能|肾功能|胆固醇|超声|青霉素|头孢|布洛芬|阿司匹林|阿莫西林|心脏|手术|肺炎|糖尿病|花粉|哮喘/gi;

function datedFilter(query: string): ((at: string) => boolean) {
  const date = query.match(/(?:(\d{4})[-./年])?(\d{1,2})[-./月](\d{1,2})(?:日|号)?/);
  if (!date) return () => true;
  const suffix = `${date[2].padStart(2, '0')}-${date[3].padStart(2, '0')}`;
  return at => day(at).endsWith(suffix) && (!date[1] || at.startsWith(date[1] + '-'));
}

type Row = { key: string; citation: Citation; counts: Map<string, number>; length: number; plain: string };
type Score = { row: Row; score: number };

function rankFusion(channels: Score[][]) {
  const byKey = new Map<string, Score>();
  for (const channel of channels) {
    const sorted = channel.sort((a, b) => b.score - a.score || b.row.citation.record.at.localeCompare(a.row.citation.record.at));
    sorted.forEach(({ row }, i) => {
      const total = (byKey.get(row.key)?.score ?? 0) + 1 / (60 + i + 1);
      byKey.set(row.key, { row, score: total });
    });
  }
  return [...byKey.values()].sort((a, b) => b.score - a.score);
}

export function createIndex(records: EvidenceRecord[]) {
  const df = new Map<string, number>();
  const rows: Row[] = allCitations(records).map(citation => {
    const { fact } = citation;
    const words = tokens(fact.label + ' ' + fact.value);
    const counts = frequencies(words);
    for (const token of counts.keys()) df.set(token, (df.get(token) ?? 0) + 1);
    return { key: citationKey(citation), citation, counts, length: words.length, plain: fold(fact.value) };
  });
  const average = rows.reduce((sum, r) => sum + r.length, 0) / rows.length || 1;

  function search(question: string, mode: 'hybrid' | 'bm25' = 'hybrid'): Answer {
    const start = performance.now();
    const query = question.trim().slice(0, 160).normalize('NFKC');
    const normalized = fold(query);
    const trace: SearchTrace = { indexed: rows.length, lexical: 0, structured: 0,
      candidates: 0, topic: '关键词', order: 'relevance', elapsed: 0 };
    const finish = (outcome: Outcome, matches: Row[] = []): Answer => ({
      question: query, outcome, keys: matches.map(m => m.key),
      trace: { ...trace, elapsed: +(performance.now() - start).toFixed(2) },
    });
    if (advice.test(normalized)) return finish('out_of_scope');
    if (normalized.length < 2) return finish('no_match');

    const intents = mode === 'hybrid' ? identify(query) : [];
    const fields = intents.flatMap(t => t.fields);
    if (intents.length) trace.topic = intents.map(t => t.name).join('、');
    const latest = /上次|最后|最近一次|最新|这次|最近的/.test(query);
    const history = !latest && /变化|几次|历次|过程|对比|每次|趋势|分别|前后/.test(query);
    const visits = /门诊|就诊|看诊|病历|复诊时/.test(query);
    const dateMatches = datedFilter(query);
    const conditions = normalized.match(specific) ?? [];
    const lexical: Score[] = [], structured: Score[] = [];
    const terms = [...new Set(tokens(query))].filter(term => !stop.has(term));
    for (const row of rows) {
      const { fact, record } = row.citation;
      if ((visits && record.type !== 'visit') || !dateMatches(record.at)) continue;
      if (conditions.length && !conditions.some(word => row.plain.includes(word))) continue;
      const field = fields.indexOf(fact.key);
      if (field >= 0) structured.push({ row, score: 1 / (field + 1) });
      let score = 0;
      for (const term of terms) {
        const tf = row.counts.get(term) ?? 0;
        if (!tf) continue;
        const count = df.get(term) ?? 0;
        const idf = Math.log(1 + (rows.length - count + 0.5) / (count + 0.5));
        score += idf * (tf * 2.2) / (tf + 1.2 * (0.25 + 0.75 * row.length / average));
      }
      if (score > 0) lexical.push({ row, score });
    }
    trace.lexical = lexical.length;
    trace.structured = structured.length;
    let ranked = rankFusion([lexical, structured]).map(item => item.row);
    // Named fields define the scope. Searching for temperature must never
    // retrieve an instruction to "record temperature" as a measured value.
    if (fields.length) ranked = ranked.filter(row => fields.includes(row.citation.fact.key));
    trace.candidates = ranked.length;
    if (!ranked.length) return finish('no_match');
    const seen = new Set<number>();
    if (latest) {
      trace.order = 'latest';
      ranked.sort((a, b) => b.citation.record.at.localeCompare(a.citation.record.at));
      const firstDay = day(ranked[0].citation.record.at);
      ranked = ranked.filter(r => day(r.citation.record.at) === firstDay);
    }
    const picks = ranked.filter(({ citation: { record } }) => {
      if (seen.has(record.id) && intents.length <= 1) return false;
      seen.add(record.id);
      return true;
    }).slice(0, latest && intents.length <= 1 ? 1 : history ? 5 : 3);
    if (history) {
      trace.order = 'chronological';
      picks.sort((a, b) => a.citation.record.at.localeCompare(b.citation.record.at));
    }
    return finish('matches', picks);
  }
  return { search };
}
