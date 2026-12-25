/**
 * 编年史去重（豆包工作 · 纯函数，零 Obsidian 依赖）
 *
 * 背景：Obsidian 在插件重载 / 库重新同步时，可能对**已存在文件**再次派发 create 事件。
 * 旧实现照单全收，每次重载都把全库文件记成一批 file.new —— 实测 163 次重载把
 * 2026-12 分片灌到 9.8 万条 / 10.8MB，回廊统计出现「新建 81120 篇」，计算也明显变慢。
 *
 * 口径：按时间排序后维护「当前存活路径」集合：
 *  - file.new：路径已存活 → 视为重放，丢弃；否则记入并标为存活
 *  - file.del：标为不存活（之后同路径重新创建仍可再记）
 *  - file.ren：旧路径不存活、新路径存活
 *  - 其余事实（编辑/阅读/运维）一律保留，不参与去重
 */
import type { ChronicleRecord } from "./chronicle.ts";

function compareTime(a: ChronicleRecord, b: ChronicleRecord): number {
	return a.t - b.t;
}

export function dedupeLifecycleRecords(input: readonly ChronicleRecord[]): ChronicleRecord[] {
	const sorted = [...input].sort(compareTime);
	const live = new Set<string>();
	const out: ChronicleRecord[] = [];
	for (const r of sorted) {
		if (r.k === "file.new") {
			if (r.p && live.has(r.p)) continue;
			if (r.p) live.add(r.p);
			out.push(r);
			continue;
		}
		if (r.k === "file.del") {
			if (r.p) live.delete(r.p);
			out.push(r);
			continue;
		}
		if (r.k === "file.ren") {
			if (r.o) live.delete(r.o);
			if (r.p) live.add(r.p);
			out.push(r);
			continue;
		}
		out.push(r);
	}
	return out;
}

/** 从已去重的记录里提取当前仍存活的路径（用于 create 重放防抖）。 */
export function livePathsOf(records: readonly ChronicleRecord[]): Set<string> {
	const live = new Set<string>();
	for (const r of records) {
		if (r.k === "file.new" || r.k === "file.ren") {
			if (r.p) live.add(r.p);
		} else if (r.k === "file.del") {
			if (r.p) live.delete(r.p);
		}
	}
	return live;
}