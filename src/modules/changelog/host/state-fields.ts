// 「01 视图读写的字段 → 状态桶键」唯一一张表。
//
// 加字段就在这张表上加一行；**不要在视图或装配函数里各写各的**——
// 01 的 `saveSettings` 是"换对象再存"，我们这边是"整表覆盖"，表外的字段一律写不回去。
//
// 落桶口径（重要）：
//   · 折叠态这类界面状态 → `state.changelog.*`（不进设置注册表，不给默认值）
//   · 频道目录 / 静音表 / 访问计数 → 暂落 `state.changelog.*`。
//     它们其实是"数据"（频道列表、计数），01 当年塞在 settings 里是因为只有一个插件。
//     新内核的设置控件只有 8 种（toggle/text/number/slider/dropdown/color/button），装不下结构化对象，
//     硬塞要么给框架加类型、要么把对象序列化成字符串 —— 两件都该单独立项，先落状态桶保功能，记缺口。
//
// `fallback` 一律是**01 的真实默认值**（逐条抄 legacy `settings.ts` 的行号写在注释里），不自己发明：
// 写错的后果不是报错，而是"功能静默消失"（默认 true 写成 undefined = 关闭）。

import { DEFAULT_CAPTURE_SETTINGS } from "../ports/01/capture-inbox.ts";
import { DEFAULT_SETTINGS, DEFAULT_COMPLETION, DEFAULT_LINT_SETTINGS } from "../ports/01/settings.ts";
import { DEFAULT_NUMBERING_CONFIG } from "../ports/01/core/auto-number.ts";
import { DEFAULT_REFACTOR_ROUTING } from "../ports/01/core/refactor-routing.ts";

export const STATE_FIELDS: Record<string, { key: string; fallback: unknown }> = {
  headCollapsed: { key: "changelog.head-collapsed", fallback: {} },
  channels: { key: "changelog.channels", fallback: [] },
  channelPrefs: { key: "changelog.channel-prefs", fallback: {} },
  channelMuted: { key: "changelog.channel-muted", fallback: {} },
  channelViewCounts: { key: "changelog.channel-view-counts", fallback: {} },
  channelPeekCounts: { key: "changelog.channel-peek-counts", fallback: {} },
  channelLastId: { key: "changelog.channel-last-id", fallback: "" },
  kmTagRoots: { key: "changelog.km-tag-roots", fallback: ["关键词"] },

  // 任务中心 / 全局中枢（M3-4）。默认值一律抄 01 的 DEFAULT_SETTINGS，不自己发明：
  // 比如 taskCenterShowDone 旧默认是 true、taskCenterDonePerFile 是 20，写错就会让用户"完成为什么不见了"。
  taskCenterGroupMode: { key: "changelog.task-center-group-mode", fallback: "date" },
  taskCenterInlineDateProps: {
    key: "changelog.task-center-inline-date-props",
    fallback: ["due", "scheduled", "start", "created"],
  },
  taskCenterShowDone: { key: "changelog.task-center-show-done", fallback: true },
  taskCenterDonePerFile: { key: "changelog.task-center-done-per-file", fallback: 20 },
  taskCenterCollapsedKeys: { key: "changelog.task-center-collapsed-keys", fallback: [] },
  taskCenterExpandedKeys: { key: "changelog.task-center-expanded-keys", fallback: [] },
  hubOverviewExpanded: { key: "changelog.hub-overview-expanded", fallback: false },

  // 阅读计划 / 划线样式（M3-4；reading-plan.ts 与 mark-progress.ts 要用）
  readingPlans: { key: "changelog.reading-plans", fallback: [] },
  activePlanId: { key: "changelog.active-plan-id", fallback: undefined },
  readingMarkStyle: { key: "changelog.reading-mark-style", fallback: "callout" },

  // 收件箱：默认值直接引搬进来的常量（一处定义，别抄第二份）
  capture: { key: "changelog.capture", fallback: { ...DEFAULT_CAPTURE_SETTINGS } },

  // 标签树 / 属性树 / 未完成笔记（M3-8）。默认值逐条抄 01 的 DEFAULT_SETTINGS（settings.ts:1231-1258），
  // 不自己发明：`tagTreeIgnoreTags` 默认是 `["高亮块*"]`（末尾星号表示前缀忽略，覆盖 高亮块/xx 与 高亮块摘录），
  // `tagTreeSkipRoots` 是 `["关键词"]`，`tagTreeOtherTags` 是 `"all"` —— 写错会让树"多出一堆根"。
  // 这几个字段都是**视图内可写**的（折叠、忽略、分组），所以必须进这张表：
  // 只写进 settings 对象而不进表，saveSettings 的整表覆盖会跳过它们，用户点完重开就丢。
  tagTreeOtherTags: { key: "changelog.tag-tree-other-tags", fallback: "all" },
  tagTreeRowSeparator: { key: "changelog.tag-tree-row-separator", fallback: false },
  tagTreeSkipRoots: { key: "changelog.tag-tree-skip-roots", fallback: ["关键词"] },
  tagTreeBranchCap: { key: "changelog.tag-tree-branch-cap", fallback: 50 },
  tagTreeCollapsedKeys: { key: "changelog.tag-tree-collapsed-keys", fallback: [] },
  tagTreeIgnoreTags: { key: "changelog.tag-tree-ignore-tags", fallback: ["高亮块*"] },
  incompleteGroups: { key: "changelog.incomplete-groups", fallback: [] },
  pinnedGroups: { key: "changelog.pinned-groups", fallback: {} },
  propertyTreeIgnored: { key: "changelog.property-tree-ignored", fallback: [] },
  propertyTreeIgnoredKinds: { key: "changelog.property-tree-ignored-kinds", fallback: [] },
  // 未完成笔记的目标字数等：默认值引 ports/01/settings.ts 抄下来的那一份，别在这里抄第二份
  incompleteNotes: { key: "changelog.incomplete-notes", fallback: { ...DEFAULT_SETTINGS.incompleteNotes } },

  // 「自打开以来」的基准（M3-9）。旧主类在 onload 里：
  //   lastSessionAt = settings.lastOpenAt ?? (现在 - 7 天)；随后 settings.lastOpenAt = 现在 并保存。
  // 所以这格存的是"上次打开时间"，不是阅读会话时间 —— 别按名字猜成 reading-session 的东西。
  lastOpenAt: { key: "changelog.last-open-at", fallback: undefined },

  // 变动浏览器的"事件徽章"开关（M3-10）。旧默认 **true**（settings.ts:1143）：
  // 不进这张表的话 settings 上是 undefined，徽章永远不出现 —— 静默改默认值，属于"看着能跑其实少一块"。
  // 目前只读（设置面板未搬），进表只为拿到真默认值；写回时整表覆盖把它一并写进状态桶，无害。
  explorerEventBadges: { key: "changelog.explorer-event-badges", fallback: true },

  // 文件浏览器增强（M3-89）：8 个字段，默认值逐条抄 legacy `settings.ts:1143-1151`。
  //   · explorerEnhance 是**总开关**（默认 true）：漏进表就是 undefined，启动时 `if (settings.explorerEnhance)`
  //     判假 → 整个增强静默不启用，现象是"文件树没有字数/链接/已读"。
  //   · explorerIncompleteBadge 默认 **false**（旧默认就是关，别按"功能该开"改）。
  //   · usageTrack 是使用轨迹采集的开关（默认 true）；usage 实例未接时它无害。
  //   · wordCountFormat 只有 "full" | "short" 两档（默认 short）。
  explorerEnhance: { key: "changelog.explorer-enhance", fallback: true },
  wordCountFormat: { key: "changelog.word-count-format", fallback: "short" },
  explorerAllReadHighlight: { key: "changelog.explorer-all-read-highlight", fallback: true },
  explorerIncompleteMark: { key: "changelog.explorer-incomplete-mark", fallback: true },
  explorerIncompleteBadge: { key: "changelog.explorer-incomplete-badge", fallback: false },
  usageTrack: { key: "changelog.usage-track", fallback: true },
  explorerUsageTrace: { key: "changelog.explorer-usage-trace", fallback: true },
  explorerAutoExpand: { key: "changelog.explorer-auto-expand", fallback: true },

  // 时光回廊（日历）的编年史开关（M3-11）。旧默认 **true**（settings.ts:1138）。
  // 真正写它的是设置面板（settings.ts:1882 的 toggle，未搬），视图只读；进表是为了别把 true 读成 undefined，
  // 否则日历会一直当"编年史关了"处理 —— 页签直接消失，也不报错。
  chronicleEnabled: { key: "changelog.chronicle-enabled", fallback: true },

  // 大纲按日期视图（M3-12）。6 个字段**全部在视图内可写**（折叠哪几个文件、日历收缩、分组模式、
  // 时间轴基准、回填天数、采集层级），不进表就会被 saveSettings 的整表覆盖静默丢掉 ——
  // 用户现象：展开的文件夹一刷新又全收起。默认值逐条抄 01 的 DEFAULT_SETTINGS（settings.ts:1158-1166）。
  outlineCaptureMaxLevel: { key: "changelog.outline-capture-max-level", fallback: 3 },
  outlineCalCollapsed: { key: "changelog.outline-cal-collapsed", fallback: false },
  outlineCollapsedFiles: { key: "changelog.outline-collapsed-files", fallback: [] },
  outlineGroupMode: { key: "changelog.outline-group-mode", fallback: "file" },
  outlineTimelineBasis: { key: "changelog.outline-timeline-basis", fallback: "recorded" },
  outlineBackfillDays: { key: "changelog.outline-backfill-days", fallback: 7 },

  // 高级搜索（M3-13）。13 个字段，全部**视图内可写**（存片段 / 存搜索式 / 星标笔记 / 记历史 /
  // 忽略重复 / 排除文件夹 / 复制口径），默认值逐条抄 01 的 DEFAULT_SETTINGS：
  // `settings.ts:1270-1294` 与 `1125`。漏一个的现象是"刚存的搜索式刷新后不见了"，不报错。
  copyFormat: { key: "changelog.copy-format", fallback: "wiki" },
  copyScope: { key: "changelog.copy-scope", fallback: "all" },
  docDupMinLength: { key: "changelog.doc-dup-min-length", fallback: 20 },
  // M3-14 补齐的 7 个（旧 settings.ts:1124 与 1176-1182）：
  // docDupHighlight 默认 **true** —— 不进表就会被当 false，文档内重复高亮静默全灭；
  // docDupIgnoreLinks / docDupIgnoreHeadings 默认 true（视图里写的是 `!== false`，false 才是例外）；
  // docDupIgnored 是"用户手动忽略的重复组"清单，丢了用户白忽略一遍。
  docDupHighlight: { key: "changelog.doc-dup-highlight", fallback: true },
  docDupHighlightMigrated: { key: "changelog.doc-dup-highlight-migrated", fallback: false },
  docDupIgnoreLinks: { key: "changelog.doc-dup-ignore-links", fallback: true },
  docDupIgnoreHeadings: { key: "changelog.doc-dup-ignore-headings", fallback: true },
  docDupIgnored: { key: "changelog.doc-dup-ignored", fallback: [] },
  fragNearThreshold: { key: "changelog.frag-near-threshold", fallback: 0.92 },
  fragNearMinLength: { key: "changelog.frag-near-min-length", fallback: 40 },
  trackExtensions: { key: "changelog.track-extensions", fallback: ["md"] },
  // M3-50（A1-3）：跨文档「手动基准」的两份数据（旧 settings.ts:1183-1184，默认都是空数组）。
  // **这是整个手动基准功能的地基**：`CrossDocManager.list()` 读 `settings.crossDocBaselines`，
  // 不进这张表就恒为 undefined → 视图里"标记过但重新打开全没了"、编辑器里永远画不出基准。
  // 写它们的是用户操作（标记 / 删除 / 忽略），所以必须在表里，否则 saveSettings 的整表覆盖会跳过。
  crossDocBaselines: { key: "changelog.cross-doc-baselines", fallback: [] },
  crossDocIgnored: { key: "changelog.cross-doc-ignored", fallback: [] },
  // M3-16 卡片工作台 11 个字段（旧 settings.ts:1152-1173），全部**视图内可写**：
  // 折叠集合 / 隐藏分区 / 导航宽度 / 收藏 / 卡片盒 / 搜索历史 —— 漏一个的现象都是"刚调好，重开又回默认"。
  cwFavorites: { key: "changelog.cw-favorites", fallback: [] },
  cwBoxes: { key: "changelog.cw-boxes", fallback: [] },
  cwFullNames: { key: "changelog.cw-full-names", fallback: false },
  cwPreheatLinks: { key: "changelog.cw-preheat-links", fallback: true },
  cwBatchClickOpen: { key: "changelog.cw-batch-click-open", fallback: true },
  cwPropertyTree: { key: "changelog.cw-property-tree", fallback: [] },
  cwHiddenSections: { key: "changelog.cw-hidden-sections", fallback: [] },
  cwCollapsed: { key: "changelog.cw-collapsed", fallback: [] },
  cwNavCollapsed: { key: "changelog.cw-nav-collapsed", fallback: false },
  cwNavWidth: { key: "changelog.cw-nav-width", fallback: 240 },
  cwRepoOptimize: { key: "changelog.cw-repo-optimize", fallback: true },
  cwSearchHistory: { key: "changelog.cw-search-history", fallback: [] },
  searchResultDupMark: { key: "changelog.search-result-dup-mark", fallback: false },
  searchResultDupNear: { key: "changelog.search-result-dup-near", fallback: false },
  searchResultDupNearThreshold: { key: "changelog.search-result-dup-near-threshold", fallback: 0.9 },
  ignoreFolders: { key: "changelog.ignore-folders", fallback: [".obsidian", ".trash", ".repo-dashboard"] },
  excludedTags: { key: "changelog.excluded-tags", fallback: [] },
  savedPhrases: { key: "changelog.saved-phrases", fallback: [] },
  savedSearches: { key: "changelog.saved-searches", fallback: [] },
  favoriteNotes: { key: "changelog.favorite-notes", fallback: [] },
  searchHistory: { key: "changelog.search-history", fallback: [] },
  searchFeedback: { key: "changelog.search-feedback", fallback: [] },
  searchDupIgnored: { key: "changelog.search-dup-ignored", fallback: [] },

  // 增量导出 / 暂存区（M3-17B）。
  // staging 是**视图内可写**的结构化对象（概览卡收起 + 用户备注的重要日期），必须进表，
  // 否则「收起后重开又展开」「重要日期一存就没」。默认值抄旧 `settings.ts` 的 StagingSettings（两项都可选，缺省即展开/空表）。
  staging: { key: "changelog.staging", fallback: {} },
  // 导出批次字段三个（旧 `settings.ts:1224/1223/1225`）。视图只读前两个、`writeExportBatchField` 全读；
  // 设置面板还没搬，但先进表，免得接面板那天用户改了不落盘。
  exportBatchFieldName: { key: "changelog.export-batch-field-name", fallback: "文件导出批次" },
  exportBatchFieldEnabled: { key: "changelog.export-batch-field-enabled", fallback: false },
  exportBatchFieldKeep: { key: "changelog.export-batch-field-keep", fallback: 20 },

  // 编辑器侧两组结构化设置（M3-54）。都**用户可改**（排版整理有自带模态、补全旧设置页），
  // 所以必须进表，否则 saveSettings 的整表覆盖会把用户改动写丢。
  // 默认值逐字取 01 settings.ts 的 DEFAULT_LINT_SETTINGS / DEFAULT_COMPLETION（连注释里的口径一起抄）：
  //   · linter.enabled 默认 **false**（装上就改文件太危险，用户自己开）；
  //   · completion.enabled 默认 true、scopes 已含 blockRef（块引用渲染开关也在这份里）。
  // 设置控件只有 8 种、装不下 extraProps[] / scopes[] 这种结构化字段 → 面板暂未暴露，落状态桶保功能（同 staging 口径）。
  linter: { key: "changelog.linter", fallback: DEFAULT_LINT_SETTINGS },
  completion: { key: "changelog.completion", fallback: DEFAULT_COMPLETION },

  // 正文划线样式三档（M3-55）。作用面：阅读 / 实时预览里的 `<u>` + 「文档标记」视图正文。
  // 旧 `main.ts:2601 applyUnderlineStyle()` 把档位打成 body 类与 `--vc-ul-font`，CSS 据此切；
  // 三键以前既没进表、apply 也没搬 → 视图字号、默认行数、划线样式一直吃"缺省口径"，改设置不生效。
  // 默认值逐字抄旧 `settings.ts:1213-1215`（line / normal / 2）。
  underlineStyle: { key: "changelog.underline-style", fallback: "line" },
  underlineFontSize: { key: "changelog.underline-font-size", fallback: "normal" },
  underlineClampRows: { key: "changelog.underline-clamp-rows", fallback: 2 },

  // ── M3-81：三份「结构化设置」进表 ─────────────────────────────────────────────
  // 它们的共同点：**只有模态里能改**（整理台 / 分流弹窗 / 格式归一），没有设置页控件可表达
  // `rules[]` / `profiles[]` 这类数组。不进表的后果不是报错，而是"改完重启就回默认"——
  // `saveSettings` 是整表覆盖，表外的字段一律写不回去。
  //
  // 默认值逐字抄旧 `settings.ts:1295-1301`：
  //   autoOrganize = { rules: [], numbering: {...DEFAULT_NUMBERING_CONFIG}, maxMoves: 200 }
  //   refactorRouting = { ...DEFAULT_REFACTOR_ROUTING }（enabled:false / 一个默认档案 / 深度 3）
  //   outlineCaptureEnabled = true（旧 `settings.ts:1157`）
  autoOrganize: {
    key: "changelog.auto-organize",
    fallback: { rules: [], numbering: { ...DEFAULT_NUMBERING_CONFIG }, maxMoves: 200 },
  },
  refactorRouting: { key: "changelog.refactor-routing", fallback: { ...DEFAULT_REFACTOR_ROUTING } },
  outlineCaptureEnabled: { key: "changelog.outline-capture-enabled", fallback: true },
  /**
   * M3-90：大纲收录的另两项（旧 `settings.ts:1159-1160`）。
   *
   * 不进表 = `OutlineCaptureRuntime.pasteMode()` 永远读不到 `"confirm"`/`"off"`（粘粘贴永远静默），
   * `renameMergeMs()` 也只能吃常量 120s —— 设置页那两个下拉等于假的。
   * 类型不是 string/number 的普通字段：`renameMergeSec` 允许 **0**（表示关闭合并），
   * 读的地方用 `??` 而不是 `||`，见运行时 L131 的注释。
   */
  outlineCapturePasteMode: { key: "changelog.outline-capture-paste-mode", fallback: "silent" },
  outlineCaptureRenameMergeSec: { key: "changelog.outline-capture-rename-merge-sec", fallback: 120 },

  // ── M3-85：编辑器右侧变更总览条（ChangeRuler）八键 + 一份书签数据 ─────────────
  // 它们原本是旧设置页（`settings.ts:1185-1198`）里的"编辑器"组，`ChangeRulerManager` 每次渲染
  // 都直接读 `plugin.settings.<key>`（没有 `?.` 兜底的那几条见 change-ruler.ts:1640-1682）。
  // 不进表 → settings 上恒 undefined → `isEnabled()` 永远 false，右侧那条子**整个不出现**，
  // 而命令只会礼貌地提示"请先在设置里开启"，看起来像没做。
  //
  // `editorChangeRuler` 旧默认是 **false**（装上就画条子太打扰，用户自己开）；
  // `changeRulerSide` 新默认 "left"（旧代码 `?? "right"` 是历史残留，`shouldMigrateChangeRulerSideTo`
  // 已把老用户迁到 left，见 settings.ts:364 的迁移标记注释）。
  editorChangeRuler: { key: "changelog.editor-change-ruler", fallback: false },
  changeRulerSide: { key: "changelog.change-ruler-side", fallback: "left" },
  changeRulerPrecise: { key: "changelog.change-ruler-precise", fallback: false },
  changeRulerMergeGap: { key: "changelog.change-ruler-merge-gap", fallback: 1 },
  changeRulerHideNativeScrollbar: { key: "changelog.change-ruler-hide-native-scrollbar", fallback: false },
  changeRulerMinimap: { key: "changelog.change-ruler-minimap", fallback: false },
  changeRulerMinimapWidth: { key: "changelog.change-ruler-minimap-width", fallback: 64 },
  changeRulerNavBar: { key: "changelog.change-ruler-nav-bar", fallback: "auto" },
  // 基线档（`core/stable-baseline.ts:86` 读，缺省兜 lastStable）与搜索命中标记开关
  // （`change-ruler.ts:1755` 写的是 `!== false`，所以缺省必须是 **true**，写成 false 会让蓝点全灭）。
  changeRulerBaseline: { key: "changelog.change-ruler-baseline", fallback: "lastStable" },
  changeRulerMarkSearch: { key: "changelog.change-ruler-mark-search", fallback: true },
  // 书签是**数据**不是配置（按文件路径存 {line,text}[]），旧件写它后立刻 `saveSettings()`。
  // 放进表是为了让那次整表覆盖能把它带回桶里 —— 不进去等于"书签加完重开就没"。
  changeRulerBookmarks: { key: "changelog.change-ruler-bookmarks", fallback: {} },

  // ── M3-86：块操作七键（桌面手柄 / 移动端手柄 / 触发时机 / 轻点行为 / 多选上限 / 删除确认 / 首次引导）──
  // 旧设置页在「🧩 块操作」组（`settings.ts:1309-1317`）。`block-actions.ts` 每次开条都直接读
  // `plugin.settings.blockOpsEnabled`（没有 `?.`），不进表 → 恒 undefined → 命令只会弹
  // 「块操作当前是关闭的」，看起来像没做。
  //
  // 总开关旧默认 **false**（"v1 默认关"，装上就先弹一屏手柄太吵）；其余照抄旧默认。
  blockOpsEnabled: { key: "changelog.block-ops-enabled", fallback: false },
  blockOpsDesktopStyle: { key: "changelog.block-ops-desktop-style", fallback: "row" },
  blockOpsMobileHandles: { key: "changelog.block-ops-mobile-handles", fallback: "all" },
  blockOpsHandleTrigger: { key: "changelog.block-ops-handle-trigger", fallback: "release" },
  blockOpsHandleTap: { key: "changelog.block-ops-handle-tap", fallback: "open" },
  blockOpsSelectLimit: { key: "changelog.block-ops-select-limit", fallback: 200 },
  blockOpsConfirmDelete: { key: "changelog.block-ops-confirm-delete", fallback: true },
  // 引导"看过"标记：不是配置，但 `block-guide.ts` 写完立刻 `saveSettings()`，
  // 不进表那次整表覆盖会把它丢掉 → 每次进编辑器都再弹一遍引导。
  blockOpsGuideSeen: { key: "changelog.block-ops-guide-seen", fallback: false },
  // 2026-12-18 补：当前块指示器两键（设置区读时投影，这里留状态条目便于整表回写）
  blockOpsFocusTint: { key: "changelog.block-ops-focus-tint", fallback: true },
  blockOpsFocusBar: { key: "changelog.block-ops-focus-bar", fallback: false },
};

/** 表里的字段名（新批要加字段时，编译期就能看到它有没有进表） */
export type StateFieldName = keyof typeof STATE_FIELDS;
