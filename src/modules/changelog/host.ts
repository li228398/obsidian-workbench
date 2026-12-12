// 01 搬迁件的"假插件"（M3-2 起）：形状对齐旧 `VaultChangelog`，成员全来自新内核。
//
// 为什么要这一层：01 的视图签名是 `constructor(leaf, plugin: VaultChangelog)`，正文写
// `this.plugin.settings.xxx` / `this.plugin.saveSettings()` / `this.plugin.app…`。
// "只换壳子"不许改它们，所以给一个**长得像旧插件**的对象：`app` 走装配根的白名单门面，
// 其余字段一律映射到内核的桶里。
//
// 落桶口径（重要）：
//   · 折叠态这类界面状态 → `state.changelog.*`（不进设置注册表，不给默认值）
//   · 频道目录 / 静音表 / 访问计数 → 暂落 `state.changelog.*`。
//     它们其实是"数据"（频道列表、计数），01 当年塞在 settings 里是因为只有一个插件。
//     新内核的设置控件只有 8 种（toggle/text/number/slider/dropdown/color/button），装不下结构化对象，
//     硬塞要么给框架加类型、要么把对象序列化成字符串 —— 两件都该单独立项，先落状态桶保功能，记缺口。

import type { DataAdapter } from "obsidian";
import type { ModuleContext } from "../../core/modules/contract.ts";
import { DEFAULT_CAPTURE_SETTINGS } from "./ports/01/capture-inbox.ts";
import { EventsStore } from "./ports/01/events.ts";
import type VaultChangelog from "./ports/01/main.ts";
import { DEFAULT_SETTINGS } from "./ports/01/settings.ts";
import { ChangelogStore } from "./ports/01/store.ts";
import { DocDupManager } from "./ports/01/ui/doc-dup-decor.ts";
import { FragmentIndexManager } from "./ports/01/ui/fragment-index.ts";
import type { ChangelogAppPort } from "./public.ts";

/**
 * 书架的视图 id。**不从 views/bookshelf-view.ts 引常量**：那会把整个书架视图（143KB）
 * 连它的闭包一起拖进 host 的依赖图，而 host 是所有视图的装配点 —— 一旦成环，
 * 冒烟里"哪个视图先加载"就会影响谁（真机上同样）。这里只写 id 字面量，与视图里的常量同值。
 */
const BOOKSHELF_VIEW_TYPE = "vault-changelog-bookshelf";

/** 高级搜索的视图 id（同上：只写字面量，避免 host 成环） */
const AI_SEARCH_VIEW_TYPE = "vault-changelog-ai-search";

/**
 * 待查片段入库前的归一 + 截断（旧 `main.ts:1391` 的 `phraseKey`，`addSavedPhrase` 与
 * `hasSavedPhrase` 共用 —— 旧注释原话"避免两处规则漂移"）。
 * 换行 / 制表符压成空格：待查片段走 `indexOf` 精确子串检索，跨行会失配；上限 500 字（`MAX_SAVED_PHRASE`）。
 */
const phraseKeyOf = (text: string): string => {
  const clean = (text ?? "").replace(/[\r\n\t]+/g, " ").trim();
  return clean.length > 500 ? clean.slice(0, 500) : clean;
};

/** host 内部的"吞掉但留痕"：门上没有 01 的 swallow 依赖，这里只打日志、不抛 */
const swallowHostError = (where: string, e: unknown): void => {
  // eslint-disable-next-line no-console
  console.warn(`[changelog] ${where}: ${e instanceof Error ? e.message : String(e)}`);
};

/** 01 视图读写的字段 → 状态桶键（加字段就在这张表上加一行，别在视图里各写各的） */const STATE_FIELDS: Record<string, { key: string; fallback: unknown }> = {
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
  // 不自己发明：`tagTreeIgnoreTags` 旧默认是 `["高亮块"]`（不是空数组），
  // `tagTreeSkipRoots` 是 `["关键词"]`，`tagTreeOtherTags` 是 `"all"` —— 写错会让树"多出一堆根"。
  // 这几个字段都是**视图内可写**的（折叠、忽略、分组），所以必须进这张表：
  // 只写进 settings 对象而不进表，saveSettings 的整表覆盖会跳过它们，用户点完重开就丢。
  tagTreeOtherTags: { key: "changelog.tag-tree-other-tags", fallback: "all" },
  tagTreeRowSeparator: { key: "changelog.tag-tree-row-separator", fallback: false },
  tagTreeSkipRoots: { key: "changelog.tag-tree-skip-roots", fallback: ["关键词"] },
  tagTreeBranchCap: { key: "changelog.tag-tree-branch-cap", fallback: 50 },
  tagTreeCollapsedKeys: { key: "changelog.tag-tree-collapsed-keys", fallback: [] },
  tagTreeIgnoreTags: { key: "changelog.tag-tree-ignore-tags", fallback: ["高亮块"] },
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
  savedPhrases: { key: "changelog.saved-phrases", fallback: [] },
  savedSearches: { key: "changelog.saved-searches", fallback: [] },
  favoriteNotes: { key: "changelog.favorite-notes", fallback: [] },
  searchHistory: { key: "changelog.search-history", fallback: [] },
  searchFeedback: { key: "changelog.search-feedback", fallback: [] },
  searchDupIgnored: { key: "changelog.search-dup-ignored", fallback: [] },
};

/** 搬迁件眼里的"插件"：`app` 是门面，其余字段都在 `settings` 上，写回走 `saveSettings` */
export interface LegacyChangelogHost {
  readonly app: ChangelogAppPort;
  settings: Record<string, unknown> & {
    completion?: { blockRefRender?: boolean };
  };
  /**
   * 旧主类的 `saveSettings` 是 async：搬迁件会写 `void this.plugin.saveSettings().then(() => this.render())`。
   * 所以这里必须真的返回 Promise（状态桶的 set 本身就是异步的），别退化成同步函数。
   */
  saveSettings(): Promise<void>;
  /**
   * 01 的"打开某个视图"：旧名 `activateView`，映射到内核的 `navigate.openView`（未注册的 id 只记日志）。
   * 旧主类签名是 `async activateView(type, sidebar?): Promise<void>`，而阅读日历写
   * `void this.plugin.activateView(X).catch(() => {})` —— **必须返回 Promise**，否则 `.catch` 直接崩。
   */
  activateView?(viewId: string): Promise<void>;
  /**
   * 阅读日历的"在书架里定位这条笔记"（旧 `main.focusBookshelfNote`）。
   * M3-5 时书架还没搬，这里做的是降级（直接打开笔记）；**M3-8 书架已搬，改回旧实现的真实语义**：
   * 先找已打开的书架 leaf，找不到就 activateView 拉起，然后调它的 `locateNote(path)`（展开祖先文件夹 + 滚动居中）。
   * 仍不比 `instanceof`（跨模块类型耦合）：认"有 locateNote 方法"。
   * 注意旧实现里 `activateView` 之后**不会等视图 onOpen 画完**，这里照抄（等也等不到：openView 只保证 leaf 建好）；
   * 因此 locateNote 在"刚被拉起、还没渲染"时会命中"该笔记不在书架当前视图中"的 Notice —— 旧插件同样如此。
   */
  focusBookshelfNote?(path: string): Promise<void>;
  /**
   * 中央状态 store（M3-7 起是**真类**，不再是类型 shim）。
   * 书架 `onOpen` 里第一件事就是 `this.plugin.store.subscribe(() => this.refresh())`（没有 `?.`），
   * 所以必须给真实例；浏览器/右栏/仪表盘搬进来时也共用这一个，三处联动才有意义。
   */
  readonly store?: ChangelogStore;
  /**
   * 事件台账（M3-10）。旧主类 `main.ts:385` 就是 `new EventsStore(app.vault.adapter, settings.storageDir, settings.maxEvents)`，
   * 这里**照造真类**，不塞空壳：变动浏览器的路径徽章（merge/split/reorg/custom）读的就是它。
   * 存储目录与条数上限走旧默认（`.repo-dashboard` / 500），因为写这两项的是设置面板、还没搬；
   * 后面接采集/暂存件时一并从设置桶取。
   */
  readonly events?: EventsStore;
  /**
   * 变更数据源。**给 `null` 而不是省掉这个键**：旧主类声明就是 `changeSource: ChangeSource | null = null`，
   * 而面板写的是 `private get src(): ChangeSource | null { return this.plugin.changeSource; }` ——
   * 省掉键会让类型变成 `undefined`，`undefined` 不在 `ChangeSource | null` 里，当场 TS2322。
   * 给 null 还有个好处：`if (!src)` 与 `src?.x` 两种写法行为一致，不会有一处漏判。
   */
  readonly changeSource?: null;
  /**
   * 「自打开以来」基准（面板 "自打开以来 N 条" 那个入口）。旧主类在 onload 里算一次并存回：
   * `lastSessionAt = settings.lastOpenAt ?? 现在-7 天`，然后 `settings.lastOpenAt = 现在`。
   * 这里同步算，**只把 lastOpenAt 一个键写回**（不整表覆盖：onload 时别的字段还没被用户碰过，
   * 整表写回反而会把并发改动盖掉）。
   */
  readonly lastSessionAt?: string;
  /**
   * 书架改完阅读状态后"联动刷新阅读画像"（旧 `main.readingProfileRefresh`）。
   * 旧实现是 `getLeavesOfType(READING_PROFILE_VIEW_TYPE)` 逐个 `view.refresh()`，这里照抄，
   * 但不用 `instanceof`（那个类在别的模块里）：认"有 refresh 方法"即可，避免跨模块类型耦合。
   * 书架里的调用没有 `?.`，所以这个必须有实现。
   */
  readingProfileRefresh?(): void;
  /**
   * 待查片段的三个写入口（M3-13，旧主类 `main.ts:1412/1574/1581`）。
   * 这是 01 里第一次出现"视图直接调 `plugin.<业务方法>`"—— 方法不在设置系统里、也不在任何被搬的模块里，
   * 只存在于旧主类。做法照 M2-11 的 diff/merge 宿主层：**逐句照抄实现，只换拿依赖的方式**。
   */
  addSavedPhrase?(
    text: string,
    opts?: { sourcePath?: string; note?: string },
  ): Promise<{ ok: boolean; reason?: string; truncated?: boolean }>;
  removeSavedPhrase?(id: string): Promise<void>;
  renameSavedPhrase?(id: string, note: string): Promise<void>;
  /**
   * 卡片工作台的折叠广播（M3-16）：视图 `onOpen` 里 `sharedCollapsedSet()` 与 `onCollapsedChanged()`
   * 都是**没有 `?.` 的硬调用**，缺一个就整屏打不开。
   */
  sharedCollapsedSet?(): Set<string>;
  onCollapsedChanged?(cb: () => void): () => void;
  emitCollapsedChanged?(): void;
  /** 最近一次整理的记录（视图写、撤销按钮读） */
  lastOrganizeRecord?: unknown;
  [key: string]: unknown;
}

export function createLegacyChangelogHost(ctx: ModuleContext, app: ChangelogAppPort): LegacyChangelogHost {
  const settings: LegacyChangelogHost["settings"] = {
    // 旧设置项：块引用内联渲染，默认开（与 01 的默认一致）
    completion: { blockRefRender: true },
  };
  for (const [field, { key, fallback }] of Object.entries(STATE_FIELDS)) {
    settings[field] = ctx.settings.state.get(key, fallback);
  }
  const store = new ChangelogStore();

  /**
   * 事件台账：`EventsStore` 的构造签名要的是 Obsidian 的 `DataAdapter`，
   * 而门面给的是**白名单** adapter（exists/read/write/stat/mkdir/rename 六项，全在插件缓存目录内）。
   * 结构上够用，但类型不同名 —— 这里显式窄化并写明理由，别在别处偷偷 `any`。
   */
  const events = new EventsStore(app.vault.adapter as unknown as DataAdapter, ".repo-dashboard", 500);
  // 「自打开以来」基准：照旧主类的算法（上次打开 ?? 7 天前），然后把 lastOpenAt 推到现在。
  // 只写这一个键：onload 阶段整表覆盖没有意义，反而可能盖掉别处的改动。
  const lastSessionAt =
    (settings.lastOpenAt as string | undefined) ??
    new Date(Date.now() - 7 * 86400000).toISOString();
  settings.lastOpenAt = new Date().toISOString();
  void ctx.settings.state.set(STATE_FIELDS.lastOpenAt.key, settings.lastOpenAt);

  /**
   * 一次性把整张表写回状态桶。
   * 旧代码的写法是"换对象再 save"（`settings.channelViewCounts = counts`），
   * 所以这里不能记"哪个字段脏了"，只能整表覆盖 —— 逐字段写会漏掉被替换掉的引用。
   * M3-13 起抽成具名函数：待查片段的三个写入口也要用它（同一个口径，别抄第二份）。
   */
  const saveSettingsNow = (): Promise<void> =>
    Promise.all(
      Object.entries(STATE_FIELDS).map(([field, { key }]) => ctx.settings.state.set(key, settings[field])),
    ).then(() => undefined);

  /**
   * 导航折叠集合与它的订阅者（M3-16，旧 `main.ts:183/192/200`）。
   * 关键在"**共享同一份 Set**"：视图 `onOpen` 拿它、点折叠时改它、再 `settings.cwCollapsed = [...它]` 回写；
   * 若每次 `sharedCollapsedSet()` 都新建一个 Set，就会变成"回写了但下一个面板拿到的仍是旧集合"。
   * 默认值 `["links"]` 不是 `[]` —— 旧代码原来就默认收起「双链」分区。
   */
  let cwCollapsedSet: Set<string> | null = null;
  const collapsedSubs = new Set<() => void>();

  const host: LegacyChangelogHost = {
    app,
    store,
    events,
    settings,
    // git / 快照后端未搬：照旧主类的声明给 null（不是省掉键，理由见接口注释）
    changeSource: null,
    lastSessionAt,
    /**
     * 一次性把整张表写回状态桶。
     * 旧代码的写法是"换对象再 save"（`settings.channelViewCounts = counts`），
     * 所以这里不能记"哪个字段脏了"，只能整表覆盖 —— 逐字段写会漏掉被替换掉的引用。
     */
    saveSettings: saveSettingsNow,
    // 旧名字 activateView：任务中心的"去看书架"等按钮用它。未注册的视图 navigate.openView 只记日志、不报错
    activateView: async (viewId: string): Promise<void> => {
      await ctx.navigate.openView(viewId);
    },
    // 书架定位：照旧实现走（先找已打开的，没有就拉起书架，再 locateNote）；
    // 只有"连书架视图都拿不到"这种不该发生的兜底，才退成打开笔记
    focusBookshelfNote: async (path: string): Promise<void> => {
      const pick = (): { locateNote?: (p: string) => void } | null => {
        const [leaf] = app.workspace.getLeavesOfType(BOOKSHELF_VIEW_TYPE);
        return (leaf?.view as { locateNote?: (p: string) => void } | undefined) ?? null;
      };
      let view = pick();
      if (!view?.locateNote) {
        await ctx.navigate.openView(BOOKSHELF_VIEW_TYPE);
        view = pick();
      }
      if (view?.locateNote) {
        view.locateNote(path);
        return;
      }
      await app.workspace.openLinkText(path, "", false);
    },
    // 书架改状态后联动刷新阅读画像：照旧实现走 getLeavesOfType + 有 refresh 就调，找不到就是没打开
    readingProfileRefresh: (): void => {
      for (const leaf of app.workspace.getLeavesOfType("vault-changelog-reading-profile")) {
        const view = leaf.view as { refresh?: () => void } | null;
        view?.refresh?.();
      }
    },
    /**
     * 待查片段（M3-13）。逐句照抄旧主类 `main.ts:1412`：
     *   · `phraseKey`：把换行/制表符压成空格、trim，超过 500 字截断（`MAX_SAVED_PHRASE`，`main.ts:168`）；
     *   · 空文本 → `{ok:false, reason:"文本是空的"}`；已存在 → `{ok:false, reason:"这个片段已经在清单里了"}`
     *     （判重比的是**换算后**的文本，不是原文）；
     *   · 新条目 `unshift` 到头部（最近的排最前），id 是 `p<时间戳><4 位随机>`；
     *   · 存完刷新已打开的高级搜索视图的片段面板（`refreshPhrasePanel`，认方法不认 instanceof）。
     */
    addSavedPhrase: async (text, opts = {}) => {
      const clean = (text ?? "").replace(/[\r\n\t]+/g, " ").trim();
      const capped = phraseKeyOf(text);
      const truncated = clean.length > 500;
      if (!capped) return { ok: false, reason: "文本是空的" };
      const list = (settings.savedPhrases ??= []) as Array<{
        id: string;
        text: string;
        createdAt: string;
        sourcePath?: string;
        note?: string;
      }>;
      if (list.some((x) => x.text === capped)) return { ok: false, reason: "这个片段已经在清单里了" };
      list.unshift({
        id: `p${Date.now()}${Math.random().toString(36).slice(2, 6)}`,
        text: capped,
        createdAt: new Date().toISOString(),
        sourcePath: opts.sourcePath,
        note: opts.note,
      });
      await saveSettingsNow();
      for (const leaf of app.workspace.getLeavesOfType(AI_SEARCH_VIEW_TYPE)) {
        const view = leaf.view as { refreshPhrasePanel?: () => void } | null;
        view?.refreshPhrasePanel?.();
      }
      return { ok: true, truncated };
    },
    removeSavedPhrase: async (id: string): Promise<void> => {
      const list = (settings.savedPhrases ?? []) as Array<{ id: string }>;
      settings.savedPhrases = list.filter((x) => x.id !== id);
      await saveSettingsNow();
    },
    renameSavedPhrase: async (id: string, note: string): Promise<void> => {
      const list = (settings.savedPhrases ?? []) as Array<{ id: string; note?: string }>;
      const hit = list.find((x) => x.id === id);
      if (!hit) return;
      hit.note = note.trim() || undefined;
      await saveSettingsNow();
    },
    /**
     * "这个片段已经在清单里了吗"（M3-14）。旧 `main.ts:1401`：
     * 比的是**换算后**的文本（归一 + 500 字截断），空文本直接 false。
     * 与 `addSavedPhrase` 的判重同一条口径 —— 两处规则不许漂移，所以都走 `phraseKeyOf`。
     */
    hasSavedPhrase: (text: string): boolean => {
      const key = phraseKeyOf(text);
      if (!key) return false;
      return ((settings.savedPhrases ?? []) as Array<{ text: string }>).some((x) => x.text === key);
    },
    sharedCollapsedSet: (): Set<string> => {
      if (!cwCollapsedSet) {
        const saved = settings.cwCollapsed;
        cwCollapsedSet = new Set(Array.isArray(saved) && saved.length ? saved : ["links"]);
      }
      return cwCollapsedSet;
    },
    onCollapsedChanged: (cb: () => void): (() => void) => {
      collapsedSubs.add(cb);
      return () => {
        collapsedSubs.delete(cb);
      };
    },
    emitCollapsedChanged: (): void => {
      for (const cb of [...collapsedSubs]) {
        try {
          cb();
        } catch (e) {
          // 单个面板出错不该影响其它面板（旧代码同一个吞法）
          swallowHostError("changelog/card-workspace:collapsed", e);
        }
      }
    },
    lastOrganizeRecord: null,
  };

  /**
   * 两个编辑器侧管理器（M3-14）：`docDup`（本文重复高亮）与 `fragIndex`（跨文档片段索引）。
   * 旧主类在 `main.ts:554/558` 各 `new` 一个，构造器都只存 `plugin` 引用、没有副作用，
   * 所以这里照旧造真实例。
   *
   * 为什么**必须先有对象再赋值**：两者都吃"差不多整个宿主"（`plugin.settings` / `plugin.app` /
   * `plugin.saveSettings`），而宿主对象正是我们现在在拼的这一个 —— 直接写在字面量里就是循环引用。
   *
   * 未接的部分（如实记账，别当已通）：
   *   · `docDupExtension` / `fragmentBadgeExtension` 两个 CM6 编辑器扩展靠 `registerEditorExtension` 挂，
   *     属插件生命周期，本批**不接** → 文档内高亮与 ×N 角标在真实库里不会自己出现；
   *     但视图侧仍可用：`docDup` 的扫描/统计与 `fragIndex` 的建索引都是视图点出来的。
   *   · `attachStatusBar` 未调（它要 `Platform.isMobile` + `addStatusBarItem`）→ 状态栏计数不显示，
   *     `updateStatusBar` 见 `statusEl` 为空直接返回，不会崩。
   */
  host.docDup = new DocDupManager(host as unknown as VaultChangelog);
  host.fragIndex = new FragmentIndexManager(host as unknown as VaultChangelog);
  return host;
}
