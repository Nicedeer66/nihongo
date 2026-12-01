// 服务器的测试：登录、权限、记录同步、AI 批改（用本机的假 AI 接口代替真的）。
// 运行：npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp, readConfig } from '../server/server.mjs';
import { emptyState } from '../src/shared/merge.mjs';

const dir = mkdtempSync(join(tmpdir(), 'nihongo-test-'));
const dist = join(dir, 'dist');
mkdirSync(join(dist, 'fonts'), { recursive: true });
writeFileSync(join(dist, 'index.html'), '<!doctype html><title>t</title>');
writeFileSync(join(dist, 'fonts', 'a.woff2'), 'font');
writeFileSync(join(dir, 'outside.txt'), 'secret');
writeFileSync(join(dist, 'content.json'), JSON.stringify({
  scenes: [{ id: 's06', groups: [{ sentences: [{ id: 's06-24', ja: 'クレジットカードで{払|はら}えますか。', zh: '可以用信用卡付款吗？' }] }] }],
}));

let aiCalls = [];
let aiReply = () => ({ status: 200, body: { choices: [{ message: { content: '{"verdict":"wrong","corrected":"クレジットカードで{払|はら}えますか。","errors":[{"type":"particle","from":"を","to":"で","explain":"表示手段用「で」。"}],"comment":""}' } }] } });
const ai = http.createServer((req, res) => {
  let raw = '';
  req.on('data', c => { raw += c; });
  req.on('end', () => {
    aiCalls.push({ auth: req.headers.authorization, body: JSON.parse(raw) });
    const r = aiReply(aiCalls.length);
    res.writeHead(r.status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(r.body));
  });
});

let app, base;
before(async () => {
  await new Promise(r => ai.listen(0, '127.0.0.1', r));
  const config = readConfig({
    APP_PASSPHRASE: 'correct horse', DATA_DIR: join(dir, 'data'), DIST_DIR: dist,
    AI_API_KEY: 'sk-test', AI_BASE_URL: `http://127.0.0.1:${ai.address().port}`, AI_MODEL: 'test-model', GRADE_DAILY_LIMIT: '3',
  });
  app = createApp(config);
  await new Promise(r => app.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${app.address().port}`;
});
after(() => {
  app.close();
  ai.close();
  rmSync(dir, { recursive: true, force: true });
});

const json = (path, method, body, cookie, ip) => fetch(base + path, {
  method,
  headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}), ...(ip ? { 'x-forwarded-for': ip } : {}) },
  body: body ? JSON.stringify(body) : undefined,
});

async function login() {
  const res = await json('/api/login', 'POST', { passphrase: 'correct horse' });
  assert.equal(res.status, 200);
  return res.headers.get('set-cookie').split(';')[0];
}

test('没登录时接口一律拒绝', async () => {
  for (const [path, method, body] of [['/api/me', 'GET'], ['/api/state', 'GET'], ['/api/state', 'PUT', { state: {} }], ['/api/grade', 'POST', { sid: 's06-24', answer: 'x' }]]) {
    assert.equal((await json(path, method, body)).status, 401, path);
  }
  assert.equal((await json('/api/me', 'GET', null, 'nh_session=owner.9999999999999.deadbeef')).status, 401, '伪造的凭证');
});

test('口令错误被拒绝，连续输错会被暂时挡住', async () => {
  for (let i = 0; i < 8; i++) {
    assert.equal((await json('/api/login', 'POST', { passphrase: 'nope' }, null, '10.0.0.9')).status, 401);
  }
  assert.equal((await json('/api/login', 'POST', { passphrase: 'correct horse' }, null, '10.0.0.9')).status, 429);
  assert.equal((await json('/api/login', 'POST', { passphrase: 'correct horse' }, null, '10.0.0.10')).status, 200, '别的地址不受影响');
});

test('登录后能读写记录，两台设备的记录会合并', async () => {
  const cookie = await login();
  assert.match(cookie, /^nh_session=owner\./);
  const me = await (await json('/api/me', 'GET', null, cookie)).json();
  assert.deepEqual(me, { user: 'owner', ai: true });

  const phone = emptyState();
  phone.cards['s06-24'] = { learned: true, s: 3.2, d: 5, lr: '2026-11-26', due: '2026-11-29', lapses: 0, seen: 2, last: 'ok', u: 100 };
  phone.days['2026-11-26'] = { n: 2, new: 1 };
  assert.equal((await json('/api/state', 'PUT', { state: phone }, cookie)).status, 200);

  const laptop = emptyState();
  laptop.cards['s06-24'] = { learned: true, s: 0.4, d: 7, lr: '2026-11-26', due: '2026-11-27', lapses: 0, seen: 1, last: 'bad', u: 50 };
  laptop.cards['s06-01'] = { learned: true, s: 0.4, d: 7, lr: '2026-11-26', due: '2026-11-27', lapses: 0, seen: 1, last: 'ok', u: 60 };
  const merged = (await (await json('/api/state', 'PUT', { state: laptop }, cookie)).json()).state;
  assert.equal(merged.cards['s06-24'].s, 3.2, '较新的那份留下');
  assert.equal(merged.cards['s06-01'].s, 0.4);

  const again = (await (await json('/api/state', 'GET', null, cookie)).json()).state;
  assert.deepEqual(again, merged);
});

test('会改数据的请求必须是 JSON', async () => {
  const cookie = await login();
  const res = await fetch(base + '/api/state', { method: 'PUT', headers: { cookie, 'content-type': 'text/plain' }, body: '{}' });
  assert.equal(res.status, 415);
});

test('批改：和原句一致直接判对，不调用 AI', async () => {
  const cookie = await login();
  aiCalls = [];
  const res = await json('/api/grade', 'POST', { sid: 's06-24', answer: 'クレジットカードではらえますか' }, cookie);
  assert.equal((await res.json()).grade.verdict, 'ok');
  assert.equal(aiCalls.length, 0);
});

test('批改：调用 AI，密钥只在服务器和 AI 之间传递', async () => {
  const cookie = await login();
  aiCalls = [];
  const res = await json('/api/grade', 'POST', { sid: 's06-24', answer: 'クレジットカードを払いますか' }, cookie);
  const text = await res.text();
  assert.equal(res.status, 200);
  assert.equal(text.includes('sk-test'), false);
  const { grade } = JSON.parse(text);
  assert.equal(grade.verdict, 'bad');
  assert.equal(grade.errors[0].type, 'particle');
  assert.equal(aiCalls.length, 1);
  assert.equal(aiCalls[0].auth, 'Bearer sk-test');
  assert.equal(aiCalls[0].body.model, 'test-model');
  assert.match(aiCalls[0].body.messages[1].content, /クレジットカードを払いますか/);
});

test('批改：AI 出错或乱答时返回失败，超过每日上限后拒绝', async () => {
  const cookie = await login();
  aiReply = () => ({ status: 500, body: { error: 'boom' } });
  assert.equal((await json('/api/grade', 'POST', { sid: 's06-24', answer: 'ちがう' }, cookie)).status, 502);
  aiReply = () => ({ status: 200, body: { choices: [{ message: { content: '我不知道' } }] } });
  assert.equal((await json('/api/grade', 'POST', { sid: 's06-24', answer: 'ちがう' }, cookie)).status, 502);
  assert.equal((await json('/api/grade', 'POST', { sid: 's06-24', answer: 'ちがう' }, cookie)).status, 429, '每日上限 3 次');
  assert.equal((await json('/api/grade', 'POST', { sid: 'nope', answer: 'x' }, cookie)).status, 400);
});

test('只发 dist 目录里的文件', async () => {
  assert.equal((await fetch(base + '/')).status, 200);
  const font = await fetch(base + '/fonts/a.woff2');
  assert.equal(font.status, 200);
  assert.equal(font.headers.get('content-type'), 'font/woff2');
  assert.equal((await fetch(base + '/%2e%2e/outside.txt')).status, 404);
  assert.equal((await fetch(base + '/..%2foutside.txt')).status, 404);
  assert.equal((await fetch(base + '/nothing.html')).status, 404);
});
