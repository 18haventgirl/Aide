import { useEffect, useId, useRef, useState } from 'react';
import { ArrowUpRight, BookHeart, CalendarDays, Check, ChevronRight, ClipboardList, CornerDownLeft, FileText, HeartPulse, History,
  MessageCircle, Plus, Search, Sunrise, X, type LucideIcon } from 'lucide-react';
import type { Page } from '../studio/Navigation';
import type { Request } from './Plans';
import { categories, type Workspace } from './domain';

interface Entry {
  id: string; title: string; hint: string; icon: LucideIcon; open: () => void; also?: string;
}
interface Props {
  data?: Workspace; agents: boolean; navigate: (page: Page) => void; view: (key: string) => void;
  edit: (request: Request) => void; close: () => void;
}

export function QuickFind({ data, navigate, view, edit, agents, close }: Props) {
  const [text, setText] = useState('');
  const [index, select] = useState(0);
  const picker = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const id = useId();
  useEffect(() => {
    const dialog = picker.current!;
    dialog.showModal();
    field.current?.focus();
    return () => dialog.close();
  }, []);
  const q = text.trim().toLocaleLowerCase();
  const page = (id: Page, title: string, icon: LucideIcon): Entry =>
    ({ id, title, icon, open: () => navigate(id), hint: '页面' });
  const shortcuts: Entry[] = [
    { id: 'new-plan', title: '新建行动计划', hint: '操作', icon: Plus, open: () => edit({ kind: 'plan' }) },
    { id: 'new-memory', title: '添加长期记忆', hint: '操作', icon: BookHeart, open: () => edit({ kind: 'memory' }) },
    ...(agents ? [page('chat', '智能对话', MessageCircle)] : []),
    page('today', '今天', Sunrise), page('plans', '行动计划', CalendarDays), page('memory', '长期记忆', History),
    page('personal', '我的记录', FileText), page('overview', '健康概览', HeartPulse),
    page('medical-parser', '病历解析', ClipboardList), page('compare', '就诊对比', ArrowUpRight),
    page('brief', '复诊清单', Check),
    ...(agents ? [page('agents', '协作过程', ChevronRight)] : []),
  ];
  const plans: Entry[] = (data?.plans ?? []).map(p => ({
    id: p.key, title: p.title, hint: p.state === 'draft' ? '草稿' : '计划', icon: CalendarDays, open: () => view(p.key),
    also: p.goal + ' ' + p.steps.map(s => s.title).join(' '),
  }));
  const memories: Entry[] = q ? (data?.memories ?? []).map(m => ({
    id: m.key, title: m.body, hint: categories[m.category], icon: BookHeart, open: () => edit({ kind: 'memory', current: m }),
  })) : [];
  const entries = q ? [...shortcuts, ...plans, ...memories].filter(row =>
    [row.title, row.hint, row.also].some(s => s?.toLocaleLowerCase().includes(q))).slice(0, 40)
    : [...shortcuts.slice(0, 3), ...plans.slice(0, 3), ...shortcuts.slice(3)];
  const current = entries[index] ? index : 0;
  const choose = (row?: Entry) => { if (row) { close(); row.open(); } };
  const active = entries[current]?.id;
  useEffect(() => {
    if (active) document.getElementById(id + active)?.scrollIntoView({ block: 'nearest' });
  }, [id, active]);
  return <dialog className="a-dialog pa-find" ref={picker} aria-label="快速查找"
    onCancel={e => { e.preventDefault(); close(); }} onClick={e => { if (e.target === e.currentTarget) close(); }}>
    <div className="pa-find-surface">
      <div className="pa-find-input">
        <Search size={21} />
        <input aria-label="搜索计划、记忆或页面" placeholder="搜索计划、记忆或页面" value={text} ref={field}
          autoComplete="off" role="combobox" aria-expanded="true" aria-controls={id}
          aria-activedescendant={active ? id + active : undefined} onChange={e => { select(0); setText(e.target.value); }}
          onKeyDown={e => {
            if (e.nativeEvent.isComposing || !entries.length) return;
            if (e.key === 'Enter') { e.preventDefault(); choose(entries[current]); }
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              select((current + entries.length + (e.key === 'ArrowDown' ? 1 : -1)) % entries.length);
            }
          }} />
        <button className="a-icon" aria-label="关闭搜索" onClick={close}><X size={17} /></button>
      </div>
      <div aria-label="可用操作与结果" role="listbox" id={id} className="pa-find-list">
        {entries.map((row, i) => <div key={row.id} id={id + row.id} role="option" aria-selected={i === current}
          onMouseMove={() => { if (current !== i) select(i); }} onClick={() => choose(row)}>
          <row.icon size={17} /><span>{row.title}</span><small>{row.hint}</small>{i === current && <CornerDownLeft size={15} />}
        </div>)}
      </div>
      {!entries.length && <p role="status">没有匹配的结果，试试更短的关键词。</p>}
      <div className="pa-find-foot"><span>只搜索当前账号，关键词留在本页</span><span>↑ ↓ 选择 · ↵ 打开</span></div>
    </div>
  </dialog>;
}
