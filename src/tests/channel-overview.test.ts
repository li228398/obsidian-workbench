import test from "node:test";
import assert from "node:assert/strict";
import { buildChannelOverview } from "../modules/changelog/ports/01/views/channel-overview.ts";
import type { DerivedChannel } from "../modules/changelog/ports/01/core/channel-model.ts";
import type { DocMeta } from "../modules/changelog/ports/01/core/search-filter.ts";

function meta(over: Partial<DocMeta> & { path: string }): DocMeta {
	return {
		ctime: 0,
		mtime: 0,
		tags: [],
		status: "",
		rating: 0,
		progress: 0,
		idle: false,
		overdue: false,
		...over,
	};
}

function derived(name: string, keywords: Array<{ name: string; count: number }> = []): DerivedChannel {
	return {
		def: {
			id: `domain:${name.toLowerCase()}`,
			name,
			source: "domain",
			domain: { roots: ["关键词"], name },
			chips: [],
			sort: "recent",
		},
		count: 0,
		keywords,
	};
}

const ROOTS = ["关键词"];
const NOW = new Date(2026, 11, 26, 12, 0, 0).getTime();
const day = (y: number, m: number, d: number): number => new Date(y, m - 1, d, 12).getTime();

test("频道总览：空数据不产 KPI 也不画空地层", () => {
	const data = buildChannelOverview([], [], ROOTS, NOW);
	assert.equal(data.total, 0);
	assert.equal(data.domainCount, 0);
	assert.equal(data.keywordCount, 0);
	assert.equal(data.avgRating, 0);
	assert.equal(data.bands.length, 0);
	assert.equal(data.rangeLabel, "");
});

test("频道总览：KPI 与领域/关键词口径同源，单篇内重复标签只计一次", () => {
	const metas = [
		meta({ path: "a.md", mtime: day(2026, 12, 20), tags: ["关键词/政治/联邦制", "关键词/政治", "#归档"], status: "已读", rating: 5 }),
		meta({ path: "b.md", mtime: day(2026, 12, 10), tags: ["关键词/政治/联邦制", "关键词/经济/税制"], status: "在读", rating: 3 }),
		meta({ path: "c.md", mtime: day(2026, 11, 15), tags: ["关键词/技术/前端"], status: "" }),
		meta({ path: "d.md", mtime: day(2026, 8, 1), tags: ["关键词/历史/唐"], status: "已读", rating: 4 }),
	];
	const list: DerivedChannel[] = [
		derived("政治", [{ name: "联邦制", count: 2 }]),
		derived("经济", [{ name: "税制", count: 1 }]),
		derived("技术", [{ name: "前端", count: 1 }]),
		derived("历史", [{ name: "唐", count: 1 }]),
	];
	const ov = buildChannelOverview(metas, list, ROOTS, NOW);
	assert.equal(ov.total, 4);
	assert.equal(ov.domainCount, 4);
	assert.equal(ov.keywordCount, 4);
	assert.equal(ov.ratedCount, 3);
	assert.equal(ov.avgRating, 4);
	assert.equal(ov.recent30, 2);
	assert.equal(ov.reading, 1);
	assert.equal(ov.done, 2);
	assert.equal(ov.unread, 1);
	assert.equal(ov.domains[0].name, "政治");
	assert.equal(ov.domains[0].id, "domain:政治");
	assert.equal(ov.domains[0].count, 2);
	assert.equal(ov.domains[0].keywords[0].name, "联邦制");
	assert.equal(ov.domains[0].keywords[0].count, 2);
});

test("频道总览：关注地层按最近 6 个自然月分层，新→旧，层厚与词频分档", () => {
	const metas = [
		meta({ path: "a.md", mtime: day(2026, 12, 20), tags: ["关键词/政治/联邦制", "关键词/政治"], rating: 5 }),
		meta({ path: "b.md", mtime: day(2026, 12, 10), tags: ["关键词/政治/联邦制", "关键词/经济/税制"], rating: 3 }),
		meta({ path: "c.md", mtime: day(2026, 11, 15), tags: ["关键词/技术/前端"] }),
		meta({ path: "d.md", mtime: day(2026, 8, 1), tags: ["关键词/历史/唐"] }),
	];
	const list: DerivedChannel[] = [
		derived("政治", [{ name: "联邦制", count: 2 }]),
		derived("经济", [{ name: "税制", count: 1 }]),
		derived("技术", [{ name: "前端", count: 1 }]),
		derived("历史", [{ name: "唐", count: 1 }]),
	];
	const ov = buildChannelOverview(metas, list, ROOTS, NOW);
	assert.equal(ov.rangeLabel, "2026.07–2026.12");
	assert.deepEqual(ov.bands.map((b) => b.key), ["2026-12", "2026-11", "2026-10", "2026-09", "2026-08", "2026-07"]);
	const dec = ov.bands[0];
	assert.equal(dec.label, "12月");
	assert.equal(dec.year, "2026");
	assert.equal(dec.count, 2);
	assert.equal(dec.volume, 4);
	const fed = dec.words.find((w) => w.name === "联邦制");
	assert.ok(fed);
	assert.equal(fed.kind, "keyword");
	assert.equal(fed.keyword, "联邦制");
	assert.equal(fed.domain, "政治");
	assert.equal(fed.domainId, "domain:政治");
	assert.equal(fed.count, 2);
	assert.equal(fed.size, 4);
	const nov = ov.bands[1];
	assert.equal(nov.count, 1);
	assert.ok(nov.words.some((w) => w.name === "技术" && w.kind === "domain" && w.domainId === "domain:技术"));
	const oct = ov.bands[2];
	assert.equal(oct.count, 0);
	assert.equal(oct.volume, 0);
	assert.equal(oct.words.length, 0);
});

test("频道总览：最近活跃月距今超过 2 个月时窗口锚到最近活跃月，避免整屏空层", () => {
	const metas = [
		meta({ path: "old.md", mtime: day(2025, 3, 10), tags: ["关键词/旧事/根源"] }),
	];
	const ov = buildChannelOverview(metas, [derived("旧事", [{ name: "根源", count: 1 }])], ROOTS, NOW);
	assert.equal(ov.bands[0].key, "2025-03");
	assert.equal(ov.bands[0].count, 1);
	assert.equal(ov.bands[ov.bands.length - 1].key, "2024-10");
	assert.equal(ov.rangeLabel, "2024.10–2025.03");
});