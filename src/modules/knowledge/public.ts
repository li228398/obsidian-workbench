// 知识花园模块 · 对外面（别的模块只许 import 这个文件；main 也从这里拿服务工厂）
//
// 与 01/03 同一套纪律：App 只在装配根手里。02 的搬迁件签名写死了 `plugin.app.vault…` 与
// `plugin.loadData/saveData`，所以这里给模块的是「白名单 App 门面 + data.json 读写底座」，
// 模块内部永远看不到真 App，也不自己碰 data.json。
//
// 先只读后写（docs/45 §二.C）：门面只开 02 灯塔检索闭包真实调用的**读面**与**插件缓存目录**
// adapter 动作；用户笔记写面（vault.modify / create / delete / rename）本批**不开**，
// 等写类视图（高亮块编辑 / 回收站）搬进来再按调用点逐条开。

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
    getAbstractFileByPath(path: string): TAbstractFile | null;
    read(file: TFile): Promise<string>;
    cachedRead(file: TFile): Promise<string>;
    /**
     * 写面窄面（M3-28 起开）：原子改写用户笔记。只暴露给 02 的 BlockService（编辑/删除高亮块）
     * 与 recycleBinStore（恢复写回）。安全由搬迁件自身的闸门保证：withFileWriteLock + H4 双重锚点
     * 校验 + 写前回读 + 身份边界双校验 + 单锚点校验（见 BlockService.updateBlockInFile / deleteBlock）。
     * 不裸开 vault.modify/create —— 那两条按调用点逐条立项，本批不开。
     */
    process(file: TFile, fn: (data: string) => string): Promise<string>;
  };
  readonly metadataCache: {
    getFileCache(file: TFile): unknown;
  };
  readonly workspace: {
    on(name: string, callback: (...args: unknown[]) => unknown): EventRef;
    offref(ref: EventRef): void;
    getActiveFile(): TFile | null;
    /** 只读导航：按 `#^id` 锚点打开并定位（回收站 / 统计 / 星图跳块共用） */
    openLinkText(linktext: string, sourcePath: string, newLeaf?: boolean): Promise<void>;
  };
}

/** 装配根调用：把 App 收在这里，别漏进模块 */
export function createKnowledgeAppPort(app: App): KnowledgeAppPort {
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
      getAbstractFileByPath: (path) => app.vault.getAbstractFileByPath(path),
      read: (file) => app.vault.read(file),
      cachedRead: (file) => app.vault.cachedRead(file),
      process: (file, fn) => app.vault.process(file, fn),
    },
    metadataCache: {
      getFileCache: (file) => app.metadataCache.getFileCache(file),
    },
    workspace: {
      on: (name, callback) =>
        (
          app.workspace as unknown as {
            on(event: string, cb: (...data: unknown[]) => unknown): EventRef;
          }
        ).on(name, callback),
      offref: (ref) => app.workspace.offref(ref),
      getActiveFile: () => app.workspace.getActiveFile(),
      openLinkText: (linktext, sourcePath, newLeaf) =>
        app.workspace.openLinkText(linktext, sourcePath, newLeaf),
    },
  };
}

/** 知识花园模块需要的、由装配根造好再注入的服务 */
export interface KnowledgeServices {
  /** App 门面：02 搬迁件那句 `plugin.app.vault…` 的唯一收口 */
  readonly appPort: KnowledgeAppPort;
  /** manifest 最小面（fileUtils 定位插件目录） */
  readonly manifest: KnowledgeManifest;
}
