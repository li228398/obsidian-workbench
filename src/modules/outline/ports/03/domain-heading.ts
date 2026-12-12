/**
 * S5 领域标记解析（零运行时依赖：不得 import obsidian / @codemirror，
 * 否则 `tests/run-tests.mjs` 用 esbuild 打成的 node 包会解析不到依赖）。
 *
 * 契约与「更好的仓库」S1/S2 一致：领域标记 `%%hd-domain:<id>%%` 写在 H1 下一行，
 * 用 id 不用名字；改名 / 合并 / 别名都不动正文。
 *
 * 关键取舍：豁免按**文件 + 行号**判定，绝不按标题文本判定 ——
 * 真有一篇文章就叫《联邦司法》时不能误伤。
 */
export const DOMAIN_MARKER_PREFIX = "%%hd-domain:";
export const NO_DOMAIN = "未归领域";

export interface DomainH1 {
    /** 0 基行号 */
    line: number;
    id: string;
}

export function parseDomainMarkerLine(line: string): string | null {
    const s = (line ?? "").trim();
    if (!s.startsWith(DOMAIN_MARKER_PREFIX) || !s.endsWith("%%")) return null;
    const id = s.slice(DOMAIN_MARKER_PREFIX.length, -2).trim();
    return /^[A-Za-z0-9_-]+$/.test(id) ? id : null;
}

/** 找出全文所有「领域容器 H1」；标记可在 H1 下一行，容忍中间一个空行。 */
export function collectDomainH1s(lines: string[]): DomainH1[] {
    const out: DomainH1[] = [];
    const arr = lines ?? [];
    for (let i = 0; i < arr.length; i++) {
        if (!/^#[ \t]/.test(arr[i])) continue;
        for (let k = 1; k <= 2; k++) {
            const l = arr[i + k];
            if (l === undefined) break;
            if (l.trim() === "") continue;
            const id = parseDomainMarkerLine(l);
            if (id) out.push({ line: i, id });
            break;
        }
    }
    return out;
}

/**
 * 显式「短书籍」标记：`短书籍：` / `短书籍:`（容忍中间空白）。
 *
 * 2026-11-08 新增。真实库大量《…》其实是**收录的文章 / 书评 / 栏目名**，
 * 单靠书名号必然误判（S0 只读盘点已证）。用户整理笔记时给真书写上前缀即可精确识别：
 *   `## 张三 | 短书籍：联邦司法`
 *   `## 《短书籍：联邦司法》`
 */
export const SHORT_BOOK_MARK_RE = /短书籍\s*[:：]/;

/** 标题是否带显式「短书籍」标记（= 用户已确认这是书，不是收录文章）。 */
export function hasShortBookMark(title: string): boolean {
    return SHORT_BOOK_MARK_RE.test(title ?? "");
}

/**
 * 是否「书籍条目」候选。
 * 显式标记优先；否则退回「含书名号」的宽松判定（视图会给这类打「未标记」角标，
 * 用户可一键忽略或补标记，绝不静默当成已确认的书）。
 */
export function isBookTitle(title: string): boolean {
    const s = title ?? "";
    if (SHORT_BOOK_MARK_RE.test(s)) return true;
    return s.includes("《") && s.includes("》");
}

export interface DomainH1InFile extends DomainH1 {
    filePath: string;
}

/**
 * 条目归到**向上最近的领域 H1**；找不到归「未归领域」。
 * 纯函数，作者汇总的「按领域分组」与领域汇总弹窗共用。
 */
export function groupByDomain<T extends { filePath: string; line: number }>(
    works: T[],
    domainH1s: ReadonlyArray<DomainH1InFile>,
    nameOf: (id: string) => string,
): Map<string, T[]> {
    const byFile = new Map<string, DomainH1InFile[]>();
    for (const d of domainH1s) {
        const arr = byFile.get(d.filePath) ?? [];
        arr.push(d);
        byFile.set(d.filePath, arr);
    }
    for (const arr of byFile.values()) arr.sort((a, b) => a.line - b.line);
    const out = new Map<string, T[]>();
    for (const w of works) {
        let key = NO_DOMAIN;
        for (const d of byFile.get(w.filePath) ?? []) {
            if (d.line > w.line) break;
            key = nameOf(d.id) || d.id;
        }
        const arr = out.get(key) ?? [];
        arr.push(w);
        out.set(key, arr);
    }
    return out;
}
