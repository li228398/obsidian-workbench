/**
 * 书籍条目的纯逻辑（2026-11-08）。
 *
 * 背景：用户要把「只看书籍」从作者汇总搬成独立视图，并且真实库里的《…》
 * 大量是**收录的文章 / 书评**，不能一概当书。于是识别分两档：
 *   · 显式标记 `短书籍：` → 已确认（marked）
 *   · 只有书名号          → 疑似（未标记，视图给角标 + 一键忽略）
 *
 * 另外「按日期分组」不再用文件修改日，而是**大纲条目的收录日期**：
 * 只读同一 vault 的 `.repo-dashboard/events.json`（更好的仓库写的），
 * 用 `paths + level + note` 精确匹配到条目，取最早一次收录日。
 * 读不到 / 结构不认识 → 返回空索引，视图降级成「无收录日期」，绝不报错。
 *
 * ⚠️ 本文件零 obsidian import：`tests/run-tests.mjs` 用 esbuild 把源码打 node 包，
 *    一旦 import obsidian 整包失败（与 domain-heading.ts 同一约束）。
 */
import { SHORT_BOOK_MARK_RE, hasShortBookMark, isBookTitle } from "./domain-heading";

export { hasShortBookMark };

/** 是否书籍条目候选（显式标记或含书名号）。 */
export function isBookEntryTitle(title: string): boolean {
    return isBookTitle(title);
}

/**
 * 书籍条目的三种身份。
 *
 * 2026-11-08 按用户真实库口径重定（原实现只看《》，判错了）：
 *   · 用户库里的「作者 | 《书名》」**大都是收录的书评 / 文章**，不是书；
 *   · 用户的短书籍来自**微信读书导出**，为省笔记数量把多本短书整合进一个文档，
 *     标题是**不带作者竖杠**的《书名》；
 *   · 那些**连书名号都没有**的导出条目，靠显式「短书籍：」标记才认得出。
 *
 * 所以判据是「作者竖杠 + 显式标记」，书名号只是弱信号。
 */
export type BookEntryKind = "confirmed" | "plain" | "review";

/**
 * 标题主体是不是「书名号标题」。
 *
 * 真实库里踩到的两个坑（2026-11-08 实测 1329 条含《》的标题）：
 *   · 《》出现在句子中间 —— `#### 2. 四大主干水系（严格对应《山海经》记载…）`
 *     这类标题是在**引用**书名，不是书籍条目，必须排除，否则视图里全是噪声。
 *   · 书名号包住的是标题**尾部**，前面是「作者 | 」—— `张三 | 《联邦司法》`
 *     这种是收录的文章（默认不列），但书名号确实在主体位置。
 *
 * 所以判据是：书名号在**主体位置**（开头），或前面是「短作者 + 竖杠」。
 */
export function hasBookTitleHead(title: string): boolean {
    const s = (title ?? "").trim();
    if (s.startsWith("《")) return true;
    return /^[^\s《|｜]{1,40}\s*[|｜]\s*《/.test(s);
}

/**
 * 标题里是否带**作者分隔符**（竖杠 / 全角竖杠）。
 *
 * 先把书名号包裹的内容整段去掉再看：
 *   · `《学问 | 郡县制溯源史》` → 竖杠在**书名内部**（副标题），不是作者分隔
 *   · `《社会学评论》 | 陈家建…`  → 竖杠在书名号**之外**，是「期刊 | 文章」
 *   · `《书名》 × 作者` → `×` 是作者/译者关系（真书），不算收录文章，故不判
 */
export function hasAuthorSeparator(title: string): boolean {
    const stripped = (title ?? "").replace(/《[^》]*》/g, "");
    return stripped.includes("|") || stripped.includes("｜");
}

/**
 * 判定一个标题是不是书籍条目，以及它是哪一种。
 *   · confirmed —— 带显式「短书籍：」标记（用户亲手确认过是书）
 *   · plain —— 书名号在主体位置 + 去掉书名号后无竖杠（微信读书导出的短书籍，**默认列出**）
 *   · review —— 书名号在主体位置 + 去掉书名号后有竖杠（收录的书评 / 文章，**默认不列出**）
 *   · null —— 不是书籍条目（无标记，或《》只出现在句子中间）
 */
export function classifyBookEntry(title: string): BookEntryKind | null {
    const s = title ?? "";
    if (hasShortBookMark(s)) return "confirmed";
    if (!isBookTitle(s)) return null;
    if (!hasBookTitleHead(s)) return null;
    return hasAuthorSeparator(s) ? "review" : "plain";
}

/**
 * 显示用书名：去掉「短书籍：」标记与最外层书名号，并折叠多余空白。
 * 例：`《短书籍：联邦司法》` → `联邦司法`；`张三 | 短书籍：联邦司法` 里取标题部分。
 */
export function cleanBookTitle(title: string): string {
    const original = (title ?? "").trim();
    let s = original.replace(SHORT_BOOK_MARK_RE, " ").replace(/\s+/g, " ").trim();
    const m = /^《([\s\S]*)》$/.exec(s);
    if (m) s = m[1].trim();
    return s || original;
}

/**
 * 与 events.json 的 `note` 对齐用的归一化标题。
 * 用户补上 `短书籍：` 标记后标题会变，归一时两边都去掉标记 → 仍能匹配上历史收录记录。
 */
export function normalizeForBookMatch(title: string): string {
    let s = (title ?? "").replace(SHORT_BOOK_MARK_RE, " ").replace(/\s+/g, " ").trim();
    const m = /^《([\s\S]*)》$/.exec(s);
    if (m) s = m[1].trim();
    return s;
}

/** 精确键：文件 + 层级 + 标题（层级用来区分同一文件里的同名 H1/H2）。 */
export function captureDateKey(filePath: string, level: number, title: string): string {
    return `${filePath}\u0000${level}\u0000${normalizeForBookMatch(title)}`;
}

/** 宽松键：文件 + 标题（老 events 没有 level 时兜底）。 */
function captureDateLooseKey(filePath: string, title: string): string {
    return `${filePath}\u0000${normalizeForBookMatch(title)}`;
}

export interface CaptureDateIndex {
    /** 文件 + 层级 + 标题 → 首次收录日 YYYY-MM-DD */
    exact: Map<string, string>;
    /** 文件 + 标题 → 首次收录日（忽略层级） */
    loose: Map<string, string>;
}

/**
 * 从 events.json 原始数据建收录日期索引。
 *
 * 只认「带 note + paths + 合法 date」的记录：合并/拆分事件没有 note，
 * 不参与匹配。同一 key 多次收录取**最早**那天（= 这篇最早进时间轴的日子）。
 */
export function buildCaptureDateIndex(raw: unknown): CaptureDateIndex {
    const exact = new Map<string, string>();
    const loose = new Map<string, string>();
    const obj = raw as { events?: unknown } | null;
    const arr = Array.isArray(raw) ? raw : Array.isArray(obj?.events) ? obj!.events : [];
    for (const item of arr) {
        const e = item as Record<string, unknown> | null;
        if (!e || typeof e !== "object") continue;
        const rawDate = typeof e.date === "string" ? e.date.trim() : "";
        const date = rawDate.slice(0, 10);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
        const note = typeof e.note === "string" ? e.note.trim() : "";
        if (!note) continue;
        const paths = Array.isArray(e.paths) ? e.paths : [];
        const level = typeof e.level === "number" ? e.level : 0;
        for (const p of paths) {
            if (typeof p !== "string" || !p) continue;
            const ek = captureDateKey(p, level, note);
            const prev = exact.get(ek);
            if (!prev || date < prev) exact.set(ek, date);
            const lk = captureDateLooseKey(p, note);
            const prevLoose = loose.get(lk);
            if (!prevLoose || date < prevLoose) loose.set(lk, date);
        }
    }
    return { exact, loose };
}

/** 查某个条目的收录日期；查不到返回 undefined（视图显示「无收录日期」）。 */
export function lookupCaptureDate(
    idx: CaptureDateIndex | null,
    filePath: string,
    level: number,
    rawTitle: string
): string | undefined {
    if (!idx) return undefined;
    return (
        idx.exact.get(captureDateKey(filePath, level, rawTitle)) ??
        idx.loose.get(captureDateLooseKey(filePath, rawTitle))
    );
}

/** 忽略清单的键：文件 + 行号（绝不按标题字符串，防止误伤同名文章）。 */
export function bookEntryKey(filePath: string, line: number): string {
    return `${filePath}::${line}`;
}
