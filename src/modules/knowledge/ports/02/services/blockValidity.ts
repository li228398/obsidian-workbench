/**
 * 卡片存活判定（C-2，2026-12-06）
 * ------------------------------------------------------------------
 * 之前卡片只会因为「源文件不在了」灰显（HighlightBlockCard 里一句
 * `getAbstractFileByPath`）。但更常见的一种失效是：**文件还在，块没了**——
 * 用户手动删掉 callout 头或整段正文，锚点行也一起走了，卡片却依然鲜亮。
 * 点进去才发现跳不动（C-1 才给它补上「已失联」提示）。
 *
 * 这里给出双级判定：
 *   - `no-file`   源文件不存在（原来唯一能识别的情况）
 *   - `no-anchor` 文件在，但正文里已经没有「有主锚点」——判据仍是
 *                 anchorGuard.findOwnedAnchor（严格 `> ^id` + 同层 callout 头），
 *                 与扫描判删 / 写回闸门 / 跳转定位完全一致
 *   - `ok`        正常，或无法判断时（读不到文件 → 宁可当活着，不误伤）
 *
 * 性能：按「文件 mtime」缓存文件行数组，同一文件的 N 张卡片只读一次盘；
 * 判定结果也按 `path#id#mtime` 缓存，卡片重渲染不会重复扫。文件一改 mtime 变，
 * 缓存自然失效——不引入定时器，也不用订阅事件。
 */
import { TFile, type App } from 'obsidian'
import { findOwnedAnchor } from '../core/anchorGuard'
import { swallow } from '../utils/swallow'

export type BlockValidity = 'ok' | 'no-file' | 'no-anchor'

/** 刚创建/刚改过的块给一段宽限期：避免写入与视图刷新之间的空档闪现「已脱锚」 */
const FRESH_GRACE_MS = 8000
/** 文件行缓存上限（防大库常驻内存） */
const MAX_FILES = 120
/** 判定结果缓存上限 */
const MAX_RESULTS = 2000

interface FileSnapshot {
	mtime: number
	lines: string[]
}

const fileCache = new Map<string, FileSnapshot>()
const resultCache = new Map<string, { mtime: number; value: BlockValidity }>()

function touchFile(path: string, snap: FileSnapshot): void {
	fileCache.delete(path)
	fileCache.set(path, snap)
	if (fileCache.size > MAX_FILES) {
		const oldest = fileCache.keys().next().value
		if (oldest !== undefined) fileCache.delete(oldest)
	}
}

async function readSnapshot(app: App, file: TFile): Promise<FileSnapshot | null> {
	try {
		const st = await app.vault.adapter.stat(file.path)
		const mtime = st && typeof st.mtime === 'number' ? st.mtime : 0
		const hit = fileCache.get(file.path)
		if (hit && mtime !== 0 && hit.mtime === mtime) {
			touchFile(file.path, hit) // 命中即刷新 LRU 顺序
			return hit
		}
		const content = await app.vault.cachedRead(file)
		const snap: FileSnapshot = { mtime, lines: content.split('\n') }
		touchFile(file.path, snap)
		return snap
	} catch (e) {
		swallow('services/blockValidity:read', e)
		return null
	}
}

/**
 * 判断一张卡片背后的块是否还真实存在。
 *
 * @param createdAt 块的创建时间（毫秒）；宽限期内一律当存活，避免新建块闪灰
 */
export async function checkBlockValidity(
	app: App,
	params: { filePath?: string; blockId: string; createdAt?: number },
): Promise<BlockValidity> {
	const { filePath, blockId, createdAt } = params
	if (!filePath) return 'no-file'
	const af = app.vault.getAbstractFileByPath(filePath)
	if (!(af instanceof TFile)) return 'no-file'
	// 新建 / 刚改：写入与视图刷新之间可能还没落定，此时不做锚点判定
	if (createdAt && Date.now() - createdAt < FRESH_GRACE_MS) return 'ok'

	const snap = await readSnapshot(app, af)
	if (!snap) return 'ok' // 读不到内容 → 不敢判死，保持原样

	const resultKey = `${filePath}#${blockId}`
	const cached = resultCache.get(resultKey)
	if (cached && snap.mtime !== 0 && cached.mtime === snap.mtime) return cached.value

	const value: BlockValidity = findOwnedAnchor(snap.lines, blockId) >= 0 ? 'ok' : 'no-anchor'
	resultCache.set(resultKey, { mtime: snap.mtime, value })
	if (resultCache.size > MAX_RESULTS) {
		const oldest = resultCache.keys().next().value
		if (oldest !== undefined) resultCache.delete(oldest)
	}
	return value
}

/** 仅测试用：清空两级缓存（真实使用靠 mtime 自然失效） */
export function __resetBlockValidityCache(): void {
	fileCache.clear()
	resultCache.clear()
}
