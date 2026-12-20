// 豆包工作 · 卡片工作台卡片流分片与空态
// 从 card-workspace-view.ts 拆出：只负责按批追加组头/卡片、滚动加载判定与空态 DOM。

import type { CardItem, GroupDim } from "../core/card-source";
import type { RenderEntry } from "./card-workspace-helpers";

/** 追加下一批（组头算一条），返回新的已渲染游标。 */
export function appendFlowBatch(
	flow: HTMLElement,
	list: RenderEntry[],
	dim: GroupDim,
	rendered: number,
	batch: number,
	appendCard: (item: CardItem) => HTMLElement,
): number {
	const end = Math.min(rendered + batch, list.length);
	for (let i = rendered; i < end; i++) {
		const entry = list[i];
		if (entry.group !== undefined) {
			const gh = flow.createDiv({ cls: "vc-cw-group-head" });
			// 「按来源」分组时组头加「来自」前缀，免得和普通分组维度混了
			const label = dim === "source" ? `来自 ${entry.group}` : entry.group;
			gh.createSpan({ cls: "vc-cw-group-label", text: label });
			gh.createSpan({ cls: "vc-cw-group-count", text: String(entry.groupCount ?? 0) });
		} else if (entry.item) {
			flow.appendChild(appendCard(entry.item));
		}
	}
	return end;
}

/** 卡片流空态：区分「范围里本来就没笔记」与「范围内没匹配到」（后者可一键放宽到全库）。 */
export function renderFlowEmpty(
	flow: HTMLElement,
	opts: { searchQuery: string; scope: string; scopeIsAll: boolean; onWiden: () => void },
): void {
	const empty = flow.createDiv({ cls: "vc-cw-empty" });
	if (opts.searchQuery) {
		empty.createSpan({ text: `在「${opts.scope}」内没有匹配「${opts.searchQuery}」的笔记` });
		if (!opts.scopeIsAll) {
			const widen = empty.createEl("button", { cls: "vc-cw-empty-btn" });
			widen.setText("改为全库搜索");
			widen.addEventListener("click", () => opts.onWiden());
		}
	} else {
		empty.createSpan({ text: "该范围暂无笔记" });
	}
}

/** 滚动接近底部时是否触发续批。 */
export function shouldLoadMore(flow: HTMLElement, rendered: number, total: number): boolean {
	if (rendered >= total) return false;
	return flow.scrollTop + flow.clientHeight >= flow.scrollHeight - 240;
}