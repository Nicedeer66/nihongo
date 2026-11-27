# 日语回翻

一个按“回翻法”练日语的网站：先看日文学一句，过几天只给中文，自己写回日语，由 AI 批改。写错的句子会按间隔再考，直到记牢。

目前有 10 个旅行场景，共 300 句，难度是 N5–N4。

## 每天怎么用

1. 打开“今日”，点“开始”。
2. 先复习到期的旧句子：看中文，在输入框里写日语，提交后看批改。
3. 再学一组 5 句新的。每句分三步：先听，再看原文（点词能看意思），最后看中文意思和逐词解释。
4. 这一组学完马上回翻一遍。之后这些句子会在 1 天、3 天、7 天、半个月、一个月后回来考你。答对间隔拉长，答错从 1 天重新开始。

其他功能：

- **直接考**：已经会的场景，在“句库”里点“直接考”。答对的直接算学过，答错的才需要学。
- **生词本**：学新句时点词右边的星号收进来；AI 批改发现用词错误时，正确的词会自动收进来。
- **语法本**：学过的句子里出现的语法点，答错多的排在前面。
- **我的进度**：已掌握句数、连续天数、最常错在哪一类。
- **设置**：每天学几句新的、最多复习几句、朗读速度、深色或浅色外观；学习记录可以导出成文件备份。

## 三个版本

| 版本 | 文件 | 用途 |
| --- | --- | --- |
| 正式版 | `dist/index.html`，由服务器提供 | 放在你的服务器上。口令登录，手机和电脑同步，DeepSeek 批改 |
| 本地版 | `dist/static.html` | 双击就能打开。记录只存在这台设备上，回翻后自己对照打分 |
| 在线试用版 | `dist/artifact.html` | 发布在 claude.ai 上。用 claude.ai 的存储同步，用 Claude 批改 |

三个版本的页面和句子完全一样，区别只在记录存在哪里、由谁批改。

## 线上网站：Cloudflare Workers

网站部署在 Cloudflare Workers 上，网址 https://nihongo.liangdeer.com 。不需要自己的服务器。

- 代码在 `worker/index.mjs`，设置在 `wrangler.toml`。
- 学习记录、网页文件、音频都存在名为 STORE 的 KV 存储里。
- 三个机密在 Cloudflare 后台设置，见下面“机密”。

**更新网站**：改完代码或句子后运行下面的命令。它会重新构建，只上传有变化的文件，再发布新版本。需要环境变量 `CLOUDFLARE_API_TOKEN`（令牌模板 Edit Cloudflare Workers，再加 Zone DNS Edit）和 `CLOUDFLARE_ACCOUNT_ID`。

```bash
npm run deploy
```

**机密**：在 Cloudflare 后台依次进入 Workers & Pages → nihongo → Settings → Variables and Secrets，类型选 Secret。

| 名字 | 内容 |
| --- | --- |
| `APP_PASSPHRASE` | 登录口令 |
| `AI_API_KEY` | DeepSeek 密钥 |
| `SESSION_SECRET` | 签名用的随机字符串，已经设好，不用动 |

**本机测试 Cloudflare 版本**：

```bash
npm run build && node test/worker-smoke.mjs
```

## 部署到自己的服务器（备用）

不用 Cloudflare 时，也可以放在自己的服务器上。下面的步骤在 DigitalOcean 服务器上做，不会影响上面已有的网站和 VPN。`jp.example.com` 处换成你给这个网站定的子域名。

**1. 添加子域名。** 在管理域名的地方加一条 A 记录：名称填子域名的前缀（比如 `jp`），值填服务器的 IP。

**2. 装 Node.js 22。** 用 SSH 登录服务器，运行：

```bash
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
```

```bash
sudo apt-get install -y nodejs git
```

**3. 下载代码并生成网页。** 仓库如果是私有的，下载时要用 GitHub 账号登录（用户名加一个访问令牌）。

```bash
sudo git clone https://github.com/nicedeer66/zhunuan.git /opt/zhunuan
```

```bash
cd /opt/zhunuan && sudo git checkout claude/japanese-learning-site-plan-h39n6k
```

```bash
cd /opt/zhunuan/nihongo && sudo npm ci && sudo npm run build
```

**4. 填写配置。** 复制配置模板，然后编辑它：

```bash
sudo cp .env.example .env && sudo nano .env
```

至少要填 `APP_PASSPHRASE`（登录口令）。`AI_API_KEY` 填 DeepSeek 的密钥；`AI_MODEL` 保持 `deepseek-flash` 就行。

**5. 让网站一直运行。**

```bash
sudo useradd --system --no-create-home nihongo
```

```bash
sudo mkdir -p server/data && sudo chown -R nihongo /opt/zhunuan/nihongo/server/data && sudo chown nihongo .env && sudo chmod 600 .env
```

```bash
sudo cp deploy/nihongo.service /etc/systemd/system/ && sudo systemctl enable --now nihongo
```

```bash
sudo systemctl status nihongo
```

看到 `active (running)` 就说明网站在运行了。

**6. 接到子域名上并开启 HTTPS。** 服务器用的是 nginx 还是 Caddy，按对应的一种做。

用 nginx：

```bash
sudo cp deploy/nginx.conf /etc/nginx/sites-available/nihongo && sudo nano /etc/nginx/sites-available/nihongo
```

把里面的 `jp.example.com` 改成你的子域名，然后：

```bash
sudo ln -s /etc/nginx/sites-available/nihongo /etc/nginx/sites-enabled/ && sudo nginx -t && sudo systemctl reload nginx
```

```bash
sudo certbot --nginx -d jp.example.com
```

用 Caddy：把 `deploy/Caddyfile` 里的几行加到现有 Caddyfile 末尾，改好子域名，然后：

```bash
sudo systemctl reload caddy
```

完成后用手机和电脑分别打开 `https://jp.example.com`，输入口令即可。

### 以后更新

```bash
cd /opt/zhunuan && sudo git pull && cd nihongo && sudo npm ci && sudo npm run build && sudo systemctl restart nihongo
```

### 备份

学习记录在服务器的 `/opt/zhunuan/nihongo/server/data/users/owner.json`。另外，网站“设置和备份”页面里随时可以导出一份。

### 查看出错原因

```bash
sudo journalctl -u nihongo -n 50
```

AI 批改失败时，这里会写出 DeepSeek 返回的原因，比如密钥不对、模型名不对、余额不足。

## 改句子

句子在 `content/scenes/` 里，一个场景一个文件，写法见 `content/SPEC.md`。改完运行：

```bash
npm run validate
```

它会检查格式、注音和重复句。句子里新出现了汉字的话，再运行一次 `python3 tools/fonts.py` 更新字体（需要 `pip install fonttools brotli`）。

改过句子以后还要更新音频：运行 `node tools/tts.mjs`，它只会重做改过的句子。音频是按平常带汉字的写法生成的，汉字怎么读由模型判断；再运行 `python3 tools/reading-risk.py` 看看改过的句子有没有落在“可能念错”的清单里，有的话听一下。

## 给开发者

| 命令 | 作用 |
| --- | --- |
| `npm run build` | 生成 `dist/` 里的三个版本 |
| `npm test` | 共用逻辑和服务器的测试 |
| `npm run test:e2e` | 在浏览器里把完整流程走一遍，需要 playwright |
| `npm start` | 在本机启动服务器，需要先写好 `.env` |
| `npm run deploy` | 发布到 Cloudflare |
| `node test/worker-smoke.mjs` | 在本机模拟 Cloudflare 运行，检查登录、同步、批改 |
| `node tools/ai-check.mjs` | 用 24 道准备好的答案测 AI 批改准不准，换模型或改批改规则后跑一遍 |
| `node tools/tts.mjs` | 用 DeepSeek 生成朗读音频，只重做改过的句子。需要 ffmpeg 和 DeepSeek 密钥 |
| `python3 tools/audio-check.py` | 检查音频有没有“说完后又多出一段声音”，可疑的用 `node tools/tts.mjs 编号` 重做 |
| `node test/layout-check.mjs` | 在手机宽度下逐句检查有没有内容撑出屏幕（模拟 iPhone 的换行方式） |
| `python3 tools/reading-risk.py --mp3 待听.mp3` | 列出模型可能念错的句子，并把它们的音频拼成一个文件，听一遍就能查完 |

| 目录 | 内容 |
| --- | --- |
| `content/` | 句子、语法点和编写规范 |
| `src/shared/` | 网页和服务器共用的逻辑：注音、复习安排、记录合并、批改提示词 |
| `src/app/` | 网页 |
| `server/` | 自己服务器用的版本，只用 Node 自带的模块 |
| `worker/` | Cloudflare Workers 用的版本（线上网站） |
| `fonts/` | 裁剪过的 Zen Maru Gothic 日文字体，许可见 `fonts/OFL.txt` |
| `tools/` | 构建、字体裁剪、句子校验 |
| `deploy/` | 服务器上用的配置样例 |
