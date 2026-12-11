/**
 * 03 性能基线：每标题的规范化流水线 normalize → cleanTitle → computeAliasKeys。
 *
 * 现状：indexFile 对 metadataCache 里的每个标题各跑一遍；标题文本在库里重复率很高
 * （同一章节名散在多份笔记里），每次重算纯属浪费。
 * 对照：按原始文本 memo，一次算完复用。
 *
 * 用法：node perf/bench-headings.cjs perf/out/utils.cjs
 */
const path = require('path')
const { normalize, cleanTitle, computeAliasKeys } = require(path.resolve(process.argv[2] || path.join(__dirname, 'out', 'utils.cjs')))

const SEPARATORS = ':：|｜—·-'

const HEADS = [
  '一、时间管理的基本假设', '二、时间管理的基本假设', '三、时间管理的基本假设',
  '1.1 为什么先做取舍', '1.2 为什么先做取舍', '2.1 复盘的四层结构',
  '第一章 知识管理：从收集到输出', '第二章 知识管理：从收集到输出',
  '阅读笔记模板', '阅读笔记模板（二）', '写作：把想法压成一句话',
  '项目复盘 · 阶段一', '项目复盘 · 阶段二', '绩效面谈要点',
  '数据库设计入门', '数据库设计进阶', '前端性能清单',
  '统计口径说明', '预算编制流程', '汇报材料骨架',
]

function makeHeadings(n, seed) {
  const out = []
  let s = seed
  const rnd = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648
  for (let i = 0; i < n; i++) {
    // 80% 命中上面那批「到处都是」的标题，20% 长尾
    if (rnd() < 0.8) out.push(HEADS[Math.floor(rnd() * HEADS.length)])
    else out.push(HEADS[Math.floor(rnd() * HEADS.length)] + ' 补充 ' + i)
  }
  return out
}

function pipeline(h) {
  const norm = normalize(h)
  const core = cleanTitle(norm, SEPARATORS)
  const aliases = computeAliasKeys(h, norm, true, SEPARATORS)
  return core + '|' + aliases.length
}

const cases = [
  { n: 10000, label: '1 万条标题' },
  { n: 30000, label: '3 万条标题' },
  { n: 80000, label: '8 万条标题' },
]

for (const c of cases) {
  const heads = makeHeadings(c.n, 17)

  let t0 = performance.now()
  let acc = 0
  for (const h of heads) acc += pipeline(h).length
  const msNow = performance.now() - t0

  t0 = performance.now()
  const memo = new Map()
  let acc2 = 0
  for (const h of heads) {
    let v = memo.get(h)
    if (v === undefined) {
      v = pipeline(h)
      memo.set(h, v)
    }
    acc2 += v.length
  }
  const msMemo = performance.now() - t0

  console.log(
    c.label + ' 唯一文本=' + memo.size +
    ' | 现状=' + msNow.toFixed(1) + 'ms memo=' + msMemo.toFixed(1) + 'ms' +
    ' 加速=' + (msNow / msMemo).toFixed(1) + 'x' + (acc === acc2 ? '' : '  ⚠结果不一致')
  )
}
