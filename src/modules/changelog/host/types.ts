// 搬迁件眼里的"插件"契约。
//
// 这是**唯一**允许 01 视图看见的宿主形状；每加一个成员都必须写清三件事：
//   ① 它在旧主类里的出处（文件:行号）；② 视图里是硬调用还是 `?.`（决定了缺了会崩还是降级）；
//   ③ 缺省行为（真实现 / 降级 / 恒 null）。
// 写全这三条，后面谁接手都不会把"当前是降级"误当成"已经通了"。

import type { ChangelogAppPort } from "../public.ts";
import type { EventsStore } from "../ports/01/events.ts";
import type { ChangelogStore } from "../ports/01/store.ts";
import type { LinterManager, LintUndoRecord } from "../ports/01/commands/linter.ts";
import type { VaultCompletionSuggest } from "../ports/01/ui/completion-suggest.ts";
import type {
  CompletionSettings,
  LinterSettings,
  AutoOrganizeSettings,
  ChangeRulerSettingsFields,
  BlockOpsSettingsFields,
} from "../ports/01/settings.ts";

/** 搬迁件眼里的"插件"：`app` 是门面，其余字段都在 `settings` 上，写回走 `saveSettings` */
export interface LegacyChangelogHost {
  readonly app: ChangelogAppPort;
  settings: Record<string, unknown> & ChangeRulerSettingsFields & BlockOpsSettingsFields & {
    /**
     * 智能自动补全（M3-54）：块引用渲染开关也在这里（`blockRefRender`）。
     * 旧件只读 `plugin.settings.completion?.xxx`，给整份 `CompletionSettings` 才满足它全部读取点。
     */
    completion?: CompletionSettings;
    /** 排版整理（M3-54）：`LinterManager` 每次调度都整份读 */
    linter?: LinterSettings;
    /**
     * 正文划线样式三档（M3-55，旧 `settings.ts:431-435` 平铺三键）。
     * 名字必须写出来：`applyUnderlineStyle()` 的参数要求"至少有这些属性"，
     * 纯索引签名不算（TS2345"no properties in common"，本批实测）。
     */
    underlineStyle?: "line" | "dashed" | "marker";
    underlineFontSize?: "small" | "normal" | "large";
    underlineClampRows?: 2 | 3 | 5;
    /**
     * 以下四项是 M3-17B 的导出域在装配层内部直接读的（视图侧读的是 `ports/01/main.ts` shim 的同名字段）。
     * 装配层自己也需要真形状：`settings.exportBatchFieldName as string` 这种断言一多，
     * 说明类型没写；写清可选即可。值全部来自 `STATE_FIELDS`（见 state-fields.ts 末尾四条）。
     */
    staging?: { summaryCollapsed?: boolean; importantDates?: unknown[] };
    exportBatchFieldName?: string;
    exportBatchFieldEnabled?: boolean;
    exportBatchFieldKeep?: number;
    /** 导出记录旧字段：`ExportHistoryStore.load()` 迁移一次就清空，之后恒 `[]` */
    exportHistory?: unknown[];
    /** 导出目录（旧默认「仓库变动导出」）与存储目录（旧默认 `.repo-dashboard`），设置面板搬前用默认 */
    exportDir?: string;
    storageDir?: string;
    /**
     * 整理与编号（M3-81 补：此前只在内存，`saveSettings` 整表覆盖后重启回默认）。
     * M3-83 起这个属性在装配后由 `bindSettingsProjection` 改写成 getter（读的时刻取设置区），
     * 名字仍须显式写出，否则索引签名会把它吞成 unknown，读 `.numbering` 全部报 TS18046。
     */
    autoOrganize?: AutoOrganizeSettings;
  };
  /**
   * 旧主类的 `saveSettings` 是 async：搬迁件会写 `void this.plugin.saveSettings().then(() => this.render())`。
   * 所以这里必须真的返回 Promise（状态桶的 set 本身就是异步的），别退化成同步函数。
   */
  saveSettings(): Promise<void>;
  /**
   * 插件标识（M3-84）：旧件 `this.plugin.manifest.id|version` 的两处读取（诊断包 env 段）。
   * 合一里 manifest 由 Obsidian 持有，装配根只转交两个字符串；缺省时诊断包写 unknown。
   */
  manifest?: { readonly id: string; readonly version: string; readonly dir?: string };
  /**
   * 文件浏览器增强三件（M3-89，旧主类 `main.ts:229-232` / `main.ts:336-341`）。
   *
   * 为什么放在宿主上而不是模块局部变量里：`file-explorer-enhance.ts` 是**字节一致搬迁件**，
   * 它读 `this.plugin.wordScanner.getMap()`、`this.plugin.wordScanner.remove(path)`、
   * `this.plugin.usage.isEnabled()/record()`，一处都不能改；所以这三件必须是宿主字段。
   * 生命周期由模块 onload 造、onunload 收（见 `changelog/index.ts` 的 explorer 段）。
   */
  wordScanner?: import("../ports/01/core/explorer-wordcount.ts").ExplorerWordScanner;
  usage?: import("../ports/01/core/usage-tracker.ts").UsageTracker;
  explorerEnhance?: import("../ports/01/ui/file-explorer-enhance.ts").ExplorerEnhance;
  /**
   * 大纲自动收录运行时（M3-90，旧主类 `main.ts:214/392`）。
   *
   * 为什么是宿主字段：`views/outline-by-date-view.ts` 与 `ui/domain-insert-modal.ts` 是字节一致搬迁件，
   * 直接调 `this.plugin.outlineCapture?.captureImportedOn()` / `acknowledgeCurrentHeadings()`；
   * 命令「撤销上次大纲收录」调的 `plugin.outlineCapture?.undoLast()`。三处都无法改成走别的入口。
   * 四条入口（create / modify / rename / editor-paste）的事件订阅由 `host/outline-capture.ts` 管，
   * 生命周期在 `changelog/index.ts` 的 disposer 栈里收。
   */
  outlineCapture?: import("../ports/01/outline-capture-runtime.ts").OutlineCaptureRuntime;
  /**
   * 状态栏项（M3-48）：旧主类 `main.ts:564` 的 `this.docDup.attachStatusBar(...)` 内部直接调
   * `plugin.addStatusBarItem()` 且**不判空**（`el.addClass` 紧跟其后），所以这里必须是真实现。
   * 由装配根经 ChangelogEditorPort 注入；移动端 attachStatusBar 自己 `Platform.isMobile` 早退，不会走到这。
   */
  addStatusBarItem(): HTMLElement;
  /**
   * 阅读模式渲染钩子（M3-51）：`registerBlockRefReading()` 内部直接 `plugin.registerMarkdownPostProcessor`，
   * 那是 Plugin 生命周期 API。阅读视图 / 悬停预览 / 整页嵌入内部都靠它把 `[[文件#^锚点]]` 换成行内 span
   * （带 `!` 的嵌入不做这一步就会被 Obsidian 画成块级卡片、破坏段落——旧插件 2026-10-12 就是为这个补的）。
   * 由装配根经 ChangelogEditorPort 注入。
   */
  registerMarkdownPostProcessor(callback: (el: HTMLElement, ctx: unknown) => void): void;
  /**
   * 排版整理调度器（M3-54）：旧主类 `main.ts:361` 在 onload 里 `new LinterManager(this)`；
   * 三个事件钩子（editor-change / active-leaf-change / vault modify）在旧 `main.ts:724/733/2236`。
   * 构造器会读一次 `app.workspace.getActiveViewOfType(MarkdownView)`（门面已含），所以必须"先有宿主再造"。
   */
  linter: LinterManager;
  /**
   * 智能自动补全（M3-54）：`new VaultCompletionSuggest(app, plugin)`，旧 `main.ts:708` 附近
   * `this.registerEditorSuggest(this.completionSuggest)`。它是 `EditorSuggest` 子类，
   * **注册动作必须走 ChangelogEditorPort**（模块看不见 Plugin），本字段只提供实例。
   */
  completionSuggest: VaultCompletionSuggest;
  /** 上一次排版的整篇快照（撤销用）。旧声明 `main.ts:308`，初值 null。 */
  lastLintUndo: LintUndoRecord | null;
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
   * 变更数据源。旧主类声明是 `changeSource: ChangeSource | null = null`。
   *
   * M3-77 起不再是恒 null：快照后端搬进来了，装配时赋同一个 `SnapshotBackend` 实例。
   * 保留 `| null` 的理由是"启动早期/后端初始化失败"仍会短暂为 null —— 面板与视图的
   * `if (!src)` 降级分支必须继续有效，不能因为"现在有后端了"就把判空删掉。
   */
  changeSource?: import("../ports/01/models.ts").ChangeSource | null;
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
  /** "这个片段已经在清单里了吗"（M3-14，旧 `main.ts:1401`） */
  hasSavedPhrase?(text: string): boolean;
  /**
   * 卡片工作台的折叠广播（M3-16）：视图 `onOpen` 里 `sharedCollapsedSet()` 与 `onCollapsedChanged()`
   * 都是**没有 `?.` 的硬调用**，缺一个就整屏打不开。
   */
  sharedCollapsedSet?(): Set<string>;
  onCollapsedChanged?(cb: () => void): () => void;
  emitCollapsedChanged?(): void;
  /** 最近一次整理的记录（视图写、撤销按钮读；M3-81 收紧为真实类型，原 `unknown`） */
  lastOrganizeRecord?: import("../ports/01/commands/auto-organize.ts").OrganizeRecord | null;
  /**
   * 导出域（M3-17B，实现见 `host/export.ts`）。暂存区视图对这四个全是硬调用，
   * 所以类型写"有"不写可选；真值在 `host/index.ts` 里构造完宿主后回填（同 docDup 的理由）。
   */
  staging?: import("../ports/01/ui/export-staging.ts").ExportStagingStore;
  exportHistory?: import("../ports/01/core/export-history-store.ts").ExportHistoryStore;
  recordExport?(rec: import("../ports/01/ui/export.ts").ExportRecord): Promise<void>;
  resolveLastExportTime?(): Promise<string | null>;
  /**
   * 快照 / 缓存域（M3-18，实现见 `host/snapshot.ts`）。仪表盘里 `dayKey` / `recordCheckpoint` /
   * `pruneCache` 是**无 `?.` 的硬调用**，`getCacheStats` 虽被 try/catch 包裹但也是直接调用，
   * 所以四个都给实现（不写可选）。`snapshot` 只在两处用 `?.` 判空，给 `null` 即可。
   * 因 `changeSource` 整链未搬，`snapshot` 恒 null，`recordCheckpoint`/`pruneCache` 照旧返回 0、
   * `getCacheStats` 只并事件台账字节（其余 0）——是诚实降级，不是假成功，理由全在 `host/snapshot.ts` 头注释。
   */
  dayKey?(d: Date): string;
  getCacheStats?(): Promise<{
    totalBytes: number;
    indexBytes: number;
    blobBytes: number;
    blobCount: number;
    eventsBytes: number;
    searchCacheBytes?: number;
  }>;
  pruneCache?(): Promise<number>;
  recordCheckpoint?(): Promise<number>;
  /**
   * 快照后端实例（M3-77 起非 null）。旧主类 `snapshot: SnapshotBackend | null = null`，
   * 类型用结构最小面而不是 `import SnapshotBackend`：`ports/01` 是逐字节复制区，
   * 从这里引类型会把装配层和搬迁件绑死，后面换实现要动两处。
   */
  snapshot?: { dispose(): void | Promise<void> } | null;
  /**
   * 文档内「时间旅行」管理器（M3-79）。旧主类 `main.ts:573` 在 reconcile 之后
   * `new TimeTravelManager(this)`，命令与 ribbon 都读 `plugin.timeTravel`。
   * 类型只写命令真正用的三个方法：编辑器装饰扩展（`timeTravelExtension`）本批不注册。
   */
  timeTravel?: {
    isEnabled(): boolean;
    clearMarkers(path: string): Promise<boolean>;
    setMarkersVisible(on: boolean): void;
  } | null;
  /**
   * 批量属性/标签的**撤销栈**（M3-79，照抄 `main.ts:253-281`）。
   *
   * 旧实现是"最近 N 批"的栈（N = `settings.bulkUndoDepth`，默认 5），连按「撤销上次批量操作」
   * 可逐批往回退。只存内存，绝不落盘（快照是全文，落盘会污染 data.json）。
   */
  bulkUndoStack?: Array<{
    record: import("../ports/01/commands/bulk-props.ts").BulkUndoRecord;
    req: import("../ports/01/commands/bulk-props.ts").BulkApplyRequest;
  }>;
  pushBulkUndo?(record: unknown, req: unknown): void;
  popBulkUndo?(): {
    record: import("../ports/01/commands/bulk-props.ts").BulkUndoRecord;
    req: import("../ports/01/commands/bulk-props.ts").BulkApplyRequest;
  } | null;
  bulkUndoDepth?(): number;
  lastBulkRecord?: import("../ports/01/commands/bulk-props.ts").BulkUndoRecord | null;
  lastBulkReq?: import("../ports/01/commands/bulk-props.ts").BulkApplyRequest | null;

  // ── M3-81：整理台 + 大纲领域 ────────────────────────────────────────────────
  /** 整理期间抑制"重命名触发编号"的闸门 */
  suppressRenameRenumber?: boolean;
  /**
   * 大纲领域词表（落 `cache/changelog/domains.json`）。
   * 只写搬件真正用到的面：`getAll()` / `load()`，其余（增删改、监听）走实例自身。
   */
  domains?: import("../ports/01/core/domain-store.ts").DomainStore;

  // ── M3-85：编辑器右侧变更总览条 ──────────────────────────────────────────────
  /**
   * `ChangeRulerManager`（旧 `main.ts:569` `new ChangeRulerManager(this)` + `registerEditorExtension`）。
   * 这里只写命令与装配真正碰到的面：九条命令全是"拿到 strip 再转手"，
   * 类本体（91.7KB）留在 `ports/01/ui/change-ruler.ts`，装配层不实现它的任何逻辑。
   */
  changeRuler?: {
    getStrip(cm: unknown): ChangeRulerStripLike | undefined;
    openList(): Promise<void> | void;
    diagnose(): Promise<void> | void;
    toggleBookmark(cm: unknown, path: string): boolean;
    clearBookmarks(path: string): number;
    setSearchQuery(cm: unknown, q: string): void;
    clearSearch(cm: unknown): void;
  } | null;
  /**
   * 编辑器右侧总览条的**条目级**接口（只列命令用到的四个）。
   * `getStrip` 返回 undefined 的两种情况在旧代码里是分开提示的：
   * 没开总览条（`isEnabled()` 假）与"当前文档没有改动"（`hasChanges()` 假），
   * 所以 `hasChanges` 必须显式声明，不能靠索引签名。
   */
  [key: string]: unknown;
}

/** 总览条实例的最小面（命令侧只用这四个） */
export interface ChangeRulerStripLike {
  jumpByDir(dir: 1 | -1): void;
  hasChanges(): boolean;
  togglePinned(): boolean;
}
