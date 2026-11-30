// 网站有三种运行方式，由构建时的 __MODE__ 决定：
//   server    正式部署。登录、同步、AI 批改都走自己的服务器（server/server.mjs）
//   artifact  在线试用页。同步和 AI 批改用 claude.ai 给页面提供的能力
//   static    纯本地。不同步，回翻后自己对照打分
import { parseGrade } from '../shared/grading.mjs';
import { course } from './course.mjs';
import { sanitizeState, mergeState } from '../shared/merge.mjs';

export const MODE = __MODE__;

// —— 正式部署：自己的服务器 ——

class ApiError extends Error {
  constructor(status) {
    super('HTTP ' + status);
    this.status = status;
  }
}

async function api(path, method = 'GET', body) {
  const res = await fetch('api' + path, {
    method,
    credentials: 'same-origin',
    headers: body ? { 'content-type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new ApiError(res.status);
  return res.json();
}

export async function login(passphrase) {
  try {
    await api('/login', 'POST', { passphrase });
    return '';
  } catch (e) {
    if (e.status === 401) return '口令不对';
    if (e.status === 429) return '试的次数太多了，过几分钟再试';
    return '连不上服务器，稍后再试';
  }
}

export async function logout() {
  try {
    await api('/logout', 'POST', {});
  } catch {
    // 退出失败也照样回到登录页
  }
}

const serverRemote = {
  async pull() {
    return (await api('/state')).state;
  },
  async push(state) {
    return (await api('/state', 'PUT', { state })).state;
  },
};

async function serverGrader(sentence, answer) {
  const res = await api('/grade', 'POST', { sid: sentence.id, answer });
  return res.grade || null;
}

// —— 在线试用页：claude.ai 提供的存储和批改 ——

async function artifactPlatform() {
  const claude = window.claude;
  if (!claude || typeof claude.use !== 'function') return {};
  const [db, user, sample] = await Promise.all([claude.use('db'), claude.use('user'), claude.use('sample')]);
  const out = {};
  const uid = user ? await user.id() : null;
  if (db && uid) {
    // 每个人的记录放在自己名下的私有位置，别人看不到。作答记录单独一份，避免单个文档过大。
    // 记录整份存成一段 JSON 文字：生词本用外语词当键名，直接存成字段可能不被接受。
    const mainDoc = db.doc(`data/users/${uid}/main`);
    const eventsDoc = db.doc(`data/users/${uid}/events`);
    const parse = snap => {
      try {
        return snap.exists ? JSON.parse(snap.data().json) : null;
      } catch {
        return null;
      }
    };
    const read = async () => {
      const [m, e] = await Promise.all([mainDoc.get(), eventsDoc.get()]);
      const main = parse(m);
      if (!main) return null;
      const events = parse(e);
      return { ...main, events: Array.isArray(events) ? events : [] };
    };
    out.remote = {
      pull: read,
      async push(state) {
        // 先取回再合并，免得覆盖另一台设备刚写入的记录
        const theirs = await read();
        const merged = theirs ? mergeState(sanitizeState(state), sanitizeState(theirs)) : sanitizeState(state);
        const { events, ...main } = merged;
        await mainDoc.set({ v: 1, json: JSON.stringify(main) });
        await eventsDoc.set({ v: 1, json: JSON.stringify(events) });
        return merged;
      },
    };
  }
  if (sample) {
    out.grader = async (sentence, answer) => {
      const data = await sample.json(`${course.systemPrompt}\n\n${course.userPrompt(sentence.zh, sentence.ja, answer)}`, { modelTier: 'quick' });
      return parseGrade(data, course.errorTypes);
    };
  }
  return out;
}

// 返回 { remote, grader, needLogin }。remote 和 grader 没有时为 undefined。
export async function initPlatform() {
  if (MODE === 'server') {
    try {
      await api('/me');
      return { remote: serverRemote, grader: serverGrader };
    } catch (e) {
      if (e.status === 401) return { needLogin: true, remote: serverRemote, grader: serverGrader };
      // 服务器暂时连不上：先用本机记录，同步会在之后重试
      return { remote: serverRemote, grader: serverGrader };
    }
  }
  if (MODE === 'artifact') {
    try {
      return await artifactPlatform();
    } catch {
      return {};
    }
  }
  return {};
}

// 把一段文字存成文件交给用户。在线试用页里要经过 claude.ai 的确认框。
export async function saveFile(filename, text) {
  if (MODE === 'artifact' && window.claude && typeof window.claude.use === 'function') {
    try {
      const downloads = await window.claude.use('downloads');
      if (downloads) {
        await downloads.save({ filename, data: text });
        return true;
      }
    } catch {
      return false;
    }
  }
  try {
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
  } catch {
    return false;
  }
}
