// 英语课在真的浏览器里走一遍。需要先 npm run build:en（npm run test:e2e:en 会自动先构建）。
// 检查：英语界面文字、重点表达、“别这么说”、跟读录音（用浏览器的假麦克风）、英语判题和 AI 批改。
// 加 SHOTS=目录 可以把各个页面截图存下来。
import assert from 'node:assert/strict';
import http from 'node:http';
import { createRequire } from 'node:module';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createApp, readConfig } from '../server/server.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist-en');
assert.ok(existsSync(join(dist, 'index.html')), '先运行 npm run build:en');
const content = JSON.parse(readFileSync(join(dist, 'content.json'), 'utf8'));
const byId = new Map();
for (const scene of content.scenes) for (const g of scene.groups) for (const s of g.sentences) byId.set(s.id, s);
const hasAudio = content.audio.length > 0;

const shots = process.env.SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
let shotN = 0;
async function shot(page, name) {
  if (!shots) return;
  shotN += 1;
  await page.screenshot({ path: join(shots, `en-${String(shotN).padStart(2, '0')}-${name}.png`), fullPage: true });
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

// 把参考句改成“大小写、标点、缩写都不一样但意思相同”的写法
function sloppy(text) {
  return text.toLowerCase().replace(/[.,!?]/g, '').replace(/\bi'm\b/g, 'i am').replace(/n't\b/g, ' not').replace(/'ll\b/g, ' will');
}

const browser = await chromium.launch({
  args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'],
});
let failed = false;

console.log('英语课（本地版）');
{
  const problems = [];
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  watch(page, problems);
  try {
    await page.goto(pathToFileURL(join(dist, 'static.html')).href);
    await page.waitForSelector('text=今天的练习');
    assert.equal(await page.title(), '英语回翻');
    // 外观：纽约地铁风格，场景前面有线路圆标，跟随系统切换浅色深色
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.scene-row'), '::before').content), '"1"');
    await page.emulateMedia({ colorScheme: 'light' });
    await page.waitForSelector('html[data-nh-theme="light"]');
    assert.equal(await page.locator('meta[name="theme-color"]').getAttribute('content'), '#F2F2F0');
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.waitForSelector('html[data-nh-theme="dark"]');
    assert.equal(await page.locator('meta[name="theme-color"]').getAttribute('content'), '#000000');
    await page.click('.task-card >> text=开始');
    await page.waitForSelector('.stepper');

    // 学新句：英语句子、重点表达、别这么说、跟读
    let sawChinglish = false, sawShadow = false;
    for (;;) {
      const item = await current(page);
      if (!item || item.mode !== 'learn') break;
      const s = byId.get(item.sid);
      await page.waitForSelector('.stepper');
      if (await page.locator('.footer >> text=显示原文').count()) await page.click('.footer >> text=显示原文');
      const hero = page.locator('.ja-hero');
      assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.sentence-panel')).backgroundColor), 'rgb(10, 10, 10)', '句子在黑色站牌上');
      assert.equal(await hero.getAttribute('lang'), 'en');
      assert.equal(await hero.locator('ruby, wbr').count(), 0, '英语句子没有注音和强制断行');
      assert.equal((await hero.innerText()).replace(/\s+/g, ' ').trim(), s.ja);
      await page.click('.footer >> text=显示意思');
      await page.waitForSelector('text=重点表达');
      if (s.chinglish && s.chinglish.length) {
        await page.waitForSelector('text=别这么说');
        assert.ok((await page.locator('.bad-list').innerText()).includes(s.chinglish[0].bad));
        if (!sawChinglish) await shot(page, 'learn');
        sawChinglish = true;
      }
      if (hasAudio && !sawShadow) {
        await page.click('.shadow >> text=跟读录音');
        await page.waitForSelector('.shadow >> text=说完了', { timeout: 20000 });
        await page.waitForTimeout(600);
        await page.click('.shadow >> text=说完了');
        await page.waitForSelector('.shadow >> text=我的', { timeout: 10000 });
        await shot(page, 'shadow');
        sawShadow = true;
      }
      await page.click('.footer .btn-primary');
    }
    assert.ok(sawChinglish, '第一组里有“别这么说”');
    step('学新句：英语原文、重点表达、“别这么说”');
    if (hasAudio) step('跟读录音：放原句、录音、回放');
    else console.log('  - 没有音频文件，跳过跟读录音');

    // 回翻：第一句写成小写、无标点、展开缩写，应直接判对；第二句写错，自己打分时有英语的错误类别
    let n = 0;
    for (;;) {
      const item = await current(page);
      if (!item) break;
      const s = byId.get(item.sid);
      if (s.type === 'hear') {
        await page.click('.footer >> text=显示意思');
        await page.click('.footer >> text=听懂了');
        continue;
      }
      await page.waitForSelector('#answer');
      assert.equal(await page.locator('#answer').getAttribute('placeholder'), '在这里写英语');
      await page.waitForSelector('text=把这句话说成英语');
      if (n === 0) {
        await page.fill('#answer', sloppy(s.ja));
        await page.click('.actions >> text=提交');
        await page.waitForSelector('.result-grid');
        assert.equal((await page.locator('.panel-head .verdict').innerText()).trim(), '写对了');
        await shot(page, 'result-ok');
      } else {
        await page.fill('#answer', 'I want do the thing yesterday');
        await page.click('.actions >> text=提交');
        await page.waitForSelector('.result-grid');
        if (n === 1) {
          await page.click('.choice >> text=写错了');
          for (const name of ['冠词', '介词', '中式英语']) await page.waitForSelector(`.chip >> text=${name}`);
          await page.click('.chip >> text=中式英语');
          await shot(page, 'result-self');
        } else {
          await page.click('.choice >> text=写对了');
        }
      }
      await page.click('.footer .btn-primary');
      n += 1;
    }
    await page.waitForSelector('text=这一组练完了');
    const st = await page.evaluate(() => JSON.parse(JSON.stringify(window.__nihongo.getState())));
    assert.ok(Object.keys(st.cards).length > 0);
    assert.ok(await page.evaluate(() => !!localStorage.getItem('english.state.v1')), '英语课的记录单独存放');
    step('回翻：大小写、标点、缩写不影响判对；自己打分用英语的错误类别');

    // 句子页
    const sid = content.scenes[0].groups[0].sentences.find(s => s.chinglish && s.chinglish.length).id;
    await page.goto(pathToFileURL(join(dist, 'static.html')).href + '#sentence-' + sid);
    await page.waitForSelector('text=别这么说');
    await page.waitForSelector('text=重点表达');
    await shot(page, 'sentence');
    step('句子页有“别这么说”和重点表达');
    assert.deepEqual(problems, []);
  } catch (e) {
    failed = true;
    console.error(e);
    console.error(problems.join('\n'));
    await shot(page, 'failed');
  }
  await context.close();
}

console.log('英语课（正式部署版，假的 AI 接口）');
{
  const dir = mkdtempSync(join(tmpdir(), 'english-e2e-'));
  let prompt = '';
  const ai = http.createServer((req, res) => {
    let raw = '';
    req.on('data', c => { raw += c; });
    req.on('end', () => {
      prompt = JSON.parse(raw).messages[0].content;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({
        verdict: 'wrong',
        corrected: 'I want to do the thing.',
        errors: [
          { type: 'preposition', from: 'want do', to: 'want to do', explain: 'want 后面要接 to do。' },
          { type: 'chinglish', from: 'the thing', to: '', explain: '太笼统，要说具体的事。' },
        ],
        comment: '',
      }) } }] }));
    });
  });
  await new Promise(r => ai.listen(0, '127.0.0.1', r));
  const app = createApp(readConfig({
    COURSE: 'en', APP_PASSPHRASE: 'open sesame', DATA_DIR: join(dir, 'data'), DIST_DIR: dist,
    AI_API_KEY: 'sk-e2e-secret', AI_BASE_URL: `http://127.0.0.1:${ai.address().port}`,
  }));
  await new Promise(r => app.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.address().port}/`;
  const problems = [];
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  watch(page, problems);
  try {
    await page.goto(base);
    await page.waitForSelector('#pass');
    assert.equal((await page.locator('h1').innerText()).trim(), '英语回翻');
    await page.fill('#pass', 'open sesame');
    await page.click('text=进入');
    await page.waitForSelector('text=今天的练习');
    const say = [...byId.values()].find(s => s.type === 'say');
    // 一致的答案在服务器上直接判对，不调用 AI
    const local = await page.evaluate(async ([sid, answer]) => {
      const r = await fetch('api/grade', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sid, answer }) });
      return r.json();
    }, [say.id, sloppy(say.ja)]);
    assert.equal(local.grade.verdict, 'ok');
    assert.equal(prompt, '', '一致的答案没有调用 AI');
    await page.evaluate(() => window.__nihongo.update(st => { st.settings.newPerDay = 5; }));
    await page.click('.task-card >> text=开始');
    await page.waitForSelector('.stepper');
    for (;;) {
      const item = await current(page);
      if (!item || item.mode !== 'learn') break;
      await page.waitForSelector('.stepper');
      if (await page.locator('.footer >> text=显示原文').count()) await page.click('.footer >> text=显示原文');
      await page.click('.footer >> text=显示意思');
      await page.click('.footer .btn-primary');
    }
    for (;;) {
      const item = await current(page);
      const s = item && byId.get(item.sid);
      if (!item || s.type === 'say') break;
      await page.waitForSelector('.footer >> text=显示意思');
      await page.click('.footer >> text=显示意思');
      await page.click('.footer >> text=听懂了');
    }
    await page.fill('#answer', 'I want do the thing');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.errors .error');
    assert.match(prompt, /美式英语老师/);
    const types = await page.locator('.error-type').allInnerTexts();
    assert.deepEqual(types, ['介词', '中式英语']);
    await shot(page, 'result-ai');
    step('AI 批改用英语的提示词，错误类别显示成中文');
    assert.deepEqual(problems, []);
  } catch (e) {
    failed = true;
    console.error(e);
    console.error(problems.join('\n'));
    await shot(page, 'failed-server');
  }
  await context.close();
  app.close();
  ai.close();
  rmSync(dir, { recursive: true, force: true });
}

await browser.close();
console.log(failed ? '有失败' : '全部通过');
process.exit(failed ? 1 : 0);
