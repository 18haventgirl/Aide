/** Wall times are supplied by the server in China Standard Time, without an offset.
 * Use only calendar arithmetic here, never interpret an account's times as browser local time.
 */
export const categories = { preference: '偏好', routine: '习惯', goal: '目标', context: '背景' } as const;
export type Category = keyof typeof categories;
export type MemoryRef = { key: string; version: number };
export interface MemoryInput {
  body: string; category: Category; source: 'manual' | 'chat'; enabled: boolean; pinned: boolean;
}
export interface Memory extends MemoryInput, MemoryRef { changed: string }
export interface Schedule { start: string; clock: string; minutes: number; weekdays: boolean; deadline: string | null }
export interface StepInput { title: string; detail: string; minutes: number }
export interface Draft { title: string; steps: StepInput[] }
export interface PlanInput extends Draft { goal: string; schedule: Schedule; source: 'manual' | 'ai' | 'template' }
export interface Step extends StepInput {
  position: number; start: string | null; end: string | null;
  todo_id: number | null; task_stamp: string | null; done: boolean; removed: boolean;
  note_id: number | null; delivered: boolean; edited: boolean;
}
export interface Plan extends PlanInput {
  key: string; version: number; changed: string; quiet_until: string | null;
  state: 'draft' | 'active' | 'closed'; done: number; can_undo: boolean; steps: Step[];
  events: { kind: string; version: number; at: string; amount: number }[];
}
export type Slot = { start: string; end: string };
export type Preview = {
  slots: Slot[]; minutes: number; days: number; conflicts: number; late_days: number; preview: string;
  positions?: number[];
};
export type Todo = { id: number; title: string; end: string | null; priority: string; task_stamp: string };
export type Workspace = {
  now: string; timezone: string; standalone: Todo[]; plans: Plan[]; memories: Memory[];
  suggestion: null | { kind: 'late' | 'now' | 'today' | 'next'; plan: string; position: number; late: number };
};
export type Manage = 'snooze' | 'resume' | 'delete' | 'undo';
export type StepAction = { operation: 'complete' | 'reopen' } | { operation: 'deliver'; title: string; body: string };
export type Prompt = { text: string; id: number };
export const examples = ['周五前准备一次项目分享，每天 45 分钟', '用一周复习英语，每天 30 分钟', '安排一次周末旅行'];
export const dayNames = '日一二三四五六';
const two = (value: number) => String(value).padStart(2, '0');
const dateOnly = (day: string) => new Date(day.slice(0, 10) + 'T00:00:00Z');
export const weekday = (day: string) => dayNames[dateOnly(day).getUTCDay()];
export const addDays = (day: string, count: number) => new Date(+dateOnly(day) + 86400000 * count).toISOString().slice(0, 10);
export const monthDay = (day: string) => `${+day.slice(5, 7)}月${+day.slice(8, 10)}日`;
export const dateTime = (time?: string | null, now?: string) => {
  if (!time) return '未定时间';
  const today = now?.slice(0, 10), day = time.slice(0, 10);
  const when = today === day ? '今天' : today && addDays(today, 1) === day ? '明天' :
    (today && day.slice(0, 4) !== today.slice(0, 4) ? day.slice(0, 4) + '年' : '') + monthDay(day);
  return when + ' ' + time.slice(11, 16);
};
export const interval = (slot: { start: string | null; end: string | null }, now: string) =>
  slot.start && slot.end ? dateTime(slot.start, now) + ' – ' + slot.end.slice(11, 16) : '未安排时间';
export const greeting = (now: string) => {
  const hour = +now.slice(11, 13);
  return hour < 5 ? '夜深了' : hour < 11 ? '早上好' : hour < 14 ? '中午好' : hour < 18 ? '下午好' : '晚上好';
};
export const keyFor = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
export const stepInput = ({ title, detail, minutes }: StepInput) =>
  ({ title: title.trim().slice(0, 140), detail: detail.trim().slice(0, 800), minutes });

function terms(text: string) {
  const out = new Set<string>();
  for (const word of text.normalize('NFKC').toLowerCase().match(/[a-z0-9]+|[\u3400-\u9fff]+/g) || []) {
    if (/^[a-z0-9]/.test(word)) out.add(word);
    else for (let i = 1; i < word.length; i++) out.add(word.slice(i - 1, i + 1));
  }
  return out;
}

/** Rank locally. It is still up to the user to include a specific version. */
export function rankMemories(items: Memory[], text: string) {
  const query = terms(text);
  return items.filter(m => m.enabled).map(m => {
    let overlap = 0;
    for (const term of terms(m.body)) if (query.has(term)) overlap += 1;
    return { memory: m, score: overlap * 2 + Number(!!m.pinned) };
  }).sort((a, b) => b.score - a.score);
}

export function activeRefs(items: Memory[], selected: MemoryRef[]) {
  const active = new Map(items.filter(m => m.enabled).map(m => [m.key, m.version]));
  return selected.filter(ref => active.get(ref.key) === ref.version).slice(0, 4);
}

type WindowHint = Partial<Pick<Schedule, 'minutes' | 'clock' | 'weekdays'>>;

function windowIn(raw: string): WindowHint {
  const text = raw.normalize('NFKC').replace(/\s+/g, '').replace(/(十一|十二|[一二两三四五六七八九十])(?=点)/g,
    m => String(({ 十一: 11, 十二: 12, 两: 2 } as Record<string, number>)[m] ?? '零一二三四五六七八九十'.indexOf(m)));
  const hint: WindowHint = {};
  const amount = /(?:每[天晚日晨早次]|一天|每天最多|每日最多|每天可用|每天有|每天能腾出|每天最多腾出|每个工作日|留出|专注|可用|空出|腾出|有)(?:可用|空出|安排|学习|练习|约|最多|能用)?(\d{1,3}|半|一|两)(分钟|分|小时)/.exec(text);
  if (amount) {
    const unit = amount[2] === '小时' ? 60 : 1;
    const n = ({ 半: .5, 一: 1, 两: 2 }[amount[1]] ?? Number(amount[1])) * unit;
    if (Number.isInteger(n)) hint.minutes = n;
  }
  const time = /(早上|早晨|上午|中午|下午|晚上|每晚|每天|每天早上|每天晚上)?(?<!\d)(\d{1,2})(?:点(半|\d{1,2})?|:(\d{2}))/.exec(text);
  if (time) {
    let hour = Number(time[2]);
    if (/下午|晚/.test(time[1] ?? '') && hour < 12) hour += 12;
    const minute = time[3] === '半' ? 30 : Number(time[3] ?? time[4] ?? 0);
    if (hour < 24 && minute < 60) hint.clock = two(hour) + ':' + two(minute);
  }
  if (/工作日|周一[至到]周五|周末休息/.test(text)) hint.weekdays = true;
  return hint;
}

/** Explicitly copy a routine into the form. This never selects it for the provider. */
export function routineChoices(items: Memory[], schedule: Schedule) {
  return items.flatMap(memory => {
    if (!memory.enabled || !['routine', 'preference'].includes(memory.category)) return [];
    if (/不[想能希望要宜可]|没[有空]|避免|不要|不安排|除外|别在|请勿|无法|不能|尽量避开|取消|仅周末|只在周末/.test(memory.body)) return [];
    const hint = windowIn(memory.body);
    if (!hint.clock && !hint.minutes) return [];
    const next = { ...schedule, ...hint };
    if (checkSchedule(next)) return [];
    const same = next.clock === schedule.clock && next.minutes === schedule.minutes && next.weekdays === schedule.weekdays;
    return [{ memory, next, same }];
  }).slice(0, 3);
}

export function suggestedSchedule(now: string, goal: string): Schedule {
  const text = goal.normalize('NFKC').replaceAll(' ', '');
  const today = now.slice(0, 10);
  const start = addDays(today, /后天(开始|起)/.test(text) ? 2 : /明天(开始|起)/.test(text) ? 1 : 0);
  const prefs = windowIn(text);
  const minutes = Math.max(15, Math.min(240, prefs.minutes ?? 45));
  const preferred = prefs.clock ?? (/早晨|早上|上午/.test(text) ? '08:00' : '19:00');
  const clock = Number(preferred.slice(0, 2)) * 60 + Number(preferred.slice(3)) + minutes < 1440 ? preferred : '19:00';
  let deadline: string | null = null;
  const end = /(下|本|这)?(?:周|星期)([一二三四五六日天])(?:前|之?内|截止|结束|完成|要|之前)/.exec(text);
  if (end) {
    const dow = dateOnly(today).getUTCDay() || 7;
    const delta = ('一二三四五六日'.indexOf(end[2].replace('天', '日')) + 1) - dow;
    deadline = addDays(today, delta + (end[1] === '下' || delta < 0 ? 7 : 0));
  } else if (/明天(?:之?前|截止|完成)/.test(text)) deadline = addDays(today, 1);
  else if (/今天(?:之?前|截止|完成|内)/.test(text)) deadline = today;
  else if (/一周内|用一周/.test(text)) deadline = addDays(start, 6);
  return { start, clock, minutes, weekdays: prefs.weekdays ?? false, deadline };
}

export function checkSchedule(s: Schedule) {
  if (!s.start || !s.clock) return '请先选择开始日期和每日时段。';
  if (s.deadline && s.deadline < s.start) return '截止日期需要在开始日期当天或之后。';
  if (!(Number.isInteger(s.minutes) && s.minutes >= 15 && s.minutes <= 240)) return '每天可用时间需要在 15 到 240 分钟之间。';
  if (Number(s.clock.slice(0, 2)) * 60 + Number(s.clock.slice(3)) + s.minutes >= 1440) return '每日时段需在午夜前结束，请把开始时间提前。';
  return '';
}

export function checkDraft(plan: PlanInput) {
  if (!plan.goal.trim() || !plan.title.trim()) return '请填写目标和计划名称。';
  if (plan.goal.trim().length > 800) return '请将目标精简到 800 字以内。';
  const schedule = checkSchedule(plan.schedule);
  if (schedule) return schedule;
  if (!plan.steps.length || plan.steps.length > 10) return '每个计划可以有 1 到 10 步。';
  const titles = new Set<string>();
  for (const [i, s] of plan.steps.entries()) {
    const title = s.title.trim().toLowerCase();
    if (!title) return `请填写第 ${i + 1} 步的名称。`;
    if (titles.has(title)) return `第 ${i + 1} 步重名了，请换个名称。`;
    if (!Number.isInteger(s.minutes) || s.minutes < 5 || s.minutes > plan.schedule.minutes)
      return `第 ${i + 1} 步需在 5 到 ${plan.schedule.minutes} 分钟之间，可以拆小这一步或增加每日时长。`;
    titles.add(title);
  }
  return '';
}

type Pattern = [RegExp, string, [string, string, number][]];
const patterns: Pattern[] = [
  [/分享|汇报|演讲|述职|答辩|演示|路演|ppt/i, '准备分享', [
    ['写出分享提纲', '说清楚听众是谁、他们最关心的问题、希望带走的一句话，再列出三个要点。', 20],
    ['挑选一个有说服力的实例', '收集实例、演示素材或可核对的数据，每个要点配一条依据。', 25],
    ['制作演示初稿', '按提纲完成开场、关键页和结论，标注演讲时间。', 40],
    ['计时彩排并定稿', '完整讲一遍，精简超时的内容，准备两个常见问题的回答。', 20],
  ]],
  [/学习|复习|备考|练习|英语|阅读|读完|考试|面试/, '学习与复习', [
    ['做一次摸底练习', '不看答案试做一道题，记下卡住的地方，列出要补的知识点。', 15],
    ['集中学习第一个难点', '阅读一份材料，合上资料后用自己的话解释它。', 30],
    ['动手完成一组练习', '针对最不熟悉的部分练习，错题附上出错原因。', 25],
    ['隔天回忆并自测', '在不看资料的情况下重做，整理一张复习卡片。', 20],
  ]],
  [/出行|旅行|旅游|游玩|度假|出游|行程/, '出行安排', [
    ['确认日期和预算', '列出出发地、同行人数、预算上限和必去的地点。', 15],
    ['比较交通与住宿', '核对班次、接驳时间、总价和取消条件，先保留两个备选。', 30],
    ['按距离排出每日路线', '相邻地点安排在一起，每天留出一段机动时间。', 30],
    ['核对出发清单', '逐项核对证件、订单、天气和出发时间，缺失的项目单独标出。', 15],
  ]],
  [/写|文章|论文|报告|博客|创作|文案/, '写作计划', [
    ['定下读者与核心观点', '写下读者的问题和你希望他们记住的一句结论。', 10],
    ['整理提纲与材料', '按段落给出小标题和支撑信息，标出待核实之处。', 25],
    ['完成第一版正文', '先按提纲写完一版，暂时跳过需要补充的资料。', 40],
    ['校对并整理交付稿', '检查逻辑、事实、引用和格式，再通读一次。', 20],
  ]],
  [/开发|上线|编程|编码|网站|发版|重构|应用/, '项目迭代', [
    ['写清使用场景和验收条件', '用一个具体例子说明输入、期望结果和异常情况。', 20],
    ['打通一个完整使用流程', '从一个简单输入开始，完成最小可用功能并记录运行方式。', 45],
    ['补齐测试和异常处理', '覆盖正常、空输入、重复提交和失败恢复，记录验证结果。', 35],
    ['整理发布和回退步骤', '复查配置与日志，核对说明文档并写出回退方式。', 20],
  ]],
];
export function quickDraft(goal: string, minutes: number): Draft {
  const title = goal.trim().split(/[，。；\n]/)[0].slice(0, 48) || '我的计划';
  const chunks = goal.trim().replace(/^先/, '').split(/[,，。；;\n]?(?:然后|接着|最后|再去)|[\n；;]+/)
    .map(s => s.replace(/^[，、, ]+|[，。、, ]+$/g, '').slice(0, 140)).filter(Boolean);
  if (chunks.length > 1 && chunks.length <= 10 && new Set(chunks).size === chunks.length)
    return { title, steps: chunks.map(part => ({ title: part, detail: '', minutes: Math.min(25, minutes) })) };
  const match = patterns.find(([rule]) => rule.test(goal));
  const rows: Pattern[2] = match?.[2] ?? [
    ['确认想要的结果', '用一句话描述做完后能看到的变化，列出需要的资源。', 10],
    ['完成最小的第一步', '先完成可以独立检查的一部分，记录遇到的问题。', 25],
    ['核对目标并整理下一步', '把结果与目标逐项对照，标记仍需补充的部分。', 15],
  ];
  return { title: title || match?.[1] || '我的计划', steps: rows.map(([name, detail, n]) =>
    ({ title: name, detail, minutes: Math.min(n, minutes) })) };
}
