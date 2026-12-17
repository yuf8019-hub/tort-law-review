# 侵权法法条复习助手

面向《中华人民共和国民法典》侵权责任编第 1164—1258 条（共 95 条）的法条填空复习程序。题面、答案和法条原文严格基于 `侵权法法条.docx`。

## 功能

- 一条法条一张题卡，每次随机挖空 2—4 处，每空四选一。
- 同一法条有多组可挖空考点，重复练习时会换位置、换组合。
- 练习模式：20 题随机、95 题全练、无限模式、错题重练。
- 背诵模式：完整查看全部 95 条原文，支持关键词/条号搜索、按章筛选、复制单条或全部法条。
- 错题库：同一条法条只保留一张卡；每个空独立记错，累计错空总次数用于降序排序。
- 熟练标记：同一法条连续全部答对 2 次显示“熟练”，答错清零；不会自动移出错题库。
- 离线优先：断网也能练习；恢复网络后自动补传并合并。
- 多端同步：同一人的手机、电脑、平板输入同一个 16 位同步码即可自动合并进度。
- PWA：可部署后“添加到主屏幕”，接近 App 使用体验。
- 备份：支持导出/导入 JSON 进度文件。

## 立即体验（不部署云同步）

直接双击打开：

`dist/侵权法复习助手-离线版.html`

- 不需要网络，不需要 GitHub 或 Cloudflare。
- 第一次打开后点击“新建我的进度”，生成 16 位同步码。
- 该版本进度只保存在当前浏览器；换设备请手动导出/导入 JSON。

也可以本地启动完整项目（带本地模拟同步接口）：

```powershell
npm run dev
```

打开 `http://127.0.0.1:8788/`。此模式适合检查界面与同步逻辑，数据保存在当前本地服务进程内。

## 部署云同步（GitHub + Cloudflare 网页控制台，可不使用命令行）

部署只需要做一次。部署完成后，日常使用只需要输入 16 位同步码，不需要再登录 GitHub 或 Cloudflare。朋友的设备也只需要打开同一个网址并生成她自己的同步码。

### 1. 准备

- 一个 GitHub 账号（保存源代码）
- 一个 Cloudflare 免费账号（托管网页、Functions 和 D1 数据库）

> Cloudflare 的免费额度与是否要求绑定支付方式，以部署时平台当期规则为准。个人/两人刷题的数据量通常很小。

### 2. 将项目上传到 GitHub

先新建一个 GitHub 仓库，然后把本项目**文件夹里面的内容**上传到仓库根目录。上传完成后，仓库根目录应直接看到 `public/`、`functions/`、`schema.sql` 等文件。

如果使用 Git 命令行，在项目根目录执行：

```powershell
git init
git add .
git commit -m "Initial tort law review app"
git branch -M main
git remote add origin <你的 GitHub 仓库地址>
git push -u origin main
```

也可以使用 GitHub Desktop，或在 GitHub 网页选择 **Add file → Upload files**，把解压后的项目内容拖进去上传。

### 3. 在 Cloudflare 创建 D1 数据库

1. 登录 Cloudflare 控制台。
2. 进入 **Storage & Databases → D1 SQL Database**（不同版本界面可能显示为 **D1**）。
3. 点击 **Create**，数据库名称填写：`tort-law-review-db`，其他选项保持默认。
4. 创建完成后打开该数据库，进入 **Console**。
5. 把项目根目录 `schema.sql` 的全部内容复制到 Console 中并执行，创建 `events` 表。

### 4. 创建 Cloudflare Pages 项目

1. 进入 **Workers & Pages → Create → Pages → Connect to Git**。
2. 选择刚才上传的 GitHub 仓库。
3. 项目名称可填写：`tort-law-review`（也可用其他名称）。
4. Production branch 选择：`main`。
5. Framework preset 选择：**None**。
6. Build command 留空。
7. Build output directory 填写：`public`。
8. 点击 **Save and Deploy**，等待第一次部署完成。

第一次部署后会得到一个 `https://<项目名>.pages.dev` 地址。

### 5. 绑定 D1 数据库并重新部署

1. 进入刚创建的 Pages 项目。
2. 打开 **Settings → Bindings**（不同版本可能在 **Settings → Functions → D1 database bindings**）。
3. 点击 **Add binding → D1 database**：
   - Variable name：`DB`
   - D1 database：`tort-law-review-db`
   - 环境选择 Production；如有 Preview 环境也添加一份
4. 保存后，进入 **Deployments**，对最新部署点击 **Retry deployment**（或重新推送一次代码）。

必须重新部署一次，新的 `DB` 绑定才会生效。

### 6. 检查同步接口

部署完成后，在浏览器访问：

`https://<项目名>.pages.dev/api/sync`

如果看到类似 `{"ok":false,"error":"同步码无效"}` 的 JSON，说明 Pages Function 已正常运行，只是因为请求没有带同步码而返回 400。若显示 404 或 HTML 页面，检查 `functions/api/sync.js` 是否位于仓库根目录的 `functions/api/` 下。

### 7. 日常使用

- 第一台设备打开网址 → “新建我的进度” → 生成并保存 16 位同步码。
- 同一人的手机、电脑、平板打开同一网址 → “输入已有同步码” → 输入同一个同步码。
- 朋友的设备打开同一网址 → “新建我的进度” → 生成她自己的同步码（不要和你的相同）。
- 手机浏览器可“添加到主屏幕”。

### 常见问题

- 网页能打开，但同步状态显示“本地模式”：通常是 D1 绑定未生效，检查 Pages 项目的 `DB` 绑定并重新部署。
- 同步状态显示“同步异常”：检查 D1 是否已执行 `schema.sql`，以及云端网页是否能访问 `/api/sync`。
- 部署后仍看到旧版本：PWA 会缓存旧页面，刷新两次或清除站点缓存后再试。

## 同步与安全说明

- 同步码是学习进度的访问凭证，不包含姓名、手机号、邮箱等个人信息。
- 服务端只保存同步码的 SHA-256 哈希，不保存同步码原文。
- 云端保存的是追加式答题事件，按事件 ID 去重合并；多设备离线答题不会互相覆盖。
- 朋友不需要 GitHub 或 Cloudflare 账号；只有部署者需要。
- 同步码遗失后无法从服务器找回，请保存好同步码或导出 JSON 备份。

## 错题与熟练度规则

- 每次提交一张法条卡：
  - 每个错误空：该空错误次数 +1，法条累计错空总次数 +1。
  - 法条至少错一个空：答错次数 +1。
- 错题本按法条聚合，只保留一张卡；按累计错空总次数降序，其次按答错次数、最近答错时间排序。
- 同一法条连续全部答对 2 次，显示“熟练”；中间任一题答错，连续次数清零。
- 不提供自动或手动移出错题库功能。

## 项目结构

```text
public/                 静态网页与 PWA
  index.html
  styles.css
  core.js               纯逻辑：组题、事件合并、统计
  question_bank.js      生成的 95 条题库
  app.js                界面与交互
  sw.js                 Service Worker
  manifest.webmanifest
  icons/
functions/api/sync.js   Cloudflare Pages Function 同步接口
schema.sql              D1 数据表
wrangler.toml           Cloudflare 配置模板
data/
  articles.json         解析后的 95 条法条
  question_bank.json    完整题库数据
scripts/
  parse_articles.py     从 Word 解析法条
  pools.py              四选一选项池
  candidates.py         人工整理的可挖空考点与干扰项
  build_question_bank.py 校验并生成题库
  dev-server.mjs        本地开发和模拟同步服务
  bundle-single-file.mjs 生成单文件离线版
tests/
  core.test.cjs         组题、错题本、熟练度、模式测试
  sync.test.mjs         同步接口与多端合并测试
dist/
  侵权法复习助手-离线版.html
```

## 运行测试

```powershell
npm test
```

当前测试覆盖：

- 95 条法条与 401 个可挖空考点的完整性
- 每条法条重复组题时的 2—4 空、四选一、不重叠与组合变化
- 错题库合并、排序、具体错空计数
- 连续答对清零与“熟练”判定
- 20 题 / 95 题 / 无限模式抽题规则
- 同步码生成与校验
- 同步接口的多端上传、拉取、去重、同步码隔离
- 备份文件校验

## 重新生成题库

修改 `scripts/candidates.py` 或 `scripts/pools.py` 后执行：

```powershell
python scripts/parse_articles.py
python scripts/build_question_bank.py
npm run bundle
```

如果源 Word 文件移动了位置，请相应调整 `scripts/parse_articles.py` 中的 `WORKSPACE_ROOT` 约定（默认读取项目上一级目录的 `侵权法法条.docx`）。
