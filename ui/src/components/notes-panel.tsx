import { useCallback, useEffect, useState } from 'react';
import { FilePenLine, FileText, PencilLine, Plus, Search, Tag, Trash2 } from 'lucide-react';
import { useOperation } from '../assistant/api';
import { Modal } from '../studio/Reader';
import { RecordList } from './record-layout';
import { PER_PAGE, saveRecord, useRecordPage } from '../hooks/useRecordPage';
import type { Note } from '../lib/types';
import type { SearchNote } from '../lib/api-contracts';
import { noteAPI } from '../services/apiService';

const builtins: Record<string, string> = {
  'lifestyle tips': '生活小贴士', 'cooking advice': '烹饪建议', 'weather interpretation': '天气解读', 'news context': '新闻背景',
};
const states: Record<string, string> = { draft: '草稿', published: '已保存', archived: '已归档' };
const empty = { title: '', content: '', tag: '', status: 'draft' };
const tagName = (tag: string) => Object.hasOwn(builtins, tag) ? builtins[tag] : tag;
const statusName = (s: string) => Object.hasOwn(states, s) ? states[s] : s;
const updated = (n: Note) => (n.updated_at ?? n.last_updated ?? n.created_at ?? '').slice(0, 10);
type Props = { userId: number; changed: () => void };

export function NotesPanel({ userId, changed }: Props) {
  const uid = String(userId);
  const [query, search] = useState('');
  const [tag, byTag] = useState('');
  const [status, byStatus] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const [open, setOpen] = useState<'show' | 'form' | 'delete'>();
  const [note, current] = useState<Note>();
  const [fields, edit] = useState(empty);
  const op = useOperation();
  const phrase = query.trim();
  const load = useCallback(async (offset: number, signal: AbortSignal): Promise<SearchNote[]> => {
    const filters = { tag: tag || undefined, status: status || undefined };
    const r = phrase ? await noteAPI.searchNotes(uid, { ...filters, query: phrase, limit: 50, use_vector_search: false }, signal)
      : await noteAPI.getNotes(uid, { ...filters, limit: PER_PAGE + 1, offset });
    if (!Array.isArray(r.data?.data)) throw new Error('暂时无法读取笔记，请重试。');
    return r.data.data.filter(n => String(n.user_id) === uid);
  }, [uid, tag, status, phrase]);
  const list = useRecordPage(load, !!phrase);
  const filtered = !!(phrase || tag || status);
  useEffect(() => {
    let active = true;
    noteAPI.getTags(uid).then(r => {
      if (active && Array.isArray(r.data?.data)) setTags(r.data.data.filter(t => typeof t === 'string' && t));
    }).catch(() => { /* Existing and built-in labels remain available. */ });
    return () => { active = false; };
  }, [uid, list.revision]);

  const options = Array.from(new Set([...Object.keys(builtins), ...tags, ...(fields.tag ? [fields.tag] : [])]));
  function begin(n?: Note) {
    current(n); op.setError('');
    edit(n ? { title: n.title, content: n.content, tag: n.tag || '', status: n.status } : empty);
    setOpen('form');
  }
  function view(id: number) {
    void op.run('load', async signal => {
      const { data } = await noteAPI.getNote(uid, String(id));
      if (signal.aborted) return;
      if (!data || String(data.user_id) !== uid) throw new Error('笔记已变动，请刷新。');
      current(data); setOpen('show');
    });
  }
  function close() { if (!op.busy) { setOpen(undefined); current(undefined); op.setError(''); } }
  function submit() {
    void op.run('save', async signal => {
      const value = { ...fields, title: fields.title.trim() };
      if (open === 'delete' && note) await saveRecord(noteAPI.deleteNote(uid, String(note.id)));
      else if (note) await saveRecord(noteAPI.updateNote(uid, String(note.id), { ...value, tag: value.tag === (note.tag || '') ? undefined : value.tag }));
      else await saveRecord(noteAPI.createNote(uid, value));
      changed();
      if (signal.aborted) return;
      if (!note) { search(''); byStatus(''); byTag(''); list.select(0); }
      setOpen(undefined); current(undefined); edit(empty); list.refresh();
    });
  }
  const message = op.error && <div className="pa-warn" role="alert">{op.error}</div>;
  const pending = !!op.busy;
  return <>
    <div className="pa-record-bar">
      <label className="pa-search"><Search size={17} /><input aria-label="搜索笔记" type="search" placeholder="搜索标题或正文"
        value={query} onChange={e => { search(e.target.value); list.select(0); }} /></label>
      <select className="pa-field" aria-label="笔记标签筛选" value={tag} onChange={e => { byTag(e.target.value); list.select(0); }}>
        <option value="">所有标签</option>
        {options.map(t => <option key={t} value={t}>{tagName(t)}</option>)}
      </select>
      <select className="pa-field" aria-label="笔记状态筛选" value={status} onChange={e => { byStatus(e.target.value); list.select(0); }}>
        <option value="">所有状态</option>
        {Object.keys(states).map(s => <option key={s} value={s}>{statusName(s)}</option>)}
      </select>
      <button className="a-btn a-primary" disabled={pending} onClick={() => begin()}><Plus size={16} />新建笔记</button>
    </div>
    {!open && message}
    <RecordList state={list} empty={<>
      <span className="pa-stamp"><FilePenLine size={23} /></span>
      <h2>{filtered ? '没有符合条件的笔记' : '在这里记录你的想法'}</h2>
      {filtered ? <button className="a-btn" onClick={() => { search(''); byTag(''); byStatus(''); list.select(0); }}>清空筛选</button>
        : <p>计划中交付的提纲、总结和手写笔记都会保存在这里。</p>}
    </>}>
      <div className="pa-notebooks">
        {list.items.map(n => <button className="pa-card pa-paper" key={n.id} disabled={pending} onClick={() => view(n.id)}>
          <span className="pa-between"><span className="pa-tag" data-tone={n.status === 'published' ? 'routine' : 'draft'}>{statusName(n.status)}</span>
            <small>{updated(n)}</small></span>
          <strong><FileText size={18} />{n.title}</strong>
          <span className="pa-snippet">{n.snippet || n.content || '暂无内容'}</span>
          {n.tag && <small><Tag size={14} />{tagName(n.tag)}</small>}
        </button>)}
      </div>
      {phrase && list.items.length === 50 && <p className="pa-help">仅显示前 50 条匹配内容，请输入更具体的关键词。</p>}
    </RecordList>
    {open === 'show' && note && <Modal title="查看笔记" close={close}
      footer={<><button className="pa-plain pa-remove" onClick={() => setOpen('delete')}><Trash2 size={15} />删除笔记</button>
        <button className="a-btn" onClick={close}>返回列表</button>
        <button className="a-btn a-primary" onClick={() => begin(note)}><PencilLine size={16} />编辑笔记</button></>}>
      <div className="pa-form pa-full-record"><h3>{note.title}</h3>
        <p className="pa-meta">{[statusName(note.status), note.tag && tagName(note.tag), updated(note)].filter(Boolean).join(' · ')}</p>
        <div>{note.content || '暂无内容'}</div></div>
    </Modal>}
    {open === 'form' && <Modal title={note ? '编辑笔记' : '新建笔记'} close={close} footer={<>
      <button className="a-btn" disabled={pending} onClick={close}>取消</button>
      <button className="a-btn a-primary" onClick={submit} disabled={pending || !fields.title.trim()}>{pending ? '保存中…' : '保存笔记'}</button></>}>
      <fieldset className="pa-form" disabled={pending}>
        <label className="pa-label">笔记标题<input className="pa-field" placeholder="给笔记起个名字" maxLength={200} value={fields.title}
          onChange={e => edit({ ...fields, title: e.target.value })} /></label>
        <label className="pa-label">正文<textarea className="pa-field" rows={7} maxLength={10000} value={fields.content}
          onChange={e => edit({ ...fields, content: e.target.value })} /></label>
        <div className="pa-entry-fields"><label className="pa-label">标签<select className="pa-field" value={fields.tag}
          onChange={e => edit({ ...fields, tag: e.target.value })}>
          <option value="">不设标签</option>{options.map(t => <option key={t} value={t}>{tagName(t)}</option>)}
        </select></label>
          <label className="pa-label">状态<select className="pa-field" value={fields.status} onChange={e => edit({ ...fields, status: e.target.value })}>
            {Object.keys(states).map(s => <option key={s} value={s}>{statusName(s)}</option>)}
          </select></label></div>
        {message}
      </fieldset>
    </Modal>}
    {open === 'delete' && note && <Modal title="删除笔记？" close={close} footer={<>
      <button className="a-btn" disabled={pending} onClick={close}>取消</button>
      <button className="a-btn pa-danger" disabled={pending} onClick={submit}>确认删除笔记</button></>}>
      <div className="pa-form"><blockquote>{note.title}</blockquote><p>删除后无法恢复。若笔记来自计划，步骤中的笔记链接也将失效。</p>{message}</div>
    </Modal>}
  </>;
}
