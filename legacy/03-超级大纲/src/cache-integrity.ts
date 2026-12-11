/**
 * 索引缓存的「饥饿」判定（2026-10-24 数据事故的防线；纯函数，可单测）。
 * ------------------------------------------------------------------
 * 事故回放：一次全量重建进行到一半时缓存被保存（保存方不知道重建在飞），
 * 磁盘缓存只剩 62/605 个文件。这份缓存**版本对、指纹对、JSON 合法**，
 * 启动时的唯一健全性检查（「条目数是否为 0」）也拦不住 → 被当完好缓存加载，
 * 之后重复检测静遗漏 92% 的标题，用户症状是「明明重复却不显示」。
 *
 * 结论：**合法但残缺的缓存比损坏的更危险**（损坏会抛错进而重建，残缺不会）。
 * 因此加载时多一道口径——缓存覆盖的文件数是否对得起「本应有条目的文件数」。
 *
 * 为什么用「有标题的候选文件数」而不是全部 md 数做分母：
 *   无标题的纯文本笔记、标题全被过滤掉的笔记，本就不进索引；
 *   用全部 md 数会把这类正常仓库误判成饥饿（每次启动都重建一次）。
 */

/** 覆盖文件数低于候选数的这个比例 → 判饥饿（拒绝加载，走全量重建）。
 *  取 0.5 是保守值：真实事故是 62/550 ≈ 11%，而正常仓库过滤后仍在 0.8 以上。 */
export const CACHE_STARVATION_RATIO = 0.5;

/**
 * @param indexedFileCount   缓存实际覆盖的文件数（序列化里 stringPool 的长度）
 * @param candidateFileCount 本应进索引的文件数（有标题、未被忽略、非收藏备份的 md）
 */
export function isStarvedCache(indexedFileCount: number, candidateFileCount: number): boolean {
	if (!Number.isFinite(indexedFileCount) || !Number.isFinite(candidateFileCount)) return false;
	if (indexedFileCount < 0 || candidateFileCount <= 0) return false;
	return indexedFileCount < candidateFileCount * CACHE_STARVATION_RATIO;
}
