// 入口：页面切换、主题、启动时连接服务器。
import { h, icon } from './dom.mjs';
import { course } from './course.mjs';
import { getState, subscribe, setRemote, pull, pushNow, importJson, exportJson, update, sync } from './store.mjs';
import { getSession } from './session.mjs';
import { setGrader } from './grade.mjs';
import { initPlatform, MODE } from './platform.mjs';
import { onAudioChange, stop } from './audio.mjs';
import { practiceView } from './practice.mjs';
import { noteHash } from './nav.mjs';
import { todayView, libraryView, sceneView, sentenceView, meView, vocabView, grammarView, settingsView, loginView, flagsView, easyView } from './views.mjs';

const app = document.getElementById('app');
const VIEWS = {
  today: todayView,
  library: libraryView,
  scene: sceneView,
  sentence: sentenceView,
  me: meView,
  vocab: vocabView,
  flags: flagsView,
  easy: easyView,
  grammar: grammarView,
  prefs: settingsView,
  practice: practiceView,
};

let needLogin = false;
let keyHandler = null;
let sheetEl = null;
let toastTimer = 0;

// 地址写成 #名字 或 #名字-参数，例如 #today、#scene-s06、#grammar-te-kudasai
function route() {
  const hash = location.hash.replace(/^#\/?/, '');
  const cut = hash.indexOf('-');
  const name = cut < 0 ? hash : hash.slice(0, cut);
  return { name: VIEWS[name] ? name : 'today', arg: cut < 0 ? undefined : hash.slice(cut + 1) };
}

function closeSheet() {
  if (sheetEl) {
    sheetEl.remove();
    sheetEl = null;
  }
}

const ctx = {
  // 去某个页面；已经在那个页面时 force 为 true 会重画
  go(hash, force) {
    if (location.hash === hash) {
      if (force) render();
    } else {
      location.hash = hash;
    }
  },
  // 从底部弹出的说明框
  sheet(node) {
    closeSheet();
    const close = h('button', { type: 'button', class: 'icon-btn sheet-close', 'aria-label': '关闭', onClick: closeSheet }, icon.close());
    sheetEl = h('div', { class: 'sheet-wrap', onClick: e => { if (e.target === sheetEl) closeSheet(); } },
      h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true' }, close, node));
    document.body.append(sheetEl);
    close.focus();
  },
  // 底部的提示条。opts.action 是按钮文字（比如“撤销”），点了执行 opts.onAction
  toast(text, opts = {}) {
    document.querySelectorAll('.toast').forEach(el => el.remove());
    const el = h('div', { class: 'toast', role: 'status' }, h('span', null, text),
      opts.action && h('button', { type: 'button', class: 'toast-action', onClick: () => { el.remove(); opts.onAction(); } }, opts.action));
    document.body.append(el);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.remove(), opts.action ? 6000 : 2600);
  },
  onKey(fn) {
    keyHandler = fn;
  },
};

// 外观设置成“跟随系统”时，看手机或电脑当前是浅色还是深色；系统切换时页面跟着变
const systemLight = window.matchMedia ? window.matchMedia('(prefers-color-scheme: light)') : null;

function applyTheme() {
  const look = getState().settings.look;
  const theme = look === 'light' || look === 'dark' ? look : systemLight && systemLight.matches ? 'light' : 'dark';
  if (document.documentElement.dataset.nhTheme === theme) return;
  document.documentElement.dataset.nhTheme = theme;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', course.themeColor[theme]);
}

function render() {
  keyHandler = null;
  closeSheet();
  applyTheme();
  if (needLogin) {
    app.replaceChildren(loginView(ctx, async () => {
      needLogin = false;
      render();
      await pull();
    }));
    return;
  }
  const { name, arg } = route();
  app.replaceChildren(VIEWS[name](ctx, arg));
}

document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && sheetEl) return closeSheet();
  if (keyHandler) keyHandler(e);
});

window.addEventListener('hashchange', () => {
  noteHash(location.hash);
  stop();
  render();
  window.scrollTo(0, 0);
});

if (systemLight) {
  try {
    systemLight.addEventListener('change', applyTheme);
  } catch {
    systemLight.addListener(applyTheme); // 旧版 Safari
  }
}

// 记录变了就重画。练习页自己管自己的画面，不在这里重画，免得打断正在做的题。
subscribe(() => {
  applyTheme();
  if (route().name !== 'practice') render();
});
onAudioChange(() => {
  if (route().name !== 'practice') render();
});

document.addEventListener('visibilitychange', () => {
  if (needLogin) return;
  if (document.hidden) pushNow();
  else pull();
});

noteHash(location.hash);
render();

initPlatform().then(p => {
  if (p.grader) setGrader(p.grader);
  if (p.remote) setRemote(p.remote);
  needLogin = !!p.needLogin;
  if (needLogin) render();
  else if (p.remote) pull();
});

// 调试和自动测试用的入口，浏览器测试依赖它
window.__nihongo = { MODE, getState, update, importJson, exportJson, setGrader, render, session: getSession, sync };
