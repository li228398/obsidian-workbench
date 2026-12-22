import { ItemView, WorkspaceLeaf, setIcon } from "obsidian";
import { segmented } from "./ports/03/design/kit";
import { headCollapseStore } from "../../core/ui/head-card.ts";
import type { AuthorSummaryView } from "./ports/03/author-summary-view";
import type { BookEntryView } from "./ports/03/book-entry-view";
import type { FolderOutlineView } from "./ports/03/folder-outline-view";

/**
 * 书籍中心（融合 4 · 2026-12-17）
 *
 * 书籍大纲 / 作者汇总 / 短书籍 三视图本就同源（同一个标题索引、同一套书库与统计口径），
 * 只是入口分散在导航三处。这里合成一个右侧边栏视图、三个页签：
 *   - 外壳只负责页签条 + 描述 + 面板切换；
 *   - 页签内容原样挂载旧视图实例（各自保留头卡、工具行、搜索与数据刷新），不重写逻辑；
 *   - 首次切到某页签才创建实例并 onOpen，切走只从 DOM 摘下来（保留状态），
 *     视图关闭时统一 onClose + removeChild，不留监听。
 */
export const BOOKS_CENTER_VIEW_TYPE = "workbench-outline-books-center";

export type BooksCenterTab = "books" | "authors" | "short";

const TABS: ReadonlyArray<{ key: BooksCenterTab; label: string; hint: string }> = [
	{ key: "books", label: "书籍大纲", hint: "按文件夹成书：章节大纲、续读进度与字数统计。" },
	{ key: "authors", label: "作者汇总", hint: "按作者聚合收录的书籍与文章，可切换排序与分组。" },
	{ key: "short", label: "短书籍", hint: "短篇笔记按书籍条目整理，可忽略不想追踪的条目。" },
];

/** 命令入口用：下次打开书籍中心时直接落在指定页签 */
let pendingTab: BooksCenterTab | null = null;
export function openBooksCenterTab(tab: BooksCenterTab): void {
	pendingTab = tab;
}

export interface BooksCenterDeps {
	createBooks: () => FolderOutlineView;
	createAuthors: () => AuthorSummaryView;
	createShort: () => BookEntryView;
}

interface MountedTab {
	view: ItemView;
	host: HTMLElement;
}

export class BooksCenterView extends ItemView {
	private readonly deps: BooksCenterDeps;
	private active: BooksCenterTab = "books";
	private segHostEl: HTMLElement | null = null;
	private hintEl: HTMLElement | null = null;
	private panelEl: HTMLElement | null = null;
	private readonly mounted = new Map<BooksCenterTab, MountedTab>();
	private switching = false;
	private queued: BooksCenterTab | null = null;

	constructor(leaf: WorkspaceLeaf, deps: BooksCenterDeps) {
		super(leaf);
		this.deps = deps;
	}

	getViewType(): string {
		return BOOKS_CENTER_VIEW_TYPE;
	}

	getDisplayText(): string {
		return "书籍文章中心";
	}

	getIcon(): string {
		return "library-big";
	}

	async onOpen(): Promise<void> {
		const root = this.contentEl;
		root.empty();
		root.addClass("wb-books-center");
		this.active = pendingTab ?? "books";
		pendingTab = null;

		const bar = root.createDiv({ cls: "wb-books-bar" });
		const top = bar.createDiv({ cls: "wb-books-bar-top" });
		const brand = top.createDiv({ cls: "wb-books-brand" });
		const iconEl = brand.createSpan({ cls: "wb-books-brand-icon" });
		setIcon(iconEl, "library-big");
		brand.createSpan({ cls: "wb-books-brand-label", text: "书籍文章中心" });
		this.segHostEl = top.createDiv({ cls: "wb-books-seg" });

		// P1-5b（2026-12-22）：头部卡可收起 —— 收起后隐藏说明行，只留页签条，把高度让给面板。
		const headStore = headCollapseStore("books-center");
		const headToggle = top.createEl("button", {
			cls: "wb-books-head-toggle",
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
		this.hintEl = bar.createDiv({ cls: "wb-books-hint" });
		this.panelEl = root.createDiv({ cls: "wb-books-panel" });

		await this.selectTab(this.active);
	}

	async onClose(): Promise<void> {
		const entries = [...this.mounted.values()];
		this.mounted.clear();
		for (const { view, host } of entries) {
			try {
				await (view as unknown as { onClose(): Promise<void> | void }).onClose();
			} catch (error) {
				console.error("[books-center] 页签关闭失败:", error);
			}
			try {
				this.removeChild(view);
			} catch {
				/* 已卸载则忽略 */
			}
			host.remove();
		}
		this.segHostEl = null;
		this.hintEl = null;
		this.panelEl = null;
		this.switching = false;
		this.queued = null;
		this.contentEl.empty();
	}

	/** 当前激活页签（外部只读，便于测试核对） */
	activeTab(): BooksCenterTab {
		return this.active;
	}

	async selectTab(key: BooksCenterTab): Promise<void> {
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

	private async mountTab(key: BooksCenterTab): Promise<void> {
		const panel = this.panelEl;
		if (!panel) return;
		this.active = key;
		this.syncBar();

		for (const [k, entry] of this.mounted) {
			if (k !== key) entry.host.remove();
		}

		const existing = this.mounted.get(key);
		if (existing) {
			panel.appendChild(existing.host);
			return;
		}

		let view: ItemView;
		try {
			view = this.createTab(key);
			this.addChild(view);
		} catch (error) {
			console.error("[books-center] 页签创建失败:", error);
			this.renderError(panel, key);
			return;
		}
		const host = view.containerEl as HTMLElement;
		host.addClass("wb-books-embed");
		panel.appendChild(host);
		this.mounted.set(key, { view, host });
		try {
			await (view as unknown as { onOpen(): Promise<void> | void }).onOpen();
		} catch (error) {
			console.error("[books-center] 页签加载失败:", error);
			this.mounted.delete(key);
			try {
				this.removeChild(view);
			} catch {
				/* 忽略 */
			}
			host.remove();
			this.renderError(panel, key);
		}
	}

	private createTab(key: BooksCenterTab): ItemView {
		if (key === "authors") return this.deps.createAuthors() as unknown as ItemView;
		if (key === "short") return this.deps.createShort() as unknown as ItemView;
		return this.deps.createBooks() as unknown as ItemView;
	}

	private syncBar(): void {
		const segHost = this.segHostEl;
		if (segHost) {
			segHost.empty();
			segmented(segHost, {
				ariaLabel: "书籍视图",
				value: this.active,
				items: TABS.map((t) => ({ id: t.key, label: t.label, title: t.hint })),
				onChange: (id) => void this.selectTab(id as BooksCenterTab),
			});
		}
		const current = TABS.find((t) => t.key === this.active) ?? TABS[0];
		this.hintEl?.setText(current.hint);
	}

	private renderError(panel: HTMLElement, key: BooksCenterTab): void {
		panel.empty();
		const box = panel.createDiv({ cls: "wb-books-error" });
		box.createDiv({
			cls: "wb-books-error-text",
			text: "这个页签没能加载。可以先看看其它页签，或点下面重试。",
		});
		const retry = box.createEl("button", { cls: "wb-books-retry", text: "重试" });
		retry.type = "button";
		retry.addEventListener("click", () => {
			panel.empty();
			void this.selectTab(key);
		});
	}
}