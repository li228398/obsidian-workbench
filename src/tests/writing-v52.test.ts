// 豆包工作 · V5.2 时间线 / 导出成稿 / 交付体检增强 纯逻辑单测
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildDayRollbackPlan,
  buildTimeline,
  exportDateKey,
  formatDelta,
} from '../modules/knowledge/ports/02/components/writing-desk/longform/timeline-model.ts'
import {
  DEFAULT_EXPORT_OPTIONS,
  buildExportPath,
  cleanChapterBody,
  compileManuscript,
} from '../modules/knowledge/ports/02/components/writing-desk/longform/export-model.ts'
import {
  buildDeliverExtras,
  checkFootnoteContinuity,
  findDuplicateHeadings,
  findPlaceholders,
} from '../modules/knowledge/ports/02/components/writing-desk/longform/deliver-plus.ts'

test('buildTimeline aggregates days, deltas and milestones', () => {
  const chapters = [
    { index: 0, title: '总论', path: 'a/总论.md', exists: true },
    { index: 1, title: '第一节', path: 'a/第一节.md', exists: true },
  ]
  const histories = {
    0: [
      { ref: 'v2', timestamp: '2026-12-24T10:00:00', message: '初稿完成', words: 500, hasContent: true, versionNo: 2 },
      { ref: 'v1', timestamp: '2026-12-23T09:00:00', words: 300, hasContent: true, versionNo: 1 },
    ],
    1: [{ ref: 'w1', timestamp: '2026-12-24T11:30:00', words: 120, hasContent: true }],
  }
  const days = buildTimeline(chapters, histories)
  assert.equal(days.length, 2)
  assert.equal(days[0].date, '2026-12-24')
  assert.equal(days[0].touchChapters, 2)
  assert.equal(days[0].totalDelta, 200 + 120)
  const m = days[0].nodes.find((n) => n.ref === 'v2')!
  assert.equal(m.milestone, true)
  assert.equal(m.delta, 200)
  assert.equal(days[1].nodes[0].delta, 300)
  const plan = buildDayRollbackPlan(chapters, histories, '2026-12-23')
  assert.equal(plan.length, 1)
  assert.equal(plan[0].ref, 'v1')
  assert.equal(formatDelta(-20), '-20')
  assert.equal(formatDelta(0), '±0')
})

test('export cleaning strips frontmatter/callout/highlight and converts links/embeds', () => {
  const raw = `---
type: note
---
> [!tip] 提示
> 内容 ==高亮==
见 [[资料/笔记|别名]] 与 [[另一篇#标题]]
![[资料/块文#^hl-1]]
`
  const cleaned = cleanChapterBody(raw, { ...DEFAULT_EXPORT_OPTIONS, chapterHeading: 1 })
  assert.equal(cleaned.includes('type: note'), false)
  assert.equal(cleaned.includes('[!tip]'), false)
  assert.equal(cleaned.includes('=='), false)
  assert.equal(cleaned.includes('[['), false)
  assert.ok(cleaned.includes('别名'))
  assert.ok(cleaned.includes('另一篇'))
  assert.ok(cleaned.includes('（引用：资料/块文#^hl-1）'))
})

test('compileManuscript builds titled chapters and respects separator', () => {
  const out = compileManuscript(
    [{ title: '总论', body: 'A' }, { title: '第一节', body: '## 小节\nB' }],
    { ...DEFAULT_EXPORT_OPTIONS, chapterHeading: 2, separator: '\n\n---\n\n' },
    '联邦制比较研究'
  )
  assert.ok(out.startsWith('# 联邦制比较研究'))
  assert.ok(out.includes('## 总论'))
  assert.ok(out.includes('### 小节'))
  assert.ok(out.includes('\n\n---\n\n'))
  const none = compileManuscript([{ title: 'T', body: 'B' }], { ...DEFAULT_EXPORT_OPTIONS, chapterHeading: 0 })
  assert.equal(none.trim(), 'B')
  const taken = new Set(['p/_成稿/书-20261224.md', 'p/_成稿/书-20261224-2.md'])
  assert.equal(buildExportPath('p', '书', '20261224', (x) => taken.has(x)), 'p/_成稿/书-20261224-3.md')
  assert.equal(exportDateKey(new Date(2026, 11, 24)).length, 8)
})

test('deliver extras: placeholders, duplicate headings, footnote sequence, word deviation', () => {
  const body = `TODO: 补数据
## 小节
A[1]
## 小节
B[3]
## 引用来源
- [1] 来源一
- [2] 来源二
`
  assert.equal(findPlaceholders(body).length, 1)
  assert.deepEqual(findDuplicateHeadings(body), ['小节'])
  const fn = checkFootnoteContinuity(`正文[1] 与 [2]
## 引用来源
- [1] A
`)
  assert.ok(fn && fn.includes('没有条目'))
  assert.equal(checkFootnoteContinuity(`正文[1] 与 [2]
## 引用来源
- [1] A
- [2] B
`), null)
  assert.ok(checkFootnoteContinuity(`正文[1] 与 [3]
## 引用来源
- [1] A
- [3] C
`)?.includes('不连续'))
  const issues = buildDeliverExtras([
    { index: 0, title: '总论', status: '草稿', body, targetWords: 1000, words: 200 },
    { index: 1, title: '定稿章', status: '定稿', body: '正常文字', targetWords: 1000, words: 200 },
  ])
  const kinds = issues.map((i) => i.kind)
  assert.ok(kinds.includes('placeholder'))
  assert.ok(kinds.includes('dup-heading'))
  assert.ok(kinds.includes('footnote-seq'))
  assert.ok(kinds.includes('word-deviation'))
  assert.equal(issues.some((i) => i.chapterIndex === 1), false)
})