// 豆包工作 · 卡片工作台单卡渲染（四行卡：顶行/摘要/标签/跨模块体检/动作/meta）
// 从 card-workspace-view.ts 拆出：仅装配单卡 DOM，交互与数据全部经宿主回调注入。

import { TFile, setIcon } from "obsidian";
import type { App } from "obsidian";
import type { CardItem } from "../core/card-source";
import { PLUGIN_LINK_LABEL } from "../core/plugin-links";
import { getNoteTags } from "../reading-status";
import { fmtCount } from "../ui/components";
import { timeLabel } from "./card-workspace-helpers";

export interface CardRenderHost {
	app: App;
	batchMode: boolean;
	onlySelected: boolean;
	focusPath: string | null;
	selectAnchor: string | null;
	selected: Set<string>;
	searchResults: Map<string, { titleHits: number; bodyHits: number; firstPos: number }>;
	batchClickOpen(): boolean;
	wordCount(path: string): number;
	selSourceTop(it: CardItem): string;
	registerCard(path: string, el: HTMLElement): void;
	openCard(path: string): Promise<void>;
	toggleSelect(path: string): void;
	selectRange(from: string, to: string): void;
	cardMenu(ev: MouseEvent, it: CardItem): void;
	loadSearchSnippet(path: string, el: HTMLElement, hit: { titleHits: number; bodyHits: number; firstPos: number }): Promise<void>;
	loadExcerpt(path: string, el: HTMLElement): Promise<void>;
	fillCrossRow(row: HTMLElement, path: string): Promise<void>;
	buildActionRow(card: HTMLElement, path: string): void;
}

export function buildCard(host: CardRenderHost, it: CardItem): HTMLElement {
	const card = createDiv({ cls: "vc-cw-card" });
	card.tabIndex = 0;
	// 批量模式下卡片是「可勾选项」：role=checkbox + aria-checked 才是有效 ARIA
	// （原来 role=button 上挂 aria-checked，读屏软件会直接忽略——P3 修复）
	card.setAttribute("role", host.batchMode ? "checkbox" : "button");
	const isSelected = () => host.selected.has(it.path);
	if (host.batchMode) {
		card.setAttribute("aria-checked", String(isSelected()));
		card.setAttribute("aria-label", it.title);
		card.addClass("is-batch");
		card.toggleClass("is-selected", isSelected());
	}
	// 从导航区「搜文件」定位过来的那张卡，高亮标出（范围仍是整个文件夹，不塌缩）
	if (host.focusPath === it.path) card.addClass("is-focus");
	// 第 6 期：搜索命中信息（决定徽标 + 片段）
	const hit = host.searchResults.get(it.path);
	host.registerCard(it.path, card);
	card.addEventListener("click", (ev) => {
		if (!host.batchMode) {
			void host.openCard(it.path);
			return;
		}
		// 批量模式（2026-10-14 重做，用户原话「都没法跳转了，只能点更多里的新标签页打开」）：
		//  ① 点左上角**勾选框** = 只勾选，绝不打开（框的点击区比整卡小，不会误触）；
		//  ② Shift+点 = 从锚点连选（保持）；
		//  ③ Ctrl/Cmd+点 = 临时勾选/取消（默认「点开」模式下的勾选手势）；
		//  ④ 其余点击 = **打开笔记**（默认，见设置 cwBatchClickOpen）；
		//     设置关掉时退回旧行为（点卡片即勾选）——两种习惯都伺候。
		if ((ev.target as HTMLElement).closest(".vc-cw-check")) {
			host.toggleSelect(it.path);
			return;
		}
		if (ev.shiftKey && host.selectAnchor) {
			host.selectRange(host.selectAnchor, it.path);
			return;
		}
		if (!host.batchClickOpen() || ev.ctrlKey || ev.metaKey) {
			host.toggleSelect(it.path);
			return;
		}
		void host.openCard(it.path);
	});
	card.addEventListener("keydown", (ev) => {
		// Enter 和 Space 都能激活（Space 还要 preventDefault，否则会滚动卡片流容器）
		if (ev.key !== "Enter" && ev.key !== " ") return;
		ev.preventDefault();
		if (!host.batchMode) {
			void host.openCard(it.path);
			return;
		}
		if (!host.batchClickOpen()) host.toggleSelect(it.path);
		else void host.openCard(it.path);
	});

	const top = card.createDiv({ cls: "vc-cw-card-top" });
	if (host.batchMode) {
		setIcon(top.createSpan({ cls: "vc-cw-check" }), isSelected() ? "check-square" : "square");
	}
	const ico = top.createSpan({ cls: "vc-cw-card-ico" });
	setIcon(ico, "file-text");
	top.createSpan({ cls: "vc-cw-card-title", text: it.title });
	const more = top.createEl("button", { cls: "vc-cw-card-more" });
	setIcon(more, "more-horizontal");
	more.title = "更多操作";
	more.addEventListener("click", (ev) => {
		ev.stopPropagation();
		host.cardMenu(ev, it);
	});
	// ⋯ 聚焦后按 Enter/空格：键盘激活按钮的同时不能冒泡成「打开卡片」（双触发，2026-12-15 走查补）
	more.addEventListener("keydown", (ev) => {
		if (ev.key === "Enter" || ev.key === " ") ev.stopPropagation();
	});
	// 第 6 期：命中数徽标（N1）；≥3 处用强调色
	if (hit) {
		const total = hit.titleHits + hit.bodyHits;
		const badge = top.createSpan({ cls: "vc-cw-card-hits" + (total >= 3 ? " is-hot" : "") });
		badge.setText(`${total} 处`);
		badge.title = `标题 ${hit.titleHits} 处 · 正文 ${hit.bodyHits} 处`;
	}

	// 摘要：惰性读正文前几行（缓存复用）；搜索时改为命中片段（N3 段内折叠）；
	// 三插件联动条目直接用对方数据里的摘要，不读盘。
	const excerpt = card.createDiv({ cls: "vc-cw-card-excerpt" });
	if (it.linkKind && it.excerpt) excerpt.setText(it.excerpt);
	else if (hit) void host.loadSearchSnippet(it.path, excerpt, hit);
	else void host.loadExcerpt(it.path, excerpt);

	// 2026-12-05（#19 定稿档 09）：标签 chip —— 每卡最多 3 个，多的折成「+N」。
	// 只读 metadataCache，不读正文、不阻塞滚动；命中数（`N 处`）按同一段时不重复放两排。
	const tagFile = host.app.vault.getAbstractFileByPath(it.path);
	if (tagFile instanceof TFile) {
		const tags = getNoteTags(host.app, tagFile);
		if (tags.length) {
			const tagRow = card.createDiv({ cls: "vc-cw-card-tags" });
			tags.slice(0, 3).forEach((tg) => {
				tagRow.createSpan({ cls: "vc-cw-tag-chip", text: `#${tg}` });
			});
			if (tags.length > 3) {
				const moreTag = tagRow.createSpan({ cls: "vc-cw-tag-chip is-more", text: `+${tags.length - 3}` });
				moreTag.title = tags.slice(3).map((x) => `#${x}`).join("  ");
			}
		}
	}

	// 批二 A0-2：四行卡 · 跨模块体检行（01 变动 / 02 摘录 / 03 结构）。
	// 先同步占 is-empty 行位（落在标签行与 meta 之间），数据到了异步填三段；
	// 联动条目没有本库路径口径，不挂；三路全无数据时整行移除，卡片保持干净。
	if (!it.linkKind) host.buildActionRow(card, it.path);

	const meta = card.createDiv({ cls: "vc-cw-card-meta" });
	// 已选模式：卡片首位显示「来源」（在哪个范围选的；只上溯一级，如 `收件箱` / `#标签`）。
	// 没记录（旧会话/老数据）就退回父文件夹一级 —— 用户 2026-10-14：跨范围选完看不出哪些区域已有选择。
	if (host.onlySelected) {
		// 来源徽标：只上溯一级（收件箱 / #标签）；跨范围勾选时每张卡显示各自的来源
		meta.createSpan({ cls: "vc-cw-badge-link", text: host.selSourceTop(it) });
	}
	// 三插件联动条目：来源徽标置顶（它没有 mtime/字数等本库口径数据）
	if (it.linkKind) {
		meta.createSpan({ cls: "vc-cw-badge-link", text: PLUGIN_LINK_LABEL[it.linkKind] });
	}
	meta.createSpan({ text: timeLabel(it.mtime) });
	meta.createSpan({ cls: "vc-cw-dot", text: "·" });
	meta.createSpan({ text: `${fmtCount(host.wordCount(it.path))} 字` });
	if (it.incompletePct > 0) {
		meta.createSpan({ cls: "vc-cw-dot", text: "·" });
		meta.createSpan({ cls: "vc-cw-badge-inc", text: `未完成 ${it.incompletePct}%` });
	}
	if (it.read) {
		meta.createSpan({ cls: "vc-cw-dot", text: "·" });
		meta.createSpan({ cls: "vc-cw-badge-read", text: "已读" });
	}
	if (it.usageToday > 0) {
		meta.createSpan({ cls: "vc-cw-dot", text: "·" });
		meta.createSpan({ cls: "vc-cw-badge-today", text: "今日读过" });
	}
	// 2026-12-24：跨模块体检摘要放到卡片最底部信息区（支持换行），点击后在底部临时展开详情。
	if (!it.linkKind) {
		const crossRow = card.createDiv({ cls: "vc-cw-card-cross is-empty" });
		void host.fillCrossRow(crossRow, it.path);
	}
	return card;
}