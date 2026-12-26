// 豆包工作 · 正文内历史对比纯逻辑（2026-12-26 · P1-1）
// 零依赖，可单测：把结构化 diff 转成可装饰的 hunk，并负责单处恢复文本计算。
// 说明：diff 内核由调用方注入或先在 UI 层算好，本文件不 import 任何模块。

export interface StructuredHunkLike {
	type: string;
	old?: string;
	new?: string;
}

export type InlineCompareKind = "add" | "mod" | "del";

export interface InlineCompareHunk {
	/** 稳定序号（从 0 开始）。 */
	index: number;
	kind: InlineCompareKind;
	/** 旧版起始行（1-based）。 */
	oldStart: number;
	oldLines: string[];
	/** 当前稿起始行（1-based）；删除块表示插入锚点行。 */
	newStart: number;
	newLines: string[];
}

function splitHunkLines(text: string | undefined): string[] {
	if (!text) return [];
	return text.replace(/\r\n/g, "\n").split("\n");
}

/** 把 diffLinesStructured 的 hunk 序列转成带行号的正文对比块。 */
export function hunksFromStructured(structured: StructuredHunkLike[]): InlineCompareHunk[] {
	let oldNo = 1;
	let newNo = 1;
	const out: InlineCompareHunk[] = [];
	for (const h of structured) {
		if (h.type === "equal") {
			oldNo++;
			newNo++;
			continue;
		}
		const oldLines = splitHunkLines(h.old);
		const newLines = splitHunkLines(h.new);
		if (!oldLines.length && !newLines.length) continue;
		const kind: InlineCompareKind = !oldLines.length ? "add" : !newLines.length ? "del" : "mod";
		out.push({ index: out.length, kind, oldStart: oldNo, oldLines, newStart: newNo, newLines });
		oldNo += oldLines.length;
		newNo += newLines.length;
	}
	return out;
}

/** 对比块指纹：用于判断一次重算是否改变了 hunk 结构（避免无谓重置当前焦点）。 */
export function inlineHunkKey(hunks: InlineCompareHunk[]): string {
	return hunks.map((h) => `${h.kind}:${h.oldStart}:${h.newStart}:${h.oldLines.length}:${h.newLines.length}`).join("|");
}

/** hunk 在当前稿里的锚点行（1-based，夹在 1..docLines）。 */
export function hunkAnchorLine(h: InlineCompareHunk, docLines: number): number {
	const lines = Math.max(1, docLines);
	if (h.newLines.length) return Math.min(lines, Math.max(1, h.newStart));
	return Math.min(lines, Math.max(1, h.newStart));
}

/** hunk 里需要折叠展示的旧文行（纯删除块全部；修改块里多出来的旧行）。 */
export function hunkDeletedLines(h: InlineCompareHunk): string[] {
	if (h.kind === "del") return h.oldLines;
	if (h.kind === "mod" && h.oldLines.length > h.newLines.length) return h.oldLines.slice(h.newLines.length);
	return [];
}

/** hunk 在当前稿里高亮的行区间（1-based）；纯删除块返回 null。 */
export function hunkActiveLines(h: InlineCompareHunk, docLines: number): { start: number; end: number } | null {
	if (!h.newLines.length) return null;
	const start = Math.min(docLines, Math.max(1, h.newStart));
	const end = Math.min(docLines, Math.max(start, h.newStart + h.newLines.length - 1));
	return { start, end };
}

/** 把当前稿里的某一行区间恢复到旧版 hunk 内容（保留原换行风格与末尾换行）。 */
export function restoreHunkInText(curText: string, h: InlineCompareHunk): string {
	const crlf = curText.includes("\r\n");
	const eol = crlf ? "\r\n" : "\n";
	const trailing = curText.endsWith("\n");
	const lines = curText.replace(/\r\n/g, "\n").split("\n");
	if (trailing) lines.pop();
	const start = Math.max(0, Math.min(lines.length, h.newStart - 1));
	lines.splice(start, h.newLines.length, ...h.oldLines);
	return lines.join(eol) + (trailing ? eol : "");
}