/** A single chat turn on a disposable Aide server, followed by a narrow-screen reload. */
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const { AIDE_SMOKE_BASE_URL: base, AIDE_SMOKE_USERNAME: user, AIDE_SMOKE_PASSWORD: password,
  AIDE_SMOKE_MARKER: marker, AIDE_BROWSER_CHANNEL: channel } = process.env;
assert(/^http:\/\/127\.0\.0\.1:\d+$/.test(base) && user && password && marker,
  'Launch via the isolated Aide smoke test');
assert(!process.env.OPENAI_API_KEY, 'The browser runner must never inherit provider credentials');
const browser = await chromium.launch({ headless: true, channel: channel || undefined });
try {
  const context = await browser.newContext({ locale: 'zh-CN', reducedMotion:'reduce',
    viewport: {width: 1330, height: 860} });
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  const button = (name, container = page) => container.getByRole('button', {name, exact:true});
  const sockets = [], errors = [];
  page.on('pageerror', () => errors.push('browser error'));
  page.on('websocket', socket => sockets.push(socket.url()));
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin === base || ['data:', 'blob:'].includes(url.protocol)) return route.continue();
    errors.push('offsite');
    return route.abort();
  });
  await page.goto(base + '/login');
  await page.getByLabel('用户名').fill(user);
  await page.locator('#login-password').fill(password);
  await button('登录').click();
  await button('智能对话').click();
  const input = page.getByRole('textbox', {name:'聊天消息'});
  if (process.env.AIDE_SMOKE_TEXT_MODE === 'yes') {
    assert.equal(await button('纯对话').getAttribute('aria-pressed'), 'true');
    assert.equal(await button('工具助手').getAttribute('aria-pressed'), 'false');
  }
  await input.fill('本轮是合成数据的连通性检查。请只回复“' + marker + '”，不要添加其他文字，不要调用工具。');
  await button('发送消息').click();
  const response = page.locator('.msg-enter .msg-ai');
  const error = page.locator('.msg-error');
  await response.or(error).first().waitFor({state:'visible', timeout:125000});
  assert.equal(await error.count(), 0, 'WebSocket or provider error');
  assert((await response.innerText()).includes(marker), 'Provider reply or socket failed');
  const first = (await response.innerText()).trim();
  assert.equal(await response.count(), 1);
  await page.setViewportSize({width:390,height:844});
  await page.reload();
  await button('更多').click();
  await button('智能对话',page.getByRole('dialog')).click();
  await response.waitFor({state:'visible'});
  assert.equal((await response.innerText()).trim(),first);
  assert.equal(await response.count(), 1);
  assert.equal(await page.evaluate(() => localStorage.getItem('auth_token')), null);
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  assert.deepEqual(sockets,[base.replace('http:','ws:')+'/ws',base.replace('http:','ws:')+'/ws']);
  assert.equal(errors.length,0);
  await button('更多').click();
  await button('退出登录',page.getByRole('dialog')).click();
  await page.getByText('虚构示例',{exact:true}).or(page.getByLabel('用户名')).waitFor();
  assert.equal((await page.request.get(base+'/api/auth/me')).status(),401);
  console.log('PASS desktop cookie login, streamed answer, narrow reload, one persisted reply and logout');
} finally {
  await browser.close();
}
