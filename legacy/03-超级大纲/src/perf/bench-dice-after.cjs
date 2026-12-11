/**
 * E-3b（2026-12-06）改后实测：相似聚类的 dice 现在走 `diceFromBigrams` + 按 bucket 预切 bigram。
 *
 * 与 bench-dice.cjs 同一套合成标题与配对方式，但两条路径都调**仓库里真实导出**的函数：
 *   现状  = diceCoefficient(a, b)（每对内部重切两遍）
 *   改后  = diceFromBigrams(a, b, bigramsOf(a), bigramsOf(b)) + Map 缓存（等价于 bucket 内预切）
 *
 * 用法：node perf/bench-dice-after.cjs perf/out/utils-after.cjs
 */
const path = require('path')
const utils = require(path.resolve(process.argv[2] || path.join(__dirname, 'out', 'utils-after.cjs')))
const { diceCoefficient, diceFromBigrams, bigramsOf } = utils

const TOPICS = ['指南', '笔记', '方法', '复盘', '清单', '小结', '路线', '心法', '入门', '进阶']
const NOUNS = ['时间管理', '知识管理', '阅读', '写作', '项目管理', '绩效', '复盘', '读书', '学习', '记忆',
  '前端', '后端', '数据库', '产品', '设计', '研究', '实验', '统计', '预算', '汇报']
function makeTitles(n, seed) {
  const out = []
  let s = seed
  const rnd = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648
  for (let i = 0; i < n; i++) {
    const a = NOUNS[Math.floor(rnd() * NOUNS.length)]
    const b = TOPICS[Math.floor(rnd() * TOPICS.length)]
    out.push(a + b + (i % 7 === 0 ? String(i) : ''))
  }
  return out
}

function run(label, titles, perBucket) {
  const pairs = []
  for (let i = 0; i < titles.length; i++) {
    for (let j = i + 1; j < Math.min(titles.length, i + 1 + perBucket); j++) pairs.push([titles[i], titles[j]])
  }

  let t0 = performance.now()
  let hits = 0
  for (const [a, b] of pairs) if (diceCoefficient(a, b) >= 0.92) hits++
  const msNow = performance.now() - t0

  t0 = performance.now()
  const cache = new Map()
  const setOf = (t) => {
    let v = cache.get(t)
    if (!v) cache.set(t, (v = bigramsOf(t)))
    return v
  }
  let hits2 = 0
  for (const [a, b] of pairs) if (diceFromBigrams(a, b, setOf(a), setOf(b)) >= 0.92) hits2++
  const msFast = performance.now() - t0

  // 差值与命中数核对放到计时之外（否则等于把两条路径都算进"改后"）
  let maxDiff = 0
  for (let i = 0; i < pairs.length; i += 37) {
    const [a, b] = pairs[i]
    const d = Math.abs(diceFromBigrams(a, b, setOf(a), setOf(b)) - diceCoefficient(a, b))
    if (d > maxDiff) maxDiff = d
  }

  console.log(
    label + ' 标题=' + titles.length + ' 比较对=' + pairs.length +
    ' | 现状=' + msNow.toFixed(1) + 'ms 改后=' + msFast.toFixed(1) + 'ms' +
    ' 加速=' + (msNow / msFast).toFixed(1) + 'x 命中=' + hits + '/' + hits2 +
    ' 最大差=' + maxDiff
  )
}

run('小库', makeTitles(300, 7), 40)
run('中库', makeTitles(1500, 11), 60)
run('大库', makeTitles(5000, 13), 80)
