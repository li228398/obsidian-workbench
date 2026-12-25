/**
 * 大纲属性 · 写回器（2026-12-24 · 豆包工作）
 *
 * 统一入口：看板行菜单、体检低分项按钮、悬浮大纲都调用这里切换「不相关」/ 评分，
 * 保证都只改标题行尾标记，不产生第二份存储。
 */
import type { App, TFile } from "obsidian";
import {
  isHeadingLine,
  locateHeadingLine,
  replaceHeadingLine,
  setScoreLine,
  toggleIrrelevantLine,
} from "./outline-attr-model.ts";
import { isExcludedMark, stripScoreMark } from "./section-score-markup.ts";

const cleanTitle = (s: string): string =>
  stripScoreMark((s || "").replace(/^\s{0,3}#{1,6}\s+/, "")).trim();

export type OutlineAttrMutation = "toggle-irrelevant" | number | null;

export interface OutlineAttrWriteResult {
  ok: boolean;
  /** 写回后该行是否处于「不相关」 */
  irrelevant?: boolean;
  reason?: "file-missing" | "line-out-of-range" | "unchanged" | "write-failed";
}

async function mutateHeading(
  app: App,
  path: string,
  line: number,
  expectedTitle: string,
  mutate: (lineText: string) => string
): Promise<OutlineAttrWriteResult> {
  const file = app.vault.getAbstractFileByPath(path) as TFile | null;
  if (!file) return { ok: false, reason: "file-missing" };
  try {
    const content = await app.vault.read(file);
    const lines = content.split("\n");
    const at = locateHeadingLine(lines, line, expectedTitle);
    if (at < 0 || at >= lines.length || !isHeadingLine(lines[at])) {
      return { ok: false, reason: "line-out-of-range" };
    }
    // 行号漂移兜底：目标行标题必须与预期一致，防止把别的标题误改
    const want = cleanTitle(expectedTitle);
    if (want && cleanTitle(lines[at]) !== want) {
      return { ok: false, reason: "line-out-of-range" };
    }
    const nextLine = mutate(lines[at]);
    if (nextLine === lines[at]) return { ok: false, reason: "unchanged" };
    const next = replaceHeadingLine(lines, at, nextLine).join("\n");
    await app.vault.modify(file, next);
    return { ok: true, irrelevant: isExcludedMark(nextLine) };
  } catch {
    return { ok: false, reason: "write-failed" };
  }
}

/** 切换某标题的「不相关」标记（`★×` ↔ 无标记） */
export function toggleHeadingIrrelevant(
  app: App,
  path: string,
  line: number,
  expectedTitle = ""
): Promise<OutlineAttrWriteResult> {
  return mutateHeading(app, path, line, expectedTitle, toggleIrrelevantLine);
}

/** 设置 / 清除某标题的评分（1–6 或 null） */
export function setHeadingScore(
  app: App,
  path: string,
  line: number,
  score: number | null,
  expectedTitle = ""
): Promise<OutlineAttrWriteResult> {
  return mutateHeading(app, path, line, expectedTitle, (t) => setScoreLine(t, score));
}