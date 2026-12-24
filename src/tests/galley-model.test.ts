// 豆包工作 · V5.1 Galley 连续写纯逻辑单测（范围 / 字数统计 / 哈希 / 会话记忆）
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  GALLEY_MAX_SECTIONS,
  formatClock,
  getGalleySession,
  hashText,
  localDateKey,
  nextDocWritingStat,
  nextWritingStats,
  resolveGalleyRange,
  setGalleySession,
  subtreeChapterIndices,
} from '../modules/knowledge/ports/02/components/writing-desk/longform/galley-model.ts'

function ch(i: number, depth: number, valid = true, fileExists = true, words = 10): any {
  return { index: i, depth, valid, fileExists, words, displayTitle: `章${i}`, linkTarget: `章${i}`, status: '草稿', targetWords: null }
}

test('subtreeChapterIndices：取当前章及全部子孙，遇到同级/上级停止', () => {
  const chapters = [ch(0, 0), ch(1, 1), ch(2, 2), ch(3, 1), ch(4, 0), ch(5, 1)]
  assert.deepEqual(subtreeChapterIndices(chapters, 0), [0, 1, 2, 3])
  assert.deepEqual(subtreeChapterIndices(chapters, 1), [1, 2])
  assert.deepEqual(subtreeChapterIndices(chapters, 2), [2])
  assert.deepEqual(subtreeChapterIndices(chapters, 4), [4, 5])
  assert.deepEqual(subtreeChapterIndices(chapters, 99), [])
})

test('resolveGalleyRange：去重排序、跳过非法/缺文件、保持手稿顺序', () => {
  const chapters = [ch(0, 0), ch(1, 0, false), ch(2, 0, true, false), ch(3, 0), ch(4, 0)]
  const res = resolveGalleyRange(chapters, [4, 0, 4, 1, 2, 3])
  assert.deepEqual(res.indices, [0, 3, 4])
  assert.equal(res.skipped, 2)
  assert.equal(res.omitted, 0)
  assert.equal(res.notice, '')
})

test('resolveGalleyRange：超过 20 节或约 10 万字上限截断并提示', () => {
  const many = Array.from({ length: 25 }, (_, i) => ch(i, 0))
  const res = resolveGalleyRange(many, many.map((c) => c.index))
  assert.equal(res.indices.length, GALLEY_MAX_SECTIONS)
  assert.equal(res.omitted, 5)
  assert.match(res.notice, /前 20 节/)
  const big = [ch(0, 0, true, true, 90000), ch(1, 0, true, true, 20000), ch(2, 0, true, true, 1000)]
  const res2 = resolveGalleyRange(big, [0, 1, 2])
  assert.deepEqual(res2.indices, [0, 2])
  assert.equal(res2.omitted, 1)
})

test('hashText：稳定、内容变化即变', () => {
  assert.equal(hashText('同一段文字'), hashText('同一段文字'))
  assert.notEqual(hashText('同一段文字'), hashText('同一段文字。'))
  assert.match(hashText(''), /^[0-9a-f]{8}$/)
})

test('nextWritingStats：同日累加、净减不倒退、跨日入史并重置基线', () => {
  const today = '2026-12-24'
  const a = nextWritingStats(undefined, 120, 1120, today)
  assert.equal(a.todayDate, today)
  assert.equal(a.todayWritten, 120)
  assert.equal(a.todayBaseline, 1000)
  assert.equal(a.lastTotal, 1120)
  const b = nextWritingStats(a, 80, 1200, today)
  assert.equal(b.todayWritten, 200)
  assert.equal(b.todayBaseline, 1000)
  assert.equal(b.history.length, 0)
  const c = nextWritingStats(b, -50, 1150, today)
  assert.equal(c.todayWritten, 200)
  assert.equal(c.lastTotal, 1150)
  const d = nextWritingStats(c, 30, 1180, '2026-12-25')
  assert.equal(d.todayDate, '2026-12-25')
  assert.equal(d.todayWritten, 30)
  assert.equal(d.todayBaseline, 1150)
  assert.deepEqual(d.history, [{ date: today, written: 200 }])
})

test('nextDocWritingStat：同日累计今日字数，跨日按新基线重算', () => {
  const d1 = nextDocWritingStat(undefined, 300, 100, '2026-12-24')
  assert.deepEqual(d1, { date: '2026-12-24', baseline: 200, today: 100 })
  const d2 = nextDocWritingStat(d1, 350, 50, '2026-12-24')
  assert.deepEqual(d2, { date: '2026-12-24', baseline: 200, today: 150 })
  const d3 = nextDocWritingStat(d2, 400, 50, '2026-12-25')
  assert.deepEqual(d3, { date: '2026-12-25', baseline: 350, today: 50 })
})

test('会话记忆：读写为副本，不泄漏内部引用；时间格式 HH:mm', () => {
  setGalleySession('E长文写作/示例作品', { rangeIndices: [0, 2], activeIndex: 2, scrollTop: 480, editIndex: null })
  const hit = getGalleySession('E长文写作/示例作品')
  assert.deepEqual(hit, { rangeIndices: [0, 2], activeIndex: 2, scrollTop: 480, editIndex: null })
  hit!.rangeIndices!.push(99)
  assert.deepEqual(getGalleySession('E长文写作/示例作品')?.rangeIndices, [0, 2])
  setGalleySession('E长文写作/示例作品', { activeIndex: 0 })
  assert.equal(getGalleySession('E长文写作/示例作品')?.rangeIndices?.[1], 2)
  assert.match(formatClock(new Date(2026, 11, 24, 8, 5).getTime()), /^0?8:05$/)
  assert.match(localDateKey(new Date(2026, 11, 24, 8, 5).getTime()), /^2026-12-24$/)
})