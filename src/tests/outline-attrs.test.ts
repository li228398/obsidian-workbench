// 豆包工作 · 大纲属性 P1 sidecar 纯逻辑单测
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  attrFingerprint,
  emptyOutlineAttrs,
  getOutlineAttr,
  matchesOutlineAttr,
  normalizeAttrTitle,
  outlineAttrKey,
  parseOutlineAttrs,
  setOutlineAttr,
} from '../modules/outline/ports/03/outline-attrs.ts'

test('key and title normalize ignores score marks and heading hashes', () => {
  assert.equal(normalizeAttrTitle('## 方法（★5）'), '方法')
  assert.equal(outlineAttrKey('A.md', '## 方法（★3）', 2), 'A.md::方法::2')
  assert.equal(attrFingerprint('方法（★3）'), attrFingerprint('方法'))
})

test('setOutlineAttr merges fields and removes empty records', () => {
  let f = emptyOutlineAttrs()
  f = setOutlineAttr(f, { filePath: 'A.md', title: '方法', nth: 1, kind: '方法', status: '待办' }, 100)
  f = setOutlineAttr(f, { filePath: 'A.md', title: '方法', nth: 1, topic: '写作' }, 200)
  const rec = getOutlineAttr(f, 'A.md', '方法（★4）', 1)
  assert.equal(rec?.kind, '方法')
  assert.equal(rec?.topic, '写作')
  assert.equal(rec?.status, '待办')
  assert.equal(rec?.updatedAt, 200)
  f = setOutlineAttr(f, { filePath: 'A.md', title: '方法', nth: 1, kind: '', topic: '', status: '' })
  assert.equal(Object.keys(f.items).length, 0)
})

test('getOutlineAttr falls back to fingerprint after rename', () => {
  let f = setOutlineAttr(emptyOutlineAttrs(), { filePath: 'A.md', title: '旧名', nth: 1, kind: '观点' })
  // 同文件同标题指纹才命中；不同标题不串
  assert.equal(getOutlineAttr(f, 'A.md', '旧名（★2）', 3)?.kind, '观点')
  assert.equal(getOutlineAttr(f, 'B.md', '旧名', 1), undefined)
})

test('parseOutlineAttrs drops broken items; matchesOutlineAttr filters fields', () => {
  const raw = JSON.stringify({
    version: 1,
    items: {
      good: { filePath: 'A.md', title: '方法', nth: 1, kind: '方法', status: '进行中', updatedAt: 5 },
      bad: { title: 123 },
      empty: { filePath: 'B.md', title: '空', nth: 1 },
    },
  })
  const f = parseOutlineAttrs(raw)
  assert.equal(Object.keys(f.items).length, 1)
  const rec = getOutlineAttr(f, 'A.md', '方法', 1)
  assert.equal(matchesOutlineAttr(rec, { kind: '方法' }), true)
  assert.equal(matchesOutlineAttr(rec, { status: '已完成' }), false)
  assert.equal(matchesOutlineAttr(undefined, { any: true }), false)
  assert.equal(matchesOutlineAttr(undefined, {}), true)
})

test('parseOutlineAttrs canonicalizes arbitrary keys from disk', () => {
  const raw = JSON.stringify({
    version: 1,
    items: { 'wrong::key::9': { filePath: 'Dir/A.md', title: '## 标题（★4）', nth: 2, kind: '案例' } },
  })
  const f = parseOutlineAttrs(raw)
  const expected = outlineAttrKey('Dir/A.md', '标题', 2)
  assert.deepEqual(Object.keys(f.items), [expected])
  assert.equal(getOutlineAttr(f, 'Dir/A.md', '标题', 2)?.kind, '案例')
})