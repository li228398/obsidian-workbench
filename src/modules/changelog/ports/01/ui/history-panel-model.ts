/**
 * 历史版本悬浮面板 · 纯逻辑（零 Obsidian 依赖，可单测）
 * 豆包工作 · 2026-12-24 · 历史方案 v3 P0
 */
import type { FileVersion } from "../models";

/** 版本号展示：优先用后端持久化的 versionNo，旧数据退化为按总数倒推 */
export function versionNoOf(v: Pick<FileVersion, "versionNo">, indexFromNewest: number, total: number): number {
	if (typeof v.versionNo === "number" && Number.isFinite(v.versionNo) && v.versionNo > 0) return v.versionNo;
	return Math.max(1, total - indexFromNewest);
}

/** 相对时间：「刚刚 / N 分钟前 / N 小时前 / N 天前 / N 个月前 / N 年前」 */
export function relTime(iso: string, now: number = Date.now()): string {
	const t = new Date(iso).getTime();
	if (Number.isNaN(t)) return "";
	const diff = Math.max(0, now - t);
	const min = 60_000, hour = 60 * min, day = 24 * hour, month = 30 * day;
	if (diff < min) return "刚刚";
	if (diff < hour) return `${Math.floor(diff / min)} 分钟前`;
	if (diff < day) return `${Math.floor(diff / hour)} 小时前`;
	if (diff < month) return `${Math.floor(diff / day)} 天前`;
	if (diff < 12 * month) return `${Math.floor(diff / month)} 个月前`;
	return `${Math.floor(diff / (12 * month))} 年前`;
}

function pad2(n: number): string {
	return String(n).padStart(2, "0");
}

/** 时间轴绝对时间：MM-DD HH:mm（同年省略年份；跨年补 YYYY-） */
export function formatAbsTime(iso: string, now: Date = new Date()): string {
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return "";
	const hm = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
	const sameYear = d.getFullYear() === now.getFullYear();
	return sameYear ? `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${hm}` : `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${hm}`;
}

export interface TimelineRow {
	ref: string;
	versionNo: number;
	isLatest: boolean;
	title: string;
	subtitle: string;
	words: number;
	hasContent: boolean;
}

/** 从版本链（按时间倒序，与 src.getFileHistory 返回一致）生成时间轴行 */
export function buildTimelineRows(versions: FileVersion[], now: Date = new Date()): TimelineRow[] {
	const total = versions.length;
	const nowMs = now.getTime();
	return versions.map((v, idx) => {
		const no = versionNoOf(v, idx, total);
		const isLatest = idx === 0;
		const time = formatAbsTime(v.timestamp, now);
		const rel = relTime(v.timestamp, nowMs);
		return {
			ref: v.ref,
			versionNo: no,
			isLatest,
			title: isLatest ? `最新版本 · 第 ${no} 版 · ${v.words} 字` : `${time} · 第 ${no} 版 · ${v.words} 字`,
			subtitle: isLatest ? `${time} · ${rel}` : rel,
			words: v.words,
			hasContent: v.hasContent !== false,
		};
	});
}

/** 选中的版本在时间轴中的下标；找不到退回 0（最新） */
export function indexOfRef(versions: FileVersion[], ref: string | null): number {
	if (!ref) return 0;
	const idx = versions.findIndex((v) => v.ref === ref);
	return idx < 0 ? 0 : idx;
}

/** 下次选中：切换文件后默认选最新版；同一文件刷新时尽量保留已选 ref */
export function pickSelectedRef(versions: FileVersion[], prevRef: string | null, sameFile: boolean): string | null {
	if (versions.length === 0) return null;
	if (sameFile && prevRef && versions.some((v) => v.ref === prevRef)) return prevRef;
	return versions[0].ref;
}

/** 版本链时间跨度文案：「跨 N 天」/「同一天」 */
export function spanLabel(versions: FileVersion[]): string {
	if (versions.length <= 1) return "";
	const times = versions.map((v) => new Date(v.timestamp).getTime()).filter((t) => Number.isFinite(t));
	if (times.length <= 1) return "";
	const span = Math.max(...times) - Math.min(...times);
	const days = Math.floor(span / 86_400_000);
	if (days >= 1) return `跨 ${days} 天`;
	const hours = Math.floor(span / 3_600_000);
	if (hours >= 1) return `跨 ${hours} 小时`;
	const mins = Math.max(1, Math.floor(span / 60_000));
	return `跨 ${mins} 分钟`;
}

export interface DiffTotals {
	added: number;
	removed: number;
}

/** 从结构化 hunk 统增减行数（old→new；空 hunk 不计） */
export function totalsFromHunks(hunks: Array<{ type: string; old?: string; new?: string }>): DiffTotals {
	let added = 0;
	let removed = 0;
	for (const h of hunks) {
		if (h.type === "equal") continue;
		const oldLines = h.old ? h.old.split("\n").filter((l) => l.length > 0).length : 0;
		const newLines = h.new ? h.new.split("\n").filter((l) => l.length > 0).length : 0;
		removed += oldLines;
		added += newLines;
	}
	return { added, removed };
}

/** 是否超出复用单文件 Diff 的护栏（超限降级为逐行 raw diff） */
export function exceedsDiffGuard(oldText: string, newText: string, maxChars: number, maxLines: number): boolean {
	return (
		oldText.length > maxChars ||
		newText.length > maxChars ||
		oldText.split("\n").length + newText.split("\n").length > maxLines
	);
}