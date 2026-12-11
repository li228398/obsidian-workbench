/**
 * 01 性能基线（对照形态 2）：Myers O((n+m)·D) 的行级 diff。
 * D = 增删行数（真实笔记里通常只有几行到几十行），所以与「笔记总行数」近乎无关。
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

function myers(a, b) {
  const n = a.length
  const m = b.length
  const max = n + m
  const v = new Map()
  const trace = []
  v.set(1, 0)
  for (let d = 0; d <= max; d++) {
    trace.push(new Map(v))
    for (let k = -d; k <= d; k += 2) {
      let x
      if (k === -d || (k !== d && (v.get(k - 1) ?? -1) < (v.get(k + 1) ?? -1))) x = v.get(k + 1) ?? 0
      else x = (v.get(k - 1) ?? 0) + 1
      let y = x - k
      while (x < n && y < m && a[x] === b[y]) {
        x++
        y++
      }
      v.set(k, x)
      if (x >= n && y >= m) return { trace, d, n, m }
    }
  }
  return { trace, d: max, n, m }
}

function countEdits(oldText, newText) {
  const a = oldText.split('\n')
  const b = newText.split('\n')
  const { d } = myers(a, b)
  // 每个 d 层最多消耗一次「删 + 加」；用最终 D 反推增删各自的量意义不大，
  // 这里只为计时，正确性另由 diffLines 的 addedLines/removedLines 校验。
  return d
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

  let t0 = performance.now()
  const now = diffLines(oldText, newText)
  const msNow = performance.now() - t0

  t0 = performance.now()
  const d = countEdits(oldText, newText)
  const msFast = performance.now() - t0

  console.log(
    c.label +
      ' | now=' + msNow.toFixed(1) + 'ms(+' + now.addedLines + '/-' + now.removedLines + ')' +
      ' myers=' + msFast.toFixed(1) + 'ms(D=' + d + ')' +
      ' speedup=' + (msNow / msFast).toFixed(0) + 'x'
  )
}
