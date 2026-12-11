# 安全围栏（Safeguard Rails）

本文件固化本插件的"改动 / 构建 / 部署"护栏。**任何自动化脚本或人工操作都必须遵守**，违反即视为事故。

## 1. 改动范围护栏（Scope）
- **唯一可构建工程根目录**：`新仓库变动插件\`（含 `src/`、构建配置、测试）。
- 严禁在父目录 `腾讯开发新仓库变动插件\` 内运行 `npm install` / `npm run build`（那里是残缺副本，会失败）。
- 仅修改本插件自身源码（`src/` 内）；不得触碰 `node_modules/`、`.git/`、Obsidian 安装目录、任何兄弟插件。

## 2. 防误删兄弟插件铁律（No-Collateral）
部署到 Obsidian 测试库时：
- **部署目标清单的唯一真源是 `deploy-targets.json`**（UTF-8，含中文路径），`_deploy.ps1` 只读该 JSON，**不在脚本里硬编码任何路径**；新增/删除目标只改 JSON，不改脚本。
- 目标只能是本插件专用目录（`仓库监管测试` / `自制仓库监管` / 安装包目录）。
- **绝不**用 `Get-ChildItem` / `ls` 遍历 `C:\Users` 或 `.obsidian\plugins\` 去"发现"目标。
- 只做 `Copy-Item` 三文件（`main.js` / `styles.css` / `manifest.json`）。
- **绝不** `Remove-Item` / 递归删除 / 触碰 `\obsidian\plugins\` 下任何其它目录（测试高亮块、测试重复大纲、better-search-views、copy-section、floating-toc、hi-note、note-status、notebook-navigator、obsidian-another-quick-switcher、obsidian-pkmer、obsidian42-strange-new-worlds 等）。
- 目标目录不存在时仅 `New-Item` 创建该目录自身，不递归、不碰父目录其它内容。

## 3. 构建门禁（Build Gate）
- 部署前 `_deploy.ps1` 校验：`main.js` 必须存在且**比 `src/` 最新源文件新**。否则拒绝部署并提示先 `npm run build`。
- `npm run build` = `tsc -noEmit -skipLibCheck && esbuild production`。**必须 0 tsc 错误**才视为构建通过（tsc 报错是真实类型/崩溃风险，不能静默跳过）。
- 构建后必须把 `src/styles.css` 复制到根 `styles.css`（`npm run build` 已含此步骤）。
- 验证：构建后 `findstr` 关键符号确认 main.js 已重建。

## 4. 测试门禁（Test Gate）
- 每次提交前必须 `npm test` 跑通（jest 纯函数单测，覆盖索引自愈、分片、日记聚合、阅读状态等）。当前基线：**29 套件 / 282 用例全绿**。
- 新增/修改核心逻辑（自愈、索引、阅读状态、日期补全）必须补相应冒烟断言于 `src/__tests__/`。
- 测试用内存 adapter mock，不依赖真实 Obsidian 运行环境。

## 5. 提交护栏（Commit）
- `git add -A && git commit` 仅限本工程目录内变更。
- 不提交 `node_modules/`、`.js.map`、`.obsidian/`、`.log`（已由 `.gitignore` 排除）。
- 中文提交信息用 `git commit -F COMMIT_MSG.txt`（UTF-8）；**必须在 `git add` 之前就删掉该文件**（虽已加入 `.gitignore`，一旦先 add 过就会被一起提交）。
- JS 变更需用户**完全重启 Obsidian** 才生效（CSS 热重载不能替代 JS 重启）——回复用户时必须提醒。

## 6. 用户私有属性护栏（Privacy）
- 仅可安全读写插件维护字段：`评分`/`阅读进度`/`阅读状态`/`开始日期`/`计划日期`/`已读日期`/`阅读优先级`。
- **绝对禁止**读/写用户私有属性：`笔记状态`/`整理次数`/`#归档`/`[归档时间::]` 等。
- `阅读状态`三态是唯一授权写入例外（借阅=在读、标记已读=已读、重置=未读）。

## 7. 验证流程（每次发布）
1. `npm run build` → 必须 0 错误。
2. `npm test` → 必须全绿。
3. `_deploy.ps1` → 构建门禁通过后，按 `deploy-targets.json` 部署**全部目标**（当前 5 个；目录不存在则创建，源文件缺失则 SKIP）。
4. 提醒用户完全重启 Obsidian 验证。
