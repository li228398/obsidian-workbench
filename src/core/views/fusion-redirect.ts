// 融合收编重定向（2026-12-17）
// 融合后旧视图不再占导航位，但旧命令 / 旧桥调用 / 遗留跳转仍可能拿着旧 viewId 调 openView。
// 在这里做唯一一处「旧 id → 新融合视图 + 页签」解析，保证旧调用自动落到新中枢对应模式，
// 不再把人甩进已收编的独立旧视图（P1-2e 重复侧入口削减）。旧视图注册仍保留，老布局可恢复。

export interface FusionRedirect {
	readonly viewId: string;
	readonly tab?: string;
}

const REDIRECTS: Readonly<Record<string, FusionRedirect>> = {
	// 融合 4 · 书籍中心
	"folder-outline-view": { viewId: "workbench-outline-books-center", tab: "books" },
	"author-summary-view": { viewId: "workbench-outline-books-center", tab: "authors" },
	"book-entry-view": { viewId: "workbench-outline-books-center", tab: "short" },
	// 融合 5 · 治理中心
	"outline-health-center-view": { viewId: "workbench-outline-governance", tab: "quality:overview" },
	"link-checkup-view": { viewId: "workbench-outline-governance", tab: "quality:links" },
	"link-health-view": { viewId: "workbench-outline-governance", tab: "quality:links" },
	"meaningless-link-view": { viewId: "workbench-outline-governance", tab: "quality:links" },
	"heading-dup-browser": { viewId: "workbench-outline-governance", tab: "dup:headings" },
	"vault-changelog-doc-dup": { viewId: "workbench-outline-governance", tab: "dup:fragments" },
	"recycle-bin-view": { viewId: "workbench-outline-governance", tab: "recycle" },
	// 融合 6 · 高级搜索中心
	"vault-changelog-ai-search": { viewId: "workbench-changelog-advanced-search", tab: "vault" },
	"lighthouse-sidebar-view": { viewId: "workbench-changelog-advanced-search", tab: "lighthouse" },
	// 2026-12-17 · 全库字数统计并入大纲看板（原「大纲字数统计」独立视图不再占导航位）
	"heading-word-count": { viewId: "outline-board-view" },
	// 2026-12-18 · 知识类「今日工作台」并入任务中枢
	"highlight-blocks-view": { viewId: "vault-changelog-task-center" },
	// 2026-12-18 · 闪念灵感 + Flomo 回顾 → 闪念中心；统计报告 + 星图 → 成长统计（收敛 38 → 36）
	"memoria-view": { viewId: "workbench-knowledge-flash-center", tab: "memoria" },
	"flomo-view": { viewId: "workbench-knowledge-flash-center", tab: "flomo" },
	"stats-view": { viewId: "workbench-knowledge-growth-center", tab: "stats" },
	"star-map-view": { viewId: "workbench-knowledge-growth-center", tab: "starmap" },
};

/** 旧 id → 融合视图与页签；不是被收编的旧视图时原样返回（保留调用方 opts.tab 优先） */
export function resolveFusionTarget(
	viewId: string,
	opts?: { tab?: string; side?: "main" | "left" | "right" },
): { viewId: string; opts?: { tab?: string; side?: "main" | "left" | "right" } } {
	const hit = REDIRECTS[viewId];
	if (!hit) return { viewId, opts };
	return {
		viewId: hit.viewId,
		opts: {
			...(opts?.side ? { side: opts.side } : {}),
			tab: opts?.tab ?? hit.tab,
		},
	};
}

/** 被收编的旧视图 id 清单（测试/自检用） */
export function fusionRedirectIds(): string[] {
	return Object.keys(REDIRECTS).sort();
}