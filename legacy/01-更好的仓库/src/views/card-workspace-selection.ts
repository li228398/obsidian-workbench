// 豆包工作 · 卡片工作台选择状态纯函数（来源记录 / 计数 / 连选区间）
// selected 与 selectedFrom 必须同进同退；本模块只操作传入的集合，不依赖视图实例。

import type { CardItem, CardSource } from "../core/card-source";
import type { SelSource } from "./card-workspace-helpers";

/** 取当前范围作为「已选来源」的记录（文件夹/标签只上溯一级）。 */
export function selSourceOf(source: CardSource, scopeLabel: string): SelSource {
	const kind = source.kind;
	const value = source.value ?? "";
	if (kind === "folder") {
		return { kind, value, top: value ? value.split("/")[0] : "库根" };
	}
	if (kind === "tag") {
		return { kind, value, top: value ? value.split("/")[0] : "无标签" };
	}
	return { kind, value, top: scopeLabel };
}

/** 已选条目的来源展示名（只上溯一级；无记录退回父文件夹一级）。 */
export function selSourceTop(selectedFrom: Map<string, SelSource>, it: CardItem): string {
	const rec = selectedFrom.get(it.path);
	if (rec) return rec.top;
	return it.folder ? it.folder.split("/")[0] : "库根";
}

/** 已选条目按来源节点的分布（folder / tag）；以 selected 为准，防漂移。 */
export function selTreeCounts(selected: Set<string>, selectedFrom: Map<string, SelSource>, kind: "folder" | "tag"): Map<string, number> {
	const m = new Map<string, number>();
	if (selected.size === 0) return m;
	for (const [path, s] of selectedFrom) {
		if (s.kind !== kind || !s.value) continue;
		if (!selected.has(path)) continue;
		m.set(s.value, (m.get(s.value) ?? 0) + 1);
	}
	return m;
}

/** 选中原语：同步写入 selected 与 selectedFrom，已在集合中则忽略。 */
export function addSelection(selected: Set<string>, selectedFrom: Map<string, SelSource>, path: string, src: SelSource): void {
	if (selected.has(path)) return;
	selected.add(path);
	selectedFrom.set(path, src);
}

/** 取消选中原语：两个集合一起删，避免幽灵计数。 */
export function removeSelection(selected: Set<string>, selectedFrom: Map<string, SelSource>, paths: Iterable<string>): void {
	for (const p of paths) {
		selected.delete(p);
		selectedFrom.delete(p);
	}
}

/** 剪掉已不存在的路径（批量移动/删除/重构后调用，防止计数虚高）。 */
export function pruneSelection(selected: Set<string>, selectedFrom: Map<string, SelSource>, exists: (path: string) => boolean): void {
	for (const p of [...selected]) {
		if (!exists(p)) removeSelection(selected, selectedFrom, [p]);
	}
}

/** Shift 连选：取锚点到目标之间（按当前可见顺序）的全部路径。 */
export function rangeSelection(visibleOrder: string[], from: string, to: string): string[] {
	const a = visibleOrder.indexOf(from);
	const b = visibleOrder.indexOf(to);
	if (a < 0 || b < 0) return [to];
	const [lo, hi] = a <= b ? [a, b] : [b, a];
	return visibleOrder.slice(lo, hi + 1);
}