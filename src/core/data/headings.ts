// 标题与字数解析（M1-2）
// 纯函数：不碰 Obsidian、不碰 DOM，因此可以单测。
// 口径（一处定义，全仓照用）：
//   - 去掉 frontmatter 与代码块再算；
//   - 中文按字计（每个汉字 1），连续字母/数字算 1 个词；
//   - 标题行本身不计入字数。

export interface HeadingRow {
  readonly level: number;
  readonly text: string;
  readonly words: number;
  readonly line: number;
  readonly file: string;
}

export interface WordSummary {
  readonly files: number;
  readonly headings: number;
  readonly words: number;
  readonly byLevel: ReadonlyArray<{ level: number; count: number; words: number; avg: number }>;
}

const CJK = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;
const WORDISH = /[A-Za-z0-9]/;

/** 去掉 YAML frontmatter（只认文件开头的 --- 块） */
export function stripFrontmatter(text: string): string {
  if (!text.startsWith("---")) return text;
  const end = text.indexOf("\n---", 3);
  if (end < 0) return text;
  return text.slice(text.indexOf("\n", end + 1) + 1);
}

/** 把代码块替换成空行，保持行号不变 */
export function stripCodeFences(text: string): string {
  const out: string[] = [];
  let inFence = false;
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      out.push("");
      continue;
    }
    out.push(inFence ? "" : line);
  }
  return out.join("\n");
}

/** 中文字数 + 英文词数 */
export function countWords(text: string): number {
  let words = 0;
  let inWord = false;
  for (const ch of text) {
    if (CJK.test(ch)) {
      words += 1;
      inWord = false;
    } else if (WORDISH.test(ch)) {
      if (!inWord) words += 1;
      inWord = true;
    } else {
      inWord = false;
    }
  }
  return words;
}

/** 解析标题：跳过代码块内的 # 行，保留真实行号 */
export function parseHeadings(text: string, file: string): HeadingRow[] {
  const clean = stripCodeFences(stripFrontmatter(text));
  const rows: HeadingRow[] = [];
  const lines = clean.split(/\r?\n/);
  lines.forEach((line, index) => {
    const m = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (!m) return;
    rows.push({ level: m[1]!.length, text: m[2]!.trim(), words: 0, line: index + 1, file });
  });
  return rows;
}

/**
 * 每个标题的"直属正文字数"= 从该标题到下一个同级或更高级标题之前，且跳过所有标题行与更深层子节：
 * 子节的字算在子节自己头上，保证全库字数不重复计。
 * 文档开头到第一个标题之间的内容记为 preamble（顶层，不属于任何标题）。
 */
export function attachHeadingWords(text: string, file: string): { rows: HeadingRow[]; preamble: number } {
  const clean = stripCodeFences(stripFrontmatter(text));
  const lines = clean.split(/\r?\n/);
  const marks: Array<{ index: number; level: number; text: string }> = [];
  lines.forEach((line, index) => {
    const m = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (m) marks.push({ index, level: m[1]!.length, text: m[2]!.trim() });
  });
  const preambleEnd = marks.length ? marks[0]!.index : lines.length;
  const preamble = countWords(lines.slice(0, preambleEnd).join("\n"));
  const rows: HeadingRow[] = marks.map((mark, i) => {
    // 直属区间：本条标题到下一个任意级标题之前；子节整段归子节，父节不重复计
    const next = marks[i + 1];
    const end = next ? next.index : lines.length;
    const body = lines.slice(mark.index + 1, end).join("\n");
    return { level: mark.level, text: mark.text, words: countWords(body), line: mark.index + 1, file };
  });
  return { rows, preamble };
}

/** 汇总：文件数、标题数、总字数、按级别平均字数 */
export function summarize(rows: readonly HeadingRow[], files: number): WordSummary {
  const byLevel = new Map<number, { count: number; words: number }>();
  let words = 0;
  for (const row of rows) {
    words += row.words;
    const bucket = byLevel.get(row.level) ?? { count: 0, words: 0 };
    bucket.count += 1;
    bucket.words += row.words;
    byLevel.set(row.level, bucket);
  }
  return {
    files,
    headings: rows.length,
    words,
    byLevel: [...byLevel.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([level, v]) => ({ level, count: v.count, words: v.words, avg: v.count ? Math.round(v.words / v.count) : 0 })),
  };
}

/** 字数最多的前 n 个标题（默认 10） */
export function longestHeadings(rows: readonly HeadingRow[], n = 10): HeadingRow[] {
  return [...rows].sort((a, b) => b.words - a.words).slice(0, n);
}
