import { describe, it, expect, beforeEach } from '@jest/globals'
import { TFile } from 'obsidian'
import { checkBlockValidity, __resetBlockValidityCache } from '../../src/services/blockValidity'

/**
 * C-2（2026-12-06）：卡片「已脱锚」判定。
 *
 * 旧逻辑只看源文件在不在（getAbstractFileByPath）；文件还在但块被删掉的卡片
 * 依旧鲜亮，点进去才发现跳不动。这里锁死双级判定的边界：
 * 文件没了 = no-file，文件在但没「有主锚点」= no-anchor，读不到内容不判死。
 */

interface FakeFile { path: string; content: string; mtime: number }

function makeApp(files: FakeFile[], opts: { readThrows?: boolean } = {}) {
	const tf = (f: FakeFile) => {
		const t: any = new TFile()
		t.path = f.path
		t.extension = 'md'
		return t
	}
	const byPath = new Map(files.map((f) => [f.path, f]))
	return {
		vault: {
			getAbstractFileByPath: (p: string) => {
				const f = byPath.get(p)
				return f ? tf(f) : null
			},
			adapter: {
				stat: async (p: string) => {
					const f = byPath.get(p)
					if (!f) throw new Error('not found: ' + p)
					return { mtime: f.mtime, size: f.content.length, ctime: 0 }
				},
			},
			cachedRead: async (t: any) => {
				if (opts.readThrows) throw new Error('read failed')
				const f = byPath.get(t.path)
				if (!f) throw new Error('not found: ' + t.path)
				return f.content
			},
		},
	} as any
}

const doc = (...lines: string[]) => lines.join('\n')

describe('checkBlockValidity', () => {
	beforeEach(() => __resetBlockValidityCache())

	it('源文件不存在 → no-file', async () => {
		const app = makeApp([])
		expect(await checkBlockValidity(app, { filePath: 'gone.md', blockId: 'hl-a' })).toBe('no-file')
	})

	it('没有 filePath → no-file', async () => {
		const app = makeApp([])
		expect(await checkBlockValidity(app, { blockId: 'hl-a' })).toBe('no-file')
	})

	it('callout 头 + 锚点都在 → ok', async () => {
		const app = makeApp([{ path: 'a.md', content: doc('> [!highlight-a] 标题', '> 正文', '> ^hl-a'), mtime: 1 }])
		expect(await checkBlockValidity(app, { filePath: 'a.md', blockId: 'hl-a', createdAt: 1 })).toBe('ok')
	})

	it('文件在、callout 头被删只剩锚点（幽灵块）→ no-anchor', async () => {
		const app = makeApp([{ path: 'a.md', content: doc('> [!highlight-a] 标题', '> 正文', '> ^hl-a', '', '> ^hl-b'), mtime: 1 }])
		expect(await checkBlockValidity(app, { filePath: 'a.md', blockId: 'hl-b', createdAt: 1 })).toBe('no-anchor')
	})

	it('整段被删（没有任何锚点）→ no-anchor', async () => {
		const app = makeApp([{ path: 'a.md', content: doc('# 只剩标题'), mtime: 1 }])
		expect(await checkBlockValidity(app, { filePath: 'a.md', blockId: 'hl-a', createdAt: 1 })).toBe('no-anchor')
	})

	it('新建块宽限期内 → ok（不让刚创建的卡闪灰）', async () => {
		const app = makeApp([{ path: 'a.md', content: doc('# 还没写进去'), mtime: 1 }])
		expect(await checkBlockValidity(app, { filePath: 'a.md', blockId: 'hl-new', createdAt: Date.now() })).toBe('ok')
	})

	it('读不到文件内容 → ok（不敢判死，保持原样）', async () => {
		const app = makeApp([{ path: 'a.md', content: '', mtime: 1 }], { readThrows: true })
		expect(await checkBlockValidity(app, { filePath: 'a.md', blockId: 'hl-a', createdAt: 1 })).toBe('ok')
	})

	it('mtime 未变时命中缓存：同一文件 N 张卡只读一次', async () => {
		let reads = 0
		const app = makeApp([{ path: 'a.md', content: doc('> [!highlight-a] A', '> ^hl-a', '', '> [!highlight-b] B', '> ^hl-b'), mtime: 7 }])
		const rawRead = app.vault.cachedRead
		app.vault.cachedRead = async (t: any) => { reads++; return rawRead(t) }
		expect(await checkBlockValidity(app, { filePath: 'a.md', blockId: 'hl-a', createdAt: 1 })).toBe('ok')
		expect(await checkBlockValidity(app, { filePath: 'a.md', blockId: 'hl-b', createdAt: 1 })).toBe('ok')
		expect(reads).toBe(1)
	})

	it('文件改过（mtime 变）后重新判定：删掉块 → 从 ok 变 no-anchor', async () => {
		const files = [{ path: 'a.md', content: doc('> [!highlight-a] A', '> ^hl-a'), mtime: 1 }]
		const app = makeApp(files)
		expect(await checkBlockValidity(app, { filePath: 'a.md', blockId: 'hl-a', createdAt: 1 })).toBe('ok')
		files[0].content = doc('# 删掉了')
		files[0].mtime = 2
		expect(await checkBlockValidity(app, { filePath: 'a.md', blockId: 'hl-a', createdAt: 1 })).toBe('no-anchor')
	})
})
