// 手写**类型** shim（M3-1 起）：01 的视图常带 `import type VaultChangelog from "../main"`，
// 用插件主类的类型来标注构造器参数。搬迁通道不复制 main.ts（132KB 的旧主类 + 它会拖进整棵树），
// 所以这里只声明"那个类型长什么样"：
//
//   · 纯类型：一个 `import type`（编译期擦掉，不进包）+ 接口声明，没有一行运行期代码；
//   · `app` 直接标成 Obsidian 的 `App`。这不是偷懒，是**保真**：旧代码里 `plugin.app` 本来就是 App，
//     写成 any 会让 `plugin.app.vault.process(file, (data) => …)` 的 `data` 失去上下文类型而掉 TS7006，
//     也会让 `warmBlockRefIndex(plugin, plugin.app)` 这种"要求 App"的签名对不上。
//     真值由主模块的 App 门面提供（结构足够用），类型的谎只有这一处、且范围明确。
//   · 其余成员用索引签名兜底。逐字段抄旧主类的 100+ 成员等于把旧契约复制一遍，与"一处定义"相违；
//     代价是这些件对 `plugin.settings.*` 不做成员级校验（记账，见 docs/25、docs/26）。
//
// 注意：视图如果在**运行期**真的碰 `this.plugin.xxx`，那不是类型问题，而是桥的问题 ——
// 通道会把它当新的硬依赖暴露在冒烟对账里，不许用 shim 蒙过去。

import type { App, MarkdownPostProcessorContext } from "obsidian";
import type { ChangeSource } from "./models";
import type { DocDupManager } from "./ui/doc-dup-decor";
import type { FragmentIndexManager } from "./ui/fragment-index";
import type { LinterManager, LintUndoRecord } from "./commands/linter";
import type { VaultCompletionSuggest } from "./ui/completion-suggest";
import type { DomainStore } from "./core/domain-store";
import type { OrganizeRecord } from "./commands/auto-organize";
import type { AutoOrganizeSettings } from "./settings";
import type {
  ReadingPlan,
  NoteGroup,
  IncompleteNotesSettings,
  SavedSearch,
  SavedPhrase,
  FavoriteNote,
  SearchHistoryItem,
  CardBoxSettings,
  StagingSettings,
  CompletionSettings,
  LinterSettings,
} from "./settings";

export default interface VaultChangelog {
  app: App;
  /**
   * 设置对象：绝大多数键按索引签名兜底（any）。
   * 但 `channels` / `kmTagRoots` 必须写出数组形状 —— 旧代码是
   * `(plugin.settings.channels ?? []).filter((c) => …)`，`any ?? []` 得不到元素类型，直落 TS7006。
   */
  settings: {
    channels?: any[];
    kmTagRoots?: string[];
    /** 「文档整理卡」单篇关键词上限（设置区投影 getter，默认 8） */
    noteFlowKeywordLimit?: number;
    /** 「频道视图」领域频道最低评分（设置区投影 getter，0 = 不限） */
    channelMinRating?: number;
    headCollapsed?: Record<string, boolean>;
    /**
     * `capture`：旧 `ensureCaptureSettings(plugin)` 的入参形状是「有 capture 字段的宿主」。
     * 不写出来就是 TS2559（索引签名不算"有该属性"）。真值由 host 的 STATE_FIELDS 给（引旧 DEFAULT_CAPTURE_SETTINGS）。
     */
    capture?: any;
    /**
     * 阅读计划：`plugin.settings.readingPlans.find((p) => p.id === id)` —— 索引签名给的是 any，
     * any 上的 `.find` 回调参数没有上下文类型（TS7006）。所以写出元素类型（类型来自 ./settings 的 shim）。
     */
    readingPlans: ReadingPlan[];
    /**
     * 未完成笔记的分组（标签树/未完成笔记/分组弹窗都读）。M3-8 加：
     * `settings.incompleteGroups.slice().sort((a, b) => …)` 落在索引签名上时 `a`/`b` 无上下文类型，
     * 两个文件共 15 处 TS7006。字段名是 `incompleteGroups`（不是 `noteGroups`），别按语义猜。
     */
    incompleteGroups?: NoteGroup[];
    /** 未完成笔记的配置（目标字数/排除表/头部卡收起） */
    incompleteNotes?: IncompleteNotesSettings;
    /** 置顶分组表（`groupOf(s, gAll, settings.pinnedGroups ?? {})`，值是分组 id） */
    pinnedGroups?: Record<string, string>;
    /** 标签树「忽略的标签」 */
    tagTreeIgnoreTags?: string[];
    /**
     * 高级搜索（M3-13）读写的 7 个结构化字段 + 排除文件夹。它们都**在视图内可写**
     * （存片段、存搜索式、星标笔记、记历史、忽略重复、排除文件夹），所以：
     *   · **不写成可选**：视图里是 `settings.favoriteNotes.find(...)` 这种无判空调用，
     *     写成可选当场 TS2532/TS18048（实测 20 余处）；旧 settings 里它们本就是必填。
     *   · **元素用 `any` 不写形状**：这些结构（FavoriteNote / SavedSearch / SearchFeedback…）
     *     的权威定义在各自模块里，抄一份到 shim 会与真类型对不上（实测 TS2322 双向报），
     *     而 `any[]` 已足够让 `.filter((x) => x.hash)` 拿到上下文类型（不再 TS7006）。
     *   · 值必须走 host 的 `STATE_FIELDS`，否则 saveSettings 整表覆盖时静默丢。
     */
    savedPhrases: any[];
    /** 收藏的搜索式：`s.chips.filter((c) => …)` 要元素形状（`c.kind`/`c.value`），写成 `any` 会落 TS7006 */
    savedSearches: SavedSearch[];
    favoriteNotes: any[];
    searchHistory: any[];
    searchFeedback: any[];
    searchDupIgnored: any[];
    /** 排除文件夹（旧 settings.ts:1125 默认 `[".obsidian", ".trash", ".repo-dashboard"]`） */
    ignoreFolders: string[];
    /**
     * 跨文档重复 / 本文重复（M3-14）。`cross-doc.ts` 的 `CrossDocHost` 要求宿主 settings **至少有**
     * 「跨文档基准 + 忽略清单 + 两个开关」这几样属性；不写出来就是 TS2345（"no properties in common"）。
     * 元素仍是 `any`：这里只需要"存在该属性"，具体结构由 `core/cross-doc.ts` 自己收口。
     */
    crossDocBaselines?: any[];
    crossDocIgnored?: any[];
    docDupIgnored: any[];
    /**
     * 这四个**不能写可选**：`doc-dup-decor.ts:147` 直接 `return this.plugin.settings.docDupHighlight`
     * 当 boolean 返回、`152` 直接拿 `docDupMinLength` 比大小 —— 可选即 TS2322/TS18048/TS2345。
     * 旧 `settings.ts:1270-1294` 本来就是必填（默认 true / 20），照抄必填才是原语义。
     */
    docDupIgnoreLinks: boolean;
    docDupIgnoreHeadings: boolean;
    docDupHighlight: boolean;
    docDupHighlightMigrated: boolean;
    docDupMinLength: number;
    /** 近似重复阈值 / 近似片段最短长度（旧 settings.ts:1180-1181 → 0.92 / 40，都为可选） */
    fragNearThreshold?: number;
    fragNearMinLength?: number;
    /** 只对哪些扩展名做重复检测（旧 settings.ts:1124 默认 `["md"]`） */
    trackExtensions: string[];
    /**
     * 卡片工作台（M3-16）的 11 个字段，**必须写出真形状**：
     * 它们在 `(this.plugin.settings.cwPropertyTree ?? []).filter((n) => …)` 这种写法里被 `??` 兜底，
     * 索引签名给 any 时 `any ?? []` 仍是 any → 回调参数掉 TS7006（本批 8 处）。默认值抄 `settings.ts:1152-1173`。
     */
    cwFavorites: Array<{ kind: string; value: string }>;
    cwBoxes: CardBoxSettings[];
    cwFullNames: boolean;
    cwPreheatLinks: boolean;
    cwBatchClickOpen: boolean;
    cwPropertyTree: string[];
    cwHiddenSections: string[];
    cwCollapsed: string[];
    cwNavCollapsed: boolean;
    cwNavWidth: number;
    cwRepoOptimize: boolean;
    cwSearchHistory: string[];
    /**
     * 增量导出·暂存区（M3-17B）。`staging?.importantDates ?? []` 落在索引签名上就是 any，
     * 下游 `dates.forEach((d, i) => …)` 两个参数各掉一个 TS7006（本批 3 处）。
     * 用真类型 `StagingSettings`（可选，因为旧 settings 里本就是可选的）。
     */
    staging?: StagingSettings;
    /** 导出批次属性名（旧 `settings.exportBatchFieldName`，默认「文件导出批次」） */
    exportBatchFieldName?: string;
    /** 排版整理设置（M3-54）：`LinterManager` 每次调度都读 `cfg.enabled` / `cfg.autoMode` */
    linter?: LinterSettings;
    /** 动补设置（M3-54）：`onTrigger` 第一屏就读 `enabled`/`scopes`/抑制表 */
    completion?: CompletionSettings;
    /**
     * 正文划线样式三档（M3-55，旧 `settings.ts:431-435`）。**必须写出这三个属性的名字**：
     * `applyUnderlineStyle()` 的入参要求"至少有这些属性"，纯索引签名不算（TS2345，本批实测）。
     * 三键都是可选：旧 data.json 缺项时由 `normalizeUnderlineSettings` 兜默认。
     */
    underlineStyle?: "line" | "dashed" | "marker";
    underlineFontSize?: "small" | "normal" | "large";
    underlineClampRows?: 2 | 3 | 5;
    /**
     * 大纲自动收录开关（M3-80）。`core/normalize-transaction.ts` 的
     * `withCaptureFrozen(settings, …)` 入参形状是 `{ outlineCaptureEnabled?: boolean }` ——
     * **只有可选属性的目标是"弱类型"**，纯索引签名不算"有共同属性"（TS2559 实测），
     * 所以必须把键名写出来。旧默认 `true`（`settings.ts:1157`）。
     */
    outlineCaptureEnabled?: boolean;
    /**
     * 自动整理（M3-81）。旧 `settings.ts:1295` 是**必填**（默认 `{rules:[], numbering, maxMoves:200}`），
     * 这里也写必填：`ui/auto-organize-modal.ts` 的 `get cfg()` 无 `?.` 兜底。
     * 值由 host 的 STATE_FIELDS fallback 保证（不进桶就会在 saveSettings 后丢）。
     */
    autoOrganize: AutoOrganizeSettings;
    /**
     * 变更总览条的书签表（M3-85，旧 `settings.ts:399` 必填、默认 `{}`）。
     * 必须写出元素形状：`change-ruler.ts:1711` 是 `list.findIndex((b) => b.text === text)`，
     * 落在索引签名 any 上时回调参数 `b` 掉 TS7006（本批实测）。
     */
    changeRulerBookmarks: Record<string, { line: number; text: string }[]>;
    [key: string]: any;
  };
  /**
   * `saveSettings` 是 **async**（旧主类 `async saveSettings()`）：搬迁件写
   * `void this.plugin.saveSettings().then(() => this.render())`。标成 `void` 会让 `.then` 直接报错，
   * 也会诱导后来者把 host 的实现写成同步；host 那边因此也返回 Promise。
   */
  saveSettings(): Promise<void>;
  /**
   * 变更数据源（git / 快照后端）。本仓**没有实例**（后端子系统未搬），**但类型不能省、也不能写成可选**：
   *   · 写成索引签名 any → `src?.getAllEntries()` 返回值退化成 any，下游 `.map((e) => e.path)` 一串 TS7006（书架 2186 行）；
   *   · 写成 `changeSource?: ChangeSource`（可选）→ 面板 `get src(): ChangeSource | null` 的返回类型对不上，
   *     `undefined` 不能赋给 `ChangeSource | null`（TS2322）。
   * 所以**照旧主类的声明写 `ChangeSource | null`**，真值由 host 明确给 `null`（见 host.ts）。
   */
  changeSource: ChangeSource | null;
  /**
   * 导航折叠集合（M3-16）。**必须是"共享的一份 Set"**：旧主类在 `main.ts:183` 缓存成一个实例，
   * 多个卡片面板订阅同一份、谁折叠都广播给所有面板；每次调用返回新 Set 的话，A 面板的折叠永远传不到 B。
   *
   * 位置说明（M3-17B 修）：这三方法原本被误写进上面的 `settings` 对象类型里（缩进错了一层），
   * 靠 `[key: string]: any` 没报错 —— 但语义是错的（它们在**插件**上，不在 settings 上）。
   * 谁再往 `settings` 块里加方法，先看这里：方法属于插件，字段属于 settings。
   */
  sharedCollapsedSet(): Set<string>;
  /** 订阅折叠变化，返回退订函数（旧 `main.ts:192`） */
  onCollapsedChanged(cb: () => void): () => void;
  /** 广播折叠变化；单个订阅者抛错不影响其它面板（旧 `main.ts:200`） */
  emitCollapsedChanged(): void;
  /** 最近一次整理的记录（视图写它，"撤销整理"读它）。旧声明 `main.ts:296`，初值 null */
  lastOrganizeRecord: OrganizeRecord | null;
  /**
   * 整理期间的闸门（M3-81，旧 `main.ts:299` 附近）：重命名文件时不要再触发"自动编号"，
   * 否则整理台自己改名会连锁编号。旧代码 `plugin.suppressRenameRenumber = true` 前后包裹改写。
   */
  suppressRenameRenumber: boolean;
  /** 大纲领域词表（M3-81，旧 `main.ts:382`：`new DomainStore(adapter, storageDir)` + `load()`） */
  domains: DomainStore;
  /**
   * 摘录分流撤销栈（M3-80）。`undoLastRoute` 写 `const stack = plugin.refactorUndoStack ?? []`，
   * 落到索引签名上就是 `any[]`，栈顶 `rec` 变 any，`rec.targets.map((t) => t.path)` 的参数掉
   * TS7006（实测 1 处）。写出元素类型即可，元素形状来自已搬的 `core/refactor-transaction.ts`。
   */
  refactorUndoStack?: import("./core/refactor-transaction").RefactorRecord[];
  registerMarkdownPostProcessor(
    callback: (el: HTMLElement, ctx: MarkdownPostProcessorContext) => any,
  ): void;
  registerEvent(eventRef: any): void;
  /**
   * 待查片段的三个写入口（M3-13）。实现不在视图里、也不在旧 `settings.ts` 里，
   * 而在旧主类 `main.ts:1412/1574/1581` —— 属**宿主层重写**（照抄逻辑，只换拿依赖的方式）：
   * 抄进 `host.ts`，并把 `savedPhrases` 挂到 host 上（视图调的是 `plugin.addSavedPhrase`）。
   */
  addSavedPhrase(
    text: string,
    opts?: { sourcePath?: string; note?: string },
  ): Promise<{ ok: boolean; reason?: string; truncated?: boolean }>;
  removeSavedPhrase(id: string): Promise<void>;
  renameSavedPhrase(id: string, note: string): Promise<void>;
  hasSavedPhrase(text: string): boolean;
  /**
   * 两个"管理器"服务（M3-14）。**类型必须写真类，不能靠索引签名给 any**：
   * 视图里 `const idx = this.plugin.fragIndex; idx.all()` 在 any 上会把返回值一并变成 any，
   * 但 `this.sortFragGroups(idx.all())` 的形参是具体类型 → 拿回来的 `FragGroup[]` 又退成
   * `{locs: FragLoc[]}[]`，下游 `g.files` 当场 TS2339/TS2739（实测 6 处）。
   * 写成真类型后这些位置一次性对齐 —— 与 `changeSource` 那条教训同源：**该给形状的地方别留 any**。
   */
  docDup: DocDupManager;
  fragIndex: FragmentIndexManager;
  /**
   * 排版整理调度器（M3-54）：`linter.run(file)` 被命令调、`onEditorChange` / `onActiveLeafChange`
   * / `onModify` 被主类的三个事件钩子调（legacy `main.ts:724/733/2236`）。
   */
  linter: LinterManager;
  /** 智能自动补全（M3-54）：`EditorSuggest` 子类，必须由装配根 `registerEditorSuggest` 挂进插件生命周期 */
  completionSuggest: VaultCompletionSuggest;
  /**
   * 上一次排版整理的整篇原文快照（旧声明 `main.ts:308`）。
   * 规则会改正文，所以撤销只能存整篇而不能只存属性；初值 null。
   */
  lastLintUndo: LintUndoRecord | null;
  [key: string]: any;
}
