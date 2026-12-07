// 部署在 Cloudflare Workers 上的版本，和 server/server.mjs 做同样的事：
// 发网页、口令登录、保存和同步学习记录、调用 AI 批改。
// 学习记录存在 Cloudflare KV（绑定名 STORE）。网页、字体、音频也存在同一个 KV 里，
// 由 tools/deploy.mjs 上传：每个文件一个 file:/路径@版本 键，asset-manifest-v2 记着每个文件的类型和版本。
// 键里带版本，文件一换就是新的键，读的时候可以放心让 Cloudflare 缓存很久，不会读到旧内容。
//
// 需要在 Cloudflare 里设置的机密（Settings → Variables and Secrets，类型选 Secret）：
//   APP_PASSPHRASE   登录口令
//   AI_API_KEY       DeepSeek 密钥
//   SESSION_SECRET   给登录凭证签名用的随机字符串（部署时自动生成）
// 普通设置写在 wrangler.toml 的 [vars] 里。COURSE 决定是哪门课（ja 日语，en 英语）。
import { emptyState, sanitizeState, mergeState } from '../src/shared/merge.mjs';
import { getCourse } from '../src/shared/course.mjs';
import { gradeWithAi } from '../src/shared/ai.mjs';
import content from '../src/app/generated/content.json';

const SESSION_DAYS = 180;
const sentences = new Map();
for (const scene of content.scenes) {
  for (const group of scene.groups) for (const s of group.sentences) sentences.set(s.id, s);
}

const enc = new TextEncoder();

function json(status, body, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers },
  });
}

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function readJson(request, limit) {
  const text = await request.text();
  if (text.length > limit) throw new HttpError(413, 'too large');
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    throw new HttpError(400, 'bad json');
  }
}

async function sha256(text) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(String(text))));
}

// 比较两段文字是否相同，耗时和内容无关，别人没法靠计时一点点猜出口令
async function safeEqual(a, b) {
  const [x, y] = await Promise.all([sha256(a), sha256(b)]);
  return crypto.subtle.timingSafeEqual(x, y);
}

async function hmac(secret, text) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(text)));
  return [...sig].map(b => b.toString(16).padStart(2, '0')).join('');
}

// 登录凭证：用户名.到期时间.签名。现在只有一个用户 owner。
async function makeToken(env, user) {
  const body = `${user}.${Date.now() + SESSION_DAYS * 86400000}`;
  return `${body}.${await hmac(env.SESSION_SECRET, body)}`;
}

async function userFromRequest(request, env) {
  const cookie = (request.headers.get('cookie') || '').split(';').map(x => x.trim()).find(x => x.startsWith('nh_session='));
  if (!cookie) return null;
  const [user, expires, sig] = cookie.slice('nh_session='.length).split('.');
  if (!user || !expires || !sig || !/^[a-z0-9_-]{1,32}$/.test(user)) return null;
  if (!(await safeEqual(sig, await hmac(env.SESSION_SECRET, `${user}.${expires}`)))) return null;
  if (Number(expires) < Date.now()) return null;
  return user;
}

function sessionCookie(value, maxAge) {
  return `nh_session=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}

async function loadState(env, user) {
  const raw = await env.STORE.get(`state:${user}`);
  if (!raw) return emptyState();
  try {
    return sanitizeState(JSON.parse(raw));
  } catch {
    return emptyState();
  }
}

async function handleApi(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;
  // 会改数据的请求必须是 JSON。别的网站没法悄悄替用户发出这种请求。
  if (method !== 'GET' && !(request.headers.get('content-type') || '').startsWith('application/json')) {
    return json(415, { error: 'json only' });
  }

  if (path === '/api/login' && method === 'POST') {
    const ip = request.headers.get('cf-connecting-ip') || 'unknown';
    const failKey = `fail:${ip}`;
    const fails = Number((await env.STORE.get(failKey)) || 0);
    if (fails >= 8) return json(429, { error: 'too many attempts' });
    const body = await readJson(request, 4096);
    if (!env.APP_PASSPHRASE || !(await safeEqual(body.passphrase || '', env.APP_PASSPHRASE))) {
      await env.STORE.put(failKey, String(fails + 1), { expirationTtl: 900 });
      return json(401, { error: 'wrong passphrase' });
    }
    if (fails) await env.STORE.delete(failKey);
    return json(200, { user: 'owner' }, { 'set-cookie': sessionCookie(await makeToken(env, 'owner'), SESSION_DAYS * 86400) });
  }
  if (path === '/api/logout' && method === 'POST') {
    return json(200, { ok: true }, { 'set-cookie': sessionCookie('', 0) });
  }

  const user = await userFromRequest(request, env);
  if (!user) return json(401, { error: 'login required' });

  if (path === '/api/me' && method === 'GET') {
    return json(200, { user, ai: !!env.AI_API_KEY });
  }
  if (path === '/api/state' && method === 'GET') {
    return json(200, { state: await loadState(env, user) });
  }
  if (path === '/api/state' && method === 'PUT') {
    const body = await readJson(request, 2 * 1024 * 1024);
    const merged = mergeState(await loadState(env, user), sanitizeState(body.state));
    await env.STORE.put(`state:${user}`, JSON.stringify(merged));
    return json(200, { state: merged });
  }
  if (path === '/api/grade' && method === 'POST') {
    const body = await readJson(request, 4096);
    const sentence = sentences.get(String(body.sid || ''));
    const answer = String(body.answer || '').trim().slice(0, 200);
    if (!sentence || !answer) return json(400, { error: 'bad request' });
    const { sameAnswer } = getCourse(env.COURSE);
    if (sameAnswer(answer, sentence.ja) || (sentence.alt || []).some(alt => sameAnswer(answer, alt.ja))) {
      return json(200, { grade: { verdict: 'ok', corrected: '', errors: [], comment: '' } });
    }
    if (!env.AI_API_KEY) return json(503, { error: 'ai not configured' });
    // 每天的批改次数上限，防止程序出错或被人滥用时把钱花光
    const dayKey = `grades:${new Date().toISOString().slice(0, 10)}`;
    const used = Number((await env.STORE.get(dayKey)) || 0);
    if (used >= Number(env.GRADE_DAILY_LIMIT || 400)) return json(429, { error: 'daily limit reached' });
    await env.STORE.put(dayKey, String(used + 1), { expirationTtl: 3 * 86400 });
    try {
      const { grade } = await gradeWithAi({
        aiBase: (env.AI_BASE_URL || 'https://api.deepseek.com').replace(/\/+$/, ''),
        aiKey: env.AI_API_KEY,
        aiModel: env.AI_MODEL || 'deepseek-flash',
        aiExtra: env.AI_EXTRA_JSON || '',
        course: env.COURSE,
      }, sentence, answer);
      if (!grade) return json(502, { error: 'bad ai response' });
      return json(200, { grade });
    } catch (e) {
      console.error('批改失败：', e.message);
      return json(502, { error: 'ai failed' });
    }
  }
  return json(404, { error: 'not found' });
}

// 从 KV 取网页文件。清单在每个 Worker 实例里缓存一分钟。
let manifestCache = { at: 0, data: null };
async function manifest(env) {
  if (manifestCache.data && Date.now() - manifestCache.at < 60000) return manifestCache.data;
  const raw = await env.STORE.get('asset-manifest-v2', { cacheTtl: 60 });
  manifestCache = { at: Date.now(), data: raw ? JSON.parse(raw) : {} };
  return manifestCache.data;
}

async function serveFile(request, env) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method not allowed', { status: 405 });
  const url = new URL(request.url);
  const path = url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname);
  const info = (await manifest(env))[path];
  if (!info) return new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } });
  const etag = `"${info.hash}"`;
  const longCache = /^\/(fonts|audio)\//.test(path);
  const headers = {
    'content-type': info.type,
    'cache-control': longCache ? 'public, max-age=604800' : 'no-cache',
    etag,
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'same-origin',
  };
  if (request.headers.get('if-none-match') === etag) return new Response(null, { status: 304, headers });
  const body = await env.STORE.get(`file:${path}@${info.hash}`, { type: 'arrayBuffer', cacheTtl: 86400 });
  if (!body) return new Response('Not found', { status: 404 });
  return new Response(request.method === 'HEAD' ? null : body, { headers });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return serveFile(request, env);
    try {
      return await handleApi(request, env);
    } catch (e) {
      if (e instanceof HttpError) return json(e.status, { error: e.message });
      console.error(e);
      return json(500, { error: 'server error' });
    }
  },
};
