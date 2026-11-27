// 网站的服务器：发网页、口令登录、保存和同步学习记录、调用 AI 批改。
// 不依赖第三方库，装了 Node 22 以上就能跑：
//   npm run build && npm start
// 配置写在 nihongo/.env 里，见 .env.example。AI 的密钥只存在服务器上，不会发给网页。
import http from 'node:http';
import crypto from 'node:crypto';
import { readFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { readFile, writeFile, rename, stat } from 'node:fs/promises';
import { dirname, join, extname, normalize as normalizePath, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { emptyState, sanitizeState, mergeState } from '../src/shared/merge.mjs';
import { SYSTEM_PROMPT, userPrompt, parseGrade } from '../src/shared/grading.mjs';
import { sameAnswer } from '../src/shared/ruby.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

// —— 配置 ——

// 读取 .env 文件（每行 名称=值）。已经在环境变量里设置的不覆盖。
export function loadEnv(file = join(ROOT, '.env')) {
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!m || line.trim().startsWith('#')) continue;
    const value = m[2].replace(/^(['"])(.*)\1$/, '$2');
    if (process.env[m[1]] === undefined) process.env[m[1]] = value;
  }
}

export function readConfig(env = process.env) {
  return {
    host: env.HOST || '127.0.0.1',
    port: Number(env.PORT || 8787),
    passphrase: env.APP_PASSPHRASE || '',
    dataDir: env.DATA_DIR || join(ROOT, 'server', 'data'),
    distDir: env.DIST_DIR || join(ROOT, 'dist'),
    aiKey: env.AI_API_KEY || env.DEEPSEEK_API_KEY || '',
    aiBase: (env.AI_BASE_URL || 'https://api.deepseek.com').replace(/\/+$/, ''),
    aiModel: env.AI_MODEL || 'deepseek-flash',
    aiExtra: env.AI_EXTRA_JSON || '',          // 附加到请求里的参数，JSON 格式，比如 {"thinking":{"type":"disabled"}} 关掉深度思考
    gradeDailyLimit: Number(env.GRADE_DAILY_LIMIT || 400),
    sessionDays: 180,
  };
}

// —— 小工具 ——

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
  '.mp3': 'audio/mpeg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

function send(res, status, body, headers = {}) {
  const data = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  res.writeHead(status, {
    'content-type': typeof body === 'string' || Buffer.isBuffer(body) ? 'text/plain; charset=utf-8' : 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    ...headers,
  });
  res.end(data);
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', chunk => {
      size += chunk.length;
      if (size > limit) {
        reject(Object.assign(new Error('too large'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {});
      } catch {
        reject(Object.assign(new Error('bad json'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function safeEqual(a, b) {
  const x = crypto.createHash('sha256').update(String(a)).digest();
  const y = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(x, y);
}

function clientIp(req) {
  const fwd = req.headers['x-forwarded-for'];
  return (typeof fwd === 'string' && fwd.split(',')[0].trim()) || req.socket.remoteAddress || '';
}

// —— AI 批改 ——
// 返回 { grade, usage }。grade 为 null 表示 AI 的回答格式不对。服务器和 tools/ai-check.mjs 共用。
export async function gradeWithAi(config, sentence, answer) {
  let extra = {};
  try {
    extra = config.aiExtra ? JSON.parse(config.aiExtra) : {};
  } catch {
    extra = {};
  }
  const request = jsonMode => fetch(`${config.aiBase}/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${config.aiKey}` },
    signal: AbortSignal.timeout(60000),
    body: JSON.stringify({
      model: config.aiModel,
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: userPrompt(sentence.zh, sentence.ja, answer) },
      ],
      temperature: 0.2,
      max_tokens: 2000,
      stream: false,
      ...(jsonMode ? { response_format: { type: 'json_object' } } : {}),
      ...extra,
    }),
  });
  let res = await request(true);
  if (res.status === 400 || res.status === 422) res = await request(false); // 有的模型不支持 JSON 模式，去掉再试一次
  if (!res.ok) {
    const detail = (await res.text().catch(() => '')).slice(0, 300);
    throw new Error(`AI 接口返回 ${res.status}：${detail}`);
  }
  const data = await res.json();
  const text = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
  return { grade: parseGrade(String(text || '')), usage: data.usage || null };
}

// —— 服务器 ——

export function createApp(config) {
  mkdirSync(join(config.dataDir, 'users'), { recursive: true });

  // 用来给登录凭证签名的随机密钥。第一次启动时生成，存在数据目录里。
  const secretFile = join(config.dataDir, 'secret');
  if (!existsSync(secretFile)) writeFileSync(secretFile, crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
  const secret = readFileSync(secretFile, 'utf8').trim();

  // 句子内容，批改时按编号查中文原句和参考日语
  const sentences = new Map();
  const contentFile = join(config.distDir, 'content.json');
  if (existsSync(contentFile)) {
    for (const scene of JSON.parse(readFileSync(contentFile, 'utf8')).scenes) {
      for (const group of scene.groups) for (const s of group.sentences) sentences.set(s.id, s);
    }
  }

  // 登录凭证：用户名.到期时间.签名。现在只有一个用户 owner；以后开放注册时这里换成真正的用户表。
  const sign = text => crypto.createHmac('sha256', secret).update(text).digest('hex');
  function makeToken(user) {
    const body = `${user}.${Date.now() + config.sessionDays * 86400000}`;
    return `${body}.${sign(body)}`;
  }
  function userFromRequest(req) {
    const cookie = String(req.headers.cookie || '').split(';').map(x => x.trim()).find(x => x.startsWith('nh_session='));
    if (!cookie) return null;
    const [user, expires, sig] = cookie.slice('nh_session='.length).split('.');
    if (!user || !expires || !sig || !/^[a-z0-9_-]{1,32}$/.test(user)) return null;
    if (!safeEqual(sig, sign(`${user}.${expires}`))) return null;
    if (Number(expires) < Date.now()) return null;
    return user;
  }
  function sessionCookie(req, value, maxAge) {
    const secure = req.headers['x-forwarded-proto'] === 'https' || req.socket.encrypted;
    return `nh_session=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
  }

  // 口令连续输错太多次，这个地址要等一会儿
  const failures = new Map();
  function tooManyFailures(ip) {
    const now = Date.now();
    const list = (failures.get(ip) || []).filter(t => now - t < 15 * 60000);
    failures.set(ip, list);
    return list.length >= 8;
  }

  // 每个用户一个文件。写的时候先写临时文件再改名，断电也不会留下半个文件。
  const queues = new Map();
  const userFile = user => join(config.dataDir, 'users', `${user}.json`);
  async function loadState(user) {
    try {
      return sanitizeState(JSON.parse(await readFile(userFile(user), 'utf8')));
    } catch {
      return emptyState();
    }
  }
  function withUser(user, fn) {
    const run = (queues.get(user) || Promise.resolve()).then(fn, fn);
    queues.set(user, run.catch(() => {}));
    return run;
  }
  async function saveState(user, state) {
    const tmp = `${userFile(user)}.${process.pid}.tmp`;
    await writeFile(tmp, JSON.stringify(state), { mode: 0o600 });
    await rename(tmp, userFile(user));
  }

  // 每天的批改次数上限，防止程序出错或被人滥用时把钱花光
  const gradeCount = { day: '', n: 0 };
  function gradeAllowed() {
    const day = new Date().toISOString().slice(0, 10);
    if (gradeCount.day !== day) {
      gradeCount.day = day;
      gradeCount.n = 0;
    }
    return gradeCount.n < config.gradeDailyLimit;
  }

  async function serveStatic(req, res, pathname) {
    const rel = pathname === '/' ? 'index.html' : decodeURIComponent(pathname).replace(/^\/+/, '');
    const file = normalizePath(join(config.distDir, rel));
    if (file !== config.distDir && !file.startsWith(config.distDir + sep)) return send(res, 404, 'Not found');
    if (['artifact.html', 'static.html'].includes(rel)) return send(res, 404, 'Not found');
    try {
      const info = await stat(file);
      if (!info.isFile()) return send(res, 404, 'Not found');
      const etag = `"${info.size.toString(16)}-${Math.floor(info.mtimeMs).toString(16)}"`;
      const long = /^(fonts|audio)\//.test(rel);
      const headers = {
        'content-type': TYPES[extname(file)] || 'application/octet-stream',
        'cache-control': long ? 'public, max-age=604800' : 'no-cache',
        etag,
        'x-content-type-options': 'nosniff',
        'referrer-policy': 'same-origin',
      };
      if (req.headers['if-none-match'] === etag) {
        res.writeHead(304, headers);
        return res.end();
      }
      res.writeHead(200, headers);
      res.end(req.method === 'HEAD' ? undefined : await readFile(file));
    } catch {
      send(res, 404, 'Not found');
    }
  }

  async function handle(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const path = url.pathname;
    if (!path.startsWith('/api/')) {
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed');
      return serveStatic(req, res, path);
    }

    // 会改数据的请求必须是 JSON。别的网站没法悄悄替用户发出这种请求。
    if (req.method !== 'GET' && !String(req.headers['content-type'] || '').startsWith('application/json')) {
      return send(res, 415, { error: 'json only' });
    }

    if (path === '/api/login' && req.method === 'POST') {
      const ip = clientIp(req);
      if (tooManyFailures(ip)) return send(res, 429, { error: 'too many attempts' });
      const body = await readBody(req, 4096);
      if (!config.passphrase || !safeEqual(body.passphrase || '', config.passphrase)) {
        failures.get(ip).push(Date.now());
        return send(res, 401, { error: 'wrong passphrase' });
      }
      failures.delete(ip);
      return send(res, 200, { user: 'owner' }, { 'set-cookie': sessionCookie(req, makeToken('owner'), config.sessionDays * 86400) });
    }
    if (path === '/api/logout' && req.method === 'POST') {
      return send(res, 200, { ok: true }, { 'set-cookie': sessionCookie(req, '', 0) });
    }

    const user = userFromRequest(req);
    if (!user) return send(res, 401, { error: 'login required' });

    if (path === '/api/me' && req.method === 'GET') {
      return send(res, 200, { user, ai: !!config.aiKey });
    }
    if (path === '/api/state' && req.method === 'GET') {
      return send(res, 200, { state: await withUser(user, () => loadState(user)) });
    }
    if (path === '/api/state' && req.method === 'PUT') {
      const body = await readBody(req, 2 * 1024 * 1024);
      const incoming = sanitizeState(body.state);
      const merged = await withUser(user, async () => {
        const next = mergeState(await loadState(user), incoming);
        await saveState(user, next);
        return next;
      });
      return send(res, 200, { state: merged });
    }
    if (path === '/api/grade' && req.method === 'POST') {
      const body = await readBody(req, 4096);
      const sentence = sentences.get(String(body.sid || ''));
      const answer = String(body.answer || '').trim().slice(0, 200);
      if (!sentence || !answer) return send(res, 400, { error: 'bad request' });
      if (sameAnswer(answer, sentence.ja) || (sentence.alt || []).some(alt => sameAnswer(answer, alt.ja))) {
        return send(res, 200, { grade: { verdict: 'ok', corrected: '', errors: [], comment: '' } });
      }
      if (!config.aiKey) return send(res, 503, { error: 'ai not configured' });
      if (!gradeAllowed()) return send(res, 429, { error: 'daily limit reached' });
      gradeCount.n += 1;
      try {
        const { grade } = await gradeWithAi(config, sentence, answer);
        if (!grade) return send(res, 502, { error: 'bad ai response' });
        return send(res, 200, { grade });
      } catch (e) {
        console.error(new Date().toISOString(), '批改失败：', e.message);
        return send(res, 502, { error: 'ai failed' });
      }
    }
    return send(res, 404, { error: 'not found' });
  }

  return http.createServer((req, res) => {
    handle(req, res).catch(e => {
      if (!res.headersSent) send(res, e.status || 500, { error: e.status ? e.message : 'server error' });
      if (!e.status) console.error(new Date().toISOString(), e);
    });
  });
}

// 直接运行这个文件时启动服务器
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  loadEnv();
  const config = readConfig();
  if (!config.passphrase) {
    console.error('没有设置登录口令。请在 nihongo/.env 里写一行 APP_PASSPHRASE=你的口令，然后重新启动。');
    process.exit(1);
  }
  if (!existsSync(join(config.distDir, 'index.html'))) {
    console.error('还没有生成网页。请先运行 npm run build。');
    process.exit(1);
  }
  createApp(config).listen(config.port, config.host, () => {
    console.log(`网站已启动：http://${config.host}:${config.port}`);
    console.log(config.aiKey ? `AI 批改：${config.aiModel}` : '没有设置 AI 密钥，回翻后改为自己对照打分。');
  });
}
