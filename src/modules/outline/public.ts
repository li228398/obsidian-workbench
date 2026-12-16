// 大纲与质量模块 · 对外面（别的模块只许 import 这个文件；main 也从这里取服务工厂）
//
// 铁律：App 只在装配根手里。模块内部看不见 App，main 也只能从这里拿到"造好的服务"，
// 拿不到 App 本身 —— 这样搬迁件那句 `plugin.app.vault...` 才有唯一的收口处。

import type { App, PluginManifest } from "obsidian";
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

/** 大纲模块需要的、由装配根造好再注入的服务 */
export interface OutlineServices {
  /** 标题索引：03 全部视图的共同底料（重复检测、短书籍、看板都从它取标题） */
  readonly headingIndex: HeadingIndex;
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
   * 启动编辑工具栏（迁移 P2-1）。运行时依赖真 App 的 workspace/commands，
   * 由装配根实现：new EditorToolbarManager(app, { app, ...host }) 并挂活动页监听。
   * 缺省（单测/冒烟）时工具栏不注入，toggle 命令不注册。
   */
  startEditorToolbar?(host: EditorToolbarSettingsHost): EditorToolbarHandle;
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
    /** 装配根用真 App 启动编辑工具栏；设置读写由模块经 host 提供 */
    startEditorToolbar?: (host: EditorToolbarSettingsHost) => EditorToolbarHandle;
  },
): OutlineServices {
  const bookmarkStore = new BookmarkStore(app, manifest);
  const folderBookStore = new FolderBookStore(app, manifest);
  const openFolderBook = ui?.openFolderBookManager;
  const startToolbar = ui?.startEditorToolbar;
  let loaded: Promise<void> | null = null;

  return {
    headingIndex: new HeadingIndex(app),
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
    ...(startToolbar
      ? { startEditorToolbar: (host: EditorToolbarSettingsHost) => startToolbar(host) }
      : {}),
  };
}

export type { HeadingIndex, BookEntryIgnoreStore, BookmarkStore, FolderBookStore };
