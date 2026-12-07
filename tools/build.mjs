// 把 content/ 和 src/ 打包成可以直接打开的网页。
// 默认打包日语课，输出到 dist/；COURSE=en 打包英语课（content-en/、audio-en/），输出到 dist-en/。
//   dist/index.html      正式部署用：登录、同步、AI 批改走自己的服务器
//   dist/static.html     纯本地：不同步，回翻后自己对照打分，双击就能打开
//   dist/artifact.html   在线试用页用的片段（不带 <html>/<body> 外壳）
//   dist/content.json    服务器批改时用来查句子
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync, copyFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { getCourse } from '../src/shared/course.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = p => readFileSync(join(root, p), 'utf8');
const course = getCourse(process.env.COURSE || 'ja');
const EN = course.id === 'en';
const CONTENT = EN ? 'content-en' : 'content';
const OUT = EN ? 'dist-en' : 'dist';

// —— 合并句子内容 ——
const grammar = JSON.parse(read(CONTENT + '/grammar.json'));
const known = new Set(grammar.map(g => g.id));
const scenes = [];
for (const file of readdirSync(join(root, CONTENT, 'scenes')).filter(f => f.endsWith('.json')).sort()) {
  const scene = JSON.parse(read(CONTENT + '/scenes/' + file));
  // 英语句子写在 en 字段里，程序内部统一用 ja 字段存要学的那句外语
  if (EN) {
    for (const group of scene.groups) {
      for (const st of group.sentences) {
        st.ja = st.en;
        delete st.en;
        for (const a of st.alt || []) {
          a.ja = a.en;
          delete a.en;
        }
      }
    }
  }
  for (const g of scene.newGrammar || []) {
    if (!known.has(g.id)) {
      known.add(g.id);
      grammar.push(g);
    }
  }
  delete scene.newGrammar;
  scenes.push(scene);
}
const audioDir = join(root, EN ? 'audio-en' : 'audio');
const audio = existsSync(audioDir)
  ? readdirSync(audioDir).filter(f => f.endsWith('.mp3')).map(f => f.replace(/\.mp3$/, ''))
  : [];
// 每段音频的版本号（按文件内容算）。页面请求 audio/编号.mp3?v=版本号，音频重新生成后地址跟着变，
// 手机就不会继续放缓存里的旧音频（音频允许缓存 7 天）
const fileVersion = file => createHash('sha1').update(readFileSync(file)).digest('hex').slice(0, 8);
const audioV = Object.fromEntries(audio.map(id => [id, fileVersion(join(audioDir, id + '.mp3'))]));
const content = { scenes, grammar, audio, audioV };
mkdirSync(join(root, 'src/app/generated'), { recursive: true });
writeFileSync(join(root, 'src/app/generated/content.json'), JSON.stringify(content));

// —— 字体 ——
// tools/fonts.py 生成的日文字体。正式部署和本地版用自带的字体文件（大陆访问不了谷歌字体）；
// 在线试用页不能带文件，改用谷歌字体里的同一款字体。没有字体文件时页面退回设备自带的字体。
const FONT_FILES = [500, 700].flatMap(w => [`nh-maru-${w}-core.woff2`, `nh-maru-${w}-ext.woff2`]);
const hasFonts = !EN && existsSync(join(root, 'fonts/ranges.json')) && FONT_FILES.every(f => existsSync(join(root, 'fonts', f)));
let fontCss = '';
if (hasFonts) {
  const core = JSON.parse(read('fonts/ranges.json')).core;
  for (const w of [500, 700]) {
    // 后声明的优先：核心字用小文件，其余汉字才会触发下载补充文件
    const v = f => fileVersion(join(root, 'fonts', f));
    fontCss += `@font-face{font-family:'NH Maru';font-weight:${w};font-display:swap;src:url(fonts/nh-maru-${w}-ext.woff2?v=${v(`nh-maru-${w}-ext.woff2`)}) format('woff2');unicode-range:U+3400-4DBF,U+4E00-9FFF,U+F900-FAFF}\n`;
    fontCss += `@font-face{font-family:'NH Maru';font-weight:${w};font-display:swap;src:url(fonts/nh-maru-${w}-core.woff2?v=${v(`nh-maru-${w}-core.woff2`)}) format('woff2');unicode-range:${core}}\n`;
  }
}
const ARTIFACT_HEAD = '<meta name="claude:viewport-fit-sides" content="cover">\n' +
  '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Zen+Maru+Gothic:wght@500;700&display=swap">\n';

// 英语课有自己的外观（纽约地铁风格），接在共用样式后面
const baseCss = read('src/app/styles.css') + (EN ? read('src/app/theme-en.css') : '');

async function bundle(mode) {
  const result = await build({
    entryPoints: [join(root, 'src/app/main.mjs')],
    bundle: true,
    format: 'iife',
    target: ['es2020'],
    minify: true,
    write: false,
    define: { __MODE__: JSON.stringify(mode), __COURSE__: JSON.stringify(course.id) },
    legalComments: 'none',
  });
  const js = result.outputFiles[0].text;
  // 脚本是内嵌进网页的，里面不能出现会提前结束脚本的 </script
  return js.replace(/<\/script/gi, '<\\/script');
}

const TITLE = course.title;
const fragment = (js, css, head = '') =>
  `<title>${TITLE}</title>\n${head}<style>\n${css}</style>\n<div id="app"></div>\n<script>\n${js}</script>\n`;
const fullPage = js =>
  '<!doctype html>\n<html lang="zh-CN">\n<head>\n<meta charset="utf-8">\n' +
  '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">\n' +
  `<meta name="theme-color" content="${course.themeColor.dark}">\n` +
  '</head>\n<body>\n' + fragment(js, fontCss + baseCss) + '</body>\n</html>\n';

mkdirSync(join(root, OUT), { recursive: true });
const [server, local, artifact] = await Promise.all([bundle('server'), bundle('static'), bundle('artifact')]);
writeFileSync(join(root, OUT + '/index.html'), fullPage(server));
writeFileSync(join(root, OUT + '/static.html'), fullPage(local));
writeFileSync(join(root, OUT + '/artifact.html'), fragment(artifact, baseCss, ARTIFACT_HEAD));
writeFileSync(join(root, OUT + '/content.json'), JSON.stringify(content));
// 发布到 Cloudflare 时不上传的文件（在线试用页和本地版用不着放在网站上）
writeFileSync(join(root, OUT + '/.assetsignore'), 'artifact.html\nstatic.html\n');
if (hasFonts) {
  mkdirSync(join(root, OUT + '/fonts'), { recursive: true });
  for (const f of FONT_FILES) copyFileSync(join(root, 'fonts', f), join(root, OUT + '/fonts', f));
}
if (audio.length) {
  mkdirSync(join(root, OUT + '/audio'), { recursive: true });
  for (const id of audio) copyFileSync(join(audioDir, id + '.mp3'), join(root, OUT + '/audio', id + '.mp3'));
}

const count = scenes.reduce((n, s) => n + s.groups.reduce((m, g) => m + g.sentences.length, 0), 0);
console.log(`已生成 ${OUT}/：${scenes.length} 个场景 ${count} 句，${grammar.length} 个语法点，` +
  `${audio.length} 个音频，自带字体${hasFonts ? '有' : '无'}，index.html ${(fullPage(server).length / 1024).toFixed(0)} KB`);
