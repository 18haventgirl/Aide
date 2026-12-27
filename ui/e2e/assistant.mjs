/** Optional assistant stack with an isolated provider, never a commercial API. */
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const { AIDE_SMOKE_BASE_URL: base, AIDE_SMOKE_USERNAME: user, AIDE_SMOKE_PASSWORD: password,
  AIDE_BROWSER_CHANNEL: channel } = process.env;
assert(user && password && /^http:\/\/127\.0\.0\.1:\d+$/.test(base), 'Use scripts/smoke_agents.py --browser');
const browser = await chromium.launch({ headless: true, channel: channel || undefined });
try {
  const context = await browser.newContext({ viewport: {width: 1360, height: 870}, locale: 'zh-CN', reducedMotion: 'reduce' });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const button = name => page.getByRole('button', { name, exact: typeof name === 'string' });
  const failures = [], requests = [], sockets = [];
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.pathname.endsWith('/parse-text')) requests.push(request.headers()['x-aide-parser-consent']);
    if (url.origin !== base && !['blob:', 'data:'].includes(url.protocol)) failures.push(url.origin);
  });
  page.on('pageerror', error => failures.push(error.message));
  page.on('websocket', socket => sockets.push(socket.url()));
  await page.goto(base + '/login');
  await page.getByLabel('用户名').fill(user);
  await page.locator('#login-password').fill(password);
  await button('登录').click();
  await button('病历解析').click();
  await page.getByRole('tab', { name: '粘贴文字' }).click();
  const source = page.locator('#medical-source-input');
  const text = '示例门诊病历\n主诉：仅为联调的虚构示例。\n就诊日期：2026-10-09';
  await source.fill(text);
  const approval = page.getByRole('checkbox', { name: /我同意将本次提取的文字发送到/ });
  await approval.waitFor();
  assert.match(await approval.locator('..').innerText(), /127\.0\.0\.1:\d+.*fixture-parser/);
  assert(await button('开始解析').isDisabled());
  await approval.check();
  assert(await button('开始解析').isEnabled());
  await source.fill(text + '。');
  assert(!(await approval.isChecked()));
  await approval.check();
  await page.getByRole('tab', { name: '上传文件' }).click();
  assert(!(await approval.isChecked()));
  const upload = name => page.getByLabel('选择病历文件').setInputFiles({
    name, mimeType: 'text/plain', buffer: Buffer.from(text),
  });
  await upload('first.txt');
  await approval.check();
  await upload('second.txt');
  assert(!(await approval.isChecked()));
  assert.deepEqual(requests, []);
  await page.getByRole('tab', { name: '粘贴文字' }).click();
  await source.fill(text);
  await approval.check();
  await button('开始解析').click();
  await button(/^确认并保存/).waitFor();
  assert.equal(await page.locator('#medical-chief_complaint').inputValue(), '仅为联调的虚构示例。');
  assert.equal(requests.length, 1);
  assert.match(requests[0], /^[0-9a-f]{64}$/);
  assert.deepEqual(sockets, [], 'Do not connect before the user opens the assistant');
  const opening = page.waitForEvent('websocket');
  await button('智能对话').click();
  const socket = await opening;
  const input = page.getByRole('textbox', { name: '聊天消息' });
  await input.fill('虚构测试的第一条消息');
  await button('发送消息').click();
  const answer = page.getByText('虚构测试回复完成', {exact: true});
  await answer.first().waitFor();
  await input.fill('hold-for-stop');
  await button('发送消息').click();
  await button('停止生成').click();
  await page.getByText('本轮已停止。', {exact: true}).waitFor();
  await input.fill('第二次测试');
  await input.press('Enter');
  await answer.nth(1).waitFor();
  assert.deepEqual(sockets, [base.replace('http:', 'ws:') + '/ws']);
  const closing = socket.waitForEvent('close', { timeout: 5000 });
  await button('退出登录').click();
  await closing;
  await page.getByText('虚构示例', {exact:true}).or(page.getByLabel('用户名')).waitFor();
  assert.equal((await page.request.get(base + '/api/auth/me')).status(), 401);
  assert.deepEqual(failures, []);
  console.log('PASS  Consent refresh, local provider extraction, cookie WebSocket, streaming, stop and resubmit.');
} finally {
  await browser.close();
}
