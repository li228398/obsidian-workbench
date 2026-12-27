<!-- 豆包工作：仓库内 AI 编码代理入口记忆；插件运行时不读取本文件，发布包也不包含它。 -->
# AGENTS.md · 这个仓库怎么接活（所有 agent 共读）

> 任何 agent 进仓先读这一页，再按指针读权威文档；不要凭上下文摘要直接改码。
> 最后更新：2026-12-18 · 豆包工作

## 0. 一句话

Obsidian「工作台 · 三插件合一」（01 仓库变动 / 02 高亮块 / 03 超级大纲），TypeScript + esbuild。目标是可发布的 App 级知识工作台，而不是 demo 堆叠。

## 1. 开工读取顺序

1. `豆包工作-长期记忆/核心记忆/偏好.md`
2. `豆包工作-长期记忆/核心记忆/工作流程与视图设计.md`
3. `豆包工作-生成的文档/豆包工作产出/三插件融合/设计/设计基线-20261217.md`
4. `豆包工作-生成的文档/豆包工作产出/三插件融合/设计/视图打磨验收单-20261217.md`
5. `豆包工作-生成的文档/豆包工作产出/三插件融合/设计/全插件产品化任务台账-20261216.md`

需要动态交接时再读仓库外父目录的 `交接快照.md` / `进度同步卡.md`；父目录只读，产出只能写当前仓库。

## 2. 施工范围与设计红线

- 审查对象不只是主区视图：侧栏、模态、编辑器装饰/横幅、文件浏览器与右键菜单增强、命令、排版整理、块操作、自动编号、索引缓存、事件解绑都要覆盖。
- 主区展示视图可使用季节头卡与低透明外缘装饰；工具侧栏默认中性紧凑，不铺季节大图/彩色洗光。
- 禁止写全局 `.modal` 背景，避免污染 Obsidian 核心和其他插件弹窗；品牌模态必须使用插件专属类。
- 颜色、间距、字体、圆角先进 `src/core/tokens/tokens.css`；组件只切 `data-*` 变体，不新增临时类名、内联碎值和 `!important`。
- 次按钮使用透明底 + 图标 + 短动作文案；图文间距至少 8px；同容器卡片等宽对齐，列表行可裸行。
- 视图数量维持 38，小于 40、硬上限 42；除非用户明确重启收敛，不再为凑数字合并入口。

## 3. 验证、同步与部署

```powershell
node scripts/sync-legacy.mjs --to-legacy   # 改了 ports 下 TS/TSX 后同步 legacy
npm run verify                             # typecheck + 双 TS 核对 + 单测 + CSS 闸门 + build + smoke
node scripts/deploy.mjs --target "<测试库插件目录>"

# 外部 App（apps/highlight-app）与原生 APK 壳：
# App 专项验收：node verify/version.cjs && node verify/screentime_unit.cjs && node verify/v3_2_usage_rhythm.cjs
# APK 工程已收进仓库 apps/highlight-app/android-shell/（离线 Gradle）；必须用 pwsh 7 跑脚本（勿用 Windows PowerShell 5.1，会按 GBK 误读无 BOM 中文 ps1）：
pwsh -NoProfile -ExecutionPolicy Bypass -File apps/highlight-app/android-shell/build-apk.ps1
```

- `verify` 必须全绿后才能提交；提交哈希如实写入产品台账/经验台账。
- 部署保留测试库 `data.json`；`main.js` 变化后需在 Obsidian 重载插件，必要时完全重启。
- 不手改根目录 `main.js`、`styles.css`，它们是构建产物。

## 4. Git 工作流：轻量 trunk + 远程检查点

单人 + AI 高频小批次优先，不强制 Git Flow 双分支；文档类不进入 Git（`.gitignore` 已排除 `豆包工作-生成的文档/`、`豆包工作-长期记忆/`、`工作日志/`、`归档/`、`设计图集/`、`docs/`、`交接快照.md`），主要提交代码、脚本与运行产物。

```powershell
npm run git:save -- "fix: 说明"          # 有改动先 verify，再本地提交到 main；不推送
npm run git:checkpoint -- "批次说明"     # verify + 提交（如有改动）+ 推送当前分支
npm run git:branch -- fix/short-name     # 可选：高风险/跨多轮才开短分支（本地）
npm run git:merge                         # 可选：短分支 verify 后合回 main 并本地清理
npm run git:push                          # 仅推送当前分支/未推送提交
```

- **主线**：`main` 是唯一长期主干；小批次直接在 `main` 提交。仅在跨多轮、高风险或需要并行时开短分支。
- **提交时机**：一个可交付小批次完成且 `verify` 全绿后提交；文档/台账改动不再单独提交。
- **推送时机**：按检查点推送——完成一个功能批次、当天收尾、换设备或大改前；至少每个工作日一次，既不每次提交都推，也不长期忘记推。
- **主干安全**：大改前先 `git:checkpoint` 留远端恢复点；稳定版本再执行 `npm run release:snapshot -- --verified --note "版本说明"`，zip/日志只落 `release-archive/` 且不进 Git。

## 5. 记忆与文档纪律

- 项目长期记忆/文档只留本地、不再提交 Git；全局长期偏好通过 memory 工具维护。开工仍先读 `AGENTS.md`、`豆包工作-长期记忆/核心记忆/偏好.md`、`工作流程与视图设计.md`、设计基线、验收单与产品台账。
- 项目内文档与设计基线的 SSOT 仍是 `豆包工作-长期记忆/` 与 `豆包工作-生成的文档/.../设计/`；发现旧口径冲突直接更新权威文件或改成指针。
- 文档和记忆使用 Edit/Write 精确修改，禁止 shell 拼接插入。
- AI 生成的文档、记忆、工作文件加「豆包工作」标记；插件源码不加。
- 口径一处定义，其他文档只指路；新增术语归入 `豆包工作-长期记忆/核心记忆/视图构成与术语定义.md`。
