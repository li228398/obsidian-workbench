# 高亮块插件长期记忆（合并版，2026-09-29 整合两份旧记忆）

> 本记忆由旧两份合并：外层 `腾讯开发高亮块插件/.codebuddy/memory/MEMORY.md`（架构/缓存/性能/集市）与仓内 `memory/MEMORY.md`（构建/部署/Git 规范/血案历史）。重复内容已去重，避免日后两本各说各话。

## 项目 / 构建 / 部署
- ⚠️ 本工作区长路径（多层中文目录）会让 `replace_in_file`/`read_file` **间歇性**报 "path does not exist" → 批量/复杂改动优先用 **Node 补丁脚本**（读→字符串替换→写回，每处先 includes 校验）。环境只有 node，无 python。
- 唯一活动源码 `高亮块插件仓库/src/`（`main.tsx` 入口，~470 ts/tsx，14 ItemView / 25 service / 45 命令）；构建配置 `高亮块插件仓库/build-config/`（node_modules 在此）。根目录其它旧源码/构建目录已归档到 `归档文件/`，**禁止引用**。
- 命令：TS 闸门 `node c:\Users\22839\_run_tsc.cjs`（重点 TS2304）；生产构建 `cd 高亮块插件仓库/build-config && node esbuild.config.mjs production`；`_smoke.cjs` 一键构建+测试+部署（加 `--mobile` 同步手机目录）。
- 产物 `高亮块插件仓库/Obsidian插件包/`；部署：① 测试库 `.obsidian/plugins/obsidian-highlight-blocks`（只覆盖 main.js/styles.css/manifest.json/versions.json，**勿动数据**）② `移动端便捷复制插件包/obsidian-highlight-blocks`（全量）。**esbuild 中文转义成 `\uXXXX`**。
- 改完 main.js 必须**完全重启 Obsidian** 才生效（CSS 热重载不能替代）。组件 css 不参与构建，须手动合进 styles.css。
- 备份 `scripts/backup-plugin.ps1`（→ `plugin-history-backup/`）；工作流 `scripts/work.ps1`。Git 提交规范 Conventional Commits（`<type>(<scope>): <subject>`，见 `docs/GIT_COMMIT_CONVENTION.md`）。
- ⚠️ **全插件禁用 `window.prompt`**（Obsidian 基于 Electron，原生禁用、直接返回 `null` 并在控制台报 "prompt() is and will not be supported."，用户侧症状是「点了按钮没反应」）。统一用 `src/utils/promptModal.ts` 的 `promptTextModal(app, opts)`。

## 高亮块 markdown 格式（唯一真相）
- `src/utils/helpers.ts` 的 `blockToCallout()`/`parseCalloutToBlock()`：`> [!highlight-主题]` / `> 短标题(<50字)` / `> 正文` / `> #标签` / `> ^hl-<sec>-<5位base36>`。锚点 `^hl-` 必需；`createdAt` 由 ID 反推；引用锚点一律 `#^`+完整 id（曾误写 `'#^hl-'+id` → 闭环断裂）。

## 主题治理约束（2026-09-29 定）
- `settings.themes` 是主题**唯一权威源**。除「设置页主题区」与「主题管理面板」外，所有界面（收件箱、创建/编辑块、模板选择器）只能**选择**已有主题、不能输入新建（ThemeCombobox 入口 `allowCreate=false`）。
- 库内 callout 用过的「野主题」由 `main.tsx reconcileOrphanThemes()` 在**首次启动一次性**并入 `settings.themes`（标记 `__themeOrphansReconciled`），之后不再动态发现。`AddBlockModal.buildThemes` / `getAvailableThemesForEditor` 已改为只返回 `settings.themes`。
- 改回「动态扫描 callout 合并野主题」或给对话框/收件箱加「新建主题」输入，会重新制造数据不一致——禁止。
- 主题名健康度（2026-10-03）：`helpers.ts` 的 `getThemeNameIssue()` 判定含文档扩展名 / 路径分隔符 / >28 字者为可疑（用户库里出现过把文件名当主题的值）；`safeTheme()` 另做只读归一（全角→半角、全角空格→半角、连续空白折叠、去首尾），解决「夹地 / 夹地␠ / 夹　地」被算成三个主题。`createTheme`/`renameTheme` 在**数据层硬拦**——野主题一旦创建会被 `reconcileOrphanThemes` 并入 `settings.themes` 并散进全库 callout，事后清理代价远高于入口拦一道。历史存量走设置页「清理可疑主题」→ `ThemeCleanupModal`，逐项选目标主题后**复用 `renameTheme`** 做迁移（勿另写全库 callout 重写逻辑）。

## 持久化 / 缓存铁律
- 写作台写盘统一走 `patchPasture(patch)`（写前重新 loadPasture 取最新快照为基底）——60s 定时 refresh 若用旧快照写盘会覆盖集市并发写入的 plannedRefs。
- `setPlugin(plugin)` + `setAnalyticsFileWriter(...)` 必须同时注入，缺一静默丢数据。`PastureData` 多处 read-modify-write：一律以 `pdRef.current` 为基底构造 next 并**立即推进 pdRef**，否则同帧覆盖（症状：预创方向/刚归入的卡重启后消失）。缓存双轨：block-store/ 新权威源。
- `analytics-data.json > pasture` 存的是 **JSON 字符串**（`setPastureRaw(JSON.stringify(pd))`）；设置项在 `data.json > highlight-blocks-settings`（非顶层）。

## 视图刷新 / 侧栏铁律
- `updateViews(force?)` 唯一入口；切 tab 不销毁，`pendingViewRefresh` 补刷。**左/右侧栏只用 `ensureSideLeaf`**，严禁 `detach()` 顶掉用户文件浏览器/大纲。
- ⚠️ 侧边栏（`views/SidebarView/ThemeSidebarView.tsx`）**已弃用虚拟列表**（2026-10-03，`react-window` 已从 `build-config/package.json` 移除），改普通滚动容器 + 渐进加载（首屏 40 条）。**不要再引入虚拟化**：变高行估算（固定高度 + 按字符数猜行数 + 逐行 ResizeObserver 回写）正是「卡片被拦腰截断/错位/底部空白带」的根因，而侧边栏可见卡片仅 3~4 张，复杂度远超收益。
- 侧边栏宽度必须**实测**（`ResizeObserver` 量容器，<360px 走单列），不能用 `isMobile` 也不能靠视口断点：桌面右侧栏常只有 300~400px，而全仓响应式都写成 `@media (max-width:768px)`，在 1920 屏上永远不命中。
- 侧边栏列表高度**不要用 JS 缓存的固定像素值**（原 `window.innerHeight - 340` 魔数在折叠概览区后与真实高度差约 250px，被 `overflow:hidden` 裁掉）；容器是 `flex:1` 时让内容自己撑开，确需测量时优先取 `.view-content` 实际高度。观察容器高度时**要一并观察头部**——折叠时头部先变，同批次里容器 `clientHeight` 仍是旧值，RO 观察不到净变化。
- 侧边栏的 tab / 排序等状态**不要在非用户意图的路径里静默改写**（原空态星标按钮硬编码 `setSortType('time')` 导致分组消失且因排序按钮藏在折叠区而无法恢复）；一切会改变列表分组的状态切换，入口必须常驻可见。
- **侧边栏职责边界（2026-10-04 用户定义）**：只展示「当前文档内的高亮块」与「全库星标高亮块」两个范围。跨全库主题聚合（🗂 主题网格）**仅星标 tab 可用**，本文档 tab 隐藏入口并在切回时复位 `viewMode/themeFilter`；概览条已移除时光档案 📖 按钮（弹窗功能仍在 `StreamStrataModal` 入口保留）。

## 规模 / 性能
- 新 state 必须在引用它的 useMemo 依赖数组**之前**声明，否则 TDZ：Cannot access x before initialization（两套测试同时红，esbuild 还可能只报 already declared）。
- 启动瓶颈仅 scanBlocks。田野卡顿：昂贵计算（valuationList/timelineBuckets/docCiteStat/recs/landscape）**均 useMemo**；注入 CSS 仅挂载一次；放大器是 `useNowTick`（60s→180s）。**`ManorCard`/`MarketCard` 加 `React.memo` 无效**（props 含 ReactNode `actions` 与内联回调，浅比较必不等）——要 memo 须把 `actions` 改结构化原始 prop。

## 功能导航 / 图标 / 视图样式
- 名称「高亮块：功能导航」三处同步（命令/ribbon/弹窗）；清单自动派生（视图→VIEW_CATALOG；命令→COMMAND_CATALOG），绝不手写静态数组。
- ribbon 8 个 Lucide 图标；`TAB_VIEWS[].icon` 必须 `setIcon()`，无效名渲染成空白。
- 往运行时注入的 CSS 模板（st.textContent = `...`）追加规则**必须锚定模板内最后一条规则**；用 document.head.appendChild(st) 作锚点会把 CSS 插到模板外成裸 JS，esbuild 报 Expected ";" but found "{"。
- 闪念/写作台/知识田野 样式 100% 在各自 tsx 运行时注入 CSS（`MM_CSS`/`injectWritingDeskStyles`/FieldManorView 内 `fm-*`）；styles.css 中 `.mm-*`/`.wd-*`/`.fm-*` 均为 0，改这三视图**不要去 styles.css**。田野文字色勿硬编码深棕，用 `color-mix(in srgb, <色> N%, var(--text-normal))`。
- 触控：按钮最小 40-44px；新交互补 `:focus-visible` 与 `@media (pointer:coarse)`。移动端壳头部 `@media (max-width:640px)` 兜底（手机端改完重复制插件包）。

## 知识田野 / 集市结构（用户权威）
- 结构 =「共同筛选（农场粗采+牧场优选）」+「两个并列终端（工坊/集市）」，Y 型非流水线。集市内部连续三态：定方向 → 绑文章 → 写进正文。
- 术语：`定方向`(写 `plannedRefs[].directions`)/`绑文章`(写 `docPath`)/`写进正文`(写 `![[…#^hl-id]]`)；「入料」叫**送加工区**。
- 5 视图真分页：home/farm/workshop/market/lake(渔场+谷仓, 受 hideAdvanced)。打开产物用 `openDoc`（**切勿用 `onNavigate`**，后者专门定位高亮块行，对普通 md 静默失败）。
- 集市 =「仪表盘 + 三阶段」：`marketStage`∈{pick,bind,write}。`pick`=选料定方向；`bind`=方向管理/绑文章；`write`=文档总览/写进正文。`DirectionPicker`（panelsShared 导出）：受控按钮+可搜索弹层，方向来源分层（📌在用/🏷自建/⚙️设置页/🧩内置）只在弹层内分组。**`MarketCard`**（panelsShared 导出，复用 `.fm-selcard` 类——workshop/fishery 共用不可改名）：卡内只呈现+1-2 原子操作，不内嵌方向展开/select。正文用 `bodyText(b)`（去首行重复），勿直接 `b.content`；>120 字截断展开。
- 去重：素材池🐑 与 方向管理·待分配方向 同批 `refCandidates` 合并到 pick。💥 解散方向 加 `window.confirm`。
- **「引用后怎么标记」**：绑文章后，到**写作台**用「待嵌入」一键把块插入文章正文（`![[…#^hl-id]]`），集市扫描文档自动检测回链并标 ✅已引用（被动，无手动按钮）。`citeMap===null` 时显示「—」，进入集市自动扫描、集市内改文档实时刷新，也可点「🔎 重新扫描引用」。
- helpers.displayBlockName(b)：标题 → 正文首行(30字) → 「(无内容)」，全仓展示名统一兜底。
- **卡片点击语义 = 看全文**：`ManorCard` / `MarketCard` 经 `BlockPreviewCtx` 打开 `viewBlockFull` 预览模态（「定位原文 / 编辑」在模态内），别改回点击直连 `onNavigate`；长卡默认收起（`expanded` 初值 false）。
- 集市三阶段：pick 已选置顶 + 「仅看已选」跨来源筛选，`batchAssignDirection` 成功后清空 `refSel`；bind 顶部「方向 / 文章索引」条 + 方向行一行化（方向名 · 进度 · 文章按钮 · ⋯）+ 卡片底部只留「⤵ 跟随 xxx.md」与 ⋯；write 列出未插入正文的块。动作名统一「送加工区」。
- 集市 bind 的低频动作统一走 obsidian 原生 `Menu`：`market.tsx` 的 `showDocMenu` / `showDirMenu` / `showBlockMenu`（推荐送加工区 / 重命名 / 解散方向 / 单卡改绑 / 移出 / 看全文），**不要在行内堆按钮**。

## 用户偏好
- 偏好整体隐喻感，重大设计分叉先确认；回答前查清代码。反馈常为截图+现象，观感问题按视觉冗余度改（补正文预览/统一高度）而非只改功能。
- 牧场「入栏原因」徽标逐条展示勿聚合（否决过「📌 3」）；信息可读性 > 减噪，同类聚合决策先问。

## 待办
- 田野「活农庄动态」（L1/L2/L3），成本中高，待定。
- 集市「今获」数据源未接入。
- 集市自定义方向：自由文本入口与 `DirectionPicker` 并存，待评估收敛。
- `MarketCard` 若要 memo，须把 `actions` 改结构化原始 prop（浅比较必不等）。
- 集市三阶段改版（已选置顶 / 按文章聚合 / 未插入块清单）待用户复测。
- 长列表窗口化：`SectionBody` 的 `virtual` 分支仍是死代码（桌面端田野全量渲染）；`fishDiscoveries` / `workshopDocs` 全库扫描待实测。
- 是否加集市内「手动标记已引用」按钮（当前为写作台被动检测）。
- `manifest.json` 无 `commands` 字段：若上架社区市场需补入命令清单。
- 跑一次设置页「清理可疑主题」把存量脏主题合并掉（会重写全库 callout，**先备份 vault**）。
- `build-config/node_modules` 里 `react-window` 仍在（已无引用），可 `npm prune` 清理。

## ⚠️ 全局安全铁律优先（2026-12-02 更新：高亮块也纳入私有仓推送）
- 提交策略（用户 2026-09-29 授权「每次修改后如果没有问题你可以自行提交」）：每次修改经构建/测试验证无问题后，**可自行 `git commit`**——仅限本插件单一仓库、只 `git add` 本次任务相关文件、绝不捎带用户未完成的其它 WIP（如 field-manor / inbox 的在改文件）。
- **推送（2026-12-02 用户明确纠正）：高亮块与另两个插件一样，私有仓每批验证通过后也要 push，走 `node git-push-safe.cjs push --repo=highlight --yes`。** 旧规则「高亮块只提交不推送」已作废。本仓库有不少用户未提交 WIP，push 前务必只显式 add 本次相关文件、用闸门校验远端/数据文件/暂存区越界。
- **插件版本文件（manifest.json / versions.json / package.json 版本号）必须随每批主动构建 + 提交**（用户 2026-12-02 原话「只是插件版本文件需要主动」）：esbuild 会自动写回当天日期版，但改完要确认这几个文件已进本次 commit，不要漏。
- 仍绝对禁止：`--force` / `reset --hard` / `clean` / 删分支 等破坏性操作；公开仓 / 社区 PR 仍须用户明示；提交前先 `git rev-parse --show-toplevel` 确根，绝不跨仓库提交。
- 理由：用户不便逐仓查看 git（IDE 源代码管理面板只显示工作区根，根目录不是 git 仓库），故明确授权自主提交；不推送会让本地提交在灾难时全丢，故 12-02 起纳入推送。
