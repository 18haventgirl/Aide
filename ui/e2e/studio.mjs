/** Real production bundle + API smoke test. Run against disposable loopback data only. */
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { AxeBuilder } from '@axe-core/playwright';

const { AIDE_SMOKE_BASE_URL: base, AIDE_SMOKE_USERNAME: username, AIDE_SMOKE_PASSWORD: password,
  AIDE_SMOKE_ARTIFACTS: artifacts, AIDE_BROWSER_CHANNEL: channel } = process.env;
assert(base && username && password, 'Use python scripts/smoke.py --browser with an isolated database');
const target = new URL(base);
assert(['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname));
assert.equal(target.origin, base);
if (artifacts) await mkdir(artifacts, { recursive: true });
const browser = await chromium.launch({ headless: true, channel: channel || undefined });
const context = await browser.newContext({ locale: 'zh-CN', timezoneId: 'Asia/Shanghai', reducedMotion: 'reduce',
  viewport: { width: 1440, height: 935 }, acceptDownloads: true });
const page = await context.newPage();
page.setDefaultTimeout(10000);
const dialog = page.getByRole('dialog');
const button = (name, root = page) => root.getByRole('button', { name, exact: typeof name === 'string' });
const click = async (name, root) => button(name, root).click();
const visible = async locator => locator.waitFor({ state: 'visible' });
const hidden = async locator => locator.waitFor({ state: 'hidden' });
const requests = [], offsite = [], errors = [], a11y = [], sockets = [];
let stage;
const log = text => { stage = text; console.log('→ ' + text); };
const screenshot = async name => {
  if (!artifacts) return;
  await page.mouse.move(2, 2);
  await page.screenshot({ path: join(artifacts, name + '.png'), animations: 'disabled' });
};
async function accessibility(screen) {
  const violations = (await new AxeBuilder({page})
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze()).violations;
  for (const {id, nodes, impact} of violations) {
    a11y.push({screen, id, impact, count: nodes.length, first: nodes[0].target, summary: nodes[0].failureSummary});
  }
}
async function fits(width, height) {
  await page.setViewportSize({width, height});
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const overflow = await page.evaluate(() => [...document.querySelectorAll('html,body,main,.pa-scroll,.pa-hero,.pa-composer,.a-scroll,.a-studio,.a-dialog-body,.a-overview,.a-chart,.a-ask,.a-brief')]
    .filter(el => el.clientWidth && el.scrollWidth > el.clientWidth + 1).map(el => [el.tagName, el.className, el.scrollWidth, el.clientWidth]));
  assert.deepEqual(overflow, [], 'Horizontal overflow at ' + width + 'px ' + JSON.stringify(overflow));
}
const api = async (path, options = {}) => {
  const res = await page.request.fetch(base + path, { failOnStatusCode: false, ...options });
  assert(res.ok(), path + ' returned ' + res.status());
  return res.json();
};
await context.route('**/*', route => {
  const url = new URL(route.request().url());
  if (url.protocol === 'data:' || url.protocol === 'blob:') return route.continue();
  if (url.origin !== target.origin) { offsite.push(url.origin); return route.abort(); }
  if (url.pathname.startsWith('/api/')) requests.push(url.pathname);
  return route.continue();
});
page.on('websocket', socket => sockets.push(new URL(socket.url()).pathname));
page.on('pageerror', error => errors.push(error.name + ' ' + error.message.slice(0, 90)));
page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text().slice(0, 110)); });

try {
  log('Public workspace runs entirely from static assets');
  await page.goto(base + '/', {waitUntil:'networkidle'});
  await visible(page.getByText('虚构示例', { exact: true }));
  await screenshot('tour');
  await accessibility('tour');
  await fits(360, 780);
  await screenshot('tour-mobile');
  const pref = page.getByRole('checkbox', { name: '这次参考这条记忆' });
  await pref.uncheck();
  await visible(page.getByText(/使用默认时段/));
  await pref.check();
  await click('确认示例计划');
  await click('查看示例草稿');
  await click('保存示例笔记并完成', dialog);
  await visible(page.getByText(/已完成 1 \/ 4 步/));
  await click('重新体验');
  await fits(1440, 935);
  await page.getByRole('link', { name: '体验健康档案' }).click();
  await visible(page.getByText('找到 3 条相关记录'));
  await screenshot('overview');
  await accessibility('overview');
  await click(/检索过程/);
  await visible(page.getByText('Web Worker', { exact: true }));
  await click(/检索过程/);
  await click('静息心率');
  await click('体温');
  const chart = page.getByRole('slider');
  await chart.press('Home');
  assert.match(await chart.getAttribute('aria-valuetext'), /37\.5/);
  await chart.press('Enter');
  await visible(dialog.getByText('37.5 ℃', { exact: true }));
  await page.keyboard.press('Escape');
  await page.getByLabel('趋势时间范围').selectOption('7');
  await visible(page.getByText('7 天有测量'));
  await page.getByLabel('趋势时间范围').selectOption('14');

  log('Browser retrieval, provenance, no-result and out-of-scope states');
  const search = async q => {
    await page.getByRole('searchbox').fill(q);
    await click('提交问题');
    await visible(page.getByRole('heading', { name: q, exact: true }));
  };
  await click('体温筛选');
  await visible(page.getByRole('button', {name:'体温筛选', pressed:true}));
  await visible(page.getByText('找到 4 条相关记录'));
  await visible(page.getByText('数值筛选 · 体温 > 37.5 ℃'));
  await screenshot('filtered');
  await search('体温 ≥ 36.0℃');
  await visible(page.getByText('找到 14 条相关记录'));
  await click('查看其余 9 条记录');
  assert.equal(await page.locator('.a-results li').count(), 14);
  await click('收起');
  await search('体温最高是哪天');
  await visible(button(/11\/04.*38.4/));
  await search('2026年11月9日就诊记录');
  await visible(page.getByText('没有找到匹配的记录'));
  await search('我应该吃什么药');
  await visible(page.getByText('这里只能查找已有记录'));
  await click('过敏史');
  await click(/11\/08.*人工更正/);
  assert.match(await dialog.locator('[data-cited="true"]').innerText(), /自述花粉过敏/);
  await visible(dialog.getByText('更正前的原文'));
  await accessibility('reader');
  await click('加入复诊清单', dialog);
  await page.keyboard.press('Escape');
  await click('就诊对比');
  await visible(page.getByText('单侧缺失', {exact:true}));
  await screenshot('comparison');
  await accessibility('compare');
  await click(/花粉过敏.*本人补充.*人工更正/);
  await screenshot('provenance');
  await click(/复诊清单/, dialog);
  await click('添加近期摘要');
  await page.getByLabel('想问医生的问题').fill('复诊需要带哪些资料？');
  await click('添加问题');
  await click('下移第 1 条');
  await click('上移第 2 条');
  await screenshot('checklist');
  await accessibility('checklist');
  await click('下载 Markdown');
  const file = page.waitForEvent('download');
  await click('确认下载', dialog);
  const download = await file;
  const content = await readFile(await download.path(), 'utf8');
  assert.match(content, /人工更正/);
  assert.match(content, /复诊需要带哪些资料/);
  assert(!content.includes('sample-8'));
  const pdf = await page.pdf({format:'A4', preferCSSPageSize: true});
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
  if (artifacts) await writeFile(join(artifacts, 'checklist.pdf'), pdf);

  log('Mobile layout and transient, editable sample import');
  for (const width of [320, 390, 768, 1024, 1280]) await fits(width, 844);
  await fits(390, 844);
  await click('打开菜单');
  await click('重置示例', dialog);
  await click('恢复初始示例', dialog);
  await hidden(dialog);
  await visible(page.getByText('找到 3 条相关记录'));
  await screenshot('mobile');
  await accessibility('mobile');
  await click('导入示例病历');
  await fits(390, 844);
  await screenshot('import-mobile');
  await dialog.getByLabel('主诉').fill('这是示例中的更正');
  assert(await button('确认导入', dialog).isDisabled());
  await dialog.getByRole('checkbox').check();
  await click('确认导入', dialog);
  await hidden(dialog);
  await visible(page.getByText(/21 条记录/));
  await click('就诊对比');
  await visible(button(/这是示例中的更正/));
  await fits(320, 800);
  await fits(1440, 935);
  await page.reload({waitUntil: 'networkidle'});
  await visible(page.getByText(/20 条记录/));
  assert.deepEqual(requests, []);
  assert.deepEqual(sockets, []);

  log('Sign in with HttpOnly cookie and check an empty archive');
  await page.getByRole('link', {name:'登录个人空间'}).click();
  await visible(page.getByLabel('用户名'));
  await screenshot('login');
  await accessibility('login');
  await page.getByLabel('用户名').fill(username);
  await page.locator('#login-password').fill(password);
  await click('登录');
  await visible(page.getByLabel('告诉 Aide 你的想法'));
  await screenshot('today-empty');
  await accessibility('today-empty');
  assert(!requests.includes('/api/evidence'), 'Do not load the health archive into today');
  await page.getByLabel('告诉 Aide 你的想法').fill('工作日晚上八点半有 30 分钟。');
  await click('记下来');
  await click('习惯', dialog);
  await click('保存记忆', dialog);
  await hidden(dialog);
  await visible(page.getByRole('button', { name: '习惯 工作日晚上八点半有 30 分钟。' }));
  assert.equal(await page.getByLabel('告诉 Aide 你的想法').inputValue(), '');
  await page.getByLabel('告诉 Aide 你的想法').fill('先写提纲，然后准备演示，最后排练');
  await click('拆成计划');
  await click('填入时段', dialog);
  assert.equal(await dialog.getByLabel('每天从几点开始').inputValue(), '20:30');
  assert.equal(await dialog.getByLabel('每天可用（分钟）').inputValue(), '30');
  assert(await dialog.getByLabel('只排周一至周五').isChecked());
  assert.equal(await button('AI 拆解', dialog).count(), 0);
  await click('快速拆分', dialog);
  await click('预览时间表', dialog);
  await visible(button('确认创建 3 条待办', dialog));
  await click('仅存草稿', dialog);
  await visible(button('继续编辑'));
  assert.equal((await api('/api/assistant')).plans[0].state, 'draft');
  await click('健康概览');
  await visible(page.getByRole('heading', {name:'开始整理第一条记录'}));
  const user = (await api('/api/auth/me')).user_info;
  const cookies = await context.cookies();
  assert(cookies.some(c => c.name === 'aide_session' && c.httpOnly && c.sameSite === 'Strict'));
  assert.equal(await page.evaluate(() => localStorage.getItem('auth_token')), null);
  assert.equal(await button('智能对话').count(), 0);
  assert.deepEqual((await api('/api/evidence')).data.records, []);
  await page.reload();
  await visible(page.getByText('继续上次的草稿'));
  await click('健康概览');
  await visible(page.getByRole('heading', {name:'开始整理第一条记录'}));
  await click('记录测量');
  await dialog.getByLabel('标题').fill('虚构晨间测量');
  await dialog.getByLabel(/体温/).fill('36.9');
  await dialog.getByLabel(/静息心率/).fill('72');
  await click('保存', dialog);
  await hidden(dialog);
  await visible(page.getByRole('slider'));
  await page.getByRole('slider').press('Enter');
  await click('加入复诊清单', dialog);
  await click(/复诊清单/, dialog);
  await visible(page.getByText('36.9 ℃', { exact: false }).first());

  log('Private export checks the latest snapshot, supports retry and sends no draft text');
  const personalDownloads = [];
  page.on('download', event => personalDownloads.push(event.suggestedFilename()));
  await page.getByLabel('想问医生的问题').fill('保存在当前页面的问题');
  await click('添加问题');
  await click('下载 Markdown');
  await page.route('**/api/evidence', route => route.fulfill({json: {data: {schema: 'unexpected'}}}), {times: 1});
  await click('确认下载', dialog);
  await visible(dialog.getByRole('alert'));
  assert.equal(personalDownloads.length, 0);
  const verification = page.waitForRequest(base + '/api/evidence');
  const verifiedFile = page.waitForEvent('download');
  await click('确认下载', dialog);
  assert.equal((await verification).method(), 'GET');
  assert.equal((await verification).postData(), null);
  const text = await readFile(await (await verifiedFile).path(), 'utf8');
  assert.match(text, /36.*9 ℃/);
  assert.match(text, /保存在当前页面的问题/);
  await click('删除问题 1');

  log('Cancelling a delayed verification does not open the print dialog');
  await page.evaluate(() => {
    let prints = 0;
    window.print = () => { document.body.dataset.printCount = String(++prints); };
  });
  const gate = Promise.withResolvers();
  const intercepted = page.waitForRequest(base + '/api/evidence');
  await page.route('**/api/evidence', async route => {
    await gate.promise;
    await route.continue();
  }, {times: 1});
  await click('打印或保存 PDF');
  await click('继续打印', dialog);
  await intercepted;
  assert(await button('正在核对…', dialog).isDisabled());
  await click('取消', dialog);
  gate.resolve();
  await hidden(dialog);
  await click('打印或保存 PDF');
  await click('继续打印', dialog);
  await page.waitForFunction(() => document.body.dataset.printCount !== undefined);

  log('A concurrent edit while the dialog is open blocks export without a focus change');
  await click('下载 Markdown');
  await visible(button('确认下载', dialog));
  const vital = (await api('/api/evidence')).data.records[0];
  await api(`/api/health-records/${user.user_id}/${vital.id}`, {
    method: 'PATCH', data: { expected_revision: vital.revision, details: {temperature_c: 37.1, pulse_bpm: 73} }
  });
  await click('确认下载', dialog);
  await visible(page.getByText(/旧引用已从清单移除/));
  assert(await button('下载 Markdown').isDisabled());
  assert.equal(personalDownloads.length, 1);
  assert.equal(await page.evaluate(() => document.body.dataset.printCount), '1');
  await click('病历解析');
  await visible(page.getByText(/当前服务器本地解析/));
  await screenshot('parser');
  await accessibility('parser');
  await click(/^门诊病历/);
  await click('开始解析');
  const save = button(/^确认并保存/);
  await visible(save);
  assert.equal((await api('/api/evidence')).data.records.length, 1, 'No drafts in snapshots');
  await page.locator('#medical-allergies').fill('人工核对的示例过敏史');
  await click('查看修改前的提取依据');
  await save.click();
  await visible(button('已保存'));
  await click('健康概览');
  await visible(page.getByText(/2 条记录/));
  await search('最近一次的过敏史');
  await click(/人工核对的示例过敏史/);
  await visible(dialog.getByText('更正前的原文'));
  assert.match(await dialog.locator('[data-cited="true"]').innerText(), /青霉素过敏/);
  await page.keyboard.press('Escape');
  const result = (await api('/api/evidence')).data;
  assert(!JSON.stringify(result).includes('张示例'));
  assert(!JSON.stringify(result).includes('source_lines'));
  assert.equal(await page.evaluate(() => JSON.stringify(localStorage).includes('人工核对的示例过敏史')), false);
  if (process.env.AIDE_SMOKE_PDF) {
    log('Local PDF.js worker renders a native PDF page');
    await click('病历解析');
    await click('新建解析');
    await page.getByRole('tab', { name: '上传文件' }).click();
    await page.locator('input[type="file"]').setInputFiles(process.env.AIDE_SMOKE_PDF);
    await click('开始解析');
    await visible(save);
    const original = page.getByRole('tab',{ name:/原件|文件/ });
    if (await original.count()) await original.first().click();
    else await click('文件预览');
    await visible(page.locator('[aria-label="PDF 原件预览"][aria-busy="false"] canvas'));
    await screenshot('pdf-review');
  }

  log('A second tab pins the current identity, then both tabs clear on logout');
  const otherTab = await context.newPage();
  const snapshotRequest = otherTab.waitForRequest(request => new URL(request.url()).pathname === '/api/evidence');
  await otherTab.goto(base + '/workspace');
  await click('健康概览', otherTab);
  await visible(otherTab.getByText(/2 条记录/));
  assert.equal((await snapshotRequest).headers()['x-aide-expected-user'], String(user.user_id));
  await click('退出登录');
  await visible(page.getByText('虚构示例', {exact: true}).or(page.getByLabel('用户名')));
  await visible(otherTab.getByLabel('用户名'));
  assert.equal(await otherTab.getByText(/人工核对的示例过敏史|虚构晨间测量/).count(), 0);
  await otherTab.close();
  assert.equal((await page.request.get(base + '/api/evidence')).status(), 401);
  assert.deepEqual(sockets, []);
  assert.deepEqual(offsite, []);
  assert.deepEqual(errors, []);
  assert.deepEqual(a11y, [], 'Accessibility findings: ' + JSON.stringify(a11y));
  console.log('Browser workflow passed (WCAG automated checks on 7 views).');
} catch (error) {
  console.error('Failed stage:', stage, 'Browser errors:', errors, 'Accessibility findings:', JSON.stringify(a11y));
  if (artifacts) await screenshot('failure');
  throw error;
} finally {
  await browser.close();
}
