/**
 * 变更与历史三合一 · 段落级 diff 停靠点（2026-12-25 / 豆包工作）
 *
 * 把行级 DiffHunk 归并成「导航停靠点」：同一段落内被未变行隔开的零碎改写合并为一处，
 * 遇到空行（段落边界）或纯删除块则断开。总览条 / 正文对比 / 历史摘要共用同一份 stops。
 * 纯函数，零 Obsidian 依赖，可直接单测。
 */
import { diffLinesStructured, type DiffHunk } from "../backends/diff.ts";

export type DiffStopKind = "add" | "mod" | "del" | "mixed";

export interface DiffStop {
	/** 0-based 顺序号 */
	index: number;
	kind: DiffStopKind;
	/** 当前稿 1-based 锚定行（纯删除锚定到紧邻行；文档为空时为 1） */
	startLine: number;
	endLine: number;
	/** 旧版 1-based 行区间（空区间 start > end） */
	oldStart: number;
	oldEnd: number;
	/** 当前稿 1-based 行区间（空区间 start > end） */
	newStart: number;
	newEnd: number;
	added: number;
	removed: number;
	/** 纯删除且位于文末时锚在末行之后 */
	atEnd?: boolean;
	oldLines: string[];
	newLines: string[];
}

export interface DiffStopStats {
	stops: number;
	added: number;
	removed: number;
	hunks: number;
}

function linesOf(s: string | undefined): string[] {
	return s ? s.replace(/\r\n/g, "\n").split("\n") : [];
}

function stopKind(added: number, removed: number): DiffStopKind {
	if (added > 0 && removed > 0) return "mod";
	if (added > 0) return "add";
	return "del";
}

interface RawStop extends Omit<DiffStop, "index"> {
	/** 与下一处改动之间隔着的未变行（不含空行） */
	gapAfter: number;
}

/**
 * 由结构化 hunks 构造段落级停靠点。
 * @param hunks diffLinesStructured 的输出
 * @param oldLineCount 旧版总行数（用于文末锚定）
 * @param newLineCount 当前稿总行数
 */
export function buildDiffStopsFromHunks(
	hunks: readonly DiffHunk[],
	oldLineCount: number,
	newLineCount: number,
): DiffStop[] {
	const raws: RawStop[] = [];
	let oldNo = 1;
	let newNo = 1;
	let gapLines = 0;
	let gapHasBlank = false;

	const flushGap = (): void => {
		if (raws.length) raws[raws.length - 1].gapAfter = gapHasBlank ? Number.POSITIVE_INFINITY : gapLines;
		gapLines = 0;
		gapHasBlank = false;
	};

	for (const h of hunks) {
		if (h.type === "equal") {
			// diffLinesStructured 每个 equal hunk 恰好代表一行；空行 old 为空串也必须计入段落边界。
			const line = h.old ?? "";
			if (!line.trim()) gapHasBlank = true;
			gapLines++;
			oldNo++;
			newNo++;
			continue;
		}
		const oldLines = linesOf(h.old);
		const newLines = linesOf(h.new);
		if (!oldLines.length && !newLines.length) continue;
		const oldStart = oldNo;
		const oldEnd = oldNo + oldLines.length - 1;
		const newStart = newNo;
		const newEnd = newNo + newLines.length - 1;
		const anchorStart = newLines.length
			? Math.min(Math.max(1, newStart), Math.max(1, newLineCount))
			: Math.min(Math.max(1, newStart), Math.max(1, newLineCount));
		const anchorEnd = newLines.length
			? Math.min(Math.max(anchorStart, newEnd), Math.max(1, newLineCount))
			: anchorStart;
		const raw: RawStop = {
			kind: stopKind(newLines.length, oldLines.length),
			startLine: anchorStart,
			endLine: anchorEnd,
			oldStart,
			oldEnd,
			newStart: newLines.length ? newStart : newStart,
			newEnd: newLines.length ? newEnd : newStart - 1,
			added: newLines.length,
			removed: oldLines.length,
			...(newLines.length === 0 && newNo > newLineCount ? { atEnd: true } : {}),
			oldLines,
			newLines,
			gapAfter: Number.POSITIVE_INFINITY,
		};
		const prev = raws[raws.length - 1];
		const sameParagraph = prev && !gapHasBlank && gapLines <= 2;
		if (sameParagraph && prev) {
			// 只有纯删除块不并入相邻改写，保留独立锚点；其余同段改动合并为一处。
			const prevHasDelOnly = prev.added === 0;
			const curHasDelOnly = raw.added === 0;
			if (!prevHasDelOnly && !curHasDelOnly) {
				prev.oldLines.push(...raw.oldLines);
				prev.newLines.push(...raw.newLines);
				prev.oldEnd = Math.max(prev.oldEnd, raw.oldEnd);
				if (raw.added > 0) {
					if (prev.added === 0) {
						prev.newStart = raw.newStart;
						prev.startLine = raw.startLine;
					}
					prev.newEnd = raw.newEnd;
					prev.endLine = raw.endLine;
				}
				prev.added += raw.added;
				prev.removed += raw.removed;
				prev.kind = stopKind(prev.added, prev.removed);
				prev.atEnd = prev.atEnd && raw.atEnd;
				oldNo += oldLines.length;
				newNo += newLines.length;
				gapLines = 0;
				gapHasBlank = false;
				continue;
			}
		}
		flushGap();
		raws.push(raw);
		oldNo += oldLines.length;
		newNo += newLines.length;
	}
	return raws.map((r, index) => {
		const { gapAfter: _gap, ...rest } = r;
		return { ...rest, index };
	});
}

/** 由旧/新全文直接算段落级停靠点、统计与结构化 hunks。 */
export function buildDiffStops(
	oldText: string,
	newText: string,
	hunks: readonly DiffHunk[] = diffLinesStructured(oldText, newText),
): { stops: DiffStop[]; stats: DiffStopStats; hunks: readonly DiffHunk[] } {
	const oldCount = oldText === "" ? 0 : oldText.replace(/\r\n/g, "\n").split("\n").length;
	const newCount = newText === "" ? 0 : newText.replace(/\r\n/g, "\n").split("\n").length;
	const stops = buildDiffStopsFromHunks(hunks, oldCount, newCount);
	const stats: DiffStopStats = {
		stops: stops.length,
		added: stops.reduce((n, s) => n + s.added, 0),
		removed: stops.reduce((n, s) => n + s.removed, 0),
		hunks: hunks.filter((h) => h.type === "change").length,
	};
	return { stops, stats, hunks };
}

/** 从停靠点里按当前行号找最近一处（用于「当前在第几处」与上一处/下一处）。 */
export function stopIndexAtLine(stops: readonly DiffStop[], line: number): number {
	for (let i = 0; i < stops.length; i++) {
		const s = stops[i];
		if (line >= s.startLine && line <= s.endLine) return i;
	}
	return -1;
}