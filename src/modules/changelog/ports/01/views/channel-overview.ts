// 频道总览 · 数据面板 + 「关注地层」时间词云（2026-12-26 豆包工作）
// ------------------------------------------------------------------
// 纯函数、可单测、只读 metadata（不读正文）：
//   · KPI：收录篇数 / 领域与子主题数 / 均分 / 近 30 天新增 / 阅读状态
//   · 关注地层：近 6 个月按月分层的词云，层厚随当月篇数变化，字大小随词频变化
//   · 口径与领域频道同源：域名用 kwKey 合并，domainId = `domain:${kwKey(domain)}`
//     （与 deriveDomainChannels 一致），点词可直接跳到对应领域 / 子主题筛选。

import type { DerivedChannel } from "../core/channel-model.ts";
import type { DocMeta } from "../core/search-filter.ts";
import { domainOf, keywordOf, kwKey } from "../core/knowledge-map-build.ts";

export type StrataWordKind = "domain" | "keyword";
export type StrataWordSize = 1 | 2 | 3 | 4;
export type StrataVolume = 0 | 1 | 2 | 3 | 4;

export interface OverviewWord {
	name: string;
	count: number;
	kind: StrataWordKind;
	/** 所属领域显示名（点词时回到该领域）。 */
	domain: string;
	/** 仅 kind=keyword 时有：第二层子主题名。 */
	keyword?: string;
	/** `domain:${kwKey(domain)}`，与 deriveDomainChannels 生成的频道 id 一致。 */
	domainId: string;
	size: StrataWordSize;
}

export interface OverviewBand {
	/** `YYYY-MM` */
	key: string;
	/** 月份短标签，如 `12月` */
	label: string;
	/** 年份，如 `2026` */
	year: string;
	/** 当月带领域标签的笔记篇数（每篇只计一次）。 */
	count: number;
	/** 层厚档位：0 空月 / 1..4 由当月篇数相对最多月分档。 */
	volume: StrataVolume;
	words: OverviewWord[];
	/** 被截掉、未铺进词云的词数。 */
	more: number;
}

export interface OverviewDomain {
	id: string;
	name: string;
	count: number;
	keywords: Array<{ name: string; count: number }>;
}

export interface ChannelOverviewData {
	/** 带任一领域标签的笔记篇数（不含 rating 门槛，和派生频道口径一致）。 */
	total: number;
	domainCount: number;
	keywordCount: number;
	ratedCount: number;
	avgRating: number;
	recent30: number;
	unread: number;
	reading: number;
	done: number;
	domains: OverviewDomain[];
	bands: OverviewBand[];
	rangeLabel: string;
}

const BAND_COUNT = 6;
const TOP_WORDS = 12;
const DAY_MS = 86400000;

interface MonthBucket {
	notes: Set<string>;
	domains: Map<string, { name: string; count: number }>;
	keywords: Map<string, { name: string; count: number; domain: string; domKey: string }>;
}

function pad2(n: number): string {
	return String(n).padStart(2, "0");
}

function monthKeyOf(ms: number): string {
	const d = new Date(ms);
	return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;
}

function monthStart(ms: number): number {
	const d = new Date(ms);
	return new Date(d.getFullYear(), d.getMonth(), 1).getTime();
}

function monthKeyToStart(key: string): number {
	const [ys, ms] = key.split("-");
	const y = Number(ys) || 1970;
	const m = Number(ms) || 1;
	return new Date(y, m - 1, 1).getTime();
}

function shiftMonth(ms: number, delta: number): number {
	const d = new Date(ms);
	return new Date(d.getFullYear(), d.getMonth() + delta, 1).getTime();
}

function monthDiff(olderMs: number, newerMs: number): number {
	const a = new Date(olderMs);
	const b = new Date(newerMs);
	return (b.getFullYear() - a.getFullYear()) * 12 + (b.getMonth() - a.getMonth());
}

function displayMonthKey(ms: number): string {
	const d = new Date(ms);
	return `${d.getFullYear()}.${pad2(d.getMonth() + 1)}`;
}

function sizeOf(count: number, max: number): StrataWordSize {
	if (max <= 1) return 2;
	if (count === max) return 4;
	if (count >= max * 0.6) return 3;
	if (count >= max * 0.3) return 2;
	return 1;
}

function volumeOf(count: number, max: number): StrataVolume {
	if (count <= 0) return 0;
	if (max <= 1) return 2;
	if (count >= max * 0.75) return 4;
	if (count >= max * 0.45) return 3;
	if (count >= max * 0.2) return 2;
	return 1;
}

/**
 * 从全库 DocMeta 生成频道总览数据。
 * @param metas 全库元数据（buildDocMeta 产物）
 * @param derived deriveDomainChannels 的完整结果（含 < DOMAIN_MIN_COUNT 的领域）
 * @param roots 领域标签根（默认 ["关键词"]）
 * @param nowMs 当前时间（测试注入）
 */
export function buildChannelOverview(
	metas: readonly DocMeta[],
	derived: readonly DerivedChannel[],
	roots: readonly string[] | undefined,
	nowMs: number = Date.now(),
): ChannelOverviewData {
	const canonicalRoots = roots && roots.length ? [...roots] : ["关键词"];

	// 领域/关键词的展示名以派生频道为准，避免大小写变体出现两个词。
	const domainDisplay = new Map<string, string>();
	const keywordDisplay = new Map<string, string>();
	for (const d of derived) {
		const domKey = kwKey(d.def.name);
		domainDisplay.set(domKey, d.def.name);
		for (const kw of d.keywords) {
			keywordDisplay.set(`${domKey}\u0000${kwKey(kw.name)}`, kw.name);
		}
	}

	const domainAgg = new Map<
		string,
		{ name: string; count: number; keywords: Map<string, { name: string; count: number }> }
	>();
	const months = new Map<string, MonthBucket>();
	const cutoff = nowMs - 30 * DAY_MS;
	let total = 0;
	let ratedCount = 0;
	let ratedSum = 0;
	let recent30 = 0;
	let unread = 0;
	let reading = 0;
	let done = 0;

	for (const meta of metas) {
		const seenDomains = new Set<string>();
		const seenKeywords = new Set<string>();
		const keywordEntries: Array<{ domKey: string; domName: string; kwKeyId: string; kwName: string }> = [];

		for (const rawTag of meta.tags ?? []) {
			const tag = String(rawTag ?? "").replace(/^#/, "");
			const domRaw = domainOf(tag, canonicalRoots);
			if (!domRaw) continue;
			const domKey = kwKey(domRaw);
			const domName = domainDisplay.get(domKey) ?? domRaw.trim();
			if (!domKey || !domName) continue;
			seenDomains.add(domKey);

			const kwRaw = keywordOf(tag, canonicalRoots);
			if (!kwRaw) continue;
			const kwName = keywordDisplay.get(`${domKey}\u0000${kwKey(kwRaw)}`) ?? kwRaw.trim();
			if (!kwName || kwKey(kwName) === domKey) continue;
			const kwKeyId = `${domKey}\u0000${kwKey(kwName)}`;
			if (seenKeywords.has(kwKeyId)) continue;
			seenKeywords.add(kwKeyId);
			keywordEntries.push({ domKey, domName, kwKeyId, kwName });
		}

		if (!seenDomains.size) continue;

		total++;
		if (meta.rating > 0) {
			ratedCount++;
			ratedSum += meta.rating;
		}
		if (meta.mtime >= cutoff) recent30++;
		if (meta.status === "在读") reading++;
		else if (meta.status === "已读") done++;
		else unread++;

		for (const domKey of seenDomains) {
			let d = domainAgg.get(domKey);
			if (!d) {
				d = { name: domainDisplay.get(domKey) ?? domKey, count: 0, keywords: new Map() };
				domainAgg.set(domKey, d);
			}
			d.count++;
		}
		for (const ent of keywordEntries) {
			const d = domainAgg.get(ent.domKey);
			if (!d) continue;
			const kw = d.keywords.get(ent.kwKeyId);
			if (kw) kw.count++;
			else d.keywords.set(ent.kwKeyId, { name: ent.kwName, count: 1 });
		}

		const mk = monthKeyOf(meta.mtime);
		let bucket = months.get(mk);
		if (!bucket) {
			bucket = { notes: new Set(), domains: new Map(), keywords: new Map() };
			months.set(mk, bucket);
		}
		bucket.notes.add(meta.path);
		for (const domKey of seenDomains) {
			const dom = bucket.domains.get(domKey);
			const name = domainDisplay.get(domKey) ?? domKey;
			if (dom) dom.count++;
			else bucket.domains.set(domKey, { name, count: 1 });
		}
		for (const ent of keywordEntries) {
			const kw = bucket.keywords.get(ent.kwKeyId);
			if (kw) kw.count++;
			else {
				bucket.keywords.set(ent.kwKeyId, {
					name: ent.kwName,
					count: 1,
					domain: ent.domName,
					domKey: ent.domKey,
				});
			}
		}
	}

	const domains: OverviewDomain[] = [...domainAgg.entries()]
		.map(([domKey, d]) => ({
			id: `domain:${domKey}`,
			name: d.name,
			count: d.count,
			keywords: [...d.keywords.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "zh")),
		}))
		.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "zh"));

	const keywordCount = domains.reduce((sum, d) => sum + d.keywords.length, 0);

	const activeStarts = [...months.keys()].map(monthKeyToStart).sort((a, b) => a - b);
	const bands: OverviewBand[] = [];
	let rangeLabel = "";
	if (activeStarts.length) {
		const currentStart = monthStart(nowMs);
		const latestActive = activeStarts[activeStarts.length - 1];
		// 最近一条也过去 2 个月以上时，把窗口锚到最近活跃月，避免整屏都是空层。
		const anchor = monthDiff(latestActive, currentStart) >= 2 ? latestActive : currentStart;
		const starts: number[] = [];
		for (let i = 0; i < BAND_COUNT; i++) starts.push(shiftMonth(anchor, -i));
		const buckets = starts.map((ms) => months.get(monthKeyOf(ms)));
		const maxCount = Math.max(1, ...buckets.map((b) => b?.notes.size ?? 0));

		for (let i = 0; i < starts.length; i++) {
			const ms = starts[i];
			const bucket = buckets[i];
			const count = bucket?.notes.size ?? 0;
			const rawWords: Array<Omit<OverviewWord, "size">> = [];
			if (bucket) {
				for (const [domKey, dom] of bucket.domains) {
					rawWords.push({
						name: dom.name,
						count: dom.count,
						kind: "domain",
						domain: dom.name,
						domainId: `domain:${domKey}`,
					});
				}
				for (const kw of bucket.keywords.values()) {
					rawWords.push({
						name: kw.name,
						count: kw.count,
						kind: "keyword",
						domain: kw.domain,
						keyword: kw.name,
						domainId: `domain:${kw.domKey}`,
					});
				}
			}
			rawWords.sort((a, b) => {
				if (b.count !== a.count) return b.count - a.count;
				if (a.kind !== b.kind) return a.kind === "domain" ? -1 : 1;
				return a.name.localeCompare(b.name, "zh");
			});
			const maxWord = Math.max(1, rawWords[0]?.count ?? 1);
			const top = rawWords.slice(0, TOP_WORDS).map((w) => ({ ...w, size: sizeOf(w.count, maxWord) }));
			const d = new Date(ms);
			bands.push({
				key: monthKeyOf(ms),
				label: `${d.getMonth() + 1}月`,
				year: String(d.getFullYear()),
				count,
				volume: volumeOf(count, maxCount),
				words: top,
				more: Math.max(0, rawWords.length - top.length),
			});
		}
		const oldest = starts[starts.length - 1];
		const newest = starts[0];
		rangeLabel = `${displayMonthKey(oldest)}–${displayMonthKey(newest)}`;
	}

	return {
		total,
		domainCount: domains.length,
		keywordCount,
		ratedCount,
		avgRating: ratedCount ? ratedSum / ratedCount : 0,
		recent30,
		unread,
		reading,
		done,
		domains,
		bands,
		rangeLabel,
	};
}