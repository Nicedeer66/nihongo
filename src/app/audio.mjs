// 朗读。优先播放提前生成好的音频文件；没有文件时退回设备自带的日语语音。
// 两样都没有时 audioAvailable() 返回 false，页面改成直接显示文字。
import content from './generated/content.json';
import { speechText } from '../shared/ruby.mjs';

const files = new Set(content.audio || []); // 有音频文件的句子编号，构建时生成
const AUDIO_BASE = 'audio/';
let voice = null;
let current = null;
const listeners = new Set();

function pickVoice() {
  if (!('speechSynthesis' in window)) return;
  const all = window.speechSynthesis.getVoices().filter(v => /^ja([-_]|$)/i.test(v.lang));
  const before = voice;
  voice = all.find(v => /kyoko|o-ren|nanami|haruka|google/i.test(v.name)) || all[0] || null;
  if (!!before !== !!voice) for (const fn of listeners) fn();
}

if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
  try {
    pickVoice();
    window.speechSynthesis.addEventListener('voiceschanged', pickVoice);
  } catch {
    // 有的浏览器环境里语音接口存在但不可用
  }
}

export function onAudioChange(fn) {
  listeners.add(fn);
}

// sentence 是 { id, ja }：句子本身，或者备选说法（编号形如 s01-12-a1）
export function audioAvailable(sentence) {
  if (sentence && files.has(sentence.id)) return true;
  return !!voice;
}

export function stop() {
  if (current) {
    current.pause();
    current = null;
  }
  try {
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
  } catch {
    // 忽略
  }
}

// sentence 可以是句子对象，也可以是一段带注音标记的日语
export function play(sentence, { slow = false, rate = 1 } = {}) {
  stop();
  const id = sentence && sentence.id;
  if (id && files.has(id)) {
    current = new Audio(`${AUDIO_BASE}${id}.mp3`);
    current.playbackRate = (slow ? 0.7 : 1) * rate;
    current.play().catch(() => {});
    return true;
  }
  if (!voice) return false;
  try {
    // 交给设备的是标好的读音，不让它自己猜汉字怎么念
    const u = new SpeechSynthesisUtterance(speechText(typeof sentence === 'string' ? sentence : sentence.ja));
    u.voice = voice;
    u.lang = voice.lang;
    u.rate = (slow ? 0.6 : 0.95) * rate;
    window.speechSynthesis.speak(u);
    return true;
  } catch {
    return false;
  }
}
