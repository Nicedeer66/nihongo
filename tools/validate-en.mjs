// 检查 content-en/ 下的英语句子是否符合 content-en/SPEC.md。
// 用法：node tools/validate-en.mjs        检查全部
//       node tools/validate-en.mjs 01     只检查文件名以 01 开头的场景
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const sceneDir = join(root, 'content-en', 'scenes');
const only = process.argv[2];
const errors = [];
const warns = [];
const err = (where, msg) => errors.push(`${where}: ${msg}`);
const warn = (where, msg) => warns.push(`${where}: ${msg}`);
const CJK = /[　-〿぀-ヿ㐀-鿿＀-￯]/;
const len = s => [...String(s)].length;

const grammar = JSON.parse(readFileSync(join(root, 'content-en', 'grammar.json'), 'utf8'));
const grammarIds = new Set();
for (const g of grammar) {
  if (grammarIds.has(g.id)) err('grammar.json', `重复的 id ${g.id}`);
  grammarIds.add(g.id);
  if (!g.title || !g.explain) err('grammar.json', `${g.id} 缺 title 或 explain`);
}

// 英语句子的基本检查：不能有中文和全角标点，撇号用直的
function checkEn(where, text) {
  if (typeof text !== 'string' || !text.trim()) return err(where, '为空'), false;
  if (CJK.test(text)) return err(where, `有中文或全角标点：${text}`), false;
  if (/[‘’“”]/.test(text)) return err(where, `用了弯引号：${text}`), false;
  if (/\s{2,}|^\s|\s$/.test(text)) warn(where, `多余的空格：${text}`);
  return true;
}
const norm = s => s.toLowerCase().replace(/[.,!?]/g, '').replace(/\s+/g, ' ').trim();
const words = s => s.trim().split(/\s+/).length;

if (!existsSync(sceneDir)) {
  console.log('还没有场景文件');
  process.exit(0);
}
const files = readdirSync(sceneDir).filter(f => f.endsWith('.json')).sort();
const seen = new Map();
let total = 0, say = 0, hear = 0;

for (const file of files) {
  if (only && !file.startsWith(only)) continue;
  let scene;
  try {
    scene = JSON.parse(readFileSync(join(sceneDir, file), 'utf8'));
  } catch (e) {
    err(file, `不是合法的 JSON：${e.message}`);
    continue;
  }
  const num = file.slice(0, 2);
  if (scene.id !== `s${num}`) err(file, `id 应为 s${num}`);
  if (!scene.title) err(file, '缺 title');
  if (![1, 2, 3].includes(scene.stage)) err(file, 'stage 应为 1、2 或 3');
  const localGrammar = new Set(grammarIds);
  for (const g of scene.newGrammar || []) {
    if (!/^[a-z][a-z0-9-]*$/.test(g.id || '')) err(file, `newGrammar 的 id 不合法：${g.id}`);
    if (!g.title || !g.explain) err(file, `newGrammar ${g.id} 缺 title 或 explain`);
    localGrammar.add(g.id);
  }
  if (!Array.isArray(scene.groups) || scene.groups.length !== 6) err(file, `应有 6 组，实际 ${scene.groups ? scene.groups.length : 0} 组`);
  let n = 0, sceneSay = 0, sceneHear = 0, withChinglish = 0;
  for (const [gi, group] of (scene.groups || []).entries()) {
    const gw = `${file} 第${gi + 1}组`;
    if (!group.title || len(group.title) > 8) err(gw, 'title 应为 2–8 个字');
    if (!group.intro || len(group.intro) > 30) err(gw, 'intro 必填且不超过 30 个字');
    if (!Array.isArray(group.sentences) || group.sentences.length !== 5) err(gw, `应有 5 句，实际 ${group.sentences ? group.sentences.length : 0} 句`);
    for (const s of group.sentences || []) {
      n++;
      total++;
      const w = `${file} ${s.id}`;
      const expect = `${scene.id}-${String(n).padStart(2, '0')}`;
      if (s.id !== expect) err(w, `编号应为 ${expect}`);
      if (s.type === 'say') { say++; sceneSay++; }
      else if (s.type === 'hear') { hear++; sceneHear++; }
      else err(w, `type 应为 say 或 hear`);
      if (s.type === 'hear' && !s.who) err(w, 'hear 句必须有 who');
      if (s.type === 'say' && s.who) err(w, 'say 句不要写 who');
      const ok = checkEn(`${w} en`, s.en);
      if (ok) {
        const key = norm(s.en);
        if (seen.has(key)) err(w, `和 ${seen.get(key)} 是同一句`);
        seen.set(key, s.id);
        if (s.type === 'say' && words(s.en) > 22) warn(w, `say 句偏长（${words(s.en)} 个单词）`);
      }
      if (!s.zh || !CJK.test(s.zh)) err(w, '缺中文翻译');
      if (!Array.isArray(s.words) || s.words.length < 1 || s.words.length > 4) err(w, 'words（重点表达）应有 1–4 项');
      else if (ok) {
        const lower = s.en.toLowerCase();
        let from = 0;
        for (const item of s.words) {
          if (!Array.isArray(item) || item.length !== 2) { err(w, 'words 每项应是 [英语, 解释]'); continue; }
          const [we, wz] = item;
          if (!checkEn(`${w} words`, we)) continue;
          const at = lower.indexOf(we.toLowerCase(), from);
          if (at < 0) err(w, `重点表达「${we}」不在句子里，或顺序不对`);
          else from = at + we.length;
          if (!wz || !CJK.test(wz)) err(w, `重点表达「${we}」缺中文解释`);
          else if (len(wz) > 40) warn(w, `重点表达解释偏长：${wz}`);
        }
      }
      if (!Array.isArray(s.grammar) || s.grammar.length > 3) err(w, 'grammar 应是 0–3 个 id');
      else for (const g of s.grammar) if (!localGrammar.has(g)) err(w, `不认识的语法点 ${g}`);
      const alts = [];
      if (s.alt !== undefined) {
        if (s.type !== 'say') err(w, 'alt 只用于 say 句');
        if (!Array.isArray(s.alt) || s.alt.length > 2) err(w, 'alt 应是 0–2 项');
        else for (const a of s.alt) {
          if (!a || typeof a !== 'object') { err(w, 'alt 每项应是 {"en": …, "note": …}'); continue; }
          if (checkEn(`${w} alt`, a.en)) {
            if (ok && norm(a.en) === norm(s.en)) err(w, 'alt 和原句相同');
            alts.push(norm(a.en));
          }
          if (!a.note || !CJK.test(a.note)) err(w, `alt「${a.en}」缺中文说明`);
          else if (len(a.note) > 50) err(w, `alt「${a.en}」的说明超过 50 个字`);
        }
      }
      if (s.chinglish !== undefined) {
        if (s.type !== 'say') err(w, 'chinglish 只用于 say 句');
        if (!Array.isArray(s.chinglish) || s.chinglish.length > 2) err(w, 'chinglish 应是 0–2 项');
        else {
          if (s.chinglish.length) withChinglish++;
          for (const c of s.chinglish) {
            if (!c || typeof c !== 'object') { err(w, 'chinglish 每项应是 {"bad": …, "why": …}'); continue; }
            if (checkEn(`${w} chinglish`, c.bad) && ok) {
              if (norm(c.bad) === norm(s.en) || alts.includes(norm(c.bad))) err(w, `“别这么说”和正确说法相同：${c.bad}`);
            }
            if (!c.why || !CJK.test(c.why)) err(w, `“别这么说”缺中文原因：${c.bad}`);
            else if (len(c.why) > 60) err(w, `“别这么说”的原因超过 60 个字`);
          }
        }
      }
      if (s.note !== undefined && (!s.note || len(s.note) > 60)) err(w, 'note 为空或超过 60 个字');
      if (s.sound !== undefined && (!s.sound || len(s.sound) > 40)) err(w, 'sound 为空或超过 40 个字');
      for (const k of Object.keys(s)) {
        if (!['id', 'type', 'who', 'en', 'zh', 'words', 'grammar', 'chinglish', 'alt', 'note', 'sound'].includes(k)) err(w, `多余的字段 ${k}`);
      }
    }
  }
  if (n === 30) {
    if (sceneSay < 15) err(file, `say 句太少（${sceneSay}）`);
    if (sceneHear < 4) err(file, `hear 句太少（${sceneHear}）`);
    if (withChinglish < Math.ceil(sceneSay * 0.7)) warn(file, `带“别这么说”的 say 句不到七成（${withChinglish} / ${sceneSay}）`);
  }
  console.log(`${file}  ${n} 句（say ${sceneSay} / hear ${sceneHear}，别这么说 ${withChinglish}）`);
}
for (const x of warns) console.log('提醒  ' + x);
for (const x of errors) console.log('错误  ' + x);
console.log(`\n共 ${total} 句（say ${say} / hear ${hear}），${errors.length} 个错误，${warns.length} 个提醒`);
process.exit(errors.length ? 1 : 0);
