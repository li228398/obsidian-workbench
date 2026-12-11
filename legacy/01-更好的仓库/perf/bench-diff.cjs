/**
 * 01 性能基线：词级/行级 diff 与字数统计（净化后的纯函数）。
 * 用法：node perf/bench-diff.cjs perf/out/diff.cjs
 */
const path = require('path')

const target = process.argv[2] || path.join(__dirname, 'out', 'diff.cjs')
const { diffLines, diffWordsSafe, countWords } = require(path.resolve(target))

function makeDoc(lines, salt) {
  const out = []
  for (let i = 0; i < lines; i++) {
    out.push('第 ' + i + ' 行：这一段是普通正文，用来模拟真实笔记里的段落长度，' + salt + ' 大约四十个字。')
  }
  return out
}

function mutate(base, changeEvery) {
  const next = base.slice()
  for (let i = 0; i < next.length; i += changeEvery) {
    next[i] = next[i] + '（改动 ' + i + '）'
  }
  return next
}

const cases = [
  { lines: 200, changeEvery: 20, label: '短笔记 200 行' },
  { lines: 800, changeEvery: 20, label: '常规笔记 800 行' },
  { lines: 3000, changeEvery: 40, label: '长文档 3000 行' },
]

console.log('— 整篇 diff（渲染一条变动记录）—')
for (const c of cases) {
  const oldText = makeDoc(c.lines, 'v1').join('\n')
  const newText = mutate(makeDoc(c.lines, 'v1'), c.changeEvery).join('\n')

  let t0 = performance.now()
  const d = diffLines(oldText, newText)
  const ms = performance.now() - t0

  t0 = performance.now()
  const w = diffWordsSafe(oldText, newText)
  const msW = performance.now() - t0

  console.log(
    c.label +
      ' | diffLines=' + ms.toFixed(1) + 'ms' +
      ' diffWordsSafe=' + msW.toFixed(1) + 'ms' +
      ' (+' + (d?.added ?? '?') + '/-' + (d?.removed ?? '?') +
      ' words=' + (w ? w.length : 'null') + ')'
  )
}

console.log('— 字数统计（列表里给每条笔记算字数）—')
const text = makeDoc(800, 'x').join('\n')
let t0 = performance.now()
for (let i = 0; i < 200; i++) countWords(text)
const ms = performance.now() - t0
console.log('800 行 × 200 次 countWords=' + ms.toFixed(1) + 'ms (' + (ms / 200).toFixed(2) + 'ms/次)')
