/**
 * E-3c（2026-12-06）：03 全量建索引的分段耗时（先量后改）。
 *
 * 想知道「索引文件名、建 exact/alias、聚类」各占多少，不必先给产品代码埋点：
 * 同一份语料跑两次 buildFull —— 一次开相似聚类、一次关 —— 差值就是聚类成本，
 * 关掉时的总耗时就是「读 metadataCache + 规范化 + 建 map + 注册别名」。
 *
 * 用法（src 目录）：
 *   node perf/bundle-index.mjs perf/out/index.cjs
 *   node perf/bench-index.cjs perf/out/index.cjs
 */
const path = require('path')
const { HeadingIndex } = require(path.resolve(process.argv[2] || path.join(__dirname, 'out', 'index.cjs')))

const NOUNS = ['时间管理', '知识管理', '阅读', '写作', '项目管理', '绩效', '复盘', '读书', '学习', '记忆',
  '前端', '后端', '数据库', '产品', '设计', '研究', '实验', '统计', '预算', '汇报']
const TOPICS = ['指南', '笔记', '方法', '复盘', '清单', '小结', '路线', '心法', '入门', '进阶']

function makeTitles(n, seed) {
  const out = []
  let s = seed
  const rnd = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648
  for (let i = 0; i < n; i++) {
    const a = NOUNS[Math.floor(rnd() * NOUNS.length)]
    const b = TOPICS[Math.floor(rnd() * TOPICS.length)]
    out.push(a + b + (i % 9 === 0 ? String(i % 97) : ''))
  }
  return out
}

function makeApp(files, headingsPerFile) {
  const titles = makeTitles(files * headingsPerFile, 7)
  const vaultFiles = []
  let k = 0
  for (let f = 0; f < files; f++) {
    const headings = []
    for (let h = 0; h < headingsPerFile; h++) {
      headings.push({
        heading: titles[k++],
        level: (h % 3) + 1,
        position: { start: { line: h * 10, col: 0, offset: h * 100 }, end: { line: h * 10, col: 8, offset: h * 100 + 8 } },
      })
    }
    vaultFiles.push({ path: `notes/f${f}.md`, basename: `f${f}`, extension: 'md', stat: { mtime: 0, ctime: 0, size: 1 } , __headings: headings })
  }
  const app = {
    vault: {
      getMarkdownFiles: () => vaultFiles,
      cachedRead: async () => '',
      read: async () => '',
    },
    metadataCache: {
      getFileCache: (file) => ({ headings: file.__headings }),
    },
    workspace: { on: () => ({}), off: () => {}, getLeavesOfType: () => [] },
  }
  return app
}

function settings(similar) {
  return {
    excludePatterns: [],
    similarityThreshold: 0.92,
    enableSimilarityDetection: similar,
    enableAutoClean: false,
    cleanSeparators: '| - —— – ·',
    maxClusteringItems: 50000,
  }
}

async function run(label, files, headingsPerFile, similar) {
  const app = makeApp(files, headingsPerFile)
  const idx = new HeadingIndex(app)
  idx.updateSettings(settings(similar))
  const t0 = performance.now()
  await idx.buildFull()
  const ms = performance.now() - t0
  const exact = idx.getExactGroups ? idx.getExactGroups().size : -1
  console.log(
    `${label} 文件=${files} 标题/文件=${headingsPerFile} 聚类=${similar ? '开' : '关'} → ${ms.toFixed(1)}ms  exact 组=${exact}`
  )
  return ms
}

;(async () => {
  for (const [files, per] of [[500, 8], [2000, 10], [5000, 10]]) {
    const off = await run('无聚类', files, per, false)
    const on = await run('含聚类', files, per, true)
    console.log(`  → 聚类成本 ≈ ${(on - off).toFixed(1)}ms（${(((on - off) / on) * 100).toFixed(0)}% of ${on.toFixed(1)}ms）`)
  }
})()
