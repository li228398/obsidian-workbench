// 豆包工作 · V5.1 引用反查纯逻辑单测
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { matchesPlannedRef, matchesWritingTarget, normalizeRefTitle } from '../modules/knowledge/ports/02/components/writing-desk/longform/ref-backlinks-model.ts'

test('normalizeRefTitle strips path/alias/heading/md', () => {
  assert.equal(normalizeRefTitle('folder/笔记 A.md#标题|别名'), '笔记 A')
  assert.equal(normalizeRefTitle('#仅标题'), '')
})

test('matchesWritingTarget hits block anchors and doc wiki links', () => {
  assert.equal(matchesWritingTarget('一段话 ^hl-abc123\n', { blockId: 'hl-abc123' }), true)
  assert.equal(matchesWritingTarget('引用 [[#^hl-abc123]] 处', { blockId: 'hl-abc123' }), true)
  assert.equal(matchesWritingTarget('这里提到块 ^hl-abc1234 别的', { blockId: 'hl-abc123' }), false)
  assert.equal(matchesWritingTarget('见 [[联邦制比较研究#第一章]]', { docTitle: '联邦制比较研究' }), true)
  assert.equal(matchesWritingTarget('![[子目录/联邦制比较研究.md]]', { docTitle: '联邦制比较研究' }), true)
  assert.equal(matchesWritingTarget('没有引用', { docTitle: '联邦制比较研究' }), false)
  assert.equal(matchesWritingTarget('', { blockId: 'hl-1' }), false)
})

test('matchesPlannedRef reads fileTarget and blockId', () => {
  assert.equal(matchesPlannedRef({ fileTarget: '资料/联邦制比较研究.md', target: '联邦制比较研究#^hl-9' }, { docTitle: '联邦制比较研究' }), true)
  assert.equal(matchesPlannedRef({ blockId: 'hl-9', fileTarget: 'x' }, { blockId: 'hl-9' }), true)
  assert.equal(matchesPlannedRef({ blockId: 'hl-9', fileTarget: 'x' }, { blockId: 'hl-10' }), false)
})