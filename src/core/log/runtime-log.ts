/**
 * 运行时日志（错误 / 警告 / 信息）—— 三件套合一后的唯一实现。
 *
 * 为什么合成一份：合一前三家各写了一套，能力互补但互不相通——
 *   01 `core/log.ts` + `ui/error-log-panel.ts`：面板最全（日期范围 / 级别 / 复制 / 未读 badge / 截图），
 *      但存储是内存 + 外部注入钩子，写盘策略靠调用方；
 *   02 `services/diagnosticService.ts` + `diagnosticStore.ts`：**采集面最全**（console 包装 +
 *      window.onerror + unhandledrejection + 外部签名过滤 + Notice 去重 + 最近上下文），
 *      但存储是内存环形 200 + 独立文件，两套级别上限不同；
 *   03 `error-log.ts`：**存储最稳**（800ms 防抖 + 写盘串行链 + 临时文件 → 让位 → 顶上，
 *      任何时刻磁盘上都有一份完整数据 + .bak 兜底 + 残留 tmp 清理），但没人调 init，
 *      在本仓是「写了从未装配」的孤儿。
 *
 * 本文件取三者各自最强的一段拼起来：**采集用 02、存储用 03、面板用 01**（面板见 `./log-panel.ts`）。
 *
 * 分层纪律：
 *   - 本文件**不 import obsidian**（要能被 node 单测直接跑）；文件读写由装配根注入 `LogEnv`。
 *   - 三模块原有的 `logError / logWarn / logInfo` 全部保留为薄壳别名（各模块 ports 里转调这里），
 *     调用点零改动。
 *   - 日志不参与「一键清缓存」：它是故障现场，误删就再也复现不了。
 */

export type LogLevel = "error" | "warn" | "info";

/** 单条日志 */
export interface LogEntry {
  id: string;
  /** 毫秒时间戳（排序 / 日期筛选） */
  ts: number;
  /** 本地化时间文本（写盘时固化，渲染不必再 new Date） */
  time: string;
  level: LogLevel;
  message: string;
  /** 堆栈 / 上下文（可折叠展示，可复制） */
  detail?: string;
  /** 来源：`console.error` / `window.onerror` / `unhandledrejection` / 模块名 */
  context?: string;
  /** 用户手动粘的截图（base64 data URL），只存在内存，不写盘 */
  screenshot?: string;
}

/** 存储所需的最小文件能力（由装配根从 `app.vault.adapter` 摘出来） */
export interface LogAdapter {
  exists(path: string): Promise<boolean>;
  read(path: string): Promise<string>;
  write(path: string, data: string): Promise<void>;
  remove(path: string): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  mkdir?(path: string): Promise<void>;
  /** 仅用于清理中断残留的 tmp；缺省时跳过清理 */
  list?(dir: string): Promise<{ files: string[]; folders: string[] }>;
}

export interface LogEnv {
  /** 日志目录（相对 vault 根的绝对路径），如 `.obsidian/plugins/obsidian-workbench/cache/logs` */
  dir: string;
  adapter: LogAdapter;
}

const LOG_FILE_NAME = "runtime.json";
const FORMAT_VERSION = 2;
/** 最多保留多少条（新的在前）；超出裁掉最旧的。取 03 的 300。 */
const MAX_ENTRIES = 300;
const SAVE_DEBOUNCE_MS = 800;
/** 单条消息 / 详情上限：一次异常不该把整份日志撑爆。 */
const MESSAGE_MAX = 2000;
const DETAIL_MAX = 4000;
/** 落盘时 info 最多保留多少条（防止 info 刷屏把 error 挤出磁盘）。 */
const INFO_PERSIST_MAX = 80;
/** init 完成前最多攒多少条（onload 早期的报错不能丢）。 */
const PENDING_MAX = 100;

interface LogData {
  version: number;
  entries: LogEntry[];
}

function createEmptyData(): LogData {
  return { version: FORMAT_VERSION, entries: [] };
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
  try {
    return new Date(ts).toLocaleString("zh-CN", { hour12: false });
  } catch {
    return new Date(ts).toISOString();
  }
}

function makeEntry(
  level: LogLevel,
  message: string,
  detail?: string,
  context?: string,
  ts = Date.now(),
): LogEntry {
  return {
    id: `${ts}-${Math.random().toString(36).slice(2, 8)}`,
    ts,
    time: formatTime(ts),
    level,
    message: clamp(String(message ?? ""), MESSAGE_MAX),
    detail: detail === undefined ? undefined : clamp(String(detail), DETAIL_MAX),
    context,
  };
}

/** 读盘解析：逐条校验，脏数据丢弃而不是整份报废（日志损坏不值得打断启动）。 */
function parseData(raw: string): LogData {
  const probe = JSON.parse(raw) as Partial<LogData>;
  const list = Array.isArray(probe?.entries) ? probe.entries : [];
  const entries: LogEntry[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const e = item as Partial<LogEntry>;
    const level: LogLevel = e.level === "error" || e.level === "warn" || e.level === "info" ? e.level : "info";
    const ts = typeof e.ts === "number" && Number.isFinite(e.ts) ? e.ts : 0;
    entries.push({
      id: typeof e.id === "string" && e.id ? e.id : `${ts}-${entries.length}`,
      ts,
      time: typeof e.time === "string" && e.time ? e.time : formatTime(ts || Date.now()),
      level,
      message: String(e.message ?? ""),
      detail: typeof e.detail === "string" ? e.detail : undefined,
      context: typeof e.context === "string" ? e.context : undefined,
    });
    if (entries.length >= MAX_ENTRIES) break;
  }
  return { version: FORMAT_VERSION, entries };
}

export class RuntimeLogStore {
  private data: LogData = createEmptyData();
  private env: LogEnv | null = null;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  /** 写盘串行链：避免并发 saveNow 互相踩踏。 */
  private saveChain: Promise<void> | null = null;
  private readonly listeners = new Set<() => void>();

  // ===== 生命周期 =====

  async load(env: LogEnv): Promise<void> {
    this.env = env;
    try {
      await this.cleanupTempFiles();
      const path = this.filePath();
      if (!(await env.adapter.exists(path))) {
        this.data = createEmptyData();
        return;
      }
      const raw = await env.adapter.read(path);
      try {
        this.data = parseData(raw);
      } catch (e) {
        console.debug("[Workbench] 日志文件损坏，尝试 .bak / 重置为空日志:", e);
        this.data = (await this.readBak()) ?? createEmptyData();
      }
    } catch (e) {
      console.debug("[Workbench] 加载日志失败，使用空日志:", e);
      this.data = createEmptyData();
    }
    this.notifyChange();
  }

  /** 是否已接上盘（未接上时只进内存 + pending，不写盘）。 */
  get ready(): boolean {
    return !!this.env;
  }

  get dir(): string | null {
    return this.env?.dir ?? null;
  }

  private filePath(): string {
    return `${this.env?.dir ?? ""}/${LOG_FILE_NAME}`;
  }

  /** 主文件不可用时的兜底：读上一次原子写的 .bak（坏掉也不抛，返回 null） */
  private async readBak(): Promise<LogData | null> {
    try {
      const env = this.env;
      if (!env) return null;
      const bakPath = `${this.filePath()}.bak`;
      if (!(await env.adapter.exists(bakPath))) return null;
      return parseData(await env.adapter.read(bakPath));
    } catch {
      return null;
    }
  }

  /** 清理原子写中断残留的 `runtime.json.<rand>.tmp`；任何失败都静默 */
  private async cleanupTempFiles(): Promise<void> {
    const env = this.env;
    if (!env?.adapter.list || !env.dir) return;
    try {
      const listed = await env.adapter.list(env.dir);
      const prefix = `${LOG_FILE_NAME}.`;
      for (const p of listed?.files ?? []) {
        const base = p.split("/").pop() ?? "";
        if (!base.startsWith(prefix) || !base.endsWith(".tmp")) continue;
        try {
          await env.adapter.remove(p);
        } catch (e) {
          console.debug("[Workbench] 日志服务内部忽略异常:", e);
        }
      }
    } catch (e) {
      console.debug("[Workbench] 日志服务内部忽略异常:", e);
    }
  }

  /** 数据变更订阅（面板据此重绘）。 */
  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  notifyChange(): void {
    for (const fn of this.listeners) {
      try {
        fn();
      } catch (e) {
        console.debug("[Workbench] 日志订阅回调异常:", e);
      }
    }
  }

  // ===== 写入 =====

  add(level: LogLevel, message: string, detail?: string, context?: string): LogEntry {
    const entry = makeEntry(level, message, detail, context);
    this.data.entries.unshift(entry);
    if (this.data.entries.length > MAX_ENTRIES) this.data.entries.length = MAX_ENTRIES;
    this.notifyChange();
    this.scheduleSave();
    return entry;
  }

  /** 给某条日志贴截图（只在内存；下次写盘会被 PERSIST 剥掉，见 persist）。 */
  attachScreenshot(id: string, dataUrl: string): boolean {
    const hit = this.data.entries.find((e) => e.id === id);
    if (!hit) return false;
    hit.screenshot = dataUrl;
    this.notifyChange();
    return true;
  }

  clear(): void {
    if (this.data.entries.length === 0) return;
    this.data.entries = [];
    this.notifyChange();
    this.scheduleSave();
  }

  // ===== 查询 =====

  getAll(): LogEntry[] {
    return this.data.entries.slice();
  }

  getCount(): number {
    return this.data.entries.length;
  }

  hasErrors(): boolean {
    return this.data.entries.some((e) => e.level === "error");
  }

  // ===== 持久化 =====

  private scheduleSave(): void {
    if (!this.env) return;
    if (this.saveTimer !== null) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      void this.saveNow();
    }, SAVE_DEBOUNCE_MS);
  }

  async saveNow(): Promise<void> {
    if (!this.env) return;
    const prev = this.saveChain;
    const current = (async () => {
      if (prev) {
        try {
          await prev;
        } catch (e) {
          console.debug("[Workbench] 日志服务内部忽略异常:", e);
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
    const env = this.env;
    if (!env) return;
    if (this.saveTimer !== null) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    const { adapter } = env;
    const filePath = this.filePath();
    const dir = env.dir;
    const tmpPath = `${filePath}.${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}.tmp`;
    const bakPath = `${filePath}.bak`;
    try {
      // 落盘时做两件事（沿 02 的经验，别让它被 info 刷满）：
      //   ① info 只留最近 INFO_PERSIST_MAX 条，且不参与挤占 error / warn 的额度；
      //   ② 截图是 base64，体积大且只在会话内看，不写盘。
      const real = this.data.entries.filter((e) => e.level !== "info");
      const infos = this.data.entries.filter((e) => e.level === "info").slice(0, INFO_PERSIST_MAX);
      const keep = new Set([...real, ...infos].map((e) => e.id));
      const ordered = this.data.entries.filter((e) => keep.has(e.id)).slice(0, MAX_ENTRIES);
      const payload = JSON.stringify(
        {
          version: FORMAT_VERSION,
          entries: ordered.map(({ screenshot: _drop, ...rest }) => rest),
        },
        null,
        2,
      );
      if (dir && adapter.mkdir && !(await adapter.exists(dir))) await adapter.mkdir(dir);
      await adapter.write(tmpPath, payload);

      // 让位而非删除：保证"任何时刻磁盘上都有一份完整数据"
      let movedAside = false;
      if (await adapter.exists(filePath)) {
        if (await adapter.exists(bakPath)) {
          try {
            await adapter.remove(bakPath);
          } catch (e) {
            console.debug("[Workbench] 日志服务内部忽略异常:", e);
          }
        }
        await adapter.rename(filePath, bakPath);
        movedAside = true;
      }
      try {
        await adapter.rename(tmpPath, filePath);
      } catch (e) {
        if (movedAside) {
          try {
            await adapter.rename(bakPath, filePath);
          } catch (inner) {
            console.debug("[Workbench] 日志服务内部忽略异常:", inner);
          }
        }
        throw e;
      }
      try {
        if (await adapter.exists(bakPath)) await adapter.remove(bakPath);
      } catch (e) {
        console.debug("[Workbench] 日志服务内部忽略异常:", e);
      }
    } catch (e) {
      // 刻意不 new Notice —— 日志写盘失败不值得打断用户操作。
      console.debug("[Workbench] 保存日志失败:", e);
      try {
        if (await adapter.exists(tmpPath)) await adapter.remove(tmpPath);
      } catch (inner) {
        console.debug("[Workbench] 日志服务内部忽略异常:", inner);
      }
    }
  }
}

// ===== 单例与便捷函数 =====

let store: RuntimeLogStore | null = null;

/** store 就绪前的日志先攒在这里，`initRuntimeLog` 完成后补录。 */
const pending: Array<{ level: LogLevel; message: string; detail?: string; context?: string }> = [];

export async function initRuntimeLog(env: LogEnv): Promise<RuntimeLogStore> {
  const s = new RuntimeLogStore();
  await s.load(env);
  store = s;
  const queued = pending.splice(0, pending.length);
  for (const p of queued) s.add(p.level, p.message, p.detail, p.context);
  return s;
}

export function getRuntimeLog(): RuntimeLogStore | null {
  return store;
}

export function record(level: LogLevel, message: string, detail?: string, context?: string): void {
  if (store) {
    store.add(level, message, detail, context);
    return;
  }
  if (pending.length < PENDING_MAX) pending.push({ level, message, detail, context });
}

export function logError(message: string, detail?: string, context?: string): void {
  record("error", message, detail, context);
}

export function logWarn(message: string, detail?: string, context?: string): void {
  record("warn", message, detail, context);
}

export function logInfo(message: string, detail?: string, context?: string): void {
  record("info", message, detail, context);
}

/** 供 UI 提示用：日志里是否有错误级条目。 */
export function hasErrors(): boolean {
  return store ? store.hasErrors() : false;
}

/** 卸载前刷盘（避免丢掉本次会话最后几条）。 */
export async function flushRuntimeLog(): Promise<void> {
  if (store) await store.saveNow();
}
