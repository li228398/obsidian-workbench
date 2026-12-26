import { ItemView, WorkspaceLeaf, setIcon } from "obsidian";
import { segmented } from "../../modules/outline/ports/03/design/kit";
import { headCollapseStore } from "../ui/head-card.ts";

/**
 * 治理中心（融合 5 · 2026-12-17）
 *
 * 7 个治理相关旧视图 → 1 个主区入口，三档模式 + 必要时的二级页签：
 *   质量体检：体检总览（体检中心）｜链接体检（内部再含 标题链接 / 无意义链接）
 *   重复治理：重复大纲（两层命中）｜重复片段（本文档 / 跨文档）
 *   回收站：回收站
 *
 * 外壳组件放在 core/views，由插件装配根通过 ViewRegistry 取各模块的旧视图 factory 内嵌，
 * 避免模块之间互相 import；某模块被关闭时对应旧视图取不到，只在该页签给出提示不整屏崩。
 * 挂载方式与书籍中心一致：首次切到才创建 + onOpen；切走只摘 DOM 保留状态；关闭时统一收尾。
 */
export const GOVERNANCE_VIEW_TYPE = "workbench-outline-governance";

export type GovernanceMode = "quality" | "dup" | "recycle";

interface SubTab {
	key: string;
	label: string;
	viewId: string;
}

interface ModeSpec {
	key: GovernanceMode;
	label: string;
	hint: string;
	tabs: ReadonlyArray<SubTab>;
}

const MODES: ReadonlyArray<ModeSpec> = [
	{
		key: "quality",
		label: "质量体检",
		hint: "库健康指标与链接体检：标题链接缺失、死链、无意义链接都可直接修或忽略。",
		tabs: [
			{ key: "overview", label: "体检总览", viewId: "outline-health-center-view" },
			{ key: "links", label: "链接体检", viewId: "link-checkup-view" },
		],
	},
	{
		key: "dup",
		label: "重复治理",
		hint: "标题重复按文档聚合（同文档多次记 ×N），片段重复分本文档与跨文档，支持去重/引用化/合并。",
		tabs: [
			{ key: "headings", label: "重复大纲", viewId: "heading-dup-browser" },
			{ key: "fragments", label: "重复片段", viewId: "vault-changelog-doc-dup" },
		],
	},
	{
		key: "recycle",
		label: "回收站",
		hint: "容量预算与找回删除的块。",
		tabs: [{ key: "bin", label: "回收站", viewId: "recycle-bin-view" }],
	},
];

export interface GovernanceCenterDeps {
	/** 按旧视图 id 取工厂创建内嵌视图；未注册（如模块被关）返回 null */
	createById: (viewId: string) => ItemView | null;
}

interface ChildState {
	view: ItemView;
	host: HTMLElement;
}

export class GovernanceCenterView extends ItemView {
	private readonly deps: GovernanceCenterDeps;
	private activeMode: GovernanceMode = "quality";
	private readonly subByMode: Record<GovernanceMode, string> = {
		quality: "overview",
		dup: "headings",
		recycle: "bin",
	};
	private readonly mounted = new Map<string, ChildState>();
	/** 每个内嵌页签的滚动位置（宿主与子视图 contentEl 各记一份），切换/重开可恢复。 */
	private readonly scrollByTab = new Map<string, { host: number; content: number }>();
	private modeSegEl: HTMLElement | null = null;
	private subSelectEl: HTMLSelectElement | null = null;
	private subRowEl: HTMLElement | null = null;
	private panelEl: HTMLElement | null = null;
	private switching = false;
	private queued: { mode: GovernanceMode; tab?: string } | null = null;

	constructor(leaf: WorkspaceLeaf, deps: GovernanceCenterDeps) {
		super(leaf);
		this.deps = deps;
	}

	getViewType(): string {
		return GOVERNANCE_VIEW_TYPE;
	}

	getDisplayText(): string {
		return "体检中心";
	}

	getIcon(): string {
		return "shield-check";
	}

	async onOpen(): Promise<void> {
		const root = this.contentEl;
		root.empty();
		root.addClass("wg-center");
		this.restoreLast();

		const head = root.createDiv({ cls: "wg-head" });
		const top = head.createDiv({ cls: "wg-head-top" });
		const brand = top.createDiv({ cls: "wg-brand" });
		const iconEl = brand.createSpan({ cls: "wg-brand-icon" });
		setIcon(iconEl, "shield-check");
		brand.createSpan({ cls: "wg-brand-label", text: "体检中心" });
		const cross = brand.createEl("button", {
			cls: "wg-cross-link",
			attr: {
				type: "button",
				"aria-label": "去小镇居民看健康全景",
				title: "这里查大纲 / 链接 / 重复等结构质量；全库健康总览（游戏化巡检）在小镇居民",
			},
		});
		const crossIco = cross.createSpan({ cls: "wg-cross-icon" });
		setIcon(crossIco, "home");
		cross.createSpan({ cls: "wg-cross-text", text: "小镇居民看全景 →" });
		cross.addEventListener("click", () => {
			void this.app.workspace.getLeaf(false).setViewState({ type: "health-center-view" });
		});
		this.modeSegEl = top.createDiv({ cls: "wg-mode-seg" });
		this.bindSegKeyboard(this.modeSegEl, "治理模式");

		// P1-5b（2026-12-22）：头部卡可收起 —— 收起后隐藏子模式下拉行，只留标题与一级分段，给面板让高度。
		const headStore = headCollapseStore("governance-center");
		const headToggle = top.createEl("button", {
			cls: "wg-head-toggle",
			attr: { type: "button" },
		});
		const paintHeadCollapsed = (): void => {
			const collapsed = headStore.get();
			head.toggleClass("is-collapsed", collapsed);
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

		// 2026-12-22 P1-3：二级互斥不再叠第二排胶囊 —— 同一屏只保留一级分段，
		// 子模式降级为标题行内的下拉（重复大纲 ▾ / 重复片段），说明文字收进 tooltip。
		this.subRowEl = head.createDiv({ cls: "wg-sub-row" });
		this.subSelectEl = this.subRowEl.createEl("select", {
			cls: "wg-sub-select",
			attr: { "aria-label": "治理子类型" },
		});
		this.subSelectEl.addEventListener("change", () => {
			const value = this.subSelectEl?.value;
			if (value) void this.showSubTab(value);
		});

		this.panelEl = root.createDiv({ cls: "wg-panel" });
		await this.selectTab(this.activeMode);
	}

	async onClose(): Promise<void> {
		this.captureScrollAll();
		this.persistScrollState();
		const entries = [...this.mounted.values()];
		this.mounted.clear();
		this.scrollByTab.clear();
		for (const { view, host } of entries) {
			try {
				await (view as unknown as { onClose(): Promise<void> | void }).onClose();
			} catch (error) {
				console.error("[governance] 内嵌视图关闭失败:", error);
			}
			try {
				this.removeChild(view);
			} catch {
				/* 已卸载 */
			}
			host.remove();
		}
		this.modeSegEl = null;
		this.subSelectEl = null;
		this.subRowEl = null;
		this.panelEl = null;
		this.switching = false;
		this.queued = null;
		this.contentEl.empty();
	}

	/** 当前模式（只读，便于测试核对） */
	activeTab(): string {
		return this.activeMode;
	}

	/** 按旧 viewId 取已挂载的内嵌视图（命令后置动作探测用，例如「重复片段 › 手动基准」） */
	openChild(viewId: string): ItemView | null {
		for (const child of this.mounted.values()) {
			if (child.view.getViewType() === viewId) return child.view;
		}
		return null;
	}

	/**
	 * 命令入口：打开后直接落到某个模式（quality / dup / recycle）。
	 * 支持 "dup:fragments" 这种「模式:子页签」写法，供旧命令直达二级页签。
	 */
	async selectTab(mode: string, opts?: { tab?: string }): Promise<void> {
		const [modeKey, inlineSub] = mode.split(":");
		const spec = MODES.find((m) => m.key === modeKey);
		if (!spec) return;
		const wantedSub =
			opts?.tab && spec.tabs.some((t) => t.key === opts.tab)
				? opts.tab
				: inlineSub && spec.tabs.some((t) => t.key === inlineSub)
					? inlineSub
					: undefined;
		if (wantedSub) {
			this.subByMode[spec.key] = wantedSub;
		}
		if (this.switching) {
			this.queued = { mode: spec.key, tab: wantedSub };
			return;
		}
		this.switching = true;
		try {
			await this.showMode(spec.key);
		} finally {
			this.switching = false;
		}
		const next = this.queued;
		this.queued = null;
		if (next && next.mode !== this.activeMode) await this.selectTab(next.mode, next.tab ? { tab: next.tab } : undefined);
	}

	private lastStateKey(): string {
		return "wb:governance-last-mode";
	}

	/** 记住上次停留的模式 / 子页签，下次打开体检中心直接回到原位。 */
	private restoreLast(): void {
		this.restoreScrollState();
		try {
			const raw = window.localStorage.getItem(this.lastStateKey());
			if (!raw) return;
			const parsed = JSON.parse(raw) as { mode?: string; sub?: string };
			const spec = MODES.find((m) => m.key === parsed.mode);
			if (!spec) return;
			this.activeMode = spec.key;
			if (parsed.sub && spec.tabs.some((t) => t.key === parsed.sub)) {
				this.subByMode[spec.key] = parsed.sub;
			}
		} catch {
			/* 本地存储不可用或数据损坏时退回默认质量体检 */
		}
	}

	private persistLast(): void {
		try {
			window.localStorage.setItem(
				this.lastStateKey(),
				JSON.stringify({ mode: this.activeMode, sub: this.subByMode[this.activeMode] }),
			);
		} catch {
			/* 忽略配额或隐私模式错误 */
		}
	}

	private scrollStateKey(): string {
		return "wb:governance-scroll";
	}

	private restoreScrollState(): void {
		try {
			const raw = window.localStorage.getItem(this.scrollStateKey());
			if (!raw) return;
			const parsed = JSON.parse(raw) as Record<string, { host?: number; content?: number }>;
			for (const [key, value] of Object.entries(parsed)) {
				if (!value || typeof value !== "object") continue;
				const host = typeof value.host === "number" && Number.isFinite(value.host) ? Math.max(0, value.host) : 0;
				const content =
					typeof value.content === "number" && Number.isFinite(value.content) ? Math.max(0, value.content) : 0;
				this.scrollByTab.set(key, { host, content });
			}
		} catch {
			/* 本地存储不可用或损坏时忽略，滚动从顶部开始 */
		}
	}

	private persistScrollState(): void {
		try {
			const entries = [...this.scrollByTab.entries()].slice(-12);
			window.localStorage.setItem(this.scrollStateKey(), JSON.stringify(Object.fromEntries(entries)));
		} catch {
			/* 忽略配额或隐私模式错误 */
		}
	}

	private contentElOf(view: ItemView): HTMLElement | null {
		const el = (view as unknown as { contentEl?: HTMLElement }).contentEl;
		return el && typeof el.scrollTop === "number" ? el : null;
	}

	private captureScrollAll(): void {
		for (const [key, child] of this.mounted) {
			this.scrollByTab.set(key, {
				host: child.host.scrollTop || 0,
				content: this.contentElOf(child.view)?.scrollTop ?? 0,
			});
		}
	}

	private restoreScroll(key: string, child: ChildState): void {
		const saved = this.scrollByTab.get(key);
		if (!saved) return;
		child.host.scrollTop = saved.host;
		const content = this.contentElOf(child.view);
		if (content) content.scrollTop = saved.content;
	}

	/** tablist 左右方向键 / Home / End 移动并立即切换，避免只能 Tab 逐个走。 */
	private bindSegKeyboard(host: HTMLElement, label: string): void {
		host.addEventListener("keydown", (evt) => {
			if (!(evt.target instanceof HTMLElement)) return;
			const button = evt.target.closest<HTMLButtonElement>("button[role='tab']");
			if (!button || !host.contains(button)) return;
			const buttons = Array.from(host.querySelectorAll<HTMLButtonElement>("button[role='tab']"));
			if (buttons.length === 0) return;
			const index = buttons.indexOf(button);
			let next = index;
			if (evt.key === "ArrowRight" || evt.key === "ArrowDown") next = (index + 1) % buttons.length;
			else if (evt.key === "ArrowLeft" || evt.key === "ArrowUp") next = (index - 1 + buttons.length) % buttons.length;
			else if (evt.key === "Home") next = 0;
			else if (evt.key === "End") next = buttons.length - 1;
			else return;
			evt.preventDefault();
			const target = buttons[next];
			if (!target) return;
			if (target === button) return;
			target.focus({ preventScroll: true });
			target.click();
			void label;
		});
	}

	private modeSpec(): ModeSpec {
		return MODES.find((m) => m.key === this.activeMode) ?? MODES[0];
	}

	private async showMode(mode: GovernanceMode): Promise<void> {
		this.activeMode = mode;
		this.persistLast();
		this.syncHead();
		await this.mountActive();
	}

	private async showSubTab(tabKey: string): Promise<void> {
		const spec = this.modeSpec();
		if (!spec.tabs.some((t) => t.key === tabKey)) return;
		if (this.switching) {
			this.queued = { mode: spec.key, tab: tabKey };
			return;
		}
		this.switching = true;
		try {
			this.subByMode[spec.key] = tabKey;
			this.persistLast();
			this.syncHead();
			await this.mountActive();
		} finally {
			this.switching = false;
		}
		const next = this.queued;
		this.queued = null;
		if (next) await this.selectTab(next.mode, next.tab ? { tab: next.tab } : undefined);
	}

	private async mountActive(): Promise<void> {
		const panel = this.panelEl;
		if (!panel) return;
		const spec = this.modeSpec();
		const subKey = this.subByMode[spec.key] ?? spec.tabs[0].key;
		const tab = spec.tabs.find((t) => t.key === subKey) ?? spec.tabs[0];

		this.captureScrollAll();
		this.persistScrollState();
		for (const [key, child] of this.mounted) {
			if (key !== tab.key) child.host.remove();
		}

		const existing = this.mounted.get(tab.key);
		if (existing) {
			panel.empty();
			panel.appendChild(existing.host);
			await this.refreshChild(existing.view);
			this.restoreScroll(tab.key, existing);
			return;
		}

		let view: ItemView | null;
		try {
			view = this.deps.createById(tab.viewId);
		} catch (error) {
			console.error("[governance] 内嵌视图创建失败:", tab.viewId, error);
			view = null;
		}
		if (!view) {
			this.renderMissing(panel, tab);
			return;
		}
		panel.empty();
		const loading = panel.createDiv({ cls: "wg-error", attr: { "data-loading": "true", role: "status" } });
		loading.createDiv({ cls: "wg-error-text", text: "正在加载…" });
		const host = view.containerEl as HTMLElement;
		host.addClass("wg-embed");
		panel.appendChild(host);
		try {
			this.addChild(view);
			this.mounted.set(tab.key, { view, host });
			await (view as unknown as { onOpen(): Promise<void> | void }).onOpen();
			loading.remove();
			this.restoreScroll(tab.key, { view, host });
		} catch (error) {
			console.error("[governance] 内嵌视图加载失败:", tab.viewId, error);
			this.mounted.delete(tab.key);
			try {
				this.removeChild(view);
			} catch {
				/* 忽略 */
			}
			host.remove();
			this.renderMissing(panel, tab, "这个页签加载失败，可以先切到其它页签或稍后重试。");
		}
	}

	/**
	 * 切回已挂载的子视图时按各自公开的口径刷新数据：
	 * 优先 refreshOnActivate（切回激活专用），其次 refresh / reload；异常只记日志不打断外壳。
	 */
	private async refreshChild(view: ItemView): Promise<void> {
		const target = view as ItemView & {
			refreshOnActivate?: () => void | Promise<void>;
			refresh?: () => void | Promise<void>;
			reload?: () => void | Promise<void>;
		};
		try {
			if (typeof target.refreshOnActivate === "function") await target.refreshOnActivate();
			else if (typeof target.refresh === "function") await target.refresh();
			else if (typeof target.reload === "function") await target.reload();
		} catch (error) {
			console.error("[governance] 切回页签刷新失败:", view.getViewType(), error);
		}
	}

	private syncHead(): void {
		const active = document.activeElement;
		const hadModeFocus = !!active && !!this.modeSegEl && this.modeSegEl.contains(active);
		const hadSubFocus = !!active && !!this.subSelectEl && this.subSelectEl.contains(active);
		const spec = this.modeSpec();
		if (this.modeSegEl) {
			this.modeSegEl.empty();
			segmented(this.modeSegEl, {
				ariaLabel: "治理模式",
				value: this.activeMode,
				items: MODES.map((m) => ({ id: m.key, label: m.label, title: m.hint })),
				onChange: (id) => void this.selectTab(id),
			});
		}
		const subKey = this.subByMode[spec.key] ?? spec.tabs[0].key;
		const showSub = spec.tabs.length > 1;
		this.subRowEl?.toggleClass("is-single", !showSub);
		if (this.subRowEl) this.subRowEl.title = spec.hint;
		if (this.subSelectEl) {
			this.subSelectEl.empty();
			for (const t of spec.tabs) {
				this.subSelectEl.createEl("option", { text: t.label, attr: { value: t.key } });
			}
			this.subSelectEl.value = subKey;
			this.subSelectEl.setAttr("aria-label", `${spec.label}子类型`);
			this.subSelectEl.title = spec.hint;
		}
		// 分段控件每次重建会销毁原按钮；把焦点还给新激活项，避免键盘用户掉回 body。
		if (hadModeFocus) {
			this.modeSegEl
				?.querySelector<HTMLButtonElement>("button[aria-selected='true']")
				?.focus({ preventScroll: true });
		} else if (hadSubFocus) {
			this.subSelectEl?.focus({ preventScroll: true });
		}
	}

	private renderMissing(panel: HTMLElement, tab: SubTab, text?: string): void {
		panel.empty();
		const box = panel.createDiv({ cls: "wg-error", attr: { role: "alert" } });
		box.createDiv({
			cls: "wg-error-text",
			text: text ?? "这个页签暂时不可用（对应模块可能已关闭，可在 设置 → 工作台 → 模块启用 里打开）。",
		});
		const retry = box.createEl("button", { cls: "wg-retry", text: "重试" });
		retry.type = "button";
		retry.addEventListener("click", () => {
			panel.empty();
			void this.mountActive();
		});
		window.requestAnimationFrame(() => retry.focus({ preventScroll: true }));
		void tab;
	}
}