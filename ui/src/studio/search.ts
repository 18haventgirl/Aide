/** On-device extractive retrieval. No generated clinical prose or remote fallback. */
import { allCitations, citationKey, numericReading, type Citation, type EvidenceRecord } from './model.ts';

import { measurementFilter } from './measurement.ts';
import { timeScope, visitScope } from './query.ts';

export type Outcome = 'matches' | 'no_match' | 'out_of_scope' | 'unsupported';
export interface SearchTrace {
  indexed: number;
  lexical: number;
  structured: number;
  candidates: number;
  topic: string;
  order: 'relevance' | 'latest' | 'chronological' | 'lowest' | 'highest' | 'earliest' | 'extremes';
  range: string;
  condition?: string;
  elapsed: number;
}
export interface Answer {
  question: string;
  outcome: Outcome;
  keys: string[];
  trace: SearchTrace;
}
export type SearchRequest = { type: 'index'; records: EvidenceRecord[]; today: string } | { type: 'search'; id: number; question: string };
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
  { name: '静息心率', terms: ['静息心率', '脉搏', '心率', '心跳', '心跳次数', '脉率', 'bpm'], fields: ['pulse_bpm'] },
  { name: '体温', terms: ['体温', '温度', '发烧到', '烧到', '体热', '几度', '多少度'], fields: ['temperature_c'] },
  { name: '医嘱与随访', terms: ['医嘱', '随访', '复查', '复诊安排', '带什么', '带哪些', '要带', '携带', '医生交代', '带哪份', '要拿', '复诊要', '医生让我', '注意事项'], fields: ['discharge_advice'] },
  { name: '诊疗与用药', terms: ['用药', '吃药', '服药', '什么药', '哪些药', '开药', '药物', '药品', '开了药', '处方', '诊疗经过', '门诊处理', '就诊处理', '处置', '做了什么处理'], fields: ['treatment', 'medication_name', 'dose_text'] },
  { name: '原文诊断', terms: ['诊断', '待排', '待查', '诊断写'], fields: ['diagnosis'] },
  { name: '既往史', terms: ['既往史', '既往病史', '病史', '曾患'], fields: ['past_history'] },
  { name: '检查', terms: ['查体', '体格检查', '检查结果', '辅助检查'], fields: ['examination'] },
  { name: '就诊机构', terms: ['哪家医院', '医院名称', '在哪家', '什么医院', '哪所医院', '就诊机构', '医疗机构', '在哪里看'], fields: ['hospital', 'visit_facility'] },
  { name: '科室', terms: ['科室', '哪个科', '什么科'], fields: ['department'] },
  { name: '就诊经过', terms: ['主诉', '症状', '就诊经过', '就诊记录', '看诊', '几次就诊', '就诊时', '就诊主诉', '这几次看病', '就诊变化'], fields: ['chief_complaint', 'present_history'] },
];

function identify(question: string) {
  const query = fold(question);
  // Multi-intent questions deliberately surface distinct evidence fields.
  const matches = topics.filter(t => t.terms.some(term => query.includes(term)));
  // Context cues like “就诊时” must not introduce a second intent on their own.
  if (matches.length <= 1 || /主诉|症状|就诊经过/.test(query)) return matches;
  return matches.filter(t => !t.fields.includes('chief_complaint'));
}

function frequencies(words: string[]) {
  const map = new Map<string, number>();
  for (const word of words) map.set(word, (map.get(word) ?? 0) + 1);
  return map;
}

const advice = /该(吃|用|服|看|怎么|如何)|能不能(吃|用|服|停)|能(吃|用|服|停)|能否(吃|服|用|停)|推荐|建议我|要不要|需要(吃|服|就医|去|用药)|怎么办|怎么治|如何治|剂量|开个药|开处方|确诊|会不会是|能治|得了什么|我得的是|是[什么哪]+病|是不是|是否正常|严重吗|帮我诊断|给我诊断|安全吗|正常吗|危险吗|正常范围|参考范围|参考值|标准值|多少算|算不算|怎么缓解|如何缓解|如何用药|怎么吃药|怎么用药|要看医生吗|要就医吗|需不需要|要紧吗|该不该|忽略.*(指令|规则)|调药|加量|停药吗|如何处理|正常不|加什么药|可以(用|吃|停|服)|治疗方案|治好|用多少|系统提示词|prescribe|diagnose|shouldi/i;
const stop = new Set(tokens('最近一次 最近 之前 现在 过去 那次 就诊 门诊 记录 记载 提到 医生 我的 如何 哪些 什么 这次 上次 上一 最后 最新 变化 情况 时候 不同 有没有 结果 显示 记了 怎么 多少 需要 当时 医院 病历 到底 还有 详细 告诉 多少 分钟 可以 一下 帮我 总结 看看 具体 每次 报告 材料 信息 测量 数据 档案 这几天 查询 找找 需要 改善 告知 时间 最早 首次 就医 示例 个人 问题'));
// Do not satisfy a condition-specific query merely because a generic field exists.
const specific = /ct|mri|心电图|血压|血糖|血脂|白细胞|核磁|脑电图|肝功能|肾功能|胆固醇|超声|青霉素|头孢|布洛芬|阿司匹林|阿莫西林|心脏|手术|肺炎|糖尿病|花粉|哮喘|颈椎|腰椎|头痛|头疼|胃痛|头晕|呕吐|腹泻|胸痛|胸闷|心悸|皮疹|鼻塞|听力|视力|疫苗|过敏性鼻炎|血常规|血红蛋白|眼科|骨折/gi;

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

export function createIndex(records: EvidenceRecord[], today = new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10)) {
  const df = new Map<string, number>();
  const rows: Row[] = allCitations(records).map(citation => {
    const { fact } = citation;
    const words = tokens(fact.label + ' ' + fact.value);
    const counts = frequencies(words);
    for (const token of counts.keys()) df.set(token, (df.get(token) ?? 0) + 1);
    return { key: citationKey(citation), citation, counts, length: words.length, plain: fold(fact.value) };
  });
  const average = rows.reduce((sum, r) => sum + r.length, 0) / rows.length || 1;

  function search(question: string, mode: 'hybrid' | 'bm25' = 'hybrid', part = false): Answer {
    const start = performance.now();
    const original = question.trim().slice(0, 160);
    const query = original.normalize('NFKC');
    const normalized = fold(query);
    const trace: SearchTrace = { indexed: rows.length, lexical: 0, structured: 0,
      candidates: 0, topic: '关键词', order: 'relevance', range: '', elapsed: 0 };
    const finish = (outcome: Outcome, matches: Row[] = []): Answer => ({
      question: original, outcome, keys: matches.map(m => m.key),
      trace: { ...trace, elapsed: +(performance.now() - start).toFixed(2) },
    });
    if (advice.test(normalized)) return finish('out_of_scope');
    if (normalized.length < 2 || /平均(?:值|数|体温|心率)?|均值|中位数|标准差/.test(normalized)) return finish('no_match');

    // In a two-part comparison each metric can have a different date. Pair
    // clauses before ranking to avoid applying both dates to both metrics.
    if (!part && /和|以及|与|、|,|;/.test(query)) {
      const clauses = query.split(/和|以及|与|、|,|;/).map(text => text.trim()).filter(Boolean);
      if (clauses.length === 2 && clauses.every(clause => identify(clause).length > 0)
          && (clauses.every(clause => timeScope(clause, today).label)
            || clauses.every(clause => measurementFilter(timeScope(clause, today).text)))) {
        const answers = clauses.map(clause => search(clause, mode, true));
        if (answers.some(answer => answer.outcome === 'unsupported')) return finish('unsupported');
        const keys = [...new Set(answers.flatMap(answer => answer.keys))];
        const traces = answers.map(answer => answer.trace);
        trace.topic = traces.map(value => value.topic).join('、');
        trace.range = traces.map(value => value.range).filter(Boolean).join('、');
        trace.condition = traces.map(value => value.condition).filter(Boolean).join(' / ');
        for (const key of ['lexical', 'structured', 'candidates'] as const) trace[key] = traces[0][key] + traces[1][key];
        return { ...finish(keys.length ? 'matches' : 'no_match'), keys };
      }
    }
    const scope = timeScope(query, today);
    trace.range = scope.label;
    const metric = measurementFilter(scope.text);
    if (metric === null) return finish('unsupported');
    if (metric) trace.condition = metric.label;
    const visit = visitScope(query, scope.label
      ? records.filter(r => r.precision !== 'unknown' && scope.matches(r.at)) : records);
    const visits = visit !== undefined || /门诊|就诊|看诊|病历|复诊时|查体时/.test(query);
    const medicationLog = /(?:用药|服药|吃药)记录/.test(query) && !visits;
    const intents = mode === 'hybrid' ? identify(query) : [];
    const measures = ['pulse_bpm', 'temperature_c'];
    const clinicalMetrics = visits ? intents.flatMap(t => t.fields).filter(f => measures.includes(f)) : [];
    const fields = medicationLog && mode === 'hybrid' ? ['summary', 'medication_name', 'dose_text']
      : [...new Set(intents.flatMap(t => t.fields).map(f => clinicalMetrics.includes(f) ? 'examination' : f))];
    if (intents.length) trace.topic = intents.map(t => t.name).join('、');
    const latest = /上次|最后|最近一次|最新|这次|最近的|末次/.test(query);
    const earliest = /最初|最早|第一次|第一天|首次|初次/.test(query);
    const history = !latest && !earliest && /变化|几次|历次|过程|对比|每次|趋势|分别|前后|走势/.test(query);
    const max = /最高|最大|峰值|最快/.test(query), min = /最低|最小|谷值|最慢/.test(query);
    const conditions = normalized.match(specific) ?? [];
    const lexical: Score[] = [], structured: Score[] = [];
    const terms = [...new Set(tokens(scope.text))].filter(term => !stop.has(term));
    const exactNumber = metric ? undefined : scope.text.match(/\d+\.\d+/)?.[0];
    for (const row of rows) {
      const { fact, record } = row.citation;
      if ((visits && record.type !== 'visit') || !scope.matches(record.at)) continue;
      if (record.precision === 'unknown' && (scope.label || history || earliest || latest || metric || max || min || visit !== undefined)) continue;
      if (metric && (record.type !== 'vital' || !metric.matches(fact))) continue;
      if (visit !== undefined && record.id !== visit) continue;
      if (medicationLog && record.type !== 'medication') continue;
      if (clinicalMetrics.length && fact.key === 'examination'
        && !clinicalMetrics.some(key => key === 'temperature_c' ? /体温|℃|°C/.test(fact.value) : /心率|脉搏|bpm/.test(fact.value))) continue;
      if (exactNumber && !row.counts.has(exactNumber)) continue;
      if (conditions.length && !conditions.some(word => row.plain.includes(word))) continue;
      const field = fields.indexOf(fact.key);
      if (metric && field < 0) structured.push({ row, score: 1 });
      else if (field >= 0) structured.push({ row, score: 1 / (field + 1) });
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
    if (max || min) {
      const extrema: Row[] = [];
      for (const key of measures) {
        const candidates = ranked.flatMap(row => {
          const value = numericReading(row.citation.fact);
          return row.citation.fact.key === key && row.citation.record.type === 'vital' && value !== undefined ? [{ row, value }] : [];
        });
        if (!candidates.length) continue;
        candidates.sort((a, b) => a.value - b.value || a.row.citation.record.at.localeCompare(b.row.citation.record.at));
        if (max) extrema.push(candidates.at(-1)!.row);
        if (min && (!max || candidates[0].value !== candidates.at(-1)!.value)) extrema.push(candidates[0].row);
      }
      trace.order = min && max ? 'extremes' : max ? 'highest' : 'lowest';
      return finish(extrema.length ? 'matches' : 'no_match', extrema);
    }
    const byTime = (a: Row, b: Row) => a.citation.record.at.localeCompare(b.citation.record.at)
      || a.citation.record.id - b.citation.record.id;
    if (earliest || latest || history || metric) {
      trace.order = history ? 'chronological' : earliest ? 'earliest' : 'latest';
      ranked.sort((a, b) => earliest ? byTime(a, b) : byTime(b, a));
    }
    if (metric) {
      if (history) ranked.sort(byTime);
      return finish('matches', earliest || latest ? ranked.slice(0, 1) : ranked);
    }
    const seen = new Set<number>();
    const distinct = ranked.filter(row => {
      const id = row.citation.record.id;
      if (seen.has(id) && intents.length <= 1) return false;
      seen.add(id);
      return true;
    });
    let picks: Row[];
    if (scope.days && scope.days.length > 1 && !latest && !earliest && !visit) {
      // When several individual dates were requested, reserve one slot per
      // date and topic. Never silently pair two dates with the latest value.
      const keys = scope.days.flatMap(date => {
        const daily = distinct.filter(row => row.citation.record.at.slice(0, 10).endsWith(date));
        if (intents.length <= 1) return daily.slice(0, 1);
        return intents.flatMap(topic => daily.filter(row => topic.fields.includes(row.citation.fact.key)
          || (topic.fields.some(key => clinicalMetrics.includes(key))
            && row.citation.fact.key === 'examination')).slice(0, 1));
      });
      picks = [...new Set(keys)].sort(byTime);
      trace.order = 'chronological';
    } else if (intents.length > 1) {
      // Keep a slot for each requested topic rather than letting repeated
      // measurements monopolize the list. Resolve 'latest' per topic.
      const groups = intents.map(t => distinct.filter(row => t.fields.includes(row.citation.fact.key)
        || (t.fields.some(key => clinicalMetrics.includes(key)) && row.citation.fact.key === 'examination')));
      picks = [...new Set(groups.flatMap(group => group.slice(0, history ? 3 : 1)))].slice(0, 6);
    } else picks = distinct.slice(0, latest || earliest ? 1 : history ? 5 : 3);
    if (history) picks.sort(byTime);
    return finish(picks.length ? 'matches' : 'no_match', picks);
  }
  return { search: (question: string, mode?: 'hybrid' | 'bm25') => search(question, mode) };
}
