// 学习记录的结构，以及两份记录的合并。网页和服务器共用。
// 手机和电脑各有一份记录，同步时逐项取较新的那份，谁也不会整份覆盖谁。

export const MAX_EVENTS = 1500;

export function emptyState() {
  return {
    v: 1,
    cards: {},     // 句子编号 → 卡片（见 srs.mjs）
    days: {},      // 日期 → { n: 当天练的句数, new: 当天新学的句数 }
    events: [],    // 每次作答的记录 { t, sid, verdict, types }，用来统计弱项
    vocab: {},     // 生词本：词 → { ja, zh, sid, t, u, del }
    flags: {},     // 标记有问题的句子：句子编号 → { t, u, del }
    settings: { newPerDay: 5, reviewCap: 20, retention: 0.9, look: 'auto', rate: 1, u: 0 },
    u: 0,
  };
}

function isObj(x) {
  return !!x && typeof x === 'object' && !Array.isArray(x);
}

// 把来历不明的数据（导入的文件、服务器收到的请求）整理成合法结构，坏的部分丢掉。
export function sanitizeState(raw) {
  const out = emptyState();
  if (!isObj(raw)) return out;
  if (isObj(raw.cards)) {
    for (const [sid, c] of Object.entries(raw.cards)) {
      if (!/^s\d{2}-\d{2}$/.test(sid) || !isObj(c)) continue;
      const card = {
        learned: !!c.learned,
        due: typeof c.due === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(c.due) ? c.due : '',
        lapses: Number.isFinite(c.lapses) ? Math.max(0, Math.floor(c.lapses)) : 0,
        seen: Number.isFinite(c.seen) ? Math.max(0, Math.floor(c.seen)) : 0,
        last: ['ok', 'meh', 'bad', 'skip'].includes(c.last) ? c.last : '',
        u: Number.isFinite(c.u) ? c.u : 0,
      };
      // FSRS 的记忆状态（见 srs.mjs）
      if (Number.isFinite(c.s) && c.s > 0) card.s = Math.min(36500, Math.max(0.01, c.s));
      if (Number.isFinite(c.d)) card.d = Math.min(10, Math.max(1, c.d));
      if (typeof c.lr === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(c.lr)) card.lr = c.lr;
      // 旧版固定间隔表的位置，还没换算成 s、d 的记录要靠它
      if (!card.s && Number.isInteger(c.step) && c.step >= 0) card.step = Math.min(20, c.step);
      if (c.want) card.want = true;
      if (c.easy) card.easy = true;
      out.cards[sid] = card;
    }
  }
  if (isObj(raw.days)) {
    for (const [d, v] of Object.entries(raw.days)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || !isObj(v)) continue;
      out.days[d] = {
        n: Number.isFinite(v.n) ? Math.max(0, Math.floor(v.n)) : 0,
        new: Number.isFinite(v.new) ? Math.max(0, Math.floor(v.new)) : 0,
      };
    }
  }
  if (Array.isArray(raw.events)) {
    for (const e of raw.events) {
      if (!isObj(e) || !Number.isFinite(e.t) || typeof e.sid !== 'string') continue;
      if (!['ok', 'meh', 'bad', 'skip'].includes(e.verdict)) continue;
      out.events.push({
        t: e.t,
        sid: e.sid.slice(0, 12),
        verdict: e.verdict,
        types: Array.isArray(e.types) ? e.types.filter(x => typeof x === 'string').slice(0, 6).map(x => x.slice(0, 16)) : [],
      });
    }
    out.events.sort((a, b) => a.t - b.t);
    if (out.events.length > MAX_EVENTS) out.events = out.events.slice(-MAX_EVENTS);
  }
  if (isObj(raw.vocab)) {
    for (const [k, v] of Object.entries(raw.vocab)) {
      if (!isObj(v) || typeof v.ja !== 'string') continue;
      out.vocab[k.slice(0, 80)] = {
        ja: v.ja.slice(0, 120),
        zh: typeof v.zh === 'string' ? v.zh.slice(0, 200) : '',
        sid: typeof v.sid === 'string' ? v.sid.slice(0, 12) : '',
        t: Number.isFinite(v.t) ? v.t : 0,
        u: Number.isFinite(v.u) ? v.u : 0,
        ...(v.del ? { del: true } : {}),
      };
    }
  }
  if (isObj(raw.flags)) {
    for (const [sid, f] of Object.entries(raw.flags)) {
      if (!/^s\d{2}-\d{2}$/.test(sid) || !isObj(f)) continue;
      out.flags[sid] = {
        t: Number.isFinite(f.t) ? f.t : 0,
        u: Number.isFinite(f.u) ? f.u : 0,
        ...(f.del ? { del: true } : {}),
      };
    }
  }
  if (isObj(raw.settings)) {
    const s = raw.settings;
    if ([5, 10, 15].includes(s.newPerDay)) out.settings.newPerDay = s.newPerDay;
    if (Number.isFinite(s.reviewCap)) out.settings.reviewCap = Math.max(5, Math.min(100, Math.floor(s.reviewCap)));
    // 外观：auto 跟随系统（默认），dark 深色，light 浅色。
    // 以前的版本存的是 theme，只有 dark 和 light，而且 dark 是默认值，分不出是不是自己选的，
    // 所以旧记录里只保留“浅色”，其余一律改成跟随系统。
    if (['auto', 'dark', 'light'].includes(s.look)) out.settings.look = s.look;
    else if (s.theme === 'light') out.settings.look = 'light';
    if ([0.85, 0.9, 0.95].includes(s.retention)) out.settings.retention = s.retention;
    if (Number.isFinite(s.rate)) out.settings.rate = Math.max(0.5, Math.min(1.2, s.rate));
    if (typeof s.focus === 'string' && /^s\d{2}$/.test(s.focus)) out.settings.focus = s.focus;
    if (Number.isFinite(s.u)) out.settings.u = s.u;
  }
  if (Number.isFinite(raw.u)) out.u = raw.u;
  return out;
}

// 合并两份记录。两份都必须是整理过的合法结构。
export function mergeState(a, b) {
  const out = emptyState();
  for (const sid of new Set([...Object.keys(a.cards), ...Object.keys(b.cards)])) {
    const x = a.cards[sid], y = b.cards[sid];
    out.cards[sid] = !y ? x : !x ? y : (y.u > x.u ? y : x);
  }
  for (const d of new Set([...Object.keys(a.days), ...Object.keys(b.days)])) {
    const x = a.days[d] || { n: 0, new: 0 }, y = b.days[d] || { n: 0, new: 0 };
    out.days[d] = { n: Math.max(x.n, y.n), new: Math.max(x.new, y.new) };
  }
  const seen = new Set();
  for (const e of [...a.events, ...b.events]) {
    const k = `${e.t}:${e.sid}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.events.push(e);
  }
  out.events.sort((x, y) => x.t - y.t);
  if (out.events.length > MAX_EVENTS) out.events = out.events.slice(-MAX_EVENTS);
  for (const k of new Set([...Object.keys(a.vocab), ...Object.keys(b.vocab)])) {
    const x = a.vocab[k], y = b.vocab[k];
    out.vocab[k] = !y ? x : !x ? y : (y.u > x.u ? y : x);
  }
  for (const k of new Set([...Object.keys(a.flags), ...Object.keys(b.flags)])) {
    const x = a.flags[k], y = b.flags[k];
    out.flags[k] = !y ? x : !x ? y : (y.u > x.u ? y : x);
  }
  out.settings = b.settings.u > a.settings.u ? b.settings : a.settings;
  out.u = Math.max(a.u, b.u);
  return out;
}
