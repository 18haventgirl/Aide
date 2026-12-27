import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';
import axios from 'axios';
import { configureStore } from '@reduxjs/toolkit';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Provider } from 'react-redux';

// Compile the actual client modules. All transports below are local doubles.
const storage = new Map();
globalThis.localStorage = {
  getItem: key => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: key => storage.delete(key),
};
globalThis.window = { location: { origin: 'http://localhost:3010', protocol: 'http:' } };
const built = buildSync({
  stdin: {
    resolveDir: fileURLToPath(new URL('../', import.meta.url)),
    contents: `
      export * from './src/services/apiService';
      export * from './src/lib/api-errors';
      export * from './src/lib/chat-payload';
      export * from './src/assistant/recordActions';
      export * from './src/lib/websocket';
      export { AuthManager } from './src/lib/auth';
      export * from './src/store/slices/authSlice';
      export { default as authReducer } from './src/store/slices/authSlice';
      export { Chat } from './src/components/Chat';
      export { ChatMarkdown } from './src/components/ChatMarkdown';
      export { Button } from './src/components/ui/button';
      export { ToastProvider } from './src/components/ui/toast';
    `,
  },
  bundle: true, write: false, format: 'cjs', platform: 'node', jsx: 'automatic',
  external: ['react', 'react/*', 'react-dom/*', 'react-redux', '@reduxjs/toolkit', 'axios'],
  define: { 'import.meta.env.DEV': 'false' },
});
const compiled = { exports: {} };
new Function('require', 'module', 'exports', built.outputFiles[0].text)(createRequire(import.meta.url), compiled, compiled.exports);
const app = compiled.exports;

const user = { user_id: 'test-user', username: 'test-user', email: 'test@example.invalid' };
const token = { access_token: 'synthetic-test-token', token_type: 'bearer', expires_in: 3600, user_info: user };
const store = () => configureStore({ reducer: { auth: app.authReducer } });
const reply = data => { app.apiClient.defaults.adapter = async config => ({ data, status: 200, statusText: 'OK', headers: {}, config }); };
const fail = (status, data) => {
  app.apiClient.defaults.adapter = async config => {
    throw new axios.AxiosError('test transport failure', 'ERR_BAD_RESPONSE', config, null,
      { status, data, config, headers: {}, statusText: 'test' });
  };
};

test('HTTP errors retain status and business code through the API wrapper', async () => {
  fail(401, { code: 1004, message: 'invalid test token' });
  await assert.rejects(app.apiService.get('/test'), error =>
    error instanceof app.ApiError && error.status === 401 && error.code === 1004 && app.isAuthenticationError(error));
});

test('server failures are distinguishable from authentication failures', async () => {
  fail(500, { message: 'synthetic server failure' });
  await assert.rejects(app.apiService.get('/test'), error => error.status === 500 && !app.isAuthenticationError(error));
});

test('validation details become displayable text without echoing input', () => {
  assert.equal(app.responseErrorMessage({ detail: [{ msg: '字段错误', input: 'private-input' }, null] }), '字段错误');
  assert.equal(app.responseErrorMessage({ detail: { unexpected: true } }), undefined);
});

async function signedInStore() {
  reply({ success: true, data: token });
  const state = store();
  await state.dispatch(app.login({ username: user.username, password: 'synthetic' }));
  return state;
}

test('token refresh accepts the backend token envelope and updates stored credentials', async () => {
  const state = await signedInStore();
  const refreshed = { ...token, access_token: 'refreshed-test-token' };
  reply({ success: true, token: refreshed, user_info: user });
  const result = await state.dispatch(app.refreshToken());
  assert.equal(result.meta.requestStatus, 'fulfilled');
  assert.equal(state.getState().auth.token, refreshed.access_token);
  assert.equal(app.AuthManager.getToken(), refreshed.access_token);
  assert.equal(storage.get('auth_token'), undefined);
});

test('temporary refresh failure preserves a session in its last five minutes', async () => {
  const state = await signedInStore();
  storage.set('auth_expires_at', String(Date.now() + 120_000));
  fail(503, { message: 'synthetic outage' });
  const refresh = state.dispatch(app.refreshToken());
  assert.equal(state.getState().auth.isLoading, false);
  await refresh;
  assert.equal(state.getState().auth.isAuthenticated, true);
  assert.equal(app.AuthManager.getToken(), token.access_token);
  assert.equal(storage.get('auth_token'), undefined);
});

test('refresh rejection clears an invalid session from both Redux and storage', async () => {
  const state = await signedInStore();
  fail(401, { code: 1004 });
  await state.dispatch(app.refreshToken());
  assert.equal(state.getState().auth.isAuthenticated, false);
  assert.equal(storage.get('auth_token'), undefined);
});

test('a delayed refresh cannot sign the user back in after logout', async () => {
  const state = await signedInStore();
  const { promise, resolve } = Promise.withResolvers();
  app.apiClient.defaults.adapter = async config => {
    if (config.url.endsWith('/refresh')) await promise;
    return { data: { success: true, token }, status: 200, statusText: 'OK', headers: {}, config };
  };
  const refresh = state.dispatch(app.refreshToken());
  await state.dispatch(app.logout());
  resolve();
  await refresh;
  assert.equal(state.getState().auth.isAuthenticated, false);
  assert.equal(storage.get('auth_token'), undefined);
});

test('current-user lookup accepts user_info without an unsafe cast', async () => {
  reply({ success: true, user_info: user });
  const state = store();
  await state.dispatch(app.getCurrentUser());
  assert.equal(state.getState().auth.user.user_id, user.user_id);
});

test('temporary validation network failure preserves the signed-in state', async () => {
  const state = store();
  reply({ success: true, data: token });
  await state.dispatch(app.login({ username: 'test-user', password: 'synthetic' }));
  fail(503, { message: 'synthetic temporary outage' });
  await state.dispatch(app.validateToken());
  assert.equal(state.getState().auth.isAuthenticated, true);
  assert.equal(app.AuthManager.getToken(), token.access_token);
  assert.equal(storage.get('auth_token'), undefined);
});

test('invalid-token validation clears the signed-in state', async () => {
  const state = store();
  reply({ success: true, data: token });
  await state.dispatch(app.login({ username: 'test-user', password: 'synthetic' }));
  fail(401, { code: 1004, message: 'synthetic expired token' });
  await state.dispatch(app.validateToken());
  assert.equal(state.getState().auth.isAuthenticated, false);
  assert.equal(storage.get('auth_token'), undefined);
});

test('malformed citation entries and non-text metadata cannot reach rendered source text', () => {
  const citations = app.readCitations([null, 12, { title: {} }, { title: '有效来源', url: {}, source_org: '测试来源' }]);
  assert.deepEqual(citations, [{ title: '有效来源', source_org: '测试来源' }]);
  assert.deepEqual(app.parseMessageMetadata('bad json'), {});
  assert.deepEqual(app.parseMessageMetadata('[1,2]'), {});
});

test('only recognized server receipts can label a saved item', () => {
  assert.deepEqual(app.writeReceiptLabels(['note_saved', 'todo_completed', 'todo_saved']),
    ['笔记已保存', '待办已完成', '待办已保存']);
  assert.deepEqual(app.writeReceiptLabels(['constructor', 'unknown', 'toString', {}, null, '__proto__']), []);
  assert.equal(app.parseChatResponse({events: [{type: 'tool_output'}]}).events[0].type, 'tool_output');
  const generated = app.parseChatResponse({ messages: [{ content: 'note_saved' }], write_receipts: null });
  assert.deepEqual(app.writeReceiptLabels(generated.write_receipts), []);
  const reply = app.parseChatResponse({ final_response: {write_receipts: ['note_saved', 12]} });
  assert.deepEqual(reply.final_response.write_receipts, ['note_saved']);
});

test('history orders tied timestamps and restores edits only for unanswered turns', () => {
  const rows = ['human', 'human', 'ai', 'human'].map((sender_type, index) => ({
    id: 9 + index, sender_type, content: 'message ' + index, created_at: '2026-10-09T11:00:00',
  })).reverse();
  const messages = app.historyMessages(rows);
  assert.deepEqual(messages.map(m => m.type), ['user', 'system', 'user', 'ai', 'user', 'system']);
  assert.deepEqual(messages.filter(m => m.type !== 'system').map(m => m.id), ['9', '10', '11', '12']);
  assert.equal(rows[0].id, 12);
  assert.deepEqual(app.historyMessages([]), []);
});

test('socket text deltas preserve whitespace and reject unexpected values', () => {
  const event = { type: 'text_delta', conversation_id: 'a', current_agent: 'Triage Agent', delta: '\n  下一行' };
  assert.deepEqual(app.parseChatResponse(event), event);
  assert.equal(app.parseChatResponse({ type: 'text_delta', delta: {} }).delta, undefined);
});

test('stream envelopes normalize timestamps, preserve citations, and ignore malformed rows', () => {
  const response = app.parseChatResponse({ type: 'completion', final_response: {
    messages: [null, { content: '测试响应', agent: 'Parser' }],
    events: [{ id: 'e1', type: 'tool_call', agent: 'Parser', content: 'parse', timestamp: 1700000000 }],
    citations: [{ title: '测试来源', url: 'https://example.invalid/source' }],
  } });
  assert.equal(response.final_response.events[0].timestamp.getUTCFullYear(), 2023);
  assert.equal(response.final_response.messages.length, 1);
  assert.equal(response.final_response.citations[0].title, '测试来源');
  assert.deepEqual(app.parseChatResponse(null), {});
});

test('chat source cards render safely with mixed valid and malformed metadata', () => {
  const message = { id: 'test', type: 'ai', content: '测试回答', agent: 'Parser', timestamp: new Date(),
    metadata: { citations: [null, { title: {} }, { title: '有效来源', url: 'javascript:alert(1)', source_org: '测试来源' }] } };
  const html = renderToStaticMarkup(React.createElement(Provider, { store: store() },
    React.createElement(app.ToastProvider, null, React.createElement(app.Chat, { messages: [message], onSendMessage() {} }))));
  assert.match(html, /有效来源/);
  assert.doesNotMatch(html, /href="javascript:/);
});

test('Button asChild composes an anchor instead of nesting it inside a button', () => {
  const html = renderToStaticMarkup(React.createElement(app.Button, { asChild: true },
    React.createElement('a', { href: '/test' }, '测试链接')));
  assert.match(html, /^<a /);
  assert.doesNotMatch(html, /<button/);
});

test('markdown keeps table and link rendering after removing unused node props', () => {
  const html = renderToStaticMarkup(React.createElement(app.ChatMarkdown, {
    content: '| 字段 | 值 |\n| --- | --- |\n| 姓名 | 虚构样例 |\n\n[来源](https://example.invalid)',
  }));
  assert.match(html, /<table/);
  assert.match(html, /虚构样例/);
  assert.match(html, /rel="noopener noreferrer"/);
});

class FakeSocket {
  static OPEN = 1;
  static instances = [];
  readyState = 0;
  sent = [];
  constructor(url) { this.url = url; FakeSocket.instances.push(this); }
  open(welcome = true) {
    this.readyState = 1;
    this.onopen?.({});
    if (welcome) this.welcome();
  }
  welcome(owner = 'user-a') {
    this.receive({ type: 'connect', content: { connection_id: 'c1', user_info: { user_id: owner } } });
  }
  close(code = 1000) { this.readyState = 3; this.onclose?.({ code }); }
  send(value) { this.sent.push(JSON.parse(value)); }
  receive(value) { this.onmessage?.({ data: JSON.stringify(value) }); }
}
globalThis.WebSocket = FakeSocket;
const latestSocket = () => FakeSocket.instances.at(-1);

test('concurrent connect calls share one connection and retain same-origin proxy routing', async () => {
  const service = new app.WebSocketService('user-a', 'name', undefined, 'synthetic');
  const before = FakeSocket.instances.length;
  const first = service.connect();
  const second = service.connect();
  assert.equal(first, second);
  assert.equal(FakeSocket.instances.length, before + 1);
  assert.equal(new URL(latestSocket().url).host, 'localhost:3010');
  assert.equal(new URL(latestSocket().url).search, '');
  latestSocket().open(); await first;
  service.disconnect();
});

test('an open socket cannot send until the welcome confirms the same owner', async () => {
  const service = new app.WebSocketService('user-a');
  const first = service.connect();
  const socket = latestSocket();
  socket.open(false);
  assert.equal(service.status, 'connecting');
  assert.equal(service.connect(), first);
  assert.equal(service.sendChatMessage('too early'), false);
  const rejected = assert.rejects(first, /认证失败/);
  socket.welcome('user-b');
  await rejected;
  assert.equal(service.status, 'disconnected');
  assert.deepEqual(socket.sent, []);
  assert.equal(service.sendChatMessage('wrong owner'), false);
  service.disconnect();
});

test('a missing welcome times out and does not enable chat', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const service = new app.WebSocketService('user-a');
  const pending = service.connect();
  latestSocket().open(false);
  const rejected = assert.rejects(pending, /超时/);
  t.mock.timers.tick(30_001);
  await rejected;
  assert.equal(service.sendChatMessage('too late'), false);
  service.disconnect();
});

test('disconnect cancels an opening connection and ignores its late callbacks', async () => {
  const service = new app.WebSocketService('user-a');
  const pending = service.connect();
  const old = latestSocket();
  const rejected = assert.rejects(pending, /取消/);
  service.disconnect(); await rejected;
  const next = service.connect();
  const current = latestSocket(); current.open(); await next;
  old.open(); old.close(1006);
  assert.equal(service.status, 'connected');
  service.disconnect();
});

test('refreshed credentials replace the old global socket service', () => {
  const first = app.createWebSocketService('user-a', 'name', undefined, 'old-test-token');
  assert.equal(app.createWebSocketService('user-a', 'name', undefined, 'old-test-token'), first);
  const refreshed = app.createWebSocketService('user-a', 'name', undefined, 'new-test-token');
  assert.notEqual(refreshed, first);
  refreshed.disconnect();
});

test('subscription cleanup removes callbacks and AI errors reach the error listener', async () => {
  const service = new app.WebSocketService('user-a');
  let connected = 0;
  let error = '';
  const handler = () => { connected += 1; };
  service.on('connected', handler);
  service.on('connected', handler);
  service.on('ai_error', payload => { error = payload.error; });
  const pending = service.connect(); const socket = latestSocket(); socket.open(); await pending;
  socket.welcome();
  assert.equal(connected, 1);
  service.off('connected', handler);
  socket.receive({ type: 'connect', content: { connection_id: 'c2' } });
  socket.receive({ type: 'ai_error', content: { error: 'synthetic tool failure' } });
  assert.equal(connected, 1);
  assert.equal(error, 'synthetic tool failure');
  service.disconnect();
});

test('sending records the selected conversation and refuses disconnected sends', async () => {
  const service = new app.WebSocketService('user-a');
  assert.equal(service.sendChatMessage('offline'), false);
  const pending = service.connect(); const socket = latestSocket(); socket.open(); await pending;
  service.setConversationId('conversation-a');
  assert.equal(service.sendChatMessage('synthetic message', 'medical'), true);
  assert.equal(socket.sent[0].metadata.conversation_id, 'conversation-a');
  assert.equal(socket.sent[0].metadata.mode, 'medical');
  assert.equal(service.sendChatMessage('read only', 'text'), true);
  assert.deepEqual(socket.sent[1].metadata, {mode: 'text', conversation_id: 'conversation-a'});
  service.disconnect();
});

test('server internal failure permits retry instead of being labeled an authentication error', async () => {
  const service = new app.WebSocketService('user-a');
  let authErrors = 0;
  service.on('auth_error', () => { authErrors += 1; });
  const pending = service.connect(); const socket = latestSocket(); socket.open(); await pending;
  socket.close(1011);
  assert.equal(authErrors, 0);
  assert.equal(service.status, 'disconnected');
  service.disconnect(); // Cancel the scheduled retry; no real network or wait.
});

test('repeated backend initialization failures stop after five reconnect attempts', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const service = new app.WebSocketService('user-a');
  const pending = service.connect();
  latestSocket().open(); await pending;
  latestSocket().close(1011);
  const before = FakeSocket.instances.length;
  for (let retry = 0; retry < 5; retry += 1) {
    t.mock.timers.tick(30000);
    latestSocket().open(false); // Transport accepted, backend initialization still pending.
    latestSocket().close(1011);
  }
  t.mock.timers.tick(60000);
  assert.equal(FakeSocket.instances.length, before + 5);
  service.disconnect();
});

test('a late response in an old tab cannot erase a new account hint', () => {
  app.AuthManager.saveAuth({ token_type: 'cookie', expires_in: 7200, user_info: user });
  storage.set('auth_user', JSON.stringify({ ...user, user_id: 'other' }));
  assert.equal(app.AuthManager.expectedOwner(), user.user_id);
  app.AuthManager.clearAuth();
  assert.equal(app.AuthManager.getUser().user_id, 'other');
  assert.equal(storage.get('aide_cookie_session'), '1');
  storage.clear();
});

test('cookie sessions restore a hint without persisting a bearer', async () => {
  const state = store();
  reply({ success: true, data: { token_type: 'cookie', expires_in: 7200, user_info: user } });
  await state.dispatch(app.login({ username: user.username, password: 'synthetic' }));
  assert.equal(state.getState().auth.isAuthenticated, true);
  assert.equal(app.AuthManager.getToken(), null);
  assert.equal(storage.get('auth_token'), undefined);
  assert.equal(app.AuthManager.getAuthState().isAuthenticated, true);
  app.AuthManager.clearAuth();
});

test('explicit shortcuts preserve drafts and never turn arbitrary slashes into writes', () => {
  assert.deepEqual(app.shortcut('/笔记 周会'), { kind: 'note', text: '周会', fromComposer: true });
  assert.deepEqual(app.shortcut('/TODO：回访'), { kind: 'todo', text: '回访', fromComposer: true });
  assert.deepEqual(app.shortcut('/find 100%'), { kind: 'search', phrase: '100%', fromComposer: true });
  assert.equal(app.shortcut('/notebook 新建'), undefined);
  assert.equal(app.shortcut('请解释 /todo'), undefined);
  const entry = app.draftFrom('note', '帮我保存一条笔记，标题是项目进度，正文是完成了第一版');
  assert.equal(entry.title, '项目进度');
  assert.equal(entry.body, '完成了第一版');
  assert.equal(app.draftFrom('todo', '创建待办').title, '');
  assert.equal(app.draftFrom('todo', '出发，低优先级').priority, 'low');
});

test('record time suggestions use the account calendar and abstain on ambiguous dates', () => {
  const reference = '2026-12-27T23:58:00';
  for (const [input, output] of [
    ['明天下午三点半', '2026-12-28T15:30'], ['下周日早上八点', '2027-01-03T08:00'],
    ['2028-02-29 17:25', '2028-02-29T17:25'], ['今天上午十点', '2026-12-27T10:00'],
    ['后天中午十二点', '2026-12-29T12:00'], ['明天下午', null], ['明天3点', null],
    ['明天 24:65', null], ['2027-02-29 10:00', null], ['明天10:00 后天11:00', null],
  ]) assert.equal(app.suggestedDue(input, reference), output, input);
  assert.equal(app.suggestedDue('明天上午十点'), null);
});

test('record cards require a recognized action and opaque owner-bound links', () => {
  const key = '7'.repeat(32);
  const payload = app.parseChatResponse({ final_response: {
    record_links: ['../others', {}, 7, key], record_action: { kind: 'search', phrase: '开会', scope: 'pending', period: 'today' },
  } }).final_response;
  assert.deepEqual(payload.record_links, [key]);
  assert.deepEqual(app.readAction(payload.record_action), payload.record_action);
  assert.equal(app.readAction({ kind: 'note', key }, '记录').text, '记录');
  assert.equal(app.readAction({ kind: 'note', key }, undefined), undefined);
  assert.equal(app.readAction({ kind: 'todo', key: 'other' }, '记录'), undefined);
  assert.equal(app.readAction({ kind: 'search', phrase: 'x', scope: 'admin' }), undefined);
  const done = { kind: 'search', scope: 'done', phrase: '', period: 'today' };
  assert.deepEqual(app.readAction(done), done);
  for (const period of ['finished_today', 'finished_yesterday']) {
    assert.deepEqual(app.readAction({ ...done, period }), { ...done, period });
    assert.equal(app.readAction({ ...done, period, scope: 'pending' }), undefined);
  }
  assert.equal(app.readAction({ ...done, period: 'overdue' }), undefined);
  assert.equal(app.readAction('{"kind":"note"}'), undefined);
  assert.equal(app.readAction({ kind: 'delete', key }), undefined);
});
