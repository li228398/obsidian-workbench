import test from 'node:test'
import assert from 'node:assert/strict'
import {
  findRenameSuspects,
  renameKey,
  type RenameCandidateInput,
} from '../modules/outline/ports/03/duplicate-heading-mark-core.ts'

const H = (line: number, text: string, level = 2): RenameCandidateInput => ({ line, text, level })

test('renameKey: 去序号前缀 / 标点 / 空白并小写', () => {
  assert.equal(renameKey('  一、台地的形成 '), '台地的形成')
  assert.equal(renameKey('01. 台地 的 形成'), '台地的形成')
  assert.equal(renameKey('US Federalism'), 'usfederalism')
  assert.equal(renameKey('「重复」标题'), '重复标题')
})

test('疑似更名：加长版标题（旧标题没删干净）两行都要报', () => {
  const res = findRenameSuspects([
    H(3, '台地的形成'),
    H(9, '台地的形成条件'),
    H(20, '水系考'),
  ])
  const lines = res.map((r) => r.line).sort((a, b) => a - b)
  assert.deepEqual(lines, [3, 9])
  const short = res.find((r) => r.line === 3)!
  assert.equal(short.relation, 'extend')
  assert.equal(short.counterpart, '台地的形成条件')
  assert.equal(short.delta, 2)
})

test('疑似更名：只差一两个字（near）也算，且取最像的那个对照', () => {
  const res = findRenameSuspects([
    H(1, '美国联邦制度'),
    H(5, '美国联邦制'),
    H(8, '美国联邦制度比较'),
  ])
  const hit = res.find((r) => r.line === 1)!
  assert.ok(hit)
  // 与「美国联邦制」差 1 字、与「美国联邦制度比较」差 2 字 → 取最近的
  assert.equal(hit.counterpart, '美国联邦制')
})

test('完全相同不算更名（那是「重复」，另有标记）', () => {
  const res = findRenameSuspects([H(1, '参考文献'), H(9, '参考文献'), H(12, '一、参考文献')])
  assert.deepEqual(res, [])
})

test('层级上限与噪音下限：太长/太短/差太多的都不报', () => {
  // 相差 7 字 → 超出 extend 上限
  assert.deepEqual(findRenameSuspects([H(1, '台地'), H(3, '台地的形成与古城分布')]), [])
  // 两个 3~4 字标题只差 1 字 → 不达 near 的「双方 ≥5 字」
  assert.deepEqual(findRenameSuspects([H(1, '水系考'), H(3, '水系记')]), [])
  // 层级超限不参与
  const res = findRenameSuspects([H(1, '台地的形成', 6), H(3, '台地的形成条件', 6)], { maxLevel: 3 })
  assert.deepEqual(res, [])
})

test('maxPairs 生效，避免大文档满屏', () => {
  const items: RenameCandidateInput[] = []
  for (let i = 0; i < 40; i++) {
    items.push(H(i * 2, `第${i}章 地貌`))
    items.push(H(i * 2 + 1, `第${i}章 地貌特征`))
  }
  const res = findRenameSuspects(items, { maxPairs: 5 })
  assert.equal(res.length, 5)
})

test('空 / 单标题 / 全空文本都不炸', () => {
  assert.deepEqual(findRenameSuspects([]), [])
  assert.deepEqual(findRenameSuspects([H(1, '只有一个')]), [])
  assert.deepEqual(findRenameSuspects([H(1, '   '), H(2, '  ')]), [])
})