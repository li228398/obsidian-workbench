#!/usr/bin/env node
/**
 * v2_redesign.cjs —— 高亮块 App v2.0 重构验收（jsdom）
 * 验证：三主题 / 三档卡片 / 数据页 / 五入口导航 / 设置页收敛 / 无运行时报错
 * 用法：node verify/v2_redesign.cjs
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

let html = fs.readFileSync(path.join(HERE, 'highlight-app.html'), 'utf8')
html = html.replace(/<script src="(src\/[^"]+)"[^>]*><\/script>/g, (_, p) =>
  `<script>\n${fs.readFileSync(path.join(HERE, p), 'utf8')}\n</script>`)
html = html.replace(/<script>\s*if \('serviceWorker'[\s\S]*?<\/script>/, '')

const errors = []
const dom = new JSDOM(html, {
  url: 'https://hlb.test/',
  runScripts: 'dangerously',
  pretendToBeVisual: true,
})
const w = dom.window
const d = w.document
w.Element.prototype.scrollIntoView = function () { }
if (!w.URL.createObjectURL) w.URL.createObjectURL = () => 'blob:stub'
if (!w.URL.revokeObjectURL) w.URL.revokeObjectURL = () => { }
w.HTMLAnchorElement.prototype.click = w.HTMLAnchorElement.prototype.click || function () { }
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
async function goHash(h) { w.location.hash = h; await tick(15) }

;(async () => {
  await wait()
  await tick(30)
  const text = fs.readFileSync(SNAP, 'utf8')
  w.__HLB.ingestText(text, 'snapshot.json')
  await tick(40)

  head('一、主题收敛为五套（纸页 / 日报 / 墨夜 / 玻璃 / 奶油）')
  ok('默认 data-theme=page', d.documentElement.getAttribute('data-theme') === 'page', d.documentElement.getAttribute('data-theme'))
  ok('默认浅色模式', d.documentElement.getAttribute('data-mode') === 'light')
  ok('默认卡片样式为标准 card', d.documentElement.getAttribute('data-cstyle') === 'card')
  await goHash('#/settings')
  ok('设置页有 5 张主题卡', $$('[data-theme-pick]').length === 5, `${$$('[data-theme-pick]').length} 张`)
  ok('主题卡为 page/news/night/glass/cream', ['page', 'news', 'night', 'glass', 'cream'].every((k) => $$(`[data-theme-pick="${k}"]`).length === 1))
  ok('不再有主题管理按钮', !$('[data-theme-manage]'))
  ok('不再有单独深浅模式切换', $$('[data-mode-pick]').length === 0)
  $$('[data-theme-pick="news"]')[0].click(); await tick(15)
  ok('切日报 → data-theme=news', d.documentElement.getAttribute('data-theme') === 'news')
  ok('日报保持浅色', d.documentElement.getAttribute('data-mode') === 'light')
  $$('[data-theme-pick="night"]')[0].click(); await tick(15)
  ok('切墨夜 → data-theme=night', d.documentElement.getAttribute('data-theme') === 'night')
  ok('墨夜自动深色', d.documentElement.getAttribute('data-mode') === 'dark')
  $$('[data-theme-pick="page"]')[0].click(); await tick(15)
  ok('切回纸页 → 浅色', d.documentElement.getAttribute('data-theme') === 'page' && d.documentElement.getAttribute('data-mode') === 'light')

  head('二、卡片三档：极简 / 标准 / 精美')
  ok('设置页 3 张卡片样式卡', $$('[data-cstyle-pick]').length === 3)
  ok('三档名为 极简/标准/精美', /极简/.test($('[data-cstyle-pick="list"]').textContent) && /标准/.test($('[data-cstyle-pick="card"]').textContent) && /精美/.test($('[data-cstyle-pick="mag"]').textContent))
  await goHash('#/timeline')
  ok('标准档渲染 .card.kcard', $$('.card.kcard').length > 0)
  $$('[data-cstyle-pick]').length // noop
  await goHash('#/settings')
  $$('[data-cstyle-pick="list"]')[0].click(); await tick(15)
  await goHash('#/timeline')
  ok('极简档 data-cstyle=list', d.documentElement.getAttribute('data-cstyle') === 'list')
  ok('极简档不渲染 kcard/mcard 壳', $$('.card.kcard, .card.mcard').length === 0)
  ok('极简档有卡片正文', $$('.card').length > 0)
  await goHash('#/settings')
  $$('[data-cstyle-pick="mag"]')[0].click(); await tick(15)
  await goHash('#/timeline')
  ok('精美档 data-cstyle=mag', d.documentElement.getAttribute('data-cstyle') === 'mag')
  ok('精美档渲染 .card.mcard', $$('.card.mcard').length > 0)
  await goHash('#/settings')
  $$('[data-cstyle-pick="card"]')[0].click(); await tick(15)

  head('三、数据页（不开 Obsidian 也能看）')
  await goHash('#/data')
  ok('数据页根节点 .dt', !!$('.dt'))
  ok('数据页有 6 张 KPI 卡', $$('.dt-kpi').length === 6, `${$$('.dt-kpi').length} 张`)
  ok('KPI 含高亮块 333', /333/.test($('.dt-kpis').textContent))
  ok('增长图展示最近 14 天双向条', $$('.dt-grow-row').length === 14, `${$$('.dt-grow-row').length} 天`)
  ok('近 30 天节奏 30 个日历格', $$('.dt-heat-d').length === 30, `${$$('.dt-heat-d').length} 格`)
  ok('有快照新鲜度条', !!$('.dt-fresh') && /快照来源/.test($('.dt-freshbar').textContent))
  ok('有时间范围切换（全部/本月/30/7）', $$('[data-dt-range]').length === 4)
  const before = $('.dt-range-note').textContent
  $$('[data-dt-range="7"]')[0].click(); await tick(20)
  const after = $('.dt-range-note').textContent
  ok('切换近 7 天刷新统计', after !== before && /近 7 天/.test(after), after.trim())
  $$('[data-dt-range="all"]')[0].click(); await tick(20)
  ok('有主题版图图例', $$('.dt-theme-leg').length > 0 && !!$('.dt-donut'), `${$$('.dt-theme-leg').length} 个`)
  ok('有高频标签词云', $$('.dt-tag').length > 0, `${$$('.dt-tag').length} 个`)
  const tagBtn = $$('.dt-tag')[0]
  if (tagBtn) {
    const tagName = tagBtn.querySelector('span').textContent.replace(/^#/, '')
    tagBtn.click(); await tick(30)
    ok('点标签跳到时间流并带筛选', /#\/timeline/.test(w.location.hash) && w.__HLB.S.tagFilter === tagName, `${w.location.hash} / ${w.__HLB.S.tagFilter}`)
    w.__HLB.S.tagsSel.clear(); w.__HLB.S.tagFilter = ''; w.__HLB.S.dateRange = null; w.__HLB.S.themeFilter = ''
  }
  await goHash('#/data')
  const dayBtn = $$('.dt-heat-d.has')[0]
  if (dayBtn) {
    const day = dayBtn.getAttribute('data-dt-day')
    dayBtn.click(); await tick(30)
    ok('点日历热力格跳到日历对应日', /#\/calendar/.test(w.location.hash) && w.__HLB.S.calDay === day, `${w.location.hash} / ${w.__HLB.S.calDay}`)
  }

  head('四、导航收成 5 主入口 + 更多')
  ok('常驻 tab 为 5 个', $$('.tab[data-tab]').length === 5, `${$$('.tab[data-tab]').length} 个`)
  ok('主入口顺序：数据/时间流/翻阅/日历/写作', ['data', 'timeline', 'flip', 'calendar', 'draft'].every((k, i) => $$('.tab[data-tab]')[i].getAttribute('data-tab') === k))
  ok('不再单列喜欢/统计 tab', !$('.tab[data-tab="like"]') && !$('.tab[data-tab="stats"]'))
  $('#tab-more').click(); await tick(10)
  ok('更多抽屉含数据与详细统计', !!$('#drawer-body [data-mtab="data"]') && !!$('#drawer-body [data-mtab="stats"]'))
  ok('更多抽屉含喜欢', !!$('#drawer-body [data-mtab="like"]'))
  $('#drawer-mask-fake') // noop

  head('五、运行期无报错')
  ok('页面无未捕获错误', errors.length === 0, errors.slice(0, 3).join(' | '))

  out.push('', `—— 结果：${pass} 通过 / ${fail} 失败`)
  console.log(out.join('\n'))
  process.exit(fail ? 1 : 0)
})().catch((e) => {
  console.error('脚本异常：', e && e.stack || e)
  process.exit(1)
})