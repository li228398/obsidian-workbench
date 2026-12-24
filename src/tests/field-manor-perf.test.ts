// 豆包工作 · 小镇居民 2000+ 块数据层压测（合成数据，防止核心派生逻辑退化为 O(n²)）
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { blockTags, computeMoodScore, computeSnowball, pickTillCard } from '../modules/knowledge/ports/02/components/field-manor/model.ts'

test('2500 块派生：标签 / 推土 / 雪球 / 状态信号在预算内完成', () => {
  const N = 2500
  const blocks = Array.from({ length: N }, (_, i) => ({
    id: `hl-${i}`,
    content: `第 ${i} 块内容，围绕制度与比较展开，用于压力测试。`,
    tags: i % 3 === 0 ? ['#计划引用', '#制度'] : i % 3 === 1 ? ['#待整理'] : [],
    createdAt: 1700000000000 + i * 1000,
    properties: { theme: i % 5 === 0 ? '制度' : '笔记' },
  })) as any[]
  const valMap = new Map<string, number>(blocks.map((b, i) => [b.id, (i % 10) + 1]))
  const citeMap: Record<string, { back: string[]; out: string[] }> = {}
  for (let i = 0; i < N; i++) {
    const back = [i - 1, i - 7, i - 23].filter((x) => x >= 0).map((x) => `hl-${x}`)
    const out = [i + 1, i + 7, i + 23].filter((x) => x < N).map((x) => `hl-${x}`)
    citeMap[`hl-${i}`] = { back, out }
  }
  const sets = {
    releasedSet: new Set<string>(),
    usedSet: new Set<string>(['hl-1', 'hl-2']),
    landedSet: new Set<string>(['hl-3']),
    ripeSet: new Set<string>(blocks.filter((_, i) => i % 4 === 0).map((b) => b.id)),
    pastureSet: new Set<string>(blocks.filter((_, i) => i % 5 === 0).map((b) => b.id)),
    curatedSet: new Set<string>(blocks.filter((_, i) => i % 6 === 0).map((b) => b.id)),
    skippedSet: new Set<string>(),
    newSet: new Set<string>(blocks.filter((_, i) => i % 9 === 0).map((b) => b.id)),
    reviewedSet: new Set<string>(),
    workshopSet: new Set<string>(),
  }
  const t0 = performance.now()
  let tagCount = 0
  for (const b of blocks) tagCount += blockTags(b).length
  const mood = computeMoodScore(Array.from({ length: 365 }, (_, i) => ({ date: `2026-01-${String((i % 28) + 1).padStart(2, '0')}`, mood: i % 2 ? 'happy' : 'peaceful' })))
  const snow = computeSnowball(valMap, citeMap)
  let active = 0
  for (const b of blocks) {
    if (sets.pastureSet.has(b.id) || sets.ripeSet.has(b.id) || sets.newSet.has(b.id)) active += 1
  }
  const till = pickTillCard(blocks, { pastureIds: [...sets.pastureSet], skippedIds: [], curatedIds: [...sets.curatedSet] } as any)
  const elapsed = performance.now() - t0
  assert.equal(tagCount, blocks.filter((b) => b.tags.length > 0).length * 1 + blocks.filter((b) => b.tags.length > 1).length * 1)
  assert.ok(mood > 0 && mood <= 100)
  assert.equal(snow.length, N)
  assert.ok(snow[0].snowball >= snow[N - 1].snowball)
  assert.ok(active > 0)
  assert.ok(till === null || typeof till.id === 'string')
  // 预算给足 CI 抖动余量；超时说明派生逻辑出现异常放大
  const budget = process.env.CI ? 4000 : 2500
  assert.ok(elapsed < budget, `2500 块派生耗时 ${elapsed.toFixed(1)}ms 超出预算 ${budget}ms`)
})