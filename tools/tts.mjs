// 生成句子的朗读音频，存到 audio/ 目录：每句一个 sNN-MM.mp3，备选说法是 sNN-MM-a1.mp3、-a2.mp3。
// 用 DeepSeek 的语音合成，女声 stella。交给它的是 ttsText()：平常带汉字的写法，只有数字和拉丁字母的词
// 换成读音。整句换成假名反而容易念错。tools/reading-risk.py 会列出需要人工听一下的句子。
// audio/manifest.json 记着每段音频是按哪段文字生成的；句子改了，再运行一次只会重做改过的，
// 已经删掉的句子对应的音频也会一并删掉。
//
// 用法（需要 ffmpeg，以及 .env 里的 AI_API_KEY，或者环境变量 TTS_API_KEY）：
//   node tools/tts.mjs            生成缺少的和改过的
//   node tools/tts.mjs s06-24     只重做这一句（包括它的备选说法）
//   加 --course en                英语课：读 content-en/，存到 audio-en/
//   node tools/tts.mjs --course en s01-23 s06-02-a1   英语课重做这几段（编号要写全，备选说法写 -a1）
//   加 --exact                     日语也只重做写出的这几段，不带上备选说法
//   再加 --alt                     用备用写法（英语 it 写成 itt；日语汉字词换成注音），重做几次还念错时用
// 英语课生成后要跑 tools/asr-check.py（语音识别检查），念错的按上面的方法重做。
import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync, unlinkSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnv } from '../server/server.mjs';
import { getCourse } from '../src/shared/course.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const ci = args.indexOf('--course');
const course = getCourse(ci >= 0 ? args.splice(ci, 2)[1] : 'ja');
const xi = args.indexOf('--exact');
const EXACT = xi >= 0;
if (EXACT) args.splice(xi, 1);
const ai = args.indexOf('--alt');
const ALT = ai >= 0;
if (ALT) args.splice(ai, 1);
const EN = course.id === 'en';
const contentDir = join(root, EN ? 'content-en' : 'content', 'scenes');
const audioDir = join(root, EN ? 'audio-en' : 'audio');
const manifestFile = join(audioDir, 'manifest.json');
const VOICE = 'stella';
const CONCURRENCY = 3;

loadEnv();
const key = process.env.TTS_API_KEY || process.env.AI_API_KEY || process.env.DEEPSEEK_API_KEY;
const base = (process.env.TTS_BASE_URL || process.env.AI_BASE_URL || 'https://api.deepseek.com').replace(/\/+$/, '');
if (!key) {
  console.error('没有密钥。请在 .env 里填 AI_API_KEY，或者设置环境变量 TTS_API_KEY。');
  process.exit(1);
}
const only = args;

// 要生成的全部条目：编号 → 朗读文字
const items = new Map();
for (const file of readdirSync(contentDir).filter(f => f.endsWith('.json')).sort()) {
  const scene = JSON.parse(readFileSync(join(contentDir, file), 'utf8'));
  for (const group of scene.groups) {
    for (const s of group.sentences) {
      items.set(s.id, EN ? s.en : s.ja);
      (s.alt || []).forEach((a, i) => items.set(`${s.id}-a${i + 1}`, EN ? a.en : a.ja));
    }
  }
}

mkdirSync(audioDir, { recursive: true });
const manifest = existsSync(manifestFile) ? JSON.parse(readFileSync(manifestFile, 'utf8')) : {};
const hash = text => createHash('sha1').update(`${VOICE}\n${text}`).digest('hex').slice(0, 16);

// 删掉已经不存在的条目
for (const id of Object.keys(manifest)) {
  if (!items.has(id)) {
    delete manifest[id];
    if (existsSync(join(audioDir, `${id}.mp3`))) unlinkSync(join(audioDir, `${id}.mp3`));
    console.log(`删除  ${id}`);
  }
}

// 版本号按平常的朗读文字算；用了备用写法的，实际交给语音合成的文字另外记在 text 里
const spoken = (src, alt) => course.ttsText(src, { alt });
const todo = [...items].filter(([id, src]) => {
  if (only.length) return EN || EXACT ? only.includes(id) : only.some(o => id === o || id.startsWith(o + '-a'));
  return !manifest[id] || manifest[id].hash !== hash(spoken(src, false)) || !existsSync(join(audioDir, `${id}.mp3`));
});
if (only.length && !todo.length) console.error(`没找到这些编号：${only.join(' ')}`);
console.log(`共 ${items.size} 段，要生成 ${todo.length} 段`);

const work = join(tmpdir(), `nihongo-tts-${process.pid}`);
mkdirSync(work, { recursive: true });
function save() {
  const sorted = Object.fromEntries(Object.entries(manifest).sort(([a], [b]) => (a < b ? -1 : 1)));
  writeFileSync(manifestFile, JSON.stringify(sorted, null, 1) + '\n');
}

async function synth(id, src) {
  const text = spoken(src, ALT);
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(`${base}/v1/tools/tts`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
      body: JSON.stringify({ text, voice: VOICE }),
      signal: AbortSignal.timeout(90000),
    }).catch(e => ({ ok: false, status: 0, text: async () => e.message }));
    if (res.ok) {
      const wav = join(work, `${id}.wav`);
      writeFileSync(wav, Buffer.from(await res.arrayBuffer()));
      // 去掉开头和结尾的静音，转成 48kbps 的单声道 mp3
      execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-i', wav,
        '-af', 'silenceremove=start_periods=1:start_threshold=-50dB,areverse,silenceremove=start_periods=1:start_threshold=-50dB,areverse,apad=pad_dur=0.15',
        '-ac', '1', '-c:a', 'libmp3lame', '-b:a', '48k', join(audioDir, `${id}.mp3`)]);
      unlinkSync(wav);
      manifest[id] = { hash: hash(spoken(src, false)), text };
      return;
    }
    const detail = (await res.text().catch(() => '')).slice(0, 200);
    if (attempt >= 4 || ![0, 429, 500, 502, 503, 504].includes(res.status)) throw new Error(`${id} 生成失败（${res.status}）：${detail}`);
    await new Promise(r => setTimeout(r, 2000 * attempt));
  }
}

let done = 0, failed = 0;
const queue = [...todo];
await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
  while (queue.length) {
    const [id, text] = queue.shift();
    try {
      await synth(id, text);
      done += 1;
      if (done % 25 === 0) {
        save();
        console.log(`已生成 ${done} / ${todo.length}`);
      }
    } catch (e) {
      failed += 1;
      console.error(e.message);
    }
  }
}));
save();
rmSync(work, { recursive: true, force: true });
console.log(`完成：生成 ${done} 段，失败 ${failed} 段`);
process.exit(failed ? 1 : 0);
