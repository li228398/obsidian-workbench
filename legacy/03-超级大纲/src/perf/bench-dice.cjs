/**
 * 03 性能基线：相似标题聚类的 dice 比较开销（现状 vs 预计算 bigram 集合）。
 *
 * 现状（heading-index.ts buildSimilarGroups）：候选对由 token 倒排剪枝，
 * 但每一对都调 diceCoefficient(a,b)，内部重新 getBigrams(a) / getBigrams(b)，
 * 于是同一个标题在 k 个候选对里要被反复切 bigram。
 *
 * 对照形态：每个标题的 bigram 集合只算一次，dice 只做集合交集。
 *
 * 用法：node perf/bench-dice.cjs perf/out/utils.cjs
 */
const path = require('path')
const { diceCoefficient } = require(path.resolve(process.argv[2] || path.join(__dirname, 'out', 'utils.cjs')))

// —— 合成标题：模拟真实大纲里的「长尾 + 少数高频词」分布 ——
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

function getBigrams(s) {
  const set = new Set()
  for (let i = 0; i + 1 < s.length; i++) set.add(s.slice(i, i + 2))
  return set
}
function diceWithCache(aSet, bSet) {
  if (aSet.size === 0 || bSet.size === 0) return 0
  let inter = 0
  const [small, big] = aSet.size <= bSet.size ? [aSet, bSet] : [bSet, aSet]
  for (const bg of small) if (big.has(bg)) inter++
  return (2 * inter) / (aSet.size + bSet.size)
}

function run(label, titles, tilesPerBucket) {
  // 模拟 bucket：同一批标题两两比较（最坏情况：同桶内全部互为候选）
  const pairs = []
  for (let i = 0; i < titles.length; i++) {
    for (let j = i + 1; j < Math.min(titles.length, i + 1 + tilesPerBucket); j++) pairs.push([titles[i], titles[j]])
  }

  let t0 = performance.now()
  let hits = 0
  for (const [a, b] of pairs) if (diceCoefficient(a, b) >= 0.92) hits++
  const msNow = performance.now() - t0

  t0 = performance.now()
  const cache = new Map()
  const setOf = (t) => {
    let s = cache.get(t)
    if (!s) cache.set(t, (s = getBigrams(t)))
    return s
  }
  let hits2 = 0
  for (const [a, b] of pairs) if (diceWithCache(setOf(a), setOf(b)) >= 0.92) hits2++
  const msFast = performance.now() - t0

  console.log(
    label + ' 标题=' + titles.length + ' 比较对=' + pairs.length +
    ' | 现状=' + msNow.toFixed(1) + 'ms 预计算=' + msFast.toFixed(1) + 'ms' +
    ' 加速=' + (msNow / msFast).toFixed(1) + 'x 命中=' + hits + '/' + hits2
  )
}

run('小库', makeTitles(300, 7), 40)
run('中库', makeTitles(1500, 11), 60)
run('大库', makeTitles(5000, 13), 80)
