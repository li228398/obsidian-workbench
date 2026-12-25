// 统一模态框脚手架（R12 信息架构）。
// 规范结构：标题栏 + 子卡片区 + 底部操作栏。
// 2026-12-25：基础几何与色彩已全部迁到 modal-language.css（--wb-* / --vc-moss 令牌），
// JS 只负责结构、状态语义（data-selected / data-interactive / is-danger）与生命周期。

import { Modal, setIcon } from "obsidian";
import { applyModalLanguage } from "../../../../../core/ui/modal-language";

/** 子卡片选项：标题、可选图标、可选选中态、可选角标。 */
export interface ShellCardOptions {
	title: string;
	icon?: string;
	subtitle?: string;
	selected?: boolean;
	/** 右上角徽标文字（如「已用 3 篇」）。 */
	badge?: string;
	/** 点击整卡回调（用于可选项卡）。 */
	onClick?: () => void;
}

/** 构建反色子卡片（R12：独立子卡片带反色标题条）。 */
export function buildShellCard(opts: ShellCardOptions): HTMLElement {
	const card = document.createElement("div");
	card.className = "vc-shell-card";

	const head = card.createDiv({ cls: "vc-shell-card-head" });
	if (opts.icon) {
		const icon = head.createSpan({ cls: "vc-shell-card-icon" });
		setIcon(icon, opts.icon);
	}
	const titleEl = head.createSpan({ cls: "vc-shell-card-title" });
	titleEl.textContent = opts.title;

	if (opts.badge) {
		const badge = head.createSpan({ cls: "vc-shell-card-badge" });
		badge.textContent = opts.badge;
	}

	if (opts.subtitle) {
		const sub = card.createDiv({ cls: "vc-shell-card-sub" });
		sub.textContent = opts.subtitle;
	}

	const body = card.createDiv({ cls: "vc-shell-card-body" });
	// 标记必须打在 body 元素上：消费方用 card.querySelector("[data-body-el]")，
	// querySelector 只匹配后代，打在 card 自身会恒返回 null（陈旧笔记模态曾因此必崩）。
	body.dataset.bodyEl = "";

	if (opts.onClick) {
		card.dataset.interactive = "true";
		card.addEventListener("click", (e) => {
			if ((e.target as HTMLElement).closest("button")) return;
			opts.onClick!();
		});
	}

	if (opts.selected) markShellCardSelected(card);
	return card;
}

/** 标记子卡为选中态（地层色高亮 + 实线边框）；样式见 modal-language.css。 */
export function markShellCardSelected(card: HTMLElement): void {
	card.dataset.selected = "true";
}

// （阶段 3 清理）此处曾有 `markShellCardInactive()`：与 markShellCardSelected 配对
// 用于取消选中态。全项目 0 调用点——当前所有可选项卡均为一次性选择、无需取消，
// 故按"死代码"移除；若将来需要选项卡之间的选中态切换，可从 git 历史恢复。

/** 分节卡片选项（P4 起）：一个模态里要放 2–4 组互不从属的信息时用它。 */
export interface SectionCardOptions {
	title: string;
	icon?: string;
	/** 标题右侧的小字补充（如「可选」「2 项已选」）。 */
	badge?: string;
}

/**
 * 分节卡片：**轻量**版子卡片 —— 无独立反色标题条、无阴影，只是一条细线的分组框。
 *
 * 和 `buildShellCard` 的分工：
 * - `buildShellCard` = "同一层的多个并列对象"（每张卡是一个笔记/分组/候选），需要各自的头，
 *   所以有重色标题条 + 阴影；
 * - `buildSectionCard` = "同一对象的不同侧面"（时间区间 / 纳入范围 / 导出格式），
 *   一屏出现 3 个重头会变成三个方向同时喊话，故只留浅底 + 一行小节标题。
 *
 * 返回卡片 body，消费方往里填控件。
 */
export function buildSectionCard(parent: HTMLElement, opts: SectionCardOptions): HTMLElement {
	const card = parent.createDiv({ cls: "vc-sec-card" });
	const head = card.createDiv({ cls: "vc-sec-card-head" });
	if (opts.icon) {
		const ico = head.createSpan({ cls: "vc-sec-card-icon" });
		setIcon(ico, opts.icon);
	}
	head.createSpan({ cls: "vc-sec-card-title", text: opts.title });
	if (opts.badge) head.createSpan({ cls: "vc-sec-card-badge", text: opts.badge });
	const body = card.createDiv({ cls: "vc-sec-card-body" });
	body.dataset.bodyEl = "";
	return body;
}

/**
 * 外壳可选参数（G5）：不传等价于改造前的行为，老调用点零改动。
 * 只放"跨模态都会用到"的两项，别长成第二个 settings。
 */
export interface ShellOptions {
	/**
	 * 破坏性操作：左侧 3px 警示竖线 + 标题图标转红 + 底栏 `mod-warning` 按钮转红。
	 * 刻意**不**给整条标题栏上色——一屏只允许一种底，警示靠线与按钮表态。
	 */
	danger?: boolean;
	/** 宽度档位：sm=420（确认框 / 改个名）、md=560（默认）、lg=780（列表 / 双栏）。 */
	size?: "sm" | "md" | "lg";
}

/**
 * 统一模态框基类：标题栏 + 主体 + 底部操作栏。
 * 子类在 onOpen 中调用 this.buildShell(title, icon?, opts?) 初始化结构，再往 this.bodyEl / this.footEl 填充。
 */
export class ModalShell extends Modal {
	protected bodyEl!: HTMLElement;
	protected footEl!: HTMLElement;
	private headTitleEl: HTMLElement | null = null;

	/** 初始化外壳（标题栏 + 主体 + 底栏），返回主体元素供填充。 */
	protected buildShell(title: string, icon?: string, opts: ShellOptions = {}): HTMLElement {
		const { contentEl } = this;
		contentEl.empty();
		// P2-1（2026-12-17）：外层统一模态语言标记（圆角/描边/标题/底栏由 modal-language.css 一处定义）
		// P2-2：走统一入口，连同 dialog 语义与关闭后焦点归还一起生效
		applyModalLanguage(this, opts.size ? { size: opts.size } : {});

		const shell = contentEl.createDiv({ cls: "vc-shell" });

		const head = shell.createDiv({ cls: "vc-shell-head" });
		if (opts.danger) head.addClass("is-danger");
		if (icon) {
			const ico = head.createSpan({ cls: "vc-shell-head-icon" });
			setIcon(ico, icon);
		}
		const titleEl = head.createSpan({ cls: "vc-shell-head-title" });
		titleEl.textContent = title;
		this.headTitleEl = titleEl;

		// 这里**不再**自建关闭按钮：Obsidian 的 Modal 本身就会渲染右上角
		// `.modal-close-button`，再画一个 ✕ 会出现「两个叉」。
		// 桌面/移动端原生按钮均可用，删掉自定义的即可全站统一。

		const body = shell.createDiv({ cls: "vc-shell-body" });
		this.bodyEl = body;

		const foot = shell.createDiv({ cls: "vc-shell-foot" });
		this.footEl = foot;

		return body;
	}

	/** 动态更新标题栏文案（如列表类 Modal 重渲染时）。 */
	protected setShellTitle(title: string): void {
		if (this.headTitleEl) this.headTitleEl.textContent = title;
	}
}