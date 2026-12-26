/**
 * 反向创作列表分批展示（豆包工作 2026-12-26）
 *
 * 素材库 / 去重 / 作品与模板原来一次性渲染全部卡片；
 * 收纳条目上千后会同步挂载整棵 DOM，这里把分批切片与「再看 N」文案收成纯函数。
 */

export const REVERSE_LIST_BATCH = 30

export interface ReverseVisibleSlice<T> {
	shown: T[]
	total: number
	remaining: number
	hasMore: boolean
}

/** 按当前上限切片；上限非法或小于 1 时收敛为 1。 */
export function reverseVisibleSlice<T>(items: readonly T[], visible: number): ReverseVisibleSlice<T> {
	const limit = Math.max(1, Math.floor(visible) || 1)
	const shown = items.slice(0, limit)
	const total = items.length
	return { shown, total, remaining: Math.max(0, total - shown.length), hasMore: shown.length < total }
}

/** 点一次「再看」后新的上限。 */
export function reverseNextLimit(visible: number, batch = REVERSE_LIST_BATCH): number {
	return Math.max(1, Math.floor(visible) || 1) + Math.max(1, batch)
}

/** 按钮文案：剩余多于一屏时提示本批数量，只剩最后一屏时给出准确剩余数。 */
export function reverseMoreLabel(remaining: number, unit: "块" | "组" | "篇", batch = REVERSE_LIST_BATCH): string {
	if (remaining <= 0) return ""
	return remaining > batch ? `再看 ${batch} ${unit}` : `展开其余 ${remaining} ${unit}`
}