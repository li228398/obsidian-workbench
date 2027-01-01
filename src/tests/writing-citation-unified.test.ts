/**
 * 2027-01-01 写作台统一引用体系（豆包工作）单测：
 * 原生可点击上标 [^n]、同一来源复用编号、自然引用挂同号角标、旧文档 [n] 兼容、
 * 文档级引用、计划引用批量落位、交付体检兼容、跨章查重剥离引用外壳。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  appendNaturalCitationsToContent,
  insertNaturalCitationAtEditor,
  insertRefBlocksIntoEditor,
  parseCitationState,
} from '../modules/knowledge/ports/02/components/writing-desk/insertRef.ts'
import { checkFootnoteContinuity } from '../modules/knowledge/ports/02/components/writing-desk/longform/deliver-plus.ts'
import { findDupParagraphs, splitParagraphs, stripCitationMarkupForDup } from '../modules/knowledge/ports/02/components/writing-desk/longform/dup-check.ts'

function mockApp(): any {
  return {
    vault: { getAbstractFileByPath: () => ({ extension: 'md' }) },
    metadataCache: {
      getFileCache: () => ({
        headings: [
          { level: 1, heading: '第一章', position: { start: { line: 1 } } },
          { level: 2, heading: '小节', position: { start: { line: 3 } } },
        ],
      }),
    },
  }
}

function mockEditor(initial: string): any {
  let value = initial
  let cursor = initial.length
  return {
    getValue: () => value,
    replaceSelection: (text: string) => { value = value.slice(0, cursor) + text + value.slice(cursor); cursor += text.length },
    lastLine: () => value.split('\n').length - 1,
    getLine: (n: number) => value.split('\n')[n] ?? '',
    replaceRange: (text: string, from: { line: number; ch: number }) => {
      const lines = value.split('\n')
      const before = lines.slice(0, from.line).join('\n') + (from.line > 0 ? '\n' : '')
      const lineText = lines[from.line] ?? ''
      const after = lineText.slice(from.ch) + (lines.length > from.line + 1 ? '\n' + lines.slice(from.line + 1).join('\n') : '')
      value = before + lineText.slice(0, from.ch) + text + after
      cursor = value.length
    },
  }
}

const BLOCK_A = { id: 'hl-1', title: '标题甲', content: '原文甲', filePath: '笔记/源文.md', fileName: '源文.md', lineNumber: 6 }
const BLOCK_B = { id: 'hl-2', title: '标题乙', content: '原文乙', filePath: '笔记/源文.md', fileName: '源文.md', lineNumber: 6 }

test('新文档：脚注插入生成原生上标 [^n] 与文末来源条目，同源再次插入复用编号', () => {
  const ed = mockEditor('正文。')
  const first = insertRefBlocksIntoEditor(mockApp(), ed, [BLOCK_A])
  assert.deepEqual(first.marks, ['[^1]'])
  assert.equal(first.added, 1)
  const text = ed.getValue()
  assert.ok(text.includes('正文。[^1]'))
  assert.ok(text.includes('[^1]: 《源文》 › 第一章 › 小节 · [[源文#^hl-1|标题甲]]'))
  assert.equal(checkFootnoteContinuity(text), null)

  const second = insertRefBlocksIntoEditor(mockApp(), ed, [BLOCK_A])
  assert.deepEqual(second.marks, ['[^1]'])
  assert.equal(second.added, 0, '同源复用，不重复追加条目')
  assert.equal((ed.getValue().match(/\[\^1\]:/g) || []).length, 1)
})

test('新文档：自然引用挂同一编号并自动补来源，同源自然引用与脚注共用编号', () => {
  const app = mockApp()
  const ed = mockEditor('先是脚注。')
  insertRefBlocksIntoEditor(app, ed, [BLOCK_A])
  const res = insertNaturalCitationAtEditor(app, ed, BLOCK_A)
  assert.ok(res)
  assert.equal(res!.n, 1)
  assert.equal(res!.marker, '[^1]')
  assert.equal(res!.added, 0)
  assert.equal(res!.text, '（参见 [[源文#^hl-1|标题甲]]）[^1]')

  const res2 = insertNaturalCitationAtEditor(app, ed, BLOCK_B)
  assert.ok(res2)
  assert.equal(res2!.n, 2)
  assert.equal(res2!.added, 1)
  const text = ed.getValue()
  assert.ok(text.includes('[^2]: 《源文》 › 第一章 › 小节 · [[源文#^hl-2|标题乙]]'))
  assert.equal(checkFootnoteContinuity(text), null)
})

test('文档级自然引用：原始 wikilink 也能拿编号并补来源条目', () => {
  const app = mockApp()
  const ed = mockEditor('一段综述。')
  const res = insertNaturalCitationAtEditor(app, ed, null, '[[阅读笔记/目录树|目录树与高频工作台的张力]]')
  assert.ok(res)
  assert.equal(res!.n, 1)
  const text = ed.getValue()
  assert.ok(text.includes('（参见 [[阅读笔记/目录树|目录树与高频工作台的张力]]）[^1]'))
  assert.ok(text.includes('[^1]: 《目录树与高频工作台的张力》 · [[阅读笔记/目录树|目录树与高频工作台的张力]]'))
  assert.equal(checkFootnoteContinuity(text), null)
})

test('旧文档兼容：已有 ## 引用来源 的 [n] 文档继续用旧格式并顺延编号', () => {
  const old = '旧正文。\n\n## 引用来源\n- [1] 《旧源》 · [[旧源#^hl-old|旧标题]]\n'
  const ed = mockEditor(old + '\n补一句。')
  const res = insertNaturalCitationAtEditor(mockApp(), ed, BLOCK_A)
  assert.ok(res)
  assert.equal(res!.style, 'legacy')
  assert.equal(res!.n, 2)
  assert.equal(res!.marker, '[2]')
  const text = ed.getValue()
  assert.ok(text.includes('（参见 [[源文#^hl-1|标题甲]]）[2]'))
  assert.ok(text.includes('[2] 《源文》 › 第一章 › 小节 · [[源文#^hl-1|标题甲]]'))
  assert.ok(!text.includes('[^2]'), '旧文档不混入原生写法')
  assert.equal(parseCitationState(text).style, 'legacy')
})

test('计划引用批量落位：自然引用共享编号、补来源，正文仍可连续校验', () => {
  const app = mockApp()
  const res = appendNaturalCitationsToContent(app, '原正文。', [
    { block: BLOCK_A, rawLink: '[[源文#^hl-1|标题甲]]' },
    { rawLink: '[[资料/某文|某文]]' },
    { block: BLOCK_A, rawLink: '[[源文#^hl-1|标题甲]]' },
  ])
  assert.equal(res.lines.length, 3)
  assert.equal(res.added, 2)
  assert.ok(res.content.includes('## 计划引用落位'))
  assert.ok(res.content.includes('（参见 [[源文#^hl-1|标题甲]]）[^1]'))
  assert.ok(res.content.includes('（参见 [[资料/某文|某文]]）[^2]'))
  assert.ok(res.content.includes('[^1]: 《源文》 › 第一章 › 小节 · [[源文#^hl-1|标题甲]]'))
  assert.ok(res.content.includes('[^2]: 《某文》 · [[资料/某文|某文]]'))
  assert.equal((res.content.match(/\[\^1\](?!:)/g) || []).length, 2)
})

test('交付体检：原生脚注连续通过，缺来源 / 缺正文角标 / 跳号都报', () => {
  assert.equal(checkFootnoteContinuity('正文[^1] 与 [^2]\n\n[^1]: A\n[^2]: B\n'), null)
  assert.ok(checkFootnoteContinuity('正文[^1] 与 [^2]\n\n[^1]: A\n')?.includes('没有来源条目'))
  assert.ok(checkFootnoteContinuity('正文[^1] 与 [^3]\n\n[^1]: A\n[^3]: C\n')?.includes('不连续'))
  assert.ok(checkFootnoteContinuity('正文[^1]\n\n[^1]: A\n[^2]: B\n')?.includes('没在正文出现'))
})

test('跨章查重：剥离引用外壳后再比，纯引用行不算正文', () => {
  assert.equal(stripCitationMarkupForDup('（参见 [[源文#^hl-1|标题甲]]）[^1]'), '')
  assert.equal(stripCitationMarkupForDup('正文保留[^2]'), '正文保留')
  const segs = splitParagraphs([
    '正文段落。',
    '（参见 [[源文#^hl-1|标题甲]]）[^1]',
    '',
    '![[源文#^hl-1]]',
    '',
    '[1] 《旧源》 · [[旧源#^hl-old|旧标题]]',
  ].join('\n'))
  assert.deepEqual(segs.map((s) => s.text), ['正文段落。'])

  const prose = '联邦制的核心难题从来不是权力如何集中，而是主权如何在中央与各州之间被切分之后仍然保持可协调，这一点决定了制度设计的全部走向。'
  const report = findDupParagraphs([
    { title: '第一章', path: 'p/1.md', text: `${prose}（参见 [[源文#^hl-1|标题甲]]）[^1]\n\n[^1]: 《源文》 · [[源文#^hl-1|标题甲]]` },
    { title: '第二章', path: 'p/2.md', text: `${prose}（参见 [[资料/某文|某文]]）[^2]\n\n[^2]: 《某文》 · [[资料/某文|某文]]` },
  ])
  assert.equal(report.pairs.length, 1)
  assert.equal(report.pairs[0].kind, 'exact', '引用方式不同但正文照抄，仍应被抓到')
})
