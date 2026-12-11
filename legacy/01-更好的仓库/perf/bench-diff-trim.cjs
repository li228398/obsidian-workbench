/**
 * 01 性能基线（对照形态）：行级 LCS 的「裁剪公共前后缀 + Int32 DP」能省多少。
 * 现状：diffLines / diffLinesStructured 直接开 (n+1)×(m+1) 的 number[][]。
 */
const path = require('path')
const { diffLines } = require(path.resolve(process.argv[2] || path.join(__dirname, 'out', 'diff.cjs')))

function makeDoc(lines, salt) {
  const out = []
  for (let i = 0; i < lines; i++) {
    out.push('第 ' + i + ' 行：这一段是普通正文，用来模拟真实笔记里的段落长度，' + salt + ' 大约四十个字。')
  }
  return out
}

function mutate(base, changeEvery) {
  const next = base.slice()
  for (let i = 0; i < next.length; i += changeEvery) next[i] = next[i] + '（改动 ' + i + '）'
  return next
}

/** 对照形态：先摘掉公共头尾，再在中间段用 Int32Array 做 LCS。 */
function diffLinesTrimmed(oldText, newText) {
  const a = oldText.split('\n')
  const b = newText.split('\n')
  let head = 0
  while (head < a.length && head < b.length && a[head] === b[head]) head++
  let tail = 0
  while (
    tail < a.length - head &&
    tail < b.length - head &&
    a[a.length - 1 - tail] === b[b.length - 1 - tail]
  ) tail++

  const n = a.length - head - tail
  const m = b.length - head - tail
  if (n === 0 && m === 0) return { addedLines: 0, removedLines: 0, text: oldText }

  const w = m + 1
  const dp = new Int32Array((n + 1) * w)
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      const ai = a[head + i]
      const bj = b[head + j]
      dp[i * w + j] =
        ai === bj ? dp[(i + 1) * w + j + 1] + 1 : Math.max(dp[(i + 1) * w + j], dp[i * w + j + 1])
    }
  }
  let added = 0
  let removed = 0
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (a[head + i] === b[head + j]) {
      i++
      j++
    } else if (dp[(i + 1) * w + j] >= dp[i * w + j + 1]) {
      removed++
      i++
    } else {
      added++
      j++
    }
  }
  removed += n - i
  added += m - j
  return { addedLines: added, removedLines: removed, text: '' }
}

const cases = [
  { lines: 200, changeEvery: 20, label: '短笔记 200 行' },
  { lines: 800, changeEvery: 20, label: '常规笔记 800 行' },
  { lines: 3000, changeEvery: 40, label: '长文档 3000 行' },
  { lines: 6000, changeEvery: 60, label: '超长 6000 行' },
]

for (const c of cases) {
  const oldText = makeDoc(c.lines, 'v1').join('\n')
  const newText = mutate(makeDoc(c.lines, 'v1'), c.changeEvery).join('\n')

  const m0 = process.memoryUsage().heapUsed
  let t0 = performance.now()
  const now = diffLines(oldText, newText)
  const msNow = performance.now() - t0
  const heapNow = process.memoryUsage().heapUsed - m0

  t0 = performance.now()
  const fast = diffLinesTrimmed(oldText, newText)
  const msFast = performance.now() - t0

  const same = now.addedLines === fast.addedLines && now.removedLines === fast.removedLines
  console.log(
    c.label +
      ' | now=' + msNow.toFixed(1) + 'ms(+' + now.addedLines + '/-' + now.removedLines + ', heapΔ' + (heapNow / 1048576).toFixed(1) + 'MB)' +
      ' trimmed=' + msFast.toFixed(1) + 'ms(+' + fast.addedLines + '/-' + fast.removedLines + ')' +
      ' speedup=' + (msNow / msFast).toFixed(1) + 'x' + (same ? '' : '  ⚠增删数不一致')
  )
}
