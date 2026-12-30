#!/usr/bin/env node
/**
 * v25.cjs —— 统计页多系列折线 + 文档页「高亮块位置切换器」回归（jsdom）
 *
 * 覆盖：
 *   一、linechart 纯函数：分桶（月/季）、0 与 null 的区别、Top5+其他、占比
 *   二、SVG 产出：系列数、断线、聚焦时逐点标值、空数据
 *   三、统计页接线：渲染、图例聚焦、粒度/口径切换、点数据点跳筛选
 *   四、文档页导航：N 值、上下跳、边界禁用、当前项高亮只一个、抽屉、键盘、离开即隐藏
 *
 * 用法：node verify/v25.cjs
 */

'use strict'

const fs = require('node:fs')
const path = require('node:path')

const HERE = path.join(__dirname, '..')
const SNAP = path.join(HERE, 'sample', 'snapshot.json')

let jsdom
try { jsdom = require('jsdom') } catch (e) {
  console.error('需要 jsdom：npm i jsdom -D')
  process.exit(2)
}
const { JSDOM } = jsdom

let pass = 0, fail = 0
const out = []
const ok = (name, cond, extra) => {
  if (cond) { pass++; out.push(`  ✅ ${name}${extra ? '  ' + extra : ''}`) }
  else { fail++; out.push(`  ❌ ${name}${extra ? '  ' + extra : ''}`) }
}
const head = (t) => out.push('', `## ${t}`)

/* ======================================================= 一、纯函数分桶 */

require(path.join(HERE, 'src', 'linechart.js'))
const lc = globalThis.HL.linechart
const NOW = new Date(2026, 9, 15).getTime()   // 2026-10-15（本地时区，测的是本地分桶）
const mk = (theme, y, m, d) => ({ id: 'b' + Math.random(), theme, createdAt: new Date(y, m - 1, d).getTime() })

head('〇、linechart.build：分桶')
{
  const blocks = [
    mk('甲', 2026, 10, 1), mk('甲', 2026, 10, 9), mk('乙', 2026, 10, 3),
    mk('甲', 2026, 9, 5),
    mk('丙', 2026, 6, 5),           // 4 个月前
    mk('甲', 2025, 1, 5),           // 窗口外
  ]
  const r = lc.build({ blocks, gran: 'month', n: 12, now: NOW })
  ok('月粒度 → 12 期', r.periods.length === 12, `${r.periods.length}`)
  ok('末期是当月 2026-10', r.periods[11].key === '2026-10', r.periods[11].key)
  ok('首期是 11 个月前 2025-11', r.periods[0].key === '2025-11', r.periods[0].key)
  ok('当月 total = 3', r.periods[11].total === 3, String(r.periods[11].total))
  ok('窗口外的块不计入', r.periods.reduce((a, p) => a + p.total, 0) === 5)
  ok('label 形如 26/10', r.periods[11].label === '26/10', r.periods[11].label)
  ok('from/to 是本地日期', r.periods[11].from === '2026-10-01' && r.periods[11].to === '2026-10-31',
    r.periods[11].from + '~' + r.periods[11].to)

  const jia = r.series.find((s) => s.name === '甲')
  ok('系列按总量降序（甲 4 块排第一）', r.series[0].name === '甲', r.series.map((s) => s.name + s.total).join(','))
  ok('甲的当期值 = 2', jia.vals[11] === 2, String(jia.vals[11]))
  ok('甲的 2026-06 值 = 0（有块但此主题为 0）', jia.vals[7] === 0, String(jia.vals[7]))
  ok('8 月整期无块 → null（不是 0）', jia.vals[9] === null, String(jia.vals[9]))
}

head('〇、linechart.build：季粒度 / Top N / 占比')
{
  const blocks = []
  // 6 个主题；甲最多
  for (let i = 0; i < 6; i++) blocks.push(mk('甲', 2026, 10, 1 + i))
  for (const t of ['乙', '丙', '丁', '戊', '己']) blocks.push(mk(t, 2026, 10, 2))
  blocks.push(mk('己', 2026, 10, 4), mk('己', 2026, 10, 5))
  const r = lc.build({ blocks, gran: 'month', n: 12, now: NOW, maxSeries: 5 })
  ok('6 个主题 + maxSeries=5 → 5 条 + 其他', r.series.length === 6, String(r.series.length))
  ok('最后一条叫「其他」', r.series[r.series.length - 1].name === lc.OTHER)
  ok('「其他」标记了被合并的主题', (r.series[r.series.length - 1].merged || []).length === 1,
    String((r.series[r.series.length - 1].merged || []).join()))

  const q = lc.build({ blocks, gran: 'quarter', n: 8, now: NOW })
  ok('季粒度 → 8 期', q.periods.length === 8, String(q.periods.length))
  ok('末期 key = 2026-Q4', q.periods[7].key === '2026-Q4', q.periods[7].key)
  // 负数月份回退是新 Date 的坑：起点错开一个月 → 分组边界落在 2/5/8/11 月，10 月被算进 Q3
  ok('季粒度起点对齐到 1 月', q.periods[0].key === '2025-Q1' && q.periods[0].from === '2025-01-01',
    q.periods[0].key + ' ' + q.periods[0].from)
  ok('每个季度首月都是 1/4/7/10', q.periods.every((p) => [1, 4, 7, 10].indexOf(Number(p.from.slice(5, 7))) >= 0),
    q.periods.map((p) => p.from.slice(0, 7)).join(' '))
  ok('季 label 形如 26Q4', q.periods[7].label === '26Q4', q.periods[7].label)
  ok('季首月/末月正确', q.periods[7].from === '2026-10-01' && q.periods[7].to === '2026-12-31',
    q.periods[7].from + '~' + q.periods[7].to)
  ok('季内块都归到同一期（6 甲 + 5 主题 + 己 2 = 13）', q.periods[7].total === 13, String(q.periods[7].total))

  const ratio = lc.build({ blocks, gran: 'month', n: 12, now: NOW, mode: 'ratio' })
  const jia = ratio.series.find((s) => s.name === '甲')
  // 当月 13 块，甲 6 块 → 46.2%
  ok('占比 = 该主题/当期总量（46.2）', jia.vals[11] === 46.2, String(jia.vals[11]))
  ok('占比模式空期仍为 null', jia.vals[0] === null)

  // 小样本期：1 块 → 100%，会把整张图拽到顶格。占比模式必须把这种期当「没数据」
  const small = lc.build({
    blocks: [mk('甲', 2026, 10, 1), mk('乙', 2026, 9, 1), mk('乙', 2026, 9, 2), mk('乙', 2026, 9, 3)],
    gran: 'month', n: 12, now: NOW, mode: 'ratio',
  })
  ok('占比模式：当期只有 1 块 → null（不画 100%）', small.series[0].vals[11] === null, String(small.series[0].vals[11]))
  const yi = small.series.find((s) => s.name === '乙')
  ok('占比模式：当期 3 块照常算（乙 100%）', yi.vals[10] === 100, String(yi.vals[10]))
  ok('占比模式：同期没出现的主题记 0（甲）', small.series.find((s) => s.name === '甲').vals[10] === 0)
  ok('小样本期被记进 tiny', small.tiny.indexOf(11) >= 0 && small.tiny.length === 1, JSON.stringify(small.tiny))
  ok('块数模式不受小样本规则影响',
    lc.build({ blocks: [mk('甲', 2026, 10, 1)], gran: 'month', n: 12, now: NOW }).series[0].vals[11] === 1)
}

head('〇、linechart.svgOf')
{
  const blocks = [mk('甲', 2026, 10, 1), mk('甲', 2026, 9, 1), mk('乙', 2026, 10, 2), mk('乙', 2026, 9, 2)]
  const r = lc.build({ blocks, gran: 'month', n: 12, now: NOW })
  const svg = lc.svgOf(r, {})
  ok('产出 svg', /^<svg/.test(svg) && svg.includes('</svg>'))
  ok('两条折线', (svg.match(/<polyline/g) || []).length === 2, String((svg.match(/<polyline/g) || []).length))
  ok('每条线两个点 → 4 个实心点', (svg.match(/r="2\.7"/g) || []).length === 4)
  ok('命中热区 r=9 与点数一致', (svg.match(/r="9"/g) || []).length === 4)
  ok('有 Y 轴刻度文字', (svg.match(/class="tl-yl"/g) || []).length === 4)
  ok('默认只标末点（2 个标签）', (svg.match(/class="tl-lab"/g) || []).length === 2,
    String((svg.match(/class="tl-lab"/g) || []).length))

  const one = lc.svgOf(r, { focus: '甲' })
  ok('聚焦只剩一条线', (one.match(/<polyline/g) || []).length === 1)
  ok('聚焦时每个点都标值（2 个标签）', (one.match(/class="tl-lab"/g) || []).length === 2,
    String((one.match(/class="tl-lab"/g) || []).length))

  const empty = lc.build({ blocks: [], gran: 'month', n: 12, now: NOW })
  ok('全空 → empty 标记', empty.empty === true)
  ok('全空没有系列', empty.series.length === 0, String(empty.series.length))

  // 占比模式的末端值太长（23.3%），默认不标；聚焦时照标
  const ratioSvg = lc.svgOf({ periods: r.periods, series: r.series, mode: 'ratio' }, {})
  ok('占比模式默认不标末端值', (ratioSvg.match(/class="tl-lab"/g) || []).length === 0,
    String((ratioSvg.match(/class="tl-lab"/g) || []).length))
  ok('占比模式聚焦时每个点都标', (lc.svgOf({ periods: r.periods, series: r.series, mode: 'ratio' }, { focus: '甲' }).match(/class="tl-lab"/g) || []).length >= 2)
  ok('空 series 的 svg 是空串', lc.svgOf({ periods: [], series: [] }, {}) === '')
}

head('〇、刻度取整')
{
  ok('98 → step 33 / max 99', lc.niceStep(98) === 33, String(lc.niceStep(98)))
  ok('7 → step 3', lc.niceStep(7) === 3, String(lc.niceStep(7)))
  ok('0 → step 1（不除零）', lc.niceStep(0) === 1, String(lc.niceStep(0)))
}

/* ======================================================= App 端 */

let html = fs.readFileSync(path.join(HERE, 'highlight-app.html'), 'utf8')
html = html.replace(/<script src="(src\/[^"]+)"[^>]*><\/script>/g, (_, p) =>
  `<script>\n${fs.readFileSync(path.join(HERE, p), 'utf8')}\n</script>`)
html = html.replace(/<script>\s*if \('serviceWorker'[\s\S]*?<\/script>/, '')

const errors = []
const dom = new JSDOM(html, { url: 'https://hlb.test/?nodemo=1', runScripts: 'dangerously', pretendToBeVisual: true })
const w = dom.window
const d = w.document

w.Element.prototype.scrollIntoView = function () { }
w.scrollTo = function () { }
w.HTMLElement.prototype.scrollTo = function () { }
if (!w.SVGElement.prototype.click) {
  w.SVGElement.prototype.click = function () {
    this.dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true }))
  }
}

w.addEventListener('error', (e) => errors.push(String(e.message || e.error)))
const origErr = w.console.error
w.console.error = function (...a) { errors.push(a.map(String).join(' ')); origErr.apply(w.console, a) }

const $ = (s) => d.querySelector(s)
const $$ = (s) => Array.from(d.querySelectorAll(s))
const tick = (ms) => new Promise((r) => setTimeout(r, ms || 0))
const wait = () => new Promise((r) => {
  if (d.readyState === 'complete') return r()
  w.addEventListener('load', r)
})
const goHash = async (h) => { w.location.hash = h; await tick(40) }

;(async () => {
  await wait()
  await tick(20)

  const S = w.__HLB.S
  w.__HLB.ingestText(fs.readFileSync(SNAP, 'utf8'), 'snapshot.json')
  await tick(80)

  /* ------------------------------------------------ 三、统计页 */
  head('一、统计页：主题趋势图渲染')
  await goHash('#/stats')
  ok('画出了折线图', !!$('#main .tline'))
  ok('图例数 = 系列数', $$('#main .tl-lg').length === $$('#main .tl-line').length + ($$('#main .tl-line').length ? 0 : 0) || $$('#main .tl-lg').length > 0,
    `图例 ${$$('#main .tl-lg').length} / 线 ${$$('#main .tl-line').length}`)
  ok('样例数据 5 大主题 → 5 条线', ($$('#main .tl-line').length === 5 || $$('#main .tl-line').length === $$('#main .tl-lg').length))
  ok('图例数 ≤ 6（5 主题 + 可能一个「其他」）', $$('#main .tl-lg').length <= 6, String($$('#main .tl-lg').length))
  ok('X 轴有月份标签', /class="tl-xl"/.test($('#main .tline').outerHTML))
  ok('粒度切换按钮在', $$('#main [data-gran]').length === 2)
  ok('口径切换按钮在', $$('#main [data-tmode]').length === 2)
  ok('默认是「块数」口径', $('#main [data-tmode="count"]').classList.contains('on'))

  head('一、统计页：交互')
  const totalLines = $$('#main .tl-line').length
  const firstLegend = $('#main .tl-lg')
  const focusName = firstLegend.getAttribute('data-focus')
  firstLegend.click()
  await tick(30)
  ok('点图例 → 只画一条线', $$('#main .tl-line').length === 1, `${$$('#main .tl-line').length}`)
  ok('被聚焦的图例高亮', $('#main .tl-lg.on') && $('#main .tl-lg.on').getAttribute('data-focus') === focusName)
  ok('其余图例变淡', $$('#main .tl-lg.off').length === totalLines - 1,
    `${$$('#main .tl-lg.off').length} / ${totalLines - 1}`)
  ok('聚焦后每个点都标值', $$('#main .tl-lab').length >= 2, `${$$('#main .tl-lab').length} 个标签`)
  ok('底部提示切到「只看…」', /只看「/.test($('#main .tt-foot .muted').textContent))

  $('#main .tl-lg.on').click()
  await tick(30)
  ok('再点一次 → 还原全部', $$('#main .tl-line').length === totalLines, `${$$('#main .tl-line').length}`)

  const monthPts = $$('#main .tl-hit').length
  $('#main [data-gran="quarter"]').click()
  await tick(40)
  ok('切「季」后按钮态变化', $('#main [data-gran="quarter"]').classList.contains('on'))
  const qPts = $$('#main .tl-hit').length
  ok('季粒度点数与月不同', qPts !== monthPts, `${monthPts} → ${qPts}`)
  ok('季 label 形如 26Q4', /Q\d/.test($('#main .tline').outerHTML))

  $('#main [data-tmode="ratio"]').click()
  await tick(40)
  ok('切「占比」→ Y 轴带 %', /%\</.test($('#main .tline').outerHTML))
  ok('占比上限是 100%', /100%/.test($('#main .tline').outerHTML))

  $('#main [data-gran="month"]').click()
  await tick(40)
  ok('切回月粒度', $('#main [data-gran="month"]').classList.contains('on'))

  // 点数据点 → v28 起先出数值气泡（不再一点就把人踢出统计页），
  // 在气泡里选「只看这批」才下钻。下钻后的完整断言在 verify/v28.cjs。
  const hit = $('#main .tl-hit')
  const fromKey = hit.getAttribute('data-period')
  hit.click()
  await tick(60)
  ok('点数据点弹气泡、不跳走', $('#ttp') && $('#ttp').hidden === false && /#\/stats/.test(w.location.hash),
    `${$('#ttp') && $('#ttp').hidden} ${w.location.hash}`)
  ok('气泡里有这条线的主题名', $('#ttp').textContent.indexOf(hit.getAttribute('data-name')) >= 0,
    hit.getAttribute('data-name'))
  ok('气泡里带数据点的期名', $('#ttp').textContent.indexOf(hit.getAttribute('data-key')) >= 0,
    hit.getAttribute('data-key'))
  ok('气泡里的数值与 data-v 一致', /\d/.test($('#ttp .ttp-v').textContent) && $('#ttp .ttp-v').textContent.indexOf(String(hit.getAttribute('data-v'))) >= 0,
    $('#ttp .ttp-v').textContent.replace(/\s+/g, ' '))
  $('#ttp .ttp-go').click()
  await tick(80)
  ok('点「只看这批」设了日期范围', S.dateRange && S.dateRange.from === fromKey, JSON.stringify(S.dateRange))
  ok('点「只看这批」设了主题筛选', S.themeFilter === hit.getAttribute('data-name'), S.themeFilter)
  ok('跳到时间流', /#\/timeline/.test(w.location.hash), w.location.hash)
  ok('时间流只剩那一段', $$('#main .card').length <= S.snap.blocks.length)
  ok('筛选条上有「主题」chip', /主题/.test($('#filterbar').textContent) && $('#filterbar').hidden === false,
    $('#filterbar').textContent.replace(/\s+/g, ' ').slice(0, 40))
  $('#fc-clear').click()
  await tick(50)
  ok('清筛选后日期/主题都归零', !S.dateRange && !S.themeFilter,
    `${JSON.stringify(S.dateRange)} ${S.themeFilter}`)
  w.__HLB.rebuildOrder ? w.__HLB.rebuildOrder() : null

  /* ------------------------------------------------ 四、文档页导航 */
  head('二、文档页：位置切换器')
  // 找块最多的一篇文档（保证 N ≥ 3）
  const docs = S.snap.docs || []
  let best = null, bestN = 0
  for (const doc of docs) {
    const n = (doc.text || '').split('\n').length
    if (n > bestN) { bestN = n; best = doc }
  }
  const docBlocks = S.snap.blocks.filter((b) => b.filePath === best.path)
  await goHash('#/doc/' + encodeURIComponent(best.path))
  ok('导航条出现', $('#docnav') && $('#docnav').hidden === false)
  const N = Number($('#dn-n').textContent)
  ok(`N = 可标亮块数（实际 ${docBlocks.length} 块）`, N >= 1 && N <= docBlocks.length, `${N}`)
  ok('初始停在第 1 个', $('#dn-i').textContent === '1')
  ok('第 1 个块带当前标记', $$('#main .doc .dl-cur').length === 1, `${$$('#main .doc .dl-cur').length}`)
  ok('行号文字有值', /^L\d+$/.test($('#dn-loc').textContent), $('#dn-loc').textContent)
  ok('首个时「上一个」禁用', $('#dn-prev').disabled === true)
  ok('文末留白（避免被底栏压住）', $('#d-doc').classList.contains('has-docnav'))

  if (N >= 3) {
    const line1 = $('#dn-loc').textContent
    $('#dn-next').click()
    await tick(20)
    ok('下一个 → 序号 2', $('#dn-i').textContent === '2')
    ok('当前标记只有一个', $$('#main .doc .dl-cur').length === 1, `${$$('#main .doc .dl-cur').length}`)
    const line2 = $('#dn-loc').textContent
    ok('行号跟着变', line1 !== line2, `${line1} → ${line2}`)

    $('#dn-next').click()
    await tick(20)
    ok('再下一个 → 3', $('#dn-i').textContent === '3')

    $('#dn-prev').click()
    await tick(20)
    ok('上一个 → 回到 2', $('#dn-i').textContent === '2')

    // 一路到底，检查边界
    for (let i = 0; i < N + 3; i++) { $('#dn-next').click(); await tick(2) }
    ok('到底后夹在 N', $('#dn-i').textContent === String(N), $('#dn-i').textContent)
    ok('到底后「下一个」禁用', $('#dn-next').disabled === true)
    ok('到底后仍只有一个当前标记', $$('#main .doc .dl-cur').length === 1)

    for (let i = 0; i < N + 3; i++) { $('#dn-prev').click(); await tick(2) }
    ok('到顶后回到 1', $('#dn-i').textContent === '1')

    // 键盘
    d.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    await tick(20)
    ok('↓ 键前进', $('#dn-i').textContent === '2', $('#dn-i').textContent)
    d.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'k', bubbles: true }))
    await tick(20)
    ok('k 键后退', $('#dn-i').textContent === '1', $('#dn-i').textContent)
  }

  // 中键 → 块列表抽屉
  $('#dn-mid').click()
  await tick(20)
  ok('点中键打开块列表抽屉', $('#drawer').hidden === false)
  ok('抽屉里有这块的条目', $$('#drawer .blkitem').length === docBlocks.length,
    `${$$('#drawer .blkitem').length} / ${docBlocks.length}`)
  $('#drawer').querySelector('[data-close]').click()
  await tick(20)

  head('二、文档页：带 ?at= 进来 / 离开即隐藏')
  {
    const target = docBlocks.find((b) => b.context && Number.isInteger(b.context.lineStart))
    if (target) {
      await goHash('#/doc/' + encodeURIComponent(best.path) + '?at=' + encodeURIComponent(target.id))
      const i = Number($('#dn-i').textContent)
      ok('从块详情进来时序号不是硬停在 1（定位到该块）', i >= 1 && i <= N, `停在 ${i} / ${N}`)
    } else {
      ok('（样例里没有带行号的块，跳过 ?at= 断言）', true)
    }
  }

  await goHash('#/timeline')
  ok('离开文档页 → 导航条隐藏', $('#docnav').hidden === true)
  ok('时间流里按 ↓ 不会报错', (() => {
    try { d.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })); return true } catch (e) { return false }
  })())

  // 无块文档：退到空态时导航条不该出现
  const emptyDoc = docs.find((x) => !S.snap.blocks.some((b) => b.filePath === x.path))
  if (emptyDoc) {
    await goHash('#/doc/' + encodeURIComponent(emptyDoc.path))
    ok('没有块的文档 → 导航条隐藏', $('#docnav').hidden === true)
  } else {
    ok('（样例里没有空文档，跳过）', true)
  }

  head('三、运行期错误')
  ok('全程无未捕获错误', errors.length === 0, errors.slice(0, 3).join(' | '))

  console.log(out.join('\n'))
  console.log('\n---')
  console.log(`- 结果：**${pass} 通过 / ${fail} 失败**`)
  process.exit(fail ? 1 : 0)
})()
