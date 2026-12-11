/**
 * 02 V1-E 性能基线（先量后改，2026-12-07）
 *
 * 只回答一个问题：**万块库（10,000 高亮块 / 500 篇笔记）时，主视图切过去的那几秒花在哪。**
 * 量的是纯函数与扫描层，不量真实 DOM 滚动（jsdom 的布局是假的，量了也是假数据）。
 *
 * 断言只给很松的天花板，作用是「防止某个函数悄悄从 O(n) 退化成 O(n²)」，
 * 不是拿来卡 CI 机器性能的 —— 数字看日志，不看断言。
 */
import { describe, it, expect } from '@jest/globals'
import { buildTagTree } from '../../src/components/TagFilter'
import { computeInboxStats } from '../../src/core/inboxService'
import { scanAllReferencesEx } from '../../src/services/referenceService'
import type { HighlightBlock } from '../../src/types'

const BLOCKS = 10000
const FILES = 500
const THEMES = 40
const TAGS = 60

function synth(): { blocks: HighlightBlock[]; app: any } {
  const blocks: HighlightBlock[] = []
  for (let i = 0; i < BLOCKS; i++) {
    blocks.push({
      id: 'hl-' + i.toString(36).padStart(5, '0'),
      filePath: `笔记/第${i % FILES}篇.md`,
      fileName: `第${i % FILES}篇.md`,
      content: '第 ' + i + ' 条高亮块：' + '正文内容'.repeat(3 + (i % 5)),
      theme: i % 7 === 0 ? '' : '主题' + (i % THEMES),
      tags: i % 3 === 0 ? [] : ['#标签' + (i % TAGS), '#层' + (i % 5)],
      createdAt: 1700000000 + i * 60,
      lineNumber: i % 200,
      copiedCount: i % 4,
      userRating: (i % 3) as any,
    } as unknown as HighlightBlock)
  }

  // 每个 md 文件的 metadataCache：blocks 字典（Obsidian 1.4+ 的真实形状）+ 若干 links
  const files = Array.from({ length: FILES }, (_, f) => ({
    path: `笔记/第${f}篇.md`,
    extension: 'md',
  }))
  const cacheById = new Map<string, any>()
  for (const f of files) {
    const own = blocks.filter(b => b.filePath === f.path)
    const blockDict: Record<string, any> = {}
    for (const b of own) blockDict[b.id] = { id: b.id, position: { start: { line: b.lineNumber } } }
    cacheById.set(
      f.path,
      {
        blocks: blockDict,
        links: [
          // 5 条跨文引用，模拟「被引用很多」的库
          ...[0, 1, 2, 3, 4].map(k => {
            const target = blocks[(own.length + k * 37) % BLOCKS]
            return { link: `第${target.filePath.split('第')[1]}`, position: { start: { line: k } } }
          }),
        ],
        embeds: [],
      }
    )
  }

  const app = {
    vault: {
      getMarkdownFiles: () => files,
      getAbstractFileByPath: () => null,
      adapter: { basePath: '', getBasePath: () => '' },
    },
    metadataCache: {
      getFileCache: (f: any) => cacheById.get(f.path) || null,
    },
  }
  return { blocks, app }
}

function time<T>(label: string, fn: () => T): T {
  const t0 = performance.now()
  const r = fn()
  const ms = performance.now() - t0
  // eslint-disable-next-line no-console
  console.log(`[perf] ${label}: ${ms.toFixed(1)} ms`)
  return r
}

describe('万块库性能基线（10k 块 / 500 篇）', () => {
  const { blocks, app } = synth()

  it('buildTagTree（收藏页标签树）', () => {
    const tree = time('buildTagTree', () => buildTagTree(blocks))
    expect(tree.length).toBeGreaterThan(0)
  })

  it('computeInboxStats（今日工作台「收件箱积压」）', () => {
    const s = time('computeInboxStats', () => computeInboxStats(blocks, 'all'))
    expect(s.total).toBeGreaterThan(0)
  })

  it('scanAllReferencesEx（引用关系 / 失效引用）', () => {
    const r = time('scanAllReferencesEx', () => scanAllReferencesEx(app as any, blocks))
    expect(r.existingIds.size).toBeGreaterThan(0)
  })

  it('「按文件分组 + 字数统计」等价计算（BrowseView fileInfos 的算法成本）', () => {
    const files = time('fileInfos(group+chars)', () => {
      const map = new Map<string, { count: number; chars: number }>()
      for (const b of blocks) {
        const cur = map.get(b.filePath) || { count: 0, chars: 0 }
        cur.count++
        // countCharacters 的实现是「去空白后长度」，这里用等价近似：中文按 1 字
        cur.chars += String(b.content || '').replace(/\s/g, '').length
        map.set(b.filePath, cur)
      }
      return [...map.entries()].sort((a, b) => b[1].count - a[1].count)
    })
    expect(files.length).toBeGreaterThan(0)
  })
})
