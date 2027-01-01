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
