/**
 * 运行时日志的采集面（从 02 `diagnosticService` 摘出来的最完整一套）。
 *
 * 它比另外两家多做的事，正是排查线上故障最需要的：
 *   1. 包装 `console.error / console.warn`，把「被 catch 吞掉、只留一行控制台」的错误也收进来；
 *   2. 监听 `window.onerror` 与 `unhandledrejection` —— 未捕获异常此前完全看不到；
 *   3. 外部签名过滤（Dataview 索引锁文件之类）与「明确属于其他插件」过滤，避免刷屏误报；
 *   4. 记录最近 N 条操作上下文，报错时一起写进 detail（"当时在干什么"比堆栈更有用）；
 *   5. 同一条错误 8 秒内只弹一次 Notice，故障显形但不糊屏。
 *
 * 关键判断（沿 02 的结论）：本插件生产构建是单一 main.js 压缩包，堆栈里**不含插件 id**，
 * 所以不能反过来要求"堆栈必须带本插件前缀"——那会把本插件自己的未捕获异常静默丢弃
 * （历史上真发生过：视图黑屏 + 诊断日志空白）。只做「排除已知外部」，不做「必须命中自己」。
 *
 * 写入口径：统一写入 `core/log/runtime-log.ts` 的唯一 store，不再各自维护环形数组。
 */
import { Notice } from "obsidian";
import { record, type LogLevel } from "./runtime-log.ts";

/** 已知外部签名（白名单式排除，避免刷屏） */
const FOREIGN_SIGNATURES = [
  "Cannot index file", // Dataview: failableImport 索引被锁文件失败
  "failableImport",
  "Failed to index file",
];

/** 本插件自己的 console 前缀（搬进来的三件套各有历史前缀，全部认） */
const OWN_PREFIXES = [
  "[Workbench]",
  "[workbench]",
  "[HighlightBlocks]",
  "[Highlights]", // 02 新版前缀
  "[HB]",
  "[Vault]",
  "[HDD]",
];

const CONTEXT_MAX = 10;
const NOTICE_DEDUP_MS = 8000;
const LOG_SELF_PREFIX = "[Workbench][log]";

const recentContext: string[] = [];
let cleanup: (() => void) | null = null;

/** 记一条操作上下文（"最近做了什么"），报错时会随 detail 一起落盘。 */
export function pushLogContext(context: string): void {
  try {
    recentContext.push(`[${new Date().toLocaleTimeString()}] ${context}`);
    if (recentContext.length > CONTEXT_MAX) recentContext.shift();
  } catch {
    /* 日志自身的上下文记录失败不值得影响业务 */
  }
}

function contextSnapshot(): string {
  return recentContext.length ? recentContext.join("\n") : "（无最近上下文）";
}

function fmt(a: unknown): string {
  if (a instanceof Error) return a.stack || a.message || String(a);
  if (typeof a === "string") return a;
  try {
    return JSON.stringify(a);
  } catch {
    return String(a);
  }
}

function isForeign(msg: string): boolean {
  return FOREIGN_SIGNATURES.some((s) => msg.includes(s));
}

/** 明确属于「其他插件」：堆栈/文件名里有 plugins/<id>/ 且不是本插件 */
function isOtherPlugin(msg: string, pluginId: string): boolean {
  const m = msg.match(/plugins\/([^/]+)\//);
  if (!m) return false;
  return m[1] !== pluginId;
}

/**
 * 不经过 console 直接写入（有些路径必须留痕，但不想污染控制台）。
 * 供搬迁件里的 `recordDiagnostic` 转调。
 */
export function recordLog(level: LogLevel, message: string, context = "record"): void {
  record(level, message, undefined, context);
}

/** 安装采集器（幂等）。`pluginId` 用于区分"其他插件"的错误。 */
export function installLogCapture(pluginId: string): void {
  if (cleanup) return;

  // 用 globalThis.console 取值而不是裸 console.error：
  // 若将来打开 esbuild 的 drop:['console']，裸引用会被整条替换成 void 0，
  // 包装函数里的 origError(...) 就变成 void 0(...) → "t is not a function"，把所有输出拖死。
  const native = globalThis.console;
  const origError = native.error.bind(native);
  const origWarn = native.warn.bind(native);

  const matchesOwn = (first: string): boolean => OWN_PREFIXES.some((p) => first.includes(p));

  native.error = (...args: unknown[]) => {
    const first = typeof args[0] === "string" ? args[0] : "";
    if (matchesOwn(first)) record("error", args.map(fmt).join(" "), undefined, "console.error");
    origError(...args);
  };

  native.warn = (...args: unknown[]) => {
    const first = typeof args[0] === "string" ? args[0] : "";
    if (matchesOwn(first)) record("warn", args.map(fmt).join(" "), undefined, "console.warn");
    origWarn(...args);
  };

  const noticeDedup = new Map<string, number>();
  const shouldNotice = (key: string): boolean => {
    const now = Date.now();
    const last = noticeDedup.get(key) ?? 0;
    if (now - last < NOTICE_DEDUP_MS) return false;
    noticeDedup.set(key, now);
    return true;
  };

  const onError = (e: ErrorEvent) => {
    const errObj = e.error as Error | undefined;
    const stack = errObj?.stack ?? "";
    const msg = (errObj && (stack || errObj.message)) || e.message || String(e);
    if (isForeign(msg)) return;
    if (isOtherPlugin(msg, pluginId) || isOtherPlugin(stack, pluginId)) return;
    const hint = msg.includes("is not a function")
      ? "\n提示：此错误发生在压缩代码中，请在 Obsidian 控制台勾选「Preserve log」并在错误发生时查看完整堆栈。"
      : "";
    record("error", "未捕获异常", `最近上下文：\n${contextSnapshot()}\n\n原始错误：\n${msg}${hint}`, "window.onerror");
    origError(`${LOG_SELF_PREFIX}[未捕获] ${msg}`);
    if (shouldNotice(msg)) {
      try {
        new Notice(`⚠️ 工作台运行出错（已记入日志）：${String(msg).split("\n")[0] || "未知错误"}`);
      } catch (e2) {
        origWarn(`${LOG_SELF_PREFIX}错误提示弹窗失败`, e2);
      }
    }
  };

  const onReject = (e: PromiseRejectionEvent) => {
    const reason = e.reason as { message?: string; stack?: string } | undefined;
    const stack = typeof reason?.stack === "string" ? reason.stack : "";
    const msg: string = reason?.message || stack || String(e.reason);
    if (isForeign(msg)) return;
    if (isOtherPlugin(msg, pluginId) || isOtherPlugin(stack, pluginId)) return;
    record(
      "error",
      "未处理的 Promise 拒绝",
      `最近上下文：\n${contextSnapshot()}\n\n原始错误：\n${msg}${stack && stack !== msg ? `\n\n堆栈：\n${stack}` : ""}`,
      "unhandledrejection",
    );
    // 控制台也带堆栈：日志面板只显示 message，排查时需要在控制台看位置
    origError(`${LOG_SELF_PREFIX}[未捕获 Promise] ${msg}${stack && stack !== msg ? `\n${stack}` : ""}`);
    if (shouldNotice(msg)) {
      try {
        new Notice(`⚠️ 工作台有未处理的 Promise 拒绝（已记入日志）：${String(msg).split("\n")[0] || "未知错误"}`);
      } catch (e2) {
        origWarn(`${LOG_SELF_PREFIX}错误提示弹窗失败`, e2);
      }
    }
  };

  window.addEventListener("error", onError);
  window.addEventListener("unhandledrejection", onReject);

  cleanup = () => {
    native.error = origError;
    native.warn = origWarn;
    window.removeEventListener("error", onError);
    window.removeEventListener("unhandledrejection", onReject);
  };
}

/** 还原 console 与监听（插件卸载时调用，避免副作用）。 */
export function uninstallLogCapture(): void {
  if (cleanup) {
    try {
      cleanup();
    } catch (e) {
      console.debug("[Workbench][log] 采集器卸载失败:", e);
    }
    cleanup = null;
  }
}
