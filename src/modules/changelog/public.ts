// 仓库变动模块 · 对外面（装配根从这里拿"造好的 App 门面"，模块内部看不见 App）
//
// 为什么要门面而不是直接把 App 递进去：01 的搬迁件签名里写死了 `plugin.app.vault…`，
// 「只换壳子」要求业务代码一行不改，所以必须有一个**看起来像 App** 的东西喂给它。
// 门面是白名单：只列 01 视图真实调用的成员（先量后加），加一个成员就是多开一扇窗。

import type { App, EventRef, TAbstractFile, TFile } from "obsidian";

export const CHANGELOG_MODULE_ID = "changelog" as const;

/** 别的模块可以问的事（现在为空，避免先造 API 再找用途） */
export interface ChangelogPublicApi {
  /** 只读的最近事件数，侧栏徽标与大纲联动会用；M1-2 实现 */
  readonly recentEventCount?: () => number;
}

/**
 * 01 搬迁件需要的 App 面（M3-2 实测调用清单）。
 *
 * 读面：vault.getMarkdownFiles / cachedRead / getAbstractFileByPath / on、metadataCache 两项、workspace 五项。
 * 写面只有一处：`vault.adapter.write` —— 块引用的**失链兜底快照**（`.repo-dashboard/blockref-snapshots.json`），
 * 它写在插件自己的缓存目录里，不碰用户笔记。笔记写入（vault.process / ensureBlockId）本批**没开**，
 * 那个入口在 `@` 补全里，同步块视图不调用；真要接进来必须单独审。
 */
export interface ChangelogAppPort {
  readonly vault: {
    readonly adapter: {
      exists(path: string): Promise<boolean>;
      read(path: string): Promise<string>;
      write(path: string, data: string): Promise<void>;
      /**
       * M3-10 增：`EventsStore`（事件台账 `.repo-dashboard/events.json`）的读缓存要用 `stat` 判新旧、
       * `mkdir` 建目录、`rename` 把坏文件挪走留证。这三个都只在**插件自己的缓存目录**里动作，
       * 与笔记写入无关（`vault.process` / `ensureBlockId` 仍没开）。
       */
      stat(path: string): Promise<{ mtime: number; size: number } | null>;
      mkdir(path: string): Promise<void>;
      rename(oldPath: string, newPath: string): Promise<void>;
    };
    getMarkdownFiles(): TFile[];
    cachedRead(file: TFile): Promise<string>;
    getAbstractFileByPath(path: string): TAbstractFile | null;
    on(name: string, callback: (file: TAbstractFile, oldPath?: string) => unknown, ctx?: unknown): EventRef;
  };
  readonly metadataCache: {
    getFileCache(file: TFile): unknown;
    fileToLinktext(file: TFile, sourcePath: string, omitMdExtension?: boolean): string;
  };
  readonly workspace: {
    getActiveFile(): TFile | null;
    getLeaf(newLeaf?: boolean | "split" | "tab" | "window"): ChangelogLeafPort;
    getActiveViewOfType(type: unknown): unknown;
    iterateAllLeaves(callback: (leaf: unknown) => void): void;
    openLinkText(linktext: string, sourcePath: string, newLeaf?: boolean): Promise<void>;
    /**
     * 按视图类型找 leaf（M3-7 加）：书架改完阅读状态要"联动刷新阅读画像"，
     * 旧实现就是 `getLeavesOfType(READING_PROFILE_VIEW_TYPE)` 再 `view.refresh()`。
     * 只读遍历，不创建/不迁移 leaf。
     */
    getLeavesOfType(type: string): Array<{ view: unknown }>;
  /**
   * 订阅 workspace 事件（M3-13 加）。高级搜索用 `registerEvent(app.workspace.on("active-leaf-change"/"layout-change"))`
   * 让「回到搜索」胶囊跟着活动文档显隐。视图自己写了 `typeof ws.on === "function"` 的探测，
   * 缺了不崩；但那是**为老版本/桩留的**，不是给我们的 —— 这里给真的，胶囊才会真的跟。
   */
  on(name: string, callback: (...args: unknown[]) => unknown): EventRef;
  /**
   * 把某个 leaf 设为活动 leaf（M3-13 加）。高级搜索点结果时若目标笔记已打开，
   * 走 `setActiveLeaf(existing, { focus: true })` 切过去 —— 这行**没有判空**，缺了就抛。
   */
  setActiveLeaf(leaf: unknown, opts?: { focus?: boolean }): void;
  };
}

/**
 * leaf 只开 `openFile`。
 * 为什么现在才加：阅读日历写 `this.plugin.app.workspace.getLeaf(false).openFile(file)`（两处，直接点行打开笔记）。
 * 若 `getLeaf` 返回 `unknown`，这行在 tsc 里根本过不去；写成 `any` 又会让后来的调用失去检查。
 * 用到别的 leaf 能力时（如 `setViewState`、`revealLeaf`），照这个形状加，别退成 any。
 */
export interface ChangelogLeafPort {
  openFile(file: TFile): Promise<void>;
}

/** 装配根调用：把 App 收在这里，别漏进模块 */
export function createChangelogAppPort(app: App): ChangelogAppPort {
  return {
    vault: {
      adapter: {
        exists: (path) => app.vault.adapter.exists(path),
        read: (path) => app.vault.adapter.read(path),
        write: (path, data) => app.vault.adapter.write(path, data),
        stat: (path) => app.vault.adapter.stat(path),
        mkdir: (path) => app.vault.adapter.mkdir(path),
        rename: (oldPath, newPath) => app.vault.adapter.rename(oldPath, newPath),
      },
      getMarkdownFiles: () => app.vault.getMarkdownFiles(),
      cachedRead: (file) => app.vault.cachedRead(file),
      getAbstractFileByPath: (path) => app.vault.getAbstractFileByPath(path),
      // 视图用 ItemView.registerEvent 登记事件，EventRef 必须原样交回去，否则卸载时退不掉
      on: (name, callback, ctx) => app.vault.on(name as Parameters<typeof app.vault.on>[0], callback as never, ctx),
    },
    metadataCache: {
      getFileCache: (file) => app.metadataCache.getFileCache(file),
      fileToLinktext: (file, sourcePath, omitMdExtension) =>
        app.metadataCache.fileToLinktext(file, sourcePath, omitMdExtension),
    },
    workspace: {
      getActiveFile: () => app.workspace.getActiveFile(),
      getLeaf: (newLeaf) =>
        app.workspace.getLeaf(newLeaf as Parameters<typeof app.workspace.getLeaf>[0]) as ChangelogLeafPort,
      getActiveViewOfType: (type) =>
        app.workspace.getActiveViewOfType(type as Parameters<typeof app.workspace.getActiveViewOfType>[0]),
      iterateAllLeaves: (callback) => app.workspace.iterateAllLeaves((leaf) => callback(leaf)),
      openLinkText: (linktext, sourcePath, newLeaf) => app.workspace.openLinkText(linktext, sourcePath, newLeaf),
      getLeavesOfType: (type) => app.workspace.getLeavesOfType(type) as unknown as Array<{ view: unknown }>,
      // M3-13：事件订阅与焦点切换。两者都只读/只切焦点，不碰文件。
      // `workspace.on` 在 Obsidian 里是按事件名重载的联合签名，传 `string` 过不了重载检查；
      // 这里按"注册一个任意事件"的窄形状收口，EventRef 原样交回（视图用 registerEvent 退订）。
      on: (name, callback) =>
        (
          app.workspace as unknown as {
            on(event: string, cb: (...data: unknown[]) => unknown): EventRef;
          }
        ).on(name, callback),
      setActiveLeaf: (leaf, opts) =>
        app.workspace.setActiveLeaf(leaf as Parameters<typeof app.workspace.setActiveLeaf>[0], opts),
    },
  };
}

/** 仓库变动模块需要的、由装配根造好再注入的服务 */
export interface ChangelogServices {
  readonly appPort: ChangelogAppPort;
}
