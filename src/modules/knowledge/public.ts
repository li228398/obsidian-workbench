// 知识花园模块 · 对外面（别的模块只许 import 这个文件；main 也从这里拿服务工厂）
//
// 与 01/03 同一套纪律：App 只在装配根手里。02 的搬迁件签名写死了 `plugin.app.vault…` 与
// `plugin.loadData/saveData`，所以这里给模块的是「白名单 App 门面 + data.json 读写底座」，
// 模块内部永远看不到真 App，也不自己碰 data.json。
//
// 先只读后写（docs/45 §二.C）→ 已演进到写面第二档：门面开插件缓存目录 adapter 动作 +
// vault 读面 + vault.process（M3-28 写面窄面，BlockService 高亮块编辑/删除）+
// vault.create/append/createFolder/createBinary/modify（M3-33 写面第二档，普通笔记写面）。
// vault.delete/trash/rename 仍未开（当前搬迁视图无调用点，不预开）。

import type { App, EventRef, TAbstractFile, TFile } from "obsidian";

export const KNOWLEDGE_MODULE_ID = "knowledge" as const;

/** 别的模块可以问的事（现在为空，避免先造 API 再找用途） */
export interface KnowledgePublicApi {
  /** 某文件的健康分/高亮数摘要，供仓库变动的行内徽标用 */
  readonly fileDigest?: (path: string) => { highlights: number; health?: number } | undefined;
}

/** 02 搬迁件要的 manifest 最小面（fileUtils 只读 dir + id 两处） */
export interface KnowledgeManifest {
  readonly dir?: string;
  readonly id: string;
  readonly version?: string;
}

/**
 * 02 搬迁件需要的 App 面（M3-23 实测灯塔检索闭包 36 文件的调用清单）。
 *
 * adapter 那 11 项全是**插件自己的缓存目录**动作（分片缓存 / 备份 / data.json 锁判 mtime），
 * 与用户笔记无关；vault 读面（read / getMarkdownFiles / getAbstractFileByPath / configDir）
 * 供扫描与块定位用。metadataCache.getFileCache / workspace.on 是检索取标签与诊断订阅。
 * `vault.modify`（storage.ts 修复缺陷 callout 的写路径）本批**故意不开**：灯塔检索不触发，
 * 写视图进来再单独立项审。
 */
export interface KnowledgeAppPort {
  readonly vault: {
    readonly adapter: {
      exists(path: string): Promise<boolean>;
      read(path: string): Promise<string>;
      readBinary(path: string): Promise<ArrayBuffer>;
      list(path: string): Promise<{ files: string[]; folders: string[] }>;
      mkdir(path: string): Promise<void>;
      write(path: string, data: string): Promise<void>;
      writeBinary(path: string, data: ArrayBuffer): Promise<void>;
      remove(path: string): Promise<void>;
      rename(oldPath: string, newPath: string): Promise<void>;
      copy(path: string, newPath: string): Promise<void>;
      stat(path: string): Promise<{ mtime: number; size: number } | null>;
    };
    readonly configDir: string;
    getMarkdownFiles(): TFile[];
    /** 遍历所有已加载文件（写作台扫描加工区子文件夹用）；M3-36 补，只读 */
    getAllLoadedFiles(): TAbstractFile[];
    getAbstractFileByPath(path: string): TAbstractFile | null;    read(file: TFile): Promise<string>;
    cachedRead(file: TFile): Promise<string>;
    /**
     * 写面窄面（M3-28 起开）：原子改写用户笔记。只暴露给 02 的 BlockService（编辑/删除高亮块）
     * 与 recycleBinStore（恢复写回）。安全由搬迁件自身的闸门保证：withFileWriteLock + H4 双重锚点
     * 校验 + 写前回读 + 身份边界双校验 + 单锚点校验（见 BlockService.updateBlockInFile / deleteBlock）。
     */
    process(file: TFile, fn: (data: string) => string): Promise<string>;
    /**
     * 写面第二档（M3-33 起开）：普通笔记写面，透传真 vault。解锁时光档案（create/append）、
     * 大河田野（modify/create/createFolder）、写作台（createFolder）、闪念灵感
     * （create/createBinary/createFolder）。安全由调用方视图自身的闸门保证（withFileWriteLock /
     * try-catch / 先 exist 判重），门面不另加校验——它不知道调用语义，加不了。
     */
    create(path: string, data: string): Promise<TFile>;
    append(file: TAbstractFile, data: string): Promise<void>;
    createFolder(path: string): Promise<TAbstractFile>;
    createBinary(path: string, data: ArrayBuffer): Promise<TFile>;
    modify(file: TFile, data: string): Promise<void>;
    /** 订阅 vault 文件事件（MemoriaView 监听 modify/delete/rename 刷新列表）；只读订阅，M3-34 开 */
    on(name: string, callback: (...args: unknown[]) => unknown): EventRef;
    offref(ref: EventRef): void;
  };
  readonly metadataCache: {
    getFileCache(file: TFile): unknown;
  };
  /** Modal 生命周期通道（P0 实机捕获）：obsidian `Modal.open()/close()` 要调
   *  `app.keymap.pushScope/popScope`，门面缺它时 extends Modal 的搬迁件（AddBlockModal 等）
   *  一 open 就抛 "Cannot read properties of undefined (reading 'pushScope')"。
   *  只透传这两个方法，不放行整个 keymap（窄面纪律同 vault 写面分档）。 */
  readonly keymap: {
    pushScope(scope: unknown): void;
    popScope(scope: unknown): void;
  };
  readonly workspace: {
    on(name: string, callback: (...args: unknown[]) => unknown): EventRef;
    offref(ref: EventRef): void;
    /** 解除事件订阅（2026-12-17：使用概况的停留采集需要按名称 off） */
    off?(name: string, callback: (...args: unknown[]) => unknown): void;
    /** 最近活跃 leaf（2026-12-17：停留采集取当前视图类型） */
    getMostRecentLeaf?(): unknown;
    getActiveFile(): TFile | null;
    /** 只读导航：按 `#^id` 锚点打开并定位（回收站 / 统计 / 星图跳块共用） */
    openLinkText(linktext: string, sourcePath: string, newLeaf?: boolean): Promise<void>;
    /** 取活跃视图（写作台「插入引用到编辑器」用）；M3-36 开 editor 写面第二档，透传真 workspace */
    getActiveViewOfType<T>(type: new (...args: unknown[]) => T): T | null;
    /**
     * 遍历所有 leaf（M3-52 开，只读）：文档内 callout 的 DOM 反查要走它——
     * 「这个 DOM 节点属于哪个文件」与「哪个编辑器真正包含这个节点」都靠遍历，
     * 只取 getActiveFile 会在分屏 / 非活动文件下错位（legacy 注释 R5 同款结论）。
     */
    iterateAllLeaves(callback: (leaf: unknown) => void): void;
    /** 派发自定义事件（M3-52）：引用计数刷新后通知文档内角标增量更新，避免整文档重渲染 */
    trigger(name: string): void;
  };
}

/** 装配根调用：把 App 收在这里，别漏进模块 */export function createKnowledgeAppPort(app: App): KnowledgeAppPort {
  return {
    vault: {
      adapter: {
        exists: (path) => app.vault.adapter.exists(path),
        read: (path) => app.vault.adapter.read(path),
        readBinary: (path) => app.vault.adapter.readBinary(path),
        list: (path) => app.vault.adapter.list(path),
        mkdir: (path) => app.vault.adapter.mkdir(path),
        write: (path, data) => app.vault.adapter.write(path, data),
        writeBinary: (path, data) => app.vault.adapter.writeBinary(path, data),
        remove: (path) => app.vault.adapter.remove(path),
        rename: (oldPath, newPath) => app.vault.adapter.rename(oldPath, newPath),
        copy: (path, newPath) => app.vault.adapter.copy(path, newPath),
        stat: (path) => app.vault.adapter.stat(path),
      },
      configDir: app.vault.configDir,
      getMarkdownFiles: () => app.vault.getMarkdownFiles(),
      getAllLoadedFiles: () => app.vault.getAllLoadedFiles(),
      getAbstractFileByPath: (path) => app.vault.getAbstractFileByPath(path),
      read: (file) => app.vault.read(file),
      cachedRead: (file) => app.vault.cachedRead(file),
      process: (file, fn) => app.vault.process(file, fn),
      create: (path, data) => app.vault.create(path, data),
      append: (file, data) => app.vault.append(file as TFile, data),
      createFolder: (path) => app.vault.createFolder(path),
      createBinary: (path, data) => app.vault.createBinary(path, data),
      modify: (file, data) => app.vault.modify(file, data),
      on: (name, callback) =>
        (
          app.vault as unknown as {
            on(event: string, cb: (...data: unknown[]) => unknown): EventRef;
          }
        ).on(name, callback),
      offref: (ref) =>
        (app.vault as unknown as { offref(ref: EventRef): void }).offref(ref),
    },
    metadataCache: {
      getFileCache: (file) => app.metadataCache.getFileCache(file),
    },
    keymap: {
      pushScope: (scope) =>
        (app as unknown as { keymap?: { pushScope?: (s: unknown) => void } }).keymap?.pushScope?.(scope),
      popScope: (scope) =>
        (app as unknown as { keymap?: { popScope?: (s: unknown) => void } }).keymap?.popScope?.(scope),
    },
    workspace: {
      on: (name, callback) =>
        (
          app.workspace as unknown as {
            on(event: string, cb: (...data: unknown[]) => unknown): EventRef;
          }
        ).on(name, callback),
      offref: (ref) => app.workspace.offref(ref),
      off: (name, callback) =>
        (app.workspace as unknown as { off(event: string, cb: (...a: unknown[]) => unknown): void }).off(name, callback),
      getMostRecentLeaf: () =>
        (app.workspace as unknown as { getMostRecentLeaf?: () => unknown; activeLeaf?: unknown }).getMostRecentLeaf?.() ??
        (app.workspace as unknown as { activeLeaf?: unknown }).activeLeaf ??
        null,
      getActiveFile: () => app.workspace.getActiveFile(),
      openLinkText: (linktext, sourcePath, newLeaf) =>
        app.workspace.openLinkText(linktext, sourcePath, newLeaf),
      getActiveViewOfType: (type) =>
        (
          app.workspace as unknown as {
            getActiveViewOfType<T>(t: new (...args: unknown[]) => T): T | null;
          }
        ).getActiveViewOfType(type),
      iterateAllLeaves: (callback) => app.workspace.iterateAllLeaves(callback as never),
      trigger: (name) => app.workspace.trigger(name),
    },
  };
}

/**
 * 02 编辑器侧注册通道（M3-52 起，照 01 的 `ChangelogEditorPort` 先例）。
 *
 * 为什么必须单开一条：`registerMarkdownPostProcessor` / `registerEvent` 都是 **Plugin 生命周期**
 * 注册动作，模块拿不到 Plugin；而 02 的文档内渲染管线（callout 复制键 / 元数据条 / 引用角标）
 * 全靠 `components/MarkdownProcessors.ts` 里一次 `registerMarkdownPostProcessor` 挂上去。
 *
 * 只给注册动作、不给句柄：模块仍然看不到 App / Plugin 本体。
 * 缺省（单测、冒烟）时渲染管线整条不挂——这与"挂上去但没数据"相比是更诚实的失败。
 */
export interface KnowledgeEditorPort {
  registerMarkdownPostProcessor(callback: (el: HTMLElement, ctx: unknown) => void): void;
  /** 把 workspace/vault 事件的 EventRef 交给插件托管，卸载时自动 offref */
  registerEvent(ref: unknown): void;
  /**
   * M3-60：命令注册通道（与 01 的 `ChangelogEditorPort.registerCommand` 同口径）。
   * `Plugin.addCommand` 是生命周期 API，模块只拿这个门面；缺省时 02 一条命令都不注册，
   * 而不是注册一批点了没用的空壳。
   */
  registerCommand?(command: KnowledgeCommandDefinition): void;
}

/** 命令定义的最小面（模块不 import obsidian 的 Command 类型） */
export interface KnowledgeCommandDefinition {
  id: string;
  name: string;
  hotkeys?: { modifiers: string[]; key: string }[];
  callback: () => unknown;
}

/** 02 在运行期对外露的最小面（只给装配层的"旧插件安装态"别名用，见 M3-61）。
 *  刻意**不**包含 `getCrossStats` / `openCrossView` / `settings` —— 本仓还没有这些实现，
 *  伪造一个空实现会让 01 以为"门面在"而走错分支；缺了它们 01 会自己退回命令桥（现在能落地）。 */
export interface KnowledgeRuntimeFacade {
  readonly blocks: readonly unknown[];
  openQuickCapture?(target?: "inbox" | "memoria"): unknown;
  activateFieldManorView?(): unknown;
  activateMineView?(): unknown;
  getBlockService?(): unknown;
  /** 按行定位打开笔记并回调跳行：高级搜索中心的块结果 / 回收站 / 统计等跨视图跳转共用 */
  openFileAtLine?(filePath: string, lineNumber?: number, blockId?: string): void | Promise<void>;
}

/** 知识花园模块需要的、由装配根造好再注入的服务 */
export interface KnowledgeServices {
  /** App 门面：02 搬迁件那句 `plugin.app.vault…` 的唯一收口 */
  readonly appPort: KnowledgeAppPort;
  /** manifest 最小面（fileUtils 定位插件目录） */
  readonly manifest: KnowledgeManifest;
  /**
   * 编辑器侧注册通道（可选）：缺省时文档内渲染管线不挂。
   * 与 01 的 `ChangelogServices.editor` 同口径——测试里不必造 Plugin。
   */
  readonly editor?: KnowledgeEditorPort;
  /**
   * 运行期门面回收口（可选）：模块 onload 建好宿主后交一份出来，
   * 装配根用它给 `app.plugins.plugins['obsidian-highlight-blocks']` 装别名。
   * 不提供时别名读到 null，01 那边仍按"未安装"处理（不假装）。
   */
  readonly onRuntime?: (runtime: KnowledgeRuntimeFacade) => void;
  /**
   * v2.3 镜像附加数据源（由装配根注入，模块不直接跨模块 import）：
   * - favoriteDocPaths：Obsidian 原生文件书签路径（喜欢的文档的权威来源）
   * - outlineBookmarks：大纲收藏树的只读投影（由 03 的 bookmarkStore 产出）
   * - outlineBackup：大纲收藏 md 备份配置与是否存在
   * 缺省时镜像仍可发布，只是 library.favoriteDocs / outlineBookmarks 为空。
   */
  readonly mirrorSources?: {
    favoriteDocPaths?: () => string[];
    outlineBookmarks?: () => Array<{
      id: string;
      filePath: string;
      fileName: string;
      title: string;
      displayName?: string;
      groupPath: string[];
      level: number;
      readState: "unread" | "reading" | "done";
      progress?: number;
      note?: string;
      status: string;
      wordCount?: number;
      updatedAt: number;
    }>;
    outlineBackup?: () => { enabled: boolean; path: string; exists: boolean };
  };
}
