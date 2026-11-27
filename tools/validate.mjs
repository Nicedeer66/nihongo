// 检查 content/ 下的句子文件是否符合 content/SPEC.md。
// 用法：node tools/validate.mjs            检查全部
//       node tools/validate.mjs 06         只检查文件名以 06 开头的场景
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { plain, kana, checkMarkup, hasBareKanji, jaSegments } from '../src/shared/ruby.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const sceneDir = join(root, 'content', 'scenes');
const only = process.argv[2];

const errors = [];
const warns = [];
const err = (where, msg) => errors.push(`${where}: ${msg}`);
const warn = (where, msg) => warns.push(`${where}: ${msg}`);

const grammar = JSON.parse(readFileSync(join(root, 'content', 'grammar.json'), 'utf8'));
const grammarIds = new Set();
for (const g of grammar) {
  if (grammarIds.has(g.id)) err('grammar.json', `重复的 id ${g.id}`);
  grammarIds.add(g.id);
  if (!g.title || !g.explain) err('grammar.json', `${g.id} 缺 title 或 explain`);
  checkProse('grammar.json ' + g.id, g.explain);
}

// 中文说明里的「」视为日语，检查其中的注音标记。
function checkProse(where, text) {
  for (const seg of jaSegments(text)) {
    if (!seg.ja) {
      if (/[{}|]/.test(seg.text)) err(where, `「」外出现了注音标记：${seg.text}`);
      continue;
    }
    const m = checkMarkup(seg.text);
    if (m) err(where, `「${seg.text}」${m}`);
    else if (hasBareKanji(seg.text)) err(where, `「${seg.text}」里有没注音的汉字或数字`);
  }
}

function checkJa(where, text) {
  if (typeof text !== 'string' || !text) return err(where, '为空'), false;
  const m = checkMarkup(text);
  if (m) return err(where, `${text} ${m}`), false;
  if (hasBareKanji(text)) return err(where, `${text} 里有没注音的汉字或数字`), false;
  if (/[a-zA-Z?!,.]/.test(plain(text).replace(/[A-Za-z]{2,}/g, ''))) warn(where, `${text} 含半角标点或单个拉丁字母`);
  return true;
}

const files = readdirSync(sceneDir).filter(f => f.endsWith('.json')).sort();
const seenIds = new Set();
const seenJa = new Map();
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
  if (scene.id !== `s${num}`) err(file, `id 应为 s${num}，实际是 ${scene.id}`);
  if (!scene.title) err(file, '缺 title');
  if (![1, 2, 3].includes(scene.stage)) err(file, 'stage 应为 1、2 或 3');
  const localGrammar = new Set(grammarIds);
  for (const g of scene.newGrammar || []) {
    if (!/^[a-z][a-z0-9-]*$/.test(g.id || '')) err(file, `newGrammar 的 id 不合法：${g.id}`);
    if (!g.title || !g.explain) err(file, `newGrammar ${g.id} 缺 title 或 explain`);
    else checkProse(`${file} newGrammar ${g.id}`, g.explain);
    localGrammar.add(g.id);
  }
  if (!Array.isArray(scene.groups) || scene.groups.length !== 6) {
    err(file, `应有 6 组，实际 ${scene.groups ? scene.groups.length : 0} 组`);
  }
  let n = 0, sceneSay = 0, sceneHear = 0, notes = 0;
  for (const [gi, group] of (scene.groups || []).entries()) {
    const gw = `${file} 第${gi + 1}组`;
    if (!group.title || [...group.title].length > 8) err(gw, 'title 应为 2–8 个字');
    if (!group.intro || [...group.intro].length > 30) err(gw, 'intro 必填且不超过 30 个字');
    if (!Array.isArray(group.sentences) || group.sentences.length !== 5) {
      err(gw, `应有 5 句，实际 ${group.sentences ? group.sentences.length : 0} 句`);
    }
    for (const s of group.sentences || []) {
      n++;
      total++;
      const w = `${file} ${s.id}`;
      const expect = `${scene.id}-${String(n).padStart(2, '0')}`;
      if (s.id !== expect) err(w, `编号应为 ${expect}`);
      if (seenIds.has(s.id)) err(w, '编号重复');
      seenIds.add(s.id);
      if (s.type === 'say') { say++; sceneSay++; }
      else if (s.type === 'hear') { hear++; sceneHear++; }
      else err(w, `type 应为 say 或 hear，实际是 ${s.type}`);
      if (s.type === 'hear' && !s.who) err(w, 'hear 句必须有 who');
      if (s.type === 'say' && s.who) err(w, 'say 句不要写 who');
      const ok = checkJa(`${w} ja`, s.ja);
      if (!s.zh) err(w, '缺 zh');
      else if (/[぀-ヿ]/.test(s.zh)) err(w, `zh 里有假名：${s.zh}`);
      if (ok) {
        const p = plain(s.ja);
        if (seenJa.has(p)) err(w, `和 ${seenJa.get(p)} 是同一句：${p}`);
        seenJa.set(p, s.id);
        if (s.type === 'say' && [...kana(s.ja)].length > 32) warn(w, `say 句偏长（${[...kana(s.ja)].length} 个假名）`);
        if (!/[。？]$/.test(p)) warn(w, `句尾没有句号：${p}`);
      }
      if (!Array.isArray(s.words) || s.words.length < 1 || s.words.length > 6) {
        err(w, 'words 应有 1–6 项');
      } else if (ok) {
        const p = plain(s.ja);
        let from = 0;
        for (const item of s.words) {
          if (!Array.isArray(item) || item.length !== 2) { err(w, 'words 每项应是 [日语, 解释]'); continue; }
          const [wj, wz] = item;
          if (!checkJa(`${w} words`, wj)) continue;
          const at = p.indexOf(plain(wj), from);
          if (at < 0) err(w, `words 里的「${plain(wj)}」不在句子里，或顺序不对`);
          else from = at + plain(wj).length;
          if (!wz) err(w, `words 里的「${plain(wj)}」缺解释`);
          else {
            checkProse(`${w} words 解释`, wz);
            if ([...wz].length > 40) warn(w, `words 解释偏长：${wz}`);
          }
        }
      }
      if (!Array.isArray(s.grammar) || s.grammar.length > 3) err(w, 'grammar 应是 0–3 个 id');
      else for (const g of s.grammar) if (!localGrammar.has(g)) err(w, `不认识的语法点 ${g}`);
      if (s.alt !== undefined) {
        if (s.type !== 'say') err(w, 'alt 只用于 say 句');
        if (!Array.isArray(s.alt) || s.alt.length > 2) err(w, 'alt 应是 0–2 项');
        else {
          const seen = new Set();
          for (const a of s.alt) {
            if (!a || typeof a !== 'object' || Array.isArray(a)) { err(w, 'alt 每项应是 {"ja": …, "note": …}'); continue; }
            for (const k of Object.keys(a)) if (!['ja', 'note'].includes(k)) err(w, `alt 里多余的字段 ${k}`);
            if (checkJa(`${w} alt`, a.ja) && ok) {
              if (plain(a.ja) === plain(s.ja)) err(w, 'alt 和原句相同');
              if (seen.has(plain(a.ja))) err(w, `alt 重复：${plain(a.ja)}`);
              seen.add(plain(a.ja));
            }
            if (!a.note) err(w, `alt「${plain(a.ja || '')}」缺 note（说明它和原句有什么不同）`);
            else if ([...a.note.replace(/\{([^|}]*)\|[^}]*\}/g, '$1')].length > 50) err(w, `alt「${plain(a.ja)}」的 note 超过 50 个字`);
            else checkProse(`${w} alt note`, a.note);
          }
        }
      }
      if (s.note !== undefined) {
        notes++;
        if (!s.note || [...s.note.replace(/\{([^|}]*)\|[^}]*\}/g, '$1')].length > 60) err(w, 'note 为空或超过 60 个字');
        else checkProse(`${w} note`, s.note);
      }
      for (const k of Object.keys(s)) {
        if (!['id', 'type', 'who', 'ja', 'zh', 'words', 'grammar', 'alt', 'note'].includes(k)) err(w, `多余的字段 ${k}`);
      }
    }
  }
  if (n === 30) {
    if (sceneHear < 4) err(file, `hear 句太少（${sceneHear}）`);
    if (sceneSay < 15) err(file, `say 句太少（${sceneSay}）`);
    if (notes < 15) warn(file, `带 note 的句子不到一半（${notes}）`);
  }
  console.log(`${file}  ${n} 句（say ${sceneSay} / hear ${sceneHear}，note ${notes}）`);
}

for (const w of warns) console.log('提醒  ' + w);
for (const e of errors) console.log('错误  ' + e);
console.log(`\n共 ${total} 句（say ${say} / hear ${hear}），${errors.length} 个错误，${warns.length} 个提醒`);
process.exit(errors.length ? 1 : 0);
