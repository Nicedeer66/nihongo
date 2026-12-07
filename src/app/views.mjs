// 练习以外的页面：今日、句库、场景、句子、我的进度、生词本、语法本、设置、登录。
import { course, LANG } from './course.mjs';
import { h, ja, prose, icon, button, rubyNodes } from './dom.mjs';
import { scenes, sceneById, sentenceById, grammar, grammarById, sentencesWithGrammar } from './data.mjs';
import { getState, update, card, today, exportJson, importJson, sync, hasRemote } from './store.mjs';
import { dueList, nextNewGroup, todayCount, sceneProgress, startDaily, startTest, overview, weakness, getSession, endSession } from './session.mjs';
import { streak, isMastered, markEasy, unmarkEasy, recallChance } from '../shared/srs.mjs';
import { typeName } from '../shared/grading.mjs';
import { plain } from '../shared/ruby.mjs';
import { sentenceNode, wordList, flagButton, grammarSheet, altBlock, chinglishBlock, notes, shadow } from './practice.mjs';
import { canGoBack } from './nav.mjs';
import { play, audioAvailable } from './audio.mjs';
import { MODE, login, logout, saveFile } from './platform.mjs';

function tabbar(active) {
  const tabs = [['today', '今日', icon.today], ['library', '句库', icon.book], ['me', '我的', icon.me]];
  return h('nav', { class: 'tabbar', 'aria-label': '主导航' }, tabs.map(([id, name, ic]) =>
    h('a', { href: '#' + id, class: 'tab' + (id === active ? ' on' : ''), 'aria-current': id === active ? 'page' : null }, ic(), h('span', null, name))));
}

function page(active, ...kids) {
  return h('div', { class: 'page' + (active ? ' with-tabs' : '') }, kids, active && tabbar(active));
}

// 返回按钮回到上一页；直接打开这一页、没有上一页时，回到 href 指定的上级页面
function backBar(href, title) {
  const back = e => {
    if (!canGoBack()) return;
    e.preventDefault();
    history.back();
  };
  return h('div', { class: 'topbar' },
    h('a', { href, class: 'icon-btn', 'aria-label': '返回', onClick: back }, icon.back()),
    h('div', { class: 'topbar-title' }, title || ''),
    h('div', { class: 'count' }));
}

function progressBar(done, total, label) {
  return h('div', { class: 'progress', role: 'img', 'aria-label': label },
    h('span', { style: { width: total ? `${Math.round((done / total) * 100)}%` : '0%' } }));
}

function syncLine() {
  if (!hasRemote()) {
    return MODE === 'static' ? h('p', { class: 'sync' }, '学习记录只存在这台设备上') : null;
  }
  const text = { ok: '学习记录已同步', pending: '正在同步…', offline: '暂时连不上，记录先存在这台设备上', local: '正在连接…' }[sync.status];
  return h('p', { class: 'sync' }, text);
}

function minutes(n) {
  return `约 ${Math.max(1, Math.round(n))} 分钟`;
}

// —— 今日 ——
export function todayView(ctx) {
  const st = getState();
  const now = new Date();
  const week = '日一二三四五六'[now.getDay()];
  const days = streak(st.days, today());
  const due = dueList();
  const reviewN = Math.min(due.length, st.settings.reviewCap);
  const group = nextNewGroup();
  const learnedToday = todayCount().new;
  const newDone = learnedToday >= st.settings.newPerDay;
  const start = opts => { if (startDaily(opts)) ctx.go('#practice', true); };

  const rows = [];
  rows.push(h('div', { class: 'task-row' },
    h('div', null,
      h('div', { class: 'task-title' }, reviewN ? `复习 ${reviewN} 句` : '没有到期的复习'),
      h('div', { class: 'sub' }, reviewN ? `到期的旧句子，看中文写${course.langName}` : '学过的句子会按时回来考你')),
    reviewN ? h('div', { class: 'sub' }, minutes(reviewN * 0.5)) : null));
  if (group) {
    rows.push(h('div', { class: 'divider' }));
    rows.push(h('div', { class: 'task-row' },
      h('div', null,
        h('div', { class: 'task-title' }, newDone ? `今天已经新学 ${learnedToday} 句` : `新句 ${group.sids.length} 句`),
        h('div', { class: 'sub' }, `${group.scene.title} · ${group.group.title}`)),
      newDone ? null : h('div', { class: 'sub' }, minutes(group.sids.length))));
  }

  let primary = null, secondary = null, message = null;
  if (reviewN && group && !newDone) {
    primary = button('btn-primary', '开始', () => start({}));
    secondary = button('btn-quiet center', '今天只复习，不学新的', () => start({ reviewsOnly: true }));
  } else if (reviewN) {
    primary = button('btn-primary', '开始复习', () => start({ reviewsOnly: true }));
    if (group) secondary = button('btn-quiet center', '再学一组新句', () => start({ newOnly: true }));
  } else if (group && !newDone) {
    primary = button('btn-primary', '开始', () => start({ newOnly: true }));
  } else if (group) {
    message = h('p', { class: 'done-msg' }, '今天的练习做完了。');
    secondary = button('btn-outline', '再来一组新句', () => start({ newOnly: true }));
  } else {
    message = h('p', { class: 'done-msg' }, '全部句子都学过了，今天没有到期的复习。');
  }

  // 上次没做完的练习（比如中途切到别的应用，手机把页面清掉了）
  const left = getSession();
  const resume = left && !left.done && h('div', { class: 'card task-card resume-card' },
    h('div', { class: 'task-row' },
      h('div', null,
        h('div', { class: 'task-title' }, '上次的练习还没做完'),
        h('div', { class: 'sub' }, `${left.kind === 'test' ? `直接考 · ${left.title} · ` : ''}做到第 ${left.i + 1} 项，共 ${left.queue.length} 项`))),
    button('btn-primary', '接着做', () => ctx.go('#practice', true)),
    button('btn-quiet center', '不做了', () => { endSession(); ctx.go('#today', true); }));
  // 有没做完的练习时，“开始”按钮退一步，免得两个一样醒目
  if (resume && primary) primary.classList.replace('btn-primary', 'btn-outline');

  const shown = [];
  const started = scenes.filter(s => { const p = sceneProgress(s); return p.learned > 0 && p.learned < p.total; });
  const fresh = scenes.filter(s => sceneProgress(s).learned === 0);
  for (const s of [...started, ...fresh]) if (shown.length < 3) shown.push(s);

  return page('today',
    h('div', { class: 'head-row' },
      h('div', { class: 'sub' }, `${now.getMonth() + 1}月${now.getDate()}日 周${week}`),
      days > 0 && h('div', { class: 'streak' }, h('span', { class: 'spot' }), `连续 ${days} 天`)),
    h('h1', { class: 'h1' }, '今天的练习'),
    resume,
    h('div', { class: 'card task-card' }, rows, message, primary, secondary),
    due.length > reviewN && h('p', { class: 'sub pad' }, `另有 ${due.length - reviewN} 句到期的留到明天，免得一次太多。`),
    h('div', { class: 'section-head' }, h('div', { class: 'label' }, '场景'), h('a', { href: '#library', class: 'link' }, '全部场景')),
    h('div', { class: 'list' }, shown.map(s => sceneRow(ctx, s))),
    syncLine());
}

function sceneRow(ctx, scene) {
  const p = sceneProgress(scene);
  const left = h('a', { href: '#scene-' + scene.id, class: 'scene-main' },
    h('div', { class: 'scene-top' }, h('div', { class: 'scene-title' }, scene.title),
      h('div', { class: 'sub' }, p.learned ? `${p.learned} / ${p.total} 句` : `还没开始 · ${p.total} 句`)),
    p.learned > 0 && progressBar(p.learned, p.total, `已学 ${p.learned} 句，共 ${p.total} 句`));
  const test = p.learned === 0
    ? button('btn-outline small', '直接考', () => { if (startTest(scene.id)) ctx.go('#practice', true); })
    : null;
  return h('div', { class: 'scene-row' }, left, test);
}

// —— 句库 ——
export function libraryView(ctx) {
  return page('library',
    h('div', { class: 'head-row' }, h('h1', { class: 'h1' }, '句库')),
    h('p', { class: 'sub pad' }, '有基础的场景可以点“直接考”：答对的直接算学过，答错的才需要学。'),
    h('div', { class: 'list' }, scenes.map(s => sceneRow(ctx, s))));
}

function statusDot(c) {
  const cls = !c.learned ? '' : isMastered(c) ? ' done' : ' now';
  const label = !c.learned ? '还没学' : c.easy ? '太简单，已跳过' : isMastered(c) ? '已掌握' : '正在学';
  return h('span', { class: 'dot' + cls, role: 'img', 'aria-label': label });
}

export function sceneView(ctx, id) {
  const scene = sceneById.get(id);
  if (!scene) return libraryView(ctx);
  const p = sceneProgress(scene);
  const left = p.total - p.learned;
  return page(null,
    backBar('#library', ''),
    h('h1', { class: 'h1' }, scene.title),
    h('p', { class: 'sub' }, `学过 ${p.learned} 句，其中已掌握 ${p.mastered} 句，共 ${p.total} 句`),
    progressBar(p.learned, p.total, `已学 ${p.learned} 句，共 ${p.total} 句`),
    left > 0 && h('div', { class: 'actions pad' },
      button('btn-outline grow', '直接考', () => { if (startTest(scene.id)) ctx.go('#practice', true); }),
      button('btn-primary grow', '学这个场景', () => { if (startDaily({ newOnly: true, sceneId: scene.id })) ctx.go('#practice', true); })),
    scene.groups.map(group => h('div', { class: 'block' },
      h('div', { class: 'group-title' }, group.title),
      h('p', { class: 'sub' }, group.intro),
      h('div', { class: 'list tight' }, group.sentences.map(s => h('a', { href: '#sentence-' + s.id, class: 'sentence-row' },
        statusDot(card(s.id)),
        h('div', { class: 'sentence-main' },
          h('p', { class: 'ja ja-small', lang: LANG }, rubyNodes(s.ja)),
          h('p', { class: 'sub' }, s.type === 'hear' ? `${s.who}：${s.zh}` : s.zh)),
        icon.right()))))));
}

export function sentenceView(ctx, id) {
  const s = sentenceById.get(id);
  if (!s) return libraryView(ctx);
  const c = card(s.id);
  const scene = sceneById.get(s.scene);
  const rate = getState().settings.rate;
  const chance = recallChance(c, today());
  const status = !c.learned ? '还没学' : c.easy ? '太简单，已跳过'
    : `${isMastered(c) ? '已掌握' : '正在学'}，下次复习 ${c.due}${chance != null ? `，现在记得的把握约 ${Math.round(chance * 100)}%` : ''}`;
  return page(null,
    backBar('#scene-' + s.scene, scene.title),
    h('div', { class: 'meta' }, s.type === 'say' ? '要会说' : `只要听懂 · ${s.who}说的话`, '　', status),
    h('div', { class: 'panel sentence-panel' },
      sentenceNode(s, { cls: 'ja-hero' }),
      audioAvailable(s) && h('div', { class: 'play-col' },
        h('button', { type: 'button', class: 'play', 'aria-label': '播放这句话', onClick: () => play(s, { rate }) }, icon.play(24)),
        button('btn-quiet small', '慢速', () => play(s, { slow: true, rate })))),
    h('div', { class: 'block' }, h('div', { class: 'label' }, '意思'), h('p', { class: 'zh-mid' }, s.zh)),
    h('div', { class: 'block' }, h('div', { class: 'label' }, course.wordsLabel), wordList(s)),
    s.grammar.length > 0 && h('div', { class: 'grammar-rows' }, s.grammar.map(gid => {
      const g = grammarById.get(gid);
      return g && h('button', { type: 'button', class: 'row-link', onClick: () => ctx.sheet(grammarSheet(gid, true)) },
        h('span', { class: 'row-main' }, h('span', { class: 'tag' }, '语法'), h('span', { lang: LANG, class: 'ja' }, rubyNodes(g.title))), icon.right());
    })),
    chinglishBlock(s),
    altBlock(s),
    notes(s),
    shadow(s),
    easyButton(s),
    flagButton(s));
}

// 句子详情页上的“太简单，跳过”和“恢复复习”
function easyButton(s) {
  const c = card(s.id);
  return h('button', {
    type: 'button', class: 'flag easy-toggle',
    onClick: () => update(state => {
      state.cards[s.id] = c.easy ? unmarkEasy(state.cards[s.id], today()) : markEasy(state.cards[s.id]);
    }),
  }, c.easy ? '这句已跳过，恢复复习' : '这句太简单，跳过');
}

// —— 我的进度 ——
export function meView() {
  const st = getState();
  const o = overview();
  const weak = weakness(30);
  const max = weak.length ? weak[0][1] : 0;
  const vocabCount = Object.values(st.vocab).filter(v => !v.del).length;
  const grammarCount = encounteredGrammar().length;
  const flagCount = Object.values(st.flags).filter(f => !f.del).length;
  const easyCount = Object.entries(st.cards).filter(([sid, c]) => c.easy && sentenceById.has(sid)).length;
  return page('me',
    h('div', { class: 'head-row' }, h('h1', { class: 'h1' }, '我的进度')),
    h('div', { class: 'tiles' },
      h('div', { class: 'tile' }, h('div', { class: 'tile-n' }, String(o.mastered)), h('div', { class: 'label' }, '已掌握的句子')),
      h('div', { class: 'tile' }, h('div', { class: 'tile-n' }, String(o.learning)), h('div', { class: 'label' }, '正在学的句子')),
      h('div', { class: 'tile' }, h('div', { class: 'tile-n' }, String(streak(st.days, today()))), h('div', { class: 'label' }, '连续天数'))),
    h('div', { class: 'card' },
      h('div', { class: 'panel-head' }, h('div', { class: 'card-title' }, '最常出错的地方'), h('div', { class: 'label' }, '近 30 天 · 次数')),
      weak.length
        ? h('div', { class: 'bars', role: 'img', 'aria-label': '近 30 天出错次数：' + weak.map(([t, n]) => `${typeName(t, course.errorTypes)} ${n}`).join('，') },
          weak.map(([t, n]) => h('div', { class: 'bar-row' },
            h('div', { class: 'bar-name' }, typeName(t, course.errorTypes)),
            h('div', { class: 'bar-track' }, h('span', { style: { width: `${Math.max(4, Math.round((n / max) * 100))}%` } })),
            h('div', { class: 'bar-n' }, String(n)))))
        : h('p', { class: 'sub' }, '还没有数据。回翻几句之后，这里会显示你最常错在哪一类。')),
    h('div', { class: 'card links' },
      h('a', { href: '#vocab', class: 'row-link' }, h('span', { class: 'row-title' }, '生词本'), h('span', { class: 'row-side' }, `${vocabCount} 个词`, icon.right())),
      h('a', { href: '#grammar', class: 'row-link' }, h('span', { class: 'row-title' }, '语法本'), h('span', { class: 'row-side' }, `${grammarCount} 个语法点`, icon.right())),
      h('a', { href: '#flags', class: 'row-link' }, h('span', { class: 'row-title' }, '有问题的句子'), h('span', { class: 'row-side' }, `${flagCount} 句`, icon.right())),
      h('a', { href: '#easy', class: 'row-link' }, h('span', { class: 'row-title' }, '跳过的句子'), h('span', { class: 'row-side' }, `${easyCount} 句`, icon.right())),
      h('a', { href: '#prefs', class: 'row-link' }, h('span', { class: 'row-title' }, '设置和备份'), h('span', { class: 'row-side' }, icon.right()))),
    h('p', { class: 'sub pad' }, `句库共 ${o.total} 句，已经学过 ${o.learned} 句。`),
    syncLine());
}

// —— 生词本 ——
export function vocabView() {
  const st = getState();
  const list = Object.entries(st.vocab).filter(([, v]) => !v.del).sort((a, b) => b[1].t - a[1].t);
  return page(null,
    backBar('#me', '生词本'),
    list.length === 0 && h('p', { class: 'sub pad' }, '还没有生词。学新句时点词右边的星号可以收进来；AI 批改出用词错误时，正确的词也会自动收进来。'),
    h('div', { class: 'list' }, list.map(([key, v]) => {
      const s = sentenceById.get(v.sid);
      return h('div', { class: 'vocab-row' },
        h('div', { class: 'sentence-main' },
          h('p', { class: 'ja ja-mid', lang: LANG }, rubyNodes(v.ja)),
          h('p', { class: 'sub' }, prose(v.zh)),
          s && h('a', { href: '#sentence-' + s.id, class: 'link small' }, h('span', { lang: LANG, class: 'ja' }, plain(s.ja)))),
        h('button', { type: 'button', class: 'icon-btn', 'aria-label': '从生词本移除',
          onClick: () => update(state => { state.vocab[key] = { ...state.vocab[key], del: true, u: Date.now() }; }) }, icon.close(16)));
    })));
}

// —— 标记有问题的句子 ——
export function flagsView() {
  const st = getState();
  const list = Object.entries(st.flags).filter(([sid, f]) => !f.del && sentenceById.has(sid)).sort((a, b) => b[1].t - a[1].t);
  return page(null,
    backBar('#me', '有问题的句子'),
    h('p', { class: 'sub pad' }, list.length
      ? '这些是你标记过的句子。想修改时，把句子前面的编号发给 Claude 就行。'
      : course.flagHint + '，点“这句好像有问题？标记一下”，它就会列在这里。'),
    h('div', { class: 'list' }, list.map(([sid]) => {
      const s = sentenceById.get(sid);
      return h('div', { class: 'vocab-row' },
        h('a', { href: '#sentence-' + sid, class: 'sentence-main' },
          h('p', { class: 'label' }, sid),
          h('p', { class: 'ja ja-small', lang: LANG }, rubyNodes(s.ja)),
          h('p', { class: 'sub' }, s.zh)),
        h('button', { type: 'button', class: 'icon-btn', 'aria-label': '取消标记',
          onClick: () => update(state => { state.flags[sid] = { ...state.flags[sid], del: true, u: Date.now() }; }) }, icon.close(16)));
    })));
}

// —— 跳过的句子 ——
export function easyView() {
  const st = getState();
  const list = Object.entries(st.cards).filter(([sid, c]) => c.easy && sentenceById.has(sid)).sort((a, b) => b[1].u - a[1].u);
  return page(null,
    backBar('#me', '跳过的句子'),
    h('p', { class: 'sub pad' }, list.length
      ? '这些是你觉得太简单、选择跳过的句子，它们不再出现在复习里。点“恢复”会从明天起重新复习。'
      : '练习时觉得某句已经完全掌握，点右上角的“太简单，跳过”，它就会列在这里，以后不再复习。'),
    h('div', { class: 'list' }, list.map(([sid]) => {
      const s = sentenceById.get(sid);
      return h('div', { class: 'vocab-row' },
        h('a', { href: '#sentence-' + sid, class: 'sentence-main' },
          h('p', { class: 'ja ja-small', lang: LANG }, rubyNodes(s.ja)),
          h('p', { class: 'sub' }, s.zh)),
        button('btn-outline small', '恢复', () => update(state => { state.cards[sid] = unmarkEasy(state.cards[sid], today()); })));
    })));
}

// —— 语法本 ——
// 只列学过的句子里出现过的语法点，答错多的排前面。
function encounteredGrammar() {
  const st = getState();
  const wrong = {};
  for (const e of st.events) {
    if (e.verdict === 'ok') continue;
    const s = sentenceById.get(e.sid);
    if (s) for (const gid of s.grammar) wrong[gid] = (wrong[gid] || 0) + 1;
  }
  const out = [];
  for (const g of grammar) {
    const all = sentencesWithGrammar(g.id);
    const learned = all.filter(s => card(s.id).learned);
    if (learned.length) out.push({ g, learned: learned.length, wrong: wrong[g.id] || 0 });
  }
  return out.sort((a, b) => b.wrong - a.wrong || b.learned - a.learned);
}

export function grammarView(ctx, id) {
  if (id && grammarById.has(id)) return grammarDetail(id);
  const list = encounteredGrammar();
  return page(null,
    backBar('#me', '语法本'),
    list.length === 0 && h('p', { class: 'sub pad' }, '学过的句子里出现过的语法点会列在这里，答错多的排在前面。'),
    h('div', { class: 'card links' }, list.map(({ g, learned, wrong }) =>
      h('a', { href: '#grammar-' + g.id, class: 'row-link' },
        h('span', { class: 'row-title ja', lang: LANG }, rubyNodes(g.title)),
        h('span', { class: 'row-side' }, wrong ? `相关句子答错 ${wrong} 次` : `${learned} 句`, icon.right())))));
}

function grammarDetail(id) {
  const g = grammarById.get(id);
  const all = sentencesWithGrammar(id);
  const learned = all.filter(s => card(s.id).learned);
  const shown = (learned.length ? learned : all).slice(0, 12);
  return page(null,
    backBar('#grammar', '语法本'),
    h('h1', { class: 'h1 ja', lang: LANG }, rubyNodes(g.title)),
    h('p', { class: 'explain big' }, prose(g.explain)),
    h('div', { class: 'block' },
      h('div', { class: 'label' }, learned.length ? '你学过的例句' : '例句'),
      h('div', { class: 'list tight' }, shown.map(s => h('a', { href: '#sentence-' + s.id, class: 'sentence-row' },
        h('div', { class: 'sentence-main' }, h('p', { class: 'ja ja-small', lang: LANG }, rubyNodes(s.ja)), h('p', { class: 'sub' }, s.zh)),
        icon.right())))));
}

// —— 设置 ——
function segmented(label, options, value, onPick, hint) {
  return h('div', { class: 'setting' },
    h('div', { class: 'setting-label' }, label),
    h('div', { class: 'seg', role: 'group', 'aria-label': label }, options.map(([v, name]) =>
      h('button', { type: 'button', class: 'seg-btn' + (v === value ? ' on' : ''), 'aria-pressed': v === value ? 'true' : 'false', onClick: () => onPick(v) }, name))),
    hint && h('p', { class: 'sub setting-hint' }, hint));
}

const RETENTION_HINT = {
  0.85: '复习时大约八成五的句子还记得。复习的次数最少，偶尔会忘。',
  0.9: '复习时大约九成的句子还记得。大多数人用这个。',
  0.95: '复习时大约九成五的句子还记得。复习明显更勤，适合快要出发前冲刺。',
};

export function settingsView(ctx) {
  const st = getState().settings;
  const set = (key, v) => update(state => { state.settings[key] = v; state.settings.u = Date.now(); });
  const msg = h('p', { class: 'sub', role: 'status' });
  const file = h('input', {
    type: 'file', accept: 'application/json,.json', class: 'hidden-file', id: 'import-file',
    onChange: async e => {
      const f = e.target.files && e.target.files[0];
      if (!f) return;
      try {
        const n = importJson(await f.text());
        ctx.toast(`已导入，文件里有 ${n} 句的学习记录`);
      } catch {
        ctx.toast('这个文件读不了，请选之前导出的 .json 文件');
      }
    },
  });
  return page(null,
    backBar('#me', '设置和备份'),
    h('div', { class: 'card' },
      segmented('每天学几句新的', [[5, '5 句'], [10, '10 句'], [15, '15 句']], st.newPerDay, v => set('newPerDay', v)),
      segmented('每天最多复习', [[10, '10 句'], [20, '20 句'], [40, '40 句']], st.reviewCap, v => set('reviewCap', v)),
      segmented('复习安排', [[0.85, '少复习'], [0.9, '标准'], [0.95, '记得更牢']], st.retention, v => set('retention', v), RETENTION_HINT[st.retention]),
      segmented('朗读速度', [[0.85, '稍慢'], [1, '正常']], st.rate, v => set('rate', v)),
      segmented('外观', [['auto', '跟随系统'], ['light', '浅色'], ['dark', '深色']], st.look, v => set('look', v))),
    h('div', { class: 'card' },
      h('div', { class: 'card-title' }, '备份'),
      h('p', { class: 'sub' }, '学习记录可以导出成一个文件保存，也可以从文件导入。导入不会覆盖现有记录，每句话保留较新的那份。'),
      h('div', { class: 'actions' },
        button('btn-outline grow', '导出学习记录', async () => {
          const ok = await saveFile(`${course.fileName}-${today()}.json`, exportJson());
          ctx.toast(ok ? '已导出' : '没有导出');
        }),
        h('label', { for: 'import-file', class: 'btn-outline grow as-btn' }, '从文件导入'), file),
      msg),
    MODE === 'server' && h('div', { class: 'card' },
      button('btn-outline', '退出登录', async () => { await logout(); location.reload(); })),
    syncLine());
}

// —— 登录（只在正式部署时用） ——
export function loginView(ctx, onDone) {
  const err = h('p', { class: 'sub err-text', role: 'alert' });
  const input = h('input', { type: 'password', id: 'pass', class: 'text-input', autocomplete: 'current-password' });
  const submit = async e => {
    e.preventDefault();
    btn.disabled = true;
    const problem = await login(input.value);
    btn.disabled = false;
    if (problem) err.textContent = problem;
    else onDone();
  };
  const btn = h('button', { type: 'submit', class: 'btn-primary' }, '进入');
  return h('div', { class: 'page login' },
    h('h1', { class: 'h1' }, course.title),
    h('form', { class: 'card', onSubmit: submit },
      h('label', { for: 'pass', class: 'label' }, '口令'),
      input, err, btn));
}
