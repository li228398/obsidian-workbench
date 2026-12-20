// 豆包工作 · 卡片工作台纯辅助（摘要/分组展开/搜索评分/排序与筛选常量）
import { groupCards, normFolderPath, type CardItem, type GroupDim, type SourceKind } from "../core/card-source";
import type { ContentCache } from "../core/search-scan";
import type { PluginLinkItem } from "../core/plugin-links";

/**
 * 已选条目的来源记录（"在哪选的"）。
 * `top` 只上溯一级（文件夹取第一段 / 标签取第一段 / 其它取范围名），
 * 用于卡片徽标与已选分组；`kind`+`value` 是完整来源，用于在来源树上精确定位节点。
 */
export interface SelSource {
	kind: SourceKind;
	value: string;
	top: string;
}

/** 文件夹聚合结果（递归含子树）。由 folderAgg() 一次遍历产出。 */
export interface FolderAgg {
	/** 总文件数（含子树） */
	files: number;
	/** 已读文件数（read===true） */
	read: number;
	/** 子树总字数 */
	words: number;
	/** 子树内「未完成笔记」数（incompletePct>=0） */
	incomplete: number;
	/** 子树内最近修改时间（ms），0 = 无 */
	date: number;
	/** 直接子文件夹数（不含子孙；与文件浏览器增强同口径） */
	subfolders: number;
}

export interface RenderEntry {
	group?: string;
	groupCount?: number;
	item?: CardItem;
}

/** 每次追加的卡片条数（含组头）。大库只先画前几屏，滚动到底再续。 */
export const BATCH = 60;

/** 搜索命中评分：标题 ×3 + 正文（N5 相关性排序用）。 */
export function scoreOf(hit: { titleHits: number; bodyHits: number } | undefined): number {
	if (!hit) return 0;
	return hit.titleHits * 3 + hit.bodyHits;
}

/** 首个命中词在正文中的位置（用于 N4 片段直达定位光标行）。 */
export function firstHitPos(body: string, terms: string[]): number {
	let best = -1;
	for (const t of terms) {
		if (!t) continue;
		const i = body.indexOf(t);
		if (i >= 0 && (best < 0 || i < best)) best = i;
	}
	return best;
}

/** ContentCache → 落盘缓存结构（[mtime, content]）。 */
export function cacheToRecord(cache: ContentCache): Record<string, [number, string]> {
	const out: Record<string, [number, string]> = {};
	for (const e of cache.entries()) out[e.path] = [e.mtime, e.content];
	return out;
}

/** 把"分组后的卡片"摊平成渲染序列（组头 + 卡片），便于分片追加。 */
export function buildRenderList(
	items: CardItem[],
	dim: GroupDim,
	sourceOf?: (it: CardItem) => string,
): RenderEntry[] {
	const out: RenderEntry[] = [];
	for (const g of groupCards(items, dim, sourceOf)) {
		if (dim !== "none") out.push({ group: g.key, groupCount: g.items.length });
		for (const it of g.items) out.push({ item: it });
	}
	return out;
}

/** 取正文的规范化摘要：去 frontmatter、跳空行/标题/装饰行、压平为单行，最多 maxLines 段。 */
export function extractExcerpt(content: string, maxLines: number): string {
	let body = content;
	if (body.startsWith("---")) {
		const end = body.indexOf("\n---", 3);
		if (end >= 0) {
			const nl = body.indexOf("\n", end + 1);
			body = nl >= 0 ? body.slice(nl + 1) : "";
		}
	}
	const lines: string[] = [];
	for (const raw of body.split(/\r?\n/)) {
		const t = raw.trim();
		if (!t) continue;
		if (/^#{1,6}\s/.test(t)) continue; // 跳过标题
		if (/^[-*_]{3,}$/.test(t)) continue; // 跳过分隔线
		// 跳过纯 dataview 字段行（`归档时间:: 2026-11-27`），不进摘要
		if (/^[\w一-龥\-]+::\s/.test(t)) continue;
		const cleaned = t
			// 剥内联 dataview 字段 `[归档时间:: 2026-11-27]` / `[字段::]`
			.replace(/\[[^\[\]]*::[^\[\]]*\]/g, "")
			.replace(/[*_`~]/g, "")
			.replace(/^[>#\-\s]+/, "")
			.trim();
		if (cleaned) lines.push(cleaned);
		if (lines.length >= maxLines) break;
	}
	return lines.join(" ").slice(0, 300);
}

/**
 * 三插件联动条目 → 卡片条目。
 * 普通字段填中性值（0 / 空 / 未读）——它们不参与本插件的统计口径，
 * 排序时 mtime 全 0，由 sortCards 的 path 兜底保持稳定。
 */
export function toLinkCardItem(it: PluginLinkItem): CardItem {
	const slash = it.path.lastIndexOf("/");
	return {
		path: it.path,
		title: it.title,
		folder: normFolderPath(slash > 0 ? it.path.slice(0, slash) : ""),
		mtime: 0,
		ctime: 0,
		words: 0,
		readingStatus: "未读",
		read: false,
		startDate: "",
		planDate: "",
		overdue: false,
		incompletePct: -1,
		taskTotal: 0,
		taskOpen: 0,
		tags: [],
		refs: 0,
		props: {},
		usageCount: 0,
		usageLast: 0,
		usageToday: 0,
		line: it.line,
		excerpt: it.excerpt,
		linkKind: it.kind,
	};
}

export const USAGE_ITEMS: Array<{ value: string; label: string }> = [
	{ value: "today", label: "今日读过" },
	{ value: "recent", label: "近 7 天读过" },
	{ value: "created-week", label: "近 7 天新建" },
	{ value: "frequent", label: "常返" },
	{ value: "idle", label: "久未打开" },
];
export const USAGE_LABEL: Record<string, string> = {
	today: "今日读过",
	recent: "近 7 天读过",
	"created-week": "近 7 天新建",
	frequent: "常返",
	idle: "久未打开",
	any: "有打开记录",
};
export const SORT_ITEMS: Array<{ value: string; label: string }> = [
	{ value: "mtime", label: "最近编辑" },
	// 批二 A0-2：三叙事排序——「变动」由现成 mtime 承担；摘录/断链为视图层新维度（见 NarrativeSort）
	{ value: "excerpt", label: "摘录最多" },
	{ value: "links", label: "断链最多" },
	{ value: "ctime", label: "创建时间" },
	{ value: "name", label: "文件名" },
	{ value: "refs", label: "引用次数" },
	{ value: "usage", label: "打开次数" },
];
export const GROUP_ITEMS: Array<{ value: string; label: string }> = [
	{ value: "none", label: "不分组" },
	{ value: "folder", label: "文件夹" },
	{ value: "tag", label: "标签" },
	{ value: "read", label: "已读" },
	{ value: "incomplete", label: "未完成" },
	{ value: "task", label: "任务状态" },
	// 2026-11-05 用户要求：按体量（3千/1万/2万/5万/10万）与按创建日期（近一月）
	{ value: "words", label: "字数档" },
	{ value: "ctime", label: "创建日期" },
];

/** 时间戳显示：当日给 HH:mm，其余给日期（用户 2026-10-12 确认）。 */
export function timeLabel(ts: number): string {	if (!ts) return "";
	const d = new Date(ts);
	const now = new Date();
	const sameDay =
		d.getFullYear() === now.getFullYear() &&
		d.getMonth() === now.getMonth() &&
		d.getDate() === now.getDate();
	const p = (n: number) => String(n).padStart(2, "0");
	if (sameDay) return `${p(d.getHours())}:${p(d.getMinutes())}`;
	if (d.getFullYear() === now.getFullYear()) return `${d.getMonth() + 1}月${d.getDate()}日`;
	return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
}
