// 跟读录音（英语课用）：先放原句，放完自动开始录音，说完可以把原句和自己的录音对比着听。
// 录音只留在这次打开的页面里，不上传、不保存。
import { h, button, icon } from './dom.mjs';
import { play, playUrl, stop as stopAudio, audioAvailable } from './audio.mjs';
import { getState } from './store.mjs';

const supported = () =>
  typeof window !== 'undefined' && typeof window.MediaRecorder !== 'undefined' &&
  !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);

// 同一时间只有一段跟读。换句子时清掉上一句的录音。
let rec = { sid: '', phase: 'idle', url: '', error: '' };
let el = null;        // 当前显示跟读区的元素，页面重画后会换成新的
let sentence = null;
let recorder = null;
let stream = null;
let timer = 0;
let watch = 0;
let token = 0;

function reset() {
  token++;
  clearTimeout(timer);
  clearInterval(watch);
  if (recorder && recorder.state !== 'inactive') {
    recorder.onstop = null;
    try { recorder.stop(); } catch { /* 忽略 */ }
  }
  recorder = null;
  releaseMic();
  if (rec.url) URL.revokeObjectURL(rec.url);
  rec = { sid: '', phase: 'idle', url: '', error: '' };
}

function releaseMic() {
  if (stream) for (const t of stream.getTracks()) t.stop();
  stream = null;
}

export function stopShadow() {
  if (rec.phase === 'listen' || rec.phase === 'recording') reset();
}

function set(patch) {
  rec = { ...rec, ...patch };
  draw();
}

function start() {
  const s = sentence;
  const my = ++token;
  if (rec.url) URL.revokeObjectURL(rec.url);
  set({ sid: s.id, phase: 'listen', url: '', error: '' });
  const began = Date.now();
  play(s, {
    rate: getState().settings.rate,
    onEnd: () => { if (my === token) record(my, Date.now() - began); },
  });
}

async function record(my, listenMs) {
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch (e) {
    if (my !== token) return;
    const denied = e && (e.name === 'NotAllowedError' || e.name === 'SecurityError');
    set({ phase: 'error', error: denied ? '没有麦克风权限。请在浏览器设置里允许这个网站使用麦克风，再试一次。' : '没找到能用的麦克风。' });
    return;
  }
  if (my !== token) { releaseMic(); return; }
  const chunks = [];
  try {
    recorder = new MediaRecorder(stream);
  } catch {
    releaseMic();
    set({ phase: 'error', error: '这个浏览器不支持录音。' });
    return;
  }
  recorder.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };
  recorder.onstop = () => {
    if (my !== token) return;
    clearTimeout(timer);
    clearInterval(watch);
    releaseMic();
    const type = (recorder && recorder.mimeType) || (chunks[0] && chunks[0].type) || 'audio/mp4';
    recorder = null;
    if (!chunks.length) { set({ phase: 'error', error: '没录到声音，再试一次。' }); return; }
    set({ phase: 'done', url: URL.createObjectURL(new Blob(chunks, { type })) });
    playUrl(rec.url);
  };
  recorder.start();
  set({ phase: 'recording' });
  // 最长录原句时长的两倍再多两秒，说完也可以自己点停
  timer = setTimeout(finish, Math.min(20000, Math.max(4000, listenMs * 2 + 2000)));
  // 离开了这一页（区域不在页面上了）就停掉，不留着麦克风
  watch = setInterval(() => { if (!el || !el.isConnected) reset(); }, 500);
}

function finish() {
  if (recorder && recorder.state !== 'inactive') recorder.stop();
}

function draw() {
  if (!el) return;
  const s = sentence;
  const mine = rec.sid === s.id;
  const phase = mine ? rec.phase : 'idle';
  const kids = [];
  if (phase === 'idle') {
    kids.push(h('p', { class: 'sub' }, '先听原句，放完自动开始录音，跟着说一遍，再对比着听。'));
    kids.push(h('div', { class: 'actions' }, button('btn-outline grow', '跟读录音', start)));
  } else if (phase === 'listen') {
    kids.push(h('p', { class: 'shadow-state' }, '先听原句……'));
    kids.push(h('div', { class: 'actions' }, button('btn-quiet grow', '取消', () => { stopAudio(); reset(); draw(); })));
  } else if (phase === 'recording') {
    kids.push(h('p', { class: 'shadow-state rec' }, h('span', { class: 'rec-dot' }), '轮到你了，正在录音'));
    kids.push(h('div', { class: 'actions' }, button('btn-primary grow', '说完了', finish)));
  } else if (phase === 'done') {
    kids.push(h('div', { class: 'actions' },
      h('button', { type: 'button', class: 'btn-outline grow', onClick: () => play(s, { rate: getState().settings.rate }) }, icon.play(16), ' 原句'),
      h('button', { type: 'button', class: 'btn-outline grow', onClick: () => playUrl(rec.url) }, icon.play(16), ' 我的')),
    h('div', { class: 'actions' }, button('btn-quiet grow', '再录一次', start)));
  } else {
    kids.push(h('p', { class: 'sub' }, rec.error));
    kids.push(h('div', { class: 'actions' }, button('btn-outline grow', '再试一次', start)));
  }
  el.replaceChildren(h('div', { class: 'label' }, '跟读'), ...kids);
}

// 跟读区。页面每次重画都会调用，录音状态按句子保留。
export function shadowBlock(s) {
  if (!supported() || !audioAvailable(s)) return null;
  if (rec.sid && rec.sid !== s.id) reset();
  sentence = s;
  el = h('div', { class: 'block shadow' });
  draw();
  return el;
}
