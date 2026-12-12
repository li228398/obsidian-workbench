/**
 * 阅读路标（Reading Waypoint）—— 纯函数核心，不依赖 Obsidian，可在 tests 下直接跑。
 *
 * 形态（2026-10-10 用户拍板）：
 *   - **插入单独一行**作为路标（不是挂在标题下的属性），位置＝光标所在行的下一行。
 *   - 行内容＝**时间戳前缀 + 自己的话**：
 *       可见：`> 🧭 10-10 14:32 这段让我很受触动`
 *       隐藏：`%%hw:2026-10-10 14:32 这段让我很受触动%%`
 *   - 同年省略年份（`10-10 14:32`，侧边栏更紧凑）；**跨年自动补年份**
 *     （`2025-12-31 23:59`），否则隔年回看会误读成今年。
 *
 * 为什么标记行本身就是权威源（不再另建索引文件）：
 *   插件明确忌讳"新增持久化文件"（第 4 份原子写 = 备份 / Sync 合并 / 丢数据风险），
 *   而收藏库那套原子写 + LWW 合并是为「节点树」设计的，塞进路标要动数据层契约。
 *   标记行跟着笔记走：移动 / 重命名 / 同步都不丢，改坏了也能自愈（重新扫一遍即可）。
 */

export type WaypointLineMode = "visible" | "hidden";

/** 一条路标（扫描出来的运行时视图）。 */
export interface Waypoint {
    filePath: string;
    /** 0 基行号 */
    line: number;
    /** 时间戳（ms）。缺年份的可见行按 fallbackYear 推；解析不出则为 null */
    ts: number | null;
    /** 自己的话 */
    text: string;
    /** 原始整行（编辑 / 删除时按原文匹配，避免误伤） */
    raw: string;
}

/** 可见行前缀（`>` 引用块 + 路标图标），阅读视图里看得见 */
const VISIBLE_PREFIX = "> 🧭";
/** 隐藏行：%% 注释，阅读视图不可见、不进任何索引（沿用 %%ht:%% / %%hd-bm:%% 惯例） */
const HIDDEN_PREFIX = "%%hw:";
const HIDDEN_SUFFIX = "%%";

/** `MM-DD HH:mm` 或 `YYYY-MM-DD HH:mm`（秒可选） */
const STAMP_RE = /^(\d{4}-\d{2}-\d{2}|\d{2}-\d{2})[ T](\d{2}:\d{2})(?::(\d{2}))?$/;

function pad2(n: number): string {
    return String(n).padStart(2, "0");
}

/** 本地时间 → `YYYY-MM-DD HH:mm` */
export function stampFull(ts: number): string {
    const d = new Date(ts);
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/**
 * 显示用时间戳：同年省略年份（`10-10 14:32`），跨年补年份（`2025-12-31 23:59`）。
 * @param now 参照"今年"的时间点，默认当前
 */
export function stampShort(ts: number, now: number = Date.now()): string {
    const d = new Date(ts);
    const n = new Date(now);
    const md = `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
    const hm = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
    return d.getFullYear() === n.getFullYear() ? `${md} ${hm}` : `${d.getFullYear()}-${md} ${hm}`;
}

/** 构造一行路标。text 为空时退化成只有时间戳（仍是一行合法路标）。 */
export function buildWaypointLine(
    ts: number,
    text: string,
    mode: WaypointLineMode,
    now: number = Date.now()
): string {
    const body = text.trim();
    if (mode === "hidden") {
        return `${HIDDEN_PREFIX}${stampFull(ts)}${body ? " " + body : ""}${HIDDEN_SUFFIX}`;
    }
    return `${VISIBLE_PREFIX} ${stampShort(ts, now)}${body ? " " + body : ""}`;
}

/** 把时间戳段解析成 ms；`MM-DD`（无年份）时用 fallbackYear。解析失败返回 null。 */
function parseStamp(datePart: string, hm: string, sec: string | undefined, fallbackYear: number): number | null {
    let y: number;
    let mo: number;
    let d: number;
    if (/^\d{4}-/.test(datePart)) {
        const p = datePart.split("-");
        y = Number(p[0]);
        mo = Number(p[1]);
        d = Number(p[2]);
    } else {
        const p = datePart.split("-");
        y = fallbackYear;
        mo = Number(p[0]);
        d = Number(p[1]);
    }
    const [hh, mm] = hm.split(":").map(Number);
    if (!Number.isFinite(y) || !Number.isFinite(mo) || !Number.isFinite(d)) return null;
    if (!Number.isFinite(hh) || !Number.isFinite(mm)) return null;
    const t = new Date(y, mo - 1, d, hh, mm, sec ? Number(sec) : 0, 0);
    const v = t.getTime();
    return Number.isFinite(v) ? v : null;
}

/**
 * 解析一行路标（不关心行号）。
 * @param fallbackYear 可见行省略年份时按它补全（通常传当前年）
 */
export function parseWaypointLine(
    line: string,
    fallbackYear: number = new Date().getFullYear()
): { ts: number | null; text: string } | null {
    const s = line.trim();

    // 隐藏：%%hw:2026-10-10 14:32 我的话%%
    if (s.startsWith(HIDDEN_PREFIX) && s.endsWith(HIDDEN_SUFFIX)) {
        const inner = s.slice(HIDDEN_PREFIX.length, s.length - HIDDEN_SUFFIX.length).trim();
        return splitStampAndText(inner, fallbackYear);
    }
    // 可见：> 🧭 10-10 14:32 我的话
    if (s.startsWith(VISIBLE_PREFIX)) {
        const rest = s.slice(VISIBLE_PREFIX.length).trim();
        return splitStampAndText(rest, fallbackYear);
    }
    return null;
}

/** 从「时间戳 + 余下文字」里切出两段（时间戳段可能是 MM-DD 或 YYYY-MM-DD + HH:mm[:ss]）。 */
function splitStampAndText(
    rest: string,
    fallbackYear: number
): { ts: number | null; text: string } {
    // 时间戳段的形状固定：日期 + 空白 + 时:分[:秒]，后面才是自己的话
    const m = /^(\d{4}-\d{2}-\d{2}|\d{2}-\d{2})[ T](\d{2}:\d{2})(?::(\d{2}))?(?:\s+([\s\S]*))?$/.exec(rest);
    if (!m) return { ts: null, text: rest.trim() };
    const ts = parseStamp(m[1], m[2], m[3], fallbackYear);
    return { ts, text: (m[4] ?? "").trim() };
}

/** 该行是不是一条路标（两种形态都认）。 */
export function isWaypointLine(line: string): boolean {
    return parseWaypointLine(line) !== null;
}

/** 在 atLine（0 基）**之后**插入一行，返回新行数组与插入位置。 */
export function insertLineAfter(
    lines: string[],
    atLine: number,
    newLine: string
): { lines: string[]; insertedAt: number } {
    const idx = Math.max(0, Math.min(atLine, lines.length - 1)) + 1;
    const out = [...lines];
    out.splice(idx, 0, newLine);
    return { lines: out, insertedAt: idx };
}

/** 扫描一个文件的全部路标（按行号升序）。 */
export function scanWaypoints(
    lines: string[],
    filePath: string,
    fallbackYear: number = new Date().getFullYear()
): Waypoint[] {
    const out: Waypoint[] = [];
    for (let i = 0; i < lines.length; i++) {
        const parsed = parseWaypointLine(lines[i], fallbackYear);
        if (!parsed) continue;
        out.push({ filePath, line: i, ts: parsed.ts, text: parsed.text, raw: lines[i] });
    }
    return out;
}

/** 按时间倒序（最近的在前）；无时间戳的排最后（时间戳是路标的排序依据）。 */
export function sortByTimeDesc(list: Waypoint[]): Waypoint[] {
    return [...list].sort((a, b) => {
        if (a.ts === null && b.ts === null) return a.line - b.line;
        if (a.ts === null) return 1;
        if (b.ts === null) return -1;
        return b.ts - a.ts;
    });
}

/** 按文件聚合（文件内再按行号升序，保持笔记里的先后顺序）。 */
export function groupByFile(list: Waypoint[]): Array<{ filePath: string; items: Waypoint[] }> {
    const map = new Map<string, Waypoint[]>();
    for (const w of list) {
        const arr = map.get(w.filePath) ?? [];
        arr.push(w);
        map.set(w.filePath, arr);
    }
    return [...map.entries()]
        .map(([filePath, items]) => ({
            filePath,
            items: [...items].sort((a, b) => a.line - b.line),
        }))
        .sort((a, b) => b.items.length - a.items.length || a.filePath.localeCompare(b.filePath, "zh"));
}

/** 用旧行原文替换成新行（编辑"自己的话"时用；找不到原文返回 null）。 */
export function replaceLine(
    lines: string[],
    line: number,
    raw: string,
    newLine: string
): string[] | null {
    if (line < 0 || line >= lines.length) return null;
    if (lines[line] !== raw) return null; // 文件已被改动，拒绝写回（防误伤）
    const out = [...lines];
    out[line] = newLine;
    return out;
}

/** 删掉一行（按原文校验）。 */
export function removeLine(lines: string[], line: number, raw: string): string[] | null {
    if (line < 0 || line >= lines.length) return null;
    if (lines[line] !== raw) return null;
    const out = [...lines];
    out.splice(line, 1);
    return out;
}
