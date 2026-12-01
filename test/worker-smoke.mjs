// 在本机用 wrangler dev 跑 Cloudflare 版本，检查登录、同步、批改和静态文件。AI 用本机的假接口代替。
// 用法：npm run build && node test/worker-smoke.mjs
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn, execFileSync } from 'node:child_process';
import { writeFileSync, rmSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { emptyState } from '../src/shared/merge.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 8788, AI_PORT = 8799;
const base = `http://127.0.0.1:${PORT}`;
const step = name => console.log('  ✓ ' + name);

let aiCalls = 0;
const ai = http.createServer((req, res) => {
  let raw = '';
  req.on('data', c => { raw += c; });
  req.on('end', () => {
    aiCalls += 1;
    assert.equal(req.headers.authorization, 'Bearer sk-fake');
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({
      verdict: 'wrong', corrected: 'これは{試験|しけん}です。',
      errors: [{ type: 'particle', from: 'を', to: '', explain: '这里不需要「を」。' }], comment: '',
    }) } }] }));
  });
});
await new Promise(r => ai.listen(AI_PORT, '127.0.0.1', r));

const devVars = join(root, '.dev.vars');
const hadDevVars = existsSync(devVars);
if (!hadDevVars) writeFileSync(devVars, 'APP_PASSPHRASE=test-pass\nSESSION_SECRET=local-test-secret\nAI_API_KEY=sk-fake\n');
rmSync(join(root, '.wrangler/state'), { recursive: true, force: true });
// 把网页文件写进本地模拟的 KV
execFileSync(process.execPath, [join(root, 'tools', 'deploy.mjs'), '--local'], { cwd: root, stdio: 'inherit' });

const wrangler = join(root, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
const dev = spawn(process.execPath, [wrangler, 'dev', '--port', String(PORT), '--ip', '127.0.0.1',
  '--var', `AI_BASE_URL:http://127.0.0.1:${AI_PORT}`, '--var', 'GRADE_DAILY_LIMIT:2'], {
  cwd: root, env: { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1' }, stdio: ['ignore', 'pipe', 'pipe'],
});
let log = '';
dev.stdout.on('data', d => { log += d; });
dev.stderr.on('data', d => { log += d; });

try {
  for (let i = 0; ; i++) {
    try {
      if ((await fetch(base + '/')).ok) break;
    } catch {
      // 还没启动好
    }
    if (i > 120) throw new Error('wrangler dev 没有启动：\n' + log.slice(-2000));
    await new Promise(r => setTimeout(r, 500));
  }
  console.log('Cloudflare 版本（本地模拟）');

  const page = await fetch(base + '/');
  assert.match(await page.text(), /<div id="app">/);
  assert.equal((await fetch(base + '/audio/s01-01.mp3')).status, 200);
  assert.equal((await fetch(base + '/fonts/nh-maru-500-core.woff2')).status, 200);
  assert.notEqual((await fetch(base + '/artifact.html')).status, 200, '试用页片段不放到网站上');
  step('网页、音频、字体都能打开');

  const api = (path, method, body, cookie, ip) => fetch(base + path, {
    method,
    headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}), ...(ip ? { 'cf-connecting-ip': ip } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  assert.equal((await api('/api/me', 'GET')).status, 401);
  assert.equal((await api('/api/me', 'GET', null, 'nh_session=owner.9999999999999.deadbeef')).status, 401, '伪造的凭证');
  assert.equal((await api('/api/login', 'POST', { passphrase: 'nope' })).status, 401);
  const login = await api('/api/login', 'POST', { passphrase: 'test-pass' });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  assert.match(login.headers.get('set-cookie'), /HttpOnly; Secure/);
  assert.deepEqual(await (await api('/api/me', 'GET', null, cookie)).json(), { user: 'owner', ai: true });
  step('口令错误被拒绝，正确后拿到登录凭证');

  const phone = emptyState();
  phone.cards['s06-24'] = { learned: true, s: 3.2, d: 5, lr: '2026-11-26', due: '2026-11-29', lapses: 0, seen: 2, last: 'ok', u: 100 };
  await api('/api/state', 'PUT', { state: phone }, cookie);
  const laptop = emptyState();
  laptop.cards['s06-24'] = { learned: true, s: 0.4, d: 7, lr: '2026-11-26', due: '2026-11-27', lapses: 0, seen: 1, last: 'bad', u: 50 };
  laptop.cards['s06-01'] = { learned: true, s: 0.4, d: 7, lr: '2026-11-26', due: '2026-11-27', lapses: 0, seen: 1, last: 'ok', u: 60, easy: true };
  const merged = (await (await api('/api/state', 'PUT', { state: laptop }, cookie)).json()).state;
  assert.equal(merged.cards['s06-24'].s, 3.2);
  assert.equal(merged.cards['s06-01'].easy, true);
  assert.deepEqual((await (await api('/api/state', 'GET', null, cookie)).json()).state, merged);
  assert.equal((await fetch(base + '/api/state', { method: 'PUT', headers: { cookie, 'content-type': 'text/plain' }, body: '{}' })).status, 415);
  step('两台设备的学习记录合并保存');

  const ok = await (await api('/api/grade', 'POST', { sid: 's06-24', answer: 'クレジットカードではらえますか' }, cookie)).json();
  assert.equal(ok.grade.verdict, 'ok');
  assert.equal(aiCalls, 0);
  const res = await api('/api/grade', 'POST', { sid: 's06-24', answer: 'クレジットカードを払いますか' }, cookie);
  const text = await res.text();
  assert.equal(res.status, 200, text);
  assert.equal(text.includes('sk-fake'), false);
  assert.equal(JSON.parse(text).grade.verdict, 'bad');
  assert.equal(aiCalls, 1);
  await api('/api/grade', 'POST', { sid: 's06-24', answer: 'ちがう' }, cookie);
  assert.equal((await api('/api/grade', 'POST', { sid: 's06-24', answer: 'ちがう２' }, cookie)).status, 429, '每日上限');
  step('批改：一致的本机判对，其余交给 AI，密钥不外泄，有每日上限');

  for (let i = 0; i < 8; i++) await api('/api/login', 'POST', { passphrase: 'x' }, null, '10.9.9.9');
  assert.equal((await api('/api/login', 'POST', { passphrase: 'test-pass' }, null, '10.9.9.9')).status, 429);
  step('连续输错口令会被暂时挡住');
  console.log('全部通过');
} finally {
  dev.kill();
  ai.close();
  if (!hadDevVars) rmSync(devVars, { force: true });
}
