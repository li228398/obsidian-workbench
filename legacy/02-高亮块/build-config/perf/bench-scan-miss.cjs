/**
 * E-1（2026-12-06）：`findCalloutRangeInFile` 三遍扫描合并成一遍后，负路径（找不到）能省多少。
 *
 * 旧逻辑：严格锚点扫一遍 → 没找到再扫「宽松」一遍 → 还没找到再扫「旧格式」一遍。
 * 新逻辑：一次遍历同时记三个候选，按 严格 > 宽松 > 旧格式 取值。
 *
 * 负路径正是「脱锚判定」最常见的分支，所以这里专测 miss。
 *
 * 用法：node perf/bench-scan-miss.cjs perf/out/scanService.cjs
 */
const path = require('path')

const target = process.argv[2] || path.join(__dirname, 'out', 'scanService.cjs')
const { findCalloutRangeInFile } = require(path.resolve(target))

function makeFile(i, blocksPerFile, gap) {
  const lines = []
  for (let b = 0; b < blocksPerFile; b++) {
    lines.push('## 段落 ' + i + '-' + b)
    for (let k = 0; k < gap; k++) lines.push('普通正文行 ' + k + '，' + '内容'.repeat(6))
    lines.push('> [!highlight] 标题 ' + b)
    lines.push('> 正文内容 ' + b)
    lines.push('^hl-' + i + '-' + b)
  }
  return lines
}

/** 旧实现的三遍扫描（只到「找到锚点行」为止，不算回溯，回溯两边一样）。 */
function findAnchorLineOld(lines, blockId) {
  const id = (blockId || '').replace(/^\^/, '')
  const strict = new RegExp(`^(?:>\\s*)*\\^${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`)
  for (let i = 0; i < lines.length; i++) if (strict.test((lines[i] || '').trim())) return i
  for (let i = 0; i < lines.length; i++) {
    const t = (lines[i] || '').trim()
    if (t.startsWith('>') && t.endsWith('^' + id)) return i
  }
  for (let i = 0; i < lines.length; i++) if ((lines[i] || '').includes('id:: ' + id)) return i
  return -1
}

const cases = [
  { files: 1000, blocks: 1, gap: 40 },
  { files: 1000, blocks: 5, gap: 20 },
  { files: 500, blocks: 20, gap: 10 },
]

for (const c of cases) {
  const corpus = []
  for (let i = 0; i < c.files; i++) corpus.push(makeFile(i, c.blocks, c.gap))
  const queries = corpus.length * c.blocks

  let t0 = performance.now()
  let oldHits = 0
  for (let f = 0; f < corpus.length; f++) {
    for (let b = 0; b < c.blocks; b++) if (findAnchorLineOld(corpus[f], 'hl-missing-' + b) >= 0) oldHits++
  }
  const msOld = performance.now() - t0

  t0 = performance.now()
  let newHits = 0
  for (let f = 0; f < corpus.length; f++) {
    for (let b = 0; b < c.blocks; b++) {
      if (findCalloutRangeInFile(corpus[f], 'hl-missing-' + b).calloutStart >= 0) newHits++
    }
  }
  const msNew = performance.now() - t0

  console.log(
    'files=' + c.files + ' blocks/file=' + c.blocks + ' lines/file=' + (c.blocks * (c.gap + 3)) +
    ' 查询=' + queries + '（全部 miss）' +
    ' | 旧三遍=' + msOld.toFixed(1) + 'ms 新一遍=' + msNew.toFixed(1) + 'ms' +
    ' 加速=' + (msOld / msNew).toFixed(2) + 'x 命中=' + oldHits + '/' + newHits
  )
}
