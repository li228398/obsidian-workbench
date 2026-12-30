// 豆包工作 · 卡片工作台导航外壳（标题行、全局展开/折叠/新建/定位/面板开关、导航筛选框）
// 从 card-workspace-view.ts 拆出：只装配导航顶部 chrome，分区内容仍由视图渲染。

import { setIcon } from "obsidian";
import { fmtCount } from "../ui/components";

/** 顶部全库统计栏内容：总字数 · 文件数 · 本月净变动（口径与原生文件浏览器一致）。 */
export function paintNavSummaryBar(bar: HTMLElement, words: number, files: number, monthNet: number | null): void {
	bar.empty();
	const seg = (label: string, value: string, tip: string, cls?: string) => {
		const s = bar.createSpan({ cls: "vc-cw-nav-sum-seg" });
		s.createSpan({ cls: "vc-cw-nav-sum-k", text: label });
		s.createSpan({ cls: "vc-cw-nav-sum-v" + (cls ? " " + cls : ""), text: value });
		s.setAttribute("aria-label", tip);
	};
	const sep = () => bar.createSpan({ cls: "vc-cw-nav-sum-sep", text: "·" });
	seg("总字数", fmtCount(words), "全库 Markdown 总字数");
	sep();
	seg("文件", String(files), "全库 Markdown 文件数");
	if (monthNet !== null) {
		sep();
		const text = monthNet === 0 ? "0" : `${monthNet > 0 ? "+" : "-"}${fmtCount(Math.abs(monthNet))}`;
		seg("本月", text, "本月至今净增字数（新增 − 删除）", monthNet > 0 ? "is-up" : monthNet < 0 ? "is-down" : undefined);
	}
}

export interface NavChromeHost {
	isNarrow(): boolean;
	openCreateMenu(ev: MouseEvent): void;
	expandAll(): void;
	collapseAll(): void;
	revealSelection(force: boolean): void;
	closeMobileNav(): void;
	toggleNavPane(): void;
	navFilterValue(): string;
	onNavFilter(value: string, caret: number): void;
}

/** 渲染导航顶部：标题行 + 定位/新建按钮组 + 筛选框（按名称过滤文件夹/标签树）。 */
export function renderNavChrome(host: NavChromeHost, nav: HTMLElement, mobile: boolean): void {
	const head = nav.createDiv({ cls: "vc-cw-nav-head" });
	head.createSpan({ cls: "vc-cw-nav-title", text: "卡片工作台" });
	// 全局展开 / 折叠（参考插件有整套；我们只保留这两个最常用的，放标题行右侧）
	const headAct = head.createSpan({ cls: "vc-cw-nav-headact" });
	const mkHeadBtn = (icon: string, tip: string, run: (ev: MouseEvent) => void): void => {
		const b = headAct.createSpan({ cls: "vc-cw-nav-headbtn" });
		setIcon(b, icon);
		b.setAttribute("aria-label", tip);
		b.title = tip;
		b.addEventListener("click", (ev) => {
			ev.stopPropagation();
			run(ev);
		});
	};
	// 新建入口（2026-11-05）：原来只藏在"文件夹行右键"，用户找不到 → 提到标题行
	mkHeadBtn("file-plus", "新建笔记 / 编号笔记（落在当前文件夹范围）", (ev) => host.openCreateMenu(ev));
	mkHeadBtn("chevrons-up-down", "展开全部分区与文件夹", () => host.expandAll());
	mkHeadBtn("chevrons-down-up", "折叠全部分区与文件夹", () => host.collapseAll());
	// 选中后想确认"选的东西在哪"：一键展开所在区域并滚过去
	mkHeadBtn("target", "定位到已选区域", () => host.revealSelection(true));
	// 移动端：关闭覆盖层回到卡片流（等价于工具栏「← 导航」的往返）；
	// 桌面：单面板模式开关（只显示卡片区）。
	mkHeadBtn(
		"panel-left-close",
		mobile || host.isNarrow() ? "返回卡片流" : "只显示卡片区",
		mobile ? () => host.closeMobileNav() : () => host.toggleNavPane(),
	);

	// 第 4 期：导航筛选框（按名称过滤文件夹/标签树）
	const filterWrap = nav.createDiv({ cls: "vc-cw-nav-filter" });
	const finput = filterWrap.createEl("input", {
		cls: "vc-cw-nav-filter-input",
		type: "text",
		placeholder: "搜索文件 / 筛选文件夹·标签…",
		attr: { "aria-label": "搜索文件或筛选文件夹、标签" },
	});
	finput.value = host.navFilterValue();
	finput.addEventListener("input", () =>
		host.onNavFilter(finput.value, finput.selectionStart ?? finput.value.length),
	);
	finput.addEventListener("keydown", (ev) => {
		if (ev.key !== "Escape" || ev.isComposing) return;
		if (finput.value) {
			ev.preventDefault();
			ev.stopPropagation();
			finput.value = "";
			host.onNavFilter("", 0);
		} else if (mobile) {
			ev.preventDefault();
			ev.stopPropagation();
			host.closeMobileNav();
		} else {
			finput.blur();
		}
	});
}