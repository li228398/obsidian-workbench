/**
 * E-1b（2026-12-06）：全库兜底定位 `findBlockFileAnywhere` 的预筛收益。
 *
 * 原实现：对每个文件 `vault.read` → `split('\n')` 出整篇行数组 → 逐行 trim 比较。
 * 新实现：cachedRead + 先做一次 `content.includes('^<id>')` 预筛，未命中直接跳过 split。
 *
 * 两种场景（1000 个文件，目标块分别「在最后一个文件」与「全库都不存在」）就是兜底定位的
 * 最坏路径：命中要扫满全库，脱锚判定也要扫满全库。
 *
 * 用法（build-config 目录）：node perf/bench-anywhere.cjs perf/out/scanService-e1b.cjs
 */
const path = require('path')

const target = process.argv[2] || path.join(__dirname, 'out', 'scanService-e1b.cjs')
const { findCalloutRangeInFile, findBlockFileAnywhere } = require(path.resolve(target))

const FILE_COUNT = 1000
const BLOCKS_PER_FILE = 5
const GAP = 20

function makeContent(i) {
  const lines = []
  for (let b = 0; b < BLOCKS_PER_FILE; b++) {
    lines.push('## 段落 ' + i + '-' + b)
    for (let k = 0; k < GAP; k++) lines.push('正文行 ' + k + '，' + '内容'.repeat(6))
    lines.push('> [!highlight] 标题 ' + b)
    lines.push('> 正文内容 ' + b)
    lines.push('^hl-' + i + '-' + b)
  }
  return lines.join('\n')
}

const FILES = Array.from({ length: FILE_COUNT }, (_, i) => ({ path: 'f' + i + '.md', content: makeContent(i) }))
const app = {
  vault: {
    getMarkdownFiles: () => FILES.map((f) => ({ path: f.path })),
    read: async (f) => FILES.find((x) => x.path === f.path).content,
    cachedRead: async (f) => FILES.find((x) => x.path === f.path).content,
  },
}

/** 旧实现：读全文 → split → 逐文件 findCalloutRangeInFile（没有预筛）。 */
async function oldWay(blockId) {
  const id = blockId.replace(/^\^/, '')
  for (const f of FILES) {
    const content = await app.vault.read({ path: f.path })
    const lines = content.split('\n')
    if (findCalloutRangeInFile(lines, id).calloutStart !== -1) return f.path
  }
  return null
}

async function time(label, fn) {
  const t0 = performance.now()
  const hit = await fn()
  const ms = performance.now() - t0
  console.log(label + ' = ' + ms.toFixed(1) + 'ms  命中=' + (hit ?? '无'))
  return ms
}

;(async () => {
  console.log('文件=' + FILE_COUNT + ' 每文件块=' + BLOCKS_PER_FILE + ' 行/文件≈' + (BLOCKS_PER_FILE * (GAP + 4)))
  for (const id of ['hl-hittarget', 'hl-' + (FILE_COUNT - 1) + '-0', 'hl-not-exist']) {
    console.log('--- 目标 ' + id + ' ---')
    const a = await time('旧（read + split 全库）', () => oldWay(id))
    const b = await time('新（cachedRead + substring 预筛）', async () => {
      const r = await findBlockFileAnywhere(app, id)
      return r ? r.file.path : null
    })
    console.log('加速=' + (a / b).toFixed(1) + 'x')
  }
})()
