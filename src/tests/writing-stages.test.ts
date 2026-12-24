// 豆包工作 · V5.0 写作台五层骨架单测（纯逻辑 + _项目.md 往返）
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  buildDeliverReport,
  buildMaterialView,
  buildQuestionRows,
  chapterHasBlockAnchor,
  extractWikilinks,
  filterQuestionRows,
  findBrokenLinks,
  makeBlockRef,
  makeDocRef,
  matchQuestionsForChapter,
  parseRefLink,
  resolveRef,
  stageLabel,
  WRITING_STAGES,
  type BlockLite,
} from '../modules/knowledge/ports/02/components/writing-desk/longform/stages-model.ts'
import type { PlannedRefMeta as ModelPlannedRef } from '../modules/knowledge/ports/02/components/writing-desk/longform/types.ts'
import { MAX_CHAPTER_DEPTH, moveChapterNode, parseProjectDoc, removeChapterFromDoc, reorderChapters, setChapterDepth, updateChapterInDoc } from '../modules/knowledge/ports/02/components/writing-desk/longform/model.ts'

function pref(raw: string): ModelPlannedRef {
  const p = parseRefLink(raw)!
  return { linkRaw: p.raw, target: p.target, display: p.display, blockId: p.blockId, fileTarget: p.fileTarget }
}

const DOC = [
  '---',
  '类型: 长文作品',
  '状态: 起草',
  '目标字数: 12000',
  '创建: 2026-12-24',
  '更新: 2026-12-24',
  '---',
  '',
  '## 写作纲领',
  '- 核心问题：联邦制为何稳定？',
  '',
  '## 章节',
  '',
  '- [[联邦制历史概况]]｜草稿｜3000｜作用：交代历史脉络',
  '  - 要点：起源；转折',
  '  - 下一步：补德国部分',
  '',
  '- [[比较研究]]｜待写｜4000｜作用：核心比较',
  '',
  '## 支撑文档',
  '- [[研究提纲]]',
  '',
].join('\n')

test('WRITING_STAGES：五层阶段且标签可查询', () => {
  assert.deepEqual(WRITING_STAGES.map((s) => s.id), ['material', 'question', 'structure', 'write', 'deliver'])
  assert.equal(stageLabel('deliver'), '修订与交付')
  assert.equal(stageLabel('material'), '素材')
})

test('parseRefLink / makeBlockRef / makeDocRef：引用与块链接格式', () => {
  const p = parseRefLink('[[联邦制历史概况#^blk-1|历史转折]]')
  assert.ok(p)
  assert.equal(p!.target, '联邦制历史概况#^blk-1')
  assert.equal(p!.blockId, 'blk-1')
  assert.equal(p!.fileTarget, '联邦制历史概况')
  assert.equal(p!.display, '历史转折')

  const raw = makeBlockRef({ id: 'abc', filePath: '资料/读书笔记.md', content: '联邦制的稳定来自多重 veto 点' })
  assert.equal(raw, '[[读书笔记#^abc|联邦制的稳定来自多重 veto 点]]')
  assert.equal(parseRefLink(raw)!.blockId, 'abc')

  const doc = makeDocRef('研究提纲')
  assert.equal(doc, '[[研究提纲]]')
  assert.equal(parseRefLink(doc)!.blockId, undefined)
  assert.equal(parseRefLink('not-a-link'), null)
})

test('resolveRef：计划引用三态（planned / landed / invalid）', () => {
  const lookup = {
    blockExists: (id: string) => id === 'blk1',
    fileExists: (t: string) => t === '资料' || t === '研究提纲',
  }
  const blockRef = parseRefLink('[[资料#^blk1|要点]]')!
  const docRef = parseRefLink('[[研究提纲]]')!
  const deadBlock = parseRefLink('[[资料#^gone|旧块]]')!
  const deadDoc = parseRefLink('[[找不到]]')!

  assert.equal(resolveRef(blockRef, '', lookup).state, 'planned')
  assert.equal(resolveRef(blockRef, '正文 [1] 并带脚注 [[资料#^blk1|要点]]', lookup).state, 'landed')
  assert.equal(resolveRef(blockRef, '正文嵌入\n![[资料#^blk1]]', lookup).state, 'landed')
  assert.equal(resolveRef(docRef, '', lookup).state, 'planned')
  assert.equal(resolveRef(docRef, '见 [[研究提纲#一|一]]', lookup).state, 'landed')
  assert.equal(resolveRef(deadBlock, '', lookup).state, 'invalid')
  assert.equal(resolveRef(deadBlock, '', lookup).reason, '原块已不存在')
  assert.equal(resolveRef(deadDoc, '', lookup).state, 'invalid')
  assert.equal(resolveRef(deadDoc, '', lookup).reason, '文件找不到')
  assert.equal(chapterHasBlockAnchor('x [[a#^b1]]', 'b1'), true)
  assert.equal(chapterHasBlockAnchor('x [[a#^b1x]]', 'b1'), false)
})

test('buildMaterialView：统计三态 + 按章节关键词给建议（排除已计划/已落地）', () => {
  const blocks: BlockLite[] = [
    { id: 'q1', content: '联邦制的稳定来自多重否决点', tags: ['政治'], updatedAt: 10 },
    { id: 'q2', content: '无关的菜谱', tags: ['生活'], updatedAt: 99 },
    { id: 'q3', content: '还没写的计划素材', updatedAt: 5 },
    { id: 'q4', content: '正文已经引用了的块', updatedAt: 100 },
  ]
  const view = buildMaterialView({
    chapterTitle: '联邦制历史概况',
    purpose: '交代联邦制为何稳定',
    points: ['起源', '转折'],
    plannedRefs: [
      pref('[[资料#^q3|计划素材]]'),
      pref('[[资料#^q2|无关]]'),
    ],
    chapterBody: '正文脚注 [[资料#^q3|计划素材]] 已经落地；另引用 [[资料#^q4|已引用]]',
    blocks,
    lookup: { blockExists: (id) => ['q1', 'q2', 'q3', 'q4'].includes(id), fileExists: () => true },
    query: '',
    limit: 10,
  })
  assert.equal(view.counts.landed, 1)
  assert.equal(view.counts.planned, 1)
  assert.equal(view.counts.invalid, 0)
  const ids = view.suggestions.map((b) => b.id)
  assert.ok(!ids.includes('q3'))
  assert.ok(!ids.includes('q4'))
  assert.ok(ids.includes('q1'))
  assert.equal(ids[0], 'q1')
  assert.equal(view.suggestionTotal, 1)

  const searched = buildMaterialView({
    chapterTitle: '联邦制历史概况',
    plannedRefs: [],
    chapterBody: '',
    blocks,
    lookup: { blockExists: () => true, fileExists: () => true },
    query: '菜谱',
  })
  assert.deepEqual(searched.suggestions.map((b) => b.id), ['q2'])
})

test('问题层：buildQuestionRows / 状态 / 筛选 / 章节关联', () => {
  const blocks: BlockLite[] = [
    { id: 'q-open', isQuestion: true, content: '为什么联邦制能稳定？', solveState: 'open' },
    { id: 'q-ans', isQuestion: true, content: '双重主权如何共存？', solveState: 'answered' },
    { id: 'q-dead', isQuestion: true, content: '这个旧问题还要不要写？', solveState: 'dead' },
    { id: 'a1', parentBlock: 'q-ans', content: '靠制度分层与司法仲裁', best: true },
    { id: 'a2', parentBlock: 'q-ans', content: '另一条答案', best: false },
    { id: 'a3', parentBlock: 'q-open', content: '先占个位置' },
    { id: 'a0', parentBlock: 'q-ans', content: '分支里的答案', best: false, branchState: 'branch' },
  ]
  const rows = buildQuestionRows(blocks)
  assert.equal(rows.length, 3)
  const open = rows.find((r) => r.id === 'q-open')!
  const ans = rows.find((r) => r.id === 'q-ans')!
  const dead = rows.find((r) => r.id === 'q-dead')!
  assert.equal(open.state, 'open')
  assert.equal(ans.state, 'answered')
  assert.equal(dead.state, 'dead')
  assert.equal(ans.best?.id, 'a1')
  assert.equal(ans.answers.length, 3)

  assert.equal(filterQuestionRows(rows, 'open').length, 1)
  assert.equal(filterQuestionRows(rows, 'answered').length, 1)
  assert.equal(filterQuestionRows(rows, 'dead').length, 1)
  assert.equal(filterQuestionRows(rows, 'all', '双重主权').length, 1)

  assert.deepEqual(matchQuestionsForChapter('[[问答#^q-ans|双重主权如何共存？]]', rows).map((r) => r.id), ['q-ans'])
  assert.deepEqual(matchQuestionsForChapter('双重主权如何共存', rows).map((r) => r.id), ['q-ans'])
  assert.deepEqual(matchQuestionsForChapter('和问题块无关的一句话', rows), [])
  assert.deepEqual(matchQuestionsForChapter('', rows), [])
})

test('findBrokenLinks：忽略代码与同文档锚点，区分缺文件/缺块', () => {
  const body = [
    '正常 [[研究提纲]]',
    '嵌入 ![[资料#^blk1|要点]]',
    '文件里的普通锚点 [[资料#^local-block]]',
    '缺文件 [[不存在的笔记#^x]]',
    '缺块 [[资料#^no-such-block]]',
    '同文档 [[#本段标题]]',
    '行内代码 `[[假的链接]]`',
    '```',
    '![[围栏里的]]',
    '```',
  ].join('\n')
  const lookup = {
    blockExists: (id: string) => id === 'blk1',
    fileExists: (t: string) => t === '研究提纲' || t === '资料',
    blockInFile: (t: string, id: string) => t === '资料' && id === 'local-block',
    blockCheck: true,
  }
  const broken = findBrokenLinks(body, lookup)
  assert.deepEqual(broken.map((b) => b.raw), ['[[不存在的笔记#^x]]', '[[资料#^no-such-block]]'])
  assert.equal(broken[0].reason, '文件缺失')
  assert.equal(broken[1].reason, '嵌入块缺失')
  assert.equal(broken[1].embed, false)

  // 高亮块未加载时不做块判定，避免启动瞬间全红
  const notReady = findBrokenLinks('[[资料#^anything]]', { ...lookup, blockCheck: false })
  assert.equal(notReady.length, 0)
})

test('extractWikilinks：解析嵌入 / 别名 / 块 id', () => {
  const toks = extractWikilinks('![[资料#^b1|别名]] 与 [[文档]] 与 [[A#标题]]')
  assert.equal(toks.length, 3)
  assert.equal(toks[0].embed, true)
  assert.equal(toks[0].blockId, 'b1')
  assert.equal(toks[0].fileTarget, '资料')
  assert.equal(toks[1].fileTarget, '文档')
  assert.equal(toks[2].blockId, undefined)
})

test('buildDeliverReport：空章 / 待落地 / 失效 / 断链 / 缺文件 + 汇总', () => {
  const report = buildDeliverReport({
    chapters: [
      {
        index: 0, title: '第一章', status: '草稿', valid: true, fileExists: true, words: 50, question: '',
        plannedRefs: [pref('[[资料#^b1|要点]]'), pref('[[资料#^dead|旧块]]')],
      },
      {
        index: 1, title: '第二章', status: '定稿', valid: true, fileExists: true, words: 0, question: '',
        plannedRefs: [],
      },
      {
        index: 2, title: '第三章', status: '待写', valid: true, fileExists: false, words: 0, question: '',
        plannedRefs: [],
      },
    ],
    bodies: {
      0: '正文已经引用了 [[资料#^b1|要点]]，也引了 [[不存在]]',
      1: '   \n',
    },
    lookup: {
      blockExists: (id) => id === 'b1',
      fileExists: (t) => t === '资料',
      blockInFile: () => false,
      blockCheck: true,
    },
  })
  const kinds = report.issues.map((i) => `${i.chapterIndex}:${i.kind}`)
  assert.ok(kinds.includes('0:invalid-ref'))
  assert.ok(kinds.includes('0:broken-link'))
  assert.ok(kinds.includes('1:empty-chapter'))
  assert.ok(kinds.includes('2:missing-file'))
  assert.ok(!report.issues.some((i) => i.kind === 'unlanded-ref'))
  assert.equal(report.summary.finished, 1)
  assert.equal(report.summary.emptyChapters, 1)
  assert.equal(report.summary.brokenLinks, 1)
  assert.equal(report.summary.invalidRefs, 1)
  assert.equal(report.summary.landed, 1)
  assert.equal(report.summary.words, 50)
  // 排序：缺文件在断链前
  assert.equal(report.issues[0].kind, 'missing-file')

  const unlanded = buildDeliverReport({
    chapters: [{
      index: 0, title: '第一章', status: '待写', valid: true, fileExists: true, words: 10, question: '',
      plannedRefs: [pref('[[资料#^b1|要点]]')],
    }],
    bodies: { 0: '正文还没引用任何东西' },
    lookup: { blockExists: () => true, fileExists: () => true, blockCheck: false },
  })
  assert.equal(unlanded.summary.planned, 1)
  assert.equal(unlanded.summary.landed, 0)
  assert.equal(unlanded.issues[0].kind, 'unlanded-ref')
})

test('model 往返：_项目.md 支持 - 问题 与多行 - 计划引用，未知行保留，旧扁平行零改动', () => {
  const parsed = parseProjectDoc(DOC)
  assert.equal(parsed.chapters.length, 2)
  assert.equal(parsed.chapters[0].question, '')
  assert.deepEqual(parsed.chapters[0].plannedRefs, [])

  const next = updateChapterInDoc(DOC, 0, {
    question: '联邦制为何能稳定？',
    plannedRefs: ['[[资料#^b1|要点]]', '[[研究提纲]]', '[[资料#^b1|要点]]'],
  })
  const p2 = parseProjectDoc(next)
  assert.equal(p2.chapters[0].question, '联邦制为何能稳定？')
  assert.deepEqual(p2.chapters[0].plannedRefs.map((r) => r.linkRaw), ['[[资料#^b1|要点]]', '[[研究提纲]]'])
  assert.equal(p2.chapters[0].plannedRefs[0].blockId, 'b1')
  assert.equal(p2.chapters[0].plannedRefs[0].fileTarget, '资料')
  assert.equal(p2.chapters[0].points[0], '起源')
  assert.equal(p2.chapters[0].nextStep, '补德国部分')
  assert.equal(p2.chapters[1].question, '')
  // 二次写回：问题改空 + 计划引用整体替换（旧行不残留）
  const next2 = updateChapterInDoc(next, 0, { question: '', plannedRefs: ['[[研究提纲]]'] })
  const p3 = parseProjectDoc(next2)
  assert.equal(p3.chapters[0].question, '')
  assert.deepEqual(p3.chapters[0].plannedRefs.map((r) => r.linkRaw), ['[[研究提纲]]'])
  assert.equal((next2.match(/计划引用：/g) ?? []).length, 1)

  // 非法的计划引用行保留在未知行里，不丢用户原文
  const weird = DOC.replace('  - 下一步：补德国部分', '  - 计划引用：不是链接的文字\n  - 下一步：补德国部分')
  const pw = parseProjectDoc(weird)
  assert.deepEqual(pw.chapters[0].plannedRefs, [])
  assert.ok(pw.chapters[0].extraDetailLines.some((l) => l.includes('不是链接的文字')))
  const kept = updateChapterInDoc(weird, 1, { question: '比较什么' })
  assert.ok(kept.includes('不是链接的文字'))
})
// ───────────────────────── V5.0-B 手稿树：缩进嵌套 / 拖拽 / 升降级 / 旧项目兼容 ─────────────────────────

const TREE = [
  '---',
  '类型: 长文作品',
  '状态: 起草',
  '目标字数: 12000',
  '创建: 2026-12-24',
  '更新: 2026-12-24',
  '---',
  '',
  '## 写作纲领',
  '- 核心问题：联邦制为何稳定？',
  '',
  '## 章节',
  '',
  '- [[总论]]｜草稿｜12000｜作用：提出问题',
  '  - 要点：总',
  '  - [[第一节]]｜待写｜3000｜作用：分述',
  '    - 要点：分',
  '    - [[小节 A]]｜待写｜800｜作用：细写',
  '  - [[第二节]]｜待写｜3000｜作用：分述',
  '',
  '- [[附录]]｜待写｜1000｜作用：收束',
  '',
  '## 支撑文档',
  '- [[研究提纲]]',
  '',
].join('\n')

function shape(raw: string): Array<[string, number, number | null]> {
  return parseProjectDoc(raw).chapters.map((c) => [c.linkTarget, c.depth, c.parentIndex])
}

test('手稿树解析：缩进映射 depth / parentIndex / detailEnd / blockEnd，旧扁平项目保持 depth 0', () => {
  assert.equal(MAX_CHAPTER_DEPTH, 2)
  const doc = parseProjectDoc(TREE)
  assert.deepEqual(doc.chapters.map((c) => [c.linkTarget, c.depth, c.parentIndex]), [
    ['总论', 0, null],
    ['第一节', 1, 0],
    ['小节 A', 2, 1],
    ['第二节', 1, 0],
    ['附录', 0, null],
  ])
  assert.equal(doc.chapters[0].blockEnd, doc.chapters[3].detailEnd)
  assert.equal(doc.chapters[1].blockEnd, doc.chapters[2].detailEnd)
  assert.equal(doc.chapters[4].blockEnd, doc.chapters[4].detailEnd)
  // 父章细节只含自己那两行，不吞子章头
  assert.deepEqual(doc.chapters[0].points, ['总'])
  assert.deepEqual(doc.chapters[1].points, ['分'])
  assert.equal(doc.chapters[2].extraDetailLines.length, 0)
  // 旧扁平项目
  const flat = parseProjectDoc(DOC)
  assert.deepEqual(flat.chapters.map((c) => [c.depth, c.parentIndex]), [[0, null], [0, null]])
})

test('手稿树读取：无上级的首章缩进自动归顶层，超深缩进钳到第 3 层', () => {
  const raw = TREE
    .replace('- [[总论]]', '  - [[总论]]')
    .replace('    - [[小节 A]]', '        - [[小节 A]]')
  const doc = parseProjectDoc(raw)
  assert.deepEqual(shape(raw), [
    ['总论', 0, null],
    ['第一节', 1, 0],
    ['小节 A', 2, 1],
    ['第二节', 1, 0],
    ['附录', 0, null],
  ])
  // 合法缩进原样解析
  assert.equal(doc.chapters[2].depth, 2)
})

test('更新父章：只改本层头行与细节，子章与缩进原样保留', () => {
  const next = updateChapterInDoc(TREE, 0, { status: '修订', nextStep: '补子章', plannedRefs: ['[[资料#^b1|要点]]'] })
  assert.ok(next.includes('- [[总论]]｜修订｜12000｜作用：提出问题'))
  assert.ok(next.includes('  - 下一步：补子章'))
  assert.ok(next.includes('  - 计划引用：[[资料#^b1|要点]]'))
  assert.ok(next.includes('  - [[第一节]]｜待写｜3000｜作用：分述'))
  assert.ok(next.includes('    - [[小节 A]]｜待写｜800｜作用：细写'))
  const doc = parseProjectDoc(next)
  assert.deepEqual(doc.chapters.map((c) => [c.linkTarget, c.depth]), [
    ['总论', 0], ['第一节', 1], ['小节 A', 2], ['第二节', 1], ['附录', 0],
  ])
  assert.equal(doc.chapters[0].nextStep, '补子章')
  assert.equal(doc.chapters[1].points[0], '分')
  // 更新子章时保留父章缩进格式
  const next2 = updateChapterInDoc(TREE, 1, { status: '草稿', question: '第一节要问什么' })
  assert.ok(next2.includes('  - [[第一节]]｜草稿｜3000｜作用：分述'))
  assert.equal(parseProjectDoc(next2).chapters[1].question, '第一节要问什么')
})

test('moveChapterNode：两行之间重排（保持目标层级）、拖到节点上成为子级、拖到末尾回顶层', () => {
  // 把「第二节」拖到「第一节」前面（before，depth 1）
  const before = moveChapterNode(TREE, 3, 1, 1)
  assert.deepEqual(shape(before), [
    ['总论', 0, null],
    ['第二节', 1, 0],
    ['第一节', 1, 0],
    ['小节 A', 2, 2],
    ['附录', 0, null],
  ])
  // 把「附录」拖到「第一节」上 = 成为它的子章（depth 2，排在已有子章之后）
  const child = moveChapterNode(TREE, 4, 3, 2)
  assert.deepEqual(shape(child), [
    ['总论', 0, null],
    ['第一节', 1, 0],
    ['小节 A', 2, 1],
    ['附录', 2, 1],
    ['第二节', 1, 0],
  ])
  // 把「总论」整棵子树拖到末尾放到顶层
  const toEnd = moveChapterNode(TREE, 0, 1, 0)
  assert.deepEqual(shape(toEnd), [
    ['附录', 0, null],
    ['总论', 0, null],
    ['第一节', 1, 1],
    ['小节 A', 2, 2],
    ['第二节', 1, 1],
  ])
  // 试图拖深到第 4 层：自动钳到第 3 层
  const clamp = moveChapterNode(TREE, 4, 3, 5)
  assert.equal(parseProjectDoc(clamp).chapters[3].depth, 2)
  // 章节行非法时不写回
  const broken = TREE.replace('- [[附录]]｜待写｜1000｜作用：收束', '- [[附录]]｜奇怪状态｜1000｜作用：收束')
  assert.equal(moveChapterNode(broken, 4, 1, 1), broken)
  // 结构行保持不变：正文头行与细节不丢
  assert.ok(child.includes('  - 要点：总'))
  assert.ok(child.includes('    - 要点：分'))
})

test('setChapterDepth：升级把子树挪到原父章之后（后续兄弟仍归原父章），降级成为前一兄弟的子章，超 3 层拒绝', () => {
  // 第一节（depth1）升级到顶层：应排在总论整棵子树之后，第二节仍归总论
  const up = setChapterDepth(TREE, 1, 0)
  assert.deepEqual(shape(up), [
    ['总论', 0, null],
    ['第二节', 1, 0],
    ['第一节', 0, null],
    ['小节 A', 1, 2],
    ['附录', 0, null],
  ])
  // 小节 A（depth2）升级到 depth1：排在父章第一节整棵子树之后，仍是总论的子章
  const up2 = setChapterDepth(TREE, 2, 1)
  assert.deepEqual(shape(up2), [
    ['总论', 0, null],
    ['第一节', 1, 0],
    ['小节 A', 1, 0],
    ['第二节', 1, 0],
    ['附录', 0, null],
  ])
  // 附录（顶层）降级：成为前一兄弟（总论）的最后一个子章（排在第二节之后）
  const down = setChapterDepth(TREE, 4, 1)
  assert.deepEqual(shape(down), [
    ['总论', 0, null],
    ['第一节', 1, 0],
    ['小节 A', 2, 1],
    ['第二节', 1, 0],
    ['附录', 1, 0],
  ])
  // 第一节（depth1）降级到 depth2 会与子章小节 A 超 3 层 → 拒绝
  assert.equal(setChapterDepth(TREE, 1, 2), TREE)
  // 首章无法降级（没有上一兄弟）；顶层无法再升级
  assert.equal(setChapterDepth(TREE, 0, 1), TREE)
  assert.equal(setChapterDepth(TREE, 0, -1), TREE)
  assert.equal(setChapterDepth(TREE, 4, 3), TREE)
  // 非法项目不写
  const broken = TREE.replace('- [[附录]]｜待写｜1000｜作用：收束', '- [[附录]]｜奇怪状态｜1000｜作用：收束')
  assert.equal(setChapterDepth(broken, 4, 1), broken)
})

test('章节间未知行保留；reorderChapters 扁平兼容；删父章连同子章', () => {
  const withComment = TREE.replace('\n- [[附录]]', '\n<!-- 分卷注释 -->\n- [[附录]]')
  const moved = moveChapterNode(withComment, 4, 0, 0)
  assert.ok(moved.includes('<!-- 分卷注释 -->'))
  assert.deepEqual(parseProjectDoc(moved).chapters.map((c) => c.linkTarget), ['附录', '总论', '第一节', '小节 A', '第二节'])

  // 扁平项目沿用旧 reorder 语义
  const flat1 = reorderChapters(DOC, 0, 1)
  assert.deepEqual(parseProjectDoc(flat1).chapters.map((c) => c.linkTarget), ['比较研究', '联邦制历史概况'])
  const flat2 = reorderChapters(DOC, 1, 0)
  assert.deepEqual(parseProjectDoc(flat2).chapters.map((c) => c.linkTarget), ['比较研究', '联邦制历史概况'])

  // 删除父章连带子树
  const removed = removeChapterFromDoc(TREE, 0)
  assert.deepEqual(parseProjectDoc(removed).chapters.map((c) => c.linkTarget), ['附录'])
  assert.ok(removed.includes('## 支撑文档'))
})
