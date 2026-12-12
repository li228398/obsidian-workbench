/**
 * 超级大纲：错误与运行日志（独立数据文件 `error-log.json`）。
 *
 * 为什么单独一个模块 + 单独一个数据文件：
 * 1. 对齐另外两个插件：高亮块有 `LogService`（写进 data.json 的 `highlight-blocks-logs`），
 *    更好的仓库有 `ErrorLogManager`（`ui/error-log-panel`）。超级大纲此前只有散落的
 *    `console.error` / `Notice`，用户看不到「到底出过什么问题」——这里补齐。
 * 2. 为什么不像高亮块那样塞进 data.json：日志写入极高频，而 data.json 同时承载用户设置，
 *    两边裸写会互相覆盖。书库（folder-books.json）/ 大纲收藏（heading-bookmarks.json）
 *    已经因为同样的理由各用一个独立文件，这里沿用同一约定，与之保持一致。
 *
 * 持久化策略（复用 FolderBookStore 的套路）：800ms 防抖 + 写盘串行链 +
 * 「先写临时文件，再把旧文件改名让位，最后改名顶上」，保证任何时刻磁盘上都有一份完整数据。
 * 任何一步失败都不抛出，只回落到控制台 —— 日志系统自身绝不能拖垮插件启动。
 */
import { App, Notice, PluginManifest } from "obsidian";

export type ErrorLogLevel = "error" | "warn" | "info";

export interface ErrorLogEntry {
    id: string;
    /** 毫秒时间戳（排序 / 过滤用） */
    ts: number;
    /** 本地化时间文本（写盘时固化，渲染时不必再 new Date） */
    time: string;
    level: ErrorLogLevel;
    message: string;
    /** 堆栈 / 上下文（可折叠展示） */
    detail?: string;
}

const LOG_FILE_NAME = "error-log.json";
const LOG_FORMAT_VERSION = 1;
/** 最多保留多少条（最新的在前）；超出即裁掉最旧的。 */
const MAX_ENTRIES = 300;
const SAVE_DEBOUNCE_MS = 800;
/** 单条消息 / 详情上限：一次异常不该把整份日志撑爆（对齐更好的仓库的 4000 上限）。 */
const MESSAGE_MAX = 2000;
const DETAIL_MAX = 4000;

interface ErrorLogData {
    version: number;
    entries: ErrorLogEntry[];
}

function createEmptyData(): ErrorLogData {
    return { version: LOG_FORMAT_VERSION, entries: [] };
}

/** 把任意值转成可读文本；Error 带上 stack（排查靠它）。 */
export function describeError(value: unknown): string {
    if (value instanceof Error) {
        return `${value.message}${value.stack ? `\n${value.stack}` : ""}`.trim();
    }
    if (typeof value === "string") return value;
    try {
        return JSON.stringify(value);
    } catch {
        return String(value);
    }
}

function clamp(text: string, max: number): string {
    return text.length > max ? `${text.slice(0, max)}…（已截断）` : text;
}

function formatTime(ts: number): string {
    return new Date(ts).toLocaleString("zh-CN", { hour12: false });
}

function makeEntry(level: ErrorLogLevel, message: string, detail?: string, ts = Date.now()): ErrorLogEntry {
    return {
        id: `${ts}-${Math.random().toString(36).slice(2, 8)}`,
        ts,
        time: formatTime(ts),
        level,
        message: clamp(String(message ?? ""), MESSAGE_MAX),
        detail: detail === undefined ? undefined : clamp(String(detail), DETAIL_MAX),
    };
}

/** 读盘解析：逐条校验，脏数据丢弃而不是整份报废（日志损坏不值得打断启动）。 */
function parseData(raw: string): ErrorLogData {
    const probe = JSON.parse(raw) as Partial<ErrorLogData>;
    const list = Array.isArray(probe?.entries) ? probe.entries : [];
    const entries: ErrorLogEntry[] = [];
    for (const item of list) {
        if (!item || typeof item !== "object") continue;
        const e = item as Partial<ErrorLogEntry>;
        const level: ErrorLogLevel =
            e.level === "error" || e.level === "warn" || e.level === "info" ? e.level : "info";
        const ts = typeof e.ts === "number" && Number.isFinite(e.ts) ? e.ts : 0;
        entries.push({
            id: typeof e.id === "string" && e.id ? e.id : `${ts}-${entries.length}`,
            ts,
            time: typeof e.time === "string" && e.time ? e.time : formatTime(ts || Date.now()),
            level,
            message: String(e.message ?? ""),
            detail: typeof e.detail === "string" ? e.detail : undefined,
        });
        if (entries.length >= MAX_ENTRIES) break;
    }
    return { version: LOG_FORMAT_VERSION, entries };
}

export class ErrorLogStore {
    private readonly app: App;
    private readonly filePath: string;
    private data: ErrorLogData = createEmptyData();
    private saveTimer: ReturnType<typeof setTimeout> | null = null;
    /** 写盘串行链：避免并发 saveNow 互相踩踏。 */
    private saveChain: Promise<void> | null = null;
    private readonly listeners = new Set<() => void>();

    constructor(app: App, manifest: PluginManifest) {
        const dir = manifest.dir ?? `${app.vault.configDir}/plugins/${manifest.id}`;
        this.app = app;
        this.filePath = `${dir}/${LOG_FILE_NAME}`;
    }

    // ===== 生命周期 =====

    async load(): Promise<void> {
        try {
            const adapter = this.app.vault.adapter;
            // 清理上次「写盘中途被强杀」残留的 tmp（persist 的 catch 只在写盘抛错时才有机会跑）
            await this.cleanupTempFiles();
            if (!(await adapter.exists(this.filePath))) {
                this.data = createEmptyData();
                return;
            }
            const raw = await adapter.read(this.filePath);
            try {
                this.data = parseData(raw);
            } catch (e) {
                console.error("[HDD][ErrorLog] 日志文件损坏，尝试 .bak / 重置为空日志:", e);
                this.data = (await this.readBak()) ?? createEmptyData();
            }
        } catch (e) {
            console.error("[HDD][ErrorLog] 加载日志失败，使用空日志:", e);
            this.data = createEmptyData();
        }
    }

    /** 主文件不可用时的兜底：读上一次原子写的 .bak（坏掉也不抛，返回 null） */
    private async readBak(): Promise<ErrorLogData | null> {
        try {
            const adapter = this.app.vault.adapter;
            const bakPath = `${this.filePath}.bak`;
            if (!(await adapter.exists(bakPath))) return null;
            return parseData(await adapter.read(bakPath));
        } catch {
            return null;
        }
    }

    /** 清理原子写中断残留的 `error-log.json.<rand>.tmp`；任何失败都静默 */
    private async cleanupTempFiles(): Promise<void> {
        try {
            const adapter = this.app.vault.adapter;
            const dir = this.filePath.split("/").slice(0, -1).join("/");
            const listed = await adapter.list(dir);
            const prefix = `${LOG_FILE_NAME}.`;
            for (const p of listed?.files ?? []) {
                const base = p.split("/").pop() ?? "";
                if (!base.startsWith(prefix) || !base.endsWith(".tmp")) continue;
                try {
                    await adapter.remove(p);
                } catch (e) {
                  // 日志服务自身失败：只走原生 console，绝不回调 logWarn（会自我递归）
                  console.debug('[HDD] 日志服务内部忽略异常:', e)
                }
            }
        } catch (e) {
          // 日志服务自身失败：只走原生 console，绝不回调 logWarn（会自我递归）
          console.debug('[HDD] 日志服务内部忽略异常:', e)
        }
    }

    /** 数据变更订阅（面板据此重绘）。 */
    onDidChange(fn: () => void): () => void {
        this.listeners.add(fn);
        return () => {
            this.listeners.delete(fn);
        };
    }

    private notifyChange(): void {
        for (const fn of this.listeners) {
            try {
                fn();
            } catch (e) {
                console.error("[HDD][ErrorLog] 订阅回调异常:", e);
            }
        }
    }

    // ===== 写入 =====

    add(level: ErrorLogLevel, message: string, detail?: string): void {
        this.data.entries.unshift(makeEntry(level, message, detail));
        if (this.data.entries.length > MAX_ENTRIES) {
            this.data.entries.length = MAX_ENTRIES;
        }
        this.notifyChange();
        this.scheduleSave();
    }

    clear(): void {
        if (this.data.entries.length === 0) return;
        this.data.entries = [];
        this.notifyChange();
        this.scheduleSave();
    }

    // ===== 查询 =====

    getAll(): ErrorLogEntry[] {
        return this.data.entries.slice();
    }

    getCount(): number {
        return this.data.entries.length;
    }

    // ===== 持久化 =====

    private scheduleSave(): void {
        if (this.saveTimer !== null) clearTimeout(this.saveTimer);
        this.saveTimer = setTimeout(() => {
            this.saveTimer = null;
            void this.saveNow();
        }, SAVE_DEBOUNCE_MS);
    }

    async saveNow(): Promise<void> {
        const prev = this.saveChain;
        const current = (async () => {
            if (prev) {
                try {
                    await prev;
                } catch (e) {
                  // 日志服务自身失败：只走原生 console，绝不回调 logWarn（会自我递归）
                  console.debug('[HDD] 日志服务内部忽略异常:', e)
                }
            }
            await this.persist();
        })();
        this.saveChain = current;
        try {
            await current;
        } finally {
            if (this.saveChain === current) this.saveChain = null;
        }
    }

    private async persist(): Promise<void> {
        if (this.saveTimer !== null) {
            clearTimeout(this.saveTimer);
            this.saveTimer = null;
        }
        const adapter = this.app.vault.adapter;
        const dir = this.filePath.split("/").slice(0, -1).join("/");
        const tmpPath = `${this.filePath}.${Date.now().toString(36)}${Math.random()
            .toString(36)
            .slice(2, 8)}.tmp`;
        const bakPath = `${this.filePath}.bak`;
        try {
            const payload = JSON.stringify(this.data, null, 2);
            if (dir && !(await adapter.exists(dir))) await adapter.mkdir(dir);
            await adapter.write(tmpPath, payload);

            // 让位而非删除：保证"任何时刻磁盘上都有一份完整数据"
            let movedAside = false;
            if (await adapter.exists(this.filePath)) {
                if (await adapter.exists(bakPath)) {
                    try {
                        await adapter.remove(bakPath);
                    } catch (e) {
                      // 日志服务自身失败：只走原生 console，绝不回调 logWarn（会自我递归）
                      console.debug('[HDD] 日志服务内部忽略异常:', e)
                    }
                }
                await adapter.rename(this.filePath, bakPath);
                movedAside = true;
            }
            try {
                await adapter.rename(tmpPath, this.filePath);
            } catch (e) {
                if (movedAside) {
                    try {
                        await adapter.rename(bakPath, this.filePath);
                    } catch (e) {
                      // 日志服务自身失败：只走原生 console，绝不回调 logWarn（会自我递归）
                      console.debug('[HDD] 日志服务内部忽略异常:', e)
                    }
                }
                throw e;
            }
            try {
                if (await adapter.exists(bakPath)) await adapter.remove(bakPath);
            } catch (e) {
              // 日志服务自身失败：只走原生 console，绝不回调 logWarn（会自我递归）
              console.debug('[HDD] 日志服务内部忽略异常:', e)
            }
        } catch (e) {
            // 注意：这里刻意不 new Notice —— 日志写盘失败不值得打断用户操作。
            console.error("[HDD][ErrorLog] 保存日志失败:", e);
            try {
                if (await adapter.exists(tmpPath)) await adapter.remove(tmpPath);
            } catch (e) {
              // 日志服务自身失败：只走原生 console，绝不回调 logWarn（会自我递归）
              console.debug('[HDD] 日志服务内部忽略异常:', e)
            }
        }
    }
}

// ===== 单例与便捷函数 =====

let store: ErrorLogStore | null = null;

/**
 * store 就绪前产生的日志先攒在这里，`initErrorLog` 完成后补录。
 * 没有它，onload 早期（例如加载设置）的报错会直接丢掉。
 */
const pending: Array<{ level: ErrorLogLevel; message: string; detail?: string }> = [];
const PENDING_MAX = 100;

export async function initErrorLog(app: App, manifest: PluginManifest): Promise<ErrorLogStore> {
    const s = new ErrorLogStore(app, manifest);
    await s.load();
    store = s;
    const queued = pending.splice(0, pending.length);
    for (const p of queued) s.add(p.level, p.message, p.detail);
    return s;
}

export function getErrorLog(): ErrorLogStore | null {
    return store;
}

function record(level: ErrorLogLevel, message: string, detail?: string): void {
    if (store) {
        store.add(level, message, detail);
        return;
    }
    if (pending.length < PENDING_MAX) pending.push({ level, message, detail });
}

export function logError(message: string, detail?: string): void {
    record("error", message, detail);
}

export function logWarn(message: string, detail?: string): void {
    record("warn", message, detail);
}

export function logInfo(message: string, detail?: string): void {
    record("info", message, detail);
}

/** 供 UI 提示用：日志里是否有错误级条目。 */
export function hasErrors(): boolean {
    return store ? store.getAll().some((e) => e.level === "error") : false;
}

/** 仅用于「日志文件被占满」之类的一次性提示，避免各处重复 new Notice。 */
export function noticeLogCleared(): void {
    new Notice("日志已清空");
}
