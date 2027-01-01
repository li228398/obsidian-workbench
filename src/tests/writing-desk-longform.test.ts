import test from 'node:test'
import assert from 'node:assert/strict'
import {
  addSupportLinkToDoc,
  appendChapterToDoc,
  appendIdeaLine,
  completeIdeaLine,
  daysSinceStamp,
  defaultIdeasContent,
  defaultProjectContent,
  insertIntoChapterPending,
  makeChapterDetailLines,
  makeChapterHeadLine,
  parseIdeas,
  parseProjectDoc,
  removeIdeaLine,
  reorderChapters,
  setFrontmatterField,
  setProjectStatus,
  setProjectTargetWords,
  touchProjectUpdated,
  updateChapterInDoc,
  updateOutlineField,
} from '../modules/knowledge/ports/02/components/writing-desk/longform/model.ts'
import {
  defaultSettingContent,
  filterSettingNoteCandidates,
  includedNotesInSetting,
  insertNotesIntoReviewSetting,
  isReviewSettingDraft,
  parseSettingPreview,
  removeNoteFromSetting,
  settingWordCount,
} from '../modules/knowledge/ports/02/components/writing-desk/longform/setting-model.ts'

const BASE = [
  '---',
  '类型: 长文作品',
  '状态: 起草',
  '目标字数: 12000',
  '创建: 2026-12-18',
  '更新: 2026-12-18',
  '---',
  '',
  '## 写作纲领',
  '- 核心问题：联邦制为何稳定？',
  '- 目标读者：',
  '- 中心主张：',
  '- 完成标准：',
  '- 不写清单：',
  '',
  '## 章节',
  '',
  '- [[联邦制历史概况]]｜草稿｜3000｜作用：交代历史脉络',
  '  - 要点：起源；转折',
  '  - 下一步：补德国部分',
  '',
  '- [[美国联邦制与德国联邦制比较研究]]｜待写｜4000｜作用：核心比较',
  '',
  '## 支撑文档',
  '- [[研究提纲]]',
  '',
].join('\n')

test('defaultProjectContent: 新建作品只生成索引骨架，不自动建章节', () => {
  const raw = defaultProjectContent({ name: '联邦制比较研究', coreQuestion: '为何稳定？', targetWords: 12000, date: '2026-12-18' })
  const doc = parseProjectDoc(raw)
  assert.equal(doc.hasType, true)
  assert.equal(doc.frontmatter.status, '起草')
  assert.equal(doc.frontmatter.targetWords, 12000)
  assert.equal(doc.chapters.length, 0)
  assert.equal(doc.outlineFields['核心问题'], '为何稳定？')
  assert.equal(defaultIdeasContent(), '# 想法\n\n')
})

test('parseProjectDoc: 解析章节、细节行与支撑文档', () => {
  const doc = parseProjectDoc(BASE)
  assert.equal(doc.hasType, true)
  assert.equal(doc.chapters.length, 2)
  const ch0 = doc.chapters[0]
  assert.equal(ch0.valid, true)
  assert.equal(ch0.displayTitle, '联邦制历史概况')
  assert.equal(ch0.status, '草稿')
  assert.equal(ch0.targetWords, 3000)
  assert.equal(ch0.purpose, '交代历史脉络')
  assert.deepEqual(ch0.points, ['起源', '转折'])
  assert.equal(ch0.nextStep, '补德国部分')
  assert.equal(doc.chapters[1].status, '待写')
  assert.equal(doc.support.length, 1)
  assert.equal(doc.support[0].target, '研究提纲')
})

test('updateChapterInDoc: 只替换目标章节块，其他章节与注释保留', () => {
  const raw = BASE.replace('## 章节\n', '## 章节\n\n<!-- 手写注释：不要删我 -->\n')
  const next = updateChapterInDoc(raw, 0, { status: '修订', nextStep: '补德国案例', blocker: '资料不足' })
  assert.match(next, /<!-- 手写注释：不要删我 -->/)
  const doc = parseProjectDoc(next)
  assert.equal(doc.chapters[0].status, '修订')
  assert.equal(doc.chapters[0].nextStep, '补德国案例')
  assert.equal(doc.chapters[0].blocker, '资料不足')
  assert.equal(doc.chapters[0].purpose, '交代历史脉络')
  assert.equal(doc.chapters[1].status, '待写')
  assert.equal(doc.chapters[1].purpose, '核心比较')
  assert.equal(doc.support[0].target, '研究提纲')
})

test('updateChapterInDoc: 未知细节行保留，清空卡点会删该行', () => {
  const raw = BASE.replace('  - 下一步：补德国部分', '  - 下一步：补德国部分\n  - 自定义：保留我')
  const withBlocker = updateChapterInDoc(raw, 0, { blocker: '等资料' })
  const doc1 = parseProjectDoc(withBlocker)
  assert.equal(doc1.chapters[0].blocker, '等资料')
  assert.ok(withBlocker.includes('  - 自定义：保留我'))
  const cleared = updateChapterInDoc(withBlocker, 0, { blocker: '' })
  const doc2 = parseProjectDoc(cleared)
  assert.equal(doc2.chapters[0].blocker, '')
  assert.ok(cleared.includes('  - 自定义：保留我'))
})

test('updateChapterInDoc / reorderChapters: 解析失败的章节原样返回', () => {
  const broken = BASE.replace('- [[美国联邦制与德国联邦制比较研究]]｜待写｜4000｜作用：核心比较', '- [[美国联邦制与德国联邦制比较研究]]｜奇怪状态｜4000｜作用：核心比较')
  const doc = parseProjectDoc(broken)
  assert.equal(doc.chapters[1].valid, false)
  assert.equal(doc.chapters[1].displayTitle, '美国联邦制与德国联邦制比较研究')
  assert.equal(updateChapterInDoc(broken, 1, { status: '定稿' }), broken)
  assert.equal(reorderChapters(broken, 0, 1), broken)
  assert.equal(updateChapterInDoc(broken, 0, { nextStep: '仍可改有效章' }).includes('仍可改有效章'), true)
})

test('reorderChapters: 只改章节块顺序，不改其他区块与章节内容', () => {
  const next = reorderChapters(BASE, 0, 1)
  const doc = parseProjectDoc(next)
  assert.equal(doc.chapters[0].displayTitle, '美国联邦制与德国联邦制比较研究')
  assert.equal(doc.chapters[1].displayTitle, '联邦制历史概况')
  assert.equal(doc.chapters[1].nextStep, '补德国部分')
  assert.equal(doc.outlineFields['核心问题'], '联邦制为何稳定？')
  assert.equal(doc.support[0].target, '研究提纲')
  assert.equal(reorderChapters(BASE, 0, 0), BASE)
  assert.equal(reorderChapters(BASE, 0, 9), BASE)
})

test('写作纲领与 frontmatter: 只改目标行并保留其他内容', () => {
  const raw = BASE + '\n结尾手写备注\n'
  const withOutline = updateOutlineField(raw, '核心问题', '改后的问题')
  assert.match(withOutline, /- 核心问题：改后的问题/)
  assert.match(withOutline, /结尾手写备注/)
  const withNewField = updateOutlineField(withOutline, '自定字段', 'abc')
  const doc = parseProjectDoc(withNewField)
  assert.equal(doc.outlineFields['自定字段'], 'abc')
  assert.equal(doc.outlineFields['核心问题'], '改后的问题')

  const fm = setFrontmatterField(withNewField, '状态', '修订')
  assert.match(fm, /状态: 修订/)
  assert.equal(parseProjectDoc(setProjectStatus(fm, '搁置')).frontmatter.status, '搁置')
  assert.equal(parseProjectDoc(setProjectTargetWords(fm, null)).frontmatter.targetWords, null)
  assert.equal(parseProjectDoc(setProjectTargetWords(fm, 20000)).frontmatter.targetWords, 20000)
  assert.equal(parseProjectDoc(touchProjectUpdated(fm, '2026-12-19')).frontmatter.updated, '2026-12-19')
})

test('appendChapterToDoc: 追加新章节且不动已有章节', () => {
  const head = makeChapterHeadLine('结论', '待写', 1200, '收束论证')
  const details = makeChapterDetailLines(['总结三点', '  '], '', '先列提纲')
  const next = appendChapterToDoc(BASE, head, details)
  const doc = parseProjectDoc(next)
  assert.equal(doc.chapters.length, 3)
  assert.equal(doc.chapters[2].displayTitle, '结论')
  assert.equal(doc.chapters[2].valid, true)
  assert.equal(doc.chapters[2].targetWords, 1200)
  assert.deepEqual(doc.chapters[2].points, ['总结三点'])
  assert.equal(doc.chapters[2].nextStep, '先列提纲')
  assert.equal(doc.chapters[0].displayTitle, '联邦制历史概况')
})

test('parseIdeas: 区分未归位/已归位并解析来源', () => {
  const raw = [
    '# 想法',
    '',
    '- [ ] 2026-12-18 10:20 ｜ 比较两国的参议院设计 ｜ 来源：[[旧笔记]]',
    '- [x] 2026-12-18 11:00 ｜ 先写历史部分 → [[联邦制历史概况]]',
    '普通正文行不动',
    '',
  ].join('\n')
  const ideas = parseIdeas(raw)
  assert.equal(ideas.length, 2)
  assert.equal(ideas[0].done, false)
  assert.equal(ideas[0].text, '比较两国的参议院设计')
  assert.equal(ideas[0].sourceText, '[[旧笔记]]')
  assert.equal(ideas[0].lineIndex, 2)
  assert.equal(ideas[1].done, true)
  assert.equal(ideas[1].text, '先写历史部分')
  assert.equal(ideas[1].sourceText, '[[联邦制历史概况]]')
})

test('appendIdeaLine / completeIdeaLine / removeIdeaLine: 只增改删目标想法行', () => {
  const first = appendIdeaLine(defaultIdeasContent(), ' 第一个  想法 ', '2026-12-18 09:00', '[[来源A]]')
  assert.match(first, /- \[ \] 2026-12-18 09:00 ｜ 第一个 想法 ｜ 来源：\[\[来源A\]\]/)
  const second = appendIdeaLine(first, '第二个想法', '2026-12-18 09:01')
  const ideas = parseIdeas(second)
  assert.equal(ideas.length, 2)

  const line0 = ideas[0].lineIndex
  const completed = completeIdeaLine(second, line0, '联邦制历史概况')
  assert.match(completed, /- \[x\] 2026-12-18 09:00 ｜ 第一个 想法 → \[\[联邦制历史概况\]\]/)
  assert.match(completed, /第二个想法/)
  const afterDone = parseIdeas(completed)
  assert.equal(afterDone[0].done, true)
  assert.equal(afterDone[1].done, false)
  // 已完成的再次归位不变
  assert.equal(completeIdeaLine(completed, line0, '其他'), completed)

  const remaining = removeIdeaLine(completed, afterDone[1].lineIndex)
  const left = parseIdeas(remaining)
  assert.equal(left.length, 1)
  assert.equal(left[0].text, '第一个 想法')
  assert.equal(removeIdeaLine(remaining, 999), remaining)
})

test('insertIntoChapterPending: 无区块时文末创建，有区块时追加且不重复建标题', () => {
  const base = '# 联邦制历史概况\n\n正文第一段。\n'
  const once = insertIntoChapterPending(base, '补一个重要对照')
  assert.match(once, /## 灵感与待写\n- 补一个重要对照/)
  const twice = insertIntoChapterPending(once, '再加一条')
  const count = (twice.match(/## 灵感与待写/g) ?? []).length
  assert.equal(count, 1)
  assert.match(twice, /- 补一个重要对照\n- 再加一条/)
  // 区块在文中时，应插入到下一个 ## 之前，不影响后续区块
  const mid = '# 文\n\n## 灵感与待写\n- 旧\n\n## 其他\n内容\n'
  const updated = insertIntoChapterPending(mid, '新')
  assert.match(updated, /## 灵感与待写\n- 旧\n- 新\n\n## 其他\n内容/)
  // 代码块伪标题不误判
  const fenced = '# 文\n\n```\n## 灵感与待写\n```\n'
  const fencedOut = insertIntoChapterPending(fenced, '真待写')
  assert.match(fencedOut, /## 灵感与待写\n- 真待写\n$/)
})

test('addSupportLinkToDoc: 已存在的链接不重复添加', () => {
  const next = addSupportLinkToDoc(BASE, '参考书目')
  const doc = parseProjectDoc(next)
  assert.equal(doc.support.length, 2)
  assert.equal(doc.support[1].target, '参考书目')
  assert.equal(addSupportLinkToDoc(next, '研究提纲'), next)
})

test('daysSinceStamp: 按本地日历日算，非法戳与未来日期不抛', () => {
  const today = new Date(2026, 11, 18) // 2026-12-18 本地
  assert.equal(daysSinceStamp('2026-12-18', today), 0)
  assert.equal(daysSinceStamp('2026-12-11', today), 7)
  assert.equal(daysSinceStamp('2026-11-18', today), 30)
  assert.equal(daysSinceStamp('2026-12-20', today), 0, '未来日期夹到 0')
  assert.equal(daysSinceStamp('', today), null)
  assert.equal(daysSinceStamp('不是日期', today), null)
})

test('核心设定: 默认骨架含核心小节与可读提示，不塞假正文', () => {
  const raw = defaultSettingContent()
  assert.match(raw, /^# 核心设定/)
  for (const heading of ['一句话核心', '世界与规则', '人物与关系', '术语与称谓', '时间线与已定事实', '禁忌与待确认']) {
    assert.ok(raw.includes(`## ${heading}`), `缺少小节：${heading}`)
  }
  assert.ok(settingWordCount(raw) > 0)
  const blocks = parseSettingPreview(raw)
  assert.equal(blocks[0].kind, 'quote', '首个 # 核心设定 标题应省略，让侧栏不重复标题')
  assert.ok(blocks.some((b) => b.kind === 'h2' && b.text === '人物与关系'))
})

test('核心设定: 默认创作骨架与综述骨架各司其职', () => {
  const fiction = defaultSettingContent()
  for (const heading of ['一句话核心', '世界与规则', '人物与关系', '术语与称谓', '时间线与已定事实', '禁忌与待确认']) {
    assert.ok(fiction.includes(`## ${heading}`), `创作骨架缺少小节：${heading}`)
  }
  assert.ok(!fiction.includes('证据与资料来源'))
  const review = defaultSettingContent('review')
  assert.match(review, /^# 核心设定/)
  for (const heading of ['主题与核心问题', '范围与边界', '核心论点', '结构与论证顺序', '证据与资料来源', '关键概念与口径', '争议、反例与空白', '引用与更新约定']) {
    assert.ok(review.includes(`## ${heading}`), `综述骨架缺少小节：${heading}`)
  }
  assert.ok(!review.includes('人物与关系'), '综述不应要求虚构人物设定')
  assert.ok(review.includes('主要笔记 / 高亮块入口'), '综述骨架要引导从仓库笔记取材')
  assert.ok(settingWordCount(defaultSettingContent('fiction')) > 0 && settingWordCount(review) > 0)
})

test('核心设定预览: 解析标题/列表/引用/段落，跳过空列表与 CRLF', () => {
  const raw = [
    '# 核心设定',
    '',
    '## 人物与关系',
    '- 林雾：主角，怕水',
    '* 沈岚：导师',
    '> 学院钟楼永远比现实慢七分钟',
    '普通段落说明',
    '',
  ].join('\r\n')
  const blocks = parseSettingPreview(raw)
  assert.deepEqual(blocks.map((b) => b.kind), ['h2', 'li', 'li', 'quote', 'p'])
  assert.equal(blocks[1].text, '林雾：主角，怕水')
  assert.equal(blocks[2].text, '沈岚：导师')
  assert.equal(blocks[3].text, '学院钟楼永远比现实慢七分钟')
  // 空文件 / 只有标题不报错
  assert.deepEqual(parseSettingPreview(''), [])
  assert.deepEqual(parseSettingPreview('# 核心设定\n\n- \n'), [])
  // 正文的 # 标题不误当首标题省掉
  const named = parseSettingPreview('# 圣山学院\n\n## 规则\n- 钟楼')
  assert.equal(named[0].kind, 'h1')
  assert.equal(named[0].text, '圣山学院')
})

test('综述核心设定: 选择笔记后写入「纳入哪些笔记」的嵌套 wikilink，可移除且幂等', () => {
  const review = defaultSettingContent('review')
  assert.equal(isReviewSettingDraft(review), true)
  assert.equal(isReviewSettingDraft(defaultSettingContent('fiction')), false)

  const next = insertNotesIntoReviewSetting(review, [
    { path: '资料/目录树与高频工作台.md', title: '目录树与高频工作台' },
    { path: '资料/黎明之前 设定.md' },
  ])
  assert.match(next, /- 纳入哪些笔记 \/ 时间 \/ 主题：\n  - \[\[资料\/目录树与高频工作台\|目录树与高频工作台\]\]\n  - \[\[资料\/黎明之前 设定\|黎明之前 设定\]\]/)
  assert.deepEqual(includedNotesInSetting(next), [
    { target: '资料/目录树与高频工作台', title: '目录树与高频工作台' },
    { target: '资料/黎明之前 设定', title: '黎明之前 设定' },
  ])
  // 重复加入同一篇不重复写、不改动其他内容
  assert.equal(insertNotesIntoReviewSetting(next, [{ path: '资料/目录树与高频工作台.md' }]), next)

  const removed = removeNoteFromSetting(next, '资料/目录树与高频工作台')
  assert.ok(!removed.includes('目录树与高频工作台'))
  assert.ok(removed.includes('[[资料/黎明之前 设定|黎明之前 设定]]'))
  assert.equal(removeNoteFromSetting(removed, '不存在/笔记'), removed)

  // 用户删掉了占位行但还有「范围与边界」小节 → 自动补回占位行并写入
  const withoutSlot = review.replace('- 纳入哪些笔记 / 时间 / 主题：\n', '')
  const rebuilt = insertNotesIntoReviewSetting(withoutSlot, [{ path: '资料/A.md', title: 'A' }])
  assert.match(rebuilt, /## 范围与边界\n\n- 纳入哪些笔记 \/ 时间 \/ 主题：\n  - \[\[资料\/A\|A\]\]/)
  // 连小节都没有 → 文末补小节，不报错
  const bare = insertNotesIntoReviewSetting('# 核心设定', [{ path: 'B.md', title: 'B' }])
  assert.match(bare, /## 范围与边界\n- 纳入哪些笔记 \/ 时间 \/ 主题：\n  - \[\[B\|B\]\]/)
})

test('综述核心设定: 笔记候选跳过内部文件/本作品/已纳入，按关键词与修改时间排序', () => {
  const files = [
    { path: '资料/目录树.md', basename: '目录树', mtime: 100 },
    { path: '资料/目录树进阶.md', basename: '目录树进阶', mtime: 300 },
    { path: '方案/目录树方案.md', basename: '目录树方案', mtime: 500 },
    { path: 'E长文写作/综述/_设定.md', basename: '_设定', mtime: 999 },
    { path: '某作品/正文.md', basename: '正文', mtime: 999 },
    { path: '.trash/旧.md', basename: '旧', mtime: 999 },
  ]
  const all = filterSettingNoteCandidates(files, '', { excludeUnder: '某作品' })
  assert.deepEqual(all.map((n) => n.title), ['目录树方案', '目录树进阶', '目录树'])
  const hits = filterSettingNoteCandidates(files, '目录树', { included: ['资料/目录树进阶.md'] })
  assert.deepEqual(hits.map((n) => n.path), ['方案/目录树方案.md', '资料/目录树.md'])
  const byPath = filterSettingNoteCandidates(files, '方案/')
  assert.deepEqual(byPath.map((n) => n.title), ['目录树方案'])
})