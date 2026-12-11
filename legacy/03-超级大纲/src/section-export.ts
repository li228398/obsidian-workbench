/**
 * 局部大纲导出：把某个标题下的整节（含子标题）抽出来，生成一篇独立笔记。
 *
 * 典型场景：一篇长笔记里某一节已经自成体系，想单独拆出去存档/分享。
 *
 * 设计要点：
 * - 范围 = 该标题 → 下一个**同级或更高级**标题之前（与字数面板/健康度同一口径），
 *   所以"含子标题、不含下一个同级章节"。
 * - 默认**提升层级**（H2→H1、H3→H2）：导出后新笔记自成一篇完整文章，
 *   否则新笔记会以 H2 开头，看着像片段而不是一篇文章。
 * - ⚠️ 提升层级时必须**跳过代码块**：``` 里的 `# 注释` 不是标题，改了就破坏代码。
 * - 来源标注沿用既有的 `commentStyle` 口径（%% 隐藏注释 / > [!source] 折叠块），
 *   插在标题行之后，保证新笔记第一行仍是标题。
 *
 * 本模块是纯函数（不依赖 obsidian 运行时），便于单测。
 */

export interface SectionHeading {
    heading: string;
    level: number;
    startLine: number;
}

export interface LineRange {
    startLine: number;
    endLine: number;
}

/**
 * 计算某标题的整节范围（**含子标题**）。
 * @param index 该标题在 headings 里的下标
 * @param totalLines 文件总行数
 */
export function computeSectionRange(
    headings: SectionHeading[],
    index: number,
    totalLines: number
): LineRange {
    const h = headings[index];
    if (!h) return { startLine: 0, endLine: Math.max(0, totalLines - 1) };

    let end = Math.max(h.startLine, totalLines - 1);
    for (let i = index + 1; i < headings.length; i++) {
        if (headings[i].level <= h.level) {
            end = headings[i].startLine - 1;
            break;
        }
    }
    return { startLine: h.startLine, endLine: Math.max(h.startLine, end) };
}

/** 去掉末尾的空行（导出片段不该带一串空行收尾） */
export function trimTrailingBlank(lines: string[]): string[] {
    const out = lines.slice();
    while (out.length > 0 && out[out.length - 1].trim() === "") out.pop();
    return out.length > 0 ? out : lines.slice();
}

/**
 * 把标题层级整体提升 delta 级（用于让导出片段的顶层标题变成 H1）。
 * ⚠️ 会跳过 ``` / ~~~ 代码块内部的行——里面的 `# 注释` 不是标题。
 */
export function promoteHeadingLevels(lines: string[], delta: number): string[] {
    if (!Number.isFinite(delta) || delta <= 0) return lines.slice();
    let inFence = false;
    return lines.map((line) => {
        const trimmed = line.trimStart();
        if (trimmed.startsWith("```") || trimmed.startsWith("~~~")) {
            inFence = !inFence;
            return line;
        }
        if (inFence) return line;
        const m = line.match(/^(\s*)(#{1,6})(\s+)(.*)$/);
        if (!m) return line;
        const next = Math.max(1, m[2].length - delta);
        return `${m[1]}${"#".repeat(next)}${m[3]}${m[4]}`;
    });
}

/** 清理文件名里 Obsidian 不允许的字符（保留 `/` 以便直接写子路径） */
export function sanitizeFileName(name: string): string {
    return name
        .replace(/[*\\<>:"|?]/g, "-")
        .replace(/\s+/g, " ")
        .trim()
        .replace(/[. ]+$/, "");
}

export interface BuildSectionOptions {
    /** 全文行 */
    lines: string[];
    range: LineRange;
    /** 该章节标题的层级（决定是否/提升多少级） */
    headingLevel: number;
    /** 是否提升为顶层标题（默认 true） */
    promote?: boolean;
    /** 来源标注，如 `[[原笔记#标题]]`；不传则不加标注 */
    sourceLink?: string;
    includeSource?: boolean;
    /** 与设置 commentStyle 同口径 */
    sourceStyle?: "hidden" | "callout";
}

/** 生成导出内容 */
export function buildSectionMarkdown(o: BuildSectionOptions): string {
    const start = Math.max(0, Math.min(o.range.startLine, o.lines.length - 1));
    const end = Math.max(start, Math.min(o.range.endLine, o.lines.length - 1));
    let body = trimTrailingBlank(o.lines.slice(start, end + 1));
    if (body.length === 0) return "";

    const delta = o.promote === false ? 0 : Math.max(0, o.headingLevel - 1);
    if (delta > 0) body = promoteHeadingLevels(body, delta);

    if (o.includeSource && o.sourceLink) {
        const annotation =
            o.sourceStyle === "callout"
                ? ["> [!info] 来源", `> ${o.sourceLink}`]
                : [`%% 来源：${o.sourceLink} %%`];
        // 插在标题行之后：新笔记第一行仍是标题，来源不抢位置
        body = [body[0], "", ...annotation, "", ...body.slice(1)];
        // 章节只有标题一行时，插入标注会在尾部留下空行 → 再收一次尾
        body = trimTrailingBlank(body);
    }

    return body.join("\n") + "\n";
}
