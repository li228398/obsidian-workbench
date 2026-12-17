// 原生命令面板视图入口（P4-2 · 2026-12-17）
// 口径：导航表（nav.ts）里每个已注册视图生成一条「视图导航：<名称>（<模块>/<分组> · 通用入口）」命令，
// 让用户在 Obsidian 原生命令面板直接搜视图名即可打开（不需要先记住双栏导航弹窗的快捷键）。
// 名称刻意与各视图专属命令区分，搜「反向创作」时第一条是专属入口，兜底项明确标为通用入口。
// 纯函数返回规格，由 main.ts 统一 addCommand；导航表增删视图时命令自动跟随，不另维护第二份清单。
import { NAV, type NavModule } from "./nav.ts";

export interface NavCommandSpec {
	readonly id: string;
	readonly name: string;
	readonly viewId: string;
}

export function buildNavCommandSpecs(
	nav: readonly NavModule[] = NAV,
	hasView: (id: string) => boolean = () => true,
): NavCommandSpec[] {
	const out: NavCommandSpec[] = [];
	const seen = new Set<string>();
	for (const mod of nav) {
		for (const group of mod.groups) {
			for (const view of group.views) {
				if (!hasView(view.id)) continue;
				const id = `workbench-goto-${view.id}`;
				if (seen.has(id)) continue;
				seen.add(id);
				out.push({
					id,
					viewId: view.id,
					name: `视图导航：${view.label}（${mod.label}/${group.label} · 通用入口）`,
				});
			}
		}
	}
	return out;
}