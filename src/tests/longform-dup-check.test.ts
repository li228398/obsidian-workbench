/**
 * 长文作品跨章重复体检（dup-check）单测。
 * 覆盖：段落切分（跳过 frontmatter/代码块/标题/引用/列表/表格）、归一化、完全相同、
 * 近重复（改几个字仍抓到）、短段不报、同章内重复也报、maxPairs 截断。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  findDupParagraphs,
  normalizeParagraph,
  splitParagraphs,
} from '../modules/knowledge/ports/02/components/writing-desk/longform/dup-check.ts'

const LONG_A = '联邦制的核心难题从来不是权力如何集中，而是主权如何在中央与各州之间被切分之后仍然保持可协调，这一点决定了制度设计的全部走向。'
const LONG_B = '德国联邦制的重心不在联邦政府而在各州，联邦参议院的席位由州政府派出，因此州的政治意志可以直接进入联邦立法过程。'

test('段落切分：跳过 frontmatter / 代码块 / 标题 / 引用 / 列表 / 表格', () => {
  const md = [
    '---',
    '类型: 长文作品',
    '---',
    '',
    '# 一级标题',
    '',
    '第一段正文。',
    '还是第一段。',
    '',
    '> 引用不算正文段落',
    '',
    '- 列表项',
    '- 另一个列表项',
    '',
    '| a | b |',
    '',
    '```',
    'const x = 1',
    '```',
    '',
    '第二段正文。',
  ].join('\n')
  const segs = splitParagraphs(md)
  assert.deepEqual(segs.map((s) => s.text), ['第一段正文。还是第一段。', '第二段正文。'])
  // 行号 1 起算，且指向段落首行
  assert.equal(segs[0].line, 7)
  assert.equal(segs[1].line, 21)
})

test('归一化：去空白与标点、统一小写', () => {
  assert.equal(normalizeParagraph('A b, C。'), 'abc')
})

test('完全相同段落（跨章）报 exact，score=1', () => {
  const report = findDupParagraphs([
    { title: '第一章', path: 'E作品/第一章.md', text: LONG_A },
    { title: '第二章', path: 'E作品/第二章.md', text: '开头一句。\n\n' + LONG_A },
  ])
  assert.equal(report.chapters, 2)
  assert.equal(report.pairs.length, 1)
  assert.equal(report.pairs[0].kind, 'exact')
  assert.equal(report.pairs[0].score, 1)
  assert.equal(report.pairs[0].a.chapter, '第一章')
  assert.equal(report.pairs[0].b.chapter, '第二章')
})

test('近重复：只改几个字仍报 near', () => {
  const tweaked = LONG_B.replace('重心不在联邦政府而在各州', '重心并不在联邦政府而在各个州').replace('席位由州政府派出', '席位由各州政府派出')
  const report = findDupParagraphs([
    { title: '第一章', path: 'p/1.md', text: LONG_B },
    { title: '第二章', path: 'p/2.md', text: tweaked },
  ])
  assert.equal(report.pairs.length, 1)
  assert.equal(report.pairs[0].kind, 'near')
  assert.ok(report.pairs[0].score >= 0.62 && report.pairs[0].score < 1)
})

test('短段落（<40 字）不参与比对', () => {
  const report = findDupParagraphs([
    { title: '甲', path: 'p/a.md', text: '这一点很重要。' },
    { title: '乙', path: 'p/b.md', text: '这一点很重要。' },
  ])
  assert.equal(report.pairs.length, 0)
  assert.equal(report.paragraphs, 0)
})

test('同一章内重复也报（长文里"这章自己说了两遍"同样值得看）', () => {
  const md = [LONG_A, '', '中间一段别的。', '', LONG_A].join('\n')
  const report = findDupParagraphs([{ title: '第一章', path: 'p/1.md', text: md }])
  assert.equal(report.pairs.length, 1)
  assert.equal(report.pairs[0].a.chapter, report.pairs[0].b.chapter)
  assert.notEqual(report.pairs[0].a.line, report.pairs[0].b.line)
})

test('maxPairs 截断：只留最像的若干处', () => {
  const chapters = [1, 2, 3, 4, 5].map((n) => ({
    title: `第${n}章`,
    path: `p/${n}.md`,
    text: LONG_A + `补充第${n}段收尾，把这一节的结论换一种说法再讲一遍以示区分。`,
  }))
  const all = findDupParagraphs(chapters, { maxPairs: 40 })
  assert.ok(all.pairs.length >= 4)
  const capped = findDupParagraphs(chapters, { maxPairs: 2 })
  assert.equal(capped.pairs.length, 2)
  assert.ok(capped.pairs[0].score >= capped.pairs[1].score, '按相似度降序')
})