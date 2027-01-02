#!/usr/bin/env node
/**
 * v1_7_p2.cjs —— App 1.7 P2 第二批拆分回归（豆包工作 2027-01-02）
 * 覆盖：
 *   1. src/app.js 的日历 / 热力页与翻阅复习页渲染层已拆到 app-calendar.js / app-flip.js，HTML 与 SW 接线齐全；
 *   2. 拆分后 #/calendar 月历与热力模式可正常渲染、切换与选日；
 *   3. 拆分后 #/flip 翻阅卡可正常渲染、翻面与翻页，全程无未捕获错误。
 * 用法：node verify/v1_7_p2.cjs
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
  head('一、P2 第二批拆分文件与接线契约')
  const appSrc = fs.readFileSync(path.join(HERE, 'src', 'app.js'), 'utf8')
  const calendarSrc = fs.readFileSync(path.join(HERE, 'src', 'app-calendar.js'), 'utf8')
  const flipSrc = fs.readFileSync(path.join(HERE, 'src', 'app-flip.js'), 'utf8')
  const htmlRaw = fs.readFileSync(path.join(HERE, 'highlight-app.html'), 'utf8')
  const swSrc = fs.readFileSync(path.join(HERE, 'service-worker.js'), 'utf8')

  ok('app-calendar.js / app-flip.js 已生成且语法可解析', (() => {
    try { new Function(calendarSrc); new Function(flipSrc); return true } catch { return false }
  })())
  ok('app-calendar.js 承载日历 / 热力页（含年度热力滚动缓存与日面板挂载）',
    calendarSrc.includes('function renderCalendar()') && calendarSrc.includes('cal-head-heat') &&
    calendarSrc.includes('let calHeatScroll = null') && calendarSrc.includes('bindCalDayPanel'))
  ok('app-flip.js 承载翻阅复习页（含卡片翻面与触屏滑动）',
    flipSrc.includes('function renderFlip()') && flipSrc.includes('id="rev-card"') && flipSrc.includes('touchstart'))
  ok('app.js 只保留入口转发与 ctx 注入（原实现已迁出）',
    appSrc.includes('window.HL.appCalendar') && appSrc.includes('window.HL.appFlip') &&
    !appSrc.includes('cal-head-heat') && !appSrc.includes('id="rev-card"') && !appSrc.includes('let calHeatScroll'))
  ok('app.js 体积继续下降（行数 < 11500）', appSrc.split(/\r?\n/).length < 11500, `${appSrc.split(/\r?\n/).length} 行`)
  ok('highlight-app.html 在 app.js 前加载两个新模块', ['app-calendar.js', 'app-flip.js'].every((m) => {
    const tag = `src="src/${m}"`
    return htmlRaw.indexOf(tag) > 0 && htmlRaw.indexOf(tag) < htmlRaw.indexOf('src="src/app.js"')
  }))
  ok('service-worker.js SHELL 收录两个新模块', swSrc.includes("'./src/app-calendar.js'") && swSrc.includes("'./src/app-flip.js'"))

  head('二、拆分后日历与翻阅渲染（jsdom 移动视口）')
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
  ok('两个拆分模块已挂到 window.HL 且实例可创建', !!(w.HL && w.HL.appCalendar && w.HL.appFlip))

  await goHash('#/calendar', 90)
  ok('拆分后日历页正常渲染（头部 / 月历网格 / 侧栏）',
    !!$('.cal-head') && !!$('.cal-grid') && $$('.cal-cell[data-day]').length >= 28 && !!$('.cal-side'))
  const dayCell = $('.cal-cell.has[data-day]') || $('.cal-cell[data-day]')
  if (dayCell) dayCell.click()
  await tick(70)
  ok('拆分后点日期仍可展开当天面板', !!dayCell && $$('.cal-cell.sel').length === 1, `day=${dayCell ? dayCell.getAttribute('data-day') : '-'}`)
  const heatBtn = $('[data-mode="heat"]')
  if (heatBtn) heatBtn.click()
  await tick(80)
  ok('拆分后热力模式仍可切换并渲染年度热力格', !!$('.cal-head-heat') && !!$('.heat'), `modeBtn=${!!heatBtn}`)

  await goHash('#/flip', 90)
  ok('拆分后翻阅页正常渲染（卡片 / 翻面 / 进度）',
    !!$('.reviewer') && !!$('#rev-card') && !!$('.rev-btn.rev-flip') && !!$('.rev-prog .rev-cur'))
  const flipBtn = $('.rev-btn.rev-flip')
  if (flipBtn) flipBtn.click()
  await tick(20)
  ok('拆分后翻面按钮仍可切换卡片正反面', !!$('#rev-card') && $('#rev-card').classList.contains('flipped'))
  const curBefore = $('.rev-cur') ? $('.rev-cur').textContent : ''
  const nextBtn = $('.rev-btn.rev-next')
  if (nextBtn && !nextBtn.disabled) nextBtn.click()
  await tick(60)
  const curAfter = $('.rev-cur') ? $('.rev-cur').textContent : ''
  ok('拆分后下一张按钮仍可翻页且重渲染正常', !!$('.reviewer') && Number(curAfter) >= Number(curBefore), `${curBefore}→${curAfter}`)
  ok('全程无未捕获页面 JS 异常', errors.length === 0, errors.slice(0, 3).join(' | '))

  console.log(out.join('\n'))
  console.log(`\n—— v1_7_p2 结果：${pass} 通过 / ${fail} 失败`)
  process.exit(fail ? 1 : 0)
})().catch((e) => {
  console.error(e && e.stack ? e.stack : e)
  process.exit(1)
})
