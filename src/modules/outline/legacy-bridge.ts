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
import type { IgnoredHeading } from "./ports/03/types.ts";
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
  // 重复大纲 / 任务板（M2-11）：对比时是否忽略空白、合并后怎么处理源段落
  flatIgnoreWhitespace: "flat-ignore-whitespace",
  mergeWriteBack: "merge-write-back",
  // 编辑器内装饰（M3-53）：五个 CM6 扩展的开关/口径。原先是"搬了代码没搬设置"，
  // 扩展里 `plugin?.settings?.xxx` 全部读到 undefined → 一律走关闭分支（等于装了个哑巴）。
  sectionScorePanel: "section-score-panel",
  sectionScoreInline: "section-score-inline",
  headingCountEnabled: "heading-count-enabled",
  headingCountShowRemaining: "heading-count-show-remaining",
  headingCountLevelBadge: "heading-count-level-badge",
  bookmarksEnabled: "bookmarks-enabled",
  bookmarkShowMarks: "bookmark-show-marks",
  bookmarkMarkMode: "bookmark-mark-mode",
  bookmarkMarkStyle: "bookmark-mark-style",
  bookmarkMarkStrength: "bookmark-mark-strength",
  duplicateShowMarks: "duplicate-show-marks",
  duplicateMarkMode: "duplicate-mark-mode",
  duplicateMarkStrength: "duplicate-mark-strength",
  duplicateMarkMaxLevel: "duplicate-mark-max-level",
  // 文档内批量替换（P4-4）：默认排除 / 整行保护项，设置页可改，打开替换弹窗时预填
  replaceExclusions: "replace-exclusions",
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

/**
 * 被忽略的标题清单（旧 `settings.ignoredTitles` + `settings.ignoredHeadings` 两套并存）。
 *
 * 旧插件是双写：`ignoredTitles`（string[]，老版本兼容）与 `ignoredHeadings`（对象数组，
 * 带原题/路径/时间戳）。两套同时写、靠"后者是真相"维持一致。这里**合成一处**：
 * 只存对象数组到 `state.outline.ignored-headings`，`ignoredTitles` 变成它派生出来的只读视图。
 *
 * 为什么进状态桶而不是设置桶：它是用户资产（点出来的结果），不是可调选项；
 * 设置框架也只有开关/文本/数字/滑杆/下拉/颜色/按钮，没有数组控件。
 */
export const IGNORED_HEADINGS_KEY = "ignored-headings";

/** 旧 `plugin.app` 上搬迁件真正碰到的部分：只读两个 adapter 方法，别的一概不给 */
export interface LegacyVaultAdapter {
  exists(path: string): Promise<boolean>;
  read(path: string): Promise<string>;
}

/**
 * 合并子系统要的那套 ragged adapter（M2-11）。
 *
 * 与上面那个**故意**分开：短书籍/看板只该拿到 exists+read，合并要写合并结果、
 * 写任务表、写备份，躲不掉。两个接口指向同一个真 adapter，但类型上各拿各的面。
 */
export interface LegacyVaultAdapterFull extends LegacyVaultAdapter {
  write(path: string, data: string): Promise<void>;
  mkdir(path: string): Promise<void>;
  remove(path: string): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  list(path: string): Promise<{ files: string[]; folders: string[] }>;
}

/**
 * App 门面（M2-10 只读 → M2-11 加写面）。
 *
 * 由来：03 的体检子系统签名是 `collectHealthSources(plugin.app, ...)`、合并子系统是
 * `new MergeExporter(plugin)`（构造器第一句就 `plugin.app.vault`）—— 都是无 `?.` 的硬调用，
 * 搬迁件不许改，所以由装配根造门面递进去。
 *
 * M2-11 起加了写面（create / modify / trash / 全量 adapter / getLeaf）：
 * **合并本身就是写笔记**，这是功能成立的硬前提，不是顺手放水。
 * 门面之外仍然拿不到 App 本身。
 */
export interface LegacyAppPort {
  readonly vault: {
    readonly configDir: string;
    readonly adapter: LegacyVaultAdapterFull;
    getMarkdownFiles(): unknown[];
    getFiles(): unknown[];
    getAbstractFileByPath(path: string): unknown;
    cachedRead(file: unknown): Promise<string>;
    read(file: unknown): Promise<string>;
    create(path: string, data: string): Promise<unknown>;
    modify(file: unknown, data: string): Promise<void>;
    trash(file: unknown, system?: boolean): Promise<void>;
    on?(...args: unknown[]): unknown;
  };
  readonly metadataCache: {
    getFileCache(file: unknown): unknown;
    getFirstLinkpathDest(link: string, source: string): unknown;
    readonly resolvedLinks: unknown;
    readonly unresolvedLinks: unknown;
    on?(...args: unknown[]): unknown;
  };
  readonly workspace: {
    getActiveFile(): unknown;
    getLeaf(newLeaf?: boolean | "tab" | "split"): unknown;
    getActiveViewOfType(type: unknown): unknown;
    readonly activeEditor?: unknown;
    getLeavesOfType?(type: string): unknown[];
  };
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
    readonly wordIndex?: unknown;
    readonly bookEntryIgnores?: unknown;
    readonly bookmarkStore?: unknown;
    readonly folderBookStore?: unknown;
  };
  readonly adapter?: LegacyVaultAdapter;
  /** 只读 App 门面：只有体检子系统这种"签名写死 app"的地方要 */
  readonly appPort?: LegacyAppPort;
  /** 按旧视图 id 打开另一个视图；由核心 navigate.openView 提供 */
  readonly openView?: (viewId: string, opts?: { tab?: string }) => Promise<void>;
  /** 大纲收藏 JSON 备份回导（2026-12-27）：文件选择与定位模态由装配根/模块壳打开 */
  readonly openBookmarkImportJson?: () => void;
  /** 弹一条提示（legacy 里是 `new Notice`）；桥不 import obsidian，由装配根注入 */
  readonly notice?: (msg: string) => void;
  /** 忽略清单变化后同步给标题索引（`headingIndex.setIgnoredTitlesFromHeadings`） */
  readonly syncIgnored?: (headings: IgnoredHeading[]) => void;
  /**
   * 书签行菜单的真实现（M3-59，由装配根在 `bookmark-line-menu.ts` 之上包好）。
   * 不传时退回"跳走 + 开收藏视图"的降级实现。
   */
  readonly bookmarkLineMenu?: (
    filePath: string,
    line: number,
    x: number,
    y: number,
    coreTitleHint?: string,
  ) => void;
}

export interface LegacyBridge {
  /** 搬迁件读写的那个"设置对象"，键名仍是旧的（含 headCollapsed / bookEntryCollapsedGroups） */
  readonly settings: Record<string, unknown>;
  /** 搬迁件问 plugin.manifest.id 时拿到的是新插件 id */
  readonly manifest: { readonly id: string };
  /** 搬迁件问 plugin.app.vault.adapter 时拿到的是窄口子；体检要的那套读取面走 appPort */
  readonly app?: LegacyAppPort;
  readonly headingIndex?: unknown;
  /** 全库字数索引：大纲看板「全库字数概览」卡读 plugin.wordIndex */
  readonly wordIndex?: unknown;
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
  /** 忽略/取消忽略某标题（M3-58）：只动忽略清单，不碰笔记正文；由装配根注入 notice/syncIgnored */
  ignoreHeading?(info: { coreTitle: string; original: string; filePath: string }): Promise<void>;
  unignoreHeading?(coreTitle: string): Promise<void>;
  /** 文档内「重复大纲」角标的动作面板（M3-58）：实现由装配根挂上，桥只保留软调用位 */
  openDuplicateLineMenu?(filePath: string, line: number, x: number, y: number): void;
  jumpToHeading(path: string, line: number): Promise<void>;
  /**
   * 编辑器里点书签标记/右键标题时的菜单（M3-53）。
   *
   * legacy 版本是 `Menu` + 移动文件夹 / 重命名标题（保持收藏）/ 别名 / 跳转 / 删除 / 复制链接
   * 一大串（`appendBookmarkMenuItems` 40+ 行 + `BookmarkFolderPicker` 模态）。
   * 那套属于 A3 模态批，本批按「有据降级」只开收藏视图并说明——比"点了没反应"诚实，
   * 也比假装菜单能用安全（重命名标题会改用户笔记）。
   */
  openBookmarkLineMenu?: (
    filePath: string,
    line: number,
    x: number,
    y: number,
    coreTitleHint?: string,
  ) => void;
  /** 收藏视图更多菜单：从 JSON 备份回导大纲收藏；未注入时菜单不显示该项 */
  openBookmarkImportJson?: () => void;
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

  /**
   * 忽略清单：一个**稳定引用**的数组。
   *
   * 搬迁件的写法是 `settings.ignoredHeadings.push(entry)` —— 就地改数组、不改引用，
   * 所以每次 get 都返回新数组的话，push 会改到副本上、当场丢失。
   * 这里让 get 永远返回同一个数组，saveSettings 时才落盘。
   */
  const ignoredHeadings = sanitizeIgnoredHeadings(deps.getState<unknown>(IGNORED_HEADINGS_KEY, []));
  let ignoredDirty = false;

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

  // 忽略清单（M2-11）：对象数组是真相，字符串数组是它的派生视图。
  // 旧插件两套都写、谁后写谁算；这里只认对象数组，`ignoredTitles` 的赋值直接丢掉，
  // 免得"派生视图"和"真相"打架。
  Object.defineProperty(settings, "ignoredHeadings", {
    enumerable: true,
    configurable: false,
    get: () => {
      ignoredDirty = true;
      return ignoredHeadings;
    },
    set: (value: unknown) => {
      const next = sanitizeIgnoredHeadings(value);
      ignoredHeadings.splice(0, ignoredHeadings.length, ...next);
      ignoredDirty = true;
    },
  });

  Object.defineProperty(settings, "ignoredTitles", {
    enumerable: true,
    configurable: false,
    get: () => ignoredHeadings.map((h) => h.coreTitle),
    set: () => {
      // 派生视图，不接受赋值：写它等于制造第二处真相
    },
  });

  const services = deps.services ?? {};
  /**
   * 落盘忽略清单。`ignoredDirty` 一旦置位就说明"真相变了"，
   * 不论是从 saveSettings 还是 ignoreHeading 进来，都只写一次、都等同一条链。
   */
  const commitIgnored = (): Promise<void> => {
    if (ignoredDirty) {
      ignoredDirty = false;
      const snapshot = ignoredHeadings.map((h) => ({ ...h }));
      pending = pending.then(() => deps.setState(IGNORED_HEADINGS_KEY, snapshot)).catch(() => undefined);
    }
    return pending;
  };
  return {
    settings,
    manifest: { id: PLUGIN_ID },
    ...(services.headingIndex !== undefined ? { headingIndex: services.headingIndex } : {}),
    ...(services.wordIndex !== undefined ? { wordIndex: services.wordIndex } : {}),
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
    saveSettings: () => commitIgnored(),
    ...(deps.openBookmarkImportJson ? { openBookmarkImportJson: deps.openBookmarkImportJson } : {}),
    // 忽略清单：legacy 会同时写 ignoredTitles（派生）+ ignoredHeadings（真相）+ headingIndex +
    // highlighter.invalidate()。这里只认真相那份，派生那份由上面只读 getter 提供，
    // 高亮器没有等价物（装饰重画由装配根在 ignore 之后调 refresh）——见 openDuplicateLineMenu 调用处。
    ignoreHeading: async (info) => {
      const core = info.coreTitle;
      if (ignoredHeadings.some((h) => h.coreTitle === core)) {
        deps.notice?.("此标题已经被忽略了。");
        return;
      }
      ignoredHeadings.push({
        target: core,
        original: info.original,
        coreTitle: core,
        filePath: info.filePath,
        scope: "global",
        ignoredAt: Date.now(),
      });
      ignoredDirty = true;
      deps.syncIgnored?.(ignoredHeadings);
      await commitIgnored();
      deps.notice?.(`已忽略标题：「${info.original}」`);
    },
    unignoreHeading: async (coreTitle) => {
      const at = ignoredHeadings.findIndex((h) => h.coreTitle === coreTitle);
      if (at >= 0) ignoredHeadings.splice(at, 1);
      ignoredDirty = true;
      deps.syncIgnored?.(ignoredHeadings);
      await commitIgnored();
      deps.notice?.("已取消忽略标题");
    },
    jumpToHeading: (path, line) => deps.openAt(path, line),
    // 书签行菜单：有真实现就用真实现（M3-59）；否则留降级（见接口注释）
    ...(deps.bookmarkLineMenu
      ? { openBookmarkLineMenu: deps.bookmarkLineMenu }
      : deps.openView
        ? {
            openBookmarkLineMenu: (
              filePath: string,
              line: number,
              _x: number,
              _y: number,
              coreTitleHint?: string,
            ) => {
              void deps.openAt(filePath, line).catch(() => undefined);
              void deps.openView!("heading-bookmarks-view").catch(() => undefined);
              // Notice 在 core 的类型里不保证有；用 console 级别的一条日志代替弹窗，
              // 免得"点标记先跳走再弹两条提示"打断阅读。
              console.warn(
                `[bookmark] 书签菜单（移动/改名/别名/删除）未接，已定位到 ${filePath}:${line}${
                  coreTitleHint ? `（${coreTitleHint}）` : ""
                }；请在「大纲收藏」视图操作`,
              );
            },
          }
        : {}),
  };
}

/** 把磁盘/状态里的任意东西净化成合法的忽略清单（坏条目丢掉，不整份作废） */
export function sanitizeIgnoredHeadings(value: unknown): IgnoredHeading[] {
  if (!Array.isArray(value)) return [];
  const out: IgnoredHeading[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== "object") continue;
    const item = raw as Partial<IgnoredHeading>;
    const coreTitle = typeof item.coreTitle === "string" ? item.coreTitle : "";
    if (!coreTitle) continue;
    out.push({
      target: typeof item.target === "string" ? item.target : coreTitle,
      original: typeof item.original === "string" ? item.original : coreTitle,
      coreTitle,
      filePath: typeof item.filePath === "string" ? item.filePath : "",
      scope: item.scope === "file" ? "file" : "global",
      ignoredAt: typeof item.ignoredAt === "number" ? item.ignoredAt : 0,
    });
  }
  return out;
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
    {
      kind: "toggle",
      key: LEGACY_SETTING_KEYS.flatIgnoreWhitespace!,
      label: "内容对比 · 忽略空白",
      desc: "开着时，只差空格/缩进的段落不算改动。",
      group: "重复与合并",
      default: false,
    },
    {
      kind: "dropdown",
      key: LEGACY_SETTING_KEYS.mergeWriteBack!,
      label: "合并后 · 源段落怎么处理",
      desc: "合并总是新建一个文件；这里定源文档里的旧段落留不改、换成链接，还是删掉（会先备份）。",
      group: "重复与合并",
      default: "none",
      options: [
        { value: "none", label: "只新建，源稿不动" },
        { value: "link", label: "源段落换成合并文件链接" },
        { value: "delete", label: "删除源段落（先备份）" },
      ],
    },
    // ---- 编辑器内装饰（M3-53）----
    // 默认值照 legacy settings.ts 的 DEFAULT_SETTINGS（headingCountLevelBadge 默认 "hidden"
    // 而非注释里写的 "hover"——以代码为准）。
    {
      kind: "toggle",
      key: LEGACY_SETTING_KEYS.headingCountEnabled!,
      label: "标题行 · 字数小签",
      desc: "每个标题行末尾显示「本级/全级」字数；文档超过 40 万字自动不显示。",
      group: "编辑器装饰",
      default: true,
    },
    {
      kind: "toggle",
      key: LEGACY_SETTING_KEYS.headingCountShowRemaining!,
      label: "标题行 · 悬停显示剩余",
      desc: "鼠标移到标题行上，另浮出「本节之后还剩多少字」。",
      group: "编辑器装饰",
      default: false,
    },
    {
      kind: "dropdown",
      key: LEGACY_SETTING_KEYS.headingCountLevelBadge!,
      label: "标题行 · 等级徽标",
      desc: "H1/H2 小标：常显、悬停显示，或完全隐藏。",
      group: "编辑器装饰",
      default: "hidden",
      options: [
        { value: "always", label: "常显" },
        { value: "hover", label: "悬停显示" },
        { value: "hidden", label: "隐藏" },
      ],
    },
    {
      kind: "toggle",
      key: LEGACY_SETTING_KEYS.sectionScorePanel!,
      label: "章节评分 · 侧栏面板",
      desc: "在编辑区右侧挂一条当前文档的章节给分带（关掉只剩行内徽标）。",
      group: "编辑器装饰",
      default: true,
    },
    {
      kind: "toggle",
      key: LEGACY_SETTING_KEYS.sectionScoreInline!,
      label: "标题行 · 章节评分",
      desc: "按长短/密度给章节一个档位徽标（复用同一套字数扫描）。",
      group: "编辑器装饰",
      default: false,
    },
    {
      kind: "toggle",
      key: LEGACY_SETTING_KEYS.bookmarksEnabled!,
      label: "书签 · 启用",
      desc: "关掉后编辑器不再标收藏的标题，收藏视图也以只读为主。",
      group: "编辑器装饰",
      default: true,
    },
    {
      kind: "toggle",
      key: LEGACY_SETTING_KEYS.bookmarkShowMarks!,
      label: "书签 · 编辑器内显示标记",
      desc: "在收藏过的标题行上画标记（形状由下面的「样式」决定）。",
      group: "编辑器装饰",
      default: true,
    },
    {
      kind: "dropdown",
      key: LEGACY_SETTING_KEYS.bookmarkMarkMode!,
      label: "书签 · 显示时机",
      group: "编辑器装饰",
      default: "always",
      options: [
        { value: "always", label: "常显" },
        { value: "hover", label: "悬停显示" },
      ],
    },
    {
      kind: "dropdown",
      key: LEGACY_SETTING_KEYS.bookmarkMarkStyle!,
      label: "书签 · 标记样式",
      desc: "四种笔触：细分线 / 经典 / 荧光 / 双线。",
      group: "编辑器装饰",
      default: "refined",
      options: [
        { value: "refined", label: "细分线" },
        { value: "classic", label: "经典" },
        { value: "highlight", label: "荧光" },
        { value: "double", label: "双线" },
      ],
    },
    {
      kind: "dropdown",
      key: LEGACY_SETTING_KEYS.bookmarkMarkStrength!,
      label: "书签 · 标记浓度",
      group: "编辑器装饰",
      default: "normal",
      options: [
        { value: "subtle", label: "淡" },
        { value: "normal", label: "标准" },
        { value: "strong", label: "浓" },
      ],
    },
    {
      kind: "toggle",
      key: LEGACY_SETTING_KEYS.duplicateShowMarks!,
      label: "重复标题 · 编辑器内标出",
      desc: "把重复的标题在正文里标出来（波形/底色），点角标看重复面。",
      group: "编辑器装饰",
      default: true,
    },
    {
      kind: "dropdown",
      key: LEGACY_SETTING_KEYS.duplicateMarkMode!,
      label: "重复标题 · 显示时机",
      group: "编辑器装饰",
      default: "always",
      options: [
        { value: "always", label: "常显" },
        { value: "hover", label: "悬停显示" },
      ],
    },
    {
      kind: "dropdown",
      key: LEGACY_SETTING_KEYS.duplicateMarkStrength!,
      label: "重复标题 · 标记浓度",
      group: "编辑器装饰",
      default: "normal",
      options: [
        { value: "subtle", label: "淡" },
        { value: "normal", label: "标准" },
        { value: "strong", label: "浓" },
      ],
    },
    {
      kind: "number",
      key: LEGACY_SETTING_KEYS.duplicateMarkMaxLevel!,
      label: "重复标题 · 最深到几级",
      desc: "只标 H1–H<N>；更深的标题不参与重复标记。",
      group: "编辑器装饰",
      default: 6,
      min: 1,
      step: 1,
    },
    {
      kind: "textarea",
      key: LEGACY_SETTING_KEYS.replaceExclusions!,
      label: "批量替换 · 默认排除（保护）",
      desc: "每行一条，打开「文档内批量替换」时自动预填：普通项 = 命中后紧接这些字符就跳过；`line:` 开头 = 整行保护（如高亮块 / 锚点）。留空恢复默认保护。",
      group: "文档工具",
      default: "!\nline:> [!highlight\nline:%%ht:",
      placeholder: "!\nline:> [!highlight\nline:%%ht:",
    },
  ];
}
