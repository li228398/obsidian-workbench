#!/usr/bin/env node
/**
 * v30.cjs —— 历史打磨待办清零（jsdom）
 *
 * 这一批是把 2026-10-21 全面评审报告里的待办逐条落地：
 *   P3-09 首屏 13 个同步 script → defer
 *   P3-05 月历色深（跟热力图同一套 5 档）+ 年份快跳
 *   P3-06 日面板前后日 + 「时间流看这天」
 *   P3-07 翻阅卡有标题、有字数、跟随卡片样式
 *   主题管理重构：排序 / 隐藏 / 自定义强调色
 *
 * 三条贯穿全批的坑（都是 jsdom 看不见、只有真实浏览器/真实数据才暴露的）：
 *   ① defer 会打掉回归脚本自己的内联正则 —— 加载正则必须写成 `<script src="..."[^>]*>`
 *   ② 热力分档 bucket() 原来写了两份 —— 现在只有 dayBucket() 一份，静态断言要钉死
 *   ③ 翻阅卡的标题要从首行推导（镜像里 90% 的块 b.title 是空的）
 *
 * 用法：node verify/v30.cjs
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

const css = fs.readFileSync(path.join(HERE, 'styles.css'), 'utf8')
const htmlRaw = fs.readFileSync(path.join(HERE, 'highlight-app.html'), 'utf8')

/* ================================================================ App */

let html = htmlRaw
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
Object.defineProperty(w.navigator, 'clipboard', { value: { writeText: () => Promise.resolve() }, configurable: true })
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
const goHash = async (h) => { w.location.hash = h; await tick(60) }

;(async () => {
  await wait()
  await tick(20)

  const S = w.__HLB.S
  const store = w.HL.store
  w.__HLB.ingestText(fs.readFileSync(SNAP, 'utf8'), 'snapshot.json')
  await tick(120)
  await goHash('#/timeline')

  /* ------------------------------------------------- 〇、P3-09 defer */
  head('〇、P3-09 · 首屏 script 全 defer')
  const srcTags = htmlRaw.match(/<script src="src\/[^"]+"[^>]*>/g) || []
  ok('外链 script 全部带 defer', srcTags.length >= 13 && srcTags.every((t) => /\bdefer\b/.test(t)),
    `${srcTags.length} 个：缺 ${srcTags.filter((t) => !/\bdefer\b/.test(t)).length}`)
  ok('app.js 仍然是最后一个（依赖顺序不能乱）',
    srcTags.length > 0 && /src="src\/app\.js"/.test(srcTags[srcTags.length - 1]),
    srcTags[srcTags.length - 1])
  // 所有回归脚本都必须用能吃掉 defer 属性的内联正则
  // （否则脚本内容进不来，整套回归跑的是空页面 —— 这是加 defer 时最容易踩的坑）
  const verifyDir = path.join(HERE, 'verify')
  const allCjs = fs.readdirSync(verifyDir).filter((f) => f.endsWith('.cjs'))
  const badLoader = allCjs.filter((f) =>
    /<script src="\(src\\\/\[^"\]\+\)"><\\\/script>/.test(
      fs.readFileSync(path.join(verifyDir, f), 'utf8')))
  ok('所有回归脚本的内联正则都兼容 defer', badLoader.length === 0,
    badLoader.length ? '仍是老正则：' + badLoader.join(',') : `${allCjs.length} 个脚本全部兼容`)
  // defer 后 app.js 仍然要能跑完（jsdom 里 defer 不生效，靠的是脚本内容被内联后照常执行）
  ok('defer 改动后 boot 照常完成', !!w.__HLB && !!w.__HLB.S.snap && S.order.length > 0,
    `块数 ${S.order.length}`)

  /* ------------------------------------- 一、P3-05 月历色深 + 年份快跳 */
  head('一、P3-05 · 月历色深 + 年份快跳')
  // ① 色深分档只有一份口径
  ok('静态：bucket 只有一份定义（dayBucket）',
    (css.match(/const bucket = \(n\) =>/g) || []).length === 0 &&
    /const dayBucket = \(n\)/.test(fs.readFileSync(path.join(HERE, 'src', 'app.js'), 'utf8')),
    '侧栏热力 / 年度热力 / 月历三处共用一份，否则同一数据两种视觉语言')
  // ② 月历格子有 5 档色深
  await goHash('#/calendar')
  await tick(120)
  // 月历默认显示「当前月」，而样例快照是 2025 年的数据 —— 当前月格子必然是空的。
  // 所以先跳到真的有数据的那个月，否则下面所有格子断言都在测空气。
  const sampleYm = (() => {
    const ts = S.snap.blocks.map((b) => b.createdAt || b.updatedAt || 0).filter(Boolean)
    if (!ts.length) return ''
    const dt = new Date(Math.max.apply(null, ts))
    return dt.getFullYear() + '-' + String(dt.getMonth() + 1).padStart(2, '0')
  })()
  ok('样例快照有可用的月份', !!sampleYm, sampleYm)
  S.calYm = sampleYm
  w.__HLB.render()
  await tick(120)
  const cells = $$('.cal-cell.has')
  ok('月历有带数据的格子', cells.length > 0, `${cells.length} 个`)
  const lvSet = new Set(cells.map((c) => (c.className.match(/cal-lv(\d)/) || [])[1]).filter(Boolean))
  ok('月历格子带色深档位（cal-lvN）', lvSet.size > 0, [...lvSet].join(','))
  ok('静态：色深有 4 档样式',
    /\.cal-cell\.cal-lv4[,\{]/.test(css) && /\.cal-cell\.cal-lv1[,\{]/.test(css))
  ok('静态：图例色块用独立类名 .cal-lg（不叫 .cal-cell）',
    /\.cal-legend \.cal-lg\{/.test(css) && !/\.cal-legend \.cal-cell\{/.test(css),
    '否则图例块会被「月历格子」类选择器一起数进去')
  ok('静态：色深图例存在（少…多）', /\.cal-legend\{/.test(css))
  ok('静态：color-mix 有老 WebView 降级', /@supports not \(background:color-mix/.test(css))
  // ③ 年份快跳
  ok('月历标题可点（年份快跳入口）', !!$('[data-calpick]'))
  const yTitle = $('[data-calpick]')
  yTitle.click()
  await tick(120)
  const yearBtns = $$('[data-calyear]')
  ok('点标题出年份列表', yearBtns.length > 0, `${yearBtns.length} 个年份`)
  ok('年份列表含当前年', yearBtns.some((b) => b.getAttribute('data-calyear') === String(new Date().getFullYear())))
  ok('年份带块数角标', yearBtns.some((b) => b.querySelector('i')))
  // 跳到有数据的年份
  const withData = yearBtns.find((b) => b.querySelector('i'))
  const targetY = withData.getAttribute('data-calyear')
  withData.click()
  await tick(120)
  ok('选年份后跳到该年', S.calYm.slice(0, 4) === targetY, `calYm=${S.calYm}`)
  ok('选年份后年份面板收起', !$('[data-calyear]'))

  /* ------------------------------------- 二、P3-06 日面板前后日 + 跳转 */
  head('二、P3-06 · 日面板前后日 + 跳时间流')
  // 年份快跳把月份换走了，先回到有数据的那个月再测日面板
  S.calYm = sampleYm
  w.__HLB.render()
  await tick(120)
  const anyCell = $$('.cal-cell.has')[0]
  ok('找到有数据的格子', !!anyCell, anyCell && anyCell.getAttribute('data-day'))
  anyCell.click()
  await tick(120)
  ok('选中某天出日面板', !!$('.cal-daybar'))
  ok('日面板有前一天按钮', !!$('[data-calday="-1"]'))
  ok('日面板有后一天按钮', !!$('[data-calday="1"]'))
  ok('日面板有「时间流看这天」', !!$('[data-caljump]'))
  const day0 = S.calDay
  $('[data-calday="1"]').click()
  await tick(120)
  ok('后一天真的换了日期', S.calDay !== day0, `${day0} → ${S.calDay}`)
  ok('跨月时日历跟着翻页', S.calYm === S.calDay.slice(0, 7), `calYm=${S.calYm}`)
  $('[data-calday="-1"]').click()
  await tick(120)
  ok('前一天能退回来', S.calDay === day0, `${S.calDay}`)
  // 跳时间流
  $('[data-caljump]').click()
  await tick(120)
  ok('「时间流看这天」跳到时间流', S.tab === 'timeline' || w.location.hash === '#/timeline', w.location.hash)
  ok('并把日期范围设成这一天',
    !!S.dateRange && S.dateRange.from === day0 && S.dateRange.to === day0,
    JSON.stringify(S.dateRange))

  /* --------------------------------- 三、P3-07 翻阅卡标题 + 字数 + 跟随 */
  head('三、P3-07 · 翻阅卡标题 / 字数 / 跟随卡片样式')
  // 上一段把日期范围锁在了那一天（只剩 1 块），翻阅序列会缩到 1 张 —— 先清掉
  S.dateRange = null
  w.__HLB.rebuildOrder()
  await goHash('#/flip')
  await tick(150)
  const revCard = $('.rev-card')
  ok('翻阅卡渲染出来了', !!revCard)
  ok('翻阅卡有字数', !!$('.rev-wc'), ($('.rev-wc') || {}).textContent)
  // 标题不是每张都有：333 块里 198 块能从首行推导（单行块 / 首行超 40 字 / 以标点收尾的都没有）。
  // 所以往后翻，直到遇见一张有标题的 —— 不能拿「第一张恰好没标题」当成功能坏了。
  let sawTitle = false, titleText = '', flipped = 0
  for (let i = 0; i < 12 && !sawTitle; i++) {
    const t = $('.rev-title')
    if (t) { sawTitle = true; titleText = t.textContent.trim() }
    else {
      const next = $('[data-act="next"]')
      if (!next) break
      next.click()
      flipped++
      await tick(90)
    }
  }
  ok('翻阅序列里能翻到有标题的卡（首行推导生效）', sawTitle,
    sawTitle ? `翻了 ${flipped} 张后命中：${titleText}` : `翻了 ${flipped} 张都没标题`)
  ok('静态：翻阅卡用 splitTitleBody 推导标题',
    /tbFlip = splitTitleBody\(b\)/.test(fs.readFileSync(path.join(HERE, 'src', 'app.js'), 'utf8')))
  ok('静态：data-cstyle 写进 html', /setAttribute\('data-cstyle', CARD_STYLE\)/.test(
    fs.readFileSync(path.join(HERE, 'src', 'app.js'), 'utf8')))
  ok('静态：翻阅卡跟随样式的 CSS 在', /html\[data-cstyle="card"\] \.rev-title\{/.test(css) &&
    /html\[data-cstyle="mag"\] \.rev-title\{/.test(css))
  // jsdom 不加载外链 CSS，getComputedStyle 拿不到字体 —— 排版差异只能靠「属性切对了 + CSS 规则在」两条断言，
  // 真正的视觉差异留给真实 Edge 截图验。
  store.saveSettings({ cardStyle: 'mag' })
  w.__HLB.applySettings()
  await tick(60)
  ok('切到资料卡样式后 html[data-cstyle]=mag', d.documentElement.getAttribute('data-cstyle') === 'mag',
    d.documentElement.getAttribute('data-cstyle'))
  ok('切样式时用的是当前值而不是上一轮的旧值',
    d.documentElement.getAttribute('data-cstyle') === store.loadSettings().cardStyle,
    `${d.documentElement.getAttribute('data-cstyle')} vs ${store.loadSettings().cardStyle}`)
  await goHash('#/flip')
  await tick(150)
  ok('资料卡样式下翻阅卡仍有标题', !!$('.rev-title'), ($('.rev-title') || {}).textContent)
  store.saveSettings({ cardStyle: 'list' })
  w.__HLB.applySettings()

  /* --------------------------------------------- 四、主题管理（排序/隐藏/色） */
  head('四、主题管理 · 排序 / 隐藏 / 自定义强调色')
  store.saveSettings({ themeManage: true })
  await goHash('#/settings')
  await tick(120)
  ok('设置页有主题管理入口', !!$('[data-theme-manage]'))
  ok('管理面板列出五个主题', $$('.tm-row').length === 5, `${$$('.tm-row').length} 行`)
  ok('每行有上移/下移', $$('[data-tm-up]').length === 5 && $$('[data-tm-down]').length === 5)
  ok('每行有隐藏按钮', $$('[data-tm-hide]').length === 5)
  ok('当前主题标记为「当前」', $$('.tm-row.cur').length === 1)
  ok('当前主题不能隐藏（按钮禁用）',
    $('[data-tm-hide="' + d.documentElement.getAttribute('data-theme') + '"]').disabled === true)
  // 排序
  const before = $$('.tm-row').map((r) => r.getAttribute('data-tm-row'))
  const second = before[1]
  $('[data-tm-up="' + second + '"]').click()
  await tick(120)
  const after = $$('.tm-row').map((r) => r.getAttribute('data-tm-row'))
  ok('上移真的换了顺序', after[0] === second, `${before.join(',')} → ${after.join(',')}`)
  ok('排序写进设置', (store.loadSettings().themeOrder || []).length === 5)
  // 隐藏
  const hideTarget = after[after.length - 1]
  $('[data-tm-hide="' + hideTarget + '"]').click()
  await tick(120)
  ok('隐藏后从选择器里消失', !$('[data-theme-pick="' + hideTarget + '"]'), hideTarget)
  ok('隐藏写进设置', (store.loadSettings().themeHidden || []).indexOf(hideTarget) >= 0)
  $('[data-tm-hide="' + hideTarget + '"]').click()
  await tick(120)
  ok('取消隐藏后回来', !!$('[data-theme-pick="' + hideTarget + '"]'))
  // 自定义强调色
  const accentKey = 'forest'
  store.saveSettings({ theme: accentKey, themeAccent: { [accentKey]: '#B4553A' } })
  w.__HLB.applySettings()
  await tick(60)
  const accVar = d.documentElement.style.getPropertyValue('--accent').trim()
  ok('自定义强调色落到 --accent', accVar.toUpperCase() === '#B4553A', accVar)
  ok('派生了 accent-2', !!d.documentElement.style.getPropertyValue('--accent-2'))
  ok('派生了 accent-soft', !!d.documentElement.style.getPropertyValue('--accent-soft'))
  // 管理面板里的色块要显示当前生效的颜色（默认色 / 自定义色）
  // 设置页是整块重渲的，写完设置必须显式重渲一次（同值 hash 不触发 hashchange）
  await goHash('#/settings')
  await tick(120)
  w.__HLB.render()
  await tick(120)
  const swatch = $('[data-tm-accent="forest"]')
  ok('管理面板每行都有色块', !!swatch)
  ok('色块 value 等于自定义色', swatch && swatch.value.toUpperCase() === '#B4553A',
    swatch && swatch.value)
  ok('色块标了 custom 态', !!$('.tm-color.custom'))
  // 取消自定义 → 清掉内联覆盖
  store.saveSettings({ themeAccent: {} })
  w.__HLB.applySettings()
  await tick(60)
  ok('取消自定义后内联覆盖被清掉', d.documentElement.style.getPropertyValue('--accent').trim() === '',
    d.documentElement.style.getPropertyValue('--accent'))
  // 排序不影响功能：把主题顺序整个打乱，选主题仍然工作
  store.saveSettings({ themeOrder: ['ink', 'season', 'anime', 'newspaper', 'forest'] })
  await goHash('#/settings')
  await tick(120)
  // 同值 hash 不触发 hashchange —— 设置页可能还停在旧 DOM，必须显式重渲一次
  w.__HLB.render()
  await tick(120)
  const selOrder = $$('[data-theme-pick]').map((b) => b.getAttribute('data-theme-pick'))
  ok('自定义顺序下选择器按新顺序排',
    selOrder.join(',') === 'ink,season,anime,newspaper,forest',
    selOrder.join(','))
  store.saveSettings({ themeOrder: [], themeHidden: [], themeAccent: {}, themeManage: false })

  /* --------------------------------------------------------- 五、卫生 */
  head('五、卫生检查')
  ok('无运行时错误', errors.length === 0, errors.slice(0, 3).join(' | '))
  // SW 缓存键必须跟着版本升 —— 不升的话老用户拿到的还是上一批的 app.js
  const swSrc30 = fs.readFileSync(path.join(HERE, 'service-worker.js'), 'utf8')
  const appSrc30 = fs.readFileSync(path.join(HERE, 'src', 'app.js'), 'utf8')
  const { readVersion, isAtLeast } = require('./version.cjs')
  const { ver: verV30, cache: cacheV30 } = readVersion(HERE)
  ok('CACHE 与 SW_VER 一致', cacheV30 && cacheV30 === verV30, `${cacheV30} / ${verV30}`)
  // 不硬锁 === 'v30'：每出一个新批次都会把老脚本卡死（v28/v29/v31 都栽过）。
  // 改成「不低于 v30」；v1.0 起改用 version.cjs 的语义化比较，parseInt 会把 1.0 当成 1。
  ok('版本不低于 v30', isAtLeast(cacheV30, 'v30'), cacheV30)

  console.log(out.join('\n'))
  console.log(`\n—— 结果：**${pass} 通过 / ${fail} 失败**`)
  process.exit(fail ? 1 : 0)
})().catch((e) => { console.error(e); process.exit(2) })
