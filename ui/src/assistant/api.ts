import { useCallback, useEffect, useRef, useState } from 'react';
import { apiClient } from '../services/apiService';
import { toApiError } from '../lib/api-errors';
import type { Entry, EntryKind } from './recordActions';
import type { Draft, Manage, Memory, MemoryInput, MemoryRef, Plan, PlanInput, Preview, Schedule, Step, StepAction, StepInput, Todo, Workspace } from './domain';

const base = '/api/assistant';
const planRoute = (key: string) => `${base}/plans/${key}`;
const compose = async <T>(request: { purpose: 'plan' | 'note' | 'capture-note' | 'capture-todo'; goal: string; minutes: number; step?: StepInput;
  memories: MemoryRef[]; target_revision: string }, signal: AbortSignal) =>
  (await apiClient.post<T>(base + '/compose', request, { signal, timeout: 95000, inlineError: true })).data;

export const personalApi = {
  async read(signal: AbortSignal) {
    const { data } = await apiClient.get<Workspace>(base, { signal });
    if (!Array.isArray(data?.plans) || !Array.isArray(data.memories)) throw new Error('请确认后端服务已升级到个人助理版。');
    return data;
  },
  async remember(input: MemoryInput, current?: Memory) {
    const value = { ...input, version: current?.version ?? 0 };
    return current ? (await apiClient.put<Memory>(base + '/memories/' + current.key, value)).data :
      (await apiClient.post<Memory>(base + '/memories', value)).data;
  },
  forget: (m: Memory) => apiClient.delete(base + '/memories/' + m.key, { params: { version: m.version } }),
  arrange: (kind: EntryKind, goal: string, revision: string, signal: AbortSignal) =>
    compose<Pick<Entry, 'title' | 'body'>>({
      purpose: kind === 'todo' ? 'capture-todo' : 'capture-note', goal,
      target_revision: revision, minutes: 60, memories: [],
    }, signal),
  plan: (goal: string, minutes: number, memories: MemoryRef[], revision: string, signal: AbortSignal) =>
    compose<Draft>({ purpose: 'plan', goal, minutes, memories, target_revision: revision }, signal),
  note: (goal: string, minutes: number, step: StepInput, memories: MemoryRef[], revision: string, signal: AbortSignal) =>
    compose<{ body: string }>({ purpose: 'note', goal, minutes, step, memories, target_revision: revision }, signal),
  linkedNote: async (plan: Plan, step: Step, signal: AbortSignal) =>
    (await apiClient.get<{ id: number; title: string; body: string }>(
      planRoute(plan.key) + '/steps/' + step.position + '/note', { signal })).data,
  preview: async (plan: PlanInput) => (await apiClient.post<Preview>(base + '/preview', plan)).data,
  save: async (key: string, plan: PlanInput, version: number, activate: boolean, preview: string) =>
    (await apiClient.put<Plan>(planRoute(key), { version, plan, activate, preview })).data,
  reflow: async (plan: Plan, schedule: Schedule) =>
    (await apiClient.post<Preview>(planRoute(plan.key) + '/reschedule', { version: plan.version, schedule })).data,
  move: async (plan: Plan, schedule: Schedule, preview: string) =>
    (await apiClient.post<Plan>(planRoute(plan.key) + '/reschedule', { version: plan.version, schedule, preview })).data,
  manage: (plan: Plan, action: Manage) => apiClient.post(planRoute(plan.key) + '/' + action, { version: plan.version }),
  act: async (plan: Plan, step: Step, action: StepAction) =>
    (await apiClient.post<Plan>(planRoute(plan.key) + '/steps/' + step.position, {
      version: plan.version, task_stamp: step.task_stamp, ...action,
    })).data,
  complete: (task: Pick<Todo, 'id' | 'task_stamp'>) => apiClient.post(base + '/tasks/' + task.id + '/complete', { task_stamp: task.task_stamp }, { inlineError: true }),
};

export function useAssistant(enabled: boolean) {
  const [data, setData] = useState<Workspace>();
  const [error, setError] = useState('');
  const active = useRef<AbortController | null>(null);

  const refresh = useCallback(async () => {
    if (!enabled) return;
    active.current?.abort();
    const next = new AbortController();
    active.current = next;
    try {
      const fresh = await personalApi.read(next.signal);
      if (!next.signal.aborted) { setData(fresh); setError(''); }
    } catch (error) {
      if (!next.signal.aborted) setError(toApiError(error).message);
    } finally {
      if (active.current === next) active.current = null;
    }
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return;
    void refresh();
    const whenVisible = () => {
      if (document.visibilityState === 'visible' && !active.current) void refresh();
    };
    window.addEventListener('focus', whenVisible);
    document.addEventListener('visibilitychange', whenVisible);
    const timer = window.setInterval(whenVisible, 60000);
    return () => {
      active.current?.abort();
      window.clearInterval(timer);
      window.removeEventListener('focus', whenVisible);
      document.removeEventListener('visibilitychange', whenVisible);
    };
  }, [refresh, enabled]);
  return { data, error, refresh };
}

/** A synchronous lock also covers two clicks before React has committed disabled. */
export function useOperation() {
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const lock = useRef<AbortController | null>(null);
  const stop = useCallback(() => { lock.current?.abort(); }, []);
  useEffect(() => () => stop(), [stop]);
  async function run(label: string, operation: (signal: AbortSignal) => Promise<void>) {
    if (lock.current) return;
    const next = new AbortController();
    lock.current = next;
    setBusy(label); setError('');
    try {
      await operation(next.signal);
    } catch (error) {
      if (!next.signal.aborted) setError(toApiError(error).message);
    } finally {
      if (lock.current === next) { lock.current = null; setBusy(''); }
    }
  }
  return { busy, error, run, stop, setError };
}
