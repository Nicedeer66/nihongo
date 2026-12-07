# 日语回翻 / 英语回翻

按回翻法练日语和英语的网站，给所有者自己用，以后可能开放注册。界面、文档、注释都用简体中文；所有者不是程序员，沟通时要用平实的话。仓库是公开的，不要提交任何密钥、口令或 `.env`。

## 命令

- `npm run validate`：检查 `content/` 里的句子。改过句子必须跑，0 个错误才能提交。
- `npm run build`：生成 `dist/index.html`（正式版）、`dist/static.html`（本地版）、`dist/artifact.html`（在线试用页片段）。
- `npm test`：共用逻辑和服务器的测试。
- `npm run test:e2e`：构建后在浏览器里走一遍完整流程。改过页面或学习流程必须跑。
- `node test/worker-smoke.mjs`：本机模拟 Cloudflare 版本。改过 `worker/` 或共用逻辑要跑。
- `npm run deploy`：发布到线上 https://nihongo.liangdeer.com （Cloudflare Workers）。网页文件存在 KV 里，由 `tools/deploy.mjs` 上传，不用 Workers 的静态文件上传。
- 服务器有两份实现：`worker/index.mjs`（线上）和 `server/server.mjs`（自建服务器备用），改接口时两边一起改。

## 约定

- `src/shared/` 里的代码网页和服务器都会用，只写纯函数，不碰 DOM 和文件。
- 复习安排用 FSRS（第 5 版公式和默认参数，`src/shared/srs.mjs`），按天安排，不加随机扰动。答题结果对应四档：写错和没写出来 = 1，不太自然 = 2，写对 = 3。刚学完的第一次回翻和答错的复习一律明天再考。改公式后要和 FSRS 官方实现（npm 包 ts-fsrs 4.x，关掉 short_term 和 fuzz）对照，间隔必须一致。旧版固定间隔表的记录（只有 `step`）由 `memoryOf()` 换算，不要删。
- 句子里可以点的词用带 `role="button"` 的 `<span>`，不要用 `<button>`：iPhone 把按钮当成一整块，词组换行时会挤成一团（`test/layout-check.mjs` 会检查）。
- 一次练习做到哪了（`src/app/session.mjs`）存在本机，当天有效，不同步，也不放进学习记录；页面被手机清掉后重新打开能接着做。
- 学习记录的结构定义在 `src/shared/merge.mjs`。加字段时同时改 `emptyState`、`sanitizeState`、`mergeState`，记录合并必须和顺序无关。
- 页面元素一律用 `dom.mjs` 的 `h()` 生成，文字作为文本节点插入，不拼 HTML。AI 返回的内容和用户输入都不可信。
- 页面地址用 `#名字` 或 `#名字-参数`，不要用 `#/路径`，也不要用 `settings` 这类 claude.ai 保留的名字。
- 颜色只表达两件事：错处用 `--err`，改正和进度用 `--accent-text`。
- 调试入口 `window.__nihongo` 被浏览器测试使用，不要删。

## 句子内容

- 规范在 `content/SPEC.md`。示例姓氏统一用片假名「ワン」。
- 句子里不写会过时的事实（价格、押金、制度），note 里也不写。
- 判题时汉字写成假名算对；习惯写成拉丁字母的词（Suica、Wi-Fi、LINE 等）在 `src/shared/ruby.mjs` 的 `LOAN` 表里登记了片假名写法。
- 新增汉字后运行 `python3 tools/fonts.py` 更新字体子集。
- 改了句子或备选说法后运行 `node tools/tts.mjs` 更新音频。交给语音合成的是 `ttsText()`：平常带汉字的写法。不要改回整句假名，实测会念错（「…はなんですか」念成「なに」）。有几种读法、模型容易挑错的词（「辛い」念成つらい、「十分」念成じゅうぶん）登记在 `src/shared/ruby.mjs` 的 `TTS_READING` 表里，只有这些词交给语音合成时用注音；这类错语音识别查不出来，新句子里有这种词要加进表。`tools/reading-risk.py` 列出需要人工听的句子。生成后再跑 `python3 tools/audio-check.py`，DeepSeek 偶尔会在句尾多出一段声音，可疑的重做。
- 句子用 `sentenceNode()` 画：每个词放进不换行的盒子，盒子之间必须有 `<wbr>`，否则 iPhone 上整句不换行、撑出屏幕。改了这里要跑 `node test/layout-check.mjs`。

## 两门课

- 同一套程序打包出两个网站：日语课（默认，`content/`、`audio/`、输出 `dist/`，https://nihongo.liangdeer.com ）和英语课（`COURSE=en`，`content-en/`、`audio-en/`、输出 `dist-en/`，https://english.liangdeer.com ）。
- 两门课的差别集中在 `src/shared/course.mjs`：界面文字、判题比对、批改提示词、错误类别、朗读文字、是否有注音和跟读录音。页面里不要再直接写“日语”或 `lang: 'ja'`，用 `course` 和 `LANG`（`src/app/course.mjs`）。
- 句子在程序内部统一用 `ja` 字段存“要学的那句外语”。英语句子文件里写的是 `en`，`tools/build.mjs` 打包时换成 `ja`。
- 英语课命令：`npm run validate:en`、`npm run build:en`、`node tools/tts.mjs --course en`、`python3 tools/audio-check.py --course en`、`npm run deploy:en`（`wrangler.toml` 的 `[env.en]`，Worker 名 english，KV 单独一个）。
- 英语课的外观是纽约地铁风格，写在 `src/app/theme-en.css`，打包时接在 `styles.css` 后面：Helvetica 字体，句子放在黑底白字的站牌上，播放按钮是黄色圆标，场景前面是线路圆标（这些颜色只是装饰，错处和改正仍然只用 `--err`、`--accent-text`）。日语课不受影响。
- 外观默认跟随系统（设置里的 `look`：auto、light、dark），由 `main.mjs` 的 `applyTheme()` 决定，浏览器顶栏颜色取 `course.themeColor`。
- 英语句子规范在 `content-en/SPEC.md`。英语课特有：“别这么说”（`chinglish`）、发音提示（`sound`）、跟读录音（`src/app/shadow.mjs`，录音不上传不保存）。
- 改了共用的页面代码，两门课都要构建一遍看看。日语课的测试（`npm run test:e2e`）必须一直通过。
