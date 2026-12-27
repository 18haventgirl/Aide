/** Open the HTML attachment exactly as a reviewer would, with networking disabled. */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const file = new URL('../../output/Aide-demo.html', import.meta.url);
const browser = await chromium.launch({ headless: true, channel: process.env.AIDE_BROWSER_CHANNEL || undefined });
try {
  const context = await browser.newContext({ offline: true, acceptDownloads: true, locale: 'zh-CN',
    reducedMotion: 'reduce', viewport: { width: 1440, height: 935 } });
  const errors = [], requests = [];
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', line => { if (line.type() === 'error') errors.push(line.text()); });
  page.on('websocket', socket => requests.push(socket.url()));
  page.on('request', request => {
    const target = new URL(request.url());
    if (target.protocol === 'file:' && decodeURI(target.href) === decodeURI(file.href)) return;
    if (!['blob:', 'data:'].includes(target.protocol)) requests.push(target.href);
  });
  const dialog = page.getByRole('dialog');
  const click = (name, root = page) => root.getByRole('button', { name, exact: typeof name === 'string' }).click();
  const visible = locator => locator.waitFor({ state: 'visible' });
  await page.goto(file.href);
  await visible(page.getByText('虚构示例', { exact: true }));
  assert.equal(await page.getByText('登录个人空间').count(), 0);
  await click('英语复习');
  await visible(page.getByText('这周开始复习英语'));
  await page.getByLabel('这次参考这条记忆').uncheck();
  await visible(page.getByText(/使用默认时段/));
  await click('确认示例计划');
  await click('查看示例草稿');
  await click('保存示例笔记并完成', dialog);
  await visible(page.getByText(/已完成 1 \/ 4 步/));
  await page.getByRole('link', { name: '体验健康档案' }).click();
  await visible(page.getByText('找到 3 条相关记录'));
  await visible(page.getByRole('link', { name: '代码与部署说明' }));
  assert.equal(await page.getByText('登录个人空间').count(), 0);
  assert(await page.locator('.a-logo img').first().evaluate(img => img.complete && img.naturalWidth > 0));
  await click(/检索过程/);
  await visible(page.getByText('Web Worker', { exact: true }));
  await click(/检索过程/);
  await click('体温筛选');
  await visible(page.getByText('找到 4 条相关记录'));
  await click('过敏史');
  await click(/11\/08.*人工更正/);
  assert.match(await dialog.locator('[data-cited="true"]').innerText(), /自述花粉过敏/);
  await click('加入复诊清单', dialog);
  await click(/复诊清单/, dialog);
  await click('下载 Markdown');
  const fileEvent = page.waitForEvent('download');
  await click('确认下载', dialog);
  const download = await fileEvent;
  assert.match(await readFile(await download.path(), 'utf8'), /人工更正/);

  await page.setViewportSize({width: 390, height: 844});
  await click('健康概览');
  await click('导入示例病历');
  await dialog.getByLabel('主诉').fill('离线演示已更正');
  await dialog.getByRole('checkbox').check();
  await click('确认导入', dialog);
  await visible(page.getByText(/21 条记录/));
  await click('就诊对比');
  await visible(page.getByRole('button', { name: /离线演示已更正/ }));
  await page.reload();
  await visible(page.getByText('周五前准备一场项目分享'));
  await page.getByRole('link', { name: '体验健康档案' }).click();
  await visible(page.getByText(/20 条记录/));
  assert.deepEqual(requests, [], 'The attachment must not depend on network or sibling files');
  assert.deepEqual(errors, []);
  console.log('PASS  Offline assistant, schedule preferences, execution, worker, source review, export, mobile import, compare and reset. No network requests.');
} finally {
  await browser.close();
}
