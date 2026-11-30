// 学习记录的读写。记录先存在本机（localStorage），再通过 remote 同步到服务器。
// 没有服务器时（单机试用）只存本机。
import { course } from './course.mjs';
import { emptyState, sanitizeState, mergeState, MAX_EVENTS } from '../shared/merge.mjs';
import { emptyCard, dateStr } from '../shared/srs.mjs';

const KEY = course.storageKey;
let state = loadLocal();
let remote = null;
let pushTimer = 0;
let syncing = false;
const listeners = new Set();

export const sync = { status: 'local', error: '' }; // local / ok / pending / offline

function loadLocal() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return sanitizeState(JSON.parse(raw));
  } catch {
    // 无痕模式或存储被禁用时读不到，从空记录开始
  }
  return emptyState();
}

function saveLocal() {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    // 存不了就只留在内存里，同步仍会把记录送到服务器
  }
}

export function getState() {
  return state;
}

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function notify() {
  for (const fn of listeners) fn();
}

// 修改记录的唯一入口
export function update(fn) {
  fn(state);
  state.u = Date.now();
  if (state.events.length > MAX_EVENTS) state.events = state.events.slice(-MAX_EVENTS);
  saveLocal();
  schedulePush();
  notify();
}

export function card(sid) {
  return state.cards[sid] || emptyCard();
}

export function today() {
  return dateStr(new Date());
}

// —— 同步 ——

export function setRemote(r) {
  remote = r;
}

export function hasRemote() {
  return !!remote;
}

function schedulePush() {
  if (!remote) return;
  sync.status = 'pending';
  clearTimeout(pushTimer);
  pushTimer = setTimeout(pushNow, 1500);
}

export async function pushNow() {
  if (!remote || syncing) return;
  clearTimeout(pushTimer);
  syncing = true;
  try {
    const merged = await remote.push(state);
    if (merged) absorb(merged);
    sync.status = 'ok';
    sync.error = '';
  } catch (e) {
    sync.status = 'offline';
    sync.error = String((e && e.message) || e);
  } finally {
    syncing = false;
    notify();
  }
}

// 从服务器取回记录并和本机的合并。打开页面和切回页面时调用。
export async function pull() {
  if (!remote || syncing) return;
  syncing = true;
  try {
    const theirs = await remote.pull();
    if (theirs) {
      const before = state.u;
      absorb(theirs);
      // 本机有服务器没有的新记录，推回去
      if (before > (theirs.u || 0)) schedulePush();
    } else {
      schedulePush();
    }
    sync.status = sync.status === 'pending' ? 'pending' : 'ok';
    sync.error = '';
  } catch (e) {
    sync.status = 'offline';
    sync.error = String((e && e.message) || e);
  } finally {
    syncing = false;
    notify();
  }
}

function absorb(theirs) {
  state = mergeState(state, sanitizeState(theirs));
  saveLocal();
}

// —— 导出和导入 ——

export function exportJson() {
  return JSON.stringify({ app: course.fileName, exportedAt: new Date().toISOString(), state }, null, 2);
}

export function importJson(text) {
  const data = JSON.parse(text);
  const theirs = sanitizeState(data && data.state ? data.state : data);
  const count = Object.keys(theirs.cards).length;
  state = mergeState(state, theirs);
  state.u = Date.now();
  saveLocal();
  schedulePush();
  notify();
  return count;
}
