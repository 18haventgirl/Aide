import { allCitations, citationKey, day, displayFact, getFact, leadingFact, provenance, type Citation, type EvidenceRecord } from './model.ts';

// Pick only items that exist. Never turn an absent value into a negative.
export function suggestPins(records: EvidenceRecord[]) {
  const selected: string[] = [];
  for (const type of ['visit', 'symptom', 'vital', 'medication'] as const) {
    const record = records.find(r => r.type === type && r.facts.length);
    if (!record) continue;
    const facts = type === 'visit' ? [leadingFact(record), getFact(record, 'allergies'), getFact(record, 'discharge_advice')]
      : type === 'vital' ? [getFact(record, 'temperature_c'), getFact(record, 'pulse_bpm')]
      : [leadingFact(record)];
    for (const fact of facts) if (fact) selected.push(citationKey({ record, fact }));
  }
  return [...new Set(selected)];
}

export function resolvePins(keys: string[], index: Map<string, Citation>) {
  return keys.flatMap(key => index.get(key) ?? []);
}

// A source document may be detached without a new record revision.
export function matchesSelection(items: Citation[], records: EvidenceRecord[]) {
  const fresh = new Map(allCitations(records).map(item => [citationKey(item), item]));
  return items.every(item => {
    const current = fresh.get(citationKey(item));
    if (!current) return false;
    const { record, fact } = current;
    return record.at === item.record.at && record.document === item.record.document
      && fact.label === item.fact.label && fact.value === item.fact.value && fact.kind === item.fact.kind
      && fact.refs.length === item.fact.refs.length && fact.refs.every((ref, i) => ref === item.fact.refs[i]);
  });
}

export function origin(citation: Citation, demo: boolean) {
  const { fact, record } = citation;
  const refs = fact.kind === 'source' ? fact.refs.map(ref => ref.replace(/^p(\d+)-l(\d+)$/, '第 $1 页第 $2 行')) : [];
  return [day(record.at), fact.label, provenance[fact.kind], ...refs,
    demo ? '示例' : `版本 ${record.revision}`].join(' · ');
}

const escapeMarkdown = (s: string) => s.replace(/\p{Cc}+/gu, ' ').trim()
  .replace(/[\\`*_{}[\]()#+.!|~=-]/g, '\\$&')
  .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

export function toMarkdown(items: Citation[], questions: string[], demo: boolean) {
  const lines = ['# 复诊清单' + (demo ? '（虚构样例）' : ''), '',
    '个人整理的记录摘录，内容可能不完整。请核对原件，仅供就诊沟通。', ''];
  if (items.length) {
    lines.push('## 选中的记录', '');
    items.forEach(item => lines.push(`- **${escapeMarkdown(origin(item, demo))}**  `, `  ${escapeMarkdown(displayFact(item.fact))}`));
    lines.push('');
  }
  if (questions.length) {
    lines.push('## 想问医生的问题', '');
    questions.forEach(text => lines.push(`- [ ] ${escapeMarkdown(text)}`));
    lines.push('');
  }
  return lines.join('\n');
}
