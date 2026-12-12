/**
 * 静默失败也要留痕（2026-11-16，与高亮块 `utils/swallow.ts` 同款机制）。
 *
 * 为什么需要：本插件原本有 **92 处** `catch {}` / `catch (e) {}` 空吞异常。绝大多数是
 * "探测失败就回退"的合理降级，但真出问题时**在「错误日志」里一个字都看不到**，
 * 用户只能描述"某个功能没反应"，我们只能猜。这里把它统一成一句话：
 * 吞可以，但要留下「谁在哪吞的」。
 *
 * 三条约束（否则补痕本身会变成新问题）：
 * 1. **限流**：同一站点 60 秒内只上报一次 —— 渲染/滚动类代码每帧都可能失败，
 *    全量上报会把日志面板刷满，反而冲掉真正的首错。
 * 2. **不动控制流**：调用方 catch 后返回什么、继续做什么，一律不变。
 * 3. **不递归**：`error-log.ts` 自己内部的失败不回到这里（否则日志服务自己吞自己）。
 */
import { logWarn } from "./error-log";

const lastReportedAt = new Map<string, number>();
/** 同一站点两次上报的最小间隔（毫秒） */
const THROTTLE_MS = 60_000;

/** 把任意异常压成一行短说明（日志里只留一句，不堆栈） */
function brief(e: unknown): string {
    if (e instanceof Error) return e.message || e.name;
    if (typeof e === "string") return e;
    try {
        return JSON.stringify(e);
    } catch {
        return String(e);
    }
}

/**
 * 吞掉一个异常，但留下痕迹。
 *
 * @param tag 站点标识，建议 `模块名:动作`（如 `backup-store:read`），**不要用行号**——
 *            行号会漂，日志里对不上代码。
 * @param e   捕获到的异常
 */
export function swallow(tag: string, e: unknown): void {
    const text = brief(e);
    // console 一律打（debug 级不吵人）
    console.debug(`[HDD] 忽略异常 ${tag}: ${text}`);

    const now = Date.now();
    const last = lastReportedAt.get(tag) ?? 0;
    if (now - last < THROTTLE_MS) return;
    lastReportedAt.set(tag, now);
    logWarn(`已忽略异常 · ${tag}`, text);
}

/** 仅测试用：重置限流窗口 */
export function __resetSwallowThrottle(): void {
    lastReportedAt.clear();
}
