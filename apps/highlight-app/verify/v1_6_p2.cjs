#!/usr/bin/env node
/**
 * v1_6_p2.cjs —— App 1.6 P2 回归（豆包工作 2027-01-02）
 * 覆盖：
 *   1. src/app.js 的详细统计页 / 设置页渲染层已拆到 app-stats.js / app-settings.js，HTML 与 SW 接线齐全；
 *   2. 拆分后 #/stats 与 #/settings 仍可正常渲染、设置搜索可用、全程无未捕获错误；
 *   3. 移动端底栏收敛为 5 项（数据/时间流/文档与大纲/健康管理/我的），日历仍可从数据页入口进入且归入「数据」高亮。
 * 用法：node verify/v1_6_p2.cjs
 */
'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { JSDOM } = require('jsdom')

const HERE = path.join(__dirname, '..')
let pass = 0, fail = 0
const out = []
const ok = (name, cond, extra) => {
  if (cond) { pass++; out.push(`  ✅ ${name}${extra ? '  ' + extra : ''}`) }
  else { fail++; out.push(`  ❌ ${name}${extra ? '  ' + extra : ''}`) }
}
const head = (t) => out.push('', `## ${t}`)
const tick = (ms) => new Promise((r) => setTimeout(r, ms || 0))

;(async () => {
  head('一、P2 拆分文件与接线契约')
  const appSrc = fs.readFileSync(path.join(HERE, 'src', 'app.js'), 'utf8')
  const statsSrc = fs.readFileSync(path.join(HERE, 'src', 'app-stats.js'), 'utf8')
  const settingsSrc = fs.readFileSync(path.join(HERE, 'src', 'app-settings.js'), 'utf8')
  const htmlRaw = fs.readFileSync(path.join(HERE, 'highlight-app.html'), 'utf8')
  const swSrc = fs.readFileSync(path.join(HERE, 'service-worker.js'), 'utf8')

  ok('app-stats.js / app-settings.js 已生成且语法可解析', (() => {
    try { new Function(statsSrc); new Function(settingsSrc); return true } catch { return false }
  })())
  ok('app-stats.js 承载详细统计页（含 stats / 节奏卡挂载）', statsSrc.includes('function renderStats()') && statsSrc.includes('class="stats"') && statsSrc.includes('getRhythmTipPool'))
  ok('app-settings.js 承载设置页与 1.5 搜索逻辑', settingsSrc.includes('function renderSettings(fromRoute)') && settingsSrc.includes('set-search-q') && settingsSrc.includes('applySetFilter'))
  ok('app.js 只保留入口转发与 ctx 注入', appSrc.includes('window.HL.appStats') && appSrc.includes('window.HL.appSettings') && !appSrc.includes('class="stats"') && !appSrc.includes('id="set-search-q"'))
  ok('app.js 体积继续下降（行数 < 12000）', appSrc.split(/\r?\n/).length < 12000, `${appSrc.split(/\r?\n/).length} 行`)
  ok('highlight-app.html 在 app.js 前加载两个新模块', ['app-stats.js', 'app-settings.js'].every((m) => {
    const tag = `src="src/${m}"`
    return htmlRaw.indexOf(tag) > 0 && htmlRaw.indexOf(tag) < htmlRaw.indexOf('src="src/app.js"')
  }))
  ok('service-worker.js SHELL 收录两个新模块', swSrc.includes("'./src/app-stats.js'") && swSrc.includes("'./src/app-settings.js'"))
  ok('NAV_GROUPS 仍保留日历入口（底栏收敛不丢功能）', appSrc.includes("{ key: 'calendar'") && fs.readFileSync(path.join(HERE, 'src', 'app-pages.js'), 'utf8').includes('data-dt-go="#/calendar"'))

  head('二、拆分后页面渲染与 5 项底栏（jsdom 移动视口）')
  let html = htmlRaw.replace(/<script src="(src\/[^"]+)"[^>]*><\/script>/g, (_, p) =>
    `<script>\n${fs.readFileSync(path.join(HERE, p), 'utf8')}\n</script>`)
  html = html.replace(/<script>\s*if \('serviceWorker'[\s\S]*?<\/script>/, '')
  const errors = []
  const dom = new JSDOM(html, { url: 'https://hlb.test/', runScripts: 'dangerously', pretendToBeVisual: true })
  const w = dom.window, d = w.document
  w.Element.prototype.scrollIntoView = function () { }
  w.scrollTo = function () { }
  w.addEventListener('error', (e) => errors.push(String(e.message || e.error)))
  const origErr = w.console.error
  w.console.error = function (...a) { errors.push(a.map(String).join(' ')); origErr.apply(w.console, a) }
  w.matchMedia = (q) => ({ media: q, matches: /max-width:760px/.test(q), addEventListener() { }, removeEventListener() { }, addListener() { }, removeListener() { } })
  const $ = (s) => d.querySelector(s)
  const $$ = (s) => Array.from(d.querySelectorAll(s))
  const wait = () => new Promise((r) => { if (d.readyState === 'complete') return r(); w.addEventListener('load', r) })
  const goHash = async (h, ms) => { w.location.hash = h; await tick(ms || 45) }

  await wait()
  await tick(30)
  w.__HLB.ingestText(fs.readFileSync(path.join(HERE, 'sample', 'snapshot.json'), 'utf8'), 'snapshot.json')
  await tick(45)
  ok('两个拆分模块已挂到 window.HL 且实例可创建', !!(w.HL && w.HL.appStats && w.HL.appSettings))

  ok('移动底栏为 5 项：数据 / 时间流 / 文档与大纲 / 健康管理 / 我的',
    $$('#mobnav [data-mtab]').map((b) => b.getAttribute('data-mtab')).join(',') === 'data,timeline,library,rhythm,me' &&
    $$('#mobnav .mnb-t').map((b) => b.textContent).join(',') === '数据,时间流,文档与大纲,健康管理,我的' &&
    $$('#mobnav .i-slot svg').length === 5)

  await goHash('#/stats', 80)
  ok('拆分后详细统计页正常渲染（KPI / 各统计分区）', !!$('.stats') && $$('.stats .st-kpi').length >= 6 && $$('.stats .st-sec').length >= 5, `kpi=${$$('.stats .st-kpi').length}`)

  await goHash('#/settings', 80)
  ok('拆分后设置页正常渲染（主题卡 / 搜索框 / 分区胶囊）', !!$('.settings') && $$('[data-theme-pick]').length === 5 && !!$('#set-search-q') && $$('[data-set-jump-to]').length >= 8)
  const q = $('#set-search-q')
  q.value = '字体'
  q.dispatchEvent(new w.Event('input', { bubbles: true }))
  await tick(10)
  ok('拆分后设置搜索仍可实时过滤分区', $$('.settings .set-sec').some((s) => !s.hidden) && $$('.settings .set-sec').some((s) => s.hidden))

  await goHash('#/data', 80)
  const calBtn = $('.dt [data-dt-go="#/calendar"]')
  ok('数据页保留「看日历」快捷入口', !!calBtn)
  if (calBtn) calBtn.click()
  await tick(80)
  ok('点「看日历」进入 #/calendar 且底栏高亮归入「数据」',
    w.location.hash === '#/calendar' && $('[data-mtab="data"]').classList.contains('on') && !$('[data-mtab="calendar"]'))
  ok('全程无未捕获页面 JS 异常', errors.length === 0, errors.slice(0, 3).join(' | '))

  console.log(out.join('\n'))
  console.log(`\n—— v1_6_p2 结果：${pass} 通过 / ${fail} 失败`)
  process.exit(fail ? 1 : 0)
})().catch((e) => {
  console.error(e && e.stack ? e.stack : e)
  process.exit(1)
})
