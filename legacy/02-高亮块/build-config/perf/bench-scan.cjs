/**
 * E-1 性能基线：锚点定位 vs 单遍索引（同一份合成语料，同一台机器）。
 *
 * 现状口径：findCalloutRangeInFile(lines, id) —— 每个块都把整个文件行数组扫一遍，
 *           所以单文件块数 N 与行数 L 相乘 → O(N×L)。
 * 对照口径：indexAnchors(lines) 单遍扫完收进 Map → O(L)，块查询 O(1)。
 *
 * 用法：node perf/bench-scan.cjs perf/out/scanService.cjs
 */
const path = require('path')

const target = process.argv[2] || path.join(__dirname, 'out', 'scanService.cjs')
const { findCalloutRangeInFile } = require(path.resolve(target))

function makeFile(i, blocksPerFile, linesBetween) {
  const lines = []
  for (let b = 0; b < blocksPerFile; b++) {
    lines.push('## 段落 ' + i + '-' + b)
    for (let k = 0; k < linesBetween; k++) {
      lines.push('普通正文行 ' + k + '，' + '内容'.repeat(6))
    }
    lines.push('> [!highlight] 标题 ' + b)
    lines.push('> 正文内容 ' + b)
    lines.push('^hl-' + i + '-' + b)
  }
  return lines
}

function indexAnchors(lines) {
  const map = new Map()
  const re = /\^hl-([A-Za-z0-9-]+)\s*$/
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim()
    if (t.indexOf('^') < 0) continue
    const m = re.exec(t)
    if (m) map.set('hl-' + m[1], i)
  }
  return map
}

const cases = [
  { files: 1000, blocks: 1, gap: 40 },
  { files: 1000, blocks: 5, gap: 20 },
  { files: 500, blocks: 20, gap: 10 },
]

for (const c of cases) {
  const corpus = []
  for (let i = 0; i < c.files; i++) corpus.push({ i: i, lines: makeFile(i, c.blocks, c.gap) })
  const anchors = c.files * c.blocks

  let t0 = performance.now()
  let hitsA = 0
  for (const f of corpus) {
    for (let b = 0; b < c.blocks; b++) {
      if (findCalloutRangeInFile(f.lines, 'hl-' + f.i + '-' + b).calloutStart >= 0) hitsA++
    }
  }
  const msA = performance.now() - t0

  t0 = performance.now()
  let hitsB = 0
  for (const f of corpus) {
    const idx = indexAnchors(f.lines)
    for (let b = 0; b < c.blocks; b++) if (idx.has('hl-' + f.i + '-' + b)) hitsB++
  }
  const msB = performance.now() - t0

  console.log(
    'files=' + c.files + ' blocks/file=' + c.blocks + ' lines/file=' + (c.blocks * (c.gap + 3)) +
    ' anchors=' + anchors +
    ' | now=' + msA.toFixed(1) + 'ms single-pass=' + msB.toFixed(1) + 'ms' +
    ' speedup=' + (msA / msB).toFixed(1) + 'x hits=' + hitsA + '/' + hitsB
  )
}