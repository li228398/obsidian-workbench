/**
 * 小镇居民「全部居民」长列表分批展示（豆包工作 2026-12-26）
 *
 * 2500+ 高亮块时一次性挂载全部居民卡片会同步卡死主线程；
 * 这里把「当前显示多少位 / 点一次再看多少位」收成纯函数，便于单测约束。
 */

export const RESIDENT_BATCH_SIZE = 24

/** 当前应渲染的居民数量：首批 pageSize，之后每批追加 RESIDENT_BATCH_SIZE。 */
export function residentVisibleCount(pageSize: number, extraCount: number, total: number): number {
  const base = Math.max(1, Math.floor(pageSize) || 1)
  const extra = Math.max(0, Math.floor(extraCount) || 0)
  return Math.max(0, Math.min(total, base + extra))
}

/** 点击展开后的附加数量；若已全部显示则返回 0（用于收起）。 */
export function nextResidentExtraCount(
  extraCount: number,
  shownCount: number,
  total: number,
  batchSize = RESIDENT_BATCH_SIZE
): number {
  if (shownCount >= total) return 0
  return Math.max(0, extraCount) + Math.max(1, batchSize)
}

/** 展开按钮文案：还有多批时提示本批数量，只剩最后一批时提示准确剩余数。 */
export function residentMoreLabel(rest: number, batchSize = RESIDENT_BATCH_SIZE): string {
  if (rest <= 0) return ''
  return rest > batchSize ? `再看 ${batchSize} 位居民` : `展开其余 ${rest} 位居民`
}