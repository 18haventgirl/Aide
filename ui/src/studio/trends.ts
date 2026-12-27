import { dateNumber, day, getFact, type Citation, type EvidenceRecord } from './model.ts';

export type Metric = 'temperature_c' | 'pulse_bpm';
export interface Point extends Citation { position: number; value: number; sameDay: number }

// The snapshot is newest first. A chart point represents an actual entry,
// never an average, an imputed reading, or a number parsed out of prose.
export function readings(records: EvidenceRecord[], metric: Metric) {
  const byDay = new Map<string, Point>();
  for (const record of records) {
    if (record.type !== 'vital') continue;
    const fact = getFact(record, metric);
    if (!fact || !/^\d{1,4}(?:\.\d+)?$/.test(fact.value)) continue;
    const value = Number(fact.value);
    const date = day(record.at);
    const position = dateNumber(record.at);
    if (!Number.isFinite(position)) continue;
    const previous = byDay.get(date);
    if (previous) previous.sameDay++;
    if (!previous || record.at > previous.record.at) {
      byDay.set(date, { record, fact, value, position, sameDay: previous?.sameDay ?? 1 });
    }
  }
  return Array.from(byDay.values()).sort((a, b) => a.position - b.position);
}

export function period(points: Point[], days: number) {
  if (!points.length || days === 0) return points;
  const start = points.at(-1)!.position - days + 1;
  return points.filter(p => p.position >= start);
}

export function axis(points: Point[], metric: Metric) {
  const low = Math.min(...points.map(p => p.value));
  const high = Math.max(...points.map(p => p.value));
  const step = metric === 'temperature_c' ? 0.5 : 5;
  const gap = Math.max(step, Math.ceil((high - low) / (4 * step)) * step);
  let base = Math.floor((low + high) / 2 / step) * step - 2 * gap;
  if (high > base + 4 * gap) base += step;
  base = Math.max(0, base);
  const ticks = Array.from({ length: 5 }, (_, i) => base + i * gap);
  return { ticks, ratio: (value: number) => (value - base) / (4 * gap) };
}
