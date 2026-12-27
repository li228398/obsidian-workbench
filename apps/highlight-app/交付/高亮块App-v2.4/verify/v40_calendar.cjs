#!/usr/bin/env node
/**
 * v40_calendar.cjs —— 日历视图升级防回归（jsdom）
 *
 * 用户 2026-11-08：「升级高亮块外部app的日历视图感觉目前比较简单和单调」
 *
 * 原来日历 = 7×N 色块 + 一个数字角标，看得见密度、看不见故事。
 * v40 加四层：月度手帐 / 当日速写 / 空月与空日引导 / 热力的一年足迹。
 * 本脚本锁死「形状 + 数字真实 + 交互 + 旧结构不破」四件事：
 *   ① 月度手帐：块数 / 活跃天 / 最长连续 / 环比 / 圆环百分比全部与样例快照对账
 *   ② 节奏条：一天一根、可点、点完选中对应日期
 *   ③ 当日速写：24 时段柱、标签、首句摘录、空日引导
 *   ④ 空月：月牙 + 一键跳最近有数据的月份
 *   ⑤ 热力模式：一年足迹 + 原热力格一个不少
 *   ⑥ 旧断言兼容：.cal-wd / .cal-cell .d / .cal-daybar / .cal-mode 两个按钮
 *   ⑦ 新增 class 当天就写 CSS、只用主题变量、无未捕获错误
 *
 * 用法：node verify/v40_calendar.cjs
 */
'use strict'

const fs = require('node:fs')
const path = require('node:path')
const HERE = path.join(__dirname, '..')
const SNAP = path.join(HERE, 'sample', 'snapshot.json')
let jsdom
try { jsdom = require('jsdom') } catch (e) {
  console.error('需要 jsdom'); process.exit(2)
}
const { JSDOM } = jsdom

let pass = 0, fail = 0
const out = []
const ok = (name, cond, extra) => {
  if (cond) { pass++; out.push(`  ✅ ${name}${extra ? '  ' + extra : ''}`) }
  else { fail++; out.push(`  ❌ ${name}${extra ? '  ' + extra : ''}`) }
}
const head = (t) => out.push('', `## ${t}`)

const snapText = fs.readFileSync(SNAP, 'utf8')
const cssText = fs.readFileSync(path.join(HERE, 'styles.css'), 'utf8')
const appText = fs.readFileSync(path.join(HERE, 'src', 'app.js'), 'utf8')
const swText = fs.readFileSync(path.join(HERE, 'service-worker.js'), 'utf8')

const pad2 = (n) => String(n).padStart(2, '0')
const dayKeyOf = (ms) => {
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
}
const snap = JSON.parse(snapText)
const byDay = new Map()
for (const b of snap.blocks) {
  const k = dayKeyOf(b.createdAt || 0)
  byDay.set(k, (byDay.get(k) || 0) + 1)
}
const MONTH = '2026-07'   // 样例快照里有数据的月份（2025-06 ~ 2026-09）
const monthDays = new Date(2026, 7, 0).getDate()
let expTotal = 0, expActive = 0, expStreak = 0, run = 0, expMaxN = 0, expPeakDay = 0
const expSeries = new Array(monthDays + 1).fill(0)
for (let d = 1; d <= monthDays; d++) {
  const n = byDay.get(`${MONTH}-${pad2(d)}`) || 0
  expSeries[d] = n
  expTotal += n
  if (n) {
    expActive++; run++; expStreak = Math.max(expStreak, run)
    if (n > expMaxN) { expMaxN = n; expPeakDay = d }
  } else run = 0
}
const expPct = Math.round(expActive / monthDays * 100)
const dataMonths = [...new Set([...byDay.keys()].map((k) => k.slice(0, 7)))].sort()
const recentMonth = dataMonths.filter((m) => m <= '2027-01').pop() || dataMonths[dataMonths.length - 1]
const firstDataDay = [...byDay.keys()].filter((k) => k.startsWith(MONTH)).sort()[0]
const emptyDay = (() => {
  for (let d = 1; d <= monthDays; d++) {
    const k = `${MONTH}-${pad2(d)}`
    if (!byDay.has(k)) return k
  }
  return ''
})()

function makeDom() {
  let html = fs.readFileSync(path.join(HERE, 'highlight-app.html'), 'utf8')
  html = html.replace(/<script src="(src\/[^"]+)"[^>]*><\/script>/g, (_, p) =>
    `<script>\n${fs.readFileSync(path.join(HERE, p), 'utf8')}\n</script>`)
  html = html.replace(/<script>\s*if \('serviceWorker'[\s\S]*?<\/script>/, '')
  const errors = []
  const dom = new JSDOM(html, {
    url: 'https://hlb.test/?nodemo=1&noguide=1',
    runScripts: 'dangerously', pretendToBeVisual: true,
  })
  const w = dom.window, d = w.document
  w.Element.prototype.scrollIntoView = function () { }
  if (!w.URL.createObjectURL) w.URL.createObjectURL = () => 'blob:stub'
  if (!w.URL.revokeObjectURL) w.URL.revokeObjectURL = () => { }
  w.addEventListener('error', (e) => errors.push(String(e.message || e.error)))
  const origErr = w.console.error
  w.console.error = function (...a) { errors.push(a.map(String).join(' ')); origErr.apply(w.console, a) }
  return {
    w, d, errors,
    $: (s) => d.querySelector(s),
    $$: (s) => Array.from(d.querySelectorAll(s)),
    tick: (ms) => new Promise((r) => setTimeout(r, ms || 0)),
    wait: () => new Promise((r) => { if (d.readyState === 'complete') r(); else w.addEventListener('load', r) }),
    go: async (h, ms) => { w.location.hash = h; await new Promise((r) => setTimeout(r, ms || 60)) },
  }
}

;(async () => {
  const env = makeDom()
  await env.wait(); await env.tick(40)
  env.w.__HLB.ingestText(snapText, 'snapshot.json')
  await env.tick(650)
  const { w, $, $$, tick, go } = env
  const setMonth = async (ym) => { w.__HLB.S.calYm = ym; w.__HLB.S.calDay = ''; w.__HLB.render(); await tick(30) }

  head('① 版本与静态样式')
  const { readVersion, isAtLeast } = require('./version.cjs')
  const { ver, cache } = readVersion(HERE)
  ok('SW_VER 不低于 v40', isAtLeast(ver, 'v40'), ver)
  ok('CACHE 与 SW_VER 同版本', cache === ver, `${cache} / ${ver}`)
  const cssSeg = cssText.slice(cssText.indexOf('v40 · 日历升级'), cssText.indexOf('/* ---------------------------------------------------------- 统计 */', cssText.indexOf('v40 · 日历升级')))
  for (const [name, sel] of [
    ['月度手帐', '.cm-hero{'], ['节奏柱', '.cm-bar{'], ['活跃圆环', '.cm-ring{'],
    ['当日速写', '.cm-day{'], ['空月', '.cm-empty{'], ['一年足迹', '.cm-year '],
    ['格子细条', '.cal-cell .cal-bar{'], ['窄屏适配', '@media(max-width:360px)'],
  ]) ok(`新 class 有 CSS：${name}`, cssSeg.includes(sel))
  ok('新增样式全走主题变量', /var\(--accent\)/.test(cssSeg) && /var\(--panel\)/.test(cssSeg) && !/#[0-9a-fA-F]{6}/.test(cssSeg))
  ok('小字对比度：chip 用 --text 压软底，不用 accent 字 / 白字压浅 accent',
    /\.cm-diff\{[^}]*color:var\(--text\)/.test(cssSeg) &&
    /\.cm-tag\{[^}]*color:var\(--text\)/.test(cssSeg) &&
    /\.cm-empty-btn\{[^}]*color:var\(--text\)/.test(cssSeg) &&
    !/var\(--on-accent/.test(cssSeg))
  ok('宽屏节奏柱放宽（不散成小点）', /@media\(min-width:760px\)\{\.cm-bar i\{max-width:16px\}\}/.test(cssSeg))
  ok('热力窄屏给出滑动提示', /左右滑动看全年/.test(appText))
  ok('不做悬浮浮层', !/position:fixed|position:absolute;[^}]*(right|bottom):\d+px;[^}]*z-index/.test(cssSeg))

  head('② 月度手帐：形状与真实数字')
  await go('#/calendar', 120)
  await setMonth(MONTH)
  ok('月度手帐卡存在', $$('.cm-hero').length === 1)
  ok('主数字 = 当月块数', Number(($('.cm-big b') || {}).textContent) === expTotal, `${($('.cm-big b') || {}).textContent} / 期望 ${expTotal}`)
  ok('圆环百分比 = 活跃天 / 当月天数', ($('.cm-ring-t b') || {}).textContent === `${expPct}%`, `${($('.cm-ring-t b') || {}).textContent} / 期望 ${expPct}%`)
  const C = 2 * Math.PI * 30
  const dash = Number(($('.cm-ring-fg') || {}).getAttribute?.('stroke-dasharray')?.split(' ')[0])
  ok('圆环弧长跟着百分比走', Math.abs(dash - C * expPct / 100) < 0.2, `${dash} / ${(C * expPct / 100).toFixed(1)}`)
  ok('节奏条一天一根', $$('.cm-bars .cm-bar').length === monthDays, `${$$('.cm-bars .cm-bar').length} / ${monthDays}`)
  ok('有数据的柱子上色', $$('.cm-bars .cm-bar.on').length === expActive, `${$$('.cm-bars .cm-bar.on').length} / ${expActive}`)
  ok('柱高按当天块数归一', Number(($(`[data-caldaypick="${MONTH}-${pad2(expPeakDay)}"] i`) || {}).getAttribute?.('style')?.match(/height:(\d+)%/)?.[1]) === 100, `峰值日 ${expPeakDay} 日`)
  const metrics = $$('.cm-metrics b').map((e) => e.textContent)
  ok('三项指标真实（活跃天/最长连续/活跃日均）',
    Number(metrics[0]) === expActive && Number(metrics[1]) === expStreak && Number(metrics[2]) === Math.round(expTotal / expActive * 10) / 10,
    metrics.join(' / '))
  ok('底部有一句带判断的总结', /落笔|覆盖|比上月|持平/.test(($('.cm-foot') || {}).textContent || ''), ($('.cm-foot') || {}).textContent)
  ok('手帐里没有塞整月卡片（性能）', $$('.cm-hero .card').length === 0)
  ok('头部写清本月与活跃天', /本月/.test(($('.cal-sum') || {}).textContent || '') && new RegExp(`活跃 <b>${expActive}</b>`).test(($('.cal-sum') || {}).innerHTML || ''))

  head('③ 月历格子：密度条与峰值标记')
  ok('有数据的格子都带细条', $$('.cal-cell.has .cal-bar').length === expActive, `${$$('.cal-cell.has .cal-bar').length} / ${expActive}`)
  ok('峰值日只有一个标记', $$('.cal-cell.peak').length === 1, `${$$('.cal-cell.peak').length} 个`)
  ok('峰值日就是块数最多那天', ($('.cal-cell.peak') || {}).getAttribute?.('data-day') === `${MONTH}-${pad2(expPeakDay)}`)
  ok('周末有独立类名', $$('.cal-cell.wknd').length >= 8, `${$$('.cal-cell.wknd').length} 个`)
  ok('旧断言：7 个周头', $$('.cal-wd').length === 7)
  ok('旧断言：格子里的日期都有数字', $$('.cal-cell .d').length === $$('.cal-cell').length)
  ok('旧断言：月历/热力切换仍两枚', $$('.cal-mode button').length === 2)

  head('④ 点节奏条 → 当日速写')
  const pick = $(`[data-caldaypick="${firstDataDay}"]`)
  ok('节奏柱可点', !!pick)
  if (pick) { pick.click(); await tick(40) }
  ok('选中对应日期', w.__HLB.S.calDay === firstDataDay, w.__HLB.S.calDay)
  ok('日栏仍在且写明月日', /月/.test(($('.cal-daybar') || {}).textContent || '') && $$('.cal-daybar').length === 1)
  ok('当日速写卡出现', $$('.cm-day').length === 1 && !$('.cm-day-empty'))
  ok('24 根时段柱', $$('.cm-hours .cm-h').length === 24, `${$$('.cm-hours .cm-h').length} 根`)
  ok('有数据时段上色', $$('.cm-hours .cm-h.on').length > 0)
  ok('当天块数与日聚合一致', new RegExp(`${byDay.get(firstDataDay)} 块`).test(($('.cm-day-n') || {}).textContent || ''), ($('.cm-day-n') || {}).textContent)
  ok('有一句摘录', /「.+」/.test(($('.cm-quote') || {}).textContent || ''), (($('.cm-quote') || {}).textContent || '').slice(0, 40))
  ok('有一句时段判断', /这天|分散|集中/.test(($('.cm-day-note') || {}).textContent || ''))
  ok('卡片仍走窗口化挂载', $$('.card').length > 0, `${$$('.card').length} 张`)

  head('⑤ 空日引导 → 最近一次落笔')
  const emptyBar = $(`[data-caldaypick="${emptyDay}"]`)
  ok('存在无数据的一天', !!emptyBar, emptyDay)
  if (emptyBar) { emptyBar.click(); await tick(40) }
  ok('空日也有速写卡', !!$('.cm-day-empty'))
  ok('空日给「最近一次落笔」入口', !!$('.cm-near'))
  const near = $('.cm-near')
  const nearKey = near && near.getAttribute('data-calnearest')
  ok('入口指向真有数据的那一天', !!nearKey && byDay.get(nearKey) > 0, `${nearKey} · ${byDay.get(nearKey)} 块`)
  if (near) { near.click(); await tick(40) }
  ok('点过去后日期与月份同步', w.__HLB.S.calDay === nearKey && w.__HLB.S.calYm === nearKey.slice(0, 7), `${w.__HLB.S.calDay} / ${w.__HLB.S.calYm}`)
  ok('跳过去后不再显示空日卡', !$('.cm-day-empty'))

  head('⑥ 空月：一键回最近有记录的一个月')
  await go('#/calendar', 80)
  await setMonth('2027-01')
  ok('空月卡出现', !!$('.cm-empty'))
  ok('空月有月牙插画', $$('.cm-moon path').length >= 2)
  ok('空月不是一片空白数字', /这个月还很安静/.test(($('.cm-empty') || {}).textContent || ''))
  const btn = $('.cm-empty-btn')
  ok('给出回最近有数据月份的按钮', !!btn && btn.getAttribute('data-calrecent') === recentMonth, `${btn && btn.getAttribute('data-calrecent')} / 期望 ${recentMonth}`)
  ok('空月仍保留月历格子（旧断言）', $$('.cal-cell').length >= 35)
  if (btn) { btn.click(); await tick(40) }
  ok('点过去后落在有数据的月份', w.__HLB.S.calYm === recentMonth && !$('.cm-empty'), w.__HLB.S.calYm)

  head('⑦ 热力模式：一年足迹 + 原热力格')
  await setMonth(MONTH)
  $('[data-mode="heat"]').click(); await tick(50)
  ok('一年足迹卡出现', $$('.cm-year').length === 1)
  ok('同页只有一张手帐卡', $$('.cm-hero').length === 1)
  ok('年度三指标齐全', $$('.cm-year .cm-metrics b').length === 3)
  ok('年度总结写明窗口口径', /近一年|365/.test(($('.cm-year .cm-foot') || {}).textContent || '') || /近一年|365/.test(($('.cm-year .cm-eyebrow') || {}).textContent || ''))
  ok('原热力格一个不少', $$('.hm-cell').length >= 360, `${$$('.hm-cell').length} 个`)
  ok('切回月历仍正常', (() => { $('[data-mode="grid"]').click(); return true })())
  await tick(50)
  ok('切回后手帐卡回来', !!$('.cm-big') && !$('.cm-year'))

  head('⑧ 高频标签点击 → 时间流筛选')
  const tagBtn = $('[data-caltag]')
  ok('手帐里有本月高频标签', !!tagBtn, tagBtn && tagBtn.textContent.trim())
  if (tagBtn) {
    const tag = tagBtn.getAttribute('data-caltag')
    tagBtn.click(); await tick(60)
    ok('点标签跳时间流', w.location.hash === '#/timeline', w.location.hash)
    ok('单选标签已写入状态', w.__HLB.S.tagsSel.size === 1 && w.__HLB.S.tagsSel.has(tag), tag)
  } else {
    ok('点标签跳时间流', false, '没找到标签按钮')
    ok('单选标签已写入状态', false)
  }

  head('⑨ 兼容与健康')
  ok('仍只读镜像（日历不写快照）', !/saveSnapshot|writeSnapshot/.test(appText.slice(appText.indexOf('v40 · 日历视图升级'), appText.indexOf('function renderCalendar'))))
  ok('无未捕获错误', env.errors.length === 0, env.errors.slice(0, 2).join(' | '))

  out.push('', `—— 结果：**${pass} 通过 / ${fail} 失败**`)
  console.log(out.join('\n'))
  env.w.close()
  process.exit(fail ? 1 : 0)
})().catch((e) => { console.error(e); process.exit(1) })
