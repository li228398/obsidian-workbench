/**
 * E-3c（2026-12-06）等价对拍：候选对改成数字键后，相似分组必须与旧实现**完全一致**。
 *
 * 用法（src 目录）：
 *   node perf/cmp-index-groups.cjs perf/out/index-before.cjs perf/out/index.cjs
 */
const path = require('path')
const before = require(path.resolve(process.argv[2] || 'perf/out/index-before.cjs'))
const after = require(path.resolve(process.argv[3] || 'perf/out/index.cjs'))

const NOUNS = ['时间管理', '知识管理', '阅读', '写作', '项目管理', '绩效', '复盘', '读书', '学习', '记忆',
  '前端', '后端', '数据库', '产品', '设计', '研究', '实验', '统计', '预算', '汇报']
const TOPICS = ['指南', '笔记', '方法', '复盘', '清单', '小结', '路线', '心法', '入门', '进阶']

function makeApp(files, per, seed, vocabSize) {
  const vaultFiles = []
  let s = seed
  const rnd = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648
  const nouns = NOUNS.slice(0, vocabSize)
  for (let f = 0; f < files; f++) {
    const headings = []
    for (let h = 0; h < per; h++) {
      const a = nouns[Math.floor(rnd() * nouns.length)]
      const b = TOPICS[Math.floor(rnd() * TOPICS.length)]
      // 混入长尾数字后缀，制造「同词不同文」与「完全重复」两种情形
      const title = a + b + (rnd() < 0.3 ? String(Math.floor(rnd() * 40)) : '')
      headings.push({
        heading: title,
        level: (h % 3) + 1,
        position: { start: { line: h * 5, col: 0, offset: h * 50 }, end: { line: h * 5, col: 4, offset: h * 50 + 4 } },
      })
    }
    vaultFiles.push({
      path: `n/f${f}.md`, basename: `f${f}`, extension: 'md',
      stat: { mtime: 0, ctime: 0, size: 1 }, __headings: headings,
    })
  }
  return {
    vault: { getMarkdownFiles: () => vaultFiles, cachedRead: async () => '', read: async () => '' },
    metadataCache: { getFileCache: (file) => ({ headings: file.__headings }) },
    workspace: { on: () => ({}), off: () => {}, getLeavesOfType: () => [] },
  }
}

const BASE_SETTINGS = {
  excludePatterns: [],
  similarityThreshold: 0.92,
  enableSimilarityDetection: true,
  enableAutoClean: false,
  cleanSeparators: '| - —— – ·',
  maxClusteringItems: 50000,
}

function normalize(groups) {
  return groups.map((g) => Array.from(g).sort().join('\u0001')).sort()
}

async function runOne(mod, files, per, seed, threshold, vocabSize) {
  const idx = new mod.HeadingIndex(makeApp(files, per, seed, vocabSize))
  idx.updateSettings({ ...BASE_SETTINGS, similarityThreshold: threshold })
  await idx.buildFull()
  return {
    similar: normalize(idx.getSimilarGroups()),
    exact: Array.from(idx.getExactGroups().entries())
      .map(([k, v]) => k + '×' + v.length)
      .sort()
      .join('|'),
  }
}

/** 用现成标题列表跑一遍（E-3d 加的枢纽密集语料用）。 */
async function runFromTitles(mod, titles, threshold) {
  const per = 10
  const vaultFiles = []
  for (let f = 0; f * per < titles.length; f++) {
    const headings = titles.slice(f * per, (f + 1) * per).map((t, h) => ({
      heading: t,
      level: (h % 3) + 1,
      position: { start: { line: h * 5, col: 0, offset: h * 50 }, end: { line: h * 5, col: t.length, offset: h * 50 + t.length } },
    }))
    vaultFiles.push({
      path: `h/f${f}.md`, basename: `f${f}`, extension: 'md',
      stat: { mtime: 0, ctime: 0, size: 1 }, __headings: headings,
    })
  }
  const app = {
    vault: { getMarkdownFiles: () => vaultFiles, cachedRead: async () => '', read: async () => '' },
    metadataCache: { getFileCache: (file) => ({ headings: file.__headings }) },
    workspace: { on: () => ({}), off: () => {}, getLeavesOfType: () => [] },
  }
  const idx = new mod.HeadingIndex(app)
  idx.updateSettings({ ...BASE_SETTINGS, similarityThreshold: threshold })
  await idx.buildFull()
  return { similar: normalize(idx.getSimilarGroups()), exact: Array.from(idx.getExactGroups().keys()).sort().join('|') }
}

/**
 * E-3d 专用语料：枢纽密集 + 长标题。
 * 96 条「××管理的××」让 bigram「管理」的 DF 远超 64（必被当枢纽剪掉）；
 * 再混 6 对「主干 + 两字尾巴」的长标题（dice≈0.93），检验真相似对不会被剪没。
 */
function hubHeavyTitles() {
  const hubs = ['时间管理', '知识管理', '阅读管理', '写作管理', '项目管理', '绩效管理', '目标管理', '流程管理']
  const tails = ['清单', '模板', '复盘', '小结', '路线', '心法', '入门', '进阶', '示例', '问答', '案例', '手册']
  const out = []
  for (const h of hubs) for (const t of tails) out.push(`${h}的${t}对照`)
  out.push(
    '联邦司法体系下地方法院管辖权的划界',
    '联邦司法体系下地方法院管辖权的划界原则',
    '苹果手机在低温环境下的充电异常排查',
    '苹果手机在低温环境下的充电异常排查处置',
    '项目复盘的四层结构拆解与落地',
    '项目复盘的四层结构拆解与落地模板',
    '知识管理落地时最容易被忽略的组织阻力',
    '知识管理落地时最容易被忽略的组织阻力分析'
  )
  return out
}

;(async () => {
  // 最后一组刻意用小词表 + 低阈值，让「相似组」真的成规模出现（否则对拍只比空集）
  const corpora = [
    [300, 8, 11, 0.92, 20],
    [800, 10, 23, 0.92, 20],
    [1500, 10, 37, 0.92, 20],
    [600, 12, 7, 0.7, 6],
  ]
  let bad = 0
  for (const [files, per, seed, threshold, vocab] of corpora) {
    const a = await runOne(before, files, per, seed, threshold, vocab)
    const b = await runOne(after, files, per, seed, threshold, vocab)
    const sameSimilar = JSON.stringify(a.similar) === JSON.stringify(b.similar)
    const sameExact = a.exact === b.exact
    console.log(
      `文件=${files} 标题/文件=${per} 阈值=${threshold} 相似组=${a.similar.length}/${b.similar.length} ` +
      `exact一致=${sameExact} 相似组一致=${sameSimilar}`
    )
    if (!sameSimilar || !sameExact) {
      bad++
      const onlyA = a.similar.filter((x) => !b.similar.includes(x))
      const onlyB = b.similar.filter((x) => !a.similar.includes(x))
      console.log('  仅旧有:', onlyA.slice(0, 3), '\n  仅新有:', onlyB.slice(0, 3))
    }
  }
  console.log(bad === 0 ? 'EQUIVALENT: 0 差异' : `DIFF: ${bad} 组语料不一致`)

  // 第 5 组（E-3d）：枢纽密集 + 长标题。3 对近似对里「只共享枢纽 bigram」的那一对若被剪掉，这里会报出来。
  const hubTitles = hubHeavyTitles()
  const ha = await runFromTitles(before, hubTitles, 0.92)
  const hb = await runFromTitles(after, hubTitles, 0.92)
  const hubSame = JSON.stringify(ha.similar) === JSON.stringify(hb.similar)
  const hubExactSame = ha.exact === hb.exact
  console.log(
    `枢纽密集(标题=${hubTitles.length}) 阈值=0.92 相似组=${ha.similar.length}/${hb.similar.length} ` +
    `exact一致=${hubExactSame} 相似组一致=${hubSame}`
  )
  if (!hubSame) {
    console.log('  仅旧有:', ha.similar.filter((x) => !hb.similar.includes(x)).slice(0, 5),
      '\n  仅新有:', hb.similar.filter((x) => !ha.similar.includes(x)).slice(0, 5))
  }
})()
