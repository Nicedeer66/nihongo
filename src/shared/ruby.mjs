// 注音标记 {漢字|よみ} 的解析。网页、服务器和校验脚本共用这一份。

const RUBY = /\{([^{}|]+)\|([^{}|]+)\}/g;
// 汉字、々〆ヶ、半角和全角数字
const KANJI = /[㐀-䶿一-鿿豈-﫿々〆0-9０-９]/;
const KANJI_ALL = /^[㐀-䶿一-鿿豈-﫿々〆ヶ0-9０-９]+$/;
const KANA_ALL = /^[぀-ゟ゠-ヿー]+$/;

// 去掉注音，只留正文：{払|はら}えます → 払えます
export function plain(text) {
  return String(text).replace(RUBY, '$1');
}

// 全部换成读音：{払|はら}えます → はらえます
export function kana(text) {
  return String(text).replace(RUBY, '$2');
}

// 拆成片段：[{t:'クレジットカードで'}, {t:'払', r:'はら'}, {t:'えますか。'}]
export function parse(text) {
  const out = [];
  let last = 0;
  const s = String(text);
  for (const m of s.matchAll(RUBY)) {
    if (m.index > last) out.push({ t: s.slice(last, m.index) });
    out.push({ t: m[1], r: m[2] });
    last = m.index + m[0].length;
  }
  if (last < s.length) out.push({ t: s.slice(last) });
  return out;
}

// 标记是否成对、读音是否是假名。没问题返回空字符串。
export function checkMarkup(text) {
  const s = String(text);
  const rest = s.replace(RUBY, '');
  if (/[{}|]/.test(rest)) return '的注音标记不成对';
  for (const m of s.matchAll(RUBY)) {
    if (!KANJI_ALL.test(m[1])) return `的注音标记里「${m[1]}」不全是汉字或数字`;
    if (!KANA_ALL.test(m[2])) return `的读音「${m[2]}」不是假名`;
  }
  return '';
}

// 括号外是否还有汉字或数字
export function hasBareKanji(text) {
  return KANJI.test(String(text).replace(RUBY, ''));
}

// 把中文说明按「」拆开，「」里的算日语：
// '也常说「カードで」（请刷卡）' → [{text:'也常说'}, {text:'カードで', ja:true}, {text:'（请刷卡）'}]
export function jaSegments(text) {
  const out = [];
  const s = String(text);
  const re = /「([^「」]*)」/g;
  let last = 0;
  for (const m of s.matchAll(re)) {
    if (m.index > last) out.push({ text: s.slice(last, m.index) });
    out.push({ text: m[1], ja: true });
    last = m.index + m[0].length;
  }
  if (last < s.length) out.push({ text: s.slice(last) });
  return out;
}

// 比较答案用：去掉空白和标点，片假名转平假名，全角字母数字转半角。
export function normalize(text) {
  return String(text)
    .normalize('NFKC')
    .replace(/[\s　。、，．,.!！?？「」『』（）()・~〜…\-]/g, '')
    .replace(/[ァ-ヶ]/g, c => String.fromCharCode(c.charCodeAt(0) - 0x60))
    .toLowerCase();
}

// 学习者的答案是否和这句话一致。汉字写成假名也算对。
// 做法：把参考句里每个带注音的词，在答案里出现的地方换成读音，再整句比较读音。
export function sameAnswer(answer, reference) {
  let a = String(answer);
  const pairs = parse(reference).filter(x => x.r).sort((x, y) => y.t.length - x.t.length);
  for (const p of pairs) a = a.split(p.t).join(p.r);
  return loan(normalize(a)) === loan(normalize(kana(reference)));
}

// 日语里习惯写成拉丁字母的词，学习者写成片假名也算同一个词
const LOAN = [['わいふぁい', 'wifi'], ['すいか', 'suica'], ['ぱすも', 'pasmo'], ['いこか', 'icoca'], ['えーてぃーえむ', 'atm'],
  ['じぇいあーる', 'jr'], ['じぇーあーる', 'jr'], ['らいん', 'line'], ['あいしー', 'ic'], ['きゅーあーる', 'qr']];
function loan(text) {
  let t = text;
  for (const [k, v] of LOAN) t = t.split(k).join(v);
  return t;
}

// 朗读用的文字：汉字换成标好的读音，拉丁字母的词换成片假名。
// 语音合成按这段文字念，读音就和页面上的注音一致，不会自己猜错（比如把「開いて」念成「ひらいて」）。
const SPOKEN = [['Wi-Fi', 'ワイファイ'], ['Suica', 'スイカ'], ['ICOCA', 'イコカ'], ['PASMO', 'パスモ'], ['ATM', 'エーティーエム'],
  ['JR', 'ジェイアール'], ['LINE', 'ライン'], ['QR', 'キューアール'], ['IC', 'アイシー']];
export function speechText(text) {
  let t = kana(text);
  for (const [latin, katakana] of SPOKEN) t = t.split(latin).join(katakana);
  return t;
}

// 交给 DeepSeek 语音合成的文字：保持平常带汉字的写法，让模型按上下文念。
// 实测整句换成假名反而会念错（「…はなんですか」被念成「なに」），带汉字时是对的。
// 只有数字换成标好的读法（房间号「305」要念「さんまるご」），拉丁字母的词换成片假名。
// 有几种常见读法、模型容易挑错的词（TTS_READING），也换成标好的读法：「辛い」会被念成「つらい」，
// 「十分」会被念成「じゅうぶん」。这类错语音识别查不出来（识别结果还是同样的汉字），只能预先避开。
// 表里写的是注音标记里的汉字部分，比如 {辛|から}い 写「辛」。往表里加词以后，用到它的句子要重新生成音频。
// alt：备用写法，汉字词全换成标好的读音（带「何」的除外）。个别句子按汉字重做几次还念错时用（tools/tts.mjs --alt）。
export const TTS_READING = new Set([
  '辛', '方', '入', '空', '降', '開', '生', '間', '後', '人気', '上手', '下手', '大人', '金閣寺', '白川郷', '富士山',
  '最後尾', '番号札', '今日中', '風邪', '風邪薬',
  '十分', '三十分', '四時', '四時半', '四人', '四日', '四番', '三日', '八日', '一日', '一日中', '五日間', '一人', '二人', '一人暮',
]);
// 按注音也念不清的个别词，换一种写法交给语音合成（实测：「しききん」念得像「しきん」）
export const TTS_SPELLING = new Map([['敷金', '敷き金']]);
export function ttsText(text, { alt = false } = {}) {
  const useReading = p => p.r && (/[0-9０-９]/.test(p.t) || TTS_READING.has(p.t) || (alt && !p.t.includes('何')));
  let t = parse(text).map(p => TTS_SPELLING.get(p.t) || (useReading(p) ? p.r : p.t)).join('');
  for (const [latin, katakana] of SPOKEN) t = t.split(latin).join(katakana);
  return t;
}
