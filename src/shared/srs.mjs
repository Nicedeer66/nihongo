// 复习安排，用 FSRS 算法（第 5 版公式，和 Anki 内置的一样）。只有纯函数，网页和测试共用。
//
// FSRS 给每句话记两个数：
//   稳定度 s  过了 s 天，你还记得这句的把握正好降到 90%。答对一次 s 就变大，答错变小
//   难度   d  1–10，越难的句子 s 涨得越慢
// 每次复习按“距离上次隔了几天”算出你现在还记得的把握，再更新 s 和 d，
// 然后算出下次复习的日期：等把握降到设定的程度（默认 90%）时再考。
// 公式和默认参数来自 FSRS 的开源实现（open-spaced-repetition），已逐条核对过。
//
// 一张卡片（一句话的学习记录）：
//   learned  是否学过
//   s, d     稳定度（天）和难度，见上
//   lr       上次复习的日期 'YYYY-MM-DD'
//   due      下次该复习的日期 'YYYY-MM-DD'
//   lapses   复习时答错的次数
//   seen     一共练过几次
//   last     最近一次的结果 ok / meh / bad / skip
//   want     “直接考”没过，需要正式学一遍
//   easy     用户点了“太简单，跳过”：算已掌握，不再复习，可以恢复
//   step     旧版固定间隔表留下的位置，只用来把旧记录换算成 s、d（见 memoryOf）
//   u        最后修改时间（毫秒），同步时用来判断哪份更新

// FSRS-5 的默认参数
export const W = [0.40255, 1.18385, 3.173, 15.69105, 7.1949, 0.5345, 1.4604, 0.0046, 1.54575, 0.1192,
  1.01925, 1.9395, 0.11, 0.29605, 2.2698, 0.2315, 2.9898, 0.51655, 0.6621];
const DECAY = -0.5;
const FACTOR = 19 / 81;
// 复习时希望还记得的把握。设置里可以选 0.85（少复习一点）、0.9（标准）、0.95（记得更牢）
export const RETENTIONS = [0.85, 0.9, 0.95];
export const DEFAULT_RETENTION = 0.9;
export const MAX_INTERVAL = 365;
// 稳定度到半个月就算“已掌握”（和以前的标准一样）
export const MASTERED_STABILITY = 15;
// 旧版的固定间隔表（天），只用来换算旧记录
export const OLD_STEPS = [1, 3, 7, 15, 30, 60, 120];

// 答题结果对应 FSRS 的四档：1 忘了 2 吃力 3 记得 4 轻松
const GRADE = { bad: 1, skip: 1, meh: 2, ok: 3 };

const round4 = x => Math.round(x * 10000) / 10000;
const clampD = d => Math.min(10, Math.max(1, d));
const clampS = s => Math.min(36500, Math.max(0.01, s));

// 隔了 t 天，稳定度为 s 时还记得的把握
export function retrievability(t, s) {
  return Math.pow(1 + FACTOR * Math.max(0, t) / s, DECAY);
}

function rawInterval(s, retention) {
  const modifier = (Math.pow(retention, 1 / DECAY) - 1) / FACTOR;
  return Math.min(MAX_INTERVAL, Math.max(1, Math.round(s * modifier)));
}

const initS = g => Math.max(W[g - 1], 0.1);
const initD = g => clampD(W[4] - Math.exp((g - 1) * W[5]) + 1);

function nextD(d, g) {
  const delta = -W[6] * (g - 3);
  const damped = d + delta * (10 - d) / 9;
  return clampD(W[7] * initD(4) + (1 - W[7]) * damped);
}

function recallS(d, s, r, g) {
  const hard = g === 2 ? W[15] : 1;
  const easy = g === 4 ? W[16] : 1;
  return clampS(s * (1 + Math.exp(W[8]) * (11 - d) * Math.pow(s, -W[9]) * (Math.exp((1 - r) * W[10]) - 1) * hard * easy));
}

function forgetS(d, s, r) {
  const f = clampS(W[11] * Math.pow(d, -W[12]) * (Math.pow(s + 1, W[13]) - 1) * Math.exp((1 - r) * W[14]));
  return Math.min(s, f);
}

// 四档各自的间隔，保证 忘了 ≤ 吃力 < 记得 < 轻松（和 FSRS 官方实现一致）
function intervals(states, retention) {
  let [again, hard, good, easy] = states.map(x => rawInterval(x.s, retention));
  again = Math.min(again, hard);
  hard = Math.max(hard, again + 1);
  good = Math.max(good, hard + 1);
  easy = Math.max(easy, good + 1);
  return [again, hard, good, easy];
}

export function dateStr(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function addDays(str, n) {
  const [y, m, d] = str.split('-').map(Number);
  return dateStr(new Date(y, m - 1, d + n));
}

export function daysBetween(a, b) {
  const [ya, ma, da] = a.split('-').map(Number);
  const [yb, mb, db] = b.split('-').map(Number);
  return Math.round((new Date(yb, mb - 1, db) - new Date(ya, ma - 1, da)) / 86400000);
}

export function emptyCard() {
  return { learned: false, due: '', lapses: 0, seen: 0, last: '', u: 0 };
}

// 这张卡片的记忆状态 { s, d, lr }。旧版记录没有 s、d，按旧间隔表换算：
// 旧的间隔就是当时估计“过这么多天还记得”，正好对应稳定度；上次复习日 = 下次日期往前推一个间隔。
export function memoryOf(card, today) {
  if (!card || !card.learned) return null;
  if (card.s > 0 && card.d >= 1) return { s: card.s, d: card.d, lr: card.lr || today };
  const step = Number.isInteger(card.step) ? Math.min(Math.max(card.step, 0), OLD_STEPS.length - 1) : 0;
  const gap = OLD_STEPS[step];
  return {
    s: gap,
    d: clampD(initD(3) + Math.min(card.lapses || 0, 3)),
    lr: card.due ? addDays(card.due, -gap) : today,
  };
}

export function isDue(card, today) {
  return !!card && card.learned && !card.easy && card.due <= today;
}

export function isMastered(card) {
  if (!card || !card.learned) return false;
  if (card.easy) return true;
  const m = memoryOf(card, card.due || '');
  return !!m && m.s >= MASTERED_STABILITY;
}

// 现在还记得这句的把握（0–1）。没学过返回 null
export function recallChance(card, today) {
  const m = memoryOf(card, today);
  return m ? retrievability(daysBetween(m.lr, today), m.s) : null;
}

// “太简单，跳过”：算已掌握，以后不再复习
export function markEasy(card, now = Date.now()) {
  const c = { ...emptyCard(), ...card, learned: true, easy: true, u: now };
  delete c.want;
  return c;
}

// 恢复复习：明天再考一次，之后照常安排
export function unmarkEasy(card, today, now = Date.now()) {
  const c = { ...emptyCard(), ...card, learned: true, u: now };
  delete c.easy;
  const m = c.s > 0 && c.d >= 1 ? { s: c.s, d: c.d, lr: c.lr || today } : Number.isInteger(c.step) ? memoryOf(c, today) : { s: initS(3), d: initD(3), lr: today };
  Object.assign(c, { s: round4(m.s), d: round4(m.d), lr: m.lr });
  delete c.step;
  c.due = addDays(today, 1);
  return c;
}

// 根据这次的结果算出新的卡片。
//   mode 'recall'  刚学完的第一次回翻：按结果定下初始的稳定度和难度，但不管对错都是明天再考
//                  （刚看过的句子还在短期记忆里，隔一天再考才算数）
//   mode 'review'  到期复习：按 FSRS 更新稳定度和难度，算出下次日期；答错的明天再考
//   mode 'test'    直接考：对了直接算学过，按“记得”定初始状态；不自然算“吃力”；错了留到以后正式学
//   mode 'retry'   同一组里的重试：不改变安排
// opts.retention 希望复习时还记得的把握，默认 0.9；opts.now 修改时间
export function schedule(card, verdict, today, mode, opts = {}) {
  const now = opts.now ?? Date.now();
  const retention = RETENTIONS.includes(opts.retention) ? opts.retention : DEFAULT_RETENTION;
  const c = { ...emptyCard(), ...card };
  if (mode === 'retry') return c;
  c.seen += 1;
  c.last = verdict;
  c.u = now;
  const g = GRADE[verdict] || 1;

  const start = () => {
    c.learned = true;
    c.s = round4(initS(g));
    c.d = round4(initD(g));
    c.lr = today;
    delete c.want;
    delete c.step;
  };

  if (mode === 'test') {
    if (g === 1) {
      c.want = true;
      return c;
    }
    start();
    const all = [1, 2, 3, 4].map(x => ({ s: initS(x) }));
    c.due = addDays(today, intervals(all, retention)[g - 1]);
    return c;
  }

  if (mode === 'recall' || !c.learned) {
    start();
    c.due = addDays(today, 1);
    return c;
  }

  const m = memoryOf(c, today);
  const elapsed = Math.max(0, daysBetween(m.lr, today));
  const r = retrievability(elapsed, m.s);
  const states = [1, 2, 3, 4].map(x => ({ s: x === 1 ? forgetS(m.d, m.s, r) : recallS(m.d, m.s, r, x) }));
  c.s = round4(states[g - 1].s);
  c.d = round4(nextD(m.d, g));
  c.lr = today;
  delete c.step;
  if (g === 1) {
    c.lapses += 1;
    c.due = addDays(today, 1);   // 答错的句子明天再考一次，之后按新的稳定度安排
  } else {
    c.due = addDays(today, intervals(states, retention)[g - 1]);
  }
  return c;
}

// “这句明天再考一次”这类提示
export function nextReviewText(card, today) {
  if (!card || !card.learned || !card.due) return '';
  const n = daysBetween(today, card.due);
  if (n <= 1) return '这句明天再考一次';
  if (n < 30) return `这句 ${n} 天后再考`;
  if (n < 60) return '这句一个月后再考';
  return `这句 ${Math.round(n / 30)} 个月后再考`;
}

// 连续学习的天数。今天还没学时，从昨天往前数。
export function streak(days, today) {
  let n = 0;
  let d = today;
  if (!days[d] || !days[d].n) d = addDays(d, -1);
  while (days[d] && days[d].n > 0) {
    n += 1;
    d = addDays(d, -1);
  }
  return n;
}
