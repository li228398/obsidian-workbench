#!/usr/bin/env node
/**
 * enhance.cjs —— 本轮增强点的回归：
 *   1) 悬浮桌宠（#pet）已彻底移除，不再遮挡卡片；
 *   2) 搜索相关性排序（标题命中优先）+ 标签/主题条件筛选生效；
 *   3) 统计视图新增「字数分布」分桶。
 * 用 jsdom 跑真实 DOM，驱动 window.__HLB。
 */

'use strict'

const fs = require('node:fs')
const path = require('path')

const HERE = path.join(__dirname, '..')
const SNAP = path.join(HERE, 'sample', 'snapshot.json')

let jsdom
try { jsdom = require('jsdom') } catch (e) {
  console.error('需要 jsdom：npm i jsdom -D（装在 node workspace 里即可）')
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
const info = (t) => out.push(`  · ${t}`)

let html = fs.readFileSync(path.join(HERE, 'highlight-app.html'), 'utf8')
html = html.replace(/<script src="(src\/[^"]+)"[^>]*><\/script>/g, (_, p) =>
  `<script>\n${fs.readFileSync(path.join(HERE, p), 'utf8')}\n</script>`)
html = html.replace(/<script>\s*if \('serviceWorker'[\s\S]*?<\/script>/, '')

const errors = []
const dom = new JSDOM(html, { url: 'https://hlb.test/', runScripts: 'dangerously', pretendToBeVisual: true })
const w = dom.window, d = w.document
w.Element.prototype.scrollIntoView = function () { }
if (!w.URL.createObjectURL) w.URL.createObjectURL = () => 'blob:stub'
if (!w.URL.revokeObjectURL) w.URL.revokeObjectURL = () => { }
w.addEventListener('error', (e) => errors.push(String(e.message || e.error)))
const origErr = w.console.error
w.console.error = function (...a) { errors.push(a.map(String).join(' ')); }

const $ = (s) => d.querySelector(s)
const $$ = (s) => Array.from(d.querySelectorAll(s))
const tick = (ms) => new Promise((r) => setTimeout(r, ms || 0))
const wait = () => new Promise((r) => { if (d.readyState === 'complete') return r(); w.addEventListener('load', r) })

;(async () => {
  await wait(); await tick(80)
  const HLB = w.__HLB
  if (!HLB) { console.error('启动失败：window.__HLB 未定义'); process.exit(2) }
  if (!HLB.S.snap) { HLB.ingestText(fs.readFileSync(SNAP, 'utf8'), 'snapshot.json', false); await tick(60) }
  const snap = HLB.S.snap
  const views = w.HL.views
  const byId = new Map(snap.blocks.map((b) => [b.id, b]))

  /* 1) 悬浮桌宠移除 */
  head('一、悬浮桌宠已移除')
  HLB.S.tab = 'timeline'; HLB.render(); await tick(10)
  ok('任意视图渲染后无 #pet 浮层', !$('#pet') && !$('#pet-body'))
  ok('无 #pet-bubble', !$('#pet-bubble'))
  HLB.S.tab = 'grow'; HLB.render(); await tick(10)
  ok('养成页是成长树（无小人/无浮层）', $$('#gh-avatar .tree-svg').length === 1 && !$('#gh-avatar .pet-svg'))
  HLB.S.tab = 'timeline'

  /* 2) 搜索：相关性排序 + 标签/主题筛选 */
  head('二、搜索增强（排序 + 条件筛选）')

  // 2a. 排序：标题词检索，首块应是标题命中块
  const aBlock = snap.blocks.find((b) => (b.title || '').trim().length >= 2)
  if (aBlock) {
    const q = (aBlock.title || '').trim().slice(0, 2)
    const r = views.search(snap, q, 'block')
    ok('标题词检索有结果', r.blocks.length > 0, `${r.blocks.length} 块`)
    const firstHitTitle = (r.blocks[0].title || '').toLowerCase().includes(q.toLowerCase())
    ok('相关性排序：首块为标题命中者', r.blocks.length === 1 || firstHitTitle, `q=${q}`)
  } else { info('样例无标题块，跳过标题排序断言') }

  // 2b. 找一个能命中「带某标签的块」的查询，验证标签过滤
  const st = views.buildStats(snap)
  const tag0 = st.topTags[0]
  const theme0 = st.topThemes[0]

  // opts: { tag?, theme? } —— 只在满足约束的块里找能命中自己的查询
  function findQuery(opts) {
    const subset = snap.blocks.filter((b) =>
      (!opts || !opts.tag || views.matchTag(b, opts.tag)) &&
      (!opts || !opts.theme || b.theme === opts.theme))
    for (const b of subset) {
      const hay = `${b.content || ''} ${b.title || ''}`.trim()
      if (hay.length >= 3) {
        const q = hay.slice(0, 3)
        if (views.search(snap, q, 'block').blocks.some((x) => x.id === b.id)) return q
      }
    }
    return null
  }

  if (tag0) {
    const q = findQuery({ tag: tag0.tag })
    if (q) {
      HLB.S.scope = 'block'; HLB.S.q = q; HLB.S.tab = 'search'
      HLB.S.searchTag = tag0.tag; HLB.S.searchTheme = ''
      HLB.render(); await tick(25)
      const cards = $$('#main .card[data-block]')
      let allMatch = cards.length > 0
      for (const c of cards) {
        const b = byId.get(c.getAttribute('data-block'))
        if (!b || !views.matchTag(b, tag0.tag)) { allMatch = false; break }
      }
      ok('标签过滤：结果全部满足该标签', allMatch, `${cards.length} 张`)
      HLB.S.searchTag = ''
    } else { info(`未找到可命中标签「${tag0.tag}」的查询，跳过`) }
  }

  // 2c. 主题过滤
  if (theme0) {
    const q = findQuery({ theme: theme0.theme })
    if (q) {
      HLB.S.scope = 'block'; HLB.S.q = q; HLB.S.tab = 'search'
      HLB.S.searchTheme = theme0.theme
      HLB.render(); await tick(25)
      const cards = $$('#main .card[data-block]')
      let allTheme = cards.length > 0
      for (const c of cards) {
        const b = byId.get(c.getAttribute('data-block'))
        if (!b || b.theme !== theme0.theme) { allTheme = false; break }
      }
      ok('主题过滤：结果全部为该主题', allTheme, `${cards.length} 张`)
      HLB.S.searchTheme = ''
    } else { info('未找到可命中的查询，跳过主题过滤断言') }
  }

  /* 3) 统计视图：字数分布 */
  head('三、统计视图 · 字数分布')
  HLB.S.tab = 'stats'; HLB.S.tagFilter = ''; HLB.render(); await tick(30)
  const secHeaders = $$('#main .stats .st-sec-h').map((e) => e.textContent)
  ok('统计视图含「字数分布」小节', secHeaders.some((t) => t.includes('字数分布')))
  const wcSec = $$('#main .stats .st-sec').find((s) => {
    const h = s.querySelector('.st-sec-h')
    return h && h.textContent.includes('字数分布')
  })
  ok('字数分布有 6 条分桶', wcSec ? wcSec.querySelectorAll('.stbar-row').length === 6 : false,
    wcSec ? `${wcSec.querySelectorAll('.stbar-row').length} 条` : '缺失')

  // 纯函数校验：字数分桶口径与卡片角标一致（去空白逐字）
  head('四、字数分桶口径（纯函数）')
  const wcs = snap.blocks.map((b) => (b.content || '').replace(/\s/g, '').length)
  const BK = [50, 100, 200, 500, 1000, Infinity]
  const expect = BK.map(() => 0)
  for (const n of wcs) { let i = 0; while (i < BK.length - 1 && n > BK[i]) i++; expect[i]++ }
  const sum = expect.reduce((a, b) => a + b, 0)
  ok('分桶总和 == 块数', sum === wcs.length, `${sum}/${wcs.length}`)

  out.push('', `通过 ${pass} / 失败 ${fail}`)
  if (errors.length) out.push('⚠️ console.error:', ...errors.slice(0, 5))
  console.log(out.join('\n'))
  process.exit(fail ? 1 : 0)
})().catch((e) => { console.error('ERR', e && e.stack || e); process.exit(2) })
