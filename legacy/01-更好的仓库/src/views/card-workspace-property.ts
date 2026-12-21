import { setIcon, type Menu } from "obsidian";
import { sortPropValues, type CardSource } from "../core/card-source";

export interface PropertySectionDeps {
	allNames: string[];
	isCollapsed: (key: string) => boolean;
	toggleCollapse: (key: string) => void;
	navIco: (parent: HTMLElement, icon: string) => HTMLElement;
	propFilter: string;
	onPropFilter: (value: string) => void;
	propAgg: () => Map<string, { vals: Map<string, number>; files: number }>;
	source: CardSource;
	pick: (src: CardSource) => void;
	attachScopeSelect: (row: HTMLElement, src: CardSource, extraMenu?: (menu: Menu) => void) => void;
	appendPropertyMenu: (menu: Menu, name: string) => void;
	attachRowMore: (main: HTMLElement, src: CardSource, extraMenu?: (menu: Menu) => void) => void;
	appendPropValueMenu: (menu: Menu, name: string, v: string) => void;
	addPropertyRow: (list: HTMLElement, names: string[]) => void;
	applyPropFilterInPlace: (list: HTMLElement) => void;
}

/** 卡片工作台导航「属性」分区：属性名筛选 + 属性/值两级树。 */
export function renderPropertyNavSection(parent: HTMLElement, d: PropertySectionDeps): void {
	const sec = parent.createDiv({ cls: "vc-cw-nav-section" });
	const head = sec.createDiv({ cls: "vc-cw-nav-row is-section" });
	const chev = head.createSpan({ cls: "vc-cw-nav-chev" });
	setIcon(chev, d.isCollapsed("property") ? "chevron-right" : "chevron-down");
	d.navIco(head, "table-properties");
	head.createSpan({ cls: "vc-cw-nav-label", text: "属性" });
	head.addEventListener("click", () => d.toggleCollapse("property"));
	if (d.isCollapsed("property")) return;

	const fwrap = sec.createDiv({ cls: "vc-cw-nav-filter" });
	const finput = fwrap.createEl("input", {
		cls: "vc-cw-nav-filter-input vc-cw-prop-filter-input",
		type: "text",
		placeholder: "筛选属性名…",
	});
	finput.value = d.propFilter;
	// 只做就地显隐，绝不重渲染，避免输入框重建丢光标
	finput.addEventListener("input", () => d.onPropFilter(finput.value));

	const list = sec.createDiv({ cls: "vc-cw-nav-tree" });
	if (d.allNames.length === 0) {
		list.createDiv({
			cls: "vc-cw-nav-empty",
			text: "还没有选择属性 —— 点下面的「添加属性」，或去 设置 › 卡片工作台 勾选",
		});
		d.addPropertyRow(list, d.allNames);
		return;
	}
	const agg = d.propAgg();
	for (const name of d.allNames) {
		const a = agg.get(name);
		const valCount = a?.vals ?? new Map<string, number>();
		const filesN = a?.files ?? 0;
		const hasKids = valCount.size > 0;
		const key = `property:${name}`;
		const nodeCollapsed = d.isCollapsed(key);
		const row = list.createDiv({ cls: "vc-cw-nav-row is-nest" });
		row.dataset.propName = name;
		const main = row.createDiv({ cls: "vc-cw-nav-main" });
		const nchev = main.createSpan({ cls: "vc-cw-nav-chev" + (hasKids ? "" : " is-empty") });
		if (hasKids) setIcon(nchev, nodeCollapsed ? "chevron-right" : "chevron-down");
		const nico = main.createSpan({ cls: "vc-cw-nav-ico" });
		setIcon(nico, "table-properties");
		const nlabel = main.createSpan({ cls: "vc-cw-nav-label", text: name });
		nlabel.setAttribute("aria-label", name);
		main.createSpan({ cls: "vc-cw-nav-count", text: String(filesN) });
		if (d.source.kind === "property" && (d.source.value ?? "") === name) row.addClass("is-active");
		row.addEventListener("click", (ev) => {
			ev.stopPropagation();
			const chevEl = (ev.target as HTMLElement).closest?.(".vc-cw-nav-chev") as HTMLElement | null;
			if (hasKids && chevEl && main.contains(chevEl)) {
				d.toggleCollapse(key);
				return;
			}
			d.pick({ kind: "property", value: name });
		});
		d.attachScopeSelect(row, { kind: "property", value: name }, (menu) => d.appendPropertyMenu(menu, name));
		d.attachRowMore(main, { kind: "property", value: name }, (menu) => d.appendPropertyMenu(menu, name));
		if (hasKids && !nodeCollapsed) {
			const kids = row.createDiv({ cls: "vc-cw-nav-children" });
			const ordered = sortPropValues([...valCount.entries()]);
			const sorted = ordered.slice(0, 40);
			for (const [v, n] of sorted) {
				const vr = kids.createDiv({ cls: "vc-cw-nav-row" });
				vr.createSpan({ cls: "vc-cw-nav-chev is-empty" });
				const vico = vr.createSpan({ cls: "vc-cw-nav-ico" });
				setIcon(vico, "dot");
				vr.createSpan({ cls: "vc-cw-nav-label", text: v || "（空值）" });
				vr.createSpan({ cls: "vc-cw-nav-count", text: String(n) });
				const src: CardSource = { kind: "property", value: `${name}=${v}` };
				if (d.source.kind === "property" && (d.source.value ?? "") === src.value) vr.addClass("is-active");
				vr.addEventListener("click", (ev) => {
					ev.stopPropagation();
					d.pick(src);
				});
				d.attachScopeSelect(vr, src, (menu) => d.appendPropValueMenu(menu, name, v));
				d.attachRowMore(vr, src, (menu) => d.appendPropValueMenu(menu, name, v));
			}
			if (ordered.length > sorted.length) {
				kids.createDiv({
					cls: "vc-cw-nav-empty",
					text: `还有 ${ordered.length - sorted.length} 个值未显示`,
				});
			}
		}
	}
	d.addPropertyRow(list, d.allNames);
	list.createDiv({ cls: "vc-cw-nav-empty vc-cw-prop-nomatch is-hidden" });
	d.applyPropFilterInPlace(list);
}