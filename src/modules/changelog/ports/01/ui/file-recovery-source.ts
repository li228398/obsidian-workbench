/**
 * Obsidian「文件恢复（File Recovery）」可选补充来源探测（历史方案 v3 · P2）
 * 豆包工作 · 2026-12-24
 *
 * 口径（方案 §3 / §6）：
 *  - 只作为可选补充源，不作为唯一历史来源；
 *  - 只尝试调用核心插件运行时暴露的读取方法，**不硬解析其私有存储**（IndexedDB 等）；
 *  - 拿不到可调用接口 / 未启用 / 读取抛错 → 静默降级为「不可用」并给出原因，不影响主时间轴。
 */
import { normalizeRecoverySnapshots, type RecoverySnapshot } from "./history-panel-model";

export interface FileRecoveryProbeResult {
	status: "available" | "empty" | "unavailable";
	reason: string;
	snapshots: RecoverySnapshot[];
}

interface RecoveryInstanceLike {
	getSnapshotsForPath?: (path: string) => unknown;
	getSnapshots?: (path?: string) => unknown;
	enabled?: boolean;
}

function asRecord(v: unknown): Record<string, unknown> | null {
	return v && typeof v === "object" ? (v as Record<string, unknown>) : null;
}

/** 探测并读取某文件的 File Recovery 本机快照（只读；失败一律降级，不抛出） */
export async function probeFileRecovery(app: unknown, path: string): Promise<FileRecoveryProbeResult> {
	try {
		const root = asRecord(app);
		const internal = asRecord(root?.internalPlugins);
		if (!internal) {
			return { status: "unavailable", reason: "当前环境没有 Obsidian 内部插件表", snapshots: [] };
		}
		let plugin: unknown = null;
		try {
			const getById = internal.getPluginById;
			if (typeof getById === "function") plugin = (getById as (id: string) => unknown).call(internal, "file-recovery");
		} catch {
			/* 某些版本 getPluginById 抛错，回退直接取表 */
		}
		if (!plugin) {
			const table = asRecord(internal.plugins);
			if (table && table["file-recovery"]) plugin = table["file-recovery"];
		}
		if (!plugin) {
			return { status: "unavailable", reason: "未检测到「文件恢复」核心插件", snapshots: [] };
		}
		const plugRec = asRecord(plugin);
		if (plugRec && plugRec.enabled === false) {
			return { status: "unavailable", reason: "「文件恢复」核心插件未启用", snapshots: [] };
		}
		const inst = (asRecord(plugRec?.instance) ?? plugRec) as RecoveryInstanceLike | null;
		if (!inst) {
			return { status: "unavailable", reason: "「文件恢复」插件实例尚未就绪", snapshots: [] };
		}
		let raw: unknown;
		if (typeof inst.getSnapshotsForPath === "function") {
			raw = await Promise.resolve(inst.getSnapshotsForPath(path));
		} else if (typeof inst.getSnapshots === "function") {
			raw = await Promise.resolve(inst.getSnapshots(path));
		} else {
			return {
				status: "unavailable",
				reason: "Obsidian 未暴露可读取的文件恢复快照接口（不解析私有存储）",
				snapshots: [],
			};
		}
		const snapshots = normalizeRecoverySnapshots(raw, path);
		if (snapshots.length === 0) {
			return { status: "empty", reason: "文件恢复暂无这篇的本机快照", snapshots: [] };
		}
		return { status: "available", reason: "", snapshots };
	} catch (e) {
		return {
			status: "unavailable",
			reason: "读取文件恢复快照失败：" + (e instanceof Error ? e.message : String(e)),
			snapshots: [],
		};
	}
}