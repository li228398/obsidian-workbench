# MEMORY

## 构建 / 部署 / 测试铁律
- 唯一构建根 `新仓库变动插件/`（.git/src/esbuild/jest）；**外层非 git，勿构建/提交**。脚本 `npm run dev|build|test`（build = tsc -noEmit && esbuild + 复制 `src/styles.css`→根 `styles.css`）；npm 用 `npm.cmd`。根 `main.js`/`styles.css` 是产物，**须一并提交并部署**。
- 部署：build → `powershell -ExecutionPolicy Bypass -File _deploy.ps1`（`deploy-targets.json` 现 2 项：主测试库 `vault-changelog` + 移动端插件包 `vault-changelog`；原 3 个过时路径已移除）。**JS 变更须完全重启 Obsidian**（CSS 热重载不算）。build+deploy+git commit 自 2026-09-28 起自主执行，不再询问（破坏性/强推/推远程除外）。
- 探针验 main.js 新符号只认**字符串字面量**（prod minify 改函数名，但 `vc-*` 类名在）。`src/backends/diff.ts` 被外部回写 → **禁改**。
- ⚠️ PowerShell 传 git message：`-m "...\"right\"..."` 里的双引号会**提前结束字符串**，后续内容被拆成独立参数（症状：`fatal: /: '/' is outside repository`）。含引号 / 斜杠的长 message 一律用临时 `.cjs` + `execFileSync('git',[...])` 数组传参。
- 版本号策略（2026-09-30 决策）：开发中用 `YYYY.MM.DD` 日期版，构建自动打当天日期，不再手动 bump 语义号；上架社区改回 semver。当前 `v0.9.2` 将改为日期版。

## 数据铁律（私有属性）
- 可写：`评分`(1-6)/`阅读进度`/`阅读状态`(未读|在读|已读)/`开始日期`/`计划日期`/`已读日期`/`阅读优先级`；重构追踪 `来源`/`合并自`/`拆分至`/`移动至`。
- 禁止：`笔记状态`/`整理次数`/`#归档`/`[归档时间::]`。

## UI / 布局铁律
- `.vc-*` 视觉兜底用内联 `setProperty(...,"important")`（只认 kebab-case，驼峰静默忽略）；**布局/盒模型内联 !important 会阻断 @media → 别加**。
- 不用 `position:relative!important+z-index`；用 `gap+flex-shrink:0`。模态关闭用 Obsidian 自带 `.modal-close-button`（禁自建 ✕）。
- 移动端(≤420/640px)：grid 横向溢出子项 `min-width:0!important`；头部 `flex-wrap:wrap`。
- 脚手架：`ui/modal-shell.ts`/`skeleton.ts`/`responsive.ts`(isMobile()≤640px)；前缀 `.vc-tt-*`(时间旅行)/`.vc-tag-*`(标签树)/`.vc-cal-*`(日历)/`.vc-bs-*`(书架)/`.vc-search-*`(高级搜索)。
- **flex 血案**：① 一字一行=`flex:1`(basis0)+`min-width:0` 被 nowrap 兄弟挤爆 → 改 `flex:1 1 12em`+行 `flex-wrap:wrap`；② 字体重叠=nowrap+`min-width:0` → 父 `flex-wrap:wrap`+`overflow:hidden`。判据：保底宽度用 em/px basis，别用 0。
- **CSS 媒体查询嵌套护栏**：`@media` 未闭合会吞掉紧随的桌面样式（症状「桌面样式全没生效」先查这里）。`src/__tests__/styles-nesting.test.ts` 校验配平+「桌面必须生效」选择器清单，**改 CSS 必跑，新写桌面基础样式必须补进清单**。
- **button 固定高度血案（2026-10-04，无头浏览器实测坐实）**：Obsidian 基线 `button { height: var(--input-height) }`（默认 30px）**写死按钮高度** → ① **多行内容放进 `<button>` 必被压扁**（「本文重复」出现位置条目放 button：occ 恒 30px，`padding8+border2+gap2+位置行15=27px`，只剩 **3px** 给两行上下文，`overflow:hidden` 一裁就成了"叠在一起的一条线"）；② 胶囊按钮按内边距定尺寸的意图被吃掉（`padding:2px 8px` 想要 19px，实测一律 30px，比设计稿胖一圈）。**规矩**：视图里的**多行可点区域用 `div[role="button"]`+`tabindex="0"`**（自补 Enter/Space），并在 `styles.css` 顶部保留全局护栏 `.view-content button[class*="vc-"]{height:auto}`；护栏断言在 `src/__tests__/doc-dup-manage.test.ts`。
- **改 CSS 前先量高度，别靠猜**：用 skill `obsidian-visual-check`（`node …\visual_check.cjs render <片段> --plugin vault --theme both --select "<选择器>"`）出图 + 量高度；平台事实见 A 总库 `feedback_css_measure_first.md`：血案教训——只改"盒子内部的裁切机制"（`-webkit-box`+`line-clamp` → 普通块+`max-height`）而盒子本身只有 3px 高，是白改。
- **文档划线观感：别"降权过头"（2026-10-04 回调）**：`--vc-ul` 现为 `moss 78%`、`--vc-ul-thickness: 1.8px`、`--vc-ul-offset: 2.5px`，
  且正文与侧栏列表两处都设 `text-decoration-skip-ink: none`。血案：2026-10-03 为"小字号不抢字"收到 `1.5px / 2px / 62%`，
  实机截图对比后发现**亮色主题下几乎与正文同淡**（"标了跟没标一样"）。另注：`skip-ink: auto` 会在西文降部（g/y/p/j）留缺口，
  中文混排下像"线被切断" —— 本插件的划线是**标注**语义，要一条连续的线。
  - 可调点：三个 `:root` 变量（颜色/粗细/偏移），改完直接看效果；样式档位（实线/虚线/荧光笔）在设置页「文档划线样式」。
- **列表类视图要有批量展开/收起（2026-10-04）**：`文档标记` 视图 head 现有「全部展开 / 全部收起」（`.vc-ul-expandall`，
  复用 `.vc-ul-mode` 外观），点击整列表重画、逐条「展开全文」按钮同步变「收起」；空态时用 `.vc-ul-hide` 隐藏它。
  它是**视图级偏好**（切文档保留），不是文件状态。新写列表视图请照此提供批量开关，别只给逐条。
- **常驻覆盖层必须"静默可见"（2026-10-04 用户反馈）**：总览条这类常驻覆盖层要在**无交互时**就看得见 —— 现为常态 `7px / 0.9` 不透明度 + **一层极淡轨道** `STRIP_TRACK`(`rgba(150,150,150,0.16)`)，悬停 `12px / 1.0`。血案：常态 `3px / 0.4` **且条子没有轨道**，而色块只画在"有改动的行"上 → 没改动的位置完全透明，连"条在哪儿"都看不出，用户只能靠猜去悬停它。
  - 教训一：**"低调"要落在条子层（宽度 / 透明度 / 轨道），别把色块本身调淡**（色块调淡在不同主题下表现不稳）。
  - 教训二：**"悬停才可见"等于要求用户先知道那里有东西** —— 常驻指示器必须先可见、悬停只用于"加宽 / 加亮以便精确定位"。
  - 调参时同步 `src/__tests__/change-ruler-interaction.test.ts`（断言已改为"比常态更宽"，只锁交互契约，不锁像素）。
- **内联下沉（L3）约定（2026-10-04 试点定稿）**：把 `style.cssText` 下沉为 CSS 类时，用**双层作用域** `.vc-x-modal .vc-x-thing`（特异度 0,2,0）而非裸类——用以对冲"主题单类规则盖掉插件样式"的历史顾虑，**不靠 `!important`**；新写的基础样式**必须补进** `styles-nesting` 的桌面清单（**别列只作前缀的容器类**，护栏判定是"选择器后紧跟 `{` 或 `,`"）。下沉**必须逐属性核对**：按类名映射旧 `cssText` 与新规则、令牌折回 px 后比对（本轮靠它抓出 `.vc-rd-tip` 圆角误用 md(6px)、旧值 8px）。下沉后**顺带能白拿 @media 能力**（内联 `!important` 会压住媒体查询）。
- **空态一律用 `buildEmptyState`（`ui/empty-state.ts`）**：视图/模态级用整幅（图标 + 主/副文案），**仪表盘小卡片用 `compact: true`**（18px 图标 + 小留白，防撑爆卡片）；「正在扫描…」这类**进行中提示不是空态**，用各自的 `*-loading` 类。护栏 `src/__tests__/empty-state-usage.test.ts` 的存量名单已于 2026-10-04 **清零**（再写裸空态类会直接红）。

## 颜色语义
- `--vc-up:var(--vc-moss)`(绿)/`--vc-down:var(--vc-clay)`(红) → `.vc-wd-plus/.vc-wd-minus`；git 亮色 `--vc-green/--vc-red` 仅图形；`--vc-amber` 时间光泽；`--vc-pos/--vc-neg` 净变动。

## 时间 / 时区
- 显示「某一天」绝不用 `toISOString()`（UTC→东八前一天），用 `fmtDay()/dateKey()`；测试时间戳用 TZ=Asia/Shanghai。
- 快照裁剪(50版/90天)→生日 90 天后空洞；mtime 移动端返 null；createdAt=首次看到。

## 编年史 / 日历
- `core/chronicle.ts` 单例按月分片 `.repo-dashboard/chronicle/YYYY-MM.json` 只追加；钩子挂 main.ts vault 四事件。血案：DataAdapter.write 不建父目录 → 修 ensureDir()。
- 日历三档月/年/回廊；点格→DayChangesModal、点条目→FileHistoryModal(initialRef)；7 列 `repeat(7,minmax(0,1fr))`；热力图=单色相透明度递进。图表(`ui/change-trend.ts`)必须有 y 轴整数刻度+网格+左标签(padL=30)。

## 功能要点
- 批量属性/标签：整批撤销=「撤销上次批量操作」；重组只备份+插 wikilink 幂等，绝不删/移源；自动分类/编号只移动不删。
- 看板 `scheduleRender()` 1.5s 防抖+renderSeq 防并发；全库扫描(getStaleNotes/buildLineageEdges)加 30s TTL 缓存；字数复用 wordDataCache。
- 状态胶囊五态；阅读进度以光标为权威；增量导出暂存 `views/staging-view.ts`(git index 语义)。
- **增量导出基线血案（2026-09-27 修）**：基线存 `${storageDir}/export-staging.json`。**文件缺失/不可信时首次 `load()` 必须立刻落盘** —— 否则每帧都返回「此刻」作 `baselineAt`，`computeStaged` 里 `c.timestamp <= baselineAt` 把全部变动跳过 → 视图恒空；而写盘路径 `advanceBaseline/clearStaging/saveExcluded/resetExcluded` 都要先有暂存项才触发 → 死锁。现由 `ExportStagingStore` 的 `cached` + `persist()` 兜住。回看更早：`shiftBaselineTo/isoDaysAgo`（只动 baselineAt，保留逐文件指纹）；能回看多少取决于快照保留（50 版/90 天）。
- 时间树地基 `core/time-bucket.ts`：`monthKeyOf` / `buildYearMonthTree`（年→月→文件）。月份一律取**本地**年月；`YYYY-MM-DD` 这类无时区串**按字面切片**（按 UTC 午夜解析会掉前一天）；未知时间**恒排最后**且绝不猜。`chronicle.monthKey` / `export-staging.monthsBetween` 都是私有的，勿重复自造。
- **时间树已落地（2026-09-27）**：**不**做独立视图、**不**与增量合并成一棵树，而是**内嵌进暂存区视图**做「按日期 / 按增量」两档切换（合容器不合模型）。「按日期」档复用 `core/time-bucket` 渲染 年→月→文件；时间来源兜底链＝快照 `getAllEntries().createdAt`（跟踪重命名）→ 缺失时 `vault.getMarkdownFiles()` 的 `stat.ctime` 兜底（保证首次打开就有内容）；拿不到进「未知时间」恒最后、绝不猜。节点带 `data-node-key` / `data-file-path` 便于渲染态断言。

## 功能菜单 / ribbon
- `views/catalog.ts`(视图) 与 `ui/modal-catalog.ts`(**须标 kind:"page"|"tool"**) 两份目录须同步；`settings.pinned` 置顶项会**从位置分区跳过**（「菜单里没有」先查 pinned/kind）。
- ribbon 4 个：仪表盘/变动日志/功能菜单/随机漫游。随机漫游 `commands/roam.ts`（`roam-random-note` 直接打开、`roam-config` 转设置页书架分区）。

## 任务中心视图（`src/views/task-center-view.ts`）
- 独立视图类型 `vault-changelog-task-center`；分组模式 `settings.taskCenterGroupMode`（`date`/`file`），切换写入设置（记忆）。
- **「按日期」= 逐日分组（2026-10-05 用户拍板：要「像 2026年10月5日 这种」）**，纯函数 `groupTasksByDate`：
  顺序＝**逾期（逐日，最早的在前）→ 今天 → 未来（逐日，近的在前）→ 无日期 → 收件箱待分流**。
  后两组排最后但**绝不能丢**（丢了用户会以为任务没了，单测锁死）；同一天的不同来源（待办/在读/阅读计划）合到一组。
  日期说法**统一**用 `formatCnDate` / `relativeDayLabel`（今天/明天/昨天/逾期 N 天/周X，8 天外不加相对说法），
  组头与行内**共用同一套说法**（不许一处说「今天」另一处冒 2026-10-05）；天数差按 **UTC** 算（夏令时不歪）。
- 顶部工具栏两行：① 标题 + `按日期｜按文件` segmented ② 筛选框 + 「折叠/展开日期」+「展开/收起段落」+ 刷新（**已移除每组「显示更多」**）。
- **点行 = 展开段落，跳转 = 行右「跳转」按钮（2026-10-05 用户拍板：「不要点击直接跳转，我希望是展开」）**。
  读内容是高频动作，点整行跳走 = 每次想读都被带走。不可展开的项（收件箱待分流等）加 `.is-static`：**行不可点**（去掉 role/tabindex），免得"看着能点、点了没反应"。行 `aria-expanded` 跟着变。
- 「折叠日期 / 展开日期」批量操作 `lastGroups` 的 key；按钮文案由 `collapsed` 集合**实时推导**（不另存布尔量，否则手点单个组头后与全局状态打架）。
- 筛选 `query`：内存过滤（标题/来源/日期/段落标题，不重扫盘），统计改口「筛出 N 项」，无命中给空态；焦点还原仿 `capture-inbox-view` 的 `refocusSearch`（否则打一个字就失焦）+ 150ms 防抖。
- **文档标记样式必须按"真实 DOM"写选择器（2026-10-05 血案）**：`<u>` 划线是真元素（`.markdown-rendered u` / `.cm-line u` 有效）；
  但 **`~~文字~~` 在 Live Preview 里不产生 `del`/`s` 元素**，Obsidian 挂的是 class（官方 app.css：`.cm-strikethrough { text-decoration: line-through }`）。
  删除线降权规则原先只写 `del`/`s` → **编辑模式整段没被覆盖**，一直用平台默认实色删除线（用户报「文档内还是原样式、电脑端也不好」）。
  已补 `.cm-strikethrough`；`HyperMD-strikethrough` 不存在，无需兼容；`~~` 标记符是 `.cm-formatting-strikethrough`（平台自己淡化，不覆盖）。
  护栏：`src/__tests__/doc-markup-style.test.ts`（类名必须在选择器列表里、阅读模式 del/s 双覆盖、降权三要素）。
- **点标记 = 弹动作条（2026-10-06 用户改版：复制 / 移除标记 / 引用；划线 `<u>` 与删除线 `~~` 通用）**：`ui/underline-click.ts` 在 **`mousedown`** 里
  `preventDefault()` 拦住光标落点。**旧实现是「点一下 → 选中整段内文」，光标因此进入行内 HTML 的 `<u>` 区间，
  Live Preview 立刻把源码摊开**（用户原话「点击似乎是变成源代码」）。拦 `mousedown` 而非 `click`：落点在按下那一刻就定了。
  **代价（有意接受）**：划线内部不再能拖选 / 落光标，想编辑就点在划线前后走方向键。**别再改回「点击选中整段」**。
  - 动作条 `ui/underline-menu.ts`（`.vc-ulmenu`）：单例、位置夹在视口内（下半屏翻到触点上方）、Esc / 点外 / 滚动关闭；
    **「关闭监听」必须 `setTimeout 0` 延后挂**，否则被触发它的那个 mousedown 立刻关掉（动作条一闪就没）。
  - 引用口径 = 大纲名（`nearestHeading`，**不带 `#`**，代码块里的 `#` 不算）+ 换行 + 划线内容；无标题用文件名兜底。
  - 移除：编辑模式走 CM6 事务（可撤销）、阅读模式走 `vault.process`；**两条路径都先核对片段是否还是原来那段**，
    对不上只提示 `这处划线已经变了`、绝不改正文（`removeMarkupAt` 返回 `null` 即此意）。
  - 侧栏「文档标记」只在**已打开时**同步滚动（`scrollUnderlineInSidebar(..., openIfClosed=false)`），别在点划线时弹面板。
  - **删除线同样接这套动作条（2026-10-06）**：命中判定是 `markupAt`（= `extractMarkup`，两种标记都在内），
    按钮/文案按 `item.kind` 变（移除划线 / 移除删除线）。阅读模式除 `<u>` 还要认 **`del`/`s`**
    —— `~~` 在预览里渲染成 del/s，不是 u（与 10-05 那条 CSS 血案同源）。
- **总览条：相邻改动要视觉合并 + 悬停给即时提示（2026-10-06）**：`ui/change-ruler.ts` 新增 `mergeNearbyRanges`
  （间隔 ≤ 1 行**且同色**才并）。用户报「去掉高亮块格式后出现两个有一定距离的绿条」，真因是行级 diff 在
  「恰好与基线相同」的行上锚定：callout 里的裸空行（不带 `>`）前后一致 → 一次逻辑连续的编辑被切成两段
  （已复现 `[{2,2},{4,4}]`，用户场景固化为回归测试）。**合并只做在渲染侧** —— `computeAddedRanges` 保持忠实，
  否则文档内联行高亮会把空隙行也标成「新增」；段的 `parts` 保留真实子区间，提示与联动高亮按真实行给。
  悬停提示 `.vc-ruler-tip` **必须挂在 `.cm-editor` 上**（条子只有 7px 宽且 `overflow:hidden`，挂里面会被裁掉），
  替代要等约 1 秒、样式不可控的系统 title。
  - 另记（免得下次再猜）：本插件**不在 `vault.on("modify")` 上写回笔记** —— 排版整理默认 `enabled:false`
    且自带「自写冷却」；别的插件报写入失败别先归因到本插件（2026-10-06 查 `data.json` 排除过）。
  - 合并阈值已做成**设置项** `changeRulerMergeGap`（`0`=不合并 / `1`=默认 / `2`；设置页「总览条：改动块合并」）：
    `mergeNearbyRanges(ranges, gap)` 里 `gap <= 0` 表示不合并（内部取 `-1` 让空隙判定恒不成立），
    `ChangeRulerManager.mergeGap()` 读设置并对非法值兜底 1。
- **本文重复判重：阈值下限 12（2026-10-06）**：`core/doc-dup.ts` 的 `DOC_DUP_MIN_FLOOR = 12`，由
  「核心夹紧 + 设置页输入校验 + `loadSettings` 旧值迁移」三处共用。用户报「把『郑州商城』四个字当成重复的」——
  复现结论是**算法按阈值走、只是下限太低**：阈值 20/12 都不报，**阈值 4** 才会把 5 字的「郑州商城的」整段判成重复。
  - **下限为什么是 12 而不是 8**（先 8 后收，凭实测定的）：在真实笔记库扫 150 篇 ——
    阈值 20 → 65 篇/212 组、12 → 113 篇/1011 组、**8 → 133 篇/5051 组**（80% 是 12 字以下短片段，
    长笔记单篇顶到 `MAX_GROUPS=200` 上限 → 列表不可用）。12 恰等于算法自身的 n-gram 窗口 `NGRAM`，口径自洽。
  - **改下限必须三处同改**（核心 / 设置页校验 / `loadSettings` 迁移），否则会出现「设置页显示 X、行为按 Y」的错位。
    取证手法可复用：写临时 jest 用例直接扫真实 vault，用组数对比来定阈值，别靠感觉。
- 任务正文**最多两行**（`max-height: 3em` 精确落行边界，窄屏放开）—— 单行 ellipsis 会把"一句话的任务"截成认不出。
- 统计胶囊**兼作快捷筛选**（2026-10-05）：点「逾期 N」只留逾期项、再点取消；与关键词叠加。口径 = 「筛出 N」是显示条数、
  「逾期/今天 N」是可用条数。**胶囊渲染在无结果早退之前，且生效中的那颗即使 0 条也渲染** —— 否则用户没有"点一下取消"的入口。
- **未来日期组默认折叠**：逾期/今天/无日期/收件箱默认展开，只有未来日期组收起。
  优先级 `显式折叠 > 显式展开 > 默认规则`（`isGroupCollapsed`）→ 手动展开过的未来组不会被默认规则收回。
- 折叠状态**跨会话记忆**：`settings.taskCenterCollapsedKeys` / `taskCenterExpandedKeys`（各上限 200），`onOpen` 恢复、切换时写回。
- 组头**粘性**（`position: sticky`，本视图根 `.vc-task-root` 就是滚动容器）+ 中文日期 + 相对说法 + **数量胶囊右对齐**；
  今天那组带 `.is-today`（强调色）。标题只留「任务中心」，统计（共/逾期/今天）在下面一行 `.vc-task-stats` 胶囊里。
  渲染契约锁在 `src/__tests__/task-center.test.ts`。
- 内联日期属性：`settings.inlineDateKeys` 有序列表（默认 `due`/`scheduled`/`start`/`created`，顺序=优先级，可改成 `日期` 等）；解析仅认列表里的 key。
- 提取 `src/core/block-extract.ts`；同块多任务日期错配已修（扫到下一个任务行即停）；兼容 `/` 与 `.` 分隔符，归一成 `YYYY-MM-DD`。

## 书架视图
- 管理知识库生命周期（新建→未读→在读→已读）；**两区双挂载** `.vc-bs-dash-body`+`.vc-bs-shelf-body`，`refresh()` 两区都重绘。
- 四层默认只展开「在读」(`layerCollapsed: Map`)；非状态筛选激活→全展开；「已筛选 X ✕」回显条 `buildFilterBar`。
- 筛选胶囊选中类 `.is-active`（`.active` 是死规则）；「久未动」= `IDLE_DAYS=90`+纯函数 `idleInfo(status,mtime,nowMs)`（已读不参与）→ `.vc-book-idle` 虚线胶囊。

## 编辑器变更可视化
- `change-ruler.ts`+`editor-diff.ts` 共用 `core/stable-baseline.ts` 冻结基线。**三数据源别混**：基线 date/ref ≠ `marker-text.ts` 的 `<!-- vc:日期 -->` ≠ `stamp.ts` 的 `📌 日期 新增`。
- 冻结缓存是**模块级 Map** → 相关套件须 `beforeEach(clearBaselines())`。editor-diff `MAX_MARKED_LINES=800` 超阈不标。
- **触摸端勿用 hover 控制加宽（2026-09-28 血案）**：`change-ruler` 的悬停加宽必须按 `pointerType==='mouse'` 判定——触摸点按会合成 `pointerenter` 且不触发 `leave`，用 `mouseenter/leave` 会让条子「点一下就一直很宽」。点击/悬停某段走 `flashLines` 给对应行加 `.vc-ediff-flash`（与内联 diff 同一批行），锁在 `src/__tests__/change-ruler-interaction.test.ts`。
- 默认侧别 `changeRulerSide` = **left**（2026-10-04 改，原 right）：右侧边缘常被悬浮大纲 / minimap 占用。**改默认值对老库无效**（`loadSettings` 里 data.json 优先）→ 走 `shouldMigrateChangeRulerSideToLeft()` + `changeRulerSideMigrated` 标记做一次性迁移，之后尊重用户手动选择。靠左定位必须避让 `.cm-gutters`（`computeGutterW()`）：写死 `left:2px` 会压住行号栏。
- 增强（2026-10-04 第二轮）：**A 变更间快速跳转**——纯函数 `pickNextSegment(segs,curLine,dir)`（dir=1 找 start>cur 最小段、dir=-1 找 end<cur 最大段；光标在段内跳到段外相邻段，非原地）+ `RulerStrip.jumpByDir` + 两条命令 `jump-to-next/prev-change` 绑 `Alt+↓/↑`（`getStrip(view)` 暴露实例给命令）。**B 当前视口指示**——常驻子元素 `.vc-ruler-viewport`（必先 append 于色块、`pointer-events:none`、半透明），`updateViewport()` 按 `scrollTop/scrollHeight × 条高` 定位，复用 `onScroll`/`applyLayout` 调用；**`render()` 只能清 `.vc-ruler-seg`，绝不能 whole `empty()`**，否则滑块被删。

## diff 引擎规模地雷
- `backends/diff.ts` `tokenize()` 逐字展开 + n×m DP，中文长文会 `RangeError`；入口护栏 `ui/repo-diff.ts#safeDiffHunks`(行数积>400万 / 字数>8万 → 退化估计+标「近似」)。

## 标签树专项
- `TagTreeView.refresh()` 220ms 防抖 + rAF 一帧 → 测试 `await onOpen()` 后还要等 ~300ms；`BookshelfView` 同步渲染不受影响。
- CSS `:first-child` 只认元素 → 文件名须显式成 `.vc-tag-file-title`。净变动条 `.vc-tag-netbar` 宽=`|net|/全局极值`。

## 测试护栏
- **视图/菜单 UI 改动必须补渲染态断言**（断言「导致重叠/消失的结构契约」，不只断言 state）。
- jsdom：首行 `/** @jest-environment jsdom */`；需 `polyfillDom`(createDiv/empty/addClass)；cssstyle 不支持 var()；mock ItemView 需 app/containerEl(.view-header/.view-content)/contentEl/registerEvent；Modal 需 contentEl/modalEl/titleEl。
- **合成文件过不了 `instanceof TFile`** → `Object.setPrototypeOf(f,TFile.prototype)`；`instanceof MarkdownView` 同理（`Object.create(MarkdownView.prototype)`），mock 的 `editor` 用 getter 抛错可锁死「阅读模式不许访问 editor」。
- onOpen 自带 try/catch 降级 → 须同时断言不出现「加载失败」；桩 setIcon 写 `data-icon`。

## 文件夹选择器（复用）
- `FolderInputSuggest`(`src/ui/folder-suggest.ts`)：输入即下拉/点选即填；`clearOnPick` 控制是否清空。已挂载：设置编号根、规则编辑器目标文件夹、incomplete-notes 忽略、搜索模块二、书架范围、roam。

## 高级搜索视图（`src/views/ai-search-view.ts`）
- 独立视图，类型 `vault-changelog-ai-search`；接线 3 处 registry + catalog + commands(`open-advanced-search`)。命令/设置字段不变是重构安全边界。
- 模块：`core/search-scan.ts`(matchQuery/findSnippets/highlightHtml/ContentCache/describeQuery)、`search-filter.ts`(chip 纯函数)、`search-cache-store.ts`(落盘缓存)、`search-expr.ts`(布尔树)。
- **性能铁律**：读盘是唯一瓶颈 → 筛选在**读盘前** + 落盘缓存 + `READ_CONCURRENCY=24`；**不建索引**。
- 能力：关键词 + 筛选 chip + 收藏(`savedSearches`/`favoriteNotes`，判失效用 `pathExists()`，**不能 instanceof TFile**) + 只筛不搜 + 仅看收藏 + 搜索历史 + 复制格式。
- 交互：键盘优先（↑/↓/Enter/Esc，结果区 `role=listbox`）；「标题」模式只查 `metadataCache.headings`。
- 布尔构建器：`ExprRow` 行树 + 分词标签区 + 描述行 `describeExpr` + 贴底 `vc-search-actionbar` + 撤销栈≤50；同层 **AND 优先于 OR**、`not` 一元前缀、**分词绝不自动切中文**。
- **打开/定位血案（2026-09-22）**：阅读模式**没有 `editor`**（访问抛异常）→ 必须先过 `hasEditor(view)`；阅读模式定位只能用 `leaf.setEphemeralState({line,ch,scroll:true})`（+ `previewMode.applyScroll` 兜底）。**先定位再打开**：`openFile(file,{eState,active:true})` 交给内核，再 `revealInLeaf()` 就绪后补滚 120/400ms（幂等，timer 存 `revealTimers` 在 onClose 清理）；后台叶用 `loadIfDeferred()`；脏缓冲优先 `openBufferText()`。回归测试 `src/__tests__/ai-search-jump.test.ts`。
- **按文件聚合（2026-09-22）**：`groupByFile` + `vc-search-filegroup` 分组头**整行可点折叠** + 右侧 `vc-search-filegroup-count`（口径=`countHits()` 全文出现总次数，只筛不搜退化为列出条数）+ 工具条「折叠全部文件 / 展开全部文件」二态回显 `foldAllBtn`。
  - **折叠模型＝模式位 + 例外集**（血案：早前「折叠全部」只把**当时已显示**的文件塞进 `collapsedFiles` 快照 → 点「显示更多」加载的新文件全不在集合里 → 新内容"漏出"折叠态，按钮态也回退）。现为 `foldAllMode: boolean` + `expandedInFoldAll: Set`，统一走 `isFileCollapsed(path)`：**折叠方向只置模式位、绝不枚举当前文件**，故分页新加载的文件天然折叠。统一入口 `toggleFileCollapsed(path)`；`updateFoldAllBtn` 判据=`foldAllMode || collapsedFiles.size>0`（不再扫当前可见文件）。
  - **陷阱**：折叠跳过卡片渲染 → DOM 顺序 ≠ matches 下标，故卡片带 `data-idx`、`moveSelection()` 走 `renderedIndexes`（否则回车打开"看不见的项"）。回归 `src/__tests__/ai-search-group.test.ts`。
  - **卡片标题行＝单行工具条**：`.vc-search-hit-head` 内顺序 `展开/收起 → 名称(或 .vc-search-hit-headfill 弹性占位) → 复制 → ★`。「展开整段」按钮**必须在标题行内且为 firstElementChild**（原先挂在正文下方独占一行，费高度）；分组模式无文件名时靠 `.vc-search-hit-headfill{flex:1 1 auto}` 把复制/收藏推右（已弃用 `justify-content:flex-end`）。
  - 踩坑：同一文件多处并行编辑会被后续写回覆盖 → 改完**必须回读确认**。

## 排期（2026-09-22 起）
- 范围配置点选化：复用 `ui/folder-scope.ts`/`ui/roam-scope.ts`；**阶段1 已完成**（书架范围 textarea → `renderFolderScope`）。
- 待做：④ 结果导出 CSV/JSON；⑤ 标题搜索按 H 级别过滤。**⑥ 随机漫游防重复+权重已完成（f678cf5，2026-09-23）**。
- **未完成笔记 · 归组交互（4a5482f）**：三条入口（拖拽到分组块 / 桌面右键菜单 / 触屏长按）**共用 `setPinnedGroup`（core/note-group.ts）**，别再各写一份落库。触屏判定用 `pointer: coarse`（覆盖平板/触屏笔记本），触屏只挂长按、不挂 contextmenu（Android 长按会同时发 contextmenu，会弹两次）。拖拽态样式只能用 opacity/outline（行与组的 background/border 是内联 !important）。长按工具 `ui/long-press.ts` 为共享件（搜索视图也在用）。
- **随机漫游（阶段6 定型）**：`roamWeight`（没抽过=100 最高；抽过=1+距今天数，上限 60，永不高于"没抽过"）+ `pickRoamPath`（跳过本轮已抽、按权重**轮盘赌**，不是硬排序）+ 一轮抽完自动重开。记录字段 `roamSeen`(path→ts) / `roamRound`(本轮已抽) / `roamSmart`(开关，默认开，false=纯随机)。入口 `openRandomNote(plugin, scope)`。用户真实用法：**用随机漫游抽未整理的笔记来整理**。**⑦ 版本 bump 发版已完成 v0.9.2（2bf6c72）**；**② 作用域「非」整篇排除已完成（4ccac89）**；**③ 全段匹配已完成（601dbae，2026-09-23）**。
- **结果展示铁律（用户反馈，35b0469）**：用户是**靠高亮判断「且/或」有没有生效**的。因此结果卡必须让**每个关键词至少露面一次**——`matchingParagraphs` 已由"文档顺序取前 N 段"改为"贪心覆盖关键词（含词多的段优先）+ 余量按序补足 + 最终按 offset 排序"。别再退回纯顺序截取。参考：Obsidian 原生搜索是以**命中位置为中心**取 context 并合并相邻命中，天然保证每次命中都露面。
- **「全段」语义（阶段3 定型）**：开关 `fullScope`（`SavedSearch.fullScope`，UI 为作用域组内 ghostbtn「全段」）。开 → 每个窗口都要满足（every）；关 → 存在某窗口即可（some，默认）。**实现铁律：先过滤空窗口**（`w.trim().length > 0`），否则 every 永远不成立；全文模式下不生效（按钮 disabled）。用于筛"通篇只讲某主题"的笔记，命中稀疏属预期。
- **「非」语义（阶段2 定型，勿回退）**：`not` 恒按**整篇**排除——整篇任一处出现排除词即整篇剔除；正向条件才按作用域（全文/行/段/章节）在窗口内共同落点。实现：`evaluateLevel(level, matchLeaf, matchNot?)` 的 `matchNot` 是「非」专用整篇判定器（口径贯穿被否定的子树），`ai-search-view.exprMatches` 负责传入。文案口径统一为「整篇不含」（翻译行/describeExpr），面板写「正向条件…；「非」按整篇排除」。命中段落定位只用正向词。
- **决策**：阶段7 发版已完成；下一步推进 **2→3→4→5→6**；仅剩 UI 待实机 #10。完整排期见仓库根 `排期与任务报告.md`。

## 搜索 UI 一致性 / 可达性待办（2026-09-22 起）
- **已完成（006b133，纯 CSS/属性，未动交互逻辑）**：#1 激活态统一苔藓绿（`.vc-search-ghostbtn.is-active` 弃琥珀、amber 专留收藏/星标）；#3 `input/op/kwinput` focus-visible 2px 绿描边；#4 命中卡 ★ `aria-label`+`aria-pressed`；#6 结果 0/空态隐藏结果栏；#7「展开全部」→「展开全部段落」。
- **已完成（006b133 + cb102c2）**：#2 toolbtn 降 ghost 与 ⋯ 统一；#8 面板展开后焦点移到首控件；#9 命中卡左缘淡 moss 强调；#10 命中高亮 45%→55%（仍须亮/暗实机验证）；#11 移动端复制/收藏收进 ⋯ 菜单；#12 核验 renderOverflow 覆盖多选/合并（无需改）。#1/#3/#4/#5/#6/#7 见 006b133。
- **待实机**：#10 命中高亮亮主题对比度（已加强，仍须在亮/暗主题各看一眼）。
- 激活色约定：**苔藓绿 = 开关/激活态**；**琥珀 = 收藏/星标**，不要混用。

## 每日复盘（v2 规范，2026-09-26 起）
- 定位：本质是**每日任务 + 遗留任务 + 我们对话记录的工作复盘**，只留干货不废话。
- 路径：`YYYY-MM/YYYY-MM-DD.md`（按月归档）。2026-09-26 已将历史 57 个根目录日志迁进对应月度文件夹，根目录仅留 `MEMORY.md`。
- 格式：一行一件事、空行分隔、只给真实标识符加反引号、每节给「验证」与「提交」；无意义「继续/同意」不记。
- 待办用 `- [ ]` 动词开头，做完即删。

## ⚠️ 全局安全铁律优先（2026-09-29 更新：恢复自主提交授权）
- 提交策略（用户 2026-09-29 授权「每次修改后如果没有问题你可以自行提交」）：每次修改经构建/测试验证无问题后，**可自行 `git commit`**——仅限本插件单一仓库、只 `git add` 本次任务相关文件、绝不捎带用户未完成的其它 WIP。
- 仍绝对禁止：`push` / `--force` / `reset --hard` / `clean` / 删分支 等破坏性操作；提交前先 `git rev-parse --show-toplevel` 确根，绝不跨仓库提交。
- 理由：用户不便逐仓查看 git（IDE 源代码管理面板只显示工作区根，根目录不是 git 仓库），故明确授权自主提交。
