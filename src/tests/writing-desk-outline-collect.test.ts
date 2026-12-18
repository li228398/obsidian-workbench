/**
 * 写作台 · C→D 大纲收集纯函数单测（2026-12-18）
 * 覆盖：大纲解析（跳过 frontmatter/代码块伪标题、层级路径、子树/仅本节区间、字数）、
 * 筛选、父子级联选择与去重、收集篮去重与失效校验、送入计划（分组/嵌套去重/目标重复/H1）、
 * 翻阅项转换、整理事件类型。
 * 不 import obsidian。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  basketAdd,
  basketHasHeading,
  basketItemToReaderItem,
  basketRemove,
  buildBasketValidation,
  buildCollectPlan,
  coveredByAncestor,
  effectiveSelectedHeadings,
  filterHeadings,
  getRangeForHeading,
  headingHash,
  headingToReaderItem,
  isHeadingChecked,
  makeBasketItemFromHeading,
  parseOutlineDoc,
  readerItemToBasketItem,
  selectAllVisible,
  toggleHeadingSelection,
  topLevelHeadings,
  validateBasketItem,
  emptyBasketGuard,
} from '../modules/knowledge/ports/02/components/writing-desk/outline-collect/outline-index.ts'
import { ORGANIZE_KIND_META } from '../modules/knowledge/ports/02/components/writing-desk/organize/types.ts'
import { selectionKey } from '../modules/knowledge/ports/02/components/writing-desk/outline-collect/types.ts'
import type { OutlineDocData } from '../modules/knowledge/ports/02/components/writing-desk/outline-collect/types.ts'

const DOC_A = `---
title: 联邦制摘录
source: 某讲义
---

# 联邦制
联邦制是多个政治实体共享主权的制度。

## 美国
美国联邦制的特征包括州权保留与列举权力。

### 州权
州权保留体现在第十修正案。

\`\`\`md
# 代码块里的假标题不应被解析
\`\`\`

## 德国
德国联邦制强调联邦与州的共同决策。

## 补充
这一节没有子标题，只有正文——用于测试仅本节范围。
`

const DOC_TARGET = `# 联邦制比较研究

## 美国
美国联邦制的特征包括州权保留与列举权力。
`

function parse(raw: string, path = 'C未完成笔记/a.md', title = 'a'): OutlineDocData {
  return parseOutlineDoc(path, title, raw, 100, raw.length)
}

test('解析大纲：过滤 frontmatter 与代码块伪标题，建立标题路径与子树/本节区间', () => {
  const doc = parse(DOC_A)
  assert.deepEqual(doc.headings.map((h) => `${h.level}:${h.text}`), [
    '1:联邦制',
    '2:美国',
    '3:州权',
    '2:德国',
    '2:补充',
  ])
  const h1 = doc.headings[0]
  const us = doc.headings[1]
  const state = doc.headings[2]
  const de = doc.headings[3]

  assert.deepEqual(h1.headingPath, ['联邦制'])
  assert.deepEqual(us.headingPath, ['联邦制', '美国'])
  assert.deepEqual(state.headingPath, ['联邦制', '美国', '州权'])
  assert.deepEqual(de.headingPath, ['联邦制', '德国'])

  // 美国子树包含 美国 + 州权（不含代码块假标题、不含德国）
  assert.equal(us.endLine, de.line)
  assert.equal(state.endLine, de.line)
  assert.equal(us.hasChildren, true)
  assert.equal(state.hasChildren, false)
  // 仅本节结束于下一个标题（州权）
  assert.equal(us.sectionEndLine, state.line)
  assert.equal(state.sectionEndLine, de.line)

  // 子树字数 > 本节字数；仅本节正文不含子标题
  assert.ok(us.wordsSubtree > us.wordsSection)
  assert.ok(us.wordsSection > 0)
  const usSection = getRangeForHeading(doc, us, 'sectionOnly')
  const usSubtree = getRangeForHeading(doc, us, 'subtree')
  assert.ok(!usSection.text.includes('第十修正案'))
  assert.ok(usSubtree.text.includes('第十修正案'))
  assert.ok(!usSection.body.includes('## 州权'))
  assert.match(us.preview, /美国联邦制/)
})

test('解析空标题/纯 frontmatter 文档：无标题不报错', () => {
  const doc = parse('---\na: 1\n---\n\n只有正文，没有标题。\n')
  assert.equal(doc.headings.length, 0)
})

test('筛选：层级多选 + 标题关键词 + 含正文开关', () => {
  const doc = parse(DOC_A)
  const h2s = filterHeadings(doc, { levels: [2], query: '', includeBody: false })
  assert.deepEqual(h2s.map((h) => h.text), ['美国', '德国', '补充'])

  const titleOnly = filterHeadings(doc, { levels: [1, 2, 3, 4, 5, 6], query: '第十修正案', includeBody: false })
  assert.equal(titleOnly.length, 0)

  const withBody = filterHeadings(doc, { levels: [1, 2, 3, 4, 5, 6], query: '第十修正案', includeBody: true })
  assert.ok(withBody.some((h) => h.text === '州权'))
  assert.ok(withBody.some((h) => h.text === '联邦制'), '祖先子树正文也命中时保留祖先')

  const none = filterHeadings(doc, { levels: [4], query: '', includeBody: false })
  assert.equal(none.length, 0)
})

test('选中：子树模式父节覆盖子节，取消父节一并清子节；仅本节互不覆盖', () => {
  const doc = parse(DOC_A)
  const [h1, us, state, de] = doc.headings

  // 先选子，再选父 → 子被父覆盖清除
  let selected = toggleHeadingSelection(new Set(), doc, state, true, 'subtree')
  assert.equal(selected.has(selectionKey(doc.path, state.line)), true)
  selected = toggleHeadingSelection(selected, doc, us, true, 'subtree')
  assert.equal(selected.has(selectionKey(doc.path, us.line)), true)
  assert.equal(selected.has(selectionKey(doc.path, state.line)), false)
  assert.equal(coveredByAncestor(selected, doc, state, 'subtree'), true)
  assert.equal(isHeadingChecked(selected, doc, state, 'subtree'), true)

  // 已覆盖的子条再勾选不会加入
  const afterChild = toggleHeadingSelection(selected, doc, state, true, 'subtree')
  assert.equal(afterChild.has(selectionKey(doc.path, state.line)), false)

  const eff = effectiveSelectedHeadings(selected, doc, 'subtree')
  assert.deepEqual(eff.map((h) => h.text), ['美国'])

  // 取消父节
  selected = toggleHeadingSelection(selected, doc, us, false, 'subtree')
  assert.equal(selected.size, 0)

  // 仅本节：父子各自独立
  let sec = toggleHeadingSelection(new Set(), doc, us, true, 'sectionOnly')
  sec = toggleHeadingSelection(sec, doc, state, true, 'sectionOnly')
  assert.equal(sec.has(selectionKey(doc.path, us.line)), true)
  assert.equal(sec.has(selectionKey(doc.path, state.line)), true)
  assert.equal(coveredByAncestor(sec, doc, state, 'sectionOnly'), false)
  assert.deepEqual(effectiveSelectedHeadings(sec, doc, 'sectionOnly').map((h) => h.text), ['美国', '州权'])

  // 全选可见结果（H2 子树）：补全 H2，不重复纳入州权
  const onlyH2 = filterHeadings(doc, { levels: [2], query: '', includeBody: false })
  const all = selectAllVisible(new Set(), doc, onlyH2, 'subtree')
  assert.deepEqual(effectiveSelectedHeadings(all, doc, 'subtree').map((h) => h.text), ['美国', '德国', '补充'])
  assert.equal(all.has(selectionKey(doc.path, state.line)), false)

  // 顶层 H1 已被选中时
  const h1Only = toggleHeadingSelection(new Set(), doc, h1, true, 'subtree')
  assert.deepEqual(effectiveSelectedHeadings(h1Only, doc, 'subtree').map((h) => h.text), ['联邦制'])
})

test('收集篮：重复跳过、子树父节覆盖子节；校验区分 ok/stale/loading', () => {
  const doc = parse(DOC_A)
  const [h1, us, state, de] = doc.headings
  const usItem = makeBasketItemFromHeading(doc, us, 'subtree', 1, 'bi-us')
  const stateItem = makeBasketItemFromHeading(doc, state, 'subtree', 2, 'bi-state')
  const deItem = makeBasketItemFromHeading(doc, de, 'subtree', 3, 'bi-de')

  // 先加子再父 → 父覆盖子
  let items = basketAdd([], [stateItem])
  items = basketAdd(items, [usItem])
  assert.deepEqual(items.map((i) => i.id), ['bi-us'])

  // 再加子 → 被已有父覆盖跳过；再加同父 → 重复跳过
  items = basketAdd(items, [stateItem])
  assert.deepEqual(items.map((i) => i.id), ['bi-us'])
  const usAgain = makeBasketItemFromHeading(doc, us, 'subtree', 4, 'bi-us-2')
  items = basketAdd(items, [usAgain])
  assert.deepEqual(items.map((i) => i.id), ['bi-us'])

  // 不同范围模式互不覆盖
  const usSectionItem = makeBasketItemFromHeading(doc, us, 'sectionOnly', 5, 'bi-us-sec')
  items = basketAdd(items, [usSectionItem])
  assert.equal(items.length, 2)
  assert.equal(basketHasHeading(items, doc, state, 'subtree'), false)

  // 移除
  assert.deepEqual(basketRemove(items, new Set(['bi-us'])).map((i) => i.id), ['bi-us-sec'])

  // 校验：原样 ok；给德国标题改字 → stale；文档缺失 → loading；failed → stale
  assert.equal(validateBasketItem(deItem, doc).status, 'ok')
  const edited = parse(DOC_A.replace('## 德国', '## 德意志'), 'C未完成笔记/a.md', 'a')
  assert.equal(validateBasketItem(deItem, edited).status, 'stale')
  const validation = buildBasketValidation([usItem, deItem], { [doc.path]: doc }, new Set())
  assert.equal(validation['bi-us'].status, 'ok')
  assert.equal(validation['bi-de'].status, 'ok')
  const loading = buildBasketValidation([usItem, deItem], {}, new Set())
  assert.equal(loading['bi-us'].status, 'loading')
  const failed = buildBasketValidation([usItem], {}, new Set([doc.path]))
  assert.equal(failed['bi-us'].status, 'stale')
  // 收集篮空守卫
  assert.deepEqual(emptyBasketGuard(null), { version: 1, targetPath: '', items: [] })
  assert.equal(emptyBasketGuard({ version: 1, targetPath: 'D待审查中转/x.md', items: [usItem] }).items.length, 1)
})

test('送入计划：按源文档分组、去重嵌套区间、识别目标重复与目标 H1、stale 排除', () => {
  const docA = parse(DOC_A, 'C未完成笔记/a.md', '联邦制摘录')
  const docB = parse('# 另一篇\n## 城市\n郑州商城是商代早期都城。\n', 'C未完成笔记/b.md', '另一篇')
  const target = parse(DOC_TARGET, 'D待审查中转/联邦制比较研究.md', '联邦制比较研究')
  const [, us, state, de] = docA.headings
  const city = docB.headings[1]

  const stale = { ...makeBasketItemFromHeading(docA, de, 'subtree', 6, 'bi-stale'), headingPath: ['联邦制', '不存在'] }
  const missing = { ...makeBasketItemFromHeading(docA, de, 'subtree', 7, 'bi-missing'), sourcePath: 'C未完成笔记/deleted.md' }
  const items = [
    makeBasketItemFromHeading(docA, us, 'subtree', 1, 'bi-us'),
    makeBasketItemFromHeading(docA, state, 'subtree', 2, 'bi-state'),
    makeBasketItemFromHeading(docA, de, 'subtree', 3, 'bi-de'),
    makeBasketItemFromHeading(docB, city, 'sectionOnly', 4, 'bi-city'),
    stale,
    missing,
  ]
  const plan = buildCollectPlan(items, { [docA.path]: docA, [docB.path]: docB }, target)

  // 美国子树吞掉州权子节；de 与 city 保留；stale 与缺文档条目排除
  assert.equal(plan.totalSections, 3)
  assert.deepEqual(plan.staleIds.sort(), ['bi-missing', 'bi-stale'])
  assert.equal(plan.hasTargetH1, true)
  assert.deepEqual(plan.groups.map((g) => g.sourcePath), ['C未完成笔记/a.md', 'C未完成笔记/b.md'])
  assert.deepEqual(plan.groups[0].items.map((i) => i.id), ['bi-us', 'bi-de'])
  assert.deepEqual(plan.groups[1].items.map((i) => i.id), ['bi-city'])
  assert.deepEqual(plan.duplicateIds, [])

  // 仅本节「美国」正文与目标已有「美国」节相同 → 标重复；总字数等于该节字数
  const dupItem = makeBasketItemFromHeading(docA, us, 'sectionOnly', 8, 'bi-dup-us')
  const dupPlan = buildCollectPlan([dupItem], { [docA.path]: docA }, target)
  assert.deepEqual(dupPlan.duplicateIds, ['bi-dup-us'])
  assert.equal(dupPlan.groups[0].items[0].duplicate, true)
  assert.equal(dupPlan.totalWords, us.wordsSection)

  // 目标为空（无 H1）时不建议降级
  const emptyTarget = parse('只有一点文字，没有标题。\n', 'D待审查中转/t.md', 't')
  const nested = buildCollectPlan(
    [
      makeBasketItemFromHeading(docA, us, 'subtree', 9, 'bi-p'),
      makeBasketItemFromHeading(docA, state, 'subtree', 10, 'bi-c'),
    ],
    { [docA.path]: docA },
    emptyTarget,
  )
  assert.deepEqual(nested.groups[0].items.map((i) => i.id), ['bi-p'])
  assert.equal(nested.hasTargetH1, false)
})

test('送入计划：模糊判重——改写个别字的近重复段落也默认不勾选，无关段落不误报', () => {
  const target = parse(
    '# 联邦制比较研究\n\n## 美国\n美国联邦制的特征包括州权保留与列举权力的制度安排和历史脉络。\n\n## 德国\n德国联邦制强调联邦与州的共同决策机制。\n',
    'D待审查中转/联邦制比较研究.md',
    '联邦制比较研究',
  )
  const src = parse(
    '# 摘录\n\n## 近重复\n美国联邦制特征包括州权保留与列举权力的制度安排与历史脉络。\n\n## 无关\n郑州商城是商代早期都城，出土青铜器与夯土城垣遗址。\n',
    'C未完成笔记/摘录.md',
    '摘录',
  )
  const near = src.headings[1]
  const other = src.headings[2]
  const plan = buildCollectPlan(
    [
      makeBasketItemFromHeading(src, near, 'sectionOnly', 1, 'bi-near'),
      makeBasketItemFromHeading(src, other, 'sectionOnly', 2, 'bi-other'),
    ],
    { [src.path]: src },
    target,
  )
  assert.deepEqual(plan.duplicateIds, ['bi-near'])
  const nearItem = plan.groups.flatMap((g) => g.items).find((i) => i.id === 'bi-near')
  const otherItem = plan.groups.flatMap((g) => g.items).find((i) => i.id === 'bi-other')
  assert.equal(nearItem?.duplicate, true)
  assert.equal(otherItem?.duplicate, undefined)
})

test('翻阅项转换：从列表与从收集篮互转，顶层去重只保留父节', () => {
  const doc = parse(DOC_A)
  const [h1, us, state, de] = doc.headings
  const top = topLevelHeadings(doc, [us, state, de], 'subtree')
  assert.deepEqual(top.map((h) => h.text), ['美国', '德国'])

  const r = headingToReaderItem(doc, us, 'subtree')
  assert.equal(r.id, selectionKey(doc.path, us.line))
  assert.ok(r.body.includes('第十修正案'))
  assert.equal(r.textHash, headingHash(us, 'subtree'))

  // 阅读项 → 收集篮项：保留行区间与指纹；非 bi- 前缀生成新 id
  const b = readerItemToBasketItem(r)
  assert.ok(b.id.startsWith('bi-'))
  assert.equal(b.line, us.line)
  assert.equal(b.endLine, us.endLine)
  assert.equal(b.textHash, r.textHash)

  // 收集篮项 → 阅读项：保留 id 与来源标题
  const bi = makeBasketItemFromHeading(doc, us, 'subtree', 1, 'bi-keep')
  const back = basketItemToReaderItem(bi, doc, us)
  assert.equal(back.id, 'bi-keep')
  assert.equal(back.sourceTitle, doc.title)
  assert.equal(back.title, '美国')

  // 仅本节翻阅不带子节
  const sec = headingToReaderItem(doc, us, 'sectionOnly')
  assert.ok(!sec.text.includes('第十修正案'))
})

test('整理事件类型：collect 已登记为大纲归集（重组类）', () => {
  assert.equal(ORGANIZE_KIND_META.collect.label, '大纲归集')
  assert.equal(ORGANIZE_KIND_META.collect.tone, 'reorg')
})

test('含正文检索：全文索引口径与逐标题 slice+join 完全等价', () => {
  // 2026-12-18：正文检索从「每个标题各自切片+拼串」改为「每篇一次全文索引 + substring」。
  // 这里以朴素实现为基准，对跨行、末节、大小写、中文与英文混排逐查询比对命中集合。
  const raw = [
    '# 总纲',
    'Intro 行一',
    'Intro 行二',
    '',
    '## 美国 FEDERALISM',
    'State Rights 保留',
    '第十修正案',
    '',
    '### 州权',
    'Only in 州权 body 段落',
    '',
    '#### 空节',
    '',
    '##### 深节',
    'Deep Token 在此行',
    '',
    '## 德国',
    'Kooperativer Föderalismus',
    '末行无换行结尾',
  ].join('\n')
  const doc = parse(raw)
  const queries = ['intro', '行二', 'federalism', 'state rights', '修正案', 'only in', 'deep token', 'föderalismus', '末行', '不存在', '总纲']
  for (const query of queries) {
    const q = query.toLowerCase()
    const naive = doc.headings.filter((h) => {
      if (h.text.toLowerCase().includes(q)) return true
      return doc.lines.slice(h.line, h.endLine).join('\n').toLowerCase().includes(q)
    })
    const actual = filterHeadings(doc, { levels: [1, 2, 3, 4, 5, 6], query, includeBody: true })
    assert.deepEqual(actual.map((h) => h.line), naive.map((h) => h.line), `query=${query}`)
  }
  // 带结尾换行的文档（最后一行是空串）也要一致
  const docTail = parse(raw + '\n')
  for (const query of ['末行', 'deep token', '行二']) {
    const q = query.toLowerCase()
    const naive = docTail.headings.filter((h) =>
      h.text.toLowerCase().includes(q) || docTail.lines.slice(h.line, h.endLine).join('\n').toLowerCase().includes(q))
    const actual = filterHeadings(docTail, { levels: [1, 2, 3, 4, 5, 6], query, includeBody: true })
    assert.deepEqual(actual.map((h) => h.line), naive.map((h) => h.line), `tail query=${query}`)
  }
})