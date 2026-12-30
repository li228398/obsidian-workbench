// 视图「头部卡」（2026-11-02，从「更好的仓库」同款组件移植）
//
// 由来：本插件八个视图的顶部各长各的 —— 任务板 4 行平铺、重复浏览器 ≥6 行、
// 书籍大纲 3~4 行、收藏面板「标题栏 + 工具行 + 问题区」三段。共同毛病是：
//   ① 头部**没有边界**，和下面的卡片流不是一个物种；
//   ② 头部里有「读了有用、点了没用」的信息块（趋势柱 / 重复率 / 篇节字数），
//      却和搜索框、筛选按钮挤在同一片背景上，谁都不突出；
//   ③ 想多看点内容只能硬滚，头部永远占着。
//
// 形态（一张卡，头恒在、体可收）：
//
//   ┌ .hd-hcard ──────────────────────────────────┐
//   │ [icon] 标题   概要一句话        [CTA][收起][⋯] │  ← .hd-hcard-head（恒在）
//   │ ─────────────────────────────────────────── │
//   │ 调用方自定义的卡片体（统计 / 筛选 / 搜索）        │  ← .hd-hcard-body（可收）
//   └─────────────────────────────────────────────┘
//
// 四条设计约束（沿用「更好的仓库」踩出来的血案，别改回去）：
//   1. 头部恒占一行、最多两行：概要先省略（flex-basis:0 + ellipsis），操作贴着右边不掉行；
//   2. 一屏只留一颗实心主 CTA，其余是幽灵按钮 —— 卡面本身就是底色，再给次按钮加底 = 卡中卡；
//   3. **收起按钮的图标必须每次先 empty() 再 setIcon**：Obsidian 的 setIcon 是 appendChild，
//      在同一元素上反复调用会一层层叠图标（连点几次后卡头出现 4 个箭头）；
//   4. 收起态由调用方持久化（组件只回报 collapsed 值），落盘统一走 `headCollapsed` 一张表。

import { Menu, setIcon } from "obsidian";
import { swallow } from './swallow'

/** 头部卡「⋯」里的一条。 */
export interface HeaderMenuItem {
	label: string;
	icon?: string;
	onClick?: () => void | Promise<void>;
	/** 复选框态（筛选 / 显示类开关）。 */
	checked?: boolean;
	disabled?: boolean;
	/** 置灰原因：拼在标题后（「删除（仅单选时可用）」）。灰项无原因 = 用户猜谜。 */
	reason?: string;
	/** 危险动作：标红并放最后一组。 */
	danger?: boolean;
	/** 相邻两项 group 不同时自动插分隔线。 */
	group?: string;
}

export interface HeaderButtonSpec {
	/** Lucide 图标名；与 label 同时给时图标在左。 */
	icon?: string;
	label?: string;
	title?: string;
	/** 实心主 CTA（一屏只允许一颗）。 */
	primary?: boolean;
	/** 当前处于开启态（toggle 类）。 */
	on?: boolean;
	disabled?: boolean;
	onClick?: (evt: MouseEvent) => void;
}

export interface HeaderCardSpec {
	title: string;
	icon?: string;
	/** 标题左侧槽（☰ 视图切换进这里，不再挤右侧操作区）。 */
	lead?: HTMLElement[];
	/** 标题**右侧**槽：双生视图的模式钮放这里（挨着标题，不占操作区、不挤标题）。 */
	titleExtra?: HTMLElement;
	summary?: { text: string; title?: string } | null;
	buttons?: HeaderButtonSpec[];
	more?: HeaderMenuItem[];
	moreTitle?: string;
	collapsed?: boolean;
	/** 不传 = 不渲染收起按钮（没有卡片体的头部本就没什么可收的）。 */
	onToggleCollapsed?: (collapsed: boolean) => void;
	buildBody?: (body: HTMLElement) => void;
	/** true = 头部卡直接采用内容卡材质（.hd-card），供 hd-wc / hd-bkeview 这类把卡内卡压平的视图用 */
	card?: boolean;
	cls?: string;
	bodyCls?: string;
	/**
	 * 版式（批36）：
	 *   default = 单行（小图标 + 标题 + 同行摘要 + 操作），模态/侧栏窄档用；
	 *   hero   = 大图标块 + 标题/副标题两行 + 右侧操作 + 可选底栏（指标带/进度）。
	 * 两种版式是同一个组件的 data-layout 变体，不是两套头部。
	 */
	layout?: "default" | "hero";
	/** hero 档右侧自定义操作区（分段 chips、成对按钮等，替代 buttons）。 */
	buildActions?: (acts: HTMLElement) => void;
	/**
	 * 模式行（批47）：互斥模式（双生视图 / 页签 / 分组维度）单独一行，
	 * 与下面的范围行、工具行分开 —— 样板：大纲收藏的「收藏 | 路标」。
	 */
	modeRow?: (host: HTMLElement) => void;
	/**
	 * 范围行（批47）：换语料的选择器独占一行，不与模式并排 —— 与工具行分属两类信息。
	 * 行序固定为：主行 → 模式行 → 范围行 → 工具行 → （底栏）→ 搜索行 → 卡体。
	 */
	scopeRow?: (host: HTMLElement) => void;
	/** 工具行（批47）：只放固定宽度控件（状态 / 排序 / 开关），搜索不进这一行。 */
	toolRow?: (host: HTMLElement) => void;
	/** hero 档底栏（指标带 / 进度条），在 head 之下、body 之上。 */
	afterHead?: (host: HTMLElement) => void;
	/**
	 * 搜索行（批38）：卡片的固定一行，位于卡头 / 底栏之下、卡体之上。
	 * 放进卡片而不是放在视图顶部裸着，是为了让它**随卡片一起收起**——
	 * 收起后整张卡只剩一行标题，把高度全让给列表。
	 */
	search?: {
		placeholder?: string;
		value?: string;
		title?: string;
		/** 防抖毫秒，默认 200（每次按键都重扫全库的视图必须给）。 */
		debounce?: number;
		onChange: (value: string) => void;
	};
}

export interface HeaderCardHandle {
	el: HTMLElement;
	head: HTMLElement;
	body: HTMLElement | null;
	/** 搜索输入框（外部想把焦点抢过去 / 读当前值时用）。 */
	search: HTMLInputElement | null;
	setSummary: (text: string) => void;
	setCollapsed: (collapsed: boolean) => void;
}

/**
 * 所有头部卡 ⋯ 共用的全局项（R2-c3）：由插件 onload 注册一次，避免 8 个视图各写一份。
 * 组件本身不 import 业务 Modal，保持无循环依赖。
 */
let headerGlobalMore: HeaderMenuItem[] = [];
export function setHeaderGlobalMore(items: HeaderMenuItem[]): void {
	headerGlobalMore = items;
}

/** 建一颗幽灵/主 CTA 按钮（头部卡内部用，也可给视图自己建挂进 act 区的按钮）。 */
export function buildHeaderButton(spec: HeaderButtonSpec): HTMLButtonElement {
	const cls =
		"hd-hbtn" +
		(spec.primary ? " is-primary" : "") +
		(spec.on ? " is-on" : "");
	const btn = document.createElement("button");
	btn.type = "button";
	btn.className = cls;
	if (spec.disabled) btn.disabled = true;
	if (spec.title) {
		btn.title = spec.title;
		btn.setAttribute("aria-label", spec.title);
	}
	if (spec.icon) {
		const ico = document.createElement("span");
		ico.className = "hd-hbtn-ico";
		setIcon(ico, spec.icon);
		btn.appendChild(ico);
	}
	if (spec.label) {
		const span = document.createElement("span");
		span.className = "hd-hbtn-label";
		span.textContent = spec.label;
		btn.appendChild(span);
	}
	if (spec.onClick) btn.addEventListener("click", (e) => spec.onClick?.(e));
	return btn;
}

/**
 * 弹「⋯」菜单。
 * ⚠️ 两个已知坑（本仓库都踩过）：
 *   ① 同一 tick 同步 show 会被「触发菜单的那一次点击」立刻关掉 → 延后一 tick；
 *   ② 键盘 / `el.click()` 产生的合成事件坐标是 (0,0)，`showAtMouseEvent` 会把菜单弹到屏幕左上角
 *      → 有 coords 才用它，否则用锚点 rect 的 `showAtPosition`。
 */
export function openHeaderMenu(items: HeaderMenuItem[], opts: { evt?: MouseEvent | null; anchorEl?: HTMLElement | null } = {}): Menu {
	const menu = new Menu();
	let lastGroup: string | undefined;
	for (const it of items) {
		if (!it || !String(it.label ?? "").trim()) continue;
		if (lastGroup !== undefined && (it.group ?? "") !== lastGroup) menu.addSeparator();
		lastGroup = it.group ?? "";
		const disabled = it.disabled === true || typeof it.onClick !== "function";
		menu.addItem((mi) => {
			mi.setTitle(it.reason ? `${it.label}（${it.reason}）` : it.label);
			if (it.icon) mi.setIcon(it.icon);
			if (it.checked !== undefined) mi.setChecked(it.checked);
			mi.setDisabled(disabled);
			if (it.danger) (mi as { setWarning?: (v: boolean) => void }).setWarning?.(true);
			if (!disabled) mi.onClick(() => void it.onClick?.());
			return mi;
		});
	}
	const evt = opts.evt ?? null;
	const hasPoint =
		!!evt &&
		typeof evt.clientX === "number" &&
		typeof evt.clientY === "number" &&
		(evt.clientX !== 0 || evt.clientY !== 0);
	window.setTimeout(() => {
		if (opts.anchorEl && !opts.anchorEl.isConnected) return;
		if (hasPoint) menu.showAtMouseEvent(evt as MouseEvent);
		else if (opts.anchorEl) {
			const r = opts.anchorEl.getBoundingClientRect();
			menu.showAtPosition({ x: r.left, y: r.bottom + 2 });
		} else menu.showAtPosition({ x: 0, y: 0 });
	}, 0);
	return menu;
}

function joinCls(base: string, extra?: string): string {
	const e = (extra ?? "").trim();
	return e ? `${base} ${e}` : base;
}

/** 建一张视图头部卡。 */
export function buildHeaderCard(parent: HTMLElement, spec: HeaderCardSpec): HeaderCardHandle {
	const hero = spec.layout === "hero";
	const root = parent.createDiv({ cls: joinCls(spec.card ? "hd-hcard hd-card" : "hd-hcard", spec.cls) });
	if (hero) root.setAttribute("data-layout", "hero");
	const head = root.createDiv({ cls: "hd-hcard-head" });

	const lead = head.createDiv({ cls: "hd-hcard-lead" });
	for (const el of spec.lead ?? []) lead.appendChild(el);

	let summaryEl: HTMLElement | null = null;
	const makeSummary = (host: HTMLElement): HTMLElement | null => {
		if (!spec.summary) return null;
		const el = host.createSpan({ cls: "hd-hcard-sum", text: spec.summary.text });
		if (spec.summary.title) el.title = spec.summary.title;
		return el;
	};

	if (hero) {
		// hero：图标块与「标题 + 副标题」竖向一栏，右侧操作单独贴边
		const mark = head.createDiv({ cls: "hd-hcard-icon" });
		if (spec.icon) setIcon(mark, spec.icon);
		else mark.addClass("is-empty");
		const idBox = head.createDiv({ cls: "hd-hcard-id" });
		idBox.createSpan({ cls: "hd-hcard-title", text: spec.title });
		if (spec.titleExtra) idBox.appendChild(spec.titleExtra);
		// 副标题在 hero 里换行，不能再是同行 ellipsis
		summaryEl = makeSummary(idBox);
		summaryEl?.addClass("hd-hcard-sub");
	} else {
		if (spec.icon) {
			const ico = head.createSpan({ cls: "hd-hcard-icon" });
			setIcon(ico, spec.icon);
		}
		// 标题与「标题右侧槽」包成一条 id 行：模式钮必须和标题同排，
		// 又不能和标题抢同一个 grid 格（否则叠在一起）——所以它们共享 title 这个格。
		const idline = head.createSpan({ cls: "hd-hcard-idline" });
		idline.createSpan({ cls: "hd-hcard-title", text: spec.title });
		if (spec.titleExtra) idline.appendChild(spec.titleExtra);
		summaryEl = makeSummary(head);
	}

	const acts = head.createDiv({ cls: "hd-hcard-acts" });
	for (const b of spec.buttons ?? []) acts.appendChild(buildHeaderButton(b));
	spec.buildActions?.(acts);

	// ── 收起 / 展开（放在明面上：它直接决定列表能看几条，藏进「⋯」等于没人发现）──
	let toggleBtn: HTMLButtonElement | null = null;
	let toggleIco: HTMLElement | null = null;
	let toggleLabel: HTMLElement | null = null;
	// 有搜索行也算「有可收的东西」：搜索放进卡片就是为了能被收起来
	// 2026-12-22 P1：体检中心、大纲看板只有 afterHead 底栏、没有 buildBody/search，
	// 以前这里漏了 afterHead → 两张最占高度的 hero 头卡没有「收起」按钮，列表区被挤小
	// （261221 问题四）。底栏 .hd-hcard-foot 本就随 .is-collapsed 隐藏。
	if (spec.buildBody || spec.search || spec.afterHead) {
		toggleBtn = acts.createEl("button", { cls: "hd-hbtn hd-hcard-toggle" });
		toggleBtn.setAttribute("aria-label", "收起 / 展开头部");
		// 图标放进**每次先清空**的容器：setIcon 只 append，不 empty 会叠图标
		toggleIco = toggleBtn.createSpan({ cls: "hd-hcard-toggle-ico" });
		toggleLabel = toggleBtn.createSpan({ cls: "hd-hcard-toggle-label" });
		toggleBtn.addEventListener("click", (e) => {
			e.stopPropagation();
			const next = !root.classList.contains("is-collapsed");
			applyCollapsed(next);
			spec.onToggleCollapsed?.(next);
		});
	}

	// ── ⋯ ──
	const moreItems = [...(spec.more ?? []), ...headerGlobalMore]
		.filter((it) => !!it && !!String(it.label ?? "").trim());
	if (moreItems.length) {
		const moreBtn = acts.createEl("button", { cls: "hd-hbtn hd-hcard-more" });
		const moreTitle = spec.moreTitle ?? "更多操作";
		moreBtn.title = moreTitle;
		moreBtn.setAttribute("aria-label", moreTitle);
		moreBtn.setAttribute("aria-haspopup", "menu");
		setIcon(moreBtn, "ellipsis");
		moreBtn.addEventListener("click", (e) => {
			e.stopPropagation();
			openHeaderMenu(moreItems, { evt: e as MouseEvent, anchorEl: moreBtn });
		});
	}

	// hero 底栏（指标带 / 进度）：在卡头之下、可收卡体之上，收起卡体时仍可见
	if (spec.modeRow) {
		const row = root.createDiv({ cls: "hd-hcard-row hd-hcard-mode" });
		spec.modeRow(row);
	}
	if (spec.scopeRow) {
		const row = root.createDiv({ cls: "hd-hcard-row hd-hcard-scope" });
		spec.scopeRow(row);
	}
	if (spec.toolRow) {
		const row = root.createDiv({ cls: "hd-hcard-row hd-hcard-tools" });
		spec.toolRow(row);
	}
	if (spec.afterHead) {
		const foot = root.createDiv({ cls: "hd-hcard-foot" });
		spec.afterHead(foot);
	}

	// ── 搜索行（批38）：第三行，随卡片一起收起 ──
	let searchInput: HTMLInputElement | null = null;
	const searchSpec = spec.search;
	if (searchSpec) {
		const row = root.createDiv({ cls: "hd-hcard-search" });
		const ico = row.createSpan({ cls: "hd-hcard-search-ico" });
		setIcon(ico, "search");
		searchInput = row.createEl("input", { cls: "hd-hcard-search-input", type: "text" });
		searchInput.placeholder = searchSpec.placeholder ?? "搜索";
		searchInput.value = searchSpec.value ?? "";
		if (searchSpec.title) searchInput.title = searchSpec.title;
		const delay = searchSpec.debounce ?? 200;
		let timer: number | null = null;
		searchInput.addEventListener("input", () => {
			const v = searchInput?.value ?? "";
			if (timer) window.clearTimeout(timer);
			timer = window.setTimeout(() => {
				timer = null;
				searchSpec.onChange(v);
			}, delay);
		});
		// Esc 清空（不冒泡：否则会顺带把视图/模态关掉）
		searchInput.addEventListener("keydown", (e: KeyboardEvent) => {
			if (e.key !== "Escape" || e.isComposing || !searchInput?.value) return;
			e.stopPropagation();
			searchInput.value = "";
			if (timer) window.clearTimeout(timer);
			searchSpec.onChange("");
		});
	}

	let body: HTMLElement | null = null;
	if (spec.buildBody) {
		body = root.createDiv({ cls: joinCls("hd-hcard-body", spec.bodyCls) });
		spec.buildBody(body);
	}

	/** 应用收起态。幂等：反复调用只换图标与文案，不往 DOM 里叠东西。 */
	function applyCollapsed(collapsed: boolean): void {
		root.toggleClass("is-collapsed", collapsed);
		if (!toggleBtn) return;
		toggleBtn.setAttribute("aria-expanded", String(!collapsed));
		toggleBtn.title = collapsed ? "展开头部（统计 + 筛选）" : "收起头部，把高度让给列表";
		if (toggleIco) {
			toggleIco.empty(); // ← 先清空，否则箭头会越叠越多
			setIcon(toggleIco, collapsed ? "chevrons-down" : "chevrons-up");
		}
		toggleLabel?.setText(collapsed ? "放下" : "收起");
	}
	applyCollapsed(spec.collapsed === true);

	return {
		el: root,
		head,
		body,
		search: searchInput,
		setSummary: (text: string) => summaryEl?.setText(text),
		setCollapsed: applyCollapsed,
	};
}

// ── 收起状态落盘（统一一张表，别一个视图加一个字段）──

/** 能提供设置与保存能力的最小宿主面。 */
export interface HeadCollapseHost {
	settings?: { headCollapsed?: Record<string, boolean> };
	saveSettings?: () => Promise<void> | void;
}

export function isHeadCollapsed(host: HeadCollapseHost, key: string): boolean {
	try {
		return host?.settings?.headCollapsed?.[key] === true;
	} catch {
		return false;
	}
}

export function setHeadCollapsed(host: HeadCollapseHost, key: string, collapsed: boolean): void {
	try {
		if (!host?.settings) return;
		host.settings.headCollapsed = { ...(host.settings.headCollapsed ?? {}), [key]: collapsed };
		void host.saveSettings?.();
	} catch (e) {
	  /* 储值不可用不影响交互 */
	  swallow('header-card:silent', e)
	}
}
