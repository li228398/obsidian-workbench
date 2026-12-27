// 豆包工作 · 复盘模态纯逻辑单测
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildRetroSummary,
  formatRetroCardText,
  formatRetroMarkdown,
  normalizeRetroTag,
  weekStartOf,
} from '../modules/changelog/ports/01/core/retro-model.ts'

test('weekStartOf returns Monday 00:00 local time', () => {
  const thu = new Date(2026, 11, 24, 15, 30).getTime() // 2026-12-24 周四
  const start = new Date(weekStartOf(thu))
  assert.equal(start.getDay(), 1)
  assert.equal(start.getHours(), 0)
  assert.equal(start.getDate(), 21)
})

test('normalizeRetroTag strips hashes and whitespace', () => {
  assert.equal(normalizeRetroTag(' #阅读 '), '阅读')
  assert.equal(normalizeRetroTag('##'), '')
})

test('buildRetroSummary aggregates in-range files, tags and recent order', () => {
  const now = new Date(2026, 11, 24, 12, 0).getTime()
  const inWeek = new Date(2026, 11, 23, 9, 0).getTime()
  const lastWeek = new Date(2026, 11, 10, 9, 0).getTime()
  const s = buildRetroSummary(
    [
      { path: 'A.md', mtime: inWeek, tags: ['阅读', '#方法'], headings: 3 },
      { path: 'B.md', mtime: now, tags: ['阅读'], headings: 2 },
      { path: 'Old.md', mtime: lastWeek, tags: ['阅读'], headings: 9 },
    ],
    now
  )
  assert.equal(s.changedCount, 2)
  assert.equal(s.headings, 5)
  assert.deepEqual(s.topTags[0], { name: '阅读', count: 2 })
  assert.equal(s.recent[0].path, 'B.md')
  assert.equal(s.totalFiles, 3)
})

test('buildRetroSummary sums task counts in range and markdown reports them', () => {
  const now = new Date(2026, 11, 24, 12, 0).getTime()
  const s = buildRetroSummary(
    [
      { path: 'A.md', mtime: now, tags: [], headings: 0, doneTasks: 3, openTasks: 2 },
      { path: 'B.md', mtime: now, tags: [], headings: 0, doneTasks: 1, openTasks: 4 },
    ],
    now
  )
  assert.equal(s.doneTasks, 4)
  assert.equal(s.openTasks, 6)
  assert.match(formatRetroMarkdown(s), /已完成 4 条 \/ 未完成 6 条/)
})

test('formatRetroMarkdown contains period, tags and recent file', () => {
  const now = new Date(2026, 11, 24, 12, 0).getTime()
  const s = buildRetroSummary([{ path: '笔记/A.md', mtime: now, tags: ['方法'], headings: 1 }], now)
  const md = formatRetroMarkdown(s)
  assert.match(md, /本周复盘/)
  assert.match(md, /#方法\(1\)/)
  assert.match(md, /\[\[笔记\/A\]\]/)
})

test('formatRetroCardText packs week stats, tags and recent names for sharing', () => {
  const now = new Date(2026, 11, 24, 12, 0).getTime()
  const s = buildRetroSummary(
    [
      { path: '笔记/A.md', mtime: now, tags: ['方法'], headings: 2, doneTasks: 2, openTasks: 1 },
      { path: '笔记/B.md', mtime: now - 1000, tags: ['方法'], headings: 1 },
    ],
    now
  )
  const text = formatRetroCardText(s, 6)
  assert.match(text, /本周复盘/)
  assert.match(text, /改动 2 篇 · 标题 3 个 · 任务 2\/3/)
  assert.match(text, /近 7 天摘录 6 条/)
  assert.match(text, /#方法 ×2/)
  assert.match(text, /最近改动：A · B/)
})