#!/usr/bin/env node
/**
 * v2_calendar.cjs —— 高亮块 App v2.1 日历组件与日历视图验收（jsdom + 静态 CSS）
 * 覆盖：桌面左右布局 / 语义与键盘导航 / 最近落笔 / 热力模式 / 主题色热力 / file:// 演示兜底
 * 用法：node verify/v2_calendar.cjs
 */
'use strict'

const fs = require('node:fs')
const path = require('node:path')
const HERE = path.join(__dirname, '..')
const SNAP = path.join(HERE, 'sample', 'snapshot.json')

let jsdom
try { jsdom = require('jsdom') } catch (e) { console.error('需要 jsdom'); process.exit(2) }
const { JSDOM } = jsdom

let pass = 0, fail = 0
const out = []
const ok = (name, cond, extra) => {
  if (cond) { pass++; out.push(`  ✅ ${name}${extra ? '  ' + extra : ''}`) }
  else { fail++; out.push(`  ❌ ${name}${extra ? '  ' + extra : ''}`) }
}
const head = (t) => out.push('', `## ${t}`)
const tick = (ms) => new Promise((r) => setTimeout(r, ms || 0))
const wait = (w) => new Promise((r) => {
  if (w.document.readyState === 'complete') return r()
  w.addEventListener('load', r)
})

function makeDom(inlineDemo) {
  let html = fs.readFileSync(path.join(HERE, 'highlight-app.html'), 'utf8')
  html = html.replace(/<script src="(src\/[^"]+)"[^>]*><\/script>/g, (_, p) =>
    `<script>\n${fs.readFileSync(path.join(HERE, p), 'utf8')}\n</script>`)
  if (inlineDemo) {
    html = html.replace(/<script src="sample\/snapshot\.demo\.js"[^>]*><\/script>/g, () =>
      `<script>\n${fs.readFileSync(path.join(HERE, 'sample', 'snapshot.demo.js'), 'utf8')}\n</script>`)
  }
  html = html.replace(/<script>\s*if \('serviceWorker'[\s\S]*?<\/script>/, '')
  const errors = []
  const dom = new JSDOM(html, { url: 'https://hlb.test/', runScripts: 'dangerously', pretendToBeVisual: true })
  const w = dom.window
  w.Element.prototype.scrollIntoView = function () { }
  w.scrollTo = function () { }
  if (!w.URL.createObjectURL) w.URL.createObjectURL = () => 'blob:stub'
  if (!w.URL.revokeObjectURL) w.URL.revokeObjectURL = () => { }
  w.addEventListener('error', (e) => errors.push(String(e.message || e.error)))
  const origErr = w.console.error
  w.console.error = function (...a) { errors.push(a.map(String).join(' ')); origErr.apply(w.console, a) }
  return { w, d: w.document, errors }
}

;(async () => {
  const { w, d, errors } = makeDom(false)
  await wait(w)
  await tick(40)
  const $ = (s) => d.querySelector(s)
  const $$ = (s) => Array.from(d.querySelectorAll(s))
  async function goHash(h) { w.location.hash = h; await tick(20) }
  const css = fs.readFileSync(path.join(HERE, 'redesign.css'), 'utf8')
  const htmlSrc = fs.readFileSync(path.join(HERE, 'highlight-app.html'), 'utf8')
  const swSrc = fs.readFileSync(path.join(HERE, 'service-worker.js'), 'utf8')

  w.__HLB.ingestText(fs.readFileSync(SNAP, 'utf8'), 'snapshot.json')
  await tick(40)
  await goHash('#/calendar')

  head('① 桌面两列：日期表 + 本月手帐')
  ok('存在 .cal-layout 两列容器', !!$('.cal-layout'))
  ok('左栏是 .cal-board 日期表', !!$('.cal-layout > .cal-board'))
  ok('右栏是 .cal-side 手帐容器', !!$('.cal-layout > .cal-side'))
  ok('桌面两列栅格样式', /\.cal-layout\s*\{[^}]*display:\s*grid/.test(css) && /grid-template-columns:\s*minmax\(0,\s*1\.06fr\)/.test(css))
  ok('移动端先手帐后日期表', /@media \(max-width:760px\)[\s\S]*?\.cal-side\{order:-1/.test(css))
  ok('手帐卡在右栏内', !!$('.cal-side .cm-hero'))
  ok('日期表自带图例与键盘提示', !!$('.cal-board-foot .cal-legend') && !!$('.cal-kbd-hint'))

  head('② 月历可访问性与主题色阶')
  ok('月历有 role=grid 且可聚焦', $('.cal-grid').getAttribute('role') === 'grid' && $('.cal-grid').getAttribute('tabindex') === '0')
  const cells = $$('.cal-cell[data-day]')
  ok('日期格都有 role=gridcell 与 aria-label', cells.length >= 28 && cells.every((c) => c.getAttribute('role') === 'gridcell' && /块/.test(c.getAttribute('aria-label') || '')), `${cells.length} 格`)
  w.__HLB.S.calYm = '2026-07'; w.__HLB.S.calDay = '2026-07-17'; w.__HLB.render(); await tick(15)
  ok('选中格带 aria-selected=true 且唯一', $$('.cal-cell[aria-selected="true"]').length === 1 && $('.cal-cell[aria-selected="true"]').getAttribute('data-day') === '2026-07-17')
  ok('5 档底色走主题强调色 color-mix', /\.cal-board \.cal-cell\.cal-lv1\{background:color-mix\(in srgb,var\(--accent\)/.test(css) && /cal-lv4\{background:color-mix\(in srgb,var\(--accent\) 68%/.test(css))
  ok('不再对旧版 --hl-b 残留依赖（热力）', /\.hm-cell\.hm-today\{outline:[^}]*var\(--accent-2\)/.test(css) && /\.rail-heat \.rh-cell\.rh-today\{outline:[^}]*var\(--accent-2\)/.test(css))

  head('③ 键盘导航')
  w.__HLB.S.calYm = '2026-07'
  w.__HLB.S.calDay = '2026-07-01'
  w.__HLB.render(); await tick(15)
  const fireKey = (key) => {
    const g = $('.cal-grid')
    g.dispatchEvent(new w.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
  }
  fireKey('ArrowRight'); await tick(10)
  ok('→ 逐日后移一天', w.__HLB.S.calDay === '2026-07-02', w.__HLB.S.calDay)
  fireKey('ArrowDown'); await tick(10)
  ok('↓ 后移一周', w.__HLB.S.calDay === '2026-07-09', w.__HLB.S.calDay)
  fireKey('Home'); await tick(10)
  ok('Home 回月初', w.__HLB.S.calDay === '2026-07-01', w.__HLB.S.calDay)
  fireKey('End'); await tick(10)
  ok('End 到月末', w.__HLB.S.calDay === '2026-07-31', w.__HLB.S.calDay)
  fireKey('PageDown'); await tick(10)
  ok('PageDown 翻到下月同日', w.__HLB.S.calYm === '2026-08' && w.__HLB.S.calDay === '2026-08-31', `${w.__HLB.S.calYm} / ${w.__HLB.S.calDay}`)
  fireKey('PageUp'); await tick(10)
  ok('PageUp 翻回上月', w.__HLB.S.calYm === '2026-07' && w.__HLB.S.calDay === '2026-07-31', `${w.__HLB.S.calYm} / ${w.__HLB.S.calDay}`)
  fireKey('Enter'); await tick(10)
  ok('Enter 取消选中当天', w.__HLB.S.calDay === '', JSON.stringify(w.__HLB.S.calDay))

  head('④ 最近落笔快捷跳转')
  w.__HLB.S.calYm = '2026-12'
  w.__HLB.S.calDay = ''
  w.__HLB.render(); await tick(15)
  ok('空月/任意月都能看到「最近落笔」', !!$('[data-callatest]'))
  const latest = $('[data-callatest]').getAttribute('data-callatest')
  $('[data-callatest]').click(); await tick(20)
  ok('点击后跳到有数据的最近一天', w.__HLB.S.calDay === latest && w.__HLB.S.calYm === latest.slice(0, 7), latest)
  ok('跳转后当天有选中格', !!$(`.cal-cell.sel[data-day="${latest}"]`))

  head('⑤ 手帐指标与热力模式')
  w.__HLB.S.calYm = '2026-07'; w.__HLB.S.calDay = '2026-07-17'
  w.__HLB.render(); await tick(15)
  ok('本月手帐三项小指标齐', $$('.cm-metrics > div').length === 3)
  w.__HLB.S.calDay = ''
  w.__HLB.render(); await tick(15)
  $('[data-mode="heat"]').click(); await tick(30)
  ok('切热力后出现 .heat 容器', !!$('.heat'))
  ok('热力格完整渲染', $$('.hm-cell[data-day]').length >= 365, `${$$('.hm-cell[data-day]').length} 格`)
  ok('热力卡不再铺底、统一面板壳', /\.heat\{[^}]*border:1px solid var\(--line-2\)/.test(css))
  ok('主热力 4 档色走主题强调色', /\.hm-cell\.hm-c1\{background:color-mix\(in srgb,var\(--accent\)/.test(css) && /\.hm-cell\.hm-c4\{background:var\(--accent\)\}/.test(css))
  ok('侧栏热力 4 档色走主题强调色', /\.rail-heat \.rh-cell\.rh-c1\{background:color-mix\(in srgb,var\(--accent\)/.test(css) && /\.rail-heat \.rh-cell\.rh-c4\{background:var\(--accent\)\}/.test(css))
  ok('redesign.css 无旧绿色硬编码', !/rgba\(79,\s*121,\s*66/.test(css))
  $('[data-mode="grid"]').click(); await tick(20)
  ok('切回月历恢复两列结构', !!$('.cal-layout'))

  head('⑥ file:// 演示快照兜底')
  ok('HTML 引入 snapshot.demo.js', /<script src="sample\/snapshot\.demo\.js"/.test(htmlSrc))
  ok('SW 预缓存包含 snapshot.demo.js', /snapshot\.demo\.js/.test(swSrc) && /hlb-shell-v(?:2\.\d+|[3-9]\.\d+)/.test(swSrc))
  ok('loadDemo 有 window.__HLB_DEMO_SNAPSHOT__ 兜底分支', /__HLB_DEMO_SNAPSHOT__/.test(fs.readFileSync(path.join(HERE, 'src', 'app.js'), 'utf8')))
  const emb = fs.readFileSync(path.join(HERE, 'sample', 'snapshot.demo.js'), 'utf8')
  ok('snapshot.demo.js 以 window 全局挂载', /^\/\*[\s\S]*\*\/\s*window\.__HLB_DEMO_SNAPSHOT__ = \{/.test(emb))
  const dom2 = makeDom(true)
  await wait(dom2.w)
  await tick(120)
  ok('无 fetch 环境下也自动载入演示样例（数据页有 333 块）', /333/.test(dom2.d.body.textContent) && !dom2.errors.length, dom2.errors.slice(0, 2).join(' | '))

  head('⑦ 运行期无报错')
  ok('页面无未捕获错误', !errors.length, errors.slice(0, 2).join(' | '))

  console.log(out.join('\n'))
  console.log(`\n—— 结果：**${pass} 通过 / ${fail} 失败**`)
  process.exit(fail ? 1 : 0)
})().catch((e) => { console.error(e); process.exit(1) })