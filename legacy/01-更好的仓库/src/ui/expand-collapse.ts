// 全局「展开全部 / 折叠全部」的**固定语义**按钮对（2026-12-03 用户裁决）。
//
// 背景：以前为了省空间把两颗收敛成一颗，靠"当前状态"决定点下去是展开还是折叠 ——
// 用户实测反馈「点展开也能折叠，不符合图标含义」「有时候点了没反应」。
// 一颗按钮两种语义，用户永远猜不到点下去会发生什么，图标也就失去意义。
//
// 现在的规矩（三插件统一）：
//   1. **两颗独立**，图标/文案/动作永远固定：向外箭头=展开，向内箭头=折叠；
//   2. 当前没意义的那一颗**置灰禁用**（`disabled`），而不是换语义或者静默无反应；
//   3. 两颗都必须带 title（手机没有 hover，纯图标靠 aria-label 说明）。
//
// 视图只需提供「现在能不能展开 / 能不能折叠」两个布尔，不要自己写图标与条件。

import { setIcon } from "obsidian";
import { ICON_COLLAPSE_ALL, ICON_EXPAND_ALL } from "./icon-button";
import type { ViewHeaderButtonSpec } from "./view-header";

export interface ExpandCollapseSpec {
	/** 现在有折叠项可展开吗（全展开时为 false → 「展开全部」置灰）。 */
	canExpand: boolean;
	/** 现在有展开项可折叠吗（全折叠时为 false → 「折叠全部」置灰）。 */
	canCollapse: boolean;
	onExpand: () => void;
	onCollapse: () => void;
	/** 悬停说明，可各自覆盖（例如「展开到值级，不展开文件」）。 */
	expandTitle?: string;
	collapseTitle?: string;
	/** data-* 前缀，默认 `expand-collapse`；测试用它定位。 */
	datasetKey?: string;
}

/** 生成一对固定语义的头部图标按钮（直接 spread 进 `buttons: [...]`）。 */
export function expandCollapseButtons(spec: ExpandCollapseSpec): ViewHeaderButtonSpec[] {
	const key = spec.datasetKey ?? "expand-collapse";
	return [
		{
			icon: ICON_EXPAND_ALL,
			title: spec.expandTitle ?? "展开全部",
			disabled: !spec.canExpand,
			dataset: { vcHead: `${key}-expand` },
			onClick: spec.onExpand,
		},
		{
			icon: ICON_COLLAPSE_ALL,
			title: spec.collapseTitle ?? "折叠全部",
			disabled: !spec.canCollapse,
			dataset: { vcHead: `${key}-collapse` },
			onClick: spec.onCollapse,
		},
	];
}

/** 2026-12-22：列表区上沿轻量工具条上的动作（复用固定语义展开/折叠图标）。 */
export interface ListBarAction {
	icon: string;
	title: string;
	disabled?: boolean;
	dataset?: Record<string, string>;
	onClick: () => void;
}

/** 固定语义展开/折叠 → 列表条动作（和卡头版共用同一份语义与 data 键）。 */
export function expandCollapseActions(spec: ExpandCollapseSpec): ListBarAction[] {
	const key = spec.datasetKey ?? "expand-collapse";
	return [
		{
			icon: ICON_EXPAND_ALL,
			title: spec.expandTitle ?? "展开全部",
			disabled: !spec.canExpand,
			dataset: { vcHead: `${key}-expand` },
			onClick: spec.onExpand,
		},
		{
			icon: ICON_COLLAPSE_ALL,
			title: spec.collapseTitle ?? "折叠全部",
			disabled: !spec.canCollapse,
			dataset: { vcHead: `${key}-collapse` },
			onClick: spec.onCollapse,
		},
	];
}

/**
 * 列表上方常驻轻量工具条（2026-12-22 豆包工作）：
 * 全局展开/折叠等纯图标动作固定在列表每一屏都看得见的位置，不随头部卡收起而消失，
 * 也不藏进 ⋯ 菜单；按钮触控 32/36（移动端），带 aria-label/title。
 */
export function buildListBar(
	host: HTMLElement,
	spec: {
		label?: string;
		actions: ListBarAction[];
		cls?: string;
		/** 传入后在条上渲染「聚焦列表 / 展开非列表区」文字钮（镜像入口，一键收纳非列表区）。 */
		focus?: { focused: boolean; onToggle: () => void };
	},
): HTMLElement {
	const bar = host.createDiv({ cls: `vc-listbar${spec.cls ? ` ${spec.cls}` : ""}` });
	const label = bar.createDiv({ cls: "vc-listbar-label" });
	if (spec.label) label.setText(spec.label);
	bar.createDiv({ cls: "vc-listbar-fill" });
	const actions = bar.createDiv({ cls: "vc-listbar-actions" });
	if (spec.focus) {
		const fbtn = actions.createEl("button", {
			cls: "vc-listbar-textbtn",
			attr: {
				type: "button",
				"aria-expanded": String(!spec.focus.focused),
				title: spec.focus.focused ? "展开头部与非列表工具" : "只看列表：收起头部与非列表工具",
			},
		});
		const fico = fbtn.createSpan({ cls: "vc-listbar-ico" });
		setIcon(fico, spec.focus.focused ? "chevron-up" : "chevron-down");
		fbtn.createSpan({ text: spec.focus.focused ? "展开非列表区" : "聚焦列表" });
		fbtn.addEventListener("click", spec.focus.onToggle);
	}
	for (const a of spec.actions) {
		const btn = actions.createEl("button", {
			cls: "vc-listbar-iconbtn",
			attr: { type: "button", "aria-label": a.title, title: a.title },
		});
		if (a.disabled) btn.disabled = true;
		setIcon(btn, a.icon);
		if (a.dataset) {
			for (const [k, v] of Object.entries(a.dataset)) btn.dataset[k] = v;
		}
		btn.addEventListener("click", a.onClick);
	}
	return bar;
}
