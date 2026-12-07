// 在真的浏览器里把网站走一遍。需要先 npm run build（npm run test:e2e 会自动先构建）。
// 第一部分用纯本地版，第二部分起一个临时服务器，测登录、AI 批改（假的 AI 接口）和两台设备同步。
// 加 SHOTS=目录 可以把各个页面截图存下来。
import assert from 'node:assert/strict';
import http from 'node:http';
import { createRequire } from 'node:module';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createApp, readConfig } from '../server/server.mjs';
import { kana, plain } from '../src/shared/ruby.mjs';
import { daysBetween } from '../src/shared/srs.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
assert.ok(existsSync(join(dist, 'index.html')), '先运行 npm run build');
const content = JSON.parse(readFileSync(join(dist, 'content.json'), 'utf8'));
const byId = new Map();
for (const scene of content.scenes) for (const g of scene.groups) for (const s of g.sentences) byId.set(s.id, s);

const shots = process.env.SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
let shotN = 0;
async function shot(page, name) {
  if (!shots) return;
  shotN += 1;
  await page.screenshot({ path: join(shots, `${String(shotN).padStart(2, '0')}-${name}.png`), fullPage: true });
}
const step = name => console.log('  ✓ ' + name);

function watch(page, problems) {
  page.on('pageerror', e => problems.push('页面报错：' + e.message));
  page.on('console', m => {
    if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) problems.push('控制台报错：' + m.text());
  });
}

const current = page => page.evaluate(() => {
  const s = window.__nihongo.session();
  return s && s.current ? { ...s.current, i: s.i, total: s.queue.length } : null;
});
const state = page => page.evaluate(() => JSON.parse(JSON.stringify(window.__nihongo.getState())));

// 学完一组新句（听不到声音的环境里从“读”开始）
async function learnGroup(page) {
  let n = 0;
  for (;;) {
    const item = await current(page);
    if (!item || item.mode !== 'learn') break;
    await page.waitForSelector('.stepper');
    if (await page.locator('.footer >> text=显示原文').count()) await page.click('.footer >> text=显示原文');
    await page.click('.footer >> text=显示意思');
    await page.waitForSelector('.words');
    await page.click('.footer .btn-primary');
    n += 1;
  }
  return n;
}

// 做完当前这一项回翻。how: 'right' 写对，'wrong' 写错，'skip' 点不会
async function answerItem(page, how, onResult) {
  const item = await current(page);
  const s = byId.get(item.sid);
  if (s.type === 'hear') {
    await page.click('.footer >> text=显示意思');
    await page.click(how === 'right' ? '.footer >> text=听懂了' : '.footer >> text=没听懂');
    return { s, item };
  }
  await page.waitForSelector('#answer');
  if (how === 'skip') {
    await page.click('text=不会，看答案');
  } else {
    await page.fill('#answer', how === 'right' ? kana(s.ja) : 'これはてすとをです');
    await page.click('.actions >> text=提交');
  }
  await page.waitForSelector('.result-grid');
  if (onResult) await onResult(s, item);
  if (await page.locator('.choices').count() && !(await page.locator('.footer .btn-primary').isEnabled())) {
    await page.click('.choice >> text=写错了');
    await page.click('.chip >> text=助词');
  }
  await page.click('.footer .btn-primary');
  return { s, item };
}

async function staticFlow(browser) {
  console.log('纯本地版');
  const problems = [];
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, acceptDownloads: true });
  const page = await context.newPage();
  watch(page, problems);
  await page.goto(pathToFileURL(join(dist, 'static.html')).href);
  await page.waitForSelector('text=今天的练习');
  assert.equal(await page.evaluate(() => window.__nihongo.MODE), 'static');
  await shot(page, 'today-first');
  step('今日页打开');

  await page.click('.task-card >> text=开始');
  await page.waitForSelector('.stepper');
  if (content.audio.length) {
    assert.equal((await page.locator('.step.now').innerText()).trim(), '听', '有音频时先从“听”开始');
    await page.click('.footer >> text=显示原文');
  }
  await page.click('.word');
  await page.waitForSelector('.word-pop');
  await shot(page, 'learn-read');
  await page.click('.footer >> text=显示意思');
  await page.click('.star');
  await shot(page, 'learn-know');
  assert.equal(Object.keys((await state(page)).vocab).length, 1, '点星号后生词本里有一个词');
  await page.click('.footer .btn-primary');
  assert.equal(await learnGroup(page), 4);
  step('学完一组 5 句，点词看解释，收了一个生词');

  // 回翻：第一句写对，第二句写错，其余写对。听懂的句子直接点听懂了。
  let said = 0;
  let sawSelf = false, sawGood = false;
  for (;;) {
    const item = await current(page);
    if (!item) break;
    const s = byId.get(item.sid);
    const how = s.type === 'say' && said === 1 && item.mode !== 'retry' ? 'wrong' : 'right';
    if (s.type === 'say') said += 1;
    await answerItem(page, how, async () => {
      if (how === 'wrong') {
        assert.equal(await page.locator('.choices').count(), 1, '没有 AI 时让人自己打分');
        await shot(page, 'result-self');
        sawSelf = true;
      } else {
        assert.equal((await page.locator('.verdict.good').innerText()).trim(), '写对了');
        if (!sawGood) await shot(page, 'result-right');
        sawGood = true;
      }
    });
  }
  assert.ok(sawGood, '至少有一句本机直接判对');
  await page.waitForSelector('text=这一组练完了');
  await shot(page, 'summary');
  let st = await state(page);
  const learned = Object.values(st.cards).filter(c => c.learned).length;
  assert.equal(learned, 5, '5 句都算学过');
  const day = Object.values(st.days)[0];
  assert.equal(day.new, 5);
  if (sawSelf) {
    assert.ok(st.events.some(e => e.verdict === 'bad' && e.types.includes('particle')), '写错的那句记下了错误类别');
  }
  step('回翻完一组：写对的直接判对，写错的自己打分并重试，小结正确');

  await page.click('.footer >> text=回到今日');
  await page.waitForSelector('text=今天已经新学 5 句');
  await shot(page, 'today-after');
  await page.reload();
  await page.waitForSelector('text=今天已经新学 5 句');
  step('刷新后记录还在');

  // 把复习日期改到今天，模拟第二天
  await page.evaluate(() => window.__nihongo.update(s => { for (const c of Object.values(s.cards)) c.due = '2020-01-01'; }));
  await page.waitForSelector('text=复习 5 句');
  await page.click('.task-card >> text=开始复习');
  await answerItem(page, 'right');
  await answerItem(page, 'skip');
  st = await state(page);
  assert.ok(Object.values(st.cards).some(c => c.last === 'ok' && c.s > 3 && c.lr && c.due > c.lr && daysBetween(c.lr, c.due) > 1), '复习答对的句子间隔拉长');
  await page.click('.topbar .icon-btn');
  await page.waitForSelector('text=今天的练习');
  step('到期的句子进入复习，答对拉长间隔，可以中途退出');

  await page.click('.tabbar >> text=句库');
  await page.waitForSelector('h1:has-text("句库")');
  await shot(page, 'library');
  assert.equal(await page.locator('.scene-row').count(), content.scenes.length);
  await page.locator('.scene-row').nth(1).locator('text=直接考').click();
  const first = await answerItem(page, 'right');
  await answerItem(page, 'wrong');
  st = await state(page);
  assert.equal(st.cards[first.s.id].learned, true, '直接考答对的算学过');
  assert.ok(st.cards[first.s.id].s > 0 && daysBetween(st.cards[first.s.id].lr, st.cards[first.s.id].due) >= 3, '按 FSRS 定下记忆状态');
  await page.click('.topbar .icon-btn');
  await page.waitForSelector('h1:has-text("句库")');
  step('直接考：答对的句子直接算学过');

  await page.locator('.scene-main').first().click();
  await page.waitForSelector('.sentence-row');
  await shot(page, 'scene');
  await page.locator('.sentence-row').first().click();
  await page.waitForSelector('.words');
  await page.click('.flag:not(.easy-toggle)');
  await page.waitForSelector('.flag.on');
  await shot(page, 'sentence');
  assert.equal(Object.keys((await state(page)).flags).length, 1, '标记了一句有问题');
  // 语法从底部弹出，关掉后还在原来的句子上
  const sentenceHash = await page.evaluate(() => location.hash);
  await page.locator('.grammar-rows .row-link').first().click();
  await page.waitForSelector('.sheet .explain');
  await shot(page, 'grammar-sheet');
  await page.click('.sheet-close');
  assert.equal(await page.evaluate(() => location.hash), sentenceHash, '关掉语法说明后还在原来的句子');
  // 从弹出框进语法详情页，返回回到句子；再返回回到场景页
  await page.locator('.grammar-rows .row-link').first().click();
  await page.click('.sheet-link');
  await page.waitForSelector('.explain.big');
  await shot(page, 'grammar');
  await page.click('.topbar .icon-btn');
  await page.waitForFunction(h => location.hash === h, sentenceHash);
  await page.click('.topbar .icon-btn');
  await page.waitForFunction(() => location.hash.startsWith('#scene-'));
  step('场景、句子、语法说明页能打开，语法从底部弹出，返回回到来的地方');

  // 备选说法带说明，有音频时带播放按钮
  await page.goto(pathToFileURL(join(dist, 'static.html')).href + '#sentence-s01-12');
  await page.waitForSelector('.alt-item');
  assert.ok((await page.locator('.alt-note').count()) >= 1, '备选说法有说明');
  if (content.audio.includes('s01-12-a1')) assert.equal(await page.locator('.alt-item .play').count(), (await page.locator('.alt-item').count()));
  await shot(page, 'sentence-alt');
  step('备选说法带说明和播放按钮');

  await page.goto(pathToFileURL(join(dist, 'static.html')).href + '#me');
  await page.waitForSelector('.tiles');
  await shot(page, 'me');
  await page.click('text=有问题的句子');
  await page.waitForSelector('.vocab-row');
  await shot(page, 'flags');
  // 从列表点进句子，返回回到列表，而不是跳到场景页
  await page.locator('.vocab-row .sentence-main').first().click();
  await page.waitForSelector('.words');
  await page.click('.topbar .icon-btn');
  await page.waitForFunction(() => location.hash === '#flags');
  await page.goto(pathToFileURL(join(dist, 'static.html')).href + '#me');
  await page.click('text=生词本');
  await page.waitForSelector('.vocab-row');
  await page.goto(pathToFileURL(join(dist, 'static.html')).href + '#grammar');
  await page.waitForSelector('.card.links .row-link');
  await page.goto(pathToFileURL(join(dist, 'static.html')).href + '#prefs');
  await page.click('.seg-btn >> text=浅色');
  await page.waitForSelector('html[data-nh-theme="light"]');
  await shot(page, 'settings-light');
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('text=导出学习记录')]);
  assert.match(download.suggestedFilename(), /^nihongo-\d{4}-\d{2}-\d{2}\.json$/);
  const exported = JSON.parse(readFileSync(await download.path(), 'utf8'));
  assert.equal(Object.keys(exported.state.cards).length, Object.keys((await state(page)).cards).length);
  await page.click('.seg-btn >> text=深色');
  await page.waitForSelector('html[data-nh-theme="dark"]');
  // 跟随系统：系统切换浅色和深色时页面跟着变，不用刷新
  await page.click('.seg-btn >> text=跟随系统');
  await page.emulateMedia({ colorScheme: 'light' });
  await page.waitForSelector('html[data-nh-theme="light"]');
  assert.equal(await page.locator('meta[name="theme-color"]').getAttribute('content'), '#EFECE4');
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForSelector('html[data-nh-theme="dark"]');
  assert.equal((await state(page)).settings.look, 'auto');
  step('进度、生词本、语法本、设置、浅色外观、跟随系统、导出');

  // 太简单，跳过：这句不再复习，本次练习里它后面的回翻也去掉；可以撤销，也可以在“跳过的句子”里恢复
  await page.goto(pathToFileURL(join(dist, 'static.html')).href + '#library');
  await page.waitForSelector('h1:has-text("句库")');
  await page.locator('.scene-row').nth(2).locator('.scene-main').click();
  await page.click('text=学这个场景');
  await page.waitForSelector('.stepper');
  const firstItem = await current(page);
  const queueBefore = await page.evaluate(() => window.__nihongo.session().queue.length);
  await page.click('.easy-btn');
  await page.waitForSelector('.toast-action');
  await shot(page, 'easy-toast');
  st = await state(page);
  assert.equal(st.cards[firstItem.sid].easy, true, '跳过的句子标记为太简单');
  assert.equal(await page.evaluate(() => window.__nihongo.session().queue.length), queueBefore - 2, '学新句和之后的回翻都去掉了');
  assert.notEqual((await current(page)).sid, firstItem.sid);
  await page.click('.toast-action');
  st = await state(page);
  assert.ok(!st.cards[firstItem.sid] || !st.cards[firstItem.sid].easy, '撤销后恢复原样');
  const secondItem = await current(page);
  await page.click('.easy-btn');
  await page.click('.topbar .icon-btn');
  await page.goto(pathToFileURL(join(dist, 'static.html')).href + '#easy');
  await page.waitForSelector('.vocab-row');
  await shot(page, 'easy-list');
  await page.click('.vocab-row >> text=恢复');
  await page.waitForSelector('text=练习时觉得某句已经完全掌握');
  st = await state(page);
  assert.equal(st.cards[secondItem.sid].easy, undefined, '在列表里恢复后重新复习');
  assert.equal(st.cards[secondItem.sid].learned, true);
  step('太简单可以跳过，能撤销，也能在“跳过的句子”里恢复');

  // 中途离开：手机把页面清掉以后重新打开，接着做原来那一句，写到一半的答案还在
  const home = pathToFileURL(join(dist, 'static.html')).href;
  await page.goto(home + '#library');
  await page.waitForSelector('h1:has-text("句库")');
  await page.locator('.scene-row').nth(3).locator('.scene-main').click();
  await page.click('text=学这个场景');
  await page.waitForSelector('.stepper');
  if (await page.locator('.footer >> text=显示原文').count()) await page.click('.footer >> text=显示原文');
  await page.click('.footer >> text=显示意思');
  await page.click('.footer .btn-primary');
  const before = await current(page);
  assert.equal(before.i, 1);
  await page.reload();
  await page.waitForSelector('.stepper');
  assert.deepEqual(await current(page), before, '刷新后还在原来那一句');
  await page.goto(home);
  await page.waitForSelector('.resume-card');
  assert.match(await page.locator('.resume-card').innerText(), new RegExp(`做到第 2 项，共 ${before.total} 项`));
  await shot(page, 'today-resume');
  await page.click('.resume-card >> text=接着做');
  await page.waitForSelector('.stepper');
  assert.deepEqual(await current(page), before, '从今日页接着做');
  await learnGroup(page);
  while (byId.get((await current(page)).sid).type !== 'say') await answerItem(page, 'right');
  await page.fill('#answer', 'とちゅうまで');
  await page.reload();
  await page.waitForSelector('#answer');
  assert.equal(await page.inputValue('#answer'), 'とちゅうまで', '写到一半的答案还在');
  await page.click('.actions >> text=提交');
  await page.waitForSelector('.result-grid');
  await page.reload();
  await page.waitForSelector('.result-grid');
  assert.match(await page.locator('.result-grid').innerText(), /とちゅうまで/, '批改结果还在');
  await page.click('.topbar .icon-btn');
  await page.waitForSelector('text=今天的练习');
  assert.equal(await page.locator('.resume-card').count(), 0, '退出练习后不再提示接着做');
  await page.reload();
  await page.waitForSelector('text=今天的练习');
  assert.equal(await page.locator('.resume-card').count(), 0);
  step('中途离开后重新打开，接着做原来那一句，答案和批改结果还在');

  assert.deepEqual(problems, []);
  await context.close();
}

async function serverFlow(browser) {
  console.log('正式部署版');
  const dir = mkdtempSync(join(tmpdir(), 'nihongo-e2e-'));
  let aiCalls = 0;
  const ai = http.createServer((req, res) => {
    let raw = '';
    req.on('data', c => { raw += c; });
    req.on('end', () => {
      aiCalls += 1;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({
        verdict: 'wrong',
        corrected: 'これは{試験|しけん}です。',
        errors: [
          { type: 'particle', from: 'を', to: '', explain: '这里不需要「を」。' },
          { type: 'word', from: 'てすと', to: '{試験|しけん}', explain: '“考试”说「{試験|しけん}」。' },
        ],
        comment: '',
      }) } }] }));
    });
  });
  await new Promise(r => ai.listen(0, '127.0.0.1', r));
  const app = createApp(readConfig({
    APP_PASSPHRASE: 'open sesame', DATA_DIR: join(dir, 'data'), DIST_DIR: dist,
    AI_API_KEY: 'sk-e2e-secret', AI_BASE_URL: `http://127.0.0.1:${ai.address().port}`,
  }));
  await new Promise(r => app.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.address().port}/`;
  const problems = [];
  try {
    const phone = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await phone.newPage();
    watch(page, problems);
    await page.goto(base);
    await page.waitForSelector('#pass');
    await shot(page, 'login');
    await page.fill('#pass', 'wrong');
    await page.click('text=进入');
    await page.waitForSelector('text=口令不对');
    await page.fill('#pass', 'open sesame');
    await page.click('text=进入');
    await page.waitForSelector('text=今天的练习');
    assert.equal((await (await fetch(base)).text()).includes('sk-e2e-secret'), false, '网页里没有 AI 密钥');
    step('口令错误被拒绝，口令正确后进入');

    await page.click('.task-card >> text=开始');
    await learnGroup(page);
    let graded = false;
    for (;;) {
      const item = await current(page);
      if (!item) break;
      const s = byId.get(item.sid);
      const how = s.type === 'say' && !graded ? 'wrong' : 'right';
      await answerItem(page, how, async () => {
        if (how !== 'wrong') return;
        graded = true;
        await page.waitForSelector('.errors .error');
        assert.equal(await page.locator('.errors .error').count(), 2);
        assert.equal((await page.locator('.panel-head .verdict').innerText()).trim(), '2 处要改');
        assert.equal(await page.locator('.answer .err').count(), 2, '答案里标出了两处错');
        await shot(page, 'result-ai');
        await page.click('text=批改有误');
        await page.click('.choice >> text=不太自然');
        assert.match(await page.locator('.panel-head .verdict').innerText(), /不太自然/);
      });
    }
    assert.equal(aiCalls, 1, '只有写错的那句调用了 AI');
    await page.waitForSelector('text=这一组练完了');
    const st = await state(page);
    assert.ok(st.vocab['試験'], 'AI 指出的用词错误自动进了生词本');
    assert.ok(st.events.some(e => e.verdict === 'meh' && e.types.includes('particle')), '改判后的结果和错误类别记下了');
    step('AI 批改：标出错处、列出原因、可以改判，生词自动收进生词本');

    await page.click('.footer >> text=回到今日');
    await page.waitForFunction(() => window.__nihongo.sync.status === 'ok', null, { timeout: 10000 });
    const saved = JSON.parse(readFileSync(join(dir, 'data', 'users', 'owner.json'), 'utf8'));
    assert.equal(Object.values(saved.cards).filter(c => c.learned).length, 5, '记录已经存到服务器');

    const laptop = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page2 = await laptop.newPage();
    watch(page2, problems);
    await page2.goto(base);
    await page2.fill('#pass', 'open sesame');
    await page2.click('text=进入');
    await page2.waitForSelector('text=今天已经新学 5 句');
    await shot(page2, 'desktop-today');
    step('另一台设备登录后看到同一份进度');

    // 电脑上的批改结果是两栏
    await page2.evaluate(() => window.__nihongo.update(s => { for (const c of Object.values(s.cards)) c.due = '2020-01-01'; }));
    await page2.click('.task-card >> text=开始复习');
    for (;;) {
      const item = await current(page2);
      if (byId.get(item.sid).type === 'say') break;
      await answerItem(page2, 'right');
    }
    await page2.fill('#answer', 'これはてすとをです');
    await page2.keyboard.press('Enter');
    await page2.waitForSelector('.errors .error');
    const cols = await page2.evaluate(() => getComputedStyle(document.querySelector('.result-grid')).gridTemplateColumns.split(' ').length);
    assert.equal(cols, 2, '电脑上批改结果分两栏');
    await shot(page2, 'desktop-result');
    await page2.keyboard.press('Escape');
    await page2.locator('body').press('Enter');
    await page2.waitForFunction(i => window.__nihongo.session().i !== i, (await current(page2)).i).catch(() => {});
    step('电脑上回车提交，批改结果两栏显示');

    await page.reload();
    await page.waitForSelector('text=今天的练习');
    await page.waitForFunction(() => window.__nihongo.sync.status === 'ok');
    assert.deepEqual(problems, []);
    await phone.close();
    await laptop.close();
  } finally {
    app.close();
    ai.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

const browser = await chromium.launch();
try {
  await staticFlow(browser);
  await serverFlow(browser);
  console.log('全部通过');
} finally {
  await browser.close();
}
