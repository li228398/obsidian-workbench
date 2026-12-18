import { ItemView, WorkspaceLeaf, setIcon } from "obsidian";
import { segmented } from "../../modules/outline/ports/03/design/kit";

/**
 * 融合页签外壳（2026-12-18 · 视图收敛 38 → 36）
 *
 * 给「同源、只是入口分散」的两个旧视图合成一个主区入口：
 *   - 闪念中心：闪念灵感（写年记）+ Flomo 回顾（只读回顾漫游）
 *   - 成长统计：统计报告（数量/主题/标签）+ 星图（主题关系图谱）
 *
 * 复用治理中心外壳的视觉类（.wg-center / .wg-panel）：头部浅卡 + 页签 + 说明 + 面板，
 * 内嵌旧视图原样挂载（首次切到才创建，切走只摘 DOM 保状态，关闭统一收尾）。
 */
export interface FusionTabSpec {
	readonly key: string;
	readonly label: string;
	readonly viewId: string;
	readonly hint: string;
}

export interface FusionTabsConfig {
	readonly type: string;
	readonly title: string;
	readonly icon: string;
	readonly ariaLabel: string;
	readonly tabs: ReadonlyArray<FusionTabSpec>;
}

export interface FusionTabsDeps {
	createById: (viewId: string) => ItemView | null;
}

interface MountedTab {
	view: ItemView;
	host: HTMLElement;
}

export class FusionTabsView extends ItemView {
	private readonly config: FusionTabsConfig;
	private readonly deps: FusionTabsDeps;
	private active: string;
	private readonly mounted = new Map<string, MountedTab>();
	private segEl: HTMLElement | null = null;
	private hintEl: HTMLElement | null = null;
	private panelEl: HTMLElement | null = null;
	private switching = false;
	private queued: string | null = null;

	constructor(leaf: WorkspaceLeaf, config: FusionTabsConfig, deps: FusionTabsDeps) {
		super(leaf);
		this.config = config;
		this.deps = deps;
		this.active = config.tabs[0]?.key ?? "";
	}

	getViewType(): string {
		return this.config.type;
	}

	getDisplayText(): string {
		return this.config.title;
	}

	getIcon(): string {
		return this.config.icon;
	}

	async onOpen(): Promise<void> {
		const root = this.contentEl;
		root.empty();
		root.addClass("wg-center");

		const head = root.createDiv({ cls: "wg-head" });
		const top = head.createDiv({ cls: "wg-head-top" });
		const brand = top.createDiv({ cls: "wg-brand" });
		const iconEl = brand.createSpan({ cls: "wg-brand-icon" });
		setIcon(iconEl, this.config.icon);
		brand.createSpan({ cls: "wg-brand-label", text: this.config.title });
		this.segEl = top.createDiv({ cls: "wg-mode-seg" });

		const subRow = head.createDiv({ cls: "wg-sub-row" });
		subRow.addClass("is-single");
		this.hintEl = subRow.createDiv({ cls: "wg-hint" });

		this.panelEl = root.createDiv({ cls: "wg-panel" });
		await this.selectTab(this.active);
	}

	async onClose(): Promise<void> {
		const entries = [...this.mounted.values()];
		this.mounted.clear();
		for (const { view, host } of entries) {
			try {
				await (view as unknown as { onClose(): Promise<void> | void }).onClose();
			} catch (error) {
				console.error(`[${this.config.type}] 内嵌视图关闭失败:`, error);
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

	/** 当前页签（只读，便于测试与深链核对） */
	activeTab(): string {
		return this.active;
	}

	/** 按旧 viewId 取已挂载的内嵌视图 */
	openChild(viewId: string): ItemView | null {
		for (const child of this.mounted.values()) {
			if (child.view.getViewType() === viewId) return child.view;
		}
		return null;
	}

	async selectTab(key: string): Promise<void> {
		if (!this.config.tabs.some((t) => t.key === key)) return;
		if (this.switching) {
			this.queued = key;
			return;
		}
		this.switching = true;
		try {
			await this.mountTab(key);
		} finally {
			this.switching = false;
		}
		const next = this.queued;
		this.queued = null;
		if (next && next !== this.active) await this.selectTab(next);
	}

	private async mountTab(key: string): Promise<void> {
		const panel = this.panelEl;
		if (!panel) return;
		this.active = key;
		this.syncHead();
		const tab = this.config.tabs.find((t) => t.key === key) ?? this.config.tabs[0];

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
			view = this.deps.createById(tab.viewId);
		} catch (error) {
			console.error(`[${this.config.type}] 内嵌视图创建失败:`, tab.viewId, error);
			view = null;
		}
		if (!view) {
			this.renderMissing(panel, tab);
			return;
		}
		panel.empty();
		const host = view.containerEl as HTMLElement;
		host.addClass("wg-embed");
		panel.appendChild(host);
		try {
			this.addChild(view);
			this.mounted.set(key, { view, host });
			await (view as unknown as { onOpen(): Promise<void> | void }).onOpen();
		} catch (error) {
			console.error(`[${this.config.type}] 内嵌视图加载失败:`, tab.viewId, error);
			this.mounted.delete(key);
			try {
				this.removeChild(view);
			} catch {
				/* 忽略 */
			}
			host.remove();
			this.renderMissing(panel, tab, "这个页签加载失败，可以先切到其它页签或稍后重试。");
		}
	}

	private syncHead(): void {
		const current = this.config.tabs.find((t) => t.key === this.active) ?? this.config.tabs[0];
		if (this.segEl) {
			this.segEl.empty();
			segmented(this.segEl, {
				ariaLabel: this.config.ariaLabel,
				value: this.active,
				items: this.config.tabs.map((t) => ({ id: t.key, label: t.label, title: t.hint })),
				onChange: (id) => void this.selectTab(id),
			});
		}
		this.hintEl?.setText(current?.hint ?? "");
	}

	private renderMissing(panel: HTMLElement, tab: FusionTabSpec, text?: string): void {
		panel.empty();
		const box = panel.createDiv({ cls: "wg-error" });
		box.createDiv({
			cls: "wg-error-text",
			text: text ?? "这个页签暂时不可用（对应模块可能已关闭，可在 设置 → 工作台 → 模块启用 里打开）。",
		});
		const retry = box.createEl("button", { cls: "wg-retry", text: "重试" });
		retry.type = "button";
		retry.addEventListener("click", () => {
			panel.empty();
			void this.selectTab(tab.key);
		});
	}
}