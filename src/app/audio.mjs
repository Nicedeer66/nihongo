// 朗读。优先播放提前生成好的音频文件；没有文件时退回设备自带的语音。
// 两样都没有时 audioAvailable() 返回 false，页面改成直接显示文字。
import content from './generated/content.json';
import { course } from './course.mjs';

const files = new Set(content.audio || []); // 有音频文件的句子编号，构建时生成
const AUDIO_BASE = 'audio/';
let voice = null;
let current = null;
const listeners = new Set();

function pickVoice() {
  if (!('speechSynthesis' in window)) return;
  const all = window.speechSynthesis.getVoices().filter(v => course.voiceLang.test(v.lang));
  const before = voice;
  voice = all.find(v => course.voiceNames.test(v.name)) || all[0] || null;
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
// onEnd：放完时调用（跟读录音用来接着开始录音）。被别的播放打断时不一定会调用。
export function play(sentence, { slow = false, rate = 1, onEnd } = {}) {
  stop();
  const id = sentence && sentence.id;
  if (id && files.has(id)) {
    const v = content.audioV && content.audioV[id];
    current = new Audio(`${AUDIO_BASE}${id}.mp3${v ? `?v=${v}` : ''}`);
    current.playbackRate = (slow ? 0.7 : 1) * rate;
    if (onEnd) current.addEventListener('ended', onEnd);
    current.play().catch(() => {});
    return true;
  }
  if (!voice) return false;
  try {
    // 交给设备的是标好的读音，不让它自己猜汉字怎么念
    const u = new SpeechSynthesisUtterance(course.speechText(typeof sentence === 'string' ? sentence : sentence.ja));
    u.voice = voice;
    u.lang = voice.lang;
    u.rate = (slow ? 0.6 : 0.95) * rate;
    if (onEnd) u.addEventListener('end', onEnd);
    window.speechSynthesis.speak(u);
    return true;
  } catch {
    return false;
  }
}

// 播放一段录音（跟读时自己的声音）。和句子共用同一个播放器，新的播放会停掉旧的。
export function playUrl(url, onEnd) {
  stop();
  current = new Audio(url);
  if (onEnd) current.addEventListener('ended', onEnd);
  current.play().catch(() => {});
}
