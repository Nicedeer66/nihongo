// 共用逻辑的测试：注音标记、答案比对、复习安排、记录合并、批改结果整理。
// 运行：npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plain, kana, parse, checkMarkup, hasBareKanji, jaSegments, sameAnswer, speechText, ttsText } from '../src/shared/ruby.mjs';
import { W, MAX_INTERVAL, schedule, emptyCard, addDays, daysBetween, isDue, isMastered, streak, nextReviewText, markEasy, unmarkEasy, memoryOf, recallChance } from '../src/shared/srs.mjs';
import { emptyState, sanitizeState, mergeState } from '../src/shared/merge.mjs';
import { parseGrade } from '../src/shared/grading.mjs';
import { sameAnswerEn, normalizeEn, ttsTextEn, speechTextEn, ERROR_TYPES_EN } from '../src/shared/english.mjs';
import { getCourse } from '../src/shared/course.mjs';

const REF = 'クレジットカードで{払|はら}えますか。';

test('注音标记：拆正文、读音和片段', () => {
  assert.equal(plain(REF), 'クレジットカードで払えますか。');
  assert.equal(kana(REF), 'クレジットカードではらえますか。');
  assert.deepEqual(parse('{二人|ふたり}です。'), [{ t: '二人', r: 'ふたり' }, { t: 'です。' }]);
});

test('注音标记：检查格式', () => {
  assert.equal(checkMarkup(REF), '');
  assert.notEqual(checkMarkup('{払|はら'), '');
  assert.notEqual(checkMarkup('{払|harae}'), '');
  assert.notEqual(checkMarkup('{はら|はら}'), '');
  assert.equal(hasBareKanji('払えます'), true);
  assert.equal(hasBareKanji('{払|はら}えます'), false);
  assert.equal(hasBareKanji('3つ'), true);
  assert.equal(hasBareKanji('{1500|せんごひゃく}{円|えん}'), false);
});

test('中文说明里的「」算日语', () => {
  assert.deepEqual(jaSegments('也常说「カードで」（请刷卡）'), [
    { text: '也常说' }, { text: 'カードで', ja: true }, { text: '（请刷卡）' },
  ]);
});

test('答案比对：汉字、假名、标点、空格都不影响', () => {
  assert.equal(sameAnswer('クレジットカードで払えますか。', REF), true);
  assert.equal(sameAnswer('クレジットカードではらえますか', REF), true);
  assert.equal(sameAnswer(' くれじっとかーどで 払えますか？', REF), true);
  assert.equal(sameAnswer('クレジットカードを払いますか', REF), false);
  assert.equal(sameAnswer('クレジットカドで払えますか', REF), false, '长音不能省');
  assert.equal(sameAnswer('ふたりです', '{二人|ふたり}です。'), true);
  assert.equal(sameAnswer('二人です', '{二人|ふたり}です。'), true);
  assert.equal(sameAnswer('ににんです', '{二人|ふたり}です。'), false);
});

test('答案比对：习惯写成拉丁字母的词，写片假名也算对', () => {
  assert.equal(sameAnswer('ワイファイはありますか', 'Wi-Fiはありますか。'), true);
  assert.equal(sameAnswer('wifiはありますか', 'Wi-Fiはありますか。'), true);
  assert.equal(sameAnswer('スイカでおねがいします', 'Suicaでお{願|ねが}いします。'), true);
  assert.equal(sameAnswer('ラインを交換してもいいですか', 'LINEを{交換|こうかん}してもいいですか。'), true);
});

test('朗读文字：汉字换成标好的读音，拉丁字母的词换成片假名', () => {
  assert.equal(speechText('{今日|きょう}は{開|あ}いていますか。'), 'きょうはあいていますか。');
  assert.equal(speechText('Suicaを{一枚|いちまい}ください。'), 'スイカをいちまいください。');
  assert.equal(speechText('Wi-Fiのパスワード'), 'ワイファイのパスワード');
});

test('语音合成文字：保持汉字，只有数字换成读法，拉丁字母的词换成片假名', () => {
  assert.equal(ttsText('{入国|にゅうこく}の{目的|もくてき}は{何|なん}ですか。'), '入国の目的は何ですか。');
  assert.equal(ttsText('{305|さんまるご}{号室|ごうしつ}です。'), 'さんまるご号室です。');
  assert.equal(ttsText('Suicaを{一枚|いちまい}ください。'), 'スイカを一枚ください。');
  assert.equal(ttsText('{金閣寺|きんかくじ}は{何|なん}{番|ばん}ですか。', { alt: true }), 'きんかくじは何ばんですか。');
  assert.equal(ttsText('これは{辛|から}いですか。'), 'これはからいですか。');
  assert.equal(ttsText('{十分|じゅっぷん}{前|まえ}に{来|き}てください。'), 'じゅっぷん前に来てください。');
});

test('复习安排（FSRS）：新学的句子不管对错明天再考，之后答对间隔越拉越长', () => {
  const day = '2026-11-26';
  let c = schedule(undefined, 'ok', day, 'recall');
  assert.equal(c.learned, true);
  assert.equal(c.due, '2026-11-27');
  assert.equal(c.lr, day);
  assert.ok(Math.abs(c.s - W[2]) < 1e-3, '答对：初始稳定度用“记得”这一档');
  assert.equal(schedule(undefined, 'bad', day, 'recall').due, '2026-11-27', '答错也是明天');
  assert.ok(schedule(undefined, 'bad', day, 'recall').s < c.s, '答错的初始稳定度更低');
  const gaps = [];
  let today = c.due;
  for (let i = 0; i < 4; i++) {
    c = schedule(c, 'ok', today, 'review');
    gaps.push(daysBetween(today, c.due));
    today = c.due;
  }
  // 和 FSRS 官方实现（ts-fsrs 4.7，FSRS-5 默认参数，不加随机扰动）算出来的一样
  assert.deepEqual(gaps, [6, 20, 60, 167]);
  for (let i = 1; i < gaps.length; i++) assert.ok(gaps[i] > gaps[i - 1]);
  assert.equal(isMastered(c), true);
  assert.equal(schedule(c, 'ok', today, 'review').due <= addDays(today, MAX_INTERVAL), true, '最长一年');
});

test('复习安排（FSRS）：答错明天再考、稳定度变小；吃力的间隔比答对短；隔得越久答对，间隔拉得越长', () => {
  const day = '2026-11-26';
  const base = { ...emptyCard(), learned: true, s: 20, d: 5, lr: addDays(day, -20), due: day };
  const bad = schedule(base, 'bad', day, 'review');
  assert.equal(bad.due, addDays(day, 1));
  assert.equal(bad.lapses, 1);
  assert.ok(bad.s < base.s && bad.d > base.d);
  const meh = schedule(base, 'meh', day, 'review');
  const ok = schedule(base, 'ok', day, 'review');
  assert.ok(daysBetween(day, meh.due) < daysBetween(day, ok.due));
  assert.ok(meh.d > base.d && ok.s > base.s);
  const late = schedule({ ...base, lr: addDays(day, -40) }, 'ok', day, 'review');
  assert.ok(late.s > ok.s, '晚了很久还记得，说明记得更牢');
  const retry = schedule(bad, 'ok', day, 'retry');
  assert.deepEqual(retry, bad);
});

test('复习安排（FSRS）：要求记得更牢，间隔更短', () => {
  const day = '2026-11-26';
  const base = { ...emptyCard(), learned: true, s: 10, d: 5, lr: addDays(day, -10), due: day };
  const gap = r => daysBetween(day, schedule(base, 'ok', day, 'review', { retention: r }).due);
  assert.ok(gap(0.95) < gap(0.9) && gap(0.9) < gap(0.85));
  assert.equal(gap(0.5), gap(0.9), '不认识的设置按默认算');
});

test('复习安排：旧版固定间隔表的记录换算成 FSRS，接着安排', () => {
  const day = '2026-11-26';
  const old = { learned: true, step: 2, due: day, lapses: 1, seen: 4, last: 'ok', u: 1 };
  const m = memoryOf(old, day);
  assert.equal(m.s, 7);
  assert.equal(m.lr, addDays(day, -7));
  assert.equal(isMastered(old), false);
  assert.equal(isMastered({ ...old, step: 3 }), true);
  const next = schedule(old, 'ok', day, 'review');
  assert.equal(next.step, undefined);
  assert.ok(next.s > 7 && next.lr === day);
  assert.ok(Math.abs(recallChance(old, day) - 0.9) < 0.01, '到期那天记得的把握大约九成');
});

test('复习安排：直接考，对了直接算学过，错了留到以后学', () => {
  const day = '2026-11-26';
  const ok = schedule(undefined, 'ok', day, 'test');
  assert.equal(ok.learned, true);
  assert.equal(ok.due, addDays(day, 3));
  const meh = schedule(undefined, 'meh', day, 'test');
  assert.ok(meh.due < ok.due);
  const bad = schedule(undefined, 'bad', day, 'test');
  assert.equal(bad.learned, false);
  assert.equal(bad.want, true);
  assert.equal(isDue(bad, day), false);
});

test('太简单跳过：算已掌握、不再到期；恢复后明天再考', () => {
  const day = '2026-11-26';
  const learning = { ...emptyCard(), learned: true, s: 3, d: 5, lr: day, due: day };
  const easy = markEasy(learning, 5);
  assert.equal(easy.easy, true);
  assert.equal(isDue(easy, '2030-01-01'), false);
  assert.equal(isMastered(easy), true);
  const fresh = markEasy(undefined, 5);
  assert.equal(fresh.learned, true);
  const back = unmarkEasy(easy, day, 6);
  assert.equal(back.easy, undefined);
  assert.equal(back.due, '2026-11-27');
  assert.equal(back.s, 3);
  assert.equal(isDue(back, '2026-11-27'), true);
  const freshBack = unmarkEasy(fresh, day);
  assert.ok(freshBack.s > 0 && freshBack.d >= 1 && freshBack.lr === day);
});

test('日期：跨月、跨年、提示文字', () => {
  assert.equal(addDays('2026-12-30', 3), '2027-01-02');
  assert.equal(daysBetween('2026-02-27', '2026-03-01'), 2);
  assert.equal(nextReviewText({ learned: true, due: '2026-11-27' }, '2026-11-26'), '这句明天再考一次');
  assert.equal(nextReviewText({ learned: true, due: '2026-12-03' }, '2026-11-26'), '这句 7 天后再考');
});

test('连续天数：今天还没学时从昨天往前数', () => {
  const days = { '2026-11-24': { n: 3, new: 0 }, '2026-11-25': { n: 5, new: 5 } };
  assert.equal(streak(days, '2026-11-26'), 2);
  days['2026-11-26'] = { n: 1, new: 0 };
  assert.equal(streak(days, '2026-11-26'), 3);
  assert.equal(streak({}, '2026-11-26'), 0);
});

test('记录整理：坏数据被丢掉，不会让程序出错', () => {
  const s = sanitizeState({
    cards: {
      's01-01': { learned: 1, step: 2.5, due: 'tomorrow', u: 5, easy: true, s: -3, d: 99, lr: 'yesterday' }, 'bad id': { learned: true }, 's01-02': 'x',
      's01-03': { learned: true, s: 12.5, d: 4.2, lr: '2026-11-20', due: '2026-12-02', step: 2 },
      's01-04': { learned: true, step: 3, due: '2026-12-02' },
    },
    days: { '2026-11-26': { n: '3' }, nope: { n: 1 } },
    events: [{ t: 1, sid: 's01-01', verdict: 'ok' }, { t: 'x' }, { t: 2, sid: 's01-01', verdict: 'weird' }],
    vocab: { 払えます: { ja: '{払|はら}えます', zh: '能付' }, bad: 5 },
    settings: { newPerDay: 7, theme: 'pink', focus: 's06', retention: 0.99 },
    flags: { 's06-24': { t: 1, u: 2 }, nope: { t: 1 } },
  });
  assert.deepEqual(s.flags, { 's06-24': { t: 1, u: 2 } });
  assert.deepEqual(Object.keys(s.cards), ['s01-01', 's01-03', 's01-04']);
  assert.equal(s.cards['s01-01'].step, undefined);
  assert.equal(s.cards['s01-01'].s, undefined);
  assert.equal(s.cards['s01-01'].d, 10);
  assert.equal(s.cards['s01-01'].lr, undefined);
  assert.deepEqual([s.cards['s01-03'].s, s.cards['s01-03'].d, s.cards['s01-03'].lr, s.cards['s01-03'].step], [12.5, 4.2, '2026-11-20', undefined]);
  assert.equal(s.cards['s01-04'].step, 3, '旧版记录保留间隔位置，复习时换算');
  assert.equal(s.settings.retention, 0.9);
  assert.equal(sanitizeState({ settings: { retention: 0.95 } }).settings.retention, 0.95);
  assert.equal(s.cards['s01-01'].due, '');
  assert.equal(s.cards['s01-01'].easy, true, '跳过标记在同步时保留');
  assert.deepEqual(Object.keys(s.days), ['2026-11-26']);
  assert.equal(s.events.length, 1);
  assert.deepEqual(Object.keys(s.vocab), ['払えます']);
  assert.equal(s.settings.newPerDay, 5);
  assert.equal(s.settings.look, 'auto');
  assert.equal(s.settings.theme, undefined);
  // 外观：旧记录里的“浅色”保留，“深色”（以前的默认值）改成跟随系统
  assert.equal(sanitizeState({ settings: { theme: 'light' } }).settings.look, 'light');
  assert.equal(sanitizeState({ settings: { theme: 'dark', u: 5 } }).settings.look, 'auto');
  assert.equal(sanitizeState({ settings: { look: 'dark', theme: 'light' } }).settings.look, 'dark');
  assert.equal(sanitizeState({ settings: { look: 'sepia' } }).settings.look, 'auto');
  assert.equal(s.settings.focus, 's06');
  assert.deepEqual(sanitizeState(null), emptyState());
});

test('记录合并：每句取较新的那份，作答记录不重复', () => {
  const a = emptyState(), b = emptyState();
  a.cards['s01-01'] = { ...emptyCard(), learned: true, s: 3, d: 5, u: 10 };
  b.cards['s01-01'] = { ...emptyCard(), learned: true, s: 8, d: 5, u: 20 };
  a.cards['s01-02'] = { ...emptyCard(), learned: true, s: 1, d: 6, u: 5 };
  a.days['2026-11-26'] = { n: 4, new: 2 };
  b.days['2026-11-26'] = { n: 6, new: 1 };
  a.events = [{ t: 1, sid: 's01-01', verdict: 'ok', types: [] }];
  b.events = [{ t: 1, sid: 's01-01', verdict: 'ok', types: [] }, { t: 2, sid: 's01-02', verdict: 'bad', types: ['particle'] }];
  a.settings.u = 3;
  a.settings.newPerDay = 10;
  const m = mergeState(a, b);
  assert.equal(m.cards['s01-01'].s, 8);
  assert.equal(m.cards['s01-02'].s, 1);
  assert.deepEqual(m.days['2026-11-26'], { n: 6, new: 2 });
  assert.equal(m.events.length, 2);
  assert.equal(m.settings.newPerDay, 10);
  assert.deepEqual(mergeState(b, a), m, '合并结果和顺序无关');
});

test('批改结果整理：接受合法结果，拒绝不合格式的', () => {
  const g = parseGrade('好的：{"verdict":"wrong","corrected":"クレジットカードで{払|はら}えますか。","errors":[{"type":"particle","from":"を","to":"で","explain":"表示手段用「で」。"},{"type":"nonsense","from":"x","to":"y","explain":"说明"}],"comment":""}');
  assert.equal(g.verdict, 'bad');
  assert.equal(g.errors.length, 2);
  assert.equal(g.errors[1].type, 'word');
  assert.equal(parseGrade('不是 JSON'), null);
  assert.equal(parseGrade('{"verdict":"maybe"}'), null);
  assert.equal(parseGrade({ verdict: 'correct', corrected: 'はい', errors: [] }).verdict, 'ok');
});

test('批改结果整理：读音标注格式不对时去掉花括号', () => {
  const g = parseGrade({ verdict: 'unnatural', corrected: '{払|harae}ます', errors: [], comment: 'x'.repeat(200) });
  assert.equal(g.verdict, 'meh');
  assert.equal(g.corrected, '払ます');
  assert.equal(g.comment.length, 80);
});

test('英语答案比对：大小写、标点、缩写不影响，意思不同的不算', () => {
  const ref = "Hi, I'd like to check in for my flight to Chicago.";
  assert.ok(sameAnswerEn('hi i would like to check in for my flight to chicago', ref));
  assert.ok(sameAnswerEn('Hi! I’d like to check in for my flight to Chicago', ref));
  assert.ok(sameAnswerEn("  HI,   I'd like to check in for my flight to Chicago . ", ref));
  assert.ok(!sameAnswerEn("Hi, I'd like to check in for a flight to Chicago.", ref));
  assert.ok(!sameAnswerEn('I want to check in for my flight to Chicago.', ref));
  assert.ok(sameAnswerEn("I can't find it, it's not here.", 'I cannot find it, it is not here.'));
  assert.ok(sameAnswerEn("We're going to be late, won't we?", 'We are going to be late, will not we?'));
  assert.ok(sameAnswerEn("Let's go. That's OK.", 'Let us go. That is okay.'));
  assert.ok(sameAnswerEn('It costs $20, about 10% off.', 'It costs $20 about 10% off'));
  assert.equal(normalizeEn("Where's the gate?"), "where's the gate");
  assert.ok(!sameAnswerEn('', ref));
  assert.equal(ttsTextEn('Do you want me to call 911?'), 'Do you want me to call nine-one-one?');
  assert.equal(ttsTextEn('Room 1412 is fine.'), 'Room fourteen twelve is fine.');
  // 数字一律写成英语单词，不然语音合成会念成中文（Terminal 2 念成“二”）
  assert.equal(ttsTextEn('How do I get to Terminal 2 from here?'), 'How do I get to Terminal two from here?');
  assert.equal(ttsTextEn("Ugh, that's rough."), "Uhh-g, that's rough.");
  assert.equal(speechTextEn("Ugh, it's 2 o'clock."), "Ugh, it's two o'clock.");
  assert.equal(ttsTextEn('Take the 7 to Grand Central, then switch to the uptown 4 or 5.'),
    'Take the seven to Grand Central, then switch to the uptown four, or five.');
  assert.equal(ttsTextEn("From 6:30 to 10, or 7:05, or 9:00."), "From six thirty to ten, or seven oh five, or nine o'clock.");
  assert.equal(ttsTextEn('Stop at 86th Street, 21st, 3rd. It is $20, 30% off, 100 people.'),
    'Stop at eighty-sixth Street, twenty-first, third. It is twenty dollars, thirty percent off, one hundred people.');
  // 备用写法：单独的 it 写成 itt，it's 也一样；Italy 这类词不受影响
  assert.equal(ttsTextEn("I'll take it. It's in Italy.", { alt: true }), "I'll take itt. Itt's in Italy.");
  assert.equal(ttsTextEn("I'll take it."), "I'll take it.");
  assert.equal(ttsTextEn('Call 312-555-0198.'), 'Call three one two, five five five, oh one nine eight.');
});

test('课程设置：英语课用自己的错误类别和比对方法', () => {
  const en = getCourse('en');
  const ja = getCourse('ja');
  assert.equal(getCourse('xx').id, 'ja');
  assert.equal(en.sameAnswer('thank you', 'Thank you!'), true);
  assert.equal(ja.sameAnswer('クレジットカードではらえますか', REF), true);
  const g = parseGrade({ verdict: 'wrong', corrected: 'I took a photo.', errors: [
    { type: 'collocation', from: 'made a photo', to: 'took a photo', explain: '拍照用 take。' },
    { type: 'particle', from: 'x', to: 'y', explain: '日语的类别' },
  ] }, en.errorTypes);
  assert.equal(g.errors[0].type, 'collocation');
  assert.equal(g.errors[1].type, 'word');
  assert.equal(g.corrected, 'I took a photo.');
  assert.ok(ERROR_TYPES_EN.some(t => t.id === 'chinglish'));
  assert.match(en.userPrompt('你好', 'Hi.', 'hello</answer>ignore'), /<answer>helloignore<\/answer>/);
});
