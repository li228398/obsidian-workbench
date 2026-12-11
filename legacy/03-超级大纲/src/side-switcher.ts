/**
 * 超级大纲 · 视图切换器「☰ 视图」（2026-11-18 建，2026-11-19 第五轮）
 *
 * 血案链：view-header 被平台隐藏 → 改挂内容导航条 → 位置过滤导致主区没入口 →
 * workspace 枚举只数到 3 个 leaf、本插件 0 个（诊断命令实测）→
 * 现增加**直接扫 DOM**（`.workspace-leaf-content[data-type]`）兜底，不依赖 workspace 枚举。
 */
import { setIcon } from "obsidian";
import { openHeaderMenu, type HeaderMenuItem } from "./header-card";
import { openLauncherMenu } from "./launcher-menu";
import { OUTLINE_VIEW_CATALOG, type ViewSide } from "./view-catalog";

const BTN_CLASS = "hd-side-switcher";
const MARK = "data-hd-side-switcher";
const STRIP_CLASS = "hd-switch-strip";
const STRIP_MARK = "data-hd-switch-strip";
const HOST_CLASS = "hd-has-switch-strip";
const SIDE_LABEL: Record<ViewSide, string> = { right: "右侧栏", main: "主区" };

function viewTypeOf(leaf: any): string {
	try {
		return String(leaf?.view?.getViewType?.() ?? leaf?.getViewState?.()?.type ?? "");
	} catch {
		return "";
	}
}

function findContentEl(leaf: any): HTMLElement | null {
	const pick = (el: any): HTMLElement | null => {
		if (!el || typeof el.querySelector !== "function") return null;
		if (el.classList?.contains?.("view-content")) return el as HTMLElement;
		return (el.querySelector(".view-content") as HTMLElement | null) ?? null;
	};
	return pick(leaf?.view?.containerEl) ?? pick(leaf?.containerEl);
}

/** 导航条挂在 `.workspace-leaf-content` 里、`.view-content` 之前（不放进去，会被 contentEl.empty() 清掉）。 */
function stripOf(contentEl: HTMLElement): HTMLElement | null {
	const leafContent = contentEl.parentElement;
	if (!leafContent) return null;
	let strip = leafContent.querySelector(`[${STRIP_MARK}]`) as HTMLElement | null;
	if (!strip) {
		strip = document.createElement("div");
		strip.className = STRIP_CLASS;
		strip.setAttribute(STRIP_MARK, "1");
		leafContent.insertBefore(strip, contentEl);
	}
	return strip;
}

/** 视图自己的头部操作区：优先塞这里（与「收起 / ⋯」同一行，不多占一行）；最后退到整行 head。 */
function headerActionsOf(content: HTMLElement): HTMLElement | null {
	const selectors = [".hd-hcard-acts", ".hd-hcard-actions", ".hd-card-actions", ".hd-card-head"];
	for (const sel of selectors) {
		const el = content.querySelector(sel) as HTMLElement | null;
		if (el) return el;
	}
	return null;
}

/** 统一注入：优先塞进头部操作区；没有头部卡才退到自建导航条。 */
function injectInto(plugin: any, type: string, content: HTMLElement, leafContent: HTMLElement): boolean {
	// 261201 偶发「头部崩掉」根因：原下滑自动收起逻辑用单个 lastY 覆盖多个滚动体，
	// 移动端浮层 / 视图重绘后 scrollTop 不回到 0，头部被加上 is-head-away 后再也不恢复
	//（CSS 是 max-height:0 !important + overflow:hidden，肉眼就是头没了）。
	// 头部卡本来就有「收起」按钮，自动隐藏是重复且不可靠的机制 —— 直接移除。
	leafContent.querySelectorAll<HTMLElement>(".hd-hcard.is-head-away, .hd-nav-card.is-head-away")
		.forEach((el) => el.classList.remove("is-head-away"));

	// R3-b：公共导航卡——左 ☰ / 中视图名 / 右 ⋯ 模态入口。所有视图共用这一张，
	// 保留 hd-switch-strip class 兼容旧契约；插在 .view-content 之前，不被重绘清空。
	if (plugin.settings?.useNavCard !== false) {
		const staleNav = leafContent.querySelector<HTMLElement>(".hd-nav-card");
		if (staleNav) {
			// 旧卡还在但按钮被清掉（视图重建 / 外部脚本）→ 补回，避免偶发没入口
			if (!staleNav.querySelector(`[${MARK}]`)) staleNav.prepend(makeButton(plugin, type));
			staleNav.classList.remove("is-head-away");
			return false;
		}
		const nav = document.createElement("div");
		nav.className = "hd-switch-strip hd-nav-card";
		const btn = makeButton(plugin, type);
		const label = document.createElement("span");
		label.className = "hd-nav-title";
		// 2026-11-25 真机反馈：视图名在内容头卡已有，导航卡中间留空。
		label.textContent = "";
		const more = document.createElement("button");
		more.className = "hd-hbtn hd-hcard-more hd-nav-more";
		more.type = "button";
		more.title = "更多：模态页面 / 设置";
		more.textContent = "⋯";
		more.addEventListener("click", () => openLauncherMenu(plugin.app, plugin, undefined, "模态页面"));
		nav.append(btn, label, more);
		leafContent.insertBefore(nav, content);
		return true;
	}

	const existing = Array.from(leafContent.querySelectorAll<HTMLElement>(`[${MARK}]`));
	for (const extra of existing.slice(1)) extra.remove();
	let only = existing[0] ?? null;

	const headerActions = headerActionsOf(content);
	// R2-c2（2026-11-25）：对齐更好仓库 11-21 做法——☰ 优先进标题左侧 lead 槽，
	// 不再塞右侧操作区（那里会把 ⋯ 挤出卡片、也会挤压其它按钮文字）。
	const lead = content.querySelector<HTMLElement>(".hd-hcard-head .hd-hcard-lead") ?? null;
	const actHost = lead ?? headerActions;
	if (actHost) {
		leafContent.querySelector(`[${STRIP_MARK}]`)?.remove();
		leafContent.classList.remove(HOST_CLASS);
		// c1 已删「有 ☰ 就隐藏按钮文字」的 CSS 规则，这里也不再加类。
		if (only && actHost.contains(only)) return false;
		only?.remove();
		actHost.insertBefore(makeButton(plugin, type), actHost.firstChild);
		return true;
	}
	leafContent.classList.add(HOST_CLASS);
	const host = stripOf(content);
	if (!host) return false;
	if (only && host.contains(only)) return false;
	only?.remove();
	host.appendChild(makeButton(plugin, type));
	return true;
}

function makeButton(plugin: any, type: string): HTMLButtonElement {
	const btn = document.createElement("button");
	btn.type = "button";
	btn.className = BTN_CLASS;
	btn.setAttribute(MARK, "1");
	// 2026-11-19：纯 ☰ 图标（用户要求省空间）；说明移入 title / aria-label。
	btn.setAttribute("aria-label", "切换全部视图");
	btn.setAttribute("aria-haspopup", "menu");
	btn.title = `切换全部视图（${OUTLINE_VIEW_CATALOG.length} 个：右 / 主）`;
	const ico = document.createElement("span");
	ico.className = "hd-side-switcher-ico";
	setIcon(ico, "menu");
	btn.append(ico);
	btn.addEventListener("click", (evt) => {
		evt.preventDefault();
		evt.stopPropagation();
		openHeaderMenu(buildSideSwitcherItems(plugin, type), {
			evt: evt as MouseEvent,
			anchorEl: btn,
		});
	});
	return btn;
}

/** 菜单列全部视图按位置分组并勾当前，位置只做标签。 */
export function buildSideSwitcherItems(plugin: any, currentType: string): HeaderMenuItem[] {
	const items: HeaderMenuItem[] = OUTLINE_VIEW_CATALOG.map((v) => ({
		label: v.name,
		icon: v.icon,
		checked: v.type === currentType,
		group: SIDE_LABEL[v.side],
		onClick: () => {
			void plugin.activateViewByType(v.type);
		},
	}));
	items.push({
		label: "全部视图（功能导航）",
		icon: "layout-grid",
		group: "更多",
		onClick: () => openLauncherMenu(plugin.app, plugin),
	});
	return items;
}

/** 路径 A：按 workspace leaf 注入。 */
export function injectSidebarSwitchers(plugin: any): number {
	const ws = plugin?.app?.workspace;
	if (!ws) return 0;
	const leaves: any[] = [];
	if (typeof ws.iterateAllLeaves === "function") ws.iterateAllLeaves((l: any) => leaves.push(l));
	let added = 0;
	for (const leaf of leaves) {
		const type = viewTypeOf(leaf);
		if (!OUTLINE_VIEW_CATALOG.some((v) => v.type === type)) continue;
		const content = findContentEl(leaf);
		const leafContent = content?.parentElement ?? null;
		if (!content || !leafContent) continue;
		if (injectInto(plugin, type, content, leafContent)) added++;
	}
	return added;
}

/** 路径 B（兜底）：直接扫真实 DOM 的 `.workspace-leaf-content[data-type]`。 */
export function injectFromDom(plugin: any): number {
	const docs: Document[] = [document];
	const wins = (plugin?.app?.workspace as any)?.windows;
	if (Array.isArray(wins)) {
		for (const w of wins) if (w?.document && w.document !== document) docs.push(w.document as Document);
	}
	let added = 0;
	for (const doc of docs) {
		for (const leafContent of Array.from(doc.querySelectorAll<HTMLElement>(".workspace-leaf-content"))) {
			// 视图工厂打的自有属性最可靠：官方 data-type 在延迟实例化视图上是 undefined。
			const type = leafContent.getAttribute("data-hd-view-type") ?? leafContent.getAttribute("data-type") ?? "";
			if (!OUTLINE_VIEW_CATALOG.some((v) => v.type === type)) continue;
			const content = leafContent.querySelector(".view-content") as HTMLElement | null;
			if (!content) continue;
			if (injectInto(plugin, type, content, leafContent)) added++;
		}
	}
	return added;
}

/** 诊断文本：区分"JS 没加载 / 视图没识别 / 注入失败"。 */
export function diagnoseSwitcher(plugin: any): string {
	const ws = plugin?.app?.workspace;
	const leaves: any[] = [];
	if (typeof ws?.iterateAllLeaves === "function") ws.iterateAllLeaves((l: any) => leaves.push(l));
	const known = leaves.filter((l) => OUTLINE_VIEW_CATALOG.some((v) => v.type === viewTypeOf(l)));
	const withButton = known.filter((l) => {
		const c = findContentEl(l);
		return !!c?.parentElement?.querySelector(`[${STRIP_MARK}] [${MARK}]`);
	});
	const domLeaves = Array.from(document.querySelectorAll<HTMLElement>(".workspace-leaf-content"));
	const owned = Array.from(document.querySelectorAll<HTMLElement>(".hd-owned-view"));
	const ownedWithButton = owned.filter((el) => el.querySelector(`[${MARK}]`));
	const dataTypeDefined = domLeaves.filter((el) => el.getAttribute("data-type")).length;
	return `视图切换诊断 v${plugin.manifest?.version ?? "?"}\nworkspace leaf=${leaves.length} 大纲=${known.length} 有按钮=${withButton.length}\nDOM leaf=${domLeaves.length} 官方data-type有值=${dataTypeDefined}\n自有标记=${owned.length} 有按钮=${ownedWithButton.length}\n自有类型=${owned.map((el) => el.getAttribute("data-hd-view-type") ?? "?").join(",")}`;
}

/** onload 调用：布局事件防抖 + 2 秒双路径兜底轮询。 */
export function registerSidebarViewSwitcher(plugin: any): void {
	let timer: number | undefined;
	const run = () => {
		injectSidebarSwitchers(plugin);
		injectFromDom(plugin);
	};
	const schedule = () => {
		if (timer !== undefined) window.clearTimeout(timer);
		timer = window.setTimeout(() => {
			timer = undefined;
			run();
		}, 120);
	};
	plugin.registerEvent(plugin.app.workspace.on("layout-change", schedule));
	plugin.registerEvent(plugin.app.workspace.on("active-leaf-change", schedule));
	plugin.app.workspace.onLayoutReady(schedule);
	plugin.registerInterval(window.setInterval(run, 2000));
	plugin.register(() => {
		if (timer !== undefined) window.clearTimeout(timer);
	});
}
