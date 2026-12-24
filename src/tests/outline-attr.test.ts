// 豆包工作 · 大纲属性 P0 纯逻辑单测
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  isHeadingLine,
  locateHeadingLine,
  readOutlineAttr,
  replaceHeadingLine,
  setScoreLine,
  toggleIrrelevantLine,
} from '../modules/outline/ports/03/outline-attr-model.ts'

test('readOutlineAttr parses score / irrelevant / clean title', () => {
  assert.deepEqual(readOutlineAttr('方法（★5）'), { title: '方法', score: 5, irrelevant: false })
  assert.deepEqual(readOutlineAttr('附录（★×）'), { title: '附录', score: null, irrelevant: true })
  assert.deepEqual(readOutlineAttr('方法 (x)'), { title: '方法 (x)', score: null, irrelevant: false })
})

test('toggleIrrelevantLine toggles ★× without losing title', () => {
  assert.equal(toggleIrrelevantLine('附录'), '附录（★×）')
  assert.equal(toggleIrrelevantLine('附录（★×）'), '附录')
  assert.equal(toggleIrrelevantLine('方法（★5）'), '方法（★×）')
})

test('setScoreLine writes score or clears mark', () => {
  assert.equal(setScoreLine('方法', 4), '方法（★4）')
  assert.equal(setScoreLine('方法（★4）', null), '方法')
  assert.equal(setScoreLine('附录（★×）', 2), '附录（★2）')
})

test('replaceHeadingLine and locateHeadingLine keep pure and tolerant', () => {
  const lines = ['# 标题', '', '## 方法（★3）']
  assert.deepEqual(replaceHeadingLine(lines, 2, '## 方法'), ['# 标题', '', '## 方法'])
  assert.deepEqual(replaceHeadingLine(lines, 9, 'x'), lines)
  assert.equal(isHeadingLine('## 方法'), true)
  assert.equal(isHeadingLine('正文 ## 方法'), false)
  assert.equal(locateHeadingLine(lines, 1, '方法'), 2)
  assert.equal(locateHeadingLine(lines, 0, '不存在'), 0)
})