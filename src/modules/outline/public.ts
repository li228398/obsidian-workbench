// 大纲与质量模块 · 对外面（别的模块只许 import 这个文件；main 也从这里取服务工厂）
//
// 铁律：App 只在装配根手里。模块内部看不见 App，main 也只能从这里拿到"造好的服务"，
// 拿不到 App 本身 —— 这样搬迁件那句 `plugin.app.vault...` 才有唯一的收口处。

import type { App, MarkdownView, PluginManifest } from "obsidian";
import { HeadingIndex } from "./ports/03/heading-index.ts";
import { BookEntryIgnoreStore } from "./ports/03/book-entry-ignores.ts";
import { BookmarkStore } from "./ports/03/bookmark-store.ts";
import { FolderBookStore } from "./ports/03/folder-books.ts";
import type { LegacyAppPort, LegacyVaultAdapter } from "./legacy-bridge.ts";
import type { ToolbarCommand } from "./ports/03/editor-toolbar-core.ts";

export const OUTLINE_MODULE_ID = "outline" as const;

/** 别的模块可以问的事（M1-2 起实现） */
export interface OutlinePublicApi {
  /** 某文件的大纲是否已就绪；仓库变动列表点标题跳转前要问一句 */
  readonly hasOutline?: (path: string) => boolean;
}

/**
 * 03 编辑器侧注册通道（M3-53 起，照 01 `ChangelogEditorPort` / 02 `KnowledgeEditorPort` 先例）。
 *
 * 03 的五个 CM6 扩展（书签标记 / 字数小签 / 章节评分 / 重复标题 / 跳转闪烁）全是
 * `plugin.registerEditorExtension` 挂上去的；模块拿不到 Plugin，故单开一条只给注册动作的通道。
 * 缺省（单测、冒烟）时五个扩展整条不挂——比"挂上一个读不到设置的哑巴"诚实。
 */
export interface OutlineEditorPort {
  registerEditorExtension(extension: unknown): void;
  /**
   * 命令注册（迁移批次 P0 起）：与 01 `ChangelogEditorPort.registerCommand` 同口径——
   * 命令和编辑器扩展同属插件生命周期注册，模块拿不到 Plugin，统一从这条端口出，
   * 不再另开 CommandPort。`editorCallback` 的 editor/view 由 Obsidian 触发时传入，
   * 模块不长期持有编辑器句柄。缺省（单测/冒烟）时命令整条不注册。
   */
  registerCommand?(command: {
    id: string;
    name: string;
    callback?: () => void;
    editorCallback?: (editor: unknown, view: unknown) => void;
    /** 仅迁移旧默认热键时透传；合一后默认不挂，避免三插件 Mod+Shift+* 撞车 */
    hotkeys?: unknown;
  }): void;
}

/**
 * 编辑工具栏的设置面（迁移 P2-1）。模块用统一设置/状态桶实现，
 * 装配根拿到后补上真 App 即可构造 EditorToolbarManager。
 * 形状与旧 editor-toolbar 的 host.settings 对齐（少了本批未迁的 ShowProgress）。
 */
export interface EditorToolbarSettingsHost {
  settings: {
    editorToolbarEnabled: boolean;
    editorToolbarCollapsed: boolean;
    editorToolbarMobileVisible: boolean;
    editorToolbarCommands: ToolbarCommand[];
  };
  saveSettings(): Promise<void>;
}

/** 装配根返回的工具栏句柄：设置翻转/切标签后刷新，卸载时移除 DOM 与 workspace 监听 */
export interface EditorToolbarHandle {
  refresh(): void;
  toggle(): void;
  /** 打开命令排序/添加面板（P2-1b） */
  customize(): void;
  destroy(): void;
}

/**
 * 悬浮大纲设置面（迁移 P2-2）。
 *
 * 浮层搬迁件直接读写 `settings.floatingToc*` 散字段、变更后回调 `saveSettings()`，
 * 因此这里用一个**可变对象**承载，模块侧在 save 时把整体快照写进界面状态桶，
 * 而不是为二十个键各建一条声明式设置（排序/设置 UI 未迁前不放假开关，与工具栏同口径）。
 *
 * 末尾四个非 floating 键是**降级切片**：评分面板 / 工具栏进度等子系统本批未迁回，
 * 显式给安全值关掉对应渲染分支，避免浮层读到 undefined 后走进未接线动作。
 */
export interface FloatingTocSettings {
  floatingTocEnabled: boolean;
  floatingTocMaxLevel: number;
  floatingTocSide: "left" | "right";
  floatingTocWidth: number;
  floatingTocAutoWidth: boolean;
  floatingTocOffsetTop: number;
  floatingTocProgressMode: "text" | "ring" | "bar" | "off";
  floatingTocShowRing: boolean;
  floatingTocResizable: boolean;
  floatingTocDensitySpacing: boolean;
  floatingTocBarThickness: "uniform" | "subtle" | "distinct" | "absolute" | "mixed";
  floatingTocShortChars: number;
  floatingTocShareThreshold: number;
  floatingTocPinned: boolean;
  floatingTocMobileStyle: "desktop" | "drawer";
  floatingTocCollapsedByFile: Record<string, string[]>;
  floatingTocShowFlags: boolean;
  floatingTocMarkDup: boolean;
  floatingTocMarkBookmark: boolean;
  floatingTocMarkLongSection: boolean;
  floatingTocShowPin: boolean;
  floatingTocShowSearch: boolean;
  floatingTocShowTop: boolean;
  floatingTocShowBottom: boolean;
  floatingTocShowCopy: boolean;
  /** 未迁移的章节评分面板：关闭，浮层不渲染评分区、不依赖 sectionReview。 */
  sectionScorePanel: boolean;
  /** 未迁移的工具栏进度联动：0 = 不显示。 */
  editorToolbarShowProgress: number;
  /** 长章节阈值（评分/字数分支读取），给默认值避免 NaN。 */
  sectionWordLimit: number;
  wordCountMode: "chinese" | "english";
  /** 兼容搬迁件读取的其余历史键：未显式建模的一律允许，运行时按 undefined 降级。 */
  [key: string]: unknown;
}

/** 悬浮大纲默认值，口径对齐 legacy 03 `DEFAULT_SETTINGS` 的 floatingToc 段。 */
export const FLOATING_TOC_DEFAULTS: FloatingTocSettings = {
  floatingTocEnabled: false,
  floatingTocMaxLevel: 6,
  floatingTocSide: "right",
  floatingTocWidth: 20,
  floatingTocAutoWidth: true,
  floatingTocOffsetTop: 48,
  floatingTocProgressMode: "text",
  floatingTocShowRing: false,
  floatingTocResizable: true,
  floatingTocDensitySpacing: true,
  floatingTocBarThickness: "absolute",
  floatingTocShortChars: 500,
  floatingTocShareThreshold: 20,
  floatingTocPinned: false,
  floatingTocMobileStyle: "desktop",
  floatingTocCollapsedByFile: {},
  floatingTocShowFlags: true,
  // 重复角标默认关：章节级大纲里同名/已收录密度过高会变成噪音（legacy 同默认）。
  floatingTocMarkDup: false,
  floatingTocMarkBookmark: true,
  floatingTocMarkLongSection: true,
  floatingTocShowPin: true,
  floatingTocShowSearch: true,
  floatingTocShowTop: true,
  floatingTocShowBottom: true,
  floatingTocShowCopy: true,
  sectionScorePanel: false,
  editorToolbarShowProgress: 0,
  sectionWordLimit: 800,
  wordCountMode: "chinese",
};

/** 模块侧造好的悬浮大纲 host：设置持久化 + 两个已迁移的数据服务；真 App 服务由装配根补。 */
export interface FloatingTocSettingsHost {
  settings: FloatingTocSettings;
  saveSettings(): Promise<void>;
  readonly headingIndex: HeadingIndex;
  readonly bookmarkStore: BookmarkStore;
  /** 收藏 / 取消收藏某文件某行的标题（与命令 toggle-heading-bookmark 同一实现） */
  toggleBookmarkAt?(filePath: string, line: number): Promise<void>;
  /** 只加不取消，可指定归属分组（悬浮大纲「收藏到指定分组…」） */
  addBookmarkAtGroup?(filePath: string, line: number, groupId?: string): Promise<"added" | "duplicate" | "skipped">;
  /** 打开大纲看板（全库字数概览已并入） */
  openWordCountView?(): void;
  /** 标题规范化（基于光标行/当前视图） */
  runNormalizeHeadings?(view: MarkdownView): Promise<void>;
  /** 弹窗询问时间并写入标题下方 %%ht:...%% 标记 */
  promptHeadingTime?(target: { line: number; text: string }): Promise<void>;
  /**
   * 导出当前章节为新笔记（P4-4 补接）：基于光标行，由模块侧用纯函数
   * `section-export.ts` 实现；不提供时浮层自行隐藏该入口，不留死按钮。
   */
  runExportSection?(editor: unknown, view: unknown): Promise<void>;
  /** 章节评分 / 不相关（2026-12-24 接入，与看板/体检共用写回器，标题行尾 ★ 单真源） */
  sectionReview?: {
    setScore(filePath: string, line: number, title: string, score: number | "exclude" | null): Promise<boolean>;
    isIrrelevant(filePath: string, title: string, nth: number): boolean;
    toggleIrrelevant(filePath: string, title: string, nth: number): void;
  };
}

/** 装配根返回的悬浮大纲句柄 */
export interface FloatingTocHandle {
  toggle(): Promise<void> | void;
  refresh(): void;
  destroy(): void;
}

/** 01 侧点查大纲任务表的最小面（供中枢「超级大纲」与任务中枢的重复标题待办取数） */
export interface OutlineTaskManagerLike {
  getStats(): { pending?: number; done?: number; ignored?: number; total?: number };
  getTasks(): Array<{
    id: string;
    coreTitle?: string;
    original?: string;
    filePath: string;
    otherFilePath?: string;
    status: string;
    hitCount?: number;
    updatedAt?: number;
  }>;
}

/** 大纲模块需要的、由装配根造好再注入的服务 */
export interface OutlineServices {
  /** 标题索引：03 全部视图的共同底料（重复检测、短书籍、看板都从它取标题） */
  readonly headingIndex: HeadingIndex;
  /** 全库字数索引（可选）：大纲看板的「全库字数概览」卡片复用装配根那一份 */
  readonly wordIndex?: unknown;
  /**
   * 运行期桥（createOutlineModule onload 挂上）：合一后 01 已无法通过旧插件实例
   * 点查 03 的任务表与收藏写入，只能经装配根别名 facade 读这一份同一实例，
   * 否则中枢恒显示「未安装」、标题收藏恒报版本过旧、重复待办恒为 0。
   */
  taskManager?: OutlineTaskManagerLike;
  /** 收藏 / 取消收藏某文件某行的标题（与命令 toggle-heading-bookmark 同一实现） */
  toggleBookmarkAt?(filePath: string, line: number): Promise<void>;
  /** 该行标题此刻是否已收藏（只读，给 01 块菜单决定显示「收藏」还是「取消收藏」） */
  isBookmarkedAt?(filePath: string, line: number): boolean;
  /** 01 块菜单读 bookmarksEnabled；用 getter 实时反映当前设置 */
  settings?: { bookmarksEnabled?: boolean };
  /** 短书籍的忽略清单（落在插件目录里的旁路文件） */
  readonly bookEntryIgnores: BookEntryIgnoreStore;
  /** 收藏库：收藏面板的 this.store，读写 bookmarks.json */
  readonly bookmarkStore: BookmarkStore;
  /** 书库：把文件夹当一本书收藏，独立数据文件 folder-books.json */
  readonly folderBookStore: FolderBookStore;
  /** 只读的库外文件口子：短书籍要读 01 插件的 events.json 做"收录日期" */
  readonly adapter: LegacyVaultAdapter;
  /** 只读 App 门面：只有体检子系统（签名写死 plugin.app）用得到 */
  readonly appPort: LegacyAppPort;
  /** 编辑器侧注册通道（可选，M3-53）：缺省时五个 CM6 扩展不挂 */
  readonly editor?: OutlineEditorPort;
  /**
   * 打开书库管理模态（迁移 P1b）。Obsidian Modal 构造与 onOpen 依赖真 App，
   * 模块内只有只读 App 门面，不能直接 new FolderBookManagerModal，故由装配根实现注入。
   * 缺省时「管理书库」命令不注册。
   */
  openFolderBookManager?(): void;
  /**
   * 打开文档内批量替换模态（文档内替换）。Obsidian Modal 构造会调用
   * app.scope.pushScope()，只读 App 门面缺 scope，故必须由装配根用真 App 打开。
   */
  openDocReplaceModal?(filePath: string, exclusions: string): void;
  /** 打开跨文件批量替换模态（干跑 → 逐文件勾选 → 二次确认 → 可整批撤销） */
  openMultiReplaceModal?(exclusions: string): void;
  /** 打开作者分隔符规范化模态（全库扫描候选，逐条确认后应用） */
  openAuthorNormalizeModal?(): void;
  /** 打开当前笔记的大纲演化史模态（只读对比历史快照与当前正文结构） */
  openEvolutionReport?(filePath: string): void;
  /** 打开类成书体检模态（跨篇大纲重复检查，只读扫描当前笔记所在文件夹） */
  openOutlineDupCheckModal?(filePath: string): void;
  /**
   * 打开「从 JSON 备份回导大纲收藏」：文件选择器 + 预览模态依赖真 App 的 vault / metadataCache，
   * 由装配根实现注入；缺省时菜单 / 设置按钮 / 命令给出不可用提示。
   */
  openBookmarkBackupImport?(): void;
  /**
   * 启动编辑工具栏（迁移 P2-1）。运行时依赖真 App 的 workspace/commands，
   * 由装配根实现：new EditorToolbarManager(app, { app, ...host }) 并挂活动页监听。
   * 缺省（单测/冒烟）时工具栏不注入，toggle 命令不注册。
   */
  startEditorToolbar?(host: EditorToolbarSettingsHost): EditorToolbarHandle;
  /**
   * 启动悬浮大纲（迁移 P2-2）。运行时依赖真 App 的 workspace 事件与 HeadingTimeTagService，
   * 由装配根实现：new FloatingTocManager + 活动页/文件打开/布局就绪监听。
   * 缺省（单测/冒烟）时不注入，toggle 命令不注册。
   */
  startFloatingToc?(host: FloatingTocSettingsHost): FloatingTocHandle;
  /** 需要 await 的初始化（收藏库要先读盘）。装配根 await 完再注册模块，
   *  否则面板首次打开会拿到空收藏夹且不再刷新 —— 它的 load() 不发通知。 */
  ready(): Promise<void>;
}

/** 装配根调用：把 App 收在这里，别漏进模块 */
export function createOutlineServices(
  app: App,
  manifest: PluginManifest,
  editor?: OutlineEditorPort,
  ui?: {
    /** 装配根用真 App 开书库模态；store 由本函数内部创建后回传，避免装配根回引服务自身 */
    openFolderBookManager?: (store: FolderBookStore) => void;
    /** 装配根用真 App 开文档内批量替换模态（Modal 构造需要 app.scope） */
    openDocReplaceModal?: (filePath: string, exclusions: string) => void;
    /** 装配根用真 App 开跨文件批量替换模态（Modal 构造需要 app.scope） */
    openMultiReplaceModal?: (exclusions: string) => void;
    openAuthorNormalizeModal?: () => void;
    openEvolutionReport?: (filePath: string) => void;
    openOutlineDupCheckModal?: (filePath: string) => void;
    /** 装配根用真 App 开大纲收藏 JSON 回导（文件选择 + 标题重新定位） */
    openBookmarkBackupImport?: (store: BookmarkStore, headingIndex: HeadingIndex) => void;
    /** 装配根用真 App 启动编辑工具栏；设置读写由模块经 host 提供 */
    startEditorToolbar?: (host: EditorToolbarSettingsHost) => EditorToolbarHandle;
    /** 装配根用真 App 启动悬浮大纲；设置与数据服务由模块经 host 提供 */
    startFloatingToc?: (host: FloatingTocSettingsHost) => FloatingTocHandle;
    /** 全库字数索引（装配根单例）：只读透传，供大纲看板的字数概览卡使用 */
    wordIndex?: unknown;
  },
): OutlineServices {
  const bookmarkStore = new BookmarkStore(app, manifest);
  const folderBookStore = new FolderBookStore(app, manifest);
  const openFolderBook = ui?.openFolderBookManager;
  const openBookmarkImport = ui?.openBookmarkBackupImport;
  const startToolbar = ui?.startEditorToolbar;
  const startFtoc = ui?.startFloatingToc;
  const headingIndex = new HeadingIndex(app);
  let loaded: Promise<void> | null = null;

  return {
    headingIndex,
    bookEntryIgnores: new BookEntryIgnoreStore(app, manifest),
    bookmarkStore,
    folderBookStore,
    adapter: {
      exists: (path) => app.vault.adapter.exists(path),
      read: (path) => app.vault.adapter.read(path),
    },
    // App 门面（M2-10 只读 → M2-11 加写面）：
    // 存在的唯一理由是 03 有几处把 `plugin.app` 写进了签名（体检 collectHealthSources、
    // 合并 new MergeExporter(plugin)），搬迁件不许改。
    // 写面（create/modify/trash/全量 adapter）是合并功能成立的前提——合并本身就产出一个新文件；
    // 它是白名单，不是把 App 递出去：门面之外仍然没有 App。
    appPort: {
      vault: {
        configDir: app.vault.configDir,
        adapter: app.vault.adapter as unknown as LegacyAppPort["vault"]["adapter"],
        getMarkdownFiles: () => app.vault.getMarkdownFiles(),
        getFiles: () => app.vault.getFiles(),
        getAbstractFileByPath: (path) => app.vault.getAbstractFileByPath(path),
        cachedRead: (file) => app.vault.cachedRead(file as Parameters<typeof app.vault.cachedRead>[0]),
        read: (file) => app.vault.read(file as Parameters<typeof app.vault.read>[0]),
        create: (path, data) => app.vault.create(path, data),
        modify: (file, data) => app.vault.modify(file as Parameters<typeof app.vault.modify>[0], data),
        trash: (file, system) => app.vault.trash(file as Parameters<typeof app.vault.trash>[0], system === true),
        on: (...args: unknown[]) => (app.vault.on as unknown as (...a: unknown[]) => unknown)(...args),
      },
      metadataCache: {
        getFileCache: (file) => app.metadataCache.getFileCache(file as Parameters<typeof app.metadataCache.getFileCache>[0]),
        getFirstLinkpathDest: (link, source) => app.metadataCache.getFirstLinkpathDest(link, source),
        get resolvedLinks() { return app.metadataCache.resolvedLinks; },
        get unresolvedLinks() { return app.metadataCache.unresolvedLinks; },
        on: (...args: unknown[]) => (app.metadataCache.on as unknown as (...a: unknown[]) => unknown)(...args),
      },
      workspace: {
        getActiveFile: () => app.workspace.getActiveFile(),
        getLeaf: (newLeaf) => app.workspace.getLeaf(newLeaf as Parameters<typeof app.workspace.getLeaf>[0]),
        getActiveViewOfType: (type) =>
          app.workspace.getActiveViewOfType(type as Parameters<typeof app.workspace.getActiveViewOfType>[0]),
        get activeEditor() { return app.workspace.activeEditor; },
        getLeavesOfType: (type) => app.workspace.getLeavesOfType(type),
      },
    },
    // 两个库都是"读盘不发通知"的类型，必须一起 await 完再注册模块
    ready: () => (loaded ??= Promise.all([bookmarkStore.load(), folderBookStore.load()]).then(() => undefined)),
    ...(editor ? { editor } : {}),
    ...(openFolderBook
      ? { openFolderBookManager: () => openFolderBook(folderBookStore) }
      : {}),
    ...(ui?.openDocReplaceModal ? { openDocReplaceModal: ui.openDocReplaceModal } : {}),
    ...(ui?.openMultiReplaceModal ? { openMultiReplaceModal: ui.openMultiReplaceModal } : {}),
    ...(ui?.openAuthorNormalizeModal ? { openAuthorNormalizeModal: ui.openAuthorNormalizeModal } : {}),
    ...(ui?.openEvolutionReport ? { openEvolutionReport: ui.openEvolutionReport } : {}),
    ...(ui?.openOutlineDupCheckModal ? { openOutlineDupCheckModal: ui.openOutlineDupCheckModal } : {}),
    ...(openBookmarkImport
      ? { openBookmarkBackupImport: () => openBookmarkImport(bookmarkStore, headingIndex) }
      : {}),
    ...(startToolbar
      ? { startEditorToolbar: (host: EditorToolbarSettingsHost) => startToolbar(host) }
      : {}),
    ...(startFtoc
      ? { startFloatingToc: (host: FloatingTocSettingsHost) => startFtoc(host) }
      : {}),
    ...(ui?.wordIndex !== undefined ? { wordIndex: ui.wordIndex } : {}),
  };
}

export type { HeadingIndex, BookEntryIgnoreStore, BookmarkStore, FolderBookStore };
