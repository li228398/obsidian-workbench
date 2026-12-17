import { ItemView, WorkspaceLeaf, setIcon } from "obsidian";
import { segmented } from "../../modules/outline/ports/03/design/kit";

/**
 * 高级搜索中心（融合 6 · 2026-12-17）
 *
 * 仓库搜索（ai-search，全文/同段/同行）与高亮灯塔（lighthouse，原左栏检索入口）本就同属
 * 「全局检索」：这里统一成一个主区入口、两个页签，旧两个视图仍注册保留（旧命令/旧布局兼容）。
 * 与治理中心同一套内嵌模式：装配根注入 createById(viewId)，首次切到才创建并 onOpen，
 * 切走只摘 DOM 保状态，关闭时统一收尾。
 */
export const ADVANCED_SEARCH_VIEW_TYPE = "workbench-changelog-advanced-search";

export type AdvancedSearchTab = "vault" | "lighthouse";

const TABS: ReadonlyArray<{ key: AdvancedSearchTab; label: string; viewId: string; hint: string }> = [
	{
		key: "vault",
		label: "仓库搜索",
		viewId: "vault-changelog-ai-search",
		hint: "全库正文检索（任一 / 全部 / 同段 / 同行），点结果跳到命中处，支持复制。",
	},
	{
		key: "lighthouse",
		label: "灯塔检索",
		viewId: "lighthouse-sidebar-view",
		hint: "高亮块灯塔：按块检索与跳转，原来在左侧栏，现收进这里作为快捷检索页签。",
	},
];

export interface AdvancedSearchCenterDeps {
	createById: (viewId: string) => ItemView | null;
}

interface ChildState {
	view: ItemView;
	host: HTMLElement;
}

export class AdvancedSearchCenterView extends ItemView {
	private readonly deps: AdvancedSearchCenterDeps;
	private active: AdvancedSearchTab = "vault";
	private readonly mounted = new Map<AdvancedSearchTab, ChildState>();
	private segEl: HTMLElement | null = null;
	private hintEl: HTMLElement | null = null;
	private panelEl: HTMLElement | null = null;
	private switching = false;
	private queued: AdvancedSearchTab | null = null;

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
		const bar = root.createDiv({ cls: "was-bar" });
		const top = bar.createDiv({ cls: "was-bar-top" });
		const brand = top.createDiv({ cls: "was-brand" });
		const iconEl = brand.createSpan({ cls: "was-brand-icon" });
		setIcon(iconEl, "search");
		brand.createSpan({ cls: "was-brand-label", text: "高级搜索" });
		this.segEl = top.createDiv({ cls: "was-seg" });
		this.hintEl = bar.createDiv({ cls: "was-hint" });
		this.panelEl = root.createDiv({ cls: "was-panel" });
		await this.selectTab(this.active);
	}

	async onClose(): Promise<void> {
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
		this.hintEl = null;
		this.panelEl = null;
		this.switching = false;
		this.queued = null;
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
		const panel = this.panelEl;
		if (!panel) return;
		const spec = TABS.find((t) => t.key === key) ?? TABS[0];
		for (const [k, child] of this.mounted) {
			if (k !== key) child.host.remove();
		}
		const existing = this.mounted.get(key);
		if (existing) {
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

	private syncBar(): void {
		if (this.segEl) {
			this.segEl.empty();
			segmented(this.segEl, {
				ariaLabel: "检索方式",
				value: this.active,
				items: TABS.map((t) => ({ id: t.key, label: t.label, title: t.hint })),
				onChange: (id) => void this.selectTab(id),
			});
		}
		const current = TABS.find((t) => t.key === this.active) ?? TABS[0];
		this.hintEl?.setText(current.hint);
	}

	private renderMissing(panel: HTMLElement, text?: string): void {
		panel.empty();
		const box = panel.createDiv({ cls: "was-error" });
		box.createDiv({
			cls: "was-error-text",
			text: text ?? "这个页签暂时不可用（对应模块可能已关闭，可在 设置 → 工作台 → 模块启用 里打开）。",
		});
		const retry = box.createEl("button", { cls: "was-retry", text: "重试" });
		retry.type = "button";
		retry.addEventListener("click", () => {
			panel.empty();
			void this.showTab(this.active);
		});
	}
}