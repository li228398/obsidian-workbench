import { ItemView, WorkspaceLeaf, setIcon } from "obsidian";
import { segmented } from "../../modules/outline/ports/03/design/kit";
import { sharedSearchIndex } from "../search/searchIndexService";
import { searchCacheV2SizeBytes } from "../search/searchCacheStoreV2";
import { headCollapseStore } from "../ui/head-card.ts";

/**
 * 高级搜索中心（2026-12-17 融合；2026-12-22 P1-9 信息架构重做）
 *
 * 统一外壳、两个模式：
 *   · 全库搜索（默认）：外壳自己的搜索框 + 结果区（笔记 + 高亮块一次搜完）；
 *     需要布尔条件、同段/同行、筛选/收藏检索式时，点「高级语法」按需挂载旧 ai-search，
 *     同一时间只露出一套搜索框，不再把旧视图整页垫在默认首屏下面（消上下半屏）。
 *   · 灯塔聚焦：只挂高亮块灯塔视图，外壳收起搜索框/状态/快捷条，把高度全部让给灯塔。
 * 旧两个视图仍注册保留（旧命令/旧布局兼容），旧 lighthouse 也会重定向到本视图 lighthouse 模式。
 */
export const ADVANCED_SEARCH_VIEW_TYPE = "workbench-changelog-advanced-search";

export type AdvancedSearchTab = "vault" | "lighthouse";
type SearchScope = "all" | "notes" | "blocks";

const TABS: ReadonlyArray<{ key: AdvancedSearchTab; label: string; viewId: string; hint: string }> = [
	{
		key: "vault",
		label: "全库搜索",
		viewId: "vault-changelog-ai-search",
		hint: "一次搜全部笔记正文/标题与高亮块；点「高级语法」可展开布尔条件、同段/同行与高级筛选。",
	},
	{
		key: "lighthouse",
		label: "灯塔聚焦",
		viewId: "lighthouse-sidebar-view",
		hint: "聚焦高亮块：灯塔检索、追问与跳转，外壳搜索区自动收起，把整屏让给灯塔。",
	},
];

const RECENT_KEY = "wb-advanced-search-recent";
const FAV_KEY = "wb-advanced-search-favorites";
const MAX_NOTE_HITS = 16;
const MAX_BLOCK_HITS = 20;

export interface AdvancedSearchCenterDeps {
	createById: (viewId: string) => ItemView | null;
}

interface ChildState {
	view: ItemView;
	host: HTMLElement;
}

interface UnifiedHit {
	kind: "note" | "block";
	title: string;
	subtitle: string;
	snippet: string;
	hitAt: number;
	hitLen: number;
	meta: string[];
	reason: string;
	themeColor?: string;
	open: () => void;
}

interface RecentHit {
	kind: "note" | "block";
	title: string;
	subtitle: string;
	snippet: string;
	hitAt: number;
	hitLen: number;
	meta: string[];
	reason: string;
	themeColor?: string;
	open: () => void;
}

function readList(key: string): string[] {
	try {
		const raw = localStorage.getItem(key);
		const v = raw ? JSON.parse(raw) : [];
		return Array.isArray(v) ? v.filter((x) => typeof x === "string").slice(0, 20) : [];
	} catch {
		return [];
	}
}
function writeList(key: string, list: string[]) {
	try {
		localStorage.setItem(key, JSON.stringify(list.slice(0, 20)));
	} catch {
		/* ignore */
	}
}

function escapeRegExp(s: string): string {
	return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** 用 <mark> 安全高亮（只用 textContent，不拼 innerHTML）。 */
function appendHighlighted(parent: HTMLElement, text: string, query: string): void {
	if (!query) {
		parent.textContent = text;
		return;
	}
	const re = new RegExp(escapeRegExp(query), "ig");
	let last = 0;
	let m: RegExpExecArray | null;
	while ((m = re.exec(text)) !== null) {
		if (m.index > last) parent.appendChild(document.createTextNode(text.slice(last, m.index)));
		const mark = document.createElement("mark");
		mark.className = "was-mark";
		mark.textContent = m[0];
		parent.appendChild(mark);
		last = m.index + m[0].length;
		if (m[0].length === 0) break;
	}
	if (last < text.length) parent.appendChild(document.createTextNode(text.slice(last)));
}

function snippetOf(text: string, query: string, radius = 70): { text: string; hitAt: number; hitLen: number } {
	const lower = text.toLowerCase();
	const at = lower.indexOf(query.toLowerCase());
	if (at < 0) return { text: text.slice(0, radius * 2), hitAt: -1, hitLen: 0 };
	const start = Math.max(0, at - radius);
	const end = Math.min(text.length, at + query.length + radius);
	return {
		text: (start > 0 ? "…" : "") + text.slice(start, end) + (end < text.length ? "…" : ""),
		hitAt: at - start + (start > 0 ? 1 : 0),
		hitLen: query.length,
	};
}

function flattenText(v: unknown): string {
	if (typeof v === "string") return v;
	if (typeof v === "number" || typeof v === "boolean") return String(v);
	return "";
}

function hashHue(s: string): number {
	let h = 0;
	for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360;
	return h;
}

export class AdvancedSearchCenterView extends ItemView {
	private readonly deps: AdvancedSearchCenterDeps;
	private active: AdvancedSearchTab = "vault";
	/** 全库搜索模式下是否展开「高级语法」（按需挂载旧 ai-search 条件构建器）。 */
	private advancedOpen = false;
	private readonly mounted = new Map<AdvancedSearchTab, ChildState>();
	private rootEl: HTMLElement | null = null;
	private advBtn: HTMLElement | null = null;
	private segEl: HTMLElement | null = null;
	private panelEl: HTMLElement | null = null;
	private switching = false;
	private queued: AdvancedSearchTab | null = null;

	// —— 统一检索状态 ——
	private inputEl: HTMLInputElement | null = null;
	private resultsEl: HTMLElement | null = null;
	private quickEl: HTMLElement | null = null;
	private statusEl: HTMLElement | null = null;
	private scopeEl: HTMLElement | null = null;
	private filtersEl: HTMLElement | null = null;
	/** 筛选弹出面板是否展开（P1-3：四个快捷筛选 + 主题/标签/时间收进「筛选」按钮）。 */
	private filterOpen = false;
	private favBtn: HTMLElement | null = null;
	private query = "";
	private searchScope: SearchScope = "all";
	private filterStar = false;
	private filterKeep = false;
	private filterPlan = false;
	private filterHighRating = false;
	private filterTheme = "";
	private filterTag = "";
	private filterTimeDays = 0;
	private searchTimer: number | null = null;
	private searchSeq = 0;
	private searchOpen = false;
	private selectedIdx = -1;
	private flatHits: UnifiedHit[] = [];
	private recent: string[] = [];
	private favorites: string[] = [];
	private loadingIndex = false;
	private onDocKeyDown = (e: KeyboardEvent) => this.handleGlobalKey(e);
	private onDocPointerDown = (e: PointerEvent) => {
		if (!this.filterOpen) return;
		const target = e.target as Node | null;
		if (target && this.filtersEl && this.filtersEl.contains(target)) return;
		this.setFilterOpen(false);
	};

	constructor(leaf: WorkspaceLeaf, deps: AdvancedSearchCenterDeps) {
		super(leaf);
		this.deps = deps;
	}

	getViewType(): string {
		return ADVANCED_SEARCH_VIEW_TYPE;
	}

	getDisplayText(): string {
		return "高级搜索";
	}

	getIcon(): string {
		return "search";
	}

	async onOpen(): Promise<void> {
		const root = this.contentEl;
		root.empty();
		root.addClass("was-center");
		this.rootEl = root;
		this.recent = readList(RECENT_KEY);
		this.favorites = readList(FAV_KEY);

		const bar = root.createDiv({ cls: "was-bar" });
		const top = bar.createDiv({ cls: "was-bar-top" });
		const brand = top.createDiv({ cls: "was-brand" });
		const iconEl = brand.createSpan({ cls: "was-brand-icon" });
		setIcon(iconEl, "search");
		brand.createSpan({ cls: "was-brand-label", text: "高级搜索" });
		const right = top.createDiv({ cls: "was-bar-right" });
		this.advBtn = right.createEl("button", {
			cls: "was-adv-toggle",
			text: "高级语法",
			attr: { type: "button", "aria-pressed": "false", title: "展开布尔条件 / 同段同行 / 筛选 / 收藏检索式" },
		});
		this.advBtn.addEventListener("click", () => this.setAdvancedOpen(!this.advancedOpen));
		this.segEl = right.createDiv({ cls: "was-seg" });
		// P1-5b（2026-12-22）：外壳头部可收起 —— 收起后隐藏搜索框 / 状态行 / 快捷筛选，只留品牌与模式切换。
		const headStore = headCollapseStore("advanced-search");
		const headToggle = right.createEl("button", {
			cls: "was-head-toggle",
			attr: { type: "button" },
		});
		const paintHeadCollapsed = (): void => {
			const collapsed = headStore.get();
			bar.toggleClass("is-head-collapsed", collapsed);
			const label = collapsed ? "展开头部卡片" : "收起头部卡片";
			headToggle.setAttr("aria-expanded", collapsed ? "false" : "true");
			headToggle.setAttr("aria-label", label);
			headToggle.setAttr("title", label);
			setIcon(headToggle, collapsed ? "chevron-down" : "chevron-up");
		};
		headToggle.addEventListener("click", () => {
			headStore.set(!headStore.get());
			paintHeadCollapsed();
		});
		paintHeadCollapsed();
		this.buildSearchRow(bar);
		this.statusEl = bar.createDiv({ cls: "was-status", attr: { "aria-live": "polite" } });
		this.quickEl = bar.createDiv({ cls: "was-quick" });
		this.renderQuick();

		this.resultsEl = root.createDiv({ cls: "was-results", attr: { hidden: "true" } });
		this.panelEl = root.createDiv({ cls: "was-panel" });

		document.addEventListener("keydown", this.onDocKeyDown);
		document.addEventListener("pointerdown", this.onDocPointerDown);
		// 预热共享缓存（不阻塞首屏）：让首次搜索直接命中内存/索引
		this.loadingIndex = true;
		this.updateStatus("正在准备检索缓存…");
		void this.warmSharedCache();

		await this.selectTab(this.active);
		this.renderQuick();
	}

	async onClose(): Promise<void> {
		if (this.searchTimer !== null) window.clearTimeout(this.searchTimer);
		this.searchTimer = null;
		this.searchSeq++;
		document.removeEventListener("keydown", this.onDocKeyDown);
		document.removeEventListener("pointerdown", this.onDocPointerDown);
		this.filterOpen = false;
		const entries = [...this.mounted.values()];
		this.mounted.clear();
		for (const { view, host } of entries) {
			try {
				await (view as unknown as { onClose(): Promise<void> | void }).onClose();
			} catch (error) {
				console.error("[advanced-search] 内嵌视图关闭失败:", error);
			}
			try {
				this.removeChild(view);
			} catch {
				/* 已卸载 */
			}
			host.remove();
		}
		this.segEl = null;
		this.rootEl = null;
		this.advBtn = null;
		this.panelEl = null;
		this.resultsEl = null;
		this.quickEl = null;
		this.statusEl = null;
		this.scopeEl = null;
		this.filtersEl = null;
		this.inputEl = null;
		this.favBtn = null;
		this.flatHits = [];
		this.switching = false;
		this.queued = null;
		this.searchOpen = false;
		this.advancedOpen = false;
		this.contentEl.empty();
	}

	activeTab(): AdvancedSearchTab {
		return this.active;
	}

	async selectTab(tab: string): Promise<void> {
		const hit = TABS.find((t) => t.key === tab);
		if (!hit) return;
		if (this.switching) {
			this.queued = hit.key;
			return;
		}
		this.switching = true;
		try {
			await this.showTab(hit.key);
		} finally {
			this.switching = false;
		}
		const next = this.queued;
		this.queued = null;
		if (next && next !== this.active) await this.selectTab(next);
	}

	private async showTab(key: AdvancedSearchTab): Promise<void> {
		this.active = key;
		this.syncBar();
		if (key === "lighthouse") {
			this.setSearchOpen(false);
			await this.mountChild(key, this.panelEl);
			return;
		}
		// 全库搜索：默认用外壳自己的搜索（不再整页垫旧 ai-search）；只有点「高级语法」才挂它
		if (this.advancedOpen) {
			this.setSearchOpen(false);
			await this.mountChild("vault", this.panelEl);
			return;
		}
		this.detachHosts();
		if (this.query && this.resultsEl) {
			this.setSearchOpen(true);
			void this.runUnifiedSearch();
		} else {
			this.setSearchOpen(false);
			if (this.panelEl) this.renderHome(this.panelEl);
		}
	}

	private detachHosts(): void {
		for (const child of this.mounted.values()) child.host.remove();
	}

	/** 挂载（或复挂）内嵌子视图；同一时刻面板里只保留一个宿主。 */
	private async mountChild(key: AdvancedSearchTab, panel: HTMLElement | null): Promise<void> {
		if (!panel) return;
		const spec = TABS.find((t) => t.key === key) ?? TABS[0];
		for (const [k, child] of this.mounted) {
			if (k !== key) child.host.remove();
		}
		const existing = this.mounted.get(key);
		if (existing) {
			panel.empty();
			panel.appendChild(existing.host);
			return;
		}
		let view: ItemView | null;
		try {
			view = this.deps.createById(spec.viewId);
		} catch (error) {
			console.error("[advanced-search] 内嵌视图创建失败:", spec.viewId, error);
			view = null;
		}
		if (!view) {
			this.renderMissing(panel);
			return;
		}
		panel.empty();
		const host = view.containerEl as HTMLElement;
		host.addClass("was-embed");
		panel.appendChild(host);
		try {
			this.addChild(view);
			this.mounted.set(key, { view, host });
			await (view as unknown as { onOpen(): Promise<void> | void }).onOpen();
		} catch (error) {
			console.error("[advanced-search] 内嵌视图加载失败:", spec.viewId, error);
			this.mounted.delete(key);
			try {
				this.removeChild(view);
			} catch {
				/* 忽略 */
			}
			host.remove();
			this.renderMissing(panel, "这个页签加载失败，可以先切到另一个页签或稍后重试。");
		}
	}

	private setAdvancedOpen(open: boolean): void {
		if (this.advancedOpen === open) return;
		this.advancedOpen = open;
		this.syncBar();
		if (open) {
			if (this.inputEl) this.inputEl.blur();
			this.setSearchOpen(false);
			void this.mountChild("vault", this.panelEl);
			return;
		}
		this.detachHosts();
		if (this.query && this.resultsEl) {
			this.setSearchOpen(true);
			void this.runUnifiedSearch();
		} else {
			this.setSearchOpen(false);
			if (this.panelEl) this.renderHome(this.panelEl);
		}
	}

	/** 全库搜索的空态首页：壳内渲染，干净、整屏，不再把旧视图整页垫在下面。 */
	private renderHome(panel: HTMLElement): void {
		panel.empty();
		const home = panel.createDiv({ cls: "was-home" });
		const ico = home.createDiv({ cls: "was-home-ico" });
		setIcon(ico, "search");
		home.createDiv({ cls: "was-home-title", text: "搜索全部笔记与高亮块" });
		home.createDiv({
			cls: "was-home-sub",
			text: "在上方输入关键词，同时查笔记正文 / 标题与高亮块，点结果直达命中处；要按标签、属性或标题筛文件，请用「检索台」。",
		});
		const actions = home.createDiv({ cls: "was-home-actions" });
		const adv = actions.createEl("button", {
			cls: "was-home-btn is-primary",
			text: "高级语法搜索",
			attr: { type: "button", title: "布尔条件、同段/同行、标题/片段、筛选与收藏检索式" },
		});
		adv.addEventListener("click", () => this.setAdvancedOpen(true));
		const light = actions.createEl("button", {
			cls: "was-home-btn",
			text: "去灯塔聚焦高亮块",
			attr: { type: "button", title: "切到灯塔模式：高亮块检索、追问与跳转" },
		});
		light.addEventListener("click", () => void this.selectTab("lighthouse"));
		const consoleBtn = actions.createEl("button", {
			cls: "was-home-btn was-home-btn-cross",
			text: "按标签/属性筛文件 → 检索台",
			attr: { type: "button", title: "检索台按标签、标题、大纲、属性筛文件并保存配方，可一键跳回" },
		});
		consoleBtn.addEventListener("click", () => {
			void this.app.workspace.getLeaf(false).setViewState({ type: "workbench-changelog-search-console" });
		});
		const keys = home.createDiv({
			cls: "was-home-keys",
			text: "/ 聚焦 · ↑↓ 选择 · Enter 打开 · Esc 清空",
		});
		keys.title = "快捷键：/ 聚焦搜索框，↑↓ 选择结果，Enter 打开，Esc 清空";
	}

	private syncBar(): void {
		if (this.segEl) {
			this.segEl.empty();
			segmented(this.segEl, {
				ariaLabel: "检索模式",
				value: this.active,
				items: TABS.map((t) => ({ id: t.key, label: t.label, title: t.hint })),
				onChange: (id) => void this.selectTab(id),
			});
		}
		this.rootEl?.toggleClass("is-lighthouse", this.active === "lighthouse");
		this.rootEl?.toggleClass("is-advanced", this.active === "vault" && this.advancedOpen);
		if (this.advBtn) {
			const show = this.active === "vault";
			this.advBtn.toggleAttribute("hidden", !show);
			this.advBtn.setText(this.advancedOpen ? "返回快速搜索" : "高级语法");
			this.advBtn.setAttr("aria-pressed", this.advancedOpen ? "true" : "false");
			this.advBtn.toggleClass("is-active", this.advancedOpen);
			this.advBtn.setAttr(
				"title",
				this.advancedOpen
					? "收起高级语法，回到外壳快速搜索"
					: "展开布尔条件 / 同段同行 / 筛选 / 收藏检索式",
			);
		}
	}

	private renderMissing(panel: HTMLElement, text?: string): void {
		panel.empty();
		const box = panel.createDiv({ cls: "was-error" });
		box.createDiv({
			cls: "was-error-text",
			text: text ?? "这个页签暂时不可用（对应模块可能被关闭，可在 设置 → 工作台 → 模块启用 里打开）。",
		});
		const retry = box.createEl("button", { cls: "was-retry", text: "重试" });
		retry.type = "button";
		retry.addEventListener("click", () => {
			panel.empty();
			void this.showTab(this.active);
		});
	}

	// ───────────────────────── 统一搜索栏（S-03/S-04） ─────────────────────────

	private buildSearchRow(bar: HTMLElement): void {
		const row = bar.createDiv({ cls: "was-search" });
		const box = row.createDiv({ cls: "was-search-box" });
		const ico = box.createSpan({ cls: "was-search-ico" });
		setIcon(ico, "search");
		const input = box.createEl("input", {
			cls: "was-search-input",
			attr: {
				type: "search",
				placeholder: "搜索笔记与高亮块…",
				title: "快捷键：/ 聚焦搜索框，↑↓ 选择结果，Enter 打开，Esc 清空",
				"aria-label": "统一搜索笔记与高亮块",
				autocomplete: "off",
				spellcheck: "false",
			},
		});
		this.inputEl = input;
		input.addEventListener("input", () => {
			this.query = input.value.trim();
			this.selectedIdx = -1;
			if (this.searchTimer !== null) window.clearTimeout(this.searchTimer);
			if (!this.query) {
				this.searchSeq++;
				this.setSearchOpen(false);
				return;
			}
			this.searchTimer = window.setTimeout(() => void this.runUnifiedSearch(), 140);
		});
		input.addEventListener("keydown", (e) => this.onSearchKeyDown(e));
		const clearBtn = box.createEl("button", {
			cls: "was-icon-btn was-search-clear",
			attr: { type: "button", "aria-label": "清空搜索", title: "清空 (Esc)" },
		});
		setIcon(clearBtn, "x");
		clearBtn.addEventListener("click", () => {
			input.value = "";
			this.query = "";
			this.setSearchOpen(false);
			input.focus();
		});

		this.favBtn = row.createEl("button", {
			cls: "was-icon-btn",
			attr: { type: "button", "aria-label": "收藏当前搜索", title: "收藏当前搜索" },
		});
		setIcon(this.favBtn, "star");
		this.favBtn.addEventListener("click", () => this.toggleFavorite());

		this.scopeEl = row.createDiv({ cls: "was-scope", attr: { role: "group", "aria-label": "搜索范围" } });
		this.renderScope();
		// P1-3：筛选收进搜索框同排的「筛选」按钮（带已启用计数），点开才是条件面板。
		this.filtersEl = row.createDiv({ cls: "was-filters", attr: { role: "group", "aria-label": "高亮块筛选" } });
		this.renderFilters();
	}

	private renderScope(): void {
		const el = this.scopeEl;
		if (!el) return;
		el.empty();
		const items: Array<[SearchScope, string]> = [
			["all", "全部"],
			["notes", "笔记"],
			["blocks", "高亮块"],
		];
		for (const [key, label] of items) {
			const b = el.createEl("button", {
				cls: "was-scope-btn" + (this.searchScope === key ? " is-active" : ""),
				text: label,
				attr: { type: "button", "aria-pressed": this.searchScope === key ? "true" : "false" },
			});
			b.addEventListener("click", () => {
				this.searchScope = key;
				this.renderScope();
				// 范围切到「笔记」时高亮块筛选无从生效，这里同步收起按钮/面板（旧实现漏了这步）
				if (this.searchScope === "notes") this.filterOpen = false;
				this.renderFilters();
				if (this.query) void this.runUnifiedSearch();
			});
		}
	}

	/** 已启用的高亮块筛选条件数量（主题/标签/时间也算）。 */
	private activeFilterCount(): number {
		let n = 0;
		if (this.filterStar) n++;
		if (this.filterKeep) n++;
		if (this.filterPlan) n++;
		if (this.filterHighRating) n++;
		if (this.filterTheme) n++;
		if (this.filterTag) n++;
		if (this.filterTimeDays > 0) n++;
		return n;
	}

	private setFilterOpen(open: boolean): void {
		if (this.filterOpen === open) return;
		this.filterOpen = open;
		this.renderFilters();
	}

	private clearBlockFilters(): void {
		this.filterStar = false;
		this.filterKeep = false;
		this.filterPlan = false;
		this.filterHighRating = false;
		this.filterTheme = "";
		this.filterTag = "";
		this.filterTimeDays = 0;
		this.renderFilters();
		if (this.query) void this.runUnifiedSearch();
	}

	/** 筛选条件变化后：重绘面板 + 已有查询立即重跑。 */
	private afterFilterChange(): void {
		this.renderFilters();
		if (this.query) void this.runUnifiedSearch();
	}

	private renderFilters(): void {
		const el = this.filtersEl;
		if (!el) return;
		el.empty();
		if (this.searchScope === "notes") {
			el.setAttr("hidden", "true");
			return;
		}
		el.removeAttribute("hidden");
		const count = this.activeFilterCount();

		// 2026-12-22 P1-3：不再把 7 个筛选条件平铺在顶栏；
		// 顶栏只留一颗「筛选」按钮（图标 + 文案 + 已启用数量徽标），点开才展开条件面板。
		const trigger = el.createEl("button", {
			cls: "was-filter-trigger" + (count > 0 || this.filterOpen ? " is-active" : ""),
			attr: {
				type: "button",
				"aria-haspopup": "dialog",
				"aria-expanded": this.filterOpen ? "true" : "false",
				"aria-label": count > 0 ? `筛选，已启用 ${count} 项` : "筛选",
			},
		});
		const ico = trigger.createSpan({ cls: "was-filter-trigger-ico" });
		setIcon(ico, "sliders-horizontal");
		trigger.createSpan({ cls: "was-filter-trigger-label", text: "筛选" });
		if (count > 0) trigger.createSpan({ cls: "was-filter-count", text: String(count) });
		trigger.addEventListener("click", () => {
			this.filterOpen = !this.filterOpen;
			this.renderFilters();
		});

		if (!this.filterOpen) return;

		const pop = el.createDiv({
			cls: "was-filter-pop",
			attr: { role: "dialog", "aria-label": "高亮块筛选条件" },
		});

		const toggles = pop.createDiv({ cls: "was-filter-toggles", attr: { role: "group", "aria-label": "快捷筛选" } });
		const defs: Array<[string, boolean, () => void]> = [
			["星标", this.filterStar, () => { this.filterStar = !this.filterStar; }],
			["留存", this.filterKeep, () => { this.filterKeep = !this.filterKeep; }],
			["计划引用", this.filterPlan, () => { this.filterPlan = !this.filterPlan; }],
			["评分≥4", this.filterHighRating, () => { this.filterHighRating = !this.filterHighRating; }],
		];
		for (const [label, active, toggle] of defs) {
			const b = toggles.createEl("button", {
				cls: "was-chip was-filter-chip" + (active ? " is-active" : ""),
				text: label,
				attr: { type: "button", "aria-pressed": active ? "true" : "false" },
			});
			b.addEventListener("click", () => {
				toggle();
				this.afterFilterChange();
			});
		}

		// 主题 / 标签 / 时间：范围筛选一律用带值下拉（旧实现里时间还是点击循环切换）。
		const selects = pop.createDiv({ cls: "was-filter-selects" });
		const blocks = this.resolveBlocks();
		const themes = new Set<string>();
		const tags = new Set<string>();
		for (const b of blocks) {
			if (!b) continue;
			const th = flattenText(b.theme).trim();
			if (th) themes.add(th);
			if (Array.isArray(b.tags)) for (const t of b.tags) if (String(t || "").trim()) tags.add(String(t).trim());
		}
		const mkSelect = (
			aria: string,
			currentValue: string,
			options: Array<[string, string]>,
			onChange: (v: string) => void,
		) => {
			const sel = selects.createEl("select", {
				cls: "was-filter-select" + (currentValue ? " is-active" : ""),
				attr: { "aria-label": aria },
			});
			for (const [value, label] of options) {
				sel.createEl("option", { text: label, attr: { value } });
			}
			sel.value = currentValue;
			sel.addEventListener("change", () => {
				onChange(sel.value);
				this.afterFilterChange();
			});
		};
		mkSelect(
			"按主题筛选高亮块",
			this.filterTheme,
			[["", "全部主题"], ...[...themes].sort((a, b) => a.localeCompare(b, "zh")).map((t): [string, string] => [t, t])],
			(v) => { this.filterTheme = v; },
		);
		mkSelect(
			"按标签筛选高亮块",
			this.filterTag,
			[["", "全部标签"], ...[...tags].sort((a, b) => a.localeCompare(b, "zh")).map((t): [string, string] => [t, t])],
			(v) => { this.filterTag = v; },
		);
		mkSelect(
			"按更新时间筛选高亮块",
			String(this.filterTimeDays),
			[["0", "全部时间"], ["7", "近 7 天"], ["30", "近 30 天"]],
			(v) => { this.filterTimeDays = Number(v) || 0; },
		);

		if (count > 0) {
			const foot = pop.createDiv({ cls: "was-filter-foot" });
			const clear = foot.createEl("button", {
				cls: "was-filter-clear",
				text: "清除筛选",
				attr: { type: "button" },
			});
			clear.addEventListener("click", () => this.clearBlockFilters());
		}
	}

	private renderQuick(): void {
		const el = this.quickEl;
		if (!el) return;
		el.empty();
		const put = (label: string, list: string[], cls: string) => {
			if (!list.length) return;
			const group = el.createDiv({ cls: "was-quick-group" });
			group.createSpan({ cls: "was-quick-label", text: label });
			for (const q of list.slice(0, 6)) {
				const b = group.createEl("button", { cls: "was-chip was-quick-chip " + cls, text: q, attr: { type: "button", title: q } });
				b.addEventListener("click", () => this.applyQuickQuery(q));
			}
		};
		put("收藏", this.favorites, "was-chip-fav");
		put("最近", this.recent.filter((q) => !this.favorites.includes(q)), "");
		el.toggleAttribute("hidden", !el.childElementCount);
	}

	private applyQuickQuery(q: string): void {
		if (!this.inputEl) return;
		this.inputEl.value = q;
		this.query = q;
		this.inputEl.focus();
		this.renderQuick();
		void this.runUnifiedSearch();
	}

	private toggleFavorite(): void {
		const q = this.query;
		if (!q) return;
		const i = this.favorites.indexOf(q);
		if (i >= 0) this.favorites.splice(i, 1);
		else this.favorites.unshift(q);
		writeList(FAV_KEY, this.favorites);
		this.renderQuick();
		this.syncFavBtn();
		this.flashStatus(i >= 0 ? "已取消收藏" : "已收藏当前搜索");
	}

	private syncFavBtn(): void {
		const on = !!this.query && this.favorites.includes(this.query);
		this.favBtn?.toggleClass("is-active", on);
		this.favBtn?.setAttr("aria-pressed", on ? "true" : "false");
	}

	private addRecent(q: string): void {
		if (!q) return;
		this.recent = [q, ...this.recent.filter((x) => x !== q)].slice(0, 12);
		writeList(RECENT_KEY, this.recent);
		this.renderQuick();
	}

	private async warmSharedCache(): Promise<void> {
		try {
			const adapter = this.app.vault.adapter;
			const snap = await sharedSearchIndex.load(adapter);
			this.loadingIndex = false;
			const stats = sharedSearchIndex.stats();
			const size = await searchCacheV2SizeBytes(adapter).catch(() => 0);
			this.loadingIndex = false;
			if (!this.query) {
				// P1-4：不再把「旧格式」写进状态行；旧缓存载入时会内存补索引并自动升级 v2
				const legacyTag = !stats.fromV2 && stats.docs > 0 ? " · 正在升级新缓存" : "";
				this.setStatus(
					`已载入缓存 ${stats.docs} 篇 · 索引 ${stats.terms} 词 · ${(size / 1024 / 1024).toFixed(1)} MB` +
					legacyTag +
					(snap.corruptedShards ? ` · ${snap.corruptedShards} 片损坏将自动补读` : ""),
				);
			}
		} catch {
			this.loadingIndex = false;
		}
	}

	private setSearchOpen(open: boolean): void {
		this.searchOpen = open;
		if (open) {
			this.resultsEl?.removeAttribute("hidden");
			this.panelEl?.setAttr("hidden", "true");
		} else {
			this.resultsEl?.setAttr("hidden", "true");
			this.panelEl?.removeAttribute("hidden");
			this.flatHits = [];
			this.selectedIdx = -1;
			this.syncFavBtn();
		}
	}

	private setStatus(text: string): void {
		if (this.statusEl) this.statusEl.textContent = text;
	}
	private updateStatus(text: string): void {
		if (this.statusEl && !this.query) this.statusEl.textContent = text;
	}
	private flashStatus(text: string): void {
		if (this.statusEl) this.statusEl.textContent = text;
	}

	private handleGlobalKey(e: KeyboardEvent): void {
		if (e.ctrlKey || e.metaKey || e.altKey) return;
		if (e.key === "Escape" && this.filterOpen) {
			e.preventDefault();
			this.setFilterOpen(false);
			return;
		}
		const target = e.target as HTMLElement | null;
		const tag = target?.tagName?.toLowerCase();
		const typing = tag === "input" || tag === "textarea" || tag === "select" || target?.isContentEditable;
		if (typing) return;
		if (e.key === "/" && !this.searchOpen) {
			e.preventDefault();
			this.inputEl?.focus();
			return;
		}
		// 结果列表键盘巡航：j / k（焦点不在输入框时生效，配合 Tab 或点击结果聚焦）
		if (this.searchOpen && this.flatHits.length && (e.key === "j" || e.key === "k")) {
			e.preventDefault();
			this.selectedIdx = e.key === "j"
				? (this.selectedIdx + 1) % this.flatHits.length
				: (this.selectedIdx - 1 + this.flatHits.length) % this.flatHits.length;
			this.syncSelected();
		}
	}

	private onSearchKeyDown(e: KeyboardEvent): void {
		if (e.key === "ArrowDown") {
			e.preventDefault();
			if (!this.flatHits.length) return;
			this.selectedIdx = (this.selectedIdx + 1) % this.flatHits.length;
			this.syncSelected();
		} else if (e.key === "ArrowUp") {
			e.preventDefault();
			if (!this.flatHits.length) return;
			this.selectedIdx = (this.selectedIdx - 1 + this.flatHits.length) % this.flatHits.length;
			this.syncSelected();
		} else if (e.key === "Enter") {
			e.preventDefault();
			const hit = this.flatHits[this.selectedIdx >= 0 ? this.selectedIdx : 0];
			if (hit) this.openHit(hit);
		} else if (e.key === "Escape") {
			e.preventDefault();
			if (this.query || this.searchOpen) {
				if (this.inputEl) this.inputEl.value = "";
				this.query = "";
				this.searchSeq++;
				this.setSearchOpen(false);
				this.setStatus("已清空搜索");
			} else {
				this.inputEl?.blur();
			}
		}
	}

	private syncSelected(): void {
		const items = this.resultsEl?.querySelectorAll<HTMLElement>(".was-result");
		if (!items) return;
		items.forEach((el, i) => {
			const on = i === this.selectedIdx;
			el.toggleClass("is-selected", on);
			el.setAttr("aria-selected", on ? "true" : "false");
			if (on) el.scrollIntoView({ block: "nearest" });
		});
	}

	private openHit(hit: UnifiedHit): void {
		this.addRecent(this.query);
		hit.open();
	}

	private resolveBlocks(): any[] {
		const appAny = this.app as unknown as {
			plugins?: { plugins?: Record<string, any> };
		};
		const wb = appAny.plugins?.plugins?.["obsidian-workbench"];
		const legacy = appAny.plugins?.plugins?.["obsidian-highlight-blocks"];
		const candidates = [
			wb?.blocks,
			wb?.host?.blocks,
			wb?.knowledge?.blocks,
			wb?.modules?.knowledge?.blocks,
			legacy?.blocks,
		];
		for (const c of candidates) if (Array.isArray(c)) return c;
		return [];
	}

	private resolvePlugin(): any {
		const appAny = this.app as unknown as {
			plugins?: { plugins?: Record<string, any> };
		};
		return appAny.plugins?.plugins?.["obsidian-workbench"] ?? appAny.plugins?.plugins?.["obsidian-highlight-blocks"] ?? null;
	}

	private openNote(file: any): void {
		try {
			const leaf = this.app.workspace.getLeaf(false);
			void leaf.openFile(file, { active: true });
		} catch (e) {
			console.error("[advanced-search] 打开笔记失败:", e);
		}
	}

	private openBlock(b: any): void {
		const path = b.filePath || b.file;
		const line = typeof b.lineNumber === "number" ? b.lineNumber : 0;
		try {
			// P0（2026-12-22）：合一后知识模块的运行期宿主挂在真实插件实例的 knowledgeRuntime 上，
			// 真 WorkbenchPlugin 本身没有 openFileAtLine —— 旧写法优先取它再回退旧插件，
			// 结果命中高亮块只开文件不跳行。这里先找真正能按行定位的宿主，再回落旧插件 / 仅开文件。
			const wb = (this.app as unknown as { plugins?: { plugins?: Record<string, any> } })
				.plugins?.plugins?.["obsidian-workbench"];
			for (const host of [wb?.knowledgeRuntime, wb?.host]) {
				if (host && typeof host.openFileAtLine === "function") {
					void Promise.resolve(host.openFileAtLine(path, line, b.id)).catch((e: unknown) => {
						console.error("[advanced-search] 跳转到高亮块失败:", e);
					});
					return;
				}
			}
			const plugin = this.resolvePlugin();
			if (plugin?.openFileAtLine && typeof plugin.openFileAtLine === "function") {
				void plugin.openFileAtLine(path, line, b.id);
				return;
			}
			const file = this.app.vault.getAbstractFileByPath(path);
			if (file) this.openNote(file);
		} catch (e) {
			console.error("[advanced-search] 打开高亮块失败:", e);
		}
	}

	private async runUnifiedSearch(): Promise<void> {
		const q = this.query.trim();
		if (!q) return;
		const seq = ++this.searchSeq;
		const started = typeof performance !== "undefined" ? performance.now() : Date.now();
		this.setSearchOpen(true);
		this.syncFavBtn();
		this.renderLoading(q);

		const adapter = this.app.vault.adapter;
		// 缓存未就绪时等它（只等一次；已有内存快照立即返回）
		if (!sharedSearchIndex.hasSnapshot()) {
			try { await sharedSearchIndex.load(adapter); } catch { /* ignore */ }
		}
		if (seq !== this.searchSeq) return;

		const allBlocks = this.resolveBlocks();
		const blockByFile = new Map<string, any[]>();
		for (const b of allBlocks) {
			if (!b) continue;
			const p = String(b.filePath || b.file || "").replace(/\\/g, "/");
			if (!p) continue;
			const arr = blockByFile.get(p);
			if (arr) arr.push(b);
			else blockByFile.set(p, [b]);
		}

		const noteHits: UnifiedHit[] = [];
		let noteTotal = 0;
		if (this.searchScope !== "blocks") {
			const files = this.app.vault.getMarkdownFiles();
			const ql = q.toLowerCase();
			const missing: any[] = [];
			for (const f of files) {
				const mtime = f.stat?.mtime ?? 0;
				if (sharedSearchIndex.get(f.path, mtime) === null) missing.push(f);
			}
			// 未缓存的正文按并发补齐（只补一次；之后同会话直接命中）
			const LIMIT = 24;
			for (let i = 0; i < missing.length; i += LIMIT) {
				const batch = missing.slice(i, i + LIMIT);
				await Promise.all(
					batch.map(async (f) => {
						try {
							const text = await this.app.vault.cachedRead(f);
							if (text.length <= 3_000_000) {
								sharedSearchIndex.put(adapter, f.path, f.stat?.mtime ?? 0, text);
							}
						} catch { /* ignore */ }
					}),
				);
				if (seq !== this.searchSeq) return;
			}
			for (const f of files) {
				const mtime = f.stat?.mtime ?? 0;
				const content = sharedSearchIndex.get(f.path, mtime) ?? "";
				const base = (f.basename || f.name || "").toLowerCase();
				const pathHit = base.includes(ql) || f.path.toLowerCase().includes(ql);
				const at = content.toLowerCase().indexOf(ql);
				if (!pathHit && at < 0) continue;
				noteTotal++;
				if (noteHits.length >= MAX_NOTE_HITS) continue;
				const sn = at >= 0 ? snippetOf(content, q) : { text: "", hitAt: -1, hitLen: 0 };
				// 笔记命中且含命中高亮块：徽标提示，打开时直达该块
				const fileBlocks = blockByFile.get(f.path) || [];
				const matchedBlock = fileBlocks.find((b) => {
					const hay = `${flattenText(b.title)}\n${flattenText(b.content)}\n${flattenText(b.theme)}\n${Array.isArray(b.tags) ? b.tags.join(" ") : ""}`.toLowerCase();
					return hay.includes(ql);
				});
				const meta = matchedBlock ? ["笔记", "含高亮块"] : ["笔记"];
				noteHits.push({
					kind: "note",
					title: f.basename || f.name,
					subtitle: f.path,
					snippet: sn.text,
					hitAt: sn.hitAt,
					hitLen: sn.hitLen,
					meta,
					reason: (pathHit && at >= 0 ? "标题 + 正文命中" : pathHit ? "标题命中" : "正文命中") + (matchedBlock ? " · 含高亮块" : ""),
					open: () => (matchedBlock ? this.openBlock(matchedBlock) : this.openNote(f)),
				});
			}
		}

		const blockHits: UnifiedHit[] = [];
		let blockTotal = 0;
		if (this.searchScope !== "notes") {
			const blocks = allBlocks;
			const ql = q.toLowerCase();
			const now = Date.now();
			for (const b of blocks) {
				if (!b) continue;
				if (this.filterStar && !b.isStar) continue;
				if (this.filterKeep && !b.isFavorite) continue;
				if (this.filterPlan && !b.planToCite) continue;
				if (this.filterHighRating && (Number(b.userRating) || 0) < 4) continue;
				const title = flattenText(b.title);
				const content = flattenText(b.content);
				const tags = Array.isArray(b.tags) ? b.tags.join("、") : "";
				const theme = flattenText(b.theme);
				if (this.filterTheme && theme !== this.filterTheme) continue;
				if (this.filterTag && !(Array.isArray(b.tags) && b.tags.map(String).includes(this.filterTag))) continue;
				if (this.filterTimeDays > 0) {
					const ts = Number(b.updatedAt || b.createdAt || 0);
					if (ts > 0 && now - ts > this.filterTimeDays * 86_400_000) continue;
				}
				const titleHit = title.toLowerCase().includes(ql);
				const contentHit = content.toLowerCase().includes(ql);
				const tagHit = tags.toLowerCase().includes(ql) || theme.toLowerCase().includes(ql);
				if (!titleHit && !contentHit && !tagHit) continue;
				blockTotal++;
				if (blockHits.length >= MAX_BLOCK_HITS) continue;
				const source = contentHit ? content : (titleHit ? title : `${theme} ${tags}`);
				const sn = snippetOf(source, q);
				const meta: string[] = [];
				if (theme) meta.push(theme);
				if (b.isStar) meta.push("★ 星标");
				if (b.isFavorite) meta.push("留存");
				if (b.planToCite) meta.push("计划引用");
				if (b.userRating) meta.push(`评分 ${b.userRating}`);
				if (Array.isArray(b.tags)) for (const t of b.tags.slice(0, 3)) meta.push("#" + String(t));
				const reason = [titleHit && "标题", contentHit && "正文", tagHit && "主题/标签"].filter(Boolean).join(" / ") + "命中";
				blockHits.push({
					kind: "block",
					title: title || content.slice(0, 36) || "(未命名高亮块)",
					subtitle: `${b.fileName || b.filePath || ""}${b.lineNumber ? ` · 第 ${b.lineNumber} 行` : ""}`,
					snippet: sn.text,
					hitAt: sn.hitAt,
					hitLen: sn.hitLen,
					meta,
					reason,
					themeColor: theme ? `hsl(${hashHue(theme)} 46% 56%)` : undefined,
					open: () => this.openBlock(b),
				});
			}
		}

		if (seq !== this.searchSeq) return;
		const elapsed = Math.max(1, Math.round((typeof performance !== "undefined" ? performance.now() : Date.now()) - started));
		this.flatHits = [...noteHits, ...blockHits];
		this.selectedIdx = -1;
		this.renderResults(q, noteHits, noteTotal, blockHits, blockTotal, elapsed);
	}

	private renderLoading(_q: string): void {
		const el = this.resultsEl;
		if (!el) return;
		el.empty();
		const box = el.createDiv({ cls: "was-results-state" });
		box.createDiv({ cls: "was-spinner", attr: { "aria-hidden": "true" } });
		box.createDiv({ cls: "was-results-state-text", text: "正在检索笔记与高亮块…" });
	}

	private renderResults(
		q: string,
		noteHits: UnifiedHit[],
		noteTotal: number,
		blockHits: UnifiedHit[],
		blockTotal: number,
		elapsed: number,
	): void {
		const el = this.resultsEl;
		if (!el) return;
		el.empty();
		const stats = sharedSearchIndex.stats();
		this.setStatus(
			`缓存 ${stats.docs} 篇 · 索引 ${stats.terms} 词 · 命中 ${noteTotal + blockTotal}（${noteTotal} 笔记 / ${blockTotal} 块）· ${elapsed} ms`,
		);
		this.renderHeat(el, [...noteHits, ...blockHits]);
		if (this.searchScope !== "blocks" && noteTotal > 0) {
			this.renderGroup(el, "笔记", noteTotal, noteHits, q);
		}
		if (this.searchScope !== "notes" && blockTotal > 0) {
			this.renderGroup(el, "高亮块", blockTotal, blockHits, q);
		}
		if (!noteTotal && !blockTotal) {
			const empty = el.createDiv({ cls: "was-results-empty" });
			empty.createDiv({ cls: "was-results-empty-title", text: `没有找到「${q}」` });
			empty.createDiv({
				cls: "was-results-empty-sub",
				text: "试试更短的关键词、切换范围，或先把筛选条件全部关掉。",
			});
		}
	}

	/** 命中热力条（P0 点睛）：按来源目录把已展示的命中分成一条堆叠热度条，一眼看出命中落在哪几个书架。 */
	private renderHeat(el: HTMLElement, hits: UnifiedHit[]): void {
		if (hits.length < 2) return;
		const cnt = new Map<string, number>();
		for (const h of hits) {
			const raw = (h.subtitle || "").split(" · ")[0].replace(/\\/g, "/");
			const folder = raw.includes("/") ? raw.split("/")[0] : "根目录";
			cnt.set(folder, (cnt.get(folder) ?? 0) + 1);
		}
		const sorted = [...cnt.entries()].sort((a, b) => b[1] - a[1]);
		const top = sorted.slice(0, 4);
		const rest = sorted.slice(4).reduce((s, [, c]) => s + c, 0);
		if (rest > 0) top.push(["其他目录", rest]);
		const total = hits.length;
		const box = el.createDiv({ cls: "was-heat" });
		const head = box.createDiv({ cls: "was-heat-head" });
		head.createSpan({ cls: "was-heat-title", text: "命中分布" });
		head.createSpan({ cls: "was-heat-sub", text: `已展示 ${total} 条 · 来自 ${cnt.size} 个目录` });
		const bar = box.createDiv({ cls: "was-heat-bar", attr: { role: "img", "aria-label": top.map(([f, c]) => `${f} ${c} 条`).join("，") } });
		top.forEach(([folder, c], i) => {
			const seg = bar.createSpan({ cls: "was-heat-seg", attr: { title: `${folder} · ${c} 条` } });
			seg.dataset.i = String(Math.min(i, 4));
			seg.dataset.pct = String(Math.max(5, Math.min(100, Math.round((c / total) * 100 / 5) * 5)));
		});
		const legend = box.createDiv({ cls: "was-heat-legend" });
		top.forEach(([folder, c], i) => {
			const chip = legend.createSpan({ cls: "was-heat-chip" });
			const dot = chip.createSpan({ cls: "was-heat-dot" });
			dot.dataset.i = String(Math.min(i, 4));
			chip.createSpan({ cls: "was-heat-folder", text: folder });
			chip.createSpan({ cls: "was-heat-count", text: `${c}` });
		});
	}

	private renderGroup(el: HTMLElement, title: string, total: number, hits: UnifiedHit[], q: string): void {
		const group = el.createDiv({ cls: "was-group" });
		const head = group.createDiv({ cls: "was-group-head" });
		head.createSpan({ cls: "was-group-title", text: title });
		head.createSpan({ cls: "was-group-count", text: `${total} 条` });
		if (total > hits.length) {
			head.createSpan({ cls: "was-group-more", text: `显示前 ${hits.length} 条` });
		}
		for (const hit of hits) {
			const card = group.createEl("button", {
				cls: "was-result" + (hit.kind === "block" ? " is-block" : " is-note"),
				attr: { type: "button", role: "option", "aria-selected": "false" },
			});
			if (hit.themeColor) card.style.setProperty("--was-theme", hit.themeColor);
			const top = card.createDiv({ cls: "was-result-top" });
			top.createSpan({ cls: "was-result-title", text: hit.title });
			top.createSpan({ cls: "was-result-reason", text: hit.reason });
			const sub = card.createDiv({ cls: "was-result-sub", text: hit.subtitle });
			sub.title = hit.subtitle;
			if (hit.snippet) {
				const sn = card.createDiv({ cls: "was-result-snippet" });
				appendHighlighted(sn, hit.snippet, q);
			}
			if (hit.meta.length) {
				const meta = card.createDiv({ cls: "was-result-meta" });
				for (const m of hit.meta) meta.createSpan({ cls: "was-result-tag", text: m });
			}
			card.addEventListener("click", () => this.openHit(hit));
			card.addEventListener("pointerenter", () => {
				const idx = this.flatHits.indexOf(hit);
				if (idx >= 0) { this.selectedIdx = idx; this.syncSelected(); }
			});
		}
	}
}