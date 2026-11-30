// 批改一次回翻。先在本机比对（和原句或备选说法一致就直接判对，不花钱也不用联网），
// 不一致再交给 AI。AI 不可用或出错时返回 null，页面改成对照原句自己打分。
import { course } from './course.mjs';

const sameAnswer = course.sameAnswer;

let grader = null;
let disabled = false;

export function setGrader(fn) {
  grader = fn || null;
  disabled = false;
}

export function aiAvailable() {
  return !!grader && !disabled;
}

// 这些错误说明这次打开页面期间 AI 都用不了，之后不再尝试
const PERMANENT = ['not_granted', 'sampling_disabled', 'not_declared', 'capability_disabled', 'capability_removed'];

export async function gradeAnswer(sentence, answer) {
  const a = String(answer).trim();
  if (sameAnswer(a, sentence.ja)) return { verdict: 'ok', by: 'local', errors: [], corrected: '', comment: '' };
  for (const alt of sentence.alt || []) {
    if (sameAnswer(a, alt.ja)) return { verdict: 'ok', by: 'local', matchedAlt: alt.ja, errors: [], corrected: '', comment: '' };
  }
  if (!aiAvailable()) return null;
  try {
    const g = await grader(sentence, a);
    return g ? { ...g, by: 'ai' } : null;
  } catch (e) {
    if (e && PERMANENT.includes(e.code)) disabled = true;
    return null;
  }
}
