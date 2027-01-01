/**
 * 整理台 · 长期文件夹分类参考 + D→A 落位 + 未完成白名单纯逻辑单测（2027-01-01）。
 * 不 import obsidian；覆盖编号冲突/漂移、修正记录、建议归属匹配、落位草案与冲突/阻断、白名单边界。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildClassificationReference,
  normalizeSuggestion,
  parseCorrections,
  parseNumberPrefix,
  resolveSuggestion,
  stripNumberPrefix,
  CLASSIFICATION_A_ROOT,
} from '../modules/knowledge/ports/02/components/writing-desk/organize/classification.ts'
import {
  buildMovePlan,
  buildPlacementItem,
  buildPlacementItems,
  isExcludedPlacementPath,
  summarizePlacement,
  type PlacementSource,
} from '../modules/knowledge/ports/02/components/writing-desk/organize/placement.ts'
import {
  inIncompleteScope,
  isExcluded,
  markIncomplete,
  type IncompleteMarkCfg,
} from '../modules/changelog/ports/01/core/incomplete-mark.ts'
import {
  DEFAULT_ORGANIZE_CONFIG,
  normalizeOrganizeConfig,
  parseBlockedZonesInput,
} from '../modules/knowledge/ports/02/components/writing-desk/organize/organize-config.ts'
import {
  normalizeExtractedEntryContent,
  parseCollectionDocument,
  removeCollectionEntries,
} from '../modules/knowledge/ports/02/components/writing-desk/organize/collection.ts'
import {
  blockedSuggestionZone,
  formatDraftBase,
  sanitizeFilenameBase,
} from '../modules/knowledge/ports/02/components/writing-desk/organize/placement.ts'
import {
  applyPlacementMoves,
  undoPlacementRecord,
} from '../modules/knowledge/ports/02/components/writing-desk/organize/placement-executor.ts'
import { scanClassificationReference } from '../modules/knowledge/ports/02/components/writing-desk/organize/classification-scan.ts'

function makeRef() {
  return buildClassificationReference(
    CLASSIFICATION_A_ROOT,
    [
      'A永久笔记/12 历史/12.1 中国行政/12.1.2 秦汉.md',
      'A永久笔记/12 历史/12.1 中国行政/12.1.3 隋唐.md',
      'A永久笔记/12 历史/12.2 甲.md',
      'A永久笔记/12 历史/12.2 乙.md',
      'A永久笔记/12 历史/12.3 制度/13.1 漂移.md',
      'A永久笔记/无编号分类/随便.md',
      'B日常笔记/不该进树.md',
    ],
    [
      'A永久笔记',
      'A永久笔记/12 历史',
      'A永久笔记/12 历史/12.1 中国行政',
      'A永久笔记/12 历史/12.3 制度',
      'A永久笔记/无编号分类',
      'A永久笔记/空的分类',
      'B日常笔记',
    ],
    '# 编号修正记录\n12.1 中国行政 -> 12.1 中国行政治理（更名）\n12.2 甲 => 12.2 甲类（合并）\n2026-12-31 手工记录',
    1700000000000,
  )
}

test('classification: 编号前缀与去编号', () => {
  assert.equal(parseNumberPrefix('12.1中国行政'), '12.1')
  assert.equal(parseNumberPrefix('12 历史'), '12')
  assert.equal(parseNumberPrefix('无编号'), undefined)
  assert.equal(parseNumberPrefix('1.2.3测试'), '1.2.3')
  assert.equal(stripNumberPrefix('12.1.2 秦汉.md'), '秦汉')
  assert.equal(stripNumberPrefix('12.1中国行政'), '中国行政')
  assert.equal(stripNumberPrefix(''), '')
})

test('classification: 只读建树、统计、编号冲突与漂移', () => {
  const ref = makeRef()
  assert.equal(ref.root, 'A永久笔记')
  assert.equal(ref.fileCount, 6)
  assert.ok(ref.folderPaths.includes('12 历史/12.1 中国行政'))
  assert.ok(ref.folderPaths.includes('空的分类'))
  assert.ok(!ref.filePaths.some((p) => p.startsWith('B日常笔记')))

  const hist = ref.tree.children.find((c) => c.relPath === '12 历史')
  assert.ok(hist)
  assert.equal(hist?.number, '12')
  assert.deepEqual(hist?.children.map((c) => c.relPath), ['12 历史/12.1 中国行政', '12 历史/12.3 制度'])
  const c12 = hist?.children.find((c) => c.relPath === '12 历史/12.1 中国行政')
  assert.deepEqual(c12?.files, ['12 历史/12.1 中国行政/12.1.2 秦汉.md', '12 历史/12.1 中国行政/12.1.3 隋唐.md'])

  const dup = ref.issues.filter((i) => i.kind === 'duplicate-number')
  assert.equal(dup.length, 1)
  assert.equal(dup[0].number, '12.2')
  assert.equal(dup[0].parentRel, '12 历史')
  assert.equal(dup[0].paths.length, 2)

  const drift = ref.issues.filter((i) => i.kind === 'prefix-mismatch')
  assert.equal(drift.length, 1)
  assert.equal(drift[0].number, '13.1')
  assert.ok(drift[0].message.includes('12.3 制度'))
})

test('classification: 编号修正记录解析与修正文件', () => {
  const parsed = parseCorrections('# 标题\n12.1 中国行政 -> 12.1 中国行政治理（更名）\n随便一行无箭头\nA/B => C/D')
  assert.equal(parsed.length, 3)
  assert.equal(parsed[0].from, '12.1 中国行政')
  assert.equal(parsed[0].to, '12.1 中国行政治理')
  assert.equal(parsed[0].note, '更名')
  assert.equal(parsed[1].raw, '随便一行无箭头')
  assert.equal(parsed[1].from, undefined)
  assert.equal(parsed[2].to, 'C/D')
  const ref = makeRef()
  assert.equal(ref.corrections.length, 3)
})

test('classification: 建议归属归一化与匹配（已有/唯一同名/新建/空）', () => {
  const ref = makeRef()
  assert.equal(normalizeSuggestion('A永久笔记/12 历史/12.1 中国行政/', ref.root), '12 历史/12.1 中国行政')
  assert.equal(normalizeSuggestion('A/12 历史/12.1 中国行政', ref.root), '12 历史/12.1 中国行政')
  assert.equal(normalizeSuggestion('12 历史/12.3 制度/某文件.md', ref.root), '12 历史/12.3 制度')
  assert.equal(normalizeSuggestion('A永久笔记', ref.root), '')

  const exact = resolveSuggestion(ref, 'A永久笔记/12 历史/12.1 中国行政')
  assert.equal(exact.status, 'existing')
  assert.equal(exact.targetRel, '12 历史/12.1 中国行政')
  assert.equal(exact.targetFolder, 'A永久笔记/12 历史/12.1 中国行政')

  // 完整路径不存在，但 basename 在 A 中唯一命中
  const byBase = resolveSuggestion(ref, '旧根/12.1 中国行政')
  assert.equal(byBase.status, 'existing')
  assert.equal(byBase.targetRel, '12 历史/12.1 中国行政')
  assert.ok(byBase.message.includes('按名称匹配'))

  const neu = resolveSuggestion(ref, '12 历史/12.9 新分类')
  assert.equal(neu.status, 'new')
  assert.equal(neu.targetRel, '12 历史/12.9 新分类')
  assert.ok(neu.message.includes('暂无此分类'))

  const empty = resolveSuggestion(ref, '')
  assert.equal(empty.status, 'empty')
  assert.equal(empty.targetRel, '')
})

test('placement: 已有文件夹续号、兼容编号保留、非编号目录', () => {
  const ref = makeRef()
  const src = (over: Partial<PlacementSource>): PlacementSource => ({
    path: 'D待审查中转/明清.md',
    basename: '明清',
    title: '明清',
    suggested: 'A永久笔记/12 历史/12.1 中国行政',
    rationale: '按主题归入中国行政',
    sourceFile: '某来源.md',
    review: '已审查',
    words: 1200,
    ...over,
  })

  const it = buildPlacementItem(ref, src({}))
  assert.equal(it.status, 'existing')
  assert.equal(it.targetRel, '12 历史/12.1 中国行政')
  assert.equal(it.number, '12.1.4')
  assert.equal(it.draftName, '12.1.4明清.md')
  assert.equal(it.draftPath, 'A永久笔记/12 历史/12.1 中国行政/12.1.4明清.md')
  assert.equal(it.createsFolder, false)
  assert.equal(it.blocked, false)
  assert.equal(it.conflict, '')
  assert.equal(it.selectable, true)
  assert.equal(it.review, '已审查')

  // 已有兼容编号：保留原文件名（不重复加号）
  const keep = buildPlacementItem(ref, src({
    path: 'D待审查中转/12.1.2旧文.md',
    basename: '12.1.2旧文',
    title: '旧文',
  }))
  assert.equal(keep.draftName, '12.1.2旧文.md')

  // 建议新建带编号文件夹：在建议新文件夹下从 .1 续号
  const neu = buildPlacementItem(ref, src({
    path: 'D待审查中转/新文.md',
    basename: '新文',
    title: '新文',
    suggested: '12 历史/12.9 新分类',
  }))
  assert.equal(neu.status, 'new')
  assert.equal(neu.createsFolder, true)
  assert.equal(neu.targetFolder, 'A永久笔记/12 历史/12.9 新分类')
  assert.equal(neu.draftName, '12.9.1新文.md')
  assert.equal(neu.selectable, true)

  // 无编号目标文件夹：不伪造编号
  const noNum = buildPlacementItem(ref, src({
    path: 'D待审查中转/随便2.md',
    basename: '随便2',
    title: '随便2',
    suggested: '无编号分类',
  }))
  assert.equal(noNum.status, 'existing')
  assert.equal(noNum.number, undefined)
  assert.equal(noNum.draftName, '随便2.md')
})

test('placement: 禁区、说明文件、空归属阻断且不可勾选', () => {
  const ref = makeRef()
  const blockedZones = [
    'D待审查中转/待人工判定/a.md',
    'D待审查中转/架空创作（不进A）/b.md',
    'D待审查中转/架空创作(不进A)/c.md',
    'D待审查中转/AI生成文档/d.md',
    'D待审查中转/_说明清单.md',
  ]
  for (const p of blockedZones) {
    const zone = isExcludedPlacementPath(p)
    assert.equal(zone.blocked, true, p)
    const it = buildPlacementItem(ref, {
      path: p,
      basename: p.split('/').pop()!.replace(/\.md$/, ''),
      title: '测试',
      suggested: '12 历史/12.1 中国行政',
    })
    assert.equal(it.blocked, true, p)
    assert.equal(it.selectable, false, p)
    assert.ok(it.blockedReason.length > 0)
  }
  assert.equal(isExcludedPlacementPath('D待审查中转/正常/x.md').blocked, false)

  const empty = buildPlacementItem(ref, { path: 'D待审查中转/无归属.md', basename: '无归属', title: '无归属' })
  assert.equal(empty.status, 'empty')
  assert.equal(empty.blocked, true)
  assert.equal(empty.blockedReason.includes('建议归属'), true)
  assert.equal(empty.selectable, false)
  assert.equal(empty.draftPath, '')
})

test('placement: 目标已存在/目标为文件夹/批内同路径冲突与摘要', () => {
  const ref = makeRef()
  const conflictExisting = buildPlacementItem(ref, {
    path: 'D待审查中转/12.1.3 隋唐.md',
    basename: '12.1.3 隋唐',
    title: '隋唐',
    suggested: '12 历史/12.1 中国行政',
  })
  assert.ok(conflictExisting.conflict.includes('目标已存在'))
  assert.equal(conflictExisting.selectable, false)

  // 目标文件夹同名（极端：文件草案名恰好等于 A 中某文件夹路径）不应在待落位时静默覆盖
  const conflictFolder = buildPlacementItem(ref, {
    path: 'D待审查中转/目录撞名.md',
    basename: '目录撞名',
    title: '目录撞名',
    suggested: '12 历史/12.1 中国行政',
  })
  assert.equal(conflictFolder.conflict, '')
  assert.equal(conflictFolder.selectable, true)

  const items = buildPlacementItems(ref, [
    {
      path: 'D待审查中转/一.md', basename: '12.1.4同题', title: '同题', suggested: '12 历史/12.1 中国行政',
    },
    {
      path: 'D待审查中转/二.md', basename: '12.1.4同题', title: '同题', suggested: '12 历史/12.1 中国行政',
    },
    {
      path: 'D待审查中转/三.md', basename: '12.1.4同题', title: '同题', suggested: '12 历史/12.1 中国行政',
    },
  ])
  // 三条都会落到 12.1.4同题.md（同号同标题）：全部判为批内冲突
  for (const it of items) {
    assert.ok(it.conflict.includes('同批次'), it.path)
    assert.equal(it.selectable, false)
  }
  const sum = summarizePlacement(items)
  assert.equal(sum.total, 3)
  assert.equal(sum.conflict, 3)
  assert.equal(sum.selectable, 0)

  const mixed = buildPlacementItems(ref, [
    { path: 'D待审查中转/甲.md', basename: '甲', title: '甲', suggested: '12 历史/12.1 中国行政' },
    { path: 'D待审查中转/待人工判定/乙.md', basename: '乙', title: '乙', suggested: '12 历史/12.1 中国行政' },
    { path: 'D待审查中转/丙.md', basename: '丙', title: '丙', suggested: '12 历史/12.9 新分类' },
  ])
  const ms = summarizePlacement(mixed)
  assert.equal(ms.total, 3)
  assert.equal(ms.existing, 2)
  assert.equal(ms.neu, 1)
  assert.equal(ms.blocked, 1)
  assert.equal(ms.selectable, 2)
  const moves = buildMovePlan(mixed, [mixed[0].path, mixed[1].path, mixed[2].path, '不存在.md'])
  // 阻断项被过滤，只输出可落位的 2 条
  assert.equal(moves.length, 2)
  assert.deepEqual(moves.map((m) => m.from), [mixed[0].path, mixed[2].path])
})

function cfg(over: Partial<IncompleteMarkCfg> = {}): IncompleteMarkCfg {
  return {
    targetWords: 1000,
    includeFolders: [],
    excludeFolders: ['C未完成笔记/归档排除'],
    excludeTags: ['模板'],
    ignoredPaths: ['A永久笔记/手动忽略.md'],
    ...over,
  }
}

test('incomplete: 白名单范围判定与边界', () => {
  const c = cfg({ includeFolders: ['A永久笔记', ' /B日常笔记/ ', 'C未完成笔记'] })
  assert.equal(inIncompleteScope('A永久笔记/x.md', c), true)
  assert.equal(inIncompleteScope('B日常笔记/sub/y.md', c), true)
  assert.equal(inIncompleteScope('C未完成笔记/z.md', c), true)
  assert.equal(inIncompleteScope('A永久笔记2/x.md', c), false)
  assert.equal(inIncompleteScope('D待审查中转/w.md', c), false)
  assert.equal(inIncompleteScope('A永久笔记.md', c), false)
  // 取消白名单 = 全库
  const off = cfg({ includeFolders: [] })
  assert.equal(inIncompleteScope('D待审查中转/w.md', off), true)
})

test('incomplete: 排除顺序 不在范围 > 忽略 > 排除文件夹 > 排除标签', () => {
  const c = cfg({ includeFolders: ['A永久笔记'] })
  assert.equal(isExcluded('D待审查中转/x.md', [], c), true)
  assert.equal(isExcluded('A永久笔记/手动忽略.md', [], c), true)
  assert.equal(isExcluded('C未完成笔记/归档排除/a.md', [], c), true)
  assert.equal(isExcluded('A永久笔记/甲.md', ['#模板'], c), true)
  assert.equal(isExcluded('A永久笔记/甲.md', ['模板'], c), true)
  assert.equal(isExcluded('A永久笔记/甲.md', ['普通'], c), false)
  assert.equal(isExcluded('A永久笔记/归档排除2/a.md', ['普通'], c), false)

  // 取消白名单后，原范围外路径恢复按旧规则判定
  const off = cfg({ includeFolders: [] })
  assert.equal(isExcluded('D待审查中转/x.md', ['普通'], off), false)
  assert.equal(isExcluded('D待审查中转/x.md', ['模板'], off), true)
})

test('incomplete: markIncomplete 在白名单内/外与取消白名单后的行为', () => {
  const scoped = cfg({ includeFolders: ['A永久笔记'] })
  const inScope = markIncomplete({ path: 'A永久笔记/甲.md', words: 250, tags: [] }, scoped)
  assert.equal(inScope.incomplete, true)
  assert.equal(inScope.reason, 'incomplete')
  assert.equal(inScope.pct, 25)
  const done = markIncomplete({ path: 'A永久笔记/达标.md', words: 1200, tags: [] }, scoped)
  assert.equal(done.incomplete, false)
  assert.equal(done.reason, 'done')

  const outScope = markIncomplete({ path: 'D待审查中转/x.md', words: 10, tags: [] }, scoped)
  assert.equal(outScope.incomplete, false)
  assert.equal(outScope.tier, 0)
  assert.equal(outScope.reason, 'excluded')

  // 取消白名单：同一条范围外笔记回到旧行为，会被判为未完成
  const free = markIncomplete({ path: 'D待审查中转/x.md', words: 10, tags: [] }, cfg({ includeFolders: [] }))
  assert.equal(free.incomplete, true)
  assert.equal(free.reason, 'incomplete')
})

test('organize-config: 默认贴合真实库、归一化与清空阻断区', () => {
  const d = DEFAULT_ORGANIZE_CONFIG
  assert.equal(d.aRoot, 'A永久笔记')
  assert.equal(d.dRoot, 'D待审查中转')
  assert.equal(d.collectionMarker, '原文件')
  assert.equal(d.parseCollections, true)
  assert.equal(d.autoNumberNewFolders, true)
  assert.deepEqual(d.blockedZones, ['待人工判定', '架空创作（不进A）', '架空创作(不进A)', 'AI生成文档'])

  const custom = normalizeOrganizeConfig({
    aRoot: '/长期笔记/',
    dRoot: '收件箱//待审',
    correctionFile: '记录.txt',
    parseCollections: false,
    collectionMarker: '## 原文件：',
    autoNumberNewFolders: false,
    filenameTemplate: '{number}-{title}',
    maxFilenameLength: 999,
    blockedZones: '待判定, 草稿\n待判定',
  })
  assert.equal(custom.aRoot, '长期笔记')
  assert.equal(custom.dRoot, '收件箱/待审')
  assert.equal(custom.correctionFile, '记录.txt')
  assert.equal(custom.parseCollections, false)
  assert.equal(custom.collectionMarker, '原文件')
  assert.equal(custom.autoNumberNewFolders, false)
  assert.equal(custom.filenameTemplate, '{number}-{title}')
  assert.equal(custom.maxFilenameLength, 120)
  assert.deepEqual(custom.blockedZones, ['待判定', '草稿'])

  assert.deepEqual(parseBlockedZonesInput('甲，乙\n丙\n\n甲'), ['甲', '乙', '丙'])
  const cleared = normalizeOrganizeConfig({ blockedZones: [] })
  assert.deepEqual(cleared.blockedZones, [])
  const fallback = normalizeOrganizeConfig(null)
  assert.equal(fallback.aRoot, 'A永久笔记')
  assert.equal(fallback.dRoot, 'D待审查中转')
})

test('classification: 年份标题不误剥编号；修正记录分节、保留空白差异并核对已应用', () => {
  assert.equal(stripNumberPrefix('1980年代的国力、州资源主权与联邦制'), '1980年代的国力、州资源主权与联邦制')
  assert.equal(stripNumberPrefix('2.1. 3暴力冲突与长期政治发展'), '暴力冲突与长期政治发展')
  assert.equal(stripNumberPrefix('12.1.2 秦汉'), '秦汉')

  const text = [
    '===== 编号修正记录 =====',
    '',
    '-- A 命名瑕疵修正 (2 项) --',
    '10.4.13央地统治风险&  ->  10.4.13央地统治风险',
    '（B）《美国行政法  上  王名扬著》  ->  （B）《美国行政法 上 王名扬著》',
    '',
    '-- B 目录重排 (1 项) --',
    '0dataview  ->  B0 dataview',
    '',
    'wikilink 同步受影响文件数: 16',
  ].join('\n')
  const parsed = parseCorrections(text)
  assert.equal(parsed.length, 3)
  assert.equal(parsed[0].section, 'A 命名瑕疵修正 (2 项)')
  assert.equal(parsed[0].from, '10.4.13央地统治风险&')
  assert.equal(parsed[0].to, '10.4.13央地统治风险')
  assert.equal(parsed[1].to, '（B）《美国行政法 上 王名扬著》')
  assert.equal(parsed[2].section, 'B 目录重排 (1 项)')

  const ref = buildClassificationReference(
    'A永久笔记',
    ['A永久笔记/10央地/10.4.13央地统治风险.md', 'A永久笔记/10央地/（B）《美国行政法 上 王名扬著》.md'],
    ['A永久笔记', 'A永久笔记/10央地'],
    text,
    1,
  )
  assert.equal(ref.corrections[0].applied, true)
  assert.equal(ref.corrections[1].applied, true)
  assert.equal(ref.corrections[2].applied, undefined)
})

test('classification: 建议新建分类自动按父级续号，可关闭；禁区别名与建议新建标记', () => {
  const ref = makeRef()
  const auto = resolveSuggestion(ref, '12 历史/新分类')
  assert.equal(auto.status, 'new')
  assert.equal(auto.targetRel, '12 历史/12.4新分类')
  assert.ok(auto.message.includes('续号'))
  const off = resolveSuggestion(ref, '12 历史/新分类', { autoNumberNewFolders: false })
  assert.equal(off.targetRel, '12 历史/新分类')

  assert.equal(normalizeSuggestion('（建议新建）大航天与科幻'), '大航天与科幻')
  const special = resolveSuggestion(ref, 'A永久笔记/（待人工判定）')
  assert.equal(special.status, 'new')
  assert.equal(blockedSuggestionZone(special.suggested, DEFAULT_ORGANIZE_CONFIG.blockedZones), '待人工判定')
  assert.equal(blockedSuggestionZone('（架空创作（不进A））', DEFAULT_ORGANIZE_CONFIG.blockedZones), '架空创作（不进A）')
})

test('collection: 解析合集条目、保留正文与原顺序，精确移除单条 / 全部移除', () => {
  const raw = [
    '# 5联邦制 合集 01',
    '',
    '> 引用列表',
    '',
    '## 原文件：甲文',
    '',
    '---',
    '标题: 甲:文|题?',
    '建议归属: A永久笔记/12 历史/12.1 中国行政',
    '来源文件: C/a.md',
    '字数: 123',
    '判定依据: 关键词甲',
    '审查状态: 待审查',
    '---',
    '',
    '# 甲:文|题?',
    '',
    '正文甲',
    '',
    '---',
    '',
    '## 原文件：乙文',
    '',
    '---',
    '标题: 1980年代的国力',
    '建议归属: A永久笔记/12 历史/12.1 中国行政',
    '审查状态: 待审查',
    '---',
    '',
    '# 1980年代的国力',
    '',
    '正文乙',
    '',
    '---',
    '',
  ].join('\n')
  const parsed = parseCollectionDocument(raw)
  assert.equal(parsed.isCollection, true)
  assert.equal(parsed.entries.length, 2)
  const [a, b] = parsed.entries
  assert.equal(a.index, 1)
  assert.equal(a.originalFile, '甲文')
  assert.equal(a.title, '甲:文|题?')
  assert.equal(a.suggested, 'A永久笔记/12 历史/12.1 中国行政')
  assert.equal(a.rationale, '关键词甲')
  assert.equal(a.words, 123)
  assert.ok(a.content.startsWith('---\n标题:'))
  assert.ok(a.content.includes('正文甲'))
  assert.ok(!a.content.includes('## 原文件：'))
  assert.ok(!a.content.includes('正文乙'))
  assert.ok(a.line >= 5)
  assert.ok(b.line > a.line)
  assert.equal(b.title, '1980年代的国力')
  assert.equal(b.words, b.bodyChars)
  assert.equal(normalizeExtractedEntryContent(a.content).endsWith('\n'), true)

  const one = removeCollectionEntries(raw, [1])
  assert.equal(one.removed, 1)
  assert.equal(one.remaining, 1)
  assert.equal(one.allRemoved, false)
  assert.ok(!one.content.includes('## 原文件：甲文'))
  assert.ok(one.content.includes('## 原文件：乙文'))
  const reparsed = parseCollectionDocument(one.content)
  assert.equal(reparsed.entries.length, 1)
  assert.equal(reparsed.entries[0].title, '1980年代的国力')

  const mid = removeCollectionEntries(raw, [2])
  assert.equal(mid.remaining, 1)
  assert.equal(parseCollectionDocument(mid.content).entries.length, 1)
  assert.equal(parseCollectionDocument(mid.content).entries[0].title, '甲:文|题?')

  const all = removeCollectionEntries(raw, [1, 2])
  assert.equal(all.allRemoved, true)
  assert.equal(all.content, '')
})

test('placement: 合集条目批量连续续号、非法文件名清洗、数字开头标题留空格', () => {
  const ref = makeRef()
  const items = buildPlacementItems(ref, [
    {
      id: '合集01.md::1', sourceKind: 'collection', path: 'D待审查中转/合集01.md', line: 5,
      entryIndex: 1, originalFile: '甲文', basename: '合集01', title: '甲:文|题?',
      suggested: 'A永久笔记/12 历史/12.1 中国行政', review: '待审查', words: 123,
    },
    {
      id: '合集01.md::2', sourceKind: 'collection', path: 'D待审查中转/合集01.md', line: 20,
      entryIndex: 2, originalFile: '乙文', basename: '合集01', title: '1980年代的国力',
      suggested: 'A永久笔记/12 历史/12.1 中国行政',
    },
    {
      id: '合集01.md::3', sourceKind: 'collection', path: 'D待审查中转/合集01.md', line: 40,
      entryIndex: 3, originalFile: '丙文', basename: '合集01', title: '同题',
      suggested: 'A永久笔记/12 历史/12.1 中国行政',
    },
  ])
  assert.equal(items.length, 3)
  assert.equal(items[0].number, '12.1.4')
  assert.equal(items[0].draftName, '12.1.4甲：文｜题？.md')
  assert.equal(items[1].number, '12.1.5')
  assert.equal(items[1].draftName, '12.1.5 1980年代的国力.md')
  assert.equal(items[2].number, '12.1.6')
  assert.equal(items[2].draftName, '12.1.6同题.md')
  for (const it of items) {
    assert.equal(it.conflict, '')
    assert.equal(it.selectable, true)
    assert.equal(it.sourceKind, 'collection')
    assert.equal(it.id.startsWith('合集01.md::'), true)
  }
  const moves = buildMovePlan(items, ['合集01.md::2'])
  assert.equal(moves.length, 1)
  assert.equal(moves[0].kind, 'collection')
  assert.equal(moves[0].entryIndex, 2)
  assert.equal(moves[0].from, 'D待审查中转/合集01.md')
  assert.equal(moves[0].to, 'A永久笔记/12 历史/12.1 中国行政/12.1.5 1980年代的国力.md')

  assert.equal(sanitizeFilenameBase('a'.repeat(200), 80).length, 80)
  assert.equal(formatDraftBase('{number}-{title}', '12.1.4', '明清'), '12.1.4-明清.md')
  assert.equal(formatDraftBase('{number}{title}', undefined, '随便2'), '随便2.md')
})

test('placement: 建议归属指向禁区也阻断；未编号目录同名仍判批内冲突', () => {
  const ref = makeRef()
  const blocked = buildPlacementItem(ref, {
    path: 'D待审查中转/正常/某文.md', basename: '某文', title: '某文',
    suggested: 'A永久笔记/（待人工判定）',
  })
  assert.equal(blocked.blocked, true)
  assert.ok(blocked.blockedReason.includes('禁区'))
  assert.equal(blocked.selectable, false)

  const allowed = buildPlacementItem(ref, {
    path: 'D待审查中转/正常/某文.md', basename: '某文', title: '某文',
    suggested: 'A永久笔记/12 历史/12.1 中国行政',
  }, {
    ...DEFAULT_ORGANIZE_CONFIG,
    blockedZones: ['自定义禁区'],
  })
  assert.equal(allowed.selectable, true)

  const dups = buildPlacementItems(ref, [
    { path: 'D待审查中转/甲.md', basename: '甲', title: '同名', suggested: '无编号分类' },
    { path: 'D待审查中转/乙.md', basename: '乙', title: '同名', suggested: '无编号分类' },
  ])
  for (const it of dups) {
    assert.ok(it.conflict.includes('同批次'), it.id)
    assert.equal(it.selectable, false)
  }
})

/** 内存版 Obsidian vault + adapter（仅实现落位执行器用到的最小接口） */
function makeMemoryApp(initialFiles: Record<string, string>) {
  const files = new Map<string, string>(Object.entries(initialFiles))
  const folders = new Set<string>()
  const adapterFiles = new Map<string, string>()
  const adapterFolders = new Set<string>()
  const failModify = { value: false }
  const app: any = {
    vault: {
      getAbstractFileByPath(p: string) {
        if (folders.has(p)) return { path: p, children: [] }
        if (files.has(p)) return { path: p }
        return null
      },
      async createFolder(p: string) {
        folders.add(p)
      },
      async create(p: string, data: string) {
        if (files.has(p)) throw new Error('File already exists')
        files.set(p, data)
        return { path: p }
      },
      async read(f: any) {
        return files.get(f.path) ?? ''
      },
      async modify(f: any, data: string) {
        if (failModify.value) throw new Error('模拟写入失败')
        files.set(f.path, data)
      },
      async delete(f: any) {
        files.delete(f.path)
      },
      async rename(f: any, to: string) {
        const data = files.get(f.path)
        files.delete(f.path)
        files.set(to, data ?? '')
      },
      adapter: {
        async exists(p: string) {
          return adapterFiles.has(p) || adapterFolders.has(p)
        },
        async mkdir(p: string) {
          adapterFolders.add(p)
        },
        async write(p: string, data: string) {
          const parent = p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : ''
          if (parent && !adapterFolders.has(parent)) throw new Error('parent missing')
          adapterFiles.set(p, data)
        },
        async read(p: string) {
          return adapterFiles.get(p) ?? ''
        },
        async remove(p: string) {
          adapterFiles.delete(p)
        },
      },
    },
  }
  return { app, files, adapterFiles, failModify }
}

const EXEC_COLLECTION = [
  '# 合集 01',
  '',
  '## 原文件：甲文',
  '',
  '---',
  '标题: 甲文',
  '建议归属: A永久笔记/12 历史/12.1 中国行政',
  '审查状态: 待审查',
  '---',
  '',
  '# 甲文',
  '',
  '正文甲',
  '',
  '---',
  '',
  '## 原文件：乙文',
  '',
  '---',
  '标题: 乙文',
  '建议归属: A永久笔记/12 历史/12.1 中国行政',
  '审查状态: 待审查',
  '---',
  '',
  '# 乙文',
  '',
  '正文乙',
  '',
  '---',
  '',
].join('\n')

function execItems(ref: ReturnType<typeof makeRef>, path = 'D待审查中转/合集01.md') {
  return buildPlacementItems(ref, [
    { id: `${path}::1`, sourceKind: 'collection', path, line: 1, entryIndex: 1, originalFile: '甲文', basename: '合集01', title: '甲文', suggested: 'A永久笔记/12 历史/12.1 中国行政' },
    { id: `${path}::2`, sourceKind: 'collection', path, line: 14, entryIndex: 2, originalFile: '乙文', basename: '合集01', title: '乙文', suggested: 'A永久笔记/12 历史/12.1 中国行政' },
  ])
}

test('executor: 合集全部抽取后删除源、写快照；撤销恢复合集并删除 A 文件', async () => {
  const ref = makeRef()
  const files = { 'D待审查中转/合集01.md': EXEC_COLLECTION }
  const mem = makeMemoryApp(files)
  const plugin = { manifest: { dir: '.obsidian/plugins/obsidian-workbench' } }
  const items = execItems(ref)
  const moves = buildMovePlan(items, [items[0].id, items[1].id])
  const progress: number[] = []
  const res = await applyPlacementMoves(mem.app, plugin, DEFAULT_ORGANIZE_CONFIG, moves, {
    onProgress: (done, total) => {
      assert.equal(total, 2)
      progress.push(done)
    },
  })
  assert.equal(res.errors.length, 0)
  assert.ok(res.record)
  assert.equal(progress[0], 0)
  assert.equal(progress[progress.length - 1], 2)
  assert.equal(res.record!.moves.length, 2)
  assert.equal(res.record!.backups!.length, 1)
  assert.equal(res.record!.backups![0]!.deletedSource, true)
  assert.equal(mem.files.has('D待审查中转/合集01.md'), false)
  const a1 = `A永久笔记/12 历史/12.1 中国行政/${items[0].draftName}`
  const a2 = `A永久笔记/12 历史/12.1 中国行政/${items[1].draftName}`
  assert.ok(mem.files.get(a1)?.includes('正文甲'))
  assert.ok(!mem.files.get(a1)?.includes('正文乙'))
  assert.ok(mem.files.get(a2)?.includes('正文乙'))
  assert.equal(mem.files.get(a1)!.endsWith('\n'), true)
  const backupKey = res.record!.backups![0]!.backupKey
  assert.ok(backupKey.startsWith('.obsidian/plugins/obsidian-workbench/backups/placements/'))
  assert.equal(mem.adapterFiles.get(backupKey), EXEC_COLLECTION)

  const undone = await undoPlacementRecord(mem.app, res.record!)
  assert.equal(undone.errors.length, 0)
  assert.equal(undone.undone, 2)
  assert.equal(undone.remainingRecord, null)
  assert.equal(mem.files.get('D待审查中转/合集01.md'), EXEC_COLLECTION)
  assert.equal(mem.files.has(a1), false)
  assert.equal(mem.files.has(a2), false)
  assert.equal(mem.adapterFiles.has(backupKey), false)
})

test('executor: 合集抽取单条保留其余条目；A 文件被编辑后拒绝撤销且不覆盖', async () => {
  const ref = makeRef()
  const mem = makeMemoryApp({ 'D待审查中转/合集01.md': EXEC_COLLECTION })
  const plugin = { manifest: { dir: '.obsidian/plugins/obsidian-workbench' } }
  const items = execItems(ref)
  const moves = buildMovePlan(items, [items[1].id])
  const res = await applyPlacementMoves(mem.app, plugin, DEFAULT_ORGANIZE_CONFIG, moves)
  assert.equal(res.errors.length, 0)
  assert.ok(res.record)
  const remain = mem.files.get('D待审查中转/合集01.md')!
  assert.ok(remain.includes('甲文'))
  assert.ok(!remain.includes('乙文'))
  const a2 = `A永久笔记/12 历史/12.1 中国行政/${items[1].draftName}`
  // 落位后用户编辑了 A 文件 → 撤销应整组跳过
  mem.files.set(a2, `${mem.files.get(a2)}追加修改`)
  const blockedUndo = await undoPlacementRecord(mem.app, res.record!)
  assert.equal(blockedUndo.undone, 0)
  assert.ok(blockedUndo.errors.some((e) => e.includes('已编辑')))
  assert.notEqual(blockedUndo.remainingRecord, null)
  assert.equal(mem.files.get('D待审查中转/合集01.md'), remain)
  // 还原 A 文件后再撤销可恢复原合集
  mem.files.set(a2, mem.files.get(a2)!.replace('追加修改', ''))
  const okUndo = await undoPlacementRecord(mem.app, blockedUndo.remainingRecord!)
  assert.equal(okUndo.errors.length, 0)
  assert.equal(okUndo.undone, 1)
  assert.equal(mem.files.get('D待审查中转/合集01.md'), EXEC_COLLECTION)
  assert.equal(mem.files.has(a2), false)
})

test('executor: 合集移除条目写回失败会回滚已建 A 文件并清理快照', async () => {
  const ref = makeRef()
  const mem = makeMemoryApp({ 'D待审查中转/合集01.md': EXEC_COLLECTION })
  mem.failModify.value = true
  const plugin = { manifest: { dir: '.obsidian/plugins/obsidian-workbench' } }
  const items = execItems(ref)
  const moves = buildMovePlan(items, [items[0].id])
  const res = await applyPlacementMoves(mem.app, plugin, DEFAULT_ORGANIZE_CONFIG, moves)
  assert.equal(res.record, null)
  assert.ok(res.errors.some((e) => e.includes('更新合集失败')))
  assert.equal(mem.files.get('D待审查中转/合集01.md'), EXEC_COLLECTION)
  assert.equal(mem.files.size, 1)
  assert.equal(mem.adapterFiles.size, 0)
})

test('executor: 独立文件落位用 rename，撤销遇到 D 原路径已占用不覆盖', async () => {  const ref = makeRef()
  const mem = makeMemoryApp({ 'D待审查中转/待人工判定/某文.md': '---\n标题: 某文\n建议归属: A永久笔记/12 历史/12.1 中国行政\n---\n\n正文' })
  const plugin = { manifest: { dir: '.obsidian/plugins/obsidian-workbench' } }
  const item = buildPlacementItem(ref, {
    path: 'D待审查中转/待人工判定/某文.md', basename: '某文', title: '某文',
    suggested: 'A永久笔记/12 历史/12.1 中国行政',
  }, { ...DEFAULT_ORGANIZE_CONFIG, blockedZones: [] })
  assert.equal(item.selectable, true)
  const res = await applyPlacementMoves(mem.app, plugin, DEFAULT_ORGANIZE_CONFIG, buildMovePlan([item], [item.id]))
  assert.equal(res.errors.length, 0)
  assert.ok(res.record)
  assert.equal(mem.files.has('D待审查中转/待人工判定/某文.md'), false)
  const toPath = `A永久笔记/12 历史/12.1 中国行政/${item.draftName}`
  assert.ok(mem.files.has(toPath))
  // D 原路径被别的文件占用 → 不覆盖
  mem.files.set('D待审查中转/待人工判定/某文.md', '新占位')
  const badUndo = await undoPlacementRecord(mem.app, res.record!)
  assert.equal(badUndo.undone, 0)
  assert.ok(badUndo.errors.some((e) => e.includes('保留不覆盖')))
  assert.equal(mem.files.get('D待审查中转/待人工判定/某文.md'), '新占位')
  assert.ok(mem.files.has(toPath))
  // 清掉占位后撤销成功
  mem.files.delete('D待审查中转/待人工判定/某文.md')
  const goodUndo = await undoPlacementRecord(mem.app, badUndo.remainingRecord!)
  assert.equal(goodUndo.errors.length, 0)
  assert.equal(goodUndo.undone, 1)
  assert.ok(mem.files.has('D待审查中转/待人工判定/某文.md'))
  assert.equal(mem.files.has(toPath), false)
})

test('classification-scan: 根目录编号修正记录不在 vault 索引时用 adapter 直读兜底', async () => {
  const app: any = {
    vault: {
      getMarkdownFiles: () => [{ path: 'A永久笔记/12 历史/12.1 中国行政/12.1 甲类.md' }],
      getAllLoadedFiles: () => [],
      getAbstractFileByPath: () => null,
      cachedRead: async () => '',
      adapter: {
        read: async (p: string) => (p === '编号修正记录.txt' ? '-- A 命名瑕疵修正 --\n12.1 甲 -> 12.1 甲类（更名）\n' : ''),
      },
    },
  }
  const ref = await scanClassificationReference(app, DEFAULT_ORGANIZE_CONFIG)
  assert.equal(ref.corrections.length, 1)
  assert.equal(ref.corrections[0]!.to, '12.1 甲类')
  assert.equal(ref.corrections[0]!.applied, true)
})
