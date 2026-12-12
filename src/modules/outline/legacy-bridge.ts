// 搬迁件的插件桥（M2-2）
//
// 搬迁件里偶尔要点两样旧插件的东西：`plugin.settings`（读写自己的偏好）与
// `plugin.jumpToHeading(path, line)`（跳到某篇的第几行）。旧插件里这两样随手可得，
// 新架构里模块拿不到 app、也不许自己读 data.json —— 所以在这里开一个**显式**的窄口子：
//
//   · 设置：搬迁件眼里的 `settings.authorSummarySort` 这类旧键，映射到
//     `modules.outline.<新键>`；写入走 SettingsStore（未声明的键会直接抛错，这是故意的）。
//   · 跳转：走核心给的 navigate.openAt，模块自己不碰 workspace/editor。
//
// 桥只允许出现在视图注册处，搬迁件本身不许 import 这里 —— 它只认构造器第二个参数。

import type { SettingItem } from "../../core/settings/types.ts";
import { PLUGIN_ID } from "../../core/identity.ts";

/** 旧键（03 settings.ts 里的字段名）→ 新键（modules.outline.<key>） */
export const LEGACY_SETTING_KEYS: Readonly<Record<string, string>> = {
  authorSummarySort: "author-summary-sort",
  authorSummaryOnlyCo: "author-summary-only-co",
  authorSummaryOnlyFav: "author-summary-only-fav",
  authorSummaryGroup: "author-summary-group",
  wordCountMode: "word-count-mode",
  bookEntryGroupMode: "book-entry-group-mode",
  bookEntryScope: "book-entry-scope",
  // 收藏面板（M2-5）：三个显示口径 + 收藏库的两个备份开关
  bookmarkNoteDisplay: "bookmark-note-display",
  bookmarkTitleFormat: "bookmark-title-format",
  sectionWordLimit: "section-word-limit",
  bookmarkBackupEnabled: "bookmark-backup-enabled",
  bookmarkBackupPath: "bookmark-backup-path",
  // 书籍大纲（M2-7）：两个开关 + 书名/合集靠哪个属性识别
  folderOutlineRecursive: "folder-outline-recursive",
  folderOutlineContinuous: "folder-outline-continuous",
  bookCategoryProperty: "book-category-property",
  bookCollectionProperty: "book-collection-property",
  // 看板与体检（M2-8）
  similarityThreshold: "similarity-threshold",
};

/**
 * 头卡折叠态走**界面状态**桶，不走设置：它不算用户偏好，只是"上次收没收起来"。
 * 旧插件塞在 settings.headCollapsed 里；新世界放 `state.outline.head-collapsed`。
 */
export const HEAD_COLLAPSED_KEY = "head-collapsed";

/**
 * 短书籍视图的分组折叠记忆：旧插件存成 `settings.bookEntryCollapsedGroups` 数组。
 * 设置框架没有"数组"这种控件（只有开关/文本/数字/滑杆/下拉/颜色/按钮），
 * 而它本质是"上次收了哪几组"——同样属于界面状态，落 `state.outline.book-entry-collapsed-groups`。
 */
export const BOOK_ENTRY_COLLAPSED_KEY = "book-entry-collapsed-groups";

/**
 * 看板的卡片顺序（旧 `settings.boardCardOrder`，是用户拖出来的卡片顺序）。
 * 同属"上次摆成什么样"，落 `state.outline.board-card-order`。
 */
export const BOARD_CARD_ORDER_KEY = "board-card-order";

/** 旧 `plugin.app` 上搬迁件真正碰到的部分：只读两个 adapter 方法，别的一概不给 */
export interface LegacyVaultAdapter {
  exists(path: string): Promise<boolean>;
  read(path: string): Promise<string>;
}

/**
 * 只读 App 门面（M2-10）。
 *
 * 由来：03 的体检子系统签名是 `collectHealthSources(plugin.app, ...)` —— 无 `?.` 的硬调用，
 * 且内部要 vault.getMarkdownFiles / metadataCache.getFileCache / cachedRead 这些面。
 * 搬迁件不许改，所以只能由装配根造一个**只读门面**递进去：它手里是真 App，
 * 但对外只暴露白名单里的读取能力，写能力（create/modify/rename/delete）一个都不给。
 */
export interface LegacyAppPort {
  readonly vault: {
    readonly configDir: string;
    readonly adapter: LegacyVaultAdapter;
    getMarkdownFiles(): unknown[];
    getFiles(): unknown[];
    getAbstractFileByPath(path: string): unknown;
    cachedRead(file: unknown): Promise<string>;
    read(file: unknown): Promise<string>;
    on?(...args: unknown[]): unknown;
  };
  readonly metadataCache: {
    getFileCache(file: unknown): unknown;
    getFirstLinkpathDest(link: string, source: string): unknown;
    readonly resolvedLinks: unknown;
    readonly unresolvedLinks: unknown;
    on?(...args: unknown[]): unknown;
  };
  readonly workspace: { getActiveFile(): unknown };
}

export interface LegacyBridgeDeps {
  get<T>(key: string): T;
  set(key: string, value: unknown): Promise<void>;
  openAt(path: string, line?: number): Promise<void>;
  getState<T>(key: string, fallback: T): T;
  setState(key: string, value: unknown): Promise<void>;
  /** 搬迁件要的 03 服务：由装配根造好注入，桥只转手 */
  readonly services?: {
    readonly headingIndex?: unknown;
    readonly bookEntryIgnores?: unknown;
    readonly bookmarkStore?: unknown;
    readonly folderBookStore?: unknown;
  };
  readonly adapter?: LegacyVaultAdapter;
  /** 只读 App 门面：只有体检子系统这种"签名写死 app"的地方要 */
  readonly appPort?: LegacyAppPort;
  /** 按旧视图 id 打开另一个视图；由核心 navigate.openView 提供 */
  readonly openView?: (viewId: string, opts?: { tab?: string }) => Promise<void>;
}

export interface LegacyBridge {
  /** 搬迁件读写的那个"设置对象"，键名仍是旧的（含 headCollapsed / bookEntryCollapsedGroups） */
  readonly settings: Record<string, unknown>;
  /** 搬迁件问 plugin.manifest.id 时拿到的是新插件 id */
  readonly manifest: { readonly id: string };
  /** 搬迁件问 plugin.app.vault.adapter 时拿到的是窄口子；体检要的那套读取面走 appPort */
  readonly app?: LegacyAppPort;
  readonly headingIndex?: unknown;
  readonly bookEntryIgnores?: unknown;
  /** 收藏库：收藏面板的构造器直接把它存成 this.store，必须真有 */
  readonly bookmarkStore?: unknown;
  /** 书库：书籍大纲视图直接读 plugin.folderBookStore */
  readonly folderBookStore?: unknown;
  /** 开另一个视图（旧 activateViewByType） */
  readonly activateViewByType?: (viewId: string) => Promise<void>;
  /** 开「链接体检」并落在指定页签（旧 activateLinkCheckupView） */
  readonly activateLinkCheckupView?: (tab: string) => Promise<void>;
  saveSettings(): Promise<void>;
  jumpToHeading(path: string, line: number): Promise<void>;
}

/**
 * 造一个桥。
 *
 * 写入是"先记账再落盘"：搬迁件常常连写四个字段才调一次 saveSettings，
 * 逐个落盘会连写四遍 data.json。这里把写入串成一条链，saveSettings 只是等这条链走完。
 */
export function createLegacyBridge(deps: LegacyBridgeDeps): LegacyBridge {
  let pending: Promise<void> = Promise.resolve();
  const settings: Record<string, unknown> = {};

  for (const [legacyKey, key] of Object.entries(LEGACY_SETTING_KEYS)) {
    Object.defineProperty(settings, legacyKey, {
      enumerable: true,
      configurable: false,
      get: () => deps.get(key),
      set: (value: unknown) => {
        pending = pending.then(() => deps.set(key, value)).catch(() => undefined);
      },
    });
  }

  // header-card 会整块读、整块写 settings.headCollapsed（{key: boolean} 映射）
  Object.defineProperty(settings, "headCollapsed", {
    enumerable: true,
    configurable: false,
    get: () => deps.getState<Record<string, boolean>>(HEAD_COLLAPSED_KEY, {}),
    set: (value: unknown) => {
      const next = value && typeof value === "object" ? (value as Record<string, boolean>) : {};
      pending = pending.then(() => deps.setState(HEAD_COLLAPSED_KEY, next)).catch(() => undefined);
    },
  });

  // 短书籍：整块读、整块写 settings.bookEntryCollapsedGroups（组键数组）
  Object.defineProperty(settings, "bookEntryCollapsedGroups", {
    enumerable: true,
    configurable: false,
    get: () => deps.getState<string[]>(BOOK_ENTRY_COLLAPSED_KEY, []),
    set: (value: unknown) => {
      const next = Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
      pending = pending.then(() => deps.setState(BOOK_ENTRY_COLLAPSED_KEY, next)).catch(() => undefined);
    },
  });

  // 看板：整块读、整块写 settings.boardCardOrder（卡片键数组）
  Object.defineProperty(settings, "boardCardOrder", {
    enumerable: true,
    configurable: false,
    get: () => deps.getState<string[]>(BOARD_CARD_ORDER_KEY, []),
    set: (value: unknown) => {
      const next = Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
      pending = pending.then(() => deps.setState(BOARD_CARD_ORDER_KEY, next)).catch(() => undefined);
    },
  });

  const services = deps.services ?? {};
  return {
    settings,
    manifest: { id: PLUGIN_ID },
    ...(services.headingIndex !== undefined ? { headingIndex: services.headingIndex } : {}),
    ...(services.bookEntryIgnores !== undefined ? { bookEntryIgnores: services.bookEntryIgnores } : {}),
    ...(services.bookmarkStore !== undefined ? { bookmarkStore: services.bookmarkStore } : {}),
    ...(services.folderBookStore !== undefined ? { folderBookStore: services.folderBookStore } : {}),
    // app：优先给装配根造的只读门面（体检要整套读取面）；只给 adapter 的老路径保留兜底
    ...(deps.appPort
      ? { app: deps.appPort }
      : deps.adapter
        ? { app: { vault: { configDir: ".obsidian", adapter: deps.adapter }, metadataCache: {}, workspace: {} } as unknown as LegacyAppPort }
        : {}),
    ...(deps.openView
      ? {
          activateViewByType: (viewId: string) => deps.openView!(viewId),
          activateLinkCheckupView: (tab: string) => deps.openView!("link-checkup-view", { tab }),
        }
      : {}),
    saveSettings: () => pending,
    jumpToHeading: (path, line) => deps.openAt(path, line),
  };
}

/** 大纲模块的设置区：只声明搬迁件真的会读写的键，键名与新口径一一对应 */
export function outlineSettingsItems(): SettingItem[] {
  return [
    {
      kind: "dropdown",
      key: LEGACY_SETTING_KEYS.wordCountMode!,
      label: "字数口径",
      desc: "中文按字算，还是英文按词算。",
      group: "通用",
      default: "chinese",
      options: [
        { value: "chinese", label: "中文（按字）" },
        { value: "english", label: "英文（按词）" },
      ],
    },
    {
      kind: "dropdown",
      key: LEGACY_SETTING_KEYS.authorSummarySort!,
      label: "作者汇总 · 排序",
      desc: "按作者名，还是按篇数。",
      group: "作者汇总",
      default: "name",
      options: [
        { value: "name", label: "按作者名" },
        { value: "count", label: "按篇数" },
      ],
    },
    {
      kind: "dropdown",
      key: LEGACY_SETTING_KEYS.authorSummaryGroup!,
      label: "作者汇总 · 分组",
      desc: "重开视图时恢复到这一维度。",
      group: "作者汇总",
      default: "author",
      options: [
        { value: "author", label: "按作者" },
        { value: "domain", label: "按领域" },
        { value: "date", label: "按时间" },
      ],
    },
    {
      kind: "toggle",
      key: LEGACY_SETTING_KEYS.authorSummaryOnlyCo!,
      label: "作者汇总 · 只看合著",
      group: "作者汇总",
      default: false,
    },
    {
      kind: "toggle",
      key: LEGACY_SETTING_KEYS.authorSummaryOnlyFav!,
      label: "作者汇总 · 只看收藏",
      group: "作者汇总",
      default: false,
    },
    {
      kind: "dropdown",
      key: LEGACY_SETTING_KEYS.bookEntryGroupMode!,
      label: "短书籍 · 分组",
      desc: "按所在文档分组，还是按收录日期分组。",
      group: "短书籍",
      default: "doc",
      options: [
        { value: "doc", label: "按文档" },
        { value: "date", label: "按收录日期" },
      ],
    },
    {
      kind: "dropdown",
      key: LEGACY_SETTING_KEYS.bookEntryScope!,
      label: "短书籍 · 收录范围",
      desc: "只看已确认的书籍，还是把待复核的也算进来。",
      group: "短书籍",
      default: "books",
      options: [
        { value: "books", label: "书籍（不含待复核）" },
        { value: "marked", label: "只含已确认" },
        { value: "everything", label: "全部（含待复核）" },
      ],
    },
    {
      kind: "dropdown",
      key: LEGACY_SETTING_KEYS.bookmarkNoteDisplay!,
      label: "收藏 · 笔记显示",
      desc: "收藏下面附的笔记，显示成什么程度。",
      group: "大纲收藏",
      default: "icon",
      options: [
        { value: "hidden", label: "不显示" },
        { value: "icon", label: "只显示图标" },
        { value: "first-line", label: "只显示首行" },
        { value: "full", label: "全文" },
      ],
    },
    {
      kind: "dropdown",
      key: LEGACY_SETTING_KEYS.bookmarkTitleFormat!,
      label: "收藏 · 标题格式",
      desc: "只看标题本身，还是带上它所属的文档名。",
      group: "大纲收藏",
      default: "heading",
      options: [
        { value: "heading", label: "仅标题" },
        { value: "doc-heading", label: "文档名 › 标题" },
      ],
    },
    {
      kind: "number",
      key: LEGACY_SETTING_KEYS.sectionWordLimit!,
      label: "收藏 · 章节字数上限",
      desc: "超过这个字数在收藏行上标提醒；也是全库口径的超长阈值。",
      group: "大纲收藏",
      default: 7000,
      min: 0,
      step: 100,
    },
    {
      kind: "toggle",
      key: LEGACY_SETTING_KEYS.bookmarkBackupEnabled!,
      label: "收藏 · 备份成 md",
      desc: "把收藏同步成仓库里的一份 Markdown，核心 JSON 丢了还能捞回来。",
      group: "大纲收藏",
      default: true,
    },
    {
      kind: "text",
      key: LEGACY_SETTING_KEYS.bookmarkBackupPath!,
      label: "收藏 · 备份路径",
      desc: "仓库相对路径。别放进插件目录 —— 那样和核心数据同生共死。",
      group: "大纲收藏",
      default: "大纲收藏备份.md",
      placeholder: "大纲收藏备份.md",
    },
    {
      kind: "text",
      key: LEGACY_SETTING_KEYS.bookCategoryProperty!,
      label: "书籍 · 分类属性",
      desc: "frontmatter 里哪个属性写着这本书的类别。",
      group: "书籍大纲",
      default: "书籍",
      placeholder: "书籍",
    },
    {
      kind: "text",
      key: LEGACY_SETTING_KEYS.bookCollectionProperty!,
      label: "书籍 · 合集属性",
      desc: "frontmatter 里哪个属性写着它属于哪个合集。",
      group: "书籍大纲",
      default: "合集",
      placeholder: "合集",
    },
    {
      kind: "toggle",
      key: LEGACY_SETTING_KEYS.folderOutlineRecursive!,
      label: "书籍大纲 · 递归子文件夹",
      desc: "把子文件夹里的书也算进这本书。",
      group: "书籍大纲",
      default: false,
    },
    {
      kind: "toggle",
      key: LEGACY_SETTING_KEYS.folderOutlineContinuous!,
      label: "书籍大纲 · 续读模式",
      desc: "按全书顺序连续编号与滚动，适合通读长篇。",
      group: "书籍大纲",
      default: false,
    },
    {
      kind: "slider",
      key: LEGACY_SETTING_KEYS.similarityThreshold!,
      label: "相似标题 · 阈值",
      desc: "看板与重复检测用同一条线；调高只会更严。",
      group: "重复与体检",
      default: 0.85,
      min: 0.5,
      max: 1,
      step: 0.01,
      format: (v) => `${Math.round(v * 100)}%`,
    },
  ];
}
