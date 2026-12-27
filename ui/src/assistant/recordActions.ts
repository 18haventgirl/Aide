import { isRecord } from '../lib/api-errors';
import { addDays } from './domain';

export type EntryKind = 'note' | 'todo';
export type RecordScope = EntryKind | 'pending' | 'done' | 'all';
export type RecordPeriod = 'any' | 'today' | 'tomorrow' | 'overdue' | 'finished_today' | 'finished_yesterday';
export type Priority = 'medium' | 'high' | 'low';
export interface Entry {
  kind: EntryKind;
  title: string;
  body: string;
  due_at: string | null;
  priority: Priority | null;
}
export interface SavedEntry extends Entry { id: number; key?: string; task_stamp?: string | null; completed: boolean; completed_at?: string | null; clipped?: boolean }
export type QuickAction =
  | { kind: EntryKind; text: string; fromComposer?: boolean; requestKey?: string }
  | { kind: 'search'; phrase?: string; scope?: RecordScope; period?: RecordPeriod; focus?: string; fromComposer?: boolean }
  | { kind: 'receipt'; key: string };

const command = /^\/(note|todo|find|笔记|待办|查找)(?:\s+|[：:]|$)/i;

export function shortcut(input: string): QuickAction | undefined {
  const raw = input.trim();
  const match = command.exec(raw);
  if (!match) return;
  const verb = match[1].toLowerCase();
  const text = raw.slice(match[0].length).trim();
  if (verb === 'find' || verb === '查找') return { kind: 'search', phrase: text, fromComposer: true };
  return { kind: verb === 'note' || verb === '笔记' ? 'note' : 'todo', text, fromComposer: true };
}

const hourValue = (value: string) => {
  if (/^\d+$/.test(value)) return Number(value);
  return ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十', '十一', '十二'].indexOf(value.replace('两', '二'));
};

/** A suggestion only. Do not turn date-only or ambiguous instructions into a deadline. */
export function suggestedDue(input: string, now?: string): string | null {
  if (!now || !/^\d{4}-\d\d-\d\dT/.test(now)) return null;
  const matches = [...input.matchAll(/(今天|明天|后天|(?:下|本|这)?周[一二三四五六日天]|\d{4}-\d\d-\d\d)\s*(上午|下午|晚上|早上|中午|凌晨)?\s*(\d{1,2}|十[一二]?|[零一二两三四五六七八九])(?:[：:](\d{2})(?!\d)|[点时](?:(半)|(\d{1,2})分?)?)/g)];
  if (matches.length !== 1) return null;
  const [, when, part, value, minutes, half, minuteValue] = matches[0];
  const today = now.slice(0, 10);
  let day: string;
  if (when.includes('周')) {
    const requested = '一二三四五六日'.indexOf(when.slice(-1).replace('天', '日')) + 1;
    const delta = requested - (new Date(today + 'T00:00:00Z').getUTCDay() || 7);
    day = addDays(today, delta + (when.startsWith('下') || (when.startsWith('周') && delta < 0) ? 7 : 0));
  } else if (when.includes('-')) {
    const time = new Date(when + 'T00:00:00Z');
    if (!Number.isFinite(+time) || time.toISOString().slice(0, 10) !== when) return null;
    day = when;
  } else {
    day = addDays(today, ['今天', '明天', '后天'].indexOf(when));
  }
  let hour = hourValue(value);
  const minute = half ? 30 : Number(minutes || minuteValue || 0);
  if ((part === '晚上' && hour === 12) || hour < 0 || hour > 23 || minute > 59 || (part && hour > 12) || (!part && !minutes && hour < 12)) return null;
  if (part === '下午' || part === '晚上' || (part === '中午' && hour < 4)) {
    if (hour < 12) hour += 12;
  } else if (part === '凌晨' && hour === 12) hour = 0;
  return day + 'T' + String(hour).padStart(2, '0') + ':' + String(minute).padStart(2, '0');
}

export function draftFrom(kind: EntryKind, input: string, now?: string): Entry {
  const raw = input.trim();
  const words = raw.replace(/^(?:请|麻烦)?(?:帮我|给我)?(?:新建|创建|记下|保存|添加|写)(?:一[个条篇份项]|个|条|篇)?(?:笔记|待办(?:事项)?|任务)\s*[，,:：]?\s*/u, '').trim();
  const explicit = words.match(/^标题(?:是|为)?[：:\s]*[「“"]?(.{1,200}?)[」”"]?[，,\n]\s*(?:内容|正文|描述)(?:是|为)?[：:\s]*([\s\S]+)$/u);
  const source = (explicit?.[1] || words).split('\n')[0].replace(/^[#*>\s]+/, '').trim();
  const title = Array.from(source).slice(0, 60).join('');
  const body = explicit?.[2] || (kind === 'todo' && title === words ? '' : words);
  return { kind, title, body,
    priority: kind === 'todo' ? /高优先级|优先级高|紧急/.test(raw) ? 'high' : /低优先级|优先级低/.test(raw) ? 'low' : 'medium' : null,
    due_at: kind === 'todo' ? suggestedDue(raw, now) : null };
}

/** Only server-authored metadata can display a record action. Ignore generated Markdown. */
export function readAction(raw: unknown, source?: string): QuickAction | undefined {
  if (!isRecord(raw)) return;
  const { kind, key, scope, phrase, period } = raw;
  if (kind === 'search' && (scope === 'note' || scope === 'todo' || scope === 'pending' || scope === 'done' || scope === 'all')
      && typeof phrase === 'string' && phrase.length <= 120) {
    if (period === 'finished_today' || period === 'finished_yesterday') {
      return scope === 'done' ? { kind, scope, phrase, period } : undefined;
    }
    if ((scope === 'todo' || scope === 'pending' || scope === 'done') && (period === 'today' || period === 'tomorrow' || period === 'overdue')) {
      if (scope === 'done' && period === 'overdue') return;
      return { kind, scope, phrase, period };
    }
    return { kind, scope, phrase };
  }
  if ((kind === 'note' || kind === 'todo') && typeof key === 'string' && /^[a-f0-9]{32}$/.test(key) && source) {
    return { kind, requestKey: key, text: source };
  }
}
