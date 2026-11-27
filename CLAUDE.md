# 日语回翻

按回翻法练日语的网站，给所有者自己用，以后可能开放注册。界面、文档、注释都用简体中文；所有者不是程序员，和他沟通要用平实的话。这个目录和仓库根目录的游戏互不相干，根目录 CLAUDE.md 里关于游戏的规则（墨色、画布、平衡测试）不适用于这里。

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
- 改了句子或备选说法后运行 `node tools/tts.mjs` 更新音频。交给语音合成的是 `ttsText()`：平常带汉字的写法。不要改回整句假名，实测会念错（「…はなんですか」念成「なに」）。`tools/reading-risk.py` 列出需要人工听的句子。生成后再跑 `python3 tools/audio-check.py`，DeepSeek 偶尔会在句尾多出一段声音，可疑的重做。
- 句子用 `sentenceNode()` 画：每个词放进不换行的盒子，盒子之间必须有 `<wbr>`，否则 iPhone 上整句不换行、撑出屏幕。改了这里要跑 `node test/layout-check.mjs`。
