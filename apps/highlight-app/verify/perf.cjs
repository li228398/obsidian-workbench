#!/usr/bin/env node
/**
 * perf.cjs —— 性能基准（不是断言脚本，是量化脚本）
 *
 * 为什么单独一份：回归脚本回答「对不对」，这份回答「快不快」。
 * 用 jsdom 跑真实 DOM，绝对耗时比真机慢 3~5 倍，但**同环境前后对比**是有效的。
 *
 * 测的六件事（按用户能感知的顺序）：
 *   ① 载入快照（解析 + 校验 + 首屏渲染）—— 打开 App 的等待
 *   ② 时间流整页重渲染 —— 切视图 / 点标签
 *   ③ 切知识卡片样式 —— 顶栏那个按钮
 *   ④ 搜索单键（解析 + 打分）—— 输入时的跟手感
 *   ⑤ 统计页渲染 —— 聚合全部块
 *   ⑥ 日历页渲染 —— 按天分组
 *
 * 用法：node verify/perf.cjs [块数]   默认 500,2000
 */

'use strict'

const fs = require('node:fs')
const path = require('path')

const HERE = path.join(__dirname, '..')
const SNAP = path.join(HERE, 'sample', 'snapshot.json')

let jsdom
try { jsdom = require('jsdom') } catch (e) {
  console.error('需要 jsdom：npm i jsdom -D')
  process.exit(2)
}
const { JSDOM } = jsdom

let html = fs.readFileSync(path.join(HERE, 'highlight-app.html'), 'utf8')
html = html.replace(/<script src="(src\/[^"]+)"[^>]*><\/script>/g, (_, p) =>
  `<script>\n${fs.readFileSync(path.join(HERE, p), 'utf8')}\n</script>`)
html = html.replace(/<script>\s*if \('serviceWorker'[\s\S]*?<\/script>/, '')

const dom = new JSDOM(html, { url: 'https://hlb.test/', runScripts: 'dangerously', pretendToBeVisual: true })
const w = dom.window, d = w.document
w.Element.prototype.scrollIntoView = function () { }
if (!w.URL.createObjectURL) w.URL.createObjectURL = () => 'blob:stub'
if (!w.URL.revokeObjectURL) w.URL.revokeObjectURL = () => { }
w.addEventListener('error', (e) => { /* 基准不求稳，忽略 */ })
w.console.error = function () { }

const $ = (s) => d.querySelector(s)
const tick = (ms) => new Promise((r) => setTimeout(r, ms || 0))
const wait = () => new Promise((r) => { if (d.readyState === 'complete') return r(); w.addEventListener('load', r) })

/** 高精度计时：返回毫秒，保留 1 位 */
const now = () => (w.performance || performance).now()
function ms(fn) {
  const t0 = now()
  const r = fn()
  return { t: Math.round((now() - t0) * 10) / 10, r }
}

/** 用样例块合成 N 块快照：id 唯一、时间错开，内容略有差异避免缓存作弊 */
function makeSnap(base, n) {
  const blocks = []
  const src = base.blocks
  for (let i = 0; i < n; i++) {
    const b = src[i % src.length]
    const day = 24 * 3600 * 1000
    blocks.push({
      ...b,
      id: `${b.id}-p${i}`,
      createdAt: (b.createdAt || 1760000000000) - i * day,
      content: `${b.content || ''}${i % 7 === 0 ? ` [第${i}块]` : ''}`,
    })
  }
  // blockCount 必须跟实际数组一致，否则契约校验直接判「数据文件损坏」→ 只剩空态（基准会失真）
  const out = { ...base, blocks, blockCount: blocks.length }
  if (Array.isArray(base.docs)) {
    out.docs = base.docs.map((x, i) => ({ ...x, text: `${x.text || ''}\n# 副本 ${i}\n${(x.text || '').slice(0, 2000)}` }))
  }
  return out
}

const rows = []

;(async () => {
  await wait(); await tick(120)
  const HLB = w.__HLB
  if (!HLB) { console.error('启动失败：window.__HLB 未定义'); process.exit(2) }
  const base = JSON.parse(fs.readFileSync(SNAP, 'utf8'))
  const views = w.HL.views

  const sizes = process.argv.slice(2).map(Number).filter(Boolean)
  if (!sizes.length) sizes.push(500, 2000)

  for (const n of sizes) {
    const snapObj = makeSnap(base, n)
    const text = JSON.stringify(snapObj)

    // ① 载入：解析 + 校验 + 首屏渲染（ingestText 内部会 pruneLikes/rebuildOrder/render）
    const a = ms(() => HLB.ingestText(text, 'perf.json', true))
    await tick(30)

    // ② 时间流整页
    HLB.S.tab = 'timeline'; HLB.S.tagFilter = ''; HLB.S.dateRange = null
    const b = ms(() => HLB.render())
    await tick(20)

    // ③ 切知识卡片（首次：样式切换 + 全量重渲染；再切回列表）
    const btn = $('#btn-cstyle')
    const c = ms(() => btn.click())
    await tick(20)
    const c2 = ms(() => btn.click())
    await tick(20)

    // ④ 搜索：三次不同关键词（冷索引一次 + 热两次）
    const qs = ['的', '工作', '笔记']
    const sTimes = qs.map((q) => {
      const r = ms(() => views.search(HLB.S.snap, q, 'block'))
      return { q, t: r.t, n: r.r.blocks.length }
    })
    // 搜索页渲染一次（含筛选下拉构建）
    HLB.S.tab = 'search'; HLB.S.q = '笔记'
    const s2 = ms(() => HLB.render())
    await tick(20)

    // ⑤ 统计页
    HLB.S.tab = 'stats'
    const e = ms(() => HLB.render())
    await tick(30)

    // ⑥ 日历页
    HLB.S.tab = 'calendar'
    const f = ms(() => HLB.render())
    await tick(20)

    HLB.S.tab = 'timeline'; HLB.S.q = ''

    rows.push({
      n,
      ingest: a.t,
      timeline: b.t,
      toCard: c.t,
      toList: c2.t,
      search: sTimes.map((x) => x.t),
      searchHit: sTimes.map((x) => x.n),
      searchView: s2.t,
      stats: e.t,
      calendar: f.t,
    })
  }

  // 输出一张可粘贴的表
  const head = ['块数', '载入', '时间流', '→卡片', '→列表', '搜索×3', '搜索页', '统计', '日历']
  const line = (cells) => '| ' + cells.join(' | ') + ' |'
  console.log('\n## 性能基准（jsdom，单位 ms）\n')
  console.log(line(head))
  console.log('|' + head.map(() => '---').join('|') + '|')
  for (const r of rows) {
    console.log(line([
      String(r.n), String(r.ingest), String(r.timeline), String(r.toCard), String(r.toList),
      r.search.join('/'), String(r.searchView), String(r.stats), String(r.calendar),
    ]))
  }
  console.log('\n搜索命中数：' + rows.map((r) => `${r.n}→${r.searchHit.join(',')}`).join('  '))
  console.log('\nJSON ' + JSON.stringify(rows))
  process.exit(0)
})().catch((e) => { console.error('ERR', (e && e.stack) || e); process.exit(2) })
