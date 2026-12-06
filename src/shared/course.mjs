// 课程设置：日语和英语共用同一套程序，差别都集中在这里。
// 句子内部统一用 ja 字段存“要学的那句外语”（英语句子打包时从 en 换过来），
// 所以页面、复习、同步的代码不用分两份。
import { sameAnswer as sameAnswerJa, speechText as speechJa, ttsText as ttsJa, normalize, plain } from './ruby.mjs';
import { ERROR_TYPES, SYSTEM_PROMPT, userPrompt } from './grading.mjs';
import { sameAnswerEn, normalizeEn, ttsTextEn, speechTextEn, ERROR_TYPES_EN, SYSTEM_PROMPT_EN, userPromptEn } from './english.mjs';

const JA = {
  id: 'ja',
  lang: 'ja',
  langName: '日语',
  title: '日语回翻',
  ruby: true,          // 句子带注音标记
  shadowing: false,    // 跟读录音
  wordsLabel: '逐词',
  inputHint: '汉字写不出来可以用假名',
  flagHint: '练习时觉得哪句日语、读音或解释不对',
  storageKey: 'nihongo.state.v1',
  themeColor: { light: '#EFECE4', dark: '#15171C' },   // 手机浏览器顶栏的颜色，和页面底色一致
  fileName: 'nihongo',
  voiceLang: /^ja([-_]|$)/i,
  voiceNames: /kyoko|o-ren|nanami|haruka|google/i,
  vocabTypes: ['word'],
  errorTypes: ERROR_TYPES,
  systemPrompt: SYSTEM_PROMPT,
  userPrompt,
  sameAnswer: sameAnswerJa,
  norm: t => normalize(plain(t)),   // 粗略比较两句话是否一样（结果页用）
  speechText: speechJa,
  ttsText: ttsJa,
};

const EN = {
  id: 'en',
  lang: 'en',
  langName: '英语',
  title: '英语回翻',
  ruby: false,
  shadowing: true,
  wordsLabel: '重点表达',
  inputHint: '大小写和标点不用管，缩写写不写都行',
  flagHint: '练习时觉得哪句英语不地道、翻译或解释不对',
  storageKey: 'english.state.v1',
  themeColor: { light: '#F2F2F0', dark: '#000000' },
  fileName: 'english',
  voiceLang: /^en[-_]us/i,
  voiceNames: /samantha|ava|allison|google us|jenny|aria/i,
  vocabTypes: ['word', 'collocation'],
  errorTypes: ERROR_TYPES_EN,
  systemPrompt: SYSTEM_PROMPT_EN,
  userPrompt: userPromptEn,
  sameAnswer: sameAnswerEn,
  norm: normalizeEn,
  speechText: speechTextEn,
  ttsText: ttsTextEn,
};

export const COURSES = { ja: JA, en: EN };

export function getCourse(id) {
  return COURSES[id] || JA;
}
