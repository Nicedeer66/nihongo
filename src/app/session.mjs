// 一次练习（一组）的编排：出哪些句子、按什么顺序、每句的结果怎么记。
import { scenes, sceneById, sentenceById, allSentences } from './data.mjs';
import { getState, update, card, today } from './store.mjs';
import { isDue, isMastered, schedule, markEasy } from '../shared/srs.mjs';
import { plain } from '../shared/ruby.mjs';

export const GROUP_SIZE = 5;

// 到期该复习的句子，最久没碰的排前面
export function dueList() {
  const t = today();
  const cards = getState().cards;
  return Object.keys(cards)
    .filter(sid => sentenceById.has(sid) && isDue(cards[sid], t))
    .sort((a, b) => (cards[a].due < cards[b].due ? -1 : cards[a].due > cards[b].due ? 1 : a < b ? -1 : 1));
}

export function sceneProgress(scene) {
  let learned = 0, mastered = 0;
  for (const s of scene.sentences) {
    const c = card(s.id);
    if (c.learned) learned += 1;
    if (isMastered(c)) mastered += 1;
  }
  return { total: scene.sentences.length, learned, mastered };
}

// 下一组要学的新句：优先当前选定的场景，否则按场景顺序找第一个没学完的组
export function nextNewGroup(sceneId) {
  const focus = sceneId || getState().settings.focus;
  const order = [...scenes];
  if (focus && sceneById.has(focus)) {
    order.sort((a, b) => (a.id === focus ? -1 : b.id === focus ? 1 : 0));
  }
  for (const scene of order) {
    for (const [gi, group] of scene.groups.entries()) {
      const sids = group.sentences.filter(s => !card(s.id).learned).map(s => s.id);
      if (sids.length) return { scene, gi, group, sids };
    }
  }
  return null;
}

export function todayCount() {
  return getState().days[today()] || { n: 0, new: 0 };
}

function shuffle(list) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

class Session {
  constructor(kind, queue, title) {
    this.kind = kind;     // daily / extra / test
    this.queue = queue;   // [{ mode, sid }]，mode: review / learn / recall / test / retry
    this.title = title || '';
    this.i = 0;
    this.retried = new Set();
    this.results = [];    // [{ sid, verdict, mode }]
  }

  get current() {
    return this.queue[this.i] || null;
  }

  get done() {
    return this.i >= this.queue.length;
  }

  // 下一项是不是从“学新句”转到“回翻”
  get nextStartsRecall() {
    const next = this.queue[this.i + 1];
    return !!next && next.mode !== 'learn';
  }

  advance() {
    this.i += 1;
  }

  // “太简单，跳过”：这句算已掌握、不再复习；本次练习里它剩下的项目（比如学完后的回翻）一起去掉。
  // 去掉当前项以后，this.i 已经指向下一项，不用再 advance()。返回原来的卡片，用于撤销。
  markEasy() {
    const item = this.current;
    if (!item) return null;
    const before = getState().cards[item.sid];
    update(state => { state.cards[item.sid] = markEasy(state.cards[item.sid]); });
    this.queue = [...this.queue.slice(0, this.i), ...this.queue.slice(this.i).filter(q => q.sid !== item.sid)];
    this.results.push({ sid: item.sid, verdict: 'easy', mode: item.mode });
    return { sid: item.sid, before };
  }

  // 记下一句的结果并安排下次复习。types 是错误类别，vocab 是要加入生词本的词。
  record(verdict, types = [], vocab = []) {
    const item = this.current;
    if (!item) return;
    const t = today();
    const sentence = sentenceById.get(item.sid);
    update(state => {
      const before = state.cards[item.sid];
      const wasLearned = !!(before && before.learned);
      state.cards[item.sid] = schedule(before, verdict, t, item.mode, { retention: state.settings.retention });
      const day = state.days[t] || (state.days[t] = { n: 0, new: 0 });
      if (item.mode !== 'retry') {
        day.n += 1;
        if (!wasLearned && state.cards[item.sid].learned) day.new += 1;
        if (sentence.type === 'say') {
          state.events.push({ t: Date.now(), sid: item.sid, verdict, types: [...new Set(types)] });
        }
      }
      for (const v of vocab) {
        const key = plain(v.ja);
        if (!key || state.vocab[key]) continue;
        state.vocab[key] = { ja: v.ja, zh: v.zh, sid: item.sid, t: Date.now(), u: Date.now() };
      }
    });
    this.results.push({ sid: item.sid, verdict, mode: item.mode });
    const failed = verdict === 'bad' || verdict === 'skip';
    if (failed && item.mode !== 'retry' && item.mode !== 'test' && !this.retried.has(item.sid)) {
      this.retried.add(item.sid);
      this.queue.push({ mode: 'retry', sid: item.sid });
    }
  }
}

let active = null;

export function getSession() {
  return active;
}

export function endSession() {
  active = null;
}

// 每天的练习：先复习，再学一组新句并马上回翻
export function startDaily({ reviewsOnly = false, newOnly = false, sceneId } = {}) {
  const queue = [];
  if (!newOnly) {
    const cap = getState().settings.reviewCap;
    for (const sid of dueList().slice(0, cap)) queue.push({ mode: 'review', sid });
  }
  if (!reviewsOnly) {
    const group = nextNewGroup(sceneId);
    if (group) {
      for (const sid of group.sids) queue.push({ mode: 'learn', sid });
      for (const sid of shuffle(group.sids)) queue.push({ mode: 'recall', sid });
    }
  }
  if (sceneId) update(state => { state.settings.focus = sceneId; state.settings.u = Date.now(); });
  active = queue.length ? new Session(newOnly ? 'extra' : 'daily', queue) : null;
  return active;
}

// 直接考：这个场景里还没学过的句子，不学直接回翻
export function startTest(sceneId) {
  const scene = sceneById.get(sceneId);
  if (!scene) return null;
  const queue = scene.sentences.filter(s => !card(s.id).learned).map(s => ({ mode: 'test', sid: s.id }));
  active = queue.length ? new Session('test', queue, scene.title) : null;
  return active;
}

// 进度页用的统计
export function overview() {
  let learned = 0, mastered = 0;
  for (const s of allSentences) {
    const c = card(s.id);
    if (c.learned) learned += 1;
    if (isMastered(c)) mastered += 1;
  }
  return { total: allSentences.length, learned, mastered, learning: learned - mastered };
}

// 近 days 天各类错误的次数，从多到少
export function weakness(days = 30) {
  const since = Date.now() - days * 86400000;
  const count = {};
  for (const e of getState().events) {
    if (e.t < since) continue;
    for (const type of e.types) count[type] = (count[type] || 0) + 1;
  }
  return Object.entries(count).sort((a, b) => b[1] - a[1]);
}
