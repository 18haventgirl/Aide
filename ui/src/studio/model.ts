import type { SourceLine } from '../services/medicalDocumentAPI';
import type { HealthRecordType } from '../lib/types';

export interface Fact {
  key: string;
  label: string;
  value: string;
  kind: 'source' | 'edited' | 'entry' | 'detached';
  refs: string[];
}

export interface EvidenceRecord {
  id: number;
  revision: number;
  at: string;
  precision: 'minute' | 'day' | 'unknown';
  type: HealthRecordType;
  title: string;
  source: 'document' | 'manual' | 'conversation';
  document: string | null;
  facts: Fact[];
}

export interface Snapshot {
  schema: 'aide.evidence.v1';
  records: EvidenceRecord[];
  limited: boolean;
  sources?: Record<string, SourceLine[]>;
  preview?: { record: EvidenceRecord; lines: SourceLine[] };
}

export interface Citation { record: EvidenceRecord; fact: Fact }
export const labels = { visit: '就诊', symptom: '症状', medication: '用药', vital: '测量' };
export const provenance = { source: '原文摘录', edited: '人工更正', entry: '个人记录', detached: '原文已移除' };
export const units: Record<string, string> = { temperature_c: '℃', pulse_bpm: '次/分' };

export function citationKey({ record, fact }: Citation): string {
  return `${record.id}:${record.revision}:${fact.key}`;
}

export function numericReading(fact: Fact) {
  const pattern = fact.key === 'temperature_c' ? /^(\d{1,2}(?:\.\d+)?)\s*(?:℃|°C|度)?$/i
    : fact.key === 'pulse_bpm' ? /^(\d{1,3})\s*(?:次\/分|bpm)?$/i : null;
  const number = pattern?.exec(fact.value.trim());
  return number ? Number(number[1]) : undefined;
}

export function displayFact(fact: Fact): string {
  const unit = units[fact.key];
  return unit && /^\d+(?:\.\d+)?$/.test(fact.value) ? `${fact.value} ${unit}` : fact.value;
}

export const getFact = (record: EvidenceRecord, key: string) => record.facts.find(f => f.key === key);
export const day = (at: string) => at.slice(0, 10);
export const shortDate = (at: string) => at.slice(5, 10).replace('-', '/');
export const fullDate = (at: string) => `${at.slice(0, 4)} 年 ${+at.slice(5, 7)} 月 ${+at.slice(8, 10)} 日`;
export const dateNumber = (at: string) => Date.parse(day(at) + 'T00:00:00Z') / 86400000;

export function recordTitle(record: EvidenceRecord) {
  const department = getFact(record, 'department')?.value;
  return department ? `${department} · ${record.title}` : record.title;
}

export function leadingFact(record: EvidenceRecord) {
  return getFact(record, 'chief_complaint') ?? getFact(record, 'present_history')
    ?? getFact(record, 'diagnosis') ?? getFact(record, 'temperature_c')
    ?? getFact(record, 'pulse_bpm') ?? getFact(record, 'summary') ?? record.facts[0];
}

export function allCitations(records: EvidenceRecord[]) {
  return records.flatMap(record => record.facts.map(fact => ({ record, fact })));
}

export function compareFields(older: EvidenceRecord, newer: EvidenceRecord) {
  return [...new Set([...older.facts, ...newer.facts].map(f => f.key))].map(key => {
    const left = getFact(older, key);
    const right = getFact(newer, key);
    const change = !left || !right ? 'missing' : left.value !== right.value ? 'changed' : 'same';
    return { key, left, right, label: (left ?? right)!.label, change };
  });
}
