import { setIcon } from "obsidian";
import type { HeaderButtonSpec } from "./header-card";

/**
 * 大纲侧「全局展开 / 折叠」的统一出口（2026-12-03 定稿）。
 *
 * 与仓库侧 `ui/expand-collapse.ts` 同一口径，原因见那边的注释：
 * 一颗"随状态变脸"的按钮会让用户猜不到点下去做什么（用户原话：点展开也能折叠、不符合图标含义）。
 *
 * 规矩：
 * 1. 两颗，图标固定 —— 向外箭头 `chevrons-up-down` 恒为展开，向内 `chevrons-down-up` 恒为折叠；
 * 2. 状态已经到位的那颗置灰禁用（`disabled`），不隐藏、不改语义；
 * 3. 每颗都必须有 title / aria-label（手机没有 hover）。
 *
 * 两种用法：
 * - 头部卡（`.hd-hcard`）→ `expandCollapseButtons(spec)`，spread 进 `buttons: [...]`；
 * - 自建工具条（字数 / 书籍大纲）→ `appendExpandCollapseButtons(parent, spec, cls)`，直接插两颗按钮。
 */
export interface ExpandCollapseSpec {
	/** 还有可展开的项吗；`false` = 「展开全部」置灰。不传视为可展开。 */
	canExpand?: boolean;
	/** 还有可折叠的项吗；`false` = 「折叠全部」置灰。不传视为可折叠。 */
	canCollapse?: boolean;
	onExpand: () => void;
	onCollapse: () => void;
	expandTitle?: string;
	collapseTitle?: string;
}

const ICON_EXPAND = "chevrons-up-down";
const ICON_COLLAPSE = "chevrons-down-up";

/** 头部卡版本：返回两个 `HeaderButtonSpec`。 */
export function expandCollapseButtons(spec: ExpandCollapseSpec): HeaderButtonSpec[] {
	return [
		{
			icon: ICON_EXPAND,
			title: spec.expandTitle ?? "展开全部",
			disabled: spec.canExpand === false,
			onClick: spec.onExpand,
		},
		{
			icon: ICON_COLLAPSE,
			title: spec.collapseTitle ?? "折叠全部",
			disabled: spec.canCollapse === false,
			onClick: spec.onCollapse,
		},
	];
}

/** 自建工具条版本：直接在 parent 里插两颗图标按钮，返回按钮引用（便于后续原地更新禁用态）。 */
export function appendExpandCollapseButtons(
	parent: HTMLElement,
	spec: ExpandCollapseSpec,
	cls = "hd-hbtn"
): HTMLButtonElement[] {
	const mk = (
		icon: string,
		title: string,
		disabled: boolean,
		onClick: () => void
	): HTMLButtonElement => {
		const btn = parent.createEl("button", { cls });
		btn.title = title;
		btn.setAttribute("aria-label", title);
		if (disabled) {
			btn.disabled = true;
			btn.addClass("is-disabled");
		}
		const ico = btn.createSpan({ cls: "hd-hbtn-ico" });
		setIcon(ico, icon);
		btn.addEventListener("click", onClick);
		return btn;
	};
	return [
		mk(ICON_EXPAND, spec.expandTitle ?? "展开全部", spec.canExpand === false, spec.onExpand),
		mk(ICON_COLLAPSE, spec.collapseTitle ?? "折叠全部", spec.canCollapse === false, spec.onCollapse),
	];
}
