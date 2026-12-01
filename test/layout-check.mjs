// 排版检查：在手机宽度下逐句打开句子页和练习页，检查有没有内容撑出屏幕。
// iPhone 的浏览器不会在两个“不许拆开的词”之间自动换行，电脑上的 Chromium 会，所以这里加一条
// word-break: keep-all，让 Chromium 也只在明确允许的地方换行，模拟 iPhone 的情况。
// 用法：npm run build && node test/layout-check.mjs
//       英语课：npm run build:en && DIST=dist-en node test/layout-check.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const { chromium } = createRequire(import.meta.url)('playwright');
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = process.env.DIST || 'dist';
const url = pathToFileURL(join(root, dist, 'static.html')).href;
const content = JSON.parse(readFileSync(join(root, dist, 'content.json'), 'utf8'));
const ids = content.scenes.flatMap(s => s.groups.flatMap(g => g.sentences.map(x => x.id)));
const STRICT = '.ja, .ja * { word-break: keep-all !important; }';

const browser = await chromium.launch();
const problems = [];
for (const width of [360, 390]) {
  const page = await browser.newPage({ viewport: { width, height: 800 } });
  await page.goto(url);
  await page.addStyleTag({ content: STRICT });
  for (const id of ids) {
    await page.evaluate(h => { location.hash = h; }, '#sentence-' + id);
    await page.waitForSelector('.sentence-panel');
    await page.addStyleTag({ content: STRICT });
    const bad = await page.evaluate(() => {
      const out = [];
      const W = document.documentElement.clientWidth;
      if (document.documentElement.scrollWidth > W + 1) out.push(`页面宽 ${document.documentElement.scrollWidth} > ${W}`);
      // 句子里不能有 <button>：iPhone 会把按钮当成一整块，词组换行时挤成一团
      if (document.querySelector('.sentence-panel p button')) out.push('句子里有按钮元素');
      for (const el of document.querySelectorAll('.sentence-panel, .sentence-panel .play, .alt-item, .word-row, .note')) {
        const r = el.getBoundingClientRect();
        if (r.right > W + 1) out.push(`${el.className} 右边超出 ${Math.round(r.right - W)}px`);
      }
      return out;
    });
    if (bad.length) problems.push(`${width}px ${id}：${bad.join('；')}`);
  }
  await page.close();
}

// 练习页里的“只要听懂”和批改结果页用同样的句子画法，抽查一组完整流程
const page = await browser.newPage({ viewport: { width: 360, height: 800 } });
await page.goto(url);
await page.addStyleTag({ content: STRICT });
await page.evaluate(() => window.__nihongo.update(s => { s.settings.focus = 's05'; }));
await page.click('.task-card .btn-primary');
for (let i = 0; i < 20; i++) {
  await page.addStyleTag({ content: STRICT });
  const W = await page.evaluate(() => document.documentElement.clientWidth);
  const sw = await page.evaluate(() => document.documentElement.scrollWidth);
  if (sw > W + 1) problems.push(`练习页第 ${i + 1} 步：页面宽 ${sw} > ${W}`);
  if (await page.locator('.sentence-panel p button').count()) problems.push(`练习页第 ${i + 1} 步：句子里有按钮元素`);
  const item = await page.evaluate(() => window.__nihongo.session() && window.__nihongo.session().current);
  if (!item) break;
  if (await page.locator('.footer >> text=显示原文').count()) await page.click('.footer >> text=显示原文');
  else if (await page.locator('.footer >> text=显示意思').count()) await page.click('.footer >> text=显示意思');
  else if (await page.locator('#answer').count()) { await page.click('text=不会，看答案'); }
  else if (await page.locator('.footer >> text=听懂了').count()) await page.click('.footer >> text=听懂了');
  else await page.click('.footer .btn-primary');
}
await browser.close();

for (const p of problems) console.log('超出  ' + p);
console.log(`检查了 ${ids.length} 句 × 2 种宽度，以及一组练习，${problems.length} 处超出`);
assert.equal(problems.length, 0);
