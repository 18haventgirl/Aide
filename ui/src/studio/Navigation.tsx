import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Bot, Brain, CalendarDays, ChevronDown, PanelLeftClose, PanelLeftOpen, Search, Sunrise, Columns2, Info, LayoutGrid, ListChecks, LogOut, Menu, MessageCircle, NotebookPen, RefreshCcw, ScanLine, ShieldCheck } from 'lucide-react';
import { AppLogo } from '../components/app-logo';
import { Modal } from './Reader';
import type { StudioView } from './Studio';

export type Page = StudioView | 'chat' | 'medical-parser' | 'personal' | 'agents' | 'today' | 'plans' | 'memory';
export interface ModelTarget { origin: string; model: string; revision: string }
export type Capabilities = {
  agents: boolean; parser: 'local' | 'provider'; ocr: boolean;
  parserTarget?: ModelTarget; chatTarget?: ModelTarget; textChatTarget?: ModelTarget;
};

const core = [
  { id: 'overview', name: '健康概览', icon: LayoutGrid },
  { id: 'compare', name: '就诊对比', icon: Columns2 },
  { id: 'brief', name: '复诊清单', icon: ListChecks },
] as const;
const daily = [
  { id: 'today', name: '今天', icon: Sunrise },
  { id: 'plans', name: '行动计划', icon: CalendarDays },
  { id: 'memory', name: '长期记忆', icon: Brain },
] as const;
const tools = [
  { id: 'medical-parser', name: '病历解析', icon: ScanLine },
  { id: 'personal', name: '我的记录', icon: NotebookPen },
  { id: 'chat', name: '智能对话', icon: MessageCircle },
  { id: 'agents', name: '协作过程', icon: Bot },
] as const;

function SampleArt() {
  return <svg width="104" height="76" viewBox="0 0 104 76" aria-hidden="true" fill="none">
    <ellipse cx="50" cy="66" rx="40" ry="5" fill="#d7e4ff" />
    <path d="M17 17q-1-5 5-6l23-3q4 0 7 4l5 5 24-3q5 0 6 5l4 36-69 9Z" fill="#719aff" />
    <rect width="48" height="51" rx="4" x="27" y="11" transform="rotate(-10 27 11)" fill="#cfdeff" />
    <rect width="48" height="52" rx="4" x="35" y="3" transform="rotate(6 35 3)" fill="white" stroke="#c4d7ff" />
    <path d="m42 13 24 2m-25 5 32 3" stroke="#a6bffa" strokeWidth="3" strokeLinecap="round" />
    <path d="M19 32q-1-5 4-5l64 3q5 0 4 5l-7 26q-1 5-7 5l-51-2q-5 0-5-5Z" fill="#4d7df6" />
    <path d="m49 46 12 .5M55 40l-.5 12" stroke="#fff" strokeWidth="4.5" strokeLinecap="round" />
    <circle cx="82" cy="56" r="12" fill="#28bca5" stroke="#eef5ff" strokeWidth="3" />
    <path d="m77 56 3.5 3.5 6-7" stroke="white" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
  </svg>;
}

interface Props {
  children?: React.ReactNode; search?: () => void; standalone?: boolean; width: number; page: Page; select: (page: Page) => void;
  total: number; demo: boolean; username?: string; agents: boolean; logout?: () => void; reset: () => void;
}

export function Navigation({ children, search, width, page, select, total, demo, username, agents, logout, reset, standalone }: Props) {
  const [menu, show] = useState(false);
  const [help, explain] = useState(false);
  const [slim, collapse] = useState(false);
  const [medical, expand] = useState(true);
  const rail = slim && !demo;
  const command = () => { show(false); search?.(); };
  const choose = (next: Page) => { select(next); show(false); };
  const item = ({ id, name, icon: Icon }: typeof core[number] | typeof tools[number] | typeof daily[number]) => <button
    key={id} title={rail ? name : undefined} aria-label={rail ? name : undefined} aria-current={page === id ? 'page' : undefined} onClick={() => choose(id)}>
    <Icon size={18} strokeWidth={1.85} /><span>{name}</span>
    {id === 'brief' && total > 0 && <b>{total}</b>}
  </button>;
  const primary = demo ? core : [daily[0], ...(agents ? [tools[2]] : []), daily[1], daily[2]];
  const secondary = <>
    {!demo && <>
      {item(tools[1])}
      <button className="pa-nav-toggle" aria-expanded={medical} onClick={() => expand(!medical)}>
        <span>健康档案</span><ChevronDown size={14} /></button>
      {(medical || rail) && <>{core.map(item)}{item(tools[0])}</>}
      {agents && <><h3>工具</h3>{item(tools[3])}</>}
    </>}
    <div className="a-grow" />
    {demo && <div className="a-sample">
      <SampleArt />
      <h3>示例空间</h3>
      <p>仅使用虚构记录，刷新后恢复初始内容。</p>
      <button onClick={() => { show(false); reset(); }}><RefreshCcw size={14} />重置示例</button>
    </div>}
    <button aria-label="使用说明" title="使用说明" onClick={() => { show(false); explain(true); }}><Info size={18} /><span>使用说明</span></button>
    <Link className="a-nav-link" title={demo ? '个人助理示例' : '体验示例'} to="/try"><LayoutGrid size={18} /><span>{demo ? '个人助理示例' : '体验示例'}</span></Link>
    {standalone ? <a className="a-login" href="https://github.com/18haventgirl/Aide/tree/feature/aide-personal-agent"
      target="_blank" rel="noreferrer noopener">代码与部署说明<ArrowRight size={16} /></a>
      : demo ? <Link to={username ? '/workspace' : '/login'} className="a-login">
      {username ? '返回个人空间' : '登录个人空间'}<ArrowRight size={16} /></Link>
      : <div className="a-profile"><b>{username?.slice(0, 1).toUpperCase()}</b><span>{username}<small>个人空间</small></span>
        <button className="a-icon" aria-label="退出登录" onClick={logout}><LogOut size={17} /></button>
      </div>}
  </>;
  return <>
    <aside className="a-side" data-rail={rail} style={{ width: rail ? 76 : width }}>
      <div className="a-brand"><AppLogo compact={rail} />
        {!demo && <button className="a-icon" aria-label={rail ? '展开侧栏' : '收起侧栏'} title={rail ? '展开侧栏' : '收起侧栏'}
          onClick={() => collapse(!slim)}>{rail ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}</button>}
      </div>
      {!demo && <button className="pa-search-launch" title="快速查找" aria-label={rail ? '快速查找' : undefined} aria-keyshortcuts="Control+K Meta+K" onClick={command}><Search size={17} /><span>快速查找</span><kbd aria-hidden="true">{typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘ K' : 'Ctrl K'}</kbd></button>}
      <nav aria-label="主导航" className={demo ? 'a-nav' : 'a-nav pa-nav'}><h3>{demo ? '健康档案' : '个人空间'}</h3>{primary.map(item)}{secondary}</nav>
      {!rail && children}
    </aside>
    <div className="a-narrow-head"><AppLogo />
      {!demo && <button className="pa-push" aria-label="快速查找" onClick={command}><Search size={19} /></button>}
      <button onClick={() => show(true)} aria-label="打开菜单"><Menu size={21} /></button>
    </div>
    <nav aria-label="窄屏主导航" className="a-narrow-nav safe-bottom">
      {primary.map(item)}<button onClick={() => show(true)} aria-current={!primary.some(item => item.id === page) ? 'page' : undefined}>
        <Menu size={18} />更多
      </button>
    </nav>
    {menu && <Modal title="更多" close={() => show(false)}><nav className="a-nav">{secondary}</nav></Modal>}
    {help && <Modal title="使用说明" close={() => explain(false)}>
      <div className="a-guide">
        {!demo && <>
          <h3>今天与行动计划</h3><p>写下目标，选择拆分方式，核对时间再确认。Aide 会按进度建议下一步。提醒只在应用内显示，关闭页面时不会推送。</p>
          <h3>长期记忆</h3><p>从对话中摘取或手动添加一条记忆。开启后可以在纯对话和 AI 起草时主动勾选，停用后不可再选。</p>
          <h3>独立的健康档案</h3>
        </>}
        <h3>1 整理记录</h3>
        <p>{standalone ? '这是离线演示。使用“导入示例病历”核对虚构数据，刷新后恢复。请勿填写真实个人信息。' : demo ? '通过“导入示例病历”体验核对流程。登录个人空间后可导入自己的文档，并手动记录测量、症状与用药。' : '在健康概览中记一笔或导入病历。解析后先核对原文，确认后才会加入档案。更正记录可前往“我的记录”。'}</p>
        <h3>2 查找出处</h3>
        <p>在“问问档案”输入关键词、日期或问题。点击结果或趋势图上的测量点，可核对原文、人工更正或个人记录。就诊对比只展示文字上的不同。</p>
        <h3>3 准备复诊</h3>
        <p>选择一个字段加入复诊清单，添加想问的问题。离开前请下载或打印，清单只保留在当前页面。</p>
        <p className="a-privacy"><ShieldCheck size={17} />Aide 用于整理和回顾信息，不能代替医生的诊断或治疗建议。</p>
      </div>
    </Modal>}
  </>;
}
