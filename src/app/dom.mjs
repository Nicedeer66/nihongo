// 生成页面元素的小工具。所有文字都作为文本节点插入，不拼 HTML，
// 所以 AI 返回的内容和用户输入的内容不会被当成代码执行。
import { parse, jaSegments } from '../shared/ruby.mjs';
import { LANG } from './course.mjs';

export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, v);
  }
  add(el, kids);
  return el;
}

export function add(el, kids) {
  for (const k of [kids].flat(Infinity)) {
    if (k == null || k === false || k === '') continue;
    el.append(k.nodeType ? k : document.createTextNode(String(k)));
  }
  return el;
}

// 带注音的日语：{払|はら}えます → <ruby>払<rt>はら</rt></ruby>えます
export function rubyNodes(markup) {
  return parse(markup).map(p => (p.r ? h('ruby', null, p.t, h('rt', null, p.r)) : p.t));
}

export function ja(markup, cls) {
  return h('span', { lang: LANG, class: 'ja' + (cls ? ' ' + cls : '') }, rubyNodes(markup));
}

// 中文说明，其中「」里的日语按日语显示并带注音
export function prose(text, cls) {
  const el = h('span', { class: cls || '' });
  for (const seg of jaSegments(text || '')) {
    if (seg.ja) add(el, ['「', h('span', { lang: LANG, class: 'ja' }, rubyNodes(seg.text)), '」']);
    else add(el, seg.text);
  }
  return el;
}

const SVG = 'http://www.w3.org/2000/svg';
function svg(size, viewBox, stroke, ...paths) {
  const el = document.createElementNS(SVG, 'svg');
  el.setAttribute('width', size);
  el.setAttribute('height', size);
  el.setAttribute('viewBox', viewBox);
  el.setAttribute('aria-hidden', 'true');
  if (stroke) {
    el.setAttribute('fill', 'none');
    el.setAttribute('stroke', 'currentColor');
    el.setAttribute('stroke-width', '1.8');
    el.setAttribute('stroke-linecap', 'round');
    el.setAttribute('stroke-linejoin', 'round');
  } else {
    el.setAttribute('fill', 'currentColor');
  }
  for (const d of paths) {
    const p = document.createElementNS(SVG, 'path');
    p.setAttribute('d', d);
    el.append(p);
  }
  return el;
}

export const icon = {
  play: (s = 22) => svg(s, '0 0 24 24', false, 'M8 5v14l11-7z'),
  close: (s = 20) => svg(s, '0 0 20 20', true, 'M4 4l12 12M16 4L4 16'),
  back: (s = 20) => svg(s, '0 0 20 20', true, 'M12 4l-6 6 6 6'),
  right: (s = 16) => svg(s, '0 0 16 16', true, 'M6 3l5 5-5 5'),
  down: (s = 16) => svg(s, '0 0 16 16', true, 'M3 6l5 5 5-5'),
  check: (s = 16) => svg(s, '0 0 16 16', true, 'M3 8.5l3.2 3.2L13 5'),
  star: (s = 20) => svg(s, '0 0 24 24', true, 'M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.8L12 16.9 6.8 19.6l1-5.8L3.5 9.7l5.9-.8z'),
  starFill: (s = 20) => svg(s, '0 0 24 24', false, 'M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.8L12 16.9 6.8 19.6l1-5.8L3.5 9.7l5.9-.8z'),
  today: (s = 22) => svg(s, '0 0 24 24', true, 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z', 'M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6L7 7M17 17l1.4 1.4M5.6 18.4L7 17M17 7l1.4-1.4'),
  book: (s = 22) => svg(s, '0 0 24 24', true, 'M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3z', 'M5 17a3 3 0 0 1 3-3h11'),
  me: (s = 22) => svg(s, '0 0 24 24', true, 'M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8z', 'M4 20c1.5-4 4.5-6 8-6s6.5 2 8 6'),
};

export function button(cls, label, onClick, extra) {
  return h('button', { type: 'button', class: cls, onClick, ...(extra || {}) }, label);
}
