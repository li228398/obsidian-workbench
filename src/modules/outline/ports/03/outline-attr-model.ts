/**
 * 大纲属性 · 纯逻辑模型（2026-12-24 · 豆包工作）
 *
 * 统一口径：
 * - 可见真源仍只有标题行尾的 `（★N）` / `（★×）`（section-score-markup 唯一真相源），不双写。
 * - `★×` 同时表示「不相关」，由本模型统一读出；看板 / 体检 / 悬浮大纲都应走这里。
 * - 未来不可见属性（类型 / 主题 / 状态）落 sidecar `outline-attrs.json`，不进标题、不进 frontmatter。
 * 零依赖，可直接 node:test。
 */
import {
  isExcludedMark,
  parseScoreMark,
  stripScoreMark,
  withScoreMark,
} from "./section-score-markup.ts";

export type OutlineScore = number | "exclude" | null;

export interface OutlineAttrSnapshot {
  /** 去掉行尾标记后的干净标题 */
  title: string;
  /** 1–6 人工评分；`★×` 时仍返回 null（用 irrelevant 判断） */
  score: number | null;
  /** 是否被标为「不相关」（`★×`） */
  irrelevant: boolean;
}

/** 读取一行标题的大纲属性（当前只含可见评分与不相关） */
export function readOutlineAttr(headingLine: string): OutlineAttrSnapshot {
  const raw = headingLine || "";
  return {
    title: stripScoreMark(raw),
    score: parseScoreMark(raw),
    irrelevant: isExcludedMark(raw),
  };
}

/** 切换「不相关」：`★×` ↔ 无标记（原有 `★N` 也会被替换，与 withScoreMark 同口径） */
export function toggleIrrelevantLine(line: string): string {
  return withScoreMark(line, isExcludedMark(line) ? null : "exclude");
}

/** 设置 / 清除评分：保留标题正文，写回 `（★N）` 或删除标记 */
export function setScoreLine(line: string, score: number | null): string {
  return withScoreMark(line, score);
}

/** 把一行替换结果写进行数组（纯函数，返回新数组；line 越界时原样返回副本） */
export function replaceHeadingLine(lines: string[], line: number, nextLine: string): string[] {
  if (!Number.isInteger(line) || line < 0 || line >= lines.length) return [...lines];
  const out = [...lines];
  out[line] = nextLine;
  return out;
}

/** 题头行判定：Markdown 标题行（1–6 个 # 后接空白） */
export function isHeadingLine(line: string): boolean {
  return /^\s{0,3}#{1,6}\s+/.test(line || "");
}

/** 在给定行附近寻找与标题正文一致的真实标题行（行号漂移容错，最多前后 4 行） */
export function locateHeadingLine(
  lines: string[],
  hintLine: number,
  expectedTitle: string
): number {
  const want = stripScoreMark((expectedTitle || "").replace(/^\s{0,3}#{1,6}\s+/, ""));
  const cleanLine = (s: string): string => stripScoreMark((s || "").replace(/^\s{0,3}#{1,6}\s+/, ""));
  const inRange = (i: number): boolean => i >= 0 && i < lines.length && isHeadingLine(lines[i]);
  if (inRange(hintLine) && cleanLine(lines[hintLine]) === want) return hintLine;
  for (let d = 1; d <= 4; d++) {
    for (const i of [hintLine - d, hintLine + d]) {
      if (inRange(i) && cleanLine(lines[i]) === want) return i;
    }
  }
  return hintLine;
}