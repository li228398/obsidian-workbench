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
	/** 来源徽标：本插件快照 / File Recovery 补充源（P2） */
	source: "snapshot" | "file-recovery";
}

export type VersionSource = "snapshot" | "file-recovery";

/** 时间轴版本条目：在 FileVersion 上补来源标记（不动后端模型） */
export interface HistoryVersion extends FileVersion {
	source?: VersionSource;
}

/** 从版本链（按时间倒序，与 src.getFileHistory 返回一致）生成时间轴行 */
export function buildTimelineRows(versions: HistoryVersion[], now: Date = new Date()): TimelineRow[] {
	const total = versions.length;
	const nowMs = now.getTime();
	const snapshotLatestIdx = versions.findIndex((v) => (v.source ?? "snapshot") !== "file-recovery");
	return versions.map((v, idx) => {
		const source: VersionSource = v.source ?? "snapshot";
		const isFR = source === "file-recovery";
		const no = isFR ? 0 : versionNoOf(v, idx, total);
		const isLatest = idx === snapshotLatestIdx;
		const time = formatAbsTime(v.timestamp, now);
		const rel = relTime(v.timestamp, nowMs);
		const title = isFR
			? `${time} · 文件恢复快照 · ${v.words} 字`
			: isLatest
				? `最新版本 · 第 ${no} 版 · ${v.words} 字`
				: `${time} · 第 ${no} 版 · ${v.words} 字`;
		const subtitle = isFR ? rel : isLatest ? `${time} · ${rel}` : rel;
		return {
			ref: v.ref,
			versionNo: no,
			isLatest,
			title,
			subtitle,
			words: v.words,
			hasContent: v.hasContent !== false,
			source,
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
/** 面板内差异导航：从当前游标循环前进/后退，无差异返回 -1。 */
export function stepDiffIndex(current: number, length: number, dir: 1 | -1): number {
	if (length <= 0) return -1;
	if (dir > 0) return current < 0 ? 0 : (current + 1) % length;
	return current <= 0 ? length - 1 : current - 1;
}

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

/** P1-2：选中版较当前稿的轻量差异摘要。 */
export interface VersionDiffSummary {
	added: number;
	removed: number;
	hunks: number;
	same: boolean;
	tooBig: boolean;
	unreadable?: boolean;
}

export type VersionHunk = { type: string; old?: string; new?: string };

export function summarizeVersionDiff(
	oldText: string,
	curText: string,
	maxChars: number,
	maxLines: number,
	diffFn: (oldText: string, newText: string) => VersionHunk[],
): VersionDiffSummary {
	if (exceedsDiffGuard(oldText, curText, maxChars, maxLines)) {
		return { added: 0, removed: 0, hunks: 0, same: false, tooBig: true };
	}
	const hunks = diffFn(oldText, curText);
	const totals = totalsFromHunks(hunks);
	const changes = hunks.filter((h) => h.type !== "equal").length;
	return { added: totals.added, removed: totals.removed, hunks: changes, same: changes === 0, tooBig: false };
}

export async function loadVersionDiffSummary(
	v: Pick<FileVersion, "hasContent">,
	loadCur: () => Promise<string | null>,
	loadOld: () => Promise<string | null>,
	maxChars: number,
	maxLines: number,
	diffFn: (oldText: string, newText: string) => VersionHunk[],
): Promise<VersionDiffSummary> {
	if (v.hasContent === false) return { added: 0, removed: 0, hunks: 0, same: false, tooBig: false, unreadable: true };
	const [cur, old] = await Promise.all([loadCur(), loadOld()]);
	return summarizeVersionDiff(old ?? "", cur ?? "", maxChars, maxLines, diffFn);
}

/** 恢复确认框里的差异摘要行（无有效摘要时为空）。 */
export function versionRestoreNote(s: (VersionDiffSummary & { key: string }) | null, key: string): string {
	if (!s || s.key !== key || s.same || s.tooBig || s.unreadable) return "";
	return `\n\n差异摘要：当前稿较此版 +${s.added} 行 / −${s.removed} 行（${s.hunks} 处改动）。`;
}

/** 摘要行文案：加载中 / 已清理 / 文本过大 / 一致 / 数值。 */
export function versionDiffSummaryText(
	s: VersionDiffSummary | null,
	loading: boolean,
	canRead: boolean,
): { text: string; tone: "loading" | "same" | "diff" | "muted" } {
	if (loading && !s) return { text: "正在算与当前稿的差异…", tone: "loading" };
	if (!s) return { text: canRead ? "差异摘要暂不可用" : "正文已清理，无法对比", tone: "muted" };
	if (s.unreadable) return { text: "正文已清理，无法对比", tone: "muted" };
	if (s.tooBig) return { text: "文本较大，点「对比当前稿」按逐行对照查看", tone: "muted" };
	if (s.same) return { text: "与当前稿一致", tone: "same" };
	return { text: `较当前稿：+${s.added} 行 / −${s.removed} 行 · ${s.hunks} 处改动`, tone: "diff" };
}

// ── 文档生长回放（历史方案 v3 · P1）纯逻辑 ─────────────────────────

/** 按空行切块（段落级），去掉纯空白块；首尾空白按原样忽略 */
export function splitBlocks(text: string): string[] {
	return (text ?? "")
		.replace(/\r\n/g, "\n")
		.split(/\n[ \t]*\n+/)
		.map((b) => b.trim())
		.filter((b) => b.length > 0);
}

export type BlockOp =
	| { type: "replace"; oldIndex: number; newIndex: number; oldBlock: string; newBlock: string }
	| { type: "insert"; newIndex: number; newBlock: string }
	| { type: "delete"; oldIndex: number; gapNewIndex: number; oldBlock: string };

interface Token {
	t: "eq" | "del" | "ins";
	oldI?: number;
	newI?: number;
}

/** 段落级 diff：返回 non-equal 操作序列（按阅读顺序；替换成对出现） */
export function diffBlocks(prevBlocks: string[], nextBlocks: string[]): BlockOp[] {
	const n = prevBlocks.length;
	const m = nextBlocks.length;
	const dp: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
	for (let i = n - 1; i >= 0; i--) {
		for (let j = m - 1; j >= 0; j--) {
			dp[i][j] = prevBlocks[i] === nextBlocks[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
		}
	}
	const tokens: Token[] = [];
	let i = 0;
	let j = 0;
	while (i < n && j < m) {
		if (prevBlocks[i] === nextBlocks[j]) {
			tokens.push({ t: "eq", oldI: i, newI: j });
			i++;
			j++;
		} else if (dp[i + 1][j] >= dp[i][j + 1]) {
			tokens.push({ t: "del", oldI: i });
			i++;
		} else {
			tokens.push({ t: "ins", newI: j });
			j++;
		}
	}
	while (i < n) tokens.push({ t: "del", oldI: i++ });
	while (j < m) tokens.push({ t: "ins", newI: j++ });

	const ops: BlockOp[] = [];
	let consumedNew = 0;
	let k = 0;
	while (k < tokens.length) {
		if (tokens[k].t === "eq") {
			consumedNew = (tokens[k].newI ?? consumedNew) + 1;
			k++;
			continue;
		}
		const dels: number[] = [];
		const inss: number[] = [];
		while (k < tokens.length && tokens[k].t !== "eq") {
			if (tokens[k].t === "del") dels.push(tokens[k].oldI as number);
			else inss.push(tokens[k].newI as number);
			k++;
		}
		const gap = inss.length > 0 ? (inss[0] as number) : consumedNew;
		const len = Math.max(dels.length, inss.length);
		for (let x = 0; x < len; x++) {
			const d = dels[x];
			const ins = inss[x];
			if (d !== undefined && ins !== undefined) {
				ops.push({ type: "replace", oldIndex: d, newIndex: ins, oldBlock: prevBlocks[d], newBlock: nextBlocks[ins] });
			} else if (ins !== undefined) {
				ops.push({ type: "insert", newIndex: ins, newBlock: nextBlocks[ins] });
			} else if (d !== undefined) {
				ops.push({ type: "delete", oldIndex: d, gapNewIndex: gap, oldBlock: prevBlocks[d] });
			}
		}
		if (inss.length > 0) consumedNew = (inss[inss.length - 1] as number) + 1;
	}
	return ops;
}

export interface VisibleBlock {
	key: string;
	text: string;
	kind: "normal" | "added" | "replaced" | "removing";
}

/**
 * 回放画面状态：把 prev→next 的 ops 应用前 applied 个后，当前应显示的块序列。
 * - replace 未应用前显示旧块（key nX:old），应用后显示新块（key nX，kind replaced）
 * - insert 应用后才出现（kind added）
 * - delete 尚未应用时占位显示（紧邻即将删除的那一块带 removing，用于淡出）
 */
export function computeVisibleBlocks(prevBlocks: string[], nextBlocks: string[], ops: BlockOp[], applied: number): VisibleBlock[] {
	const out: VisibleBlock[] = [];
	const opIndexByNew = new Map<number, { op: BlockOp; index: number }>();
	const deletesByGap = new Map<number, Array<{ op: BlockOp; index: number }>>();
	ops.forEach((op, idx) => {
		if (op.type === "delete") {
			const arr = deletesByGap.get(op.gapNewIndex) ?? [];
			arr.push({ op, index: idx });
			deletesByGap.set(op.gapNewIndex, arr);
		} else {
			opIndexByNew.set(op.newIndex, { op, index: idx });
		}
	});
	const emitDeletes = (gap: number): void => {
		for (const { op, index } of deletesByGap.get(gap) ?? []) {
			if (op.type !== "delete") continue;
			if (index < applied) continue; // 已删除：不再显示
			out.push({
				key: `d${op.oldIndex}`,
				text: op.oldBlock,
				kind: index === applied ? "removing" : "normal",
			});
		}
	};
	for (let ni = 0; ni < nextBlocks.length; ni++) {
		emitDeletes(ni);
		const hit = opIndexByNew.get(ni);
		if (!hit) {
			out.push({ key: `n${ni}`, text: nextBlocks[ni], kind: "normal" });
			continue;
		}
		const { op, index } = hit;
		if (op.type === "insert") {
			if (index < applied) out.push({ key: `n${ni}`, text: op.newBlock, kind: "added" });
			continue;
		}
		// replace
		if (op.type === "replace") {
			if (index < applied) out.push({ key: `n${ni}`, text: op.newBlock, kind: "replaced" });
			else out.push({ key: `n${ni}:old`, text: op.oldBlock, kind: "normal" });
		}
	}
	emitDeletes(nextBlocks.length);
	return out;
}

/** 每步间隔（毫秒）：整篇 1x 目标约 15–30 秒，随步数自动伸缩；速度倍率线性加速 */
export function stepDelayMs(totalSteps: number, speed: number): number {
	const steps = Math.max(1, totalSteps);
	const base = Math.min(700, Math.max(220, Math.round(18_000 / steps)));
	return Math.max(60, Math.round(base / Math.max(0.5, speed)));
}

/** 回放总时长估算（毫秒），用于「约 N 秒」提示 */
export function estimateReplayDuration(totalSteps: number, speed: number): number {
	return Math.max(0, totalSteps) * stepDelayMs(totalSteps, speed);
}

// ── File Recovery 可选来源（历史方案 v3 · P2）纯逻辑 ───────────────

export interface RecoverySnapshot {
	id: string;
	/** ISO 字符串 */
	timestamp: string;
	content: string;
}

function recOf(e: unknown): Record<string, unknown> | null {
	return e && typeof e === "object" ? (e as Record<string, unknown>) : null;
}

/**
 * 把 File Recovery 探测到的原始条目规范化为 {id, timestamp, content}：
 *  - 兼容常见字段名（timestamp / ts / time / mtime / createdAt；content / data / text）；
 *  - 时间戳支持毫秒数 / 秒数 / 可解析日期字符串；
 *  - 同一时间 + 内容指纹去重；按时间倒序返回。
 * 私有存储格式不在这里硬解析（拿不到可直接归一化的数组就返回空）。
 */
export function normalizeRecoverySnapshots(raw: unknown, path?: string): RecoverySnapshot[] {
	let list: unknown[] = [];
	if (Array.isArray(raw)) list = raw;
	else {
		const rec = recOf(raw);
		if (rec && Array.isArray(rec.snapshots)) list = rec.snapshots;
		else if (rec && Array.isArray(rec.items)) list = rec.items;
	}
	const out: RecoverySnapshot[] = [];
	const seen = new Set<string>();
	for (let i = 0; i < list.length; i++) {
		const rec = recOf(list[i]);
		if (!rec) continue;
		if (path && typeof rec.path === "string" && rec.path !== path) continue;
		const rawTs = rec.timestamp ?? rec.ts ?? rec.time ?? rec.mtime ?? rec.createdAt ?? rec.date;
		let ms = NaN;
		if (typeof rawTs === "number" && Number.isFinite(rawTs)) ms = rawTs < 1e12 ? rawTs * 1000 : rawTs;
		else if (typeof rawTs === "string") ms = new Date(rawTs).getTime();
		else if (rawTs instanceof Date) ms = rawTs.getTime();
		if (!Number.isFinite(ms)) continue;
		const content = rec.content ?? rec.data ?? rec.text;
		if (typeof content !== "string" || content.length === 0) continue;
		const fp = `${ms}|${content.length}|${content.slice(0, 48)}`;
		if (seen.has(fp)) continue;
		seen.add(fp);
		const id = typeof rec.id === "string" || typeof rec.id === "number" ? String(rec.id) : `fr-${ms}-${i}`;
		out.push({ id, timestamp: new Date(ms).toISOString(), content });
	}
	return out.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
}

/**
 * 合并主时间轴（本插件快照，按时间倒序）与 File Recovery 补充快照：
 *  - 插件快照统一补 source='snapshot' 与稳定 versionNo（按原始顺序倒推）；
 *  - 补充快照与某条插件快照时间相差 < 1 秒视为同一版本，跳过避免重复；
 *  - 补充快照之间同时间/同内容去重；ref 形如 `fr:<id>`，正文保存在 contents 映射中；
 *  - 合并后整体按时间倒序（同一时刻插件快照在前）。
 */
export function mergeTimelineVersions(
	snapshots: FileVersion[],
	extras: RecoverySnapshot[],
): { timeline: HistoryVersion[]; contents: Record<string, string> } {
	const snap: HistoryVersion[] = snapshots.map((v, idx) => ({
		...v,
		source: "snapshot" as const,
		versionNo: versionNoOf(v, idx, snapshots.length),
	}));
	const snapTimes = snap.map((v) => new Date(v.timestamp).getTime()).filter((t) => Number.isFinite(t));
	const contents: Record<string, string> = {};
	const fr: HistoryVersion[] = [];
	for (const s of extras) {
		const ms = new Date(s.timestamp).getTime();
		if (!Number.isFinite(ms)) continue;
		if (snapTimes.some((t) => Math.abs(t - ms) < 1000)) continue;
		if (fr.some((f) => f.timestamp === s.timestamp)) continue;
		const ref = `fr:${s.id}`;
		contents[ref] = s.content;
		fr.push({
			ref,
			timestamp: new Date(ms).toISOString(),
			addedLines: 0,
			removedLines: 0,
			words: s.content.replace(/\s+/g, "").length,
			hasContent: true,
			source: "file-recovery",
		});
	}
	const timeline = [...snap, ...fr].sort((a, b) => {
		const diff = new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime();
		if (diff !== 0) return diff;
		const sa = a.source === "file-recovery" ? 1 : 0;
		const sb = b.source === "file-recovery" ? 1 : 0;
		return sa - sb;
	});
	return { timeline, contents };
}