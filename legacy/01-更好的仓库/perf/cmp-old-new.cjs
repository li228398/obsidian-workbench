// 对比「旧 full-matrix DP」与「新 Myers」的 hunk 结果差异率（只用于说明行为漂移范围）
const { diffLinesStructured } = require('./out/diff-after.cjs')

function oldStructured(oldText, nextText) {
  const split = (s) => (s === '' ? [] : s.replace(/\r\n/g, '\n').split('\n'))
  const a = split(oldText)
  const b = split(nextText)
  const n = a.length
  const m = b.length
  const dp = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0))
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1])
  const ops = []
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (a[i] === b[j]) { ops.push('eq'); i++; j++ }
    else if (dp[i + 1][j] >= dp[i][j + 1]) { ops.push('del'); i++ }
    else { ops.push('add'); j++ }
  }
  while (i < n) { ops.push('del'); i++ }
  while (j < m) { ops.push('add'); j++ }

  const hunks = []
  let di = 0
  let ai = 0
  let k = 0
  while (k < ops.length) {
    if (ops[k] === 'eq') { hunks.push(['equal', a[di]]); di++; ai++; k++ }
    else {
      const del = []
      const add = []
      while (k < ops.length && ops[k] === 'del') { del.push(a[di]); di++; k++ }
      while (k < ops.length && ops[k] === 'add') { add.push(b[ai]); ai++; k++ }
      hunks.push(['change', del.join('\n'), add.join('\n')])
    }
  }
  return hunks
}

function sigNew(hunks) {
  return hunks.map((h) => (h.type === 'equal' ? `E:${h.old}` : `C:${h.old}→${h.new}`)).join('|')
}
function sigOld(hunks) {
  return hunks.map((h) => (h[0] === 'equal' ? `E:${h[1]}` : `C:${h[1]}→${h[2]}`)).join('|')
}

function makeRng(seed) {
  let s = seed
  return () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648
}

const rnd = makeRng(424242)
let diff = 0
let total = 0
for (let t = 0; t < 300; t++) {
  const len = 1 + Math.floor(rnd() * 25)
  const base = []
  for (let i = 0; i < len; i++) base.push('L' + i)
  const next = base.slice()
  const edits = 1 + Math.floor(rnd() * 5)
  for (let e = 0; e < edits; e++) {
    const at = Math.floor(rnd() * Math.max(1, next.length))
    const r = rnd()
    if (r < 0.35) next[at] = next[at] + '-m'
    else if (r < 0.7) next.splice(at, 0, 'ins-' + t + '-' + e)
    else if (next.length > 1) next.splice(at, 1)
  }
  total++
  if (sigOld(oldStructured(base.join('\n'), next.join('\n'))) !== sigNew(diffLinesStructured(base.join('\n'), next.join('\n')))) diff++
}
console.log(`hunk 结构差异：${diff}/${total} 例（均为最短编辑脚本在歧义处的不同选择）`)
