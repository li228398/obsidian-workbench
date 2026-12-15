# 时光档案（GrowthTrajectoryView）功能深度 + UI/UX 优化方案

- 日期：2026-09-26
- 代码量：视图壳 `src/views/GrowthTrajectoryView/index.tsx`（74 行）+ 主组件 `GrowthTrajectoryRoot.tsx`（510 行）+ 复用组件 `ArchiveCalendar.tsx` / `DayArchivePanel.tsx` / `TimeArchiveCalendar.tsx`
- 评审基准：`obsidian-ui-ux` skill 的 review-checklist（A 可用性 / B 键盘无障碍 / C 反馈 / D 视觉 / E 移动端 / F 性能）
- 状态：**阶段 1（P0）+ 阶段 2（P1 体验基线）+ 阶段 3（功能深度）已实施，待 Obsidian 重启验证**

---

## 1. 现状速览

**它是什么**：以「日历」为主角的时间视图，三 tab——🕐 时间 / 🌱 成长 / 📝 记录。

**数据流（两级拼接）**：

```
plugin.blocks（内存快照，main.tsx L200-203）
        └─ createdAt 分布 ──┐
                              ├─→ dayMap ─→ 热力日历 / 统计 / 里程碑
memory-logs/*.json（磁盘全量扫描）│
        └─ memoryService.loadDecades()（L134-163，list + read + parse 全目录）─┘
```

**关键事实**：
- 数据是 **快照 + 全量目录扫描**：无增量、无时间范围过滤、无缓存层、无虚拟化。
- 事件源 18 种 kind（`core/memoryLog.ts` L7-31），写入点散在 `BlockService` / `ThemeController` / `useResidentActions` 等。
- 设计上**明确「不画图」**（`GrowthTrajectoryRoot.tsx` L283 / L357 注释），精细统计引导去「统计视图」（L318）。
- 有 9 处入口可达（ShellHeader「更多」菜单、视图切换器、2 条命令、侧栏按钮、溪流地层弹窗等），但**无 ribbon、无默认快捷键**。

---

## 2. 诊断

### 2.1 P0 · 阻断级

| # | 问题 | 证据 | 影响 |
|---|---|---|---|
| P0-1 | **互动日志在视图打开期间永不更新** | `index.tsx` L49-53 `refresh()` 只是重新 `root.render()` 同一组件树；`GrowthTrajectoryRoot.tsx` L130-151 `loadDecades()` 是 `useEffect(…, [])` | 日历、记录 tab、今日来信、历史上的今天**全是挂载那一刻的静态快照**。用户在写作台/田野操作后再回来看，数据是旧的 |
| P0-2 | **`pendingGrowthSection` 从不重置 → 已打开时切 tab 失效** | `main.tsx` L225 定义、L2758 赋值，全仓无处清空；`GrowthTrajectoryRoot.tsx` L248-254 只在**首次挂载**读取 | 菜单点「时光档案 · 记录」在视图已打开时毫无反应 |

### 2.2 P1 · 明显痛点

| # | 问题 | 证据 |
|---|---|---|
| P1-1 | **两个插件方法不存在，智能推荐两个维度恒失效** | `LettersPanel.tsx` L26 `plugin?.getPastureData?.()`、L31 `plugin?.getMemoriaStats?.()` —— 全仓无此方法，可选链永远 undefined → 「牧场待入料」「心情/休耕」推荐恒为默认值 |
| P1-2 | **整个视图零移动端媒体查询** | `styles.css` 的 `.hb-gt-*` / `.hb-arc-*` 区块（L5993-6157）内**没有一条 `@media`**；tab `padding:6px 16px`、翻页键 30px，低于插件既有的 `@media (pointer: coarse){min-width:44px}` 规范 |
| P1-3 | **三层滚动嵌套** | `.hb-view-scroll`（L145-148）+ `.hb-gt-top{max-height:46%;overflow-y:auto}`（L6020-6028）+ `.hb-gt-tab-body{overflow-y:auto}`（L6061-6066）→ 触屏上滑动目标歧义，容易「滑不动 / 滑错层」 |
| P1-4 | **键盘不可达** | `TimeArchiveCalendar.tsx` L60-70 的 `<li onClick>` **无 `tabIndex` / `role` / `onKeyDown`**，是纯鼠标靶子；`GrowthTrajectoryRoot.tsx` L461-468 的 tab 无 `role="tab"` / `aria-selected`；L419-426「历史上的今天」与 `ArchiveCalendar.tsx` L207-209「回到今天」缺 `aria-label` |
| P1-5 | **emoji 无 `aria-hidden`** | L299/318/327/359/398/405/410/416 + tab L114-116 → 读屏会逐字念「沙漏」「种子」 |
| P1-6 | **加载态只有一行 11px 文案，无骨架屏** | L483；而插件已有可复用资产 `.hb-memory-loading-skeleton` |
| P1-7 | **`kindMeta` 硬编码 hex** | `kindMeta.ts` L12-18 全是 `#3b82f6` 一类；`TimeArchiveCalendar.tsx` L66/L173 用 `|| '#888'` 兜底 → 换主题不跟随。（对照：`ArchiveCalendar.tsx` L150-153 已用 `color-mix(in srgb, var(--interactive-accent) …)`，是**本仓最佳实践**） |

### 2.3 P2 · 打磨与代码健康

- **inline style ~60 处**：`GrowthTrajectoryRoot.tsx` L321-323、L329、L331-352、L336-346（里程碑 chip 整卡内联）、L360-374、L404-412、L438-440、L483、`DataCard` L488-510（整卡内联）。
- **死代码**：`components/MonthCalendar.tsx` 全仓无引用；`components/TimeArchiveCalendar.tsx` 的 `TimeArchiveCalendar`（L82-215）无引用（只有 `DayEventList` 被 `DayArchivePanel.tsx` L3/L47 用）→ 配套 `.hb-ta-cal*` / `.hb-ta-grid` / `.hb-ta-log*` CSS（`styles.css` L2740-2874）大面积为遗留。
- **死 CSS / 死类**：`.hb-gt-body`（L6002-6003）未使用；视图根类 `hb-growth-view`（`index.tsx` L67）在 `styles.css` 中**没有任何规则**。
- **命令语义重复**：`registerCommands.ts` L44 与 L50 两条同名不同 id；L311-315 与 L348-352 实际命令都打开同一视图；注册名「📖 打开时光轨迹（日记）」与清单名「时光档案」不一致。
- **文档过时**：`功能模块总览.md` L120-122 及 `docs/插件深度体检与优化建议报告_2026-08-18.md` L74 仍把时光档案描述为 `TimeArchiveModal`（该模态已不存在）。
- **无 UI 入口之外的能力**：无 ribbon、无默认快捷键、无导出。

### 2.4 F. 性能

- `useMemo([blocks, decades])`（L155-228）：每次 `plugin.blocks` 被 setter 替换（`main.tsx` L203 `dataVersion++`）都**全量重建** `dayMap` —— O(块数 + 事件数)。
- `DayEventList` 全量渲染当天事件（`TimeArchiveCalendar.tsx` L55-72），无虚拟化/分页上限。
- 三个 section 每次渲染都重建 JSX（L297/L316/L396），无 `React.memo`，tab 切换无过渡。

---

## 3. 优化方案

### 3.1 功能深度（这是本次的核心诉求）

现在的「成长」tab 实际上只有**计数 + 里程碑 chip + 三段文字**，没有「趋势」也没有「对比」。按性价比排序：

| 优先级 | 能力 | 做法 | 依赖 |
|---|---|---|---|
| ★★★ | **时间范围筛选** 近 7 天 / 30 天 / 今年 / 全部 | 在顶部标题条加 segmented；把 `dayMap` 聚合改为接受 `range` 参数；范围同时约束日历高亮与统计 | 纯前端 |
| ★★★ | **环比对比** 本周 vs 上周 / 本月 vs 上月 | 复用同一聚合函数算两个窗口，给「成长」区加 `↑12% / ↓5%` 徽标 | 纯前端 |
| ★★★ | **接入 analytics/FSRS** | 时光档案目前**完全不读** `analytics-data.json` / FSRS。把「复习曲线」并进来，「时间」才完整（采集→互动→**记忆**） | `core/memory/analyticsStorage` |
| ★★☆ | **轻量增长曲线** | 打破「不画图」，但只加**纯 SVG sparkline**（无图表库）：采集量 / 互动量的 30 天走势。理由：叫「成长」却没有一条线，「成长」语义立不住 | 纯前端 |
| ★★☆ | **multi-kind 事件筛选** | 色阶图例做成**可点**的筛选器（点 `star` 只看收藏），热力与清单同步过滤 | 纯前端 |
| ★★☆ | **跨天信件聚合视图** | `docs/插件整体评估与战略报告_2026-08-27.md` L90 已列为 P2 建议，至今未做。记录 tab 增加「往期」分页/时间轴 | `timeLetterService` |
| ★☆☆ | **年度回顾导出** | 一键生成 Markdown（今年采集/互动/最长连续/高频动作/里程碑），落进加工区文档 | `appendDraft` 类似链路 |
| ★☆☆ | **回归提示** | 长时间未活跃（> N 天）时在「时间」区给一句温和提示 + 快速入口 | 纯前端 |

### 3.2 UI/UX

**信息架构**
1. **收敛滚动层级**：`.hb-gt-top` 的 `max-height:46%` 去掉，改为 `flex:0 0 auto`，只保留**一层**滚动（`.hb-gt-tab-body`）。当前三层嵌套是移动端最大的手感问题。
2. **顶部标题条加上下文**：现在是纯静态文案（L436-441），改为「时光档案 · 近 30 天 · 共 N 条记录」+ 范围切换器。
3. **tab 条**：`SECTION_ITEMS`（L113-117）补 `role="tablist"/"tab"` + `aria-selected`，对齐上轮写作台的做法。

**视觉**
4. 抽 `.hb-gt-*` 类，把 ~60 处 inline style 收敛；`DataCard`（L488-510）与里程碑 chip（L336-346）优先。
5. `kindMeta.ts` 的 hex 改为**按 kind 映射到 Obsidian 语义变量**（`--color-blue` / `--color-orange` / `--color-green` / `--color-purple` / `--color-red` / `--color-yellow` …），并统一 `|| '#888'` 兜底为 `var(--text-faint)`。
6. emoji 统一 `aria-hidden="true"`；tab 图标可保留（识别度），但空间/信息 emoji 收敛。

**移动端**
7. 补 `@media (max-width: 768px)` 与 `@media (pointer: coarse)`：tab 触摸目标 ≥ 40px、翻页键 ≥ 40px、日历格最小 34px、字号不缩到 9px。
8. 空态/加载态补骨架屏（复用 `.hb-memory-loading-skeleton`）。

**无障碍**
9. `DayEventList` 的 `<li onClick>` 改 `<button>`（或 `makeKeyboardActivatable` 同款：`role="button"` + `tabIndex=0` + Enter/Space）。
10. 补 `aria-label`：「历史上的今天」「回到今天」。
11. 日历格已有 `aria-label`（`ArchiveCalendar.tsx` L155-169）——**这是全视图做得最好的部分，作为其余交互的标杆**。

### 3.3 数据与代码健康

12. **修刷新链路（P0-1）**：`loadDecades` 的依赖从 `[]` 改为「挂载 + `plugin.dataVersion` 变化」，并在 `memoryService.append()` 后广播一次轻量事件；`refresh()` 补 `loading` 重入保护，只重取日志、不重建整棵树。
13. **修 tab 切换（P0-2）**：读取 `pendingGrowthSection` 后立即清空（或改用一次性的 `consumePendingGrowthSection()`）。
14. **修失效信源（P1-1）**：要么在 `main.tsx` 补 `getPastureData()` / `getMemoriaStats()`，要么删掉 `LettersPanel.tsx` L26/L31 这两个可选调用与对应推荐卡（不留幽灵分支）。
15. **删死代码**：`MonthCalendar.tsx`、`TimeArchiveCalendar` 主体（只留 `DayEventList`）、`.hb-ta-cal*` / `.hb-ta-grid` / `.hb-ta-log*` CSS、`.hb-gt-body`、`hb-growth-view` 死类。
16. **合并重复命令**：`registerCommands.ts` L44/L50 与 L311-315/L348-352 收敛为一条，统一命名为「时光档案」。
17. **更新过时文档**：`功能模块总览.md` L120-122、`docs/插件深度体检与优化建议报告_2026-08-18.md` L74、`docs/插件整体评估与战略报告_2026-08-27.md` L22。
18. 补 ribbon 或默认快捷键（当前 9 个入口里没有一处能一键到达）。

---

## 4. 分期实施建议

| 阶段 | 内容 | 风险 | 预估 |
|---|---|---|---|
| **阶段 1（必修，P0）** | 刷新链路（12）、tab 切换（13）、失效信源（14） | 低（不改视觉） | 小 |
| **阶段 2（体验基线，P1）** | 滚动层级收敛（1）、移动端媒体查询（7）、a11y（3/6/9/10）、骨架屏（8） | 低-中 | 中 |
| **阶段 3（功能深度，★★★）** | 时间范围筛选 + 环比对比 + 接入 analytics/FSRS | 中（需新聚合参数与数据源） | 中-大 |
| **阶段 4（打磨）** | sparkline、kind 筛选、跨天信件聚合、年度回顾导出、回归提示 | 中 | 大 |
| **阶段 5（代码健康）** | 抽 `.hb-gt-*` 类 + kindMeta 变量化（4/5）、删死代码（15）、合并命令（16）、更新文档（17） | 低 | 中 |

**建议**：阶段 1+2 一起做（一次改完一起验），阶段 3 单独一轮（涉及数据口径，需要你确认「范围」与「环比」的口径定义）。

### 4.1 阶段 1 实施记录（2026-09-26，零视觉改动）

- **P0-1（打开期间数据永不刷新）**：`GrowthTrajectoryView/index.tsx` 的 `refresh()` 每次自增 `refreshToken` 并透传给 `GrowthTrajectoryRoot`；`loadDecades` 的 `useEffect` 依赖由 `[]` 改为 `[refreshToken]`，使已打开的视图在块变更 / 互动日志追加（均经 `updateViews → refresh`）后重新拉取 memory-logs。未新建事件总线，复用既有刷新链路，覆盖面更广且风险更低。
- **P0-2（pendingGrowthSection 不重置 → 已打开时切 tab 失效）**：`pendingGrowthSection` 作为 prop 传入组件，`GrowthTrajectoryRoot` 用 `useEffect([pendingSection])` 消费并立即清空（`plugin.pendingGrowthSection = null`）；`main.tsx` 的 `activateGrowthTrajectoryView` 在视图已打开时主动 `refresh()` 一次，让已挂载视图也能吃到切换。
- 验证：`tsc --noEmit` 无新增错误；`npm run build` 通过（main.js 2.4mb）；已部署到两个测试库；产物 grep `pendingGrowthSection` 命中 3 处确认逻辑入包。
- 阶段 1 **不含 P1-1（失效信源）**：留到阶段 2 一并决定「补 `getPastureData/getMemoriaStats` 还是删幽灵推荐卡」。

### 4.2 阶段 2 实施记录（2026-09-26，P1 体验基线 + P1-1）

**P1-1（失效信源）—— 决策：删幽灵分支**：`LettersPanel.tsx` 的 `getPastureData()` / `getMemoriaStats()` 全仓无实现，属幽灵调用；「牧场待入料 / 心情」两维度恒为默认。未选择「凭空补两个真实数据方法」（范围更大、且牧场/心情数据口径未定义），改为删除这两个调用与相关导入（`pendingPastureIds` / `PastureData`），以 `pendPasture=0 / lowMood=false` 参与推荐，消除误导 UI。

- **P1-2（移动端媒体查询）**：`styles.css` 在 `.hb-gt-tab-body` 后补 `@media (max-width:768px)` 与 `@media (pointer:coarse)`——tab / 翻页键 / 日历格触摸目标 ≥ 40px，tab 允许换行、日历格字号不缩到 9px。
- **P1-3（三层滚动收敛）**：`.hb-gt-top` 去掉 `max-height:46% + overflow-y:auto`，改 `flex:0 0 auto`，仅保留 `.hb-gt-tab-body` 一层滚动。
- **P1-4（键盘可达）**：tab 条补 `role="tablist"`、每个 tab `role="tab" + aria-selected`；`DayEventList` 的 `<li>` 改 `role="button" + tabIndex + Enter/Space`；`ArchiveCalendar`「回到今天」与「历史上的今天」按钮补 `aria-label`。
- **P1-5（emoji aria-hidden）**：`SectionTitle` 图标统一 `aria-hidden`（覆盖全部区块标题）；tab 图标、里程碑 chip 图标、DataCard 图标、LettersPanel 的 ✉️/💡/📌 均加 `aria-hidden`。
- **P1-6（骨架屏）**：加载态由单行 11px 文案改为复用 `.hb-memory-loading-skeleton` 的三行骨架。
- **P1-7（kindMeta 主题跟随）**：`KIND_COLOR` 由硬编码 hex 改为 Obsidian 语义变量（`--color-blue/--color-purple/...`），每个值内联兜底 `var(--text-faint)`；调用处的 `|| '#888'` 兜底同步改为 `var(--text-faint)`。热力色阶 / kind 色 / 进度条跟着明暗与 accent 走。

验证：`tsc --noEmit` 无新增错误；`npm run build` 通过；已部署两测试库。`src/components/kindMeta.ts`、`TimeArchiveCalendar.tsx`、`ArchiveCalendar.tsx`、`TimeCorridor.tsx`、`LettersPanel.tsx`、`GrowthTrajectoryRoot.tsx`、`styles.css` 均有改动。

> 阶段 4（sparkline / kind 筛选 / 跨天信件聚合 / 年度回顾导出 / 回归提示）与阶段 5（代码健康）已于同日（2026-09-26）实施完成，见 4.4 / 4.5。

### 4.3 阶段 3 实施记录（2026-09-26，功能深度）

**口径（先行定义并文档化，用户未另提）**：
- 范围：近 7 天 / 近 30 天 / 今年 / 全部（默认「全部」保持原观感）；范围同时约束日历高亮、统计与环比基准窗口。
- 环比：当前窗口 vs 紧邻的等长前一窗口（如近 30 天 vs 前 30 天）；互动数算 `↑/↓%` 徽标；「全部」无前置窗口故不显示环比。
- 接入 analytics/FSRS：复用 `core/memory/analyticsStorage` 的 `getReviewLog()`（FSRS 复习事件，含 `ts`）与 `getDueReviewCount()`，把「复习」腿并入「时间」tab（采集→互动→记忆）；无复习数据时优雅隐藏。未接 Obsidian 编辑器字数（不在本插件 analytics 范畴）。

- **时间范围筛选**：`GrowthTrajectoryRoot` 新增 `range` 状态 + `rangeWindow()` / `sumInRange()` 工具；聚合 `useMemo` 改按范围过滤 `blocks`（createdAt）与 `entries`（ts），`dayMap` 仅含范围内日期，统计/周几/时段/kindRows/里程碑全部范围化；导航条加 segmented 切换器（自带 `aria-pressed`、accent 主题变量），副标题显示「范围 · 共 N 条」。
- **环比对比**：同 `useMemo` 内算前一等长窗口的 `prevInteractions`/`prevBlocks`，成长区概览下加「互动环比 ↑/↓ %」徽标（绿/红/灰 + 圆角胶囊），对比上一等长周期。
- **记忆腿（FSRS）**：同 `useMemo` 内 `getReviewLog()` 按范围聚合出「区间复习次数 / 复习连续天数」，叠加全局「待复习张数」，在「时间」tab 新增「记忆」 subsection（三张 DataCard：🔁区间复习 / 🔥复习连续 / ⏳待复习），无数据则显示温和空态。

验证：`tsc --noEmit` 0；lint 0；esbuild 构建 2.4mb；已部署两测试库。仅改 `GrowthTrajectoryRoot.tsx` 一处。

> 备注：阶段 3 的「轻量增长曲线 sparkline」「multi-kind 事件筛选」「跨天信件聚合」属原方案阶段 4，已在 4.4 中完成。

### 4.4 阶段 4 实施记录（2026-09-26，功能深度续）

- **4-a 轻量增长曲线**：新增纯 SVG `Sparkline` 组件（本地函数，无图表库；`vectorEffect: non-scaling-stroke` 保证拉伸后线宽一致）；`useMemo` 内按 `range` 构造序列——近 7/30 天按天、今年/全部按月（全部最多回看 24 个月）；成长区顶部两条（采集 / 互动），打破「一律不画图」但只给走势线。
- **4-b multi-kind 事件筛选**：新增 `kindFilter` 状态（`null`=全部 / `'collect'`=仅采集 / 其它=某一 kind）；`useMemo` 构造 `interKindCount` 逐类每日计数，据此决定「参与聚合的数据层」——日历热力、周几/时段、统计、里程碑、环比全部跟随；日历下方新增 `.hb-gt-kindbar` 图例筛选条（彩色圆点 + 标签 + 计数，`aria-pressed`，点已选中项会取消回「全部」）；`DayArchivePanel` 新增 `kindFilter` 入参，当日下钻清单同步过滤，空态按类型给专属文案。注意：曲线序列不随 kind 过滤（属整体趋势）。
- **4-c 跨天信件聚合**：`timeLetterService` 新增 `listDates()`（列 `data/time-letters/*.json`，倒序）与 `loadAll(limit)`；新增 `LettersArchive` 组件（分组头可展开、显示相对时间「昨天 / N 天前」与待办 x/y、点「看这天」把日历下钻切到该日）；挂在「记录」tab 的「往期来信」。此前只有 `loadDay`，无法跨天聚合。
- **4-d 年度回顾导出**：`useMemo` 内独立算 `yearReview`（固定「今年」，不受 range/筛选影响）+ `yearReviewCount`；成长区底部「导出年度回顾」——有活动文档则动态 `import` 复用 `WritingDeskView.appendDraft` 追加到草稿区，否则在库根新建 `YYYY-年度回顾-时光档案.md`；含采集/互动/复习/最长连续/高频动作/里程碑。
- **4-e 回归提示**：`useMemo` 内按全量口径算 `daysSinceActive`；「时间」区在 `> 7 天` 未活跃时给一条 `.hb-gt-note` 温和提示，并附「去重逢一张旧卡」快速入口（`executeCommandById('highlight-blocks-open-roam')`）。

### 4.5 阶段 5 实施记录（2026-09-26，代码健康）

- **删死代码**：删除 `src/components/MonthCalendar.tsx`（全仓 0 引用）；精简 `TimeArchiveCalendar.tsx`，删除 0 引用的 `TimeArchiveCalendar` 月历组件与 `flattenDays`/`latestMonthWithData`，只保留在用的 `DayEventList`。
- **删死 CSS**：删除 `.hb-ta-cal*` / `.hb-ta-week-*` / `.hb-ta-grid` / `.hb-ta-cell*` / `.hb-ta-log*` / `.hb-ta-cell-today` / `.hb-ta-cal-today-btn` / `.hb-ta-cal-legend` / `.hb-gt-body`，并同步清理两处媒体查询里的死选择器。**保留** `.hb-ta-nav-btn`（`ArchiveCalendar` 复用）与全部 `.hb-arc-*`（确在 `ArchiveCalendar` 中使用，子代理曾误判为死 CSS，已核实）。删除 `index.tsx` 中无对应规则的 `hb-growth-view` 类。
- **合并重复命令**：删除与保留命令指向同一视图的 `highlight-blocks-open-time-archive`（注册项 + 分组字典 + `MODAL_COMMAND_IDS`）；`TopographyModal` 跳转映射改指向保留的 `highlight-blocks-open-growth-trajectory`；命令总数 37 → 36。（`showTimeArchiveModal()` 方法仍被侧栏/地层两处调用，保留。）
- **抽 `.hb-gt-*` 类**：新增 `.hb-gt-range*` / `.hb-gt-kindbar` / `.hb-gt-kindchip` / `.hb-gt-card*` / `.hb-gt-chip` / `.hb-gt-delta*` / `.hb-gt-spark*` / `.hb-gt-note*` / `.hb-gt-larc-*`，把 `DataCard`、里程碑 chip、环比徽标、范围切换器等 inline style 收敛为类（原 `SECONDARY`/`BORDER`/`MUTED` 常量随之退场）。
- **更新过时文档**：`功能模块总览.md`（表格行 / 详情段 / 命令清单，3 处）、`docs/插件整体评估与战略报告_2026-08-27.md`（分层归属 + Modal 样式段，2 处）、`docs/插件深度体检与优化建议报告_2026-08-18.md`（加 2026-09-26 订正：Modal 4→3、命令 37→36）——统一把「时光档案 = `TimeArchiveModal`」更正为 `GrowthTrajectoryView`。

验证：lint 0；本次改动文件 `tsc` 0 新增错误（仓库其余文件存在大量既有类型错误，与本次无关）；esbuild 构建 2.4mb（产物已验 `hb-gt-kindbar` / `hb-gt-larc-group` / `hb-gt-spark-val` / `hb-gt-delta` / `hb-gt-range-btn` 与保留的 `hb-arc-cell`，已删命令 0 残留）；已部署两测试库。


---

## 5. 验收清单

- [ ] 在写作台/田野新增一条高亮块或一条互动后，回到**已打开**的时光档案，日历与记录 tab **立即**反映新数据（P0-1）
- [ ] 视图已打开时，点「时光档案 · 记录」能切到记录 tab（P0-2）
- [ ] 记录 tab 的智能推荐不再出现永远为空的「牧场待入料 / 心情」维度（P1-1）
- [ ] 侧栏宽度下：卡片不溢出、tab 与翻页键触摸目标 ≥ 40px、无横向滚动条
- [ ] 触屏上**只有一层**内容在滚，不会「滑不动」
- [ ] 键盘可完整走完：tab 切换 → 日历格 → 某天事件 → 跳转块
- [ ] 切换明暗主题 / 换 accent 后，热力色阶、kind 色、徽标全部跟随
- [ ] `tsc` 无新增错误；产物用 ASCII 标识符校验（如 `.hb-gt-` 类名计数）
- [ ] 切换范围（近 7 天 / 30 天 / 今年 / 全部）：日历高亮、统计、曲线点数随之变化；非「全部」时成长区出现互动环比徽标（阶段 3）
- [ ] 点图例只看「收藏」：日历热力与当日下钻清单同步只剩该类型；再点一次回到「全部」（阶段 4-b）
- [ ] 「记录」tab 的「往期来信」能列出历史信件、展开可见待办完成情况、点「看这天」日历跳到该日（阶段 4-c）
- [ ] 「导出年度回顾」生成 Markdown：有活动文档进草稿区，否则新建 `YYYY-年度回顾-时光档案.md`（阶段 4-d）
- [ ] 连续 > 7 天未活跃时，「时间」区出现回归提示，点「去重逢一张旧卡」能触发随机漫游（阶段 4-e）
