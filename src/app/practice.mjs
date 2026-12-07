// 练习页：学新句（听、读、懂）→ 回翻 → 批改结果 → 小结。
import { h, add, ja, prose, icon, button, rubyNodes } from './dom.mjs';
import { sentenceById, sceneById, grammarById, groupOf } from './data.mjs';
import { getState, update, card, today } from './store.mjs';
import { plain, parse } from '../shared/ruby.mjs';
import { schedule, nextReviewText } from '../shared/srs.mjs';
import { typeName } from '../shared/grading.mjs';
import { course, LANG } from './course.mjs';
import { shadowBlock, stopShadow } from './shadow.mjs';
import { play, stop, audioAvailable } from './audio.mjs';
import { gradeAnswer } from './grade.mjs';
import { getSession, endSession, startDaily, nextNewGroup } from './session.mjs';

const MODE_LABEL = { review: '复习', recall: '回翻', test: '直接考', retry: '再试一次', learn: '学新句' };

const CLOSING = /^[。、，．？！」』）….,?!:;]$/;

// 把句子画成可以点词的样子：words 里列出的词各自是一个按钮，点了显示解释
// marks 是要用强调色标出的片段（去掉注音后的原文），用来在参考句里标出改正的地方。
export function sentenceNode(s, { cls, onWord, activeWord, marks } = {}) {
  const el = h('p', { lang: LANG, class: 'ja ' + (cls || '') });
  const text = plain(s.ja);
  const fixes = [];
  for (const m of marks || []) {
    const at = m ? text.indexOf(m) : -1;
    if (at >= 0) fixes.push({ start: at, end: at + m.length });
  }
  const spans = [];
  let from = 0;
  (s.words || []).forEach(([wj], i) => {
    const w = plain(wj);
    const at = text.indexOf(w, from);
    if (at < 0) return;
    spans[i] = { start: at, end: at + w.length, i };
    from = at + w.length;
  });
  let off = 0;
  let holder = null;
  let holderWord = -1;
  for (const piece of parse(s.ja)) {
    const atoms = piece.r ? [piece] : [...piece.t].map(ch => ({ t: ch }));
    for (const atom of atoms) {
      const span = spans.find(x => x && off >= x.start && off < x.end);
      const wi = span ? span.i : -1;
      // 句号、逗号不单独留在行首：和前面的词放进同一个不换行的盒子
      const last = el.lastChild;
      if (wi < 0 && !atom.r && CLOSING.test(atom.t) && last && last.classList && last.classList.contains('w')) {
        const group = h('span', { class: 'w' });
        el.replaceChild(group, last);
        group.append(last, atom.t);
        holder = null;
        holderWord = -2;
        off += atom.t.length;
        continue;
      }
      if (wi !== holderWord || !holder) {
        holderWord = wi;
        // 一个词放在一个不换行的盒子里，句子换行时就不会把词拆开（太长的词除外，免得撑出屏幕）
        const keep = wi >= 0 && spans[wi] && spans[wi].end - spans[wi].start <= 8 ? 'w' : '';
        holder = wi < 0 ? h('span')
          // 可以点的词用普通的行内文字，不用 <button>：iPhone 把按钮当成一整块，
          // 词组一换行就挤成居中的一坨，后面的标点也会被挤到下一行
          : onWord ? h('span', {
            role: 'button', tabindex: '0', 'aria-pressed': wi === activeWord ? 'true' : 'false',
            class: (keep + ' word' + (wi === activeWord ? ' on' : '')).trim(),
            onClick: () => onWord(wi),
            onKeydown: e => {
              if (e.key !== 'Enter' && e.key !== ' ') return;
              e.preventDefault();
              e.stopPropagation();
              onWord(wi);
            },
          })
            : h('span', { class: keep });
        // 词和词之间明确标出可以换行的位置。iPhone 的浏览器不会在两个不换行的盒子之间自己换行
        if (el.lastChild && course.ruby) el.append(document.createElement('wbr'));
        el.append(holder);
      }
      const node = atom.r ? h('ruby', null, atom.t, h('rt', null, atom.r)) : atom.t;
      const fixed = fixes.some(x => off < x.end && off + atom.t.length > x.start);
      holder.append(fixed ? h('span', { class: 'fix' }, node) : node);
      off += atom.t.length;
    }
  }
  return el;
}

function playButtons(s, big) {
  if (!audioAvailable(s)) return null;
  const rate = getState().settings.rate;
  return h('div', { class: 'play-col' },
    h('button', { type: 'button', class: 'play' + (big ? ' big' : ''), 'aria-label': '播放这句话', onClick: () => play(s, { rate }) }, icon.play(big ? 30 : 24)),
    button('btn-quiet small', '慢速', () => play(s, { slow: true, rate })),
  );
}

// 逐词解释。每个词右边的星号把它加入或移出生词本；onChange 用来在改动后重画。
export function wordList(s, onChange) {
  const vocab = getState().vocab;
  return h('div', { class: 'words' }, s.words.map(([wj, wz]) => {
    const key = plain(wj);
    const saved = !!vocab[key] && !vocab[key].del;
    return h('div', { class: 'word-row' },
      h('div', { class: 'word-text' }, h('div', { class: 'word-ja' }, ja(wj)), h('div', { class: 'word-zh' }, prose(wz))),
      h('button', {
        type: 'button', class: 'star' + (saved ? ' on' : ''), 'aria-label': saved ? '从生词本移除' : '加入生词本', 'aria-pressed': saved ? 'true' : 'false',
        onClick: () => {
          update(state => {
            if (saved) state.vocab[key] = { ...state.vocab[key], del: true, u: Date.now() };
            else state.vocab[key] = { ja: wj, zh: wz, sid: s.id, t: Date.now(), u: Date.now() };
          });
          if (onChange) onChange();
        },
      }, saved ? icon.starFill() : icon.star()),
    );
  }));
}

// “这句有问题”：标记 AI 写的句子里可能有的错误，在“我的”页面集中查看
export function flagButton(s, onChange) {
  const f = getState().flags[s.id];
  const on = !!f && !f.del;
  return h('button', {
    type: 'button', class: 'flag' + (on ? ' on' : ''), 'aria-pressed': on ? 'true' : 'false',
    onClick: () => {
      update(state => {
        state.flags[s.id] = on ? { ...state.flags[s.id], del: true, u: Date.now() } : { t: Date.now(), u: Date.now() };
      });
      if (onChange) onChange();
    },
  }, on ? '已标记这句有问题（再点一下取消）' : '这句好像有问题？标记一下');
}

// 语法说明，从屏幕底部弹出，看完关掉还在原来的页面
export function grammarSheet(id, withLink) {
  const g = grammarById.get(id);
  return h('div', null,
    h('h2', { class: 'h2 ja', lang: LANG }, rubyNodes(g.title)),
    h('p', { class: 'explain' }, prose(g.explain)),
    withLink && h('a', { href: '#grammar-' + id, class: 'link sheet-link' }, '看更多例句'));
}

// 备选说法：每条带一句说明和播放按钮。collapsible 时做成可以折叠的一栏（手机默认收起）。
export function altBlock(s, { collapsible = false, open = false, onToggle } = {}) {
  if (!s.alt || !s.alt.length) return null;
  const rate = getState().settings.rate;
  const items = h('div', { class: 'alt-list' }, s.alt.map((a, i) => {
    const clip = { id: `${s.id}-a${i + 1}`, ja: a.ja };
    return h('div', { class: 'alt-item' },
      h('div', { class: 'alt-line' },
        h('p', { class: 'ja ja-mid', lang: LANG }, rubyNodes(a.ja)),
        audioAvailable(clip) && h('button', { type: 'button', class: 'play small', 'aria-label': '播放这种说法', onClick: () => play(clip, { rate }) }, icon.play(18))),
      a.note && h('p', { class: 'alt-note' }, prose(a.note)));
  }));
  const title = s.alt.length > 1 ? `另外 ${s.alt.length} 种说法` : '另一种说法';
  if (!collapsible) return h('div', { class: 'block' }, h('div', { class: 'label' }, title), items);
  return h('details', { class: 'alt', open, onToggle: e => onToggle && onToggle(e.currentTarget.open) },
    h('summary', null, h('span', null, title), icon.down()), items);
}

// “别这么说”：中国学习者常说、但不地道的版本，和为什么
export function chinglishBlock(s) {
  if (!s.chinglish || !s.chinglish.length) return null;
  return h('div', { class: 'block' }, h('div', { class: 'label' }, '别这么说'),
    h('div', { class: 'bad-list' }, s.chinglish.map(c => h('div', { class: 'bad-item' },
      h('p', { class: 'ja ja-mid bad-text', lang: LANG }, h('span', { class: 'bad-mark', 'aria-hidden': 'true' }, '✕'), c.bad),
      h('p', { class: 'alt-note' }, prose(c.why))))));
}

// 用法和发音提示
export function notes(s) {
  return [
    s.note && h('p', { class: 'note' }, h('strong', null, '用法'), '　', prose(s.note)),
    s.sound && h('p', { class: 'note' }, h('strong', null, '发音'), '　', prose(s.sound)),
  ];
}

// 跟读录音，只有开了这个功能的课程（英语）才有
export function shadow(s) {
  return course.shadowing ? shadowBlock(s) : null;
}

function grammarRows(s, openGrammar) {
  if (!s.grammar.length) return null;
  return h('div', { class: 'grammar-rows' }, s.grammar.map(id => {
    const g = grammarById.get(id);
    if (!g) return null;
    return h('button', { type: 'button', class: 'row-link', onClick: () => openGrammar(id) },
      h('span', { class: 'row-main' }, h('span', { class: 'tag' }, '语法'), h('span', { lang: LANG, class: 'ja' }, rubyNodes(g.title))),
      icon.right());
  }));
}

// 把学习者的答案里出错的片段标出来
function markAnswer(answer, errors) {
  const el = h('p', { lang: LANG, class: 'ja ja-mid answer' });
  const marks = [];
  for (const e of errors || []) {
    if (!e.from) continue;
    let at = answer.indexOf(e.from);
    while (at >= 0 && marks.some(m => at < m.end && at + e.from.length > m.start)) at = answer.indexOf(e.from, at + 1);
    if (at >= 0) marks.push({ start: at, end: at + e.from.length });
  }
  marks.sort((a, b) => a.start - b.start);
  let pos = 0;
  for (const m of marks) {
    if (m.start > pos) el.append(answer.slice(pos, m.start));
    el.append(h('span', { class: 'err' }, answer.slice(m.start, m.end)));
    pos = m.end;
  }
  if (pos < answer.length) el.append(answer.slice(pos));
  return el;
}

export function practiceView(ctx) {
  const session = getSession();
  const root = h('div', { class: 'practice' });
  if (!session) {
    queueMicrotask(() => ctx.go('#today'));
    return root;
  }
  let ui = {};
  let itemKey = '';

  function leave() {
    stop();
    stopShadow();
    endSession();
    ctx.go(session.kind === 'test' ? '#library' : '#today');
  }

  function next() {
    stop();
    stopShadow();
    session.advance();
    ui = {};
    paint();
    window.scrollTo(0, 0);
  }

  function topbar() {
    const total = session.queue.length;
    const n = Math.min(session.i + 1, total);
    const bar = total <= 10
      ? h('div', { class: 'dots', role: 'img', 'aria-label': `第 ${n} 项，共 ${total} 项` },
        session.queue.map((_, i) => h('span', { class: 'dot' + (i < session.i ? ' done' : i === session.i ? ' now' : '') })))
      : h('div', { class: 'bar', role: 'img', 'aria-label': `第 ${n} 项，共 ${total} 项` },
        h('span', { style: { width: `${(session.i / total) * 100}%` } }));
    return h('div', { class: 'topbar' },
      h('button', { type: 'button', class: 'icon-btn', 'aria-label': '退出练习', onClick: leave }, icon.close()),
      bar,
      h('div', { class: 'count' }, `${n} / ${total}`));
  }

  function meta(s, extra) {
    const scene = sceneById.get(s.scene);
    return h('div', { class: 'meta-row' },
      h('div', { class: 'meta' }, `${scene.title} · ${groupOf(s).title}`, extra ? `　${extra}` : ''),
      h('button', { type: 'button', class: 'easy-btn', disabled: !!ui.busy, onClick: skipEasy }, '太简单，跳过'));
  }

  // 这句已经完全掌握：以后不再复习，本次练习里它后面的回翻也一起去掉
  function skipEasy() {
    const done = session.markEasy();
    if (!done) return;
    stop();
    ui = {};
    itemKey = '';
    paint();
    window.scrollTo(0, 0);
    ctx.toast('已跳过，这句以后不再复习', {
      action: '撤销',
      onAction: () => update(state => {
        if (done.before) state.cards[done.sid] = { ...done.before, u: Date.now() };
        else state.cards[done.sid] = { ...state.cards[done.sid], learned: false, easy: false, step: -1, due: '', u: Date.now() };
      }),
    });
  }

  function typeTag(s) {
    return h('span', { class: 'type-tag' + (s.type === 'hear' ? ' hear' : '') }, s.type === 'say' ? '要会说' : '只要听懂');
  }

  // —— 学新句 ——
  function learn(item, s) {
    if (ui.step == null) {
      ui.step = audioAvailable(s) ? 0 : 1;
      ui.word = -1;
      if (ui.step === 0) play(s, { rate: getState().settings.rate });
    }
    const steps = ['听', '读', '懂'];
    const stepper = h('div', { class: 'stepper' }, steps.map((name, i) => h('button', {
      type: 'button', class: 'step' + (i === ui.step ? ' now' : i < ui.step ? ' done' : ''),
      disabled: i === 0 && !audioAvailable(s),
      onClick: () => { ui.step = i; paint(); },
    }, name)));
    const head = h('div', { class: 'learn-head' }, stepper, h('div', { class: 'learn-tags' }, typeTag(s)));
    const body = [topbar(), meta(s), head];
    const first = groupOf(s).sentences[0].id === s.id;
    if (first && groupOf(s).intro) body.push(h('p', { class: 'intro' }, groupOf(s).intro));
    if (s.type === 'hear') body.push(h('div', { class: 'who' }, `${s.who}说：`));

    if (ui.step === 0) {
      body.push(h('div', { class: 'panel listen-panel' },
        h('p', { class: 'hint' }, '先听一遍，猜猜是什么意思'),
        playButtons(s, true)));
      body.push(footer(button('btn-primary', '显示原文', () => { ui.step = 1; paint(); })));
      return body;
    }

    const onWord = wi => { ui.word = ui.word === wi ? -1 : wi; paint(); };
    body.push(h('div', { class: 'panel sentence-panel' },
      sentenceNode(s, { cls: 'ja-hero', onWord, activeWord: ui.word }),
      playButtons(s)));
    if (ui.word >= 0 && s.words[ui.word]) {
      body.push(h('div', { class: 'word-pop' }, ja(s.words[ui.word][0], 'word-ja'), prose(s.words[ui.word][1], 'word-zh')));
    } else if (ui.step === 1) {
      body.push(h('p', { class: 'hint left' }, '点句子里的词可以看意思'));
    }

    if (ui.step === 1) {
      body.push(footer(button('btn-primary', '显示意思', () => { ui.step = 2; ui.word = -1; paint(); })));
      return body;
    }

    body.push(h('div', { class: 'block' }, h('div', { class: 'label' }, '意思'), h('p', { class: 'zh-mid' }, s.zh)));
    body.push(h('div', { class: 'block' }, h('div', { class: 'label' }, course.wordsLabel), wordList(s, paint)));
    body.push(chinglishBlock(s));
    const g = grammarRows(s, id => ctx.sheet(grammarSheet(id)));
    if (g) body.push(g);
    body.push(altBlock(s));
    body.push(notes(s));
    body.push(shadow(s));
    body.push(flagButton(s, paint));
    const label = session.nextStartsRecall ? '学完了，开始回翻' : '下一句';
    body.push(footer(button('btn-primary', label, next)));
    return body;
  }

  // —— 回翻：输入 ——
  function input(item, s) {
    const submit = async () => {
      const text = ui.text ? ui.text.trim() : '';
      if (!text || ui.busy) return;
      ui.busy = true;
      paint();
      const grade = await gradeAnswer(s, text);
      if (getSession() !== session || session.current !== item) return;
      ui = { phase: 'result', answer: text, grade, verdict: grade ? grade.verdict : '', types: [] };
      paint();
      window.scrollTo(0, 0);
      if (audioAvailable(s)) play(s, { rate: getState().settings.rate });
    };
    const giveUp = () => {
      ui = { phase: 'result', answer: '', grade: { verdict: 'skip', by: 'local', errors: [], corrected: '', comment: '' }, verdict: 'skip', types: [] };
      paint();
      if (audioAvailable(s)) play(s, { rate: getState().settings.rate });
    };
    const area = h('textarea', {
      id: 'answer', lang: LANG, class: 'answer-input', rows: '3', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false',
      placeholder: `在这里写${course.langName}`, disabled: ui.busy,
      onInput: e => { ui.text = e.target.value; submitBtn.disabled = !ui.text.trim(); session.saveDraft(itemKey, ui); },
      onKeydown: e => {
        if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
          e.preventDefault();
          submit();
        }
      },
    });
    area.value = ui.text || '';
    const submitBtn = button('btn-primary grow', ui.busy ? '批改中…' : '提交', submit, { disabled: ui.busy || !(ui.text && ui.text.trim()) });
    setTimeout(() => { if (!ui.busy && document.body.contains(area)) area.focus({ preventScroll: true }); }, 30);
    return [
      topbar(),
      meta(s, MODE_LABEL[item.mode]),
      h('div', { class: 'block' }, h('div', { class: 'label' }, `把这句话说成${course.langName}`), h('p', { class: 'zh-big' }, s.zh)),
      h('div', { class: 'block' },
        h('label', { for: 'answer', class: 'label' }, '你的回答'),
        area,
        h('div', { class: 'label' }, course.inputHint)),
      h('div', { class: 'actions' },
        button('btn-quiet', '不会，看答案', giveUp, { disabled: ui.busy }),
        submitBtn),
    ];
  }

  // —— 回翻：批改结果 ——
  function result(item, s) {
    const g = ui.grade;
    const self = !g;                       // AI 不可用：对照原句自己打分
    const verdict = ui.verdict;            // 可能被“批改有误”改过
    const errors = g && verdict !== 'ok' ? g.errors : [];
    const head = {
      ok: ['写对了', 'good'],
      meh: ['意思对，但不太自然', 'warn'],
      bad: [errors.length ? `${errors.length} 处要改` : '有地方要改', 'warn'],
      skip: ['没写出来', 'warn'],
      '': ['对照一下，自己判断', ''],
    }[verdict];
    const body = [topbar(), meta(s, MODE_LABEL[item.mode])];
    body.push(h('div', { class: 'block' }, h('p', { class: 'zh-mid' }, s.zh)));

    const left = [];
    if (ui.answer) {
      left.push(h('div', { class: 'panel' },
        h('div', { class: 'panel-head' }, h('span', { class: 'label' }, '你写的'), h('span', { class: 'verdict ' + head[1] }, head[0])),
        markAnswer(ui.answer, errors)));
    } else {
      left.push(h('div', { class: 'panel' }, h('div', { class: 'panel-head' },
        h('span', { class: 'label' }, '这次没写出来'), h('span', { class: 'verdict warn' }, '先记住这句'))));
    }

    const sameAsRef = ui.answer && course.norm(ui.answer) === course.norm(s.ja);
    const heroLabel = verdict === 'ok' && !sameAsRef && ui.answer ? '你的说法也对。参考说法' : '这样说';
    const right = [];
    right.push(h('div', { class: 'panel hero' },
      h('div', { class: 'hero-text' }, h('div', { class: 'label' }, heroLabel),
        sentenceNode(s, { cls: 'ja-hero', marks: errors.map(e => plain(e.to)) })),
      audioAvailable(s) && h('button', { type: 'button', class: 'play', 'aria-label': '播放这句话', onClick: () => play(s, { rate: getState().settings.rate }) }, icon.play(24))));

    if (g && g.by === 'ai' && g.corrected && verdict !== 'ok') {
      const c = course.norm(g.corrected);
      if (c !== course.norm(s.ja) && c !== course.norm(ui.answer)) {
        right.push(h('div', { class: 'block' }, h('div', { class: 'label' }, '按你的写法改'), h('p', { class: 'ja ja-mid', lang: LANG }, rubyNodes(g.corrected))));
      }
    }

    if (errors.length) {
      right.push(h('div', { class: 'errors' }, errors.map((e, i) => h('div', { class: 'error' },
        h('div', { class: 'num' }, String(i + 1)),
        h('div', { class: 'error-body' },
          h('div', { class: 'error-head' },
            h('span', { class: 'error-type' }, typeName(e.type, course.errorTypes)),
            (e.from || e.to) && h('span', { lang: LANG, class: 'ja error-change' },
              e.from && h('span', { class: 'err-text' }, e.from), e.from && e.to && ' → ', e.to && h('span', { class: 'fix' }, rubyNodes(e.to)))),
          h('p', { class: 'explain' }, prose(e.explain)))))));
    }
    if (g && g.comment && verdict !== 'ok') right.push(h('p', { class: 'note' }, prose(g.comment)));

    if (self) {
      right.push(h('div', { class: 'block self' },
        h('div', { class: 'label' }, '和上面的参考说法对照一下，自己判断'),
        h('div', { class: 'choices' }, [['ok', '写对了'], ['meh', '差不多'], ['bad', '写错了']].map(([v, name]) =>
          h('button', { type: 'button', class: 'choice' + (verdict === v ? ' on' : ''), 'aria-pressed': verdict === v ? 'true' : 'false', onClick: () => { ui.verdict = v; if (v === 'ok') ui.types = []; paint(); } }, name))),
        (verdict === 'meh' || verdict === 'bad') && [
          h('div', { class: 'label' }, '错在哪一类？可以不选'),
          h('div', { class: 'chips' }, course.errorTypes.map(t => h('button', {
            type: 'button', class: 'chip' + (ui.types.includes(t.id) ? ' on' : ''), 'aria-pressed': ui.types.includes(t.id) ? 'true' : 'false',
            onClick: () => { ui.types = ui.types.includes(t.id) ? ui.types.filter(x => x !== t.id) : [...ui.types, t.id]; paint(); },
          }, t.name))),
        ]));
    }

    // 电脑上地方够，直接展开；手机上默认折叠，展开后重画也保持展开
    if (ui.altOpen === undefined) ui.altOpen = window.matchMedia('(min-width: 960px)').matches;
    right.push(chinglishBlock(s));
    right.push(altBlock(s, { collapsible: true, open: ui.altOpen, onToggle: v => { ui.altOpen = v; } }));
    right.push(notes(s));
    right.push(shadow(s));
    right.push(flagButton(s, paint));

    if (ui.override) {
      right.push(h('div', { class: 'block self' },
        h('div', { class: 'label' }, '你觉得这次应该算'),
        h('div', { class: 'choices' }, [['ok', '写对了'], ['meh', '不太自然'], ['bad', '写错了']].map(([v, name]) =>
          h('button', { type: 'button', class: 'choice' + (verdict === v ? ' on' : ''), 'aria-pressed': verdict === v ? 'true' : 'false', onClick: () => { ui.verdict = v; ui.override = false; paint(); } }, name)))));
    }

    body.push(h('div', { class: 'result-grid' }, h('div', { class: 'result-col' }, left), h('div', { class: 'result-col' }, right)));

    const preview = verdict ? schedule(card(s.id), verdict, today(), item.mode, { retention: getState().settings.retention }) : null;
    const when = item.mode === 'retry' ? '再试一次不改变复习安排'
      : item.mode === 'test' && preview && !preview.learned ? '这句留到以后正式学'
        : preview ? nextReviewText(preview, today()) : '';
    const finish = () => {
      if (!ui.verdict) return;
      const types = g && g.by === 'ai' && ui.verdict !== 'ok' ? g.errors.map(e => e.type) : ui.types;
      const vocab = g && g.by === 'ai' && ui.verdict !== 'ok'
        ? g.errors.filter(e => course.vocabTypes.includes(e.type) && e.to).map(e => ({ ja: e.to, zh: e.explain }))
        : [];
      session.record(ui.verdict, ui.verdict === 'ok' ? [] : types, vocab);
      next();
    };
    ui.finish = finish;
    body.push(footer(
      when && h('div', { class: 'when' }, when),
      h('div', { class: 'actions' },
        g && g.by === 'ai' && button('btn-quiet', '批改有误', () => { ui.override = !ui.override; paint(); }),
        button('btn-primary grow', session.i + 1 >= session.queue.length && !willRetry(item, verdict) ? '完成' : '下一句', finish, { disabled: !verdict }))));
    return body;
  }

  function willRetry(item, verdict) {
    return (verdict === 'bad' || verdict === 'skip') && item.mode !== 'retry' && item.mode !== 'test' && !session.retried.has(item.sid);
  }

  // —— 只要听懂的句子：听了以后自己判断懂没懂 ——
  function listen(item, s) {
    const has = audioAvailable(s);
    if (!ui.started) {
      ui.started = true;
      if (has) play(s, { rate: getState().settings.rate });
    }
    const body = [topbar(), meta(s, MODE_LABEL[item.mode]), h('div', { class: 'who' }, `${s.who}对你说：`)];
    if (!ui.revealed) {
      if (has) {
        body.push(h('div', { class: 'panel listen-panel' }, h('p', { class: 'hint' }, '听一听，这句话是什么意思？'), playButtons(s, true)));
      } else {
        body.push(h('div', { class: 'panel sentence-panel' }, sentenceNode(s, { cls: 'ja-hero' })));
        body.push(h('p', { class: 'hint left' }, `这台设备没有${course.langName}语音，先看文字想一想意思`));
      }
      body.push(footer(button('btn-primary', '显示意思', () => { ui.revealed = true; paint(); })));
      return body;
    }
    body.push(h('div', { class: 'panel sentence-panel' }, sentenceNode(s, { cls: 'ja-hero' }), playButtons(s)));
    body.push(h('div', { class: 'block' }, h('div', { class: 'label' }, '意思'), h('p', { class: 'zh-mid' }, s.zh)));
    body.push(h('div', { class: 'block' }, h('div', { class: 'label' }, course.wordsLabel), wordList(s, paint)));
    body.push(notes(s));
    body.push(shadow(s));
    body.push(flagButton(s, paint));
    const answer = v => { session.record(v); next(); };
    body.push(footer(h('div', { class: 'actions' },
      button('btn-outline grow', '没听懂', () => answer('bad')),
      button('btn-primary grow', '听懂了', () => answer('ok')))));
    return body;
  }

  // —— 小结 ——
  function summary() {
    const first = new Map();
    for (const r of session.results) if (!first.has(r.sid)) first.set(r.sid, r);
    const list = [...first.values()];
    const ok = list.filter(r => r.verdict === 'ok').length;
    const meh = list.filter(r => r.verdict === 'meh').length;
    const bad = list.filter(r => r.verdict === 'bad' || r.verdict === 'skip');
    const easy = list.filter(r => r.verdict === 'easy').length;
    const more = session.kind !== 'test' ? nextNewGroup() : null;
    const body = [
      h('div', { class: 'topbar' }, h('button', { type: 'button', class: 'icon-btn', 'aria-label': '关闭', onClick: leave }, icon.close()), h('div'), h('div', { class: 'count' })),
      h('h1', { class: 'h1' }, session.kind === 'test' ? '考完了' : '这一组练完了'),
      h('div', { class: 'tiles' },
        tile(ok, '写对或听懂'),
        tile(meh, '不太自然'),
        tile(bad.length, '要再练')),
    ];
    if (session.kind === 'test') {
      body.push(h('p', { class: 'note' }, '答对的句子已经算学过，一周后再考。没答对的留在场景里，以后正式学。'));
    }
    if (easy) body.push(h('p', { class: 'note' }, `跳过了 ${easy} 句太简单的，它们以后不再复习。想恢复可以去“我的 → 跳过的句子”。`));
    if (bad.length) {
      body.push(h('div', { class: 'block' }, h('div', { class: 'label' }, '这几句要再练'),
        h('div', { class: 'list' }, bad.map(r => {
          const s = sentenceById.get(r.sid);
          return h('div', { class: 'list-item' }, h('p', { class: 'ja ja-mid', lang: LANG }, rubyNodes(s.ja)), h('p', { class: 'sub' }, s.zh));
        }))));
    }
    body.push(footer(h('div', { class: 'actions col' },
      more && button('btn-primary', '再来一组新句', () => { endSession(); startDaily({ newOnly: true }); ctx.go('#practice', true); }),
      button(more ? 'btn-outline' : 'btn-primary', session.kind === 'test' ? '回到句库' : '回到今日', leave))));
    return body;
  }

  function tile(n, label) {
    return h('div', { class: 'tile' }, h('div', { class: 'tile-n' }, String(n)), h('div', { class: 'label' }, label));
  }

  function footer(...kids) {
    return h('div', { class: 'footer' }, kids);
  }

  function paint() {
    const item = session.current;
    let body;
    if (!item) body = summary();
    else {
      const s = sentenceById.get(item.sid);
      const key = `${session.i}:${item.sid}`;
      // 换了一句就清空画面状态；页面重新打开时从存下的进度里接着来
      if (key !== itemKey) { itemKey = key; ui = session.draftFor(key) || {}; }
      if (item.mode === 'learn') body = learn(item, s);
      else if (s.type === 'hear') body = listen(item, s);
      else if (ui.phase === 'result') body = result(item, s);
      else body = input(item, s);
    }
    if (item) session.saveDraft(itemKey, ui);
    root.className = 'practice' + (item && ui.phase === 'result' ? ' wide' : '');
    root.replaceChildren();
    add(root, body);
  }

  // 电脑上的快捷键：回车下一句，空格播放
  ctx.onKey(e => {
    const item = session.current;
    if (!item || e.isComposing) return;
    const typing = e.target && /^(TEXTAREA|INPUT)$/.test(e.target.tagName);
    const s = sentenceById.get(item.sid);
    if (e.key === ' ' && !typing && e.target.tagName !== 'BUTTON') {
      e.preventDefault();
      play(s, { rate: getState().settings.rate });
    } else if (e.key === 'Enter' && !typing && e.target.tagName !== 'BUTTON' && ui.phase === 'result' && ui.finish) {
      e.preventDefault();
      ui.finish();
    }
  });

  paint();
  return root;
}
