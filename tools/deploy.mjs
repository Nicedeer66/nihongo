// 发布到 Cloudflare：先把网页、字体、音频存进 KV（只传有变化的），再发布 Worker 代码。
// 网页文件不用 Cloudflare 的“静态文件”上传，因为那一步要用临时通行证，部分网络环境会把它换掉导致上传失败。
//
// 用法：
//   npm run deploy               构建并发布到线上（需要 CLOUDFLARE_API_TOKEN 和 CLOUDFLARE_ACCOUNT_ID）
//   node tools/deploy.mjs --local  只把文件写进 wrangler dev 的本地 KV，供本机测试
//   加 --course en                 发布英语课（wrangler.toml 里的 [env.en]：english.liangdeer.com）
import { readFileSync, readdirSync, statSync, writeFileSync, rmSync, mkdtempSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join, relative, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const local = process.argv.includes('--local');
const ci = process.argv.indexOf('--course');
const COURSE = ci > 0 ? process.argv[ci + 1] : 'ja';
if (!['ja', 'en'].includes(COURSE)) throw new Error('--course 只能是 ja 或 en');
const EN = COURSE === 'en';
const dist = join(root, EN ? 'dist-en' : 'dist');
const envArgs = EN ? ['--env', 'en'] : [];
const wrangler = join(root, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.json': 'application/json; charset=utf-8', '.woff2': 'font/woff2',
  '.mp3': 'audio/mpeg', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8',
};
const SKIP = new Set(['artifact.html', 'static.html', '.assetsignore']);
// 文件存在 file:/路径@版本 键里（版本按内容算），清单在 asset-manifest-v2。
// 以前的做法是 file:/路径 和 asset-manifest，同一个键会被覆盖，Cloudflare 缓存着旧内容时会读到旧文件；
// 发布时顺便删掉旧做法留下的键。
const MANIFEST_KEY = 'asset-manifest-v2';
const OLD_MANIFEST_KEY = 'asset-manifest';

// 每门课各用一个 KV：日语课的写在 wrangler.toml 开头，英语课的写在 [env.en] 下面
const toml = readFileSync(join(root, 'wrangler.toml'), 'utf8').split('[env.en]');
const nsId = (EN ? toml[1] : toml[0]).match(/binding = "STORE"\s*\nid = "([0-9a-f]+)"/)[1];

function run(args, opts = {}) {
  return execFileSync(process.execPath, [wrangler, ...args], { cwd: root, stdio: opts.capture ? 'pipe' : 'inherit', env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } });
}

execFileSync(process.execPath, [join(root, 'tools', 'build.mjs')], { cwd: root, stdio: 'inherit', env: { ...process.env, COURSE } });

// 要上传的文件：路径 → { hash, type, file }
const files = {};
(function walk(dir) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const rel = relative(dist, full).split('\\').join('/');
    if (statSync(full).isDirectory()) walk(full);
    else if (!SKIP.has(rel) && TYPES[extname(name)]) {
      files['/' + rel] = { hash: createHash('sha256').update(readFileSync(full)).digest('hex').slice(0, 20), type: TYPES[extname(name)], file: full };
    }
  }
})(dist);
const manifest = Object.fromEntries(Object.entries(files).map(([p, f]) => [p, { hash: f.hash, type: f.type }]));

// —— 线上 KV 的读写，直接调 Cloudflare 的接口 ——
const api = `https://api.cloudflare.com/client/v4/accounts/${process.env.CLOUDFLARE_ACCOUNT_ID}/storage/kv/namespaces/${nsId}`;
const auth = { authorization: `Bearer ${process.env.CLOUDFLARE_API_TOKEN}` };
async function remoteGet(key) {
  const res = await fetch(`${api}/values/${encodeURIComponent(key)}`, { headers: auth });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`读取 KV 失败：${res.status} ${await res.text()}`);
  return res.text();
}
async function remoteBulk(method, body) {
  const res = await fetch(`${api}/bulk${method === 'DELETE' ? '/delete' : ''}`, {
    method: method === 'DELETE' ? 'POST' : 'PUT', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success) throw new Error(`写入 KV 失败：${res.status} ${JSON.stringify(data.errors || data).slice(0, 300)}`);
}

let old = {};
if (!local) {
  const raw = await remoteGet(MANIFEST_KEY);
  old = raw ? JSON.parse(raw) : {};
}
const changed = Object.keys(files).filter(p => !old[p] || old[p].hash !== files[p].hash);
const removed = Object.keys(old).filter(p => !files[p]);
console.log(`网页文件共 ${Object.keys(files).length} 个，要上传 ${changed.length} 个，要删除 ${removed.length} 个`);

const fileKey = (p, hash) => `file:${p}@${hash}`;
const entry = p => ({ key: fileKey(p, files[p].hash), value: readFileSync(files[p].file).toString('base64'), base64: true });
for (let i = 0; i < changed.length;) {
  // 每批不超过约 8MB
  const batch = [];
  let size = 0;
  while (i < changed.length && (batch.length === 0 || size < 8e6)) {
    const e = entry(changed[i++]);
    size += e.value.length;
    batch.push(e);
  }
  if (local) {
    const dir = mkdtempSync(join(tmpdir(), 'nihongo-kv-'));
    writeFileSync(join(dir, 'bulk.json'), JSON.stringify(batch));
    run(['kv', 'bulk', 'put', join(dir, 'bulk.json'), '--binding', 'STORE', '--local', ...envArgs], { capture: true });
    rmSync(dir, { recursive: true, force: true });
  } else {
    await remoteBulk('PUT', batch);
  }
  console.log(`已上传 ${i} / ${changed.length}`);
}
// 清单最后写，Worker 靠它知道每个文件的类型和版本
const manifestEntry = [{ key: MANIFEST_KEY, value: JSON.stringify(manifest) }];
if (local) {
  const dir = mkdtempSync(join(tmpdir(), 'nihongo-kv-'));
  writeFileSync(join(dir, 'bulk.json'), JSON.stringify(manifestEntry));
  run(['kv', 'bulk', 'put', join(dir, 'bulk.json'), '--binding', 'STORE', '--local', ...envArgs], { capture: true });
  rmSync(dir, { recursive: true, force: true });
  console.log('已写入本地 KV');
} else {
  await remoteBulk('PUT', manifestEntry);
  run(['deploy', ...envArgs]);
  // 新的 Worker 发布以后，再删掉用不到的旧文件：改过的文件的旧版本、已经删掉的文件、旧做法留下的键
  const stale = [...changed.filter(p => old[p]), ...removed].map(p => fileKey(p, old[p].hash));
  const legacy = await remoteGet(OLD_MANIFEST_KEY);
  if (legacy) stale.push(...Object.keys(JSON.parse(legacy)).map(p => `file:${p}`), OLD_MANIFEST_KEY);
  for (let i = 0; i < stale.length; i += 5000) await remoteBulk('DELETE', stale.slice(i, i + 5000));
  if (stale.length) console.log(`删掉旧文件 ${stale.length} 个`);
}
