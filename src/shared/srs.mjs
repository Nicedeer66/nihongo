// 复习安排。只有纯函数，网页和测试共用。
//
// 一张卡片（一句话的学习记录）：
//   learned  是否学过
//   step     在间隔表里的位置，-1 表示还没学
//   due      下次该复习的日期 'YYYY-MM-DD'
//   lapses   复习时答错的次数
//   seen     一共练过几次
//   last     最近一次的结果 ok / meh / bad / skip
//   want     “直接考”没过，需要正式学一遍
//   easy     用户点了“太简单，跳过”：算已掌握，不再复习，可以恢复
//   u        最后修改时间（毫秒），同步时用来判断哪份更新

// 间隔表（天）：1 天、3 天、7 天、半个月、一个月，之后继续拉长
export const STEPS = [1, 3, 7, 15, 30, 60, 120];
// 间隔到半个月就算“已掌握”
export const MASTERED_STEP = 3;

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
  return { learned: false, step: -1, due: '', lapses: 0, seen: 0, last: '', u: 0 };
}

export function isDue(card, today) {
  return !!card && card.learned && !card.easy && card.due <= today;
}

export function isMastered(card) {
  return !!card && card.learned && (!!card.easy || card.step >= MASTERED_STEP);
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
  if (c.step < 0) c.step = 0;
  c.due = addDays(today, 1);
  return c;
}

// 根据这次的结果算出新的卡片。
//   mode 'recall'  刚学完的第一次回翻：不管对错，明天都再考一次
//   mode 'review'  到期复习：对了拉长间隔，不自然保持间隔，错了回到 1 天
//   mode 'test'    直接考：对了直接算学过并跳到 7 天，错了留到以后正式学
//   mode 'retry'   同一组里的重试：不改变安排
export function schedule(card, verdict, today, mode, now = Date.now()) {
  const c = { ...emptyCard(), ...card };
  if (mode === 'retry') return c;
  c.seen += 1;
  c.last = verdict;
  c.u = now;
  const good = verdict === 'ok';
  const bad = verdict === 'bad' || verdict === 'skip';

  if (mode === 'test') {
    if (good) {
      c.learned = true;
      c.step = 2;
      c.due = addDays(today, STEPS[2]);
      delete c.want;
    } else if (verdict === 'meh') {
      c.learned = true;
      c.step = 0;
      c.due = addDays(today, STEPS[0]);
      delete c.want;
    } else {
      c.want = true;
    }
    return c;
  }

  if (mode === 'recall' || !c.learned) {
    c.learned = true;
    c.step = 0;
    c.due = addDays(today, STEPS[0]);
    delete c.want;
    return c;
  }

  if (good) c.step = Math.min(c.step + 1, STEPS.length - 1);
  else if (bad) {
    c.step = 0;
    c.lapses += 1;
  }
  c.due = addDays(today, STEPS[c.step]);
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
