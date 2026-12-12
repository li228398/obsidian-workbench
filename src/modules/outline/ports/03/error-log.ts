/**
 * 超级大纲：错误与运行日志 —— 已并入统一运行时日志，本文件只做兼容指路。
 *
 * 合一前这里是一套独立实现（`error-log.json` + 800ms 防抖 + 原子写 + 启动前 pending 队列）。
 * 那套存储是全仓最稳的，已经作为唯一 core 的底层照搬进 `core/log/runtime-log.ts`；
 * 本文件保留原有导出名（`initErrorLog` / `getErrorLog` / `logError` / `ErrorLogStore` …），
 * 于是 03 搬迁件里的调用点一行都不用改，而数据落到统一位置 `cache/logs/runtime.json`。
 */
import { Notice, type App, type PluginManifest } from "obsidian";

import {
  RuntimeLogStore,
  describeError,
  flushRuntimeLog,
  getRuntimeLog,
  initRuntimeLog,
  logError as coreLogError,
  logInfo as coreLogInfo,
  logWarn as coreLogWarn,
  type LogEntry,
  type LogLevel,
} from "../../../../core/log/runtime-log.ts";

export type ErrorLogLevel = LogLevel;
/** 03 的条目结构与统一条目一致（多出来的 context / screenshot 只是可选字段）。 */
export type ErrorLogEntry = LogEntry;
export { describeError };

/** 装配根把 vault 读写面摘出来递给 core（模块层永远不见 App）。 */
function envOf(app: App, manifest: PluginManifest) {
  const dir = manifest.dir ?? `${app.vault.configDir}/plugins/${manifest.id}`;
  const adapter = app.vault.adapter;
  return {
    dir: `${dir}/cache/logs`,
    adapter: {
      exists: (p: string) => adapter.exists(p),
      read: (p: string) => adapter.read(p),
      write: (p: string, d: string) => adapter.write(p, d),
      remove: (p: string) => adapter.remove(p),
      rename: (a: string, b: string) => adapter.rename(a, b),
      mkdir: (p: string) => adapter.mkdir(p),
      list: async (p: string) => {
        const listed = await adapter.list(p);
        return { files: listed.files, folders: listed.folders };
      },
    },
  };
}

/**
 * 兼容壳：旧调用方拿到的是 `ErrorLogStore`，新实现里它就是统一 store 的薄包装。
 * 无外部调用点（本仓从未 init 过 03 的日志），保留是为了不删掉 03 的装配面。
 */
export class ErrorLogStore {
  constructor(private readonly inner: RuntimeLogStore) {}

  onDidChange(fn: () => void): () => void {
    return this.inner.onChange(fn);
  }

  add(level: LogLevel, message: string, detail?: string): void {
    this.inner.add(level, message, detail);
  }

  clear(): void {
    this.inner.clear();
  }

  getAll(): LogEntry[] {
    return this.inner.getAll();
  }

  getCount(): number {
    return this.inner.getCount();
  }

  saveNow(): Promise<void> {
    return this.inner.saveNow();
  }
}

export async function initErrorLog(app: App, manifest: PluginManifest): Promise<ErrorLogStore> {
  const store = await initRuntimeLog(envOf(app, manifest));
  return new ErrorLogStore(store);
}

export function getErrorLog(): ErrorLogStore | null {
  const store = getRuntimeLog();
  return store ? new ErrorLogStore(store) : null;
}

export function logError(message: string, detail?: string): void {
  coreLogError(message, detail, "outline");
}

export function logWarn(message: string, detail?: string): void {
  coreLogWarn(message, detail, "outline");
}

export function logInfo(message: string, detail?: string): void {
  coreLogInfo(message, detail, "outline");
}

/** 供 UI 提示用：日志里是否有错误级条目。 */
export function hasErrors(): boolean {
  return getRuntimeLog()?.hasErrors() ?? false;
}

/** 仅用于「日志被占满」之类的一次性提示，避免各处重复 new Notice。 */
export function noticeLogCleared(): void {
  new Notice("日志已清空");
}

export { flushRuntimeLog };
