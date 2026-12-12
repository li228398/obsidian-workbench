/**
 * 更好的仓库：错误日志 —— 已并入统一运行时日志，本文件只做兼容指路。
 *
 * 合一前这里是「存储 + 便捷函数」的下沉层（为了不让数据层 import UI），
 * 但存储本身是内存 + 外部注入的 persistHooks，写盘策略散在装配层。
 * 现在存储统一交给 `core/log/runtime-log.ts`（原子写 + .bak + 串行链），
 * 本文件保留 `ErrorLogManager` 这个类名与全部方法签名，调用点零改动。
 */
import { record, getRuntimeLog, type LogEntry, type LogLevel } from "../../../../../core/log/runtime-log.ts";

/** 单条错误日志条目（01 的对外结构：时间字段叫 timestamp） */
export interface ErrorLogEntry {
  id: string;
  /** 本地化时间文本（展示用）。 */
  timestamp: string;
  /** 毫秒时间戳（日期范围筛选 / 排序用）。 */
  ts?: number;
  level: LogLevel;
  message: string;
  detail?: string;
  screenshot?: string; // base64 data URL
}

/**
 * 持久化钩子：已由 core 统一接管，保留类型与方法只为不打断既有装配代码。
 * （01 的 main 曾在这里注入「读/写 data.json」，现在日志有自己的文件，不再走 data.json。）
 */
export interface ErrorLogPersistHooks {
  load: () => Promise<ErrorLogEntry[]>;
  save: (entries: ErrorLogEntry[]) => Promise<void>;
}

function toLegacyEntry(e: LogEntry): ErrorLogEntry {
  return {
    id: e.id,
    timestamp: e.time,
    ts: e.ts,
    level: e.level,
    message: e.message,
    detail: e.detail,
    screenshot: e.screenshot,
  };
}

/** 全局错误日志管理器（单例，内部转调统一 store） */
export class ErrorLogManager {
  private static instance: ErrorLogManager | undefined;
  private persistHooks: ErrorLogPersistHooks | null = null;

  static getInstance(): ErrorLogManager {
    if (!ErrorLogManager.instance) ErrorLogManager.instance = new ErrorLogManager();
    return ErrorLogManager.instance;
  }

  add(level: LogLevel, message: string, detail?: string): void {
    record(level, message, detail, "changelog");
  }

  getAll(): ErrorLogEntry[] {
    return (getRuntimeLog()?.getAll() ?? []).map(toLegacyEntry);
  }

  getCount(): number {
    return getRuntimeLog()?.getCount() ?? 0;
  }

  clear(): void {
    getRuntimeLog()?.clear();
  }

  onChange(fn: () => void): () => void {
    return getRuntimeLog()?.onChange(fn) ?? (() => undefined);
  }

  /** 通知订阅者重绘（贴截图后由面板调用）。 */
  notify(): void {
    getRuntimeLog()?.notifyChange();
  }

  // ── 持久化：交棒给 core，这两个方法保留为空实现以免旧装配代码报错 ──

  setPersistHooks(hooks: ErrorLogPersistHooks | null): void {
    this.persistHooks = hooks;
  }

  async loadPersisted(): Promise<void> {
    // 历史由 core 在 `initRuntimeLog` 时整份读入并合并，这里无需再做一次
    void this.persistHooks;
  }

  async flush(): Promise<void> {
    await getRuntimeLog()?.saveNow();
  }
}

/** 便捷全局函数：从插件任何地方记录日志 */
export function logError(message: string, detail?: string): void {
  record("error", message, detail, "changelog");
}
export function logWarn(message: string, detail?: string): void {
  record("warn", message, detail, "changelog");
}
export function logInfo(message: string, detail?: string): void {
  record("info", message, detail, "changelog");
}

// ---- 终端调试开关（本仓未开启终端旁路，保留开关以兼容旧调用）----
let DEBUG = false;

export function setDebug(enabled: boolean): void {
  DEBUG = enabled;
}

export function getDebug(): boolean {
  return DEBUG;
}
