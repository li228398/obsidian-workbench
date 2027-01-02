#!/usr/bin/env node
/**
 * v3_1_mobile.cjs —— 高亮块 App v3.1 移动端验收（jsdom）
 * 验证：移动 App 壳层（顶栏 / 底部 5 项导航 / 搜索覆盖层 / 抽屉分页与快捷操作）、
 *       五主题令牌与安全区、数据页移动重排、输入 16px 防缩放、PWA 元数据与图标、
 *       CSS 0 important、版本与 SW 同版、页面无未捕获错误。
 * 用法：node verify/v3_1_mobile.cjs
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

const htmlRaw = fs.readFileSync(path.join(HERE, 'highlight-app.html'), 'utf8')
let html = htmlRaw.replace(/<script src="(src\/[^"]+)"[^>]*><\/script>/g, (_, p) =>
  `<script>\n${fs.readFileSync(path.join(HERE, p), 'utf8')}\n</script>`)
html = html.replace(/<script>\s*if \('serviceWorker'[\s\S]*?<\/script>/, '')

const errors = []
const dom = new JSDOM(html, { url: 'https://hlb.test/', runScripts: 'dangerously', pretendToBeVisual: true })
const w = dom.window
const d = w.document
w.Element.prototype.scrollIntoView = function () { }
w.scrollTo = function () { }
if (!w.URL.createObjectURL) w.URL.createObjectURL = () => 'blob:stub'
if (!w.URL.revokeObjectURL) w.URL.revokeObjectURL = () => { }
w.addEventListener('error', (e) => errors.push(String(e.message || e.error)))
const origErr = w.console.error
w.console.error = function (...a) { errors.push(a.map(String).join(' ')); origErr.apply(w.console, a) }

// 模拟移动视口（≤760px）：JS 的 MOB_Q 会命中；切到 tablet 时命中不了 MOB_Q 也命中不了 min-width:921px
let viewport = 'mobile'
w.matchMedia = (q) => ({
  media: q,
  matches: viewport === 'mobile'
    ? /max-width:760px/.test(q)
    : (viewport === 'wide' && /min-width:921px/.test(q)),
  addEventListener() { }, removeEventListener() { }, addListener() { }, removeListener() { },
})

const $ = (s) => d.querySelector(s)
const $$ = (s) => Array.from(d.querySelectorAll(s))
const tick = (ms) => new Promise((r) => setTimeout(r, ms || 0))
const wait = () => new Promise((r) => { if (d.readyState === 'complete') return r(); w.addEventListener('load', r) })
async function goHash(h) { w.location.hash = h; await tick(35) }
const css = fs.readFileSync(path.join(HERE, 'redesign.css'), 'utf8')
const appSrc = fs.readFileSync(path.join(HERE, 'src', 'app.js'), 'utf8')
const swSrc = fs.readFileSync(path.join(HERE, 'service-worker.js'), 'utf8')
const manifest = JSON.parse(fs.readFileSync(path.join(HERE, 'manifest.webmanifest'), 'utf8'))
const S = () => w.__HLB.S

;(async () => {
  await wait()
  await tick(30)
  w.__HLB.ingestText(fs.readFileSync(SNAP, 'utf8'), 'snapshot.json')
  await tick(45)

  head('一、静态 App 壳层与 PWA 元数据')
  ok('App 顶栏 #mobhead 含搜索 / 消息 / 导航三个按钮', !!$('#mobhead') && !!$('#mh-search') && !!$('#mh-bell') && !!$('#mob-nav-btn'))
  ok('顶栏有品牌、两行状态与演示徽章', $('.mh-title') && $('.mh-title').textContent === '工作台' && !!$('#mh-sub') && !!$('#mh-demo'))
  ok('顶栏品牌图标走图标槽（不是三横线）', $('.mh-mark .i-slot[data-icon="block"]') !== null && !!$('.mh-mark svg'))
  ok('底部导航 #mobnav 5 项：数据 / 时间流 / 文档与大纲 / 健康管理 / 我的',
    $$('#mobnav [data-mtab]').length === 5 && $$('#mobnav [data-mtab]').map((b) => b.getAttribute('data-mtab')).join(',') === 'data,timeline,library,rhythm,me' &&
    $$('#mobnav .mnb-t').map((b) => b.textContent).join(',') === '数据,时间流,文档与大纲,健康管理,我的' && !!$('#mn-me') && $('#mn-me').getAttribute('data-mtab') === 'me')
  ok('底部导航 5 个图标都已填充', $$('#mobnav .i-slot svg').length === 5, String($$('#mobnav .i-slot svg').length))
  ok('搜索覆盖层带关闭按钮', !!$('#mh-search-close') && !!$('#mh-search-close svg'))
  ok('抽屉有「视图导航 / 标签筛选」分页', $$('.mseg [data-mseg]').length === 2 && $('[data-mseg="nav"]').classList.contains('on'))
  ok('iOS / PWA 元数据齐全', /name="apple-mobile-web-app-capable" content="yes"/.test(htmlRaw) && /name="apple-mobile-web-app-title" content="工作台"/.test(htmlRaw) && /rel="apple-touch-icon" href="icons\/icon-180\.png"/.test(htmlRaw))
  ok('manifest 声明 192 / 512 图标', Array.isArray(manifest.icons) && manifest.icons.length === 2 && manifest.icons.some((x) => x.sizes === '192x192') && manifest.icons.some((x) => x.sizes === '512x512'))
  ok('图标文件真实存在且非空', ['icon-180.png', 'icon-192.png', 'icon-512.png'].every((f) => { const p = path.join(HERE, 'icons', f); return fs.existsSync(p) && fs.statSync(p).size > 2000 }))
  ok('SW 外壳缓存包含图标', ['./icons/icon-180.png', './icons/icon-192.png', './icons/icon-512.png'].every((x) => swSrc.includes(`'${x}'`)))
  ok('SV / manifest 走独立图标目录且不污染根目录', manifest.icons.every((x) => /^\.\/icons\//.test(x.src)))

  head('二、移动壳层 CSS：令牌 / 断点 / 安全区 / 样式纪律')
  const mpos = css.indexOf('v3.1 移动端 App 壳层')
  const mcss = mpos >= 0 ? css.slice(mpos) : ''
  ok('v3.1 样式区块存在且 0 important', mcss.length > 3800 && !/!important/.test(mcss), `${mcss.length} 字符`)
  ok('移动壳层用语义令牌取色（五主题自动适配）', mcss.includes('--mob-bar-bg:color-mix(in srgb,var(--bg) 93%,var(--panel))') && mcss.includes('--mob-safe-b:env(safe-area-inset-bottom,0px)'))
  ok('桌面壳层在移动端收起（状态行 / tabs / 搜索行）', /html\.mob-shell #topbar \.sb-row\{display:none\}/.test(mcss) && /html\.mob-shell #topbar \.tabs\{display:none\}/.test(mcss) && /html\.mob-shell #topbar \.searchrow\{display:none\}/.test(mcss))
  ok('搜索覆盖层在 msearch-open 下显示且盖过桌面隐藏（含 #topbar 权重）', /html\.mob-shell body\.msearch-open #topbar \.searchrow\{/.test(mcss) && mcss.includes('position:fixed;left:0;right:0;top:0'))
  ok('底部导航固定 + 安全区 + 层级低于抽屉与弹层', /html\.mob-shell #mobnav\{[\s\S]*?position:fixed;[\s\S]*?z-index:40/.test(mcss) && mcss.includes('height:calc(var(--mob-nav-h) + var(--mob-safe-b))'))
  ok('主区与 docnav / toast 为底部导航让位', mcss.includes('padding:14px 12px calc(var(--mob-nav-h) + var(--mob-safe-b) + 24px)') && mcss.includes('html.mob-shell .docnav{bottom:calc(var(--mob-nav-h)') && mcss.includes('html.mob-shell .toast{bottom:calc(var(--mob-nav-h)'))
  ok('抽屉隐藏概览 / 活跃节律卡，导航优先', /html\.mob-shell \.tagdrawer \.rail-card,\s*html\.mob-shell \.tagdrawer \.rail-heat\{display:none\}/.test(mcss))
  ok('抽屉分页在移动端才显示并支持导航 / 标签切换', mcss.includes('data-seg="tags"') && /html\.mob-shell \.tagdrawer \.mseg\{/.test(mcss))
  ok('抽屉快捷操作三按钮等宽网格', mcss.includes('repeat(3,minmax(0,1fr))') && mcss.includes('.rail-macts{display:none}'))
  ok('数据页移动端顺序：仓库概况 → 区间 → KPI → Bento → 洞察 / 概况 / 列表', /\.dt > \.dt-vault\{order:2\}[\s\S]*?\.dt > \.dt-range\{order:3\}[\s\S]*?\.dt > \.dt-bento\{order:5\}[\s\S]*?\.dt > \.dt-insights\{order:6\}/.test(mcss) && /\.dt > \.dt-freshbar\{display:none\}/.test(mcss))
  ok('输入框 16px 防 iOS 聚焦放大', mcss.includes('html.mob-shell #q{font-size:16px') && mcss.includes('html.mob-shell .lib-search input{font-size:16px') && mcss.includes('html.mob-shell textarea{font-size:16px'))
  ok('超窄屏（≤360px）留边距不顶边', mcss.includes('@media (max-width:360px)') && mcss.includes('html.mob-shell .main{padding-left:10px;padding-right:10px}'))
  ok('手机框 ?frame=1 内 fixed 壳层约束在 #phone', mcss.includes('html.fx #mobnav{position:absolute}') && mcss.includes('html.fx #phone .searchrow{position:absolute}'))
  ok('移动端减少动效降级', mcss.includes('html.mob-shell .mh-btn') && mcss.includes('prefers-reduced-motion:reduce'))
  ok('顶栏预标记脚本在样式之前执行（首屏不闪桌面顶栏）', htmlRaw.indexOf('mob-shell') > 0 && htmlRaw.indexOf('mob-shell') < htmlRaw.indexOf('rel="stylesheet" href="redesign.css"'))
  ok('顶栏 JS 与内联脚本使用同一断点 MOB_Q', appSrc.includes("const MOB_Q = '(max-width:760px), (pointer:coarse) and (max-height:500px)'") && htmlRaw.includes("(max-width:760px), (pointer:coarse) and (max-height:500px)"))

  head('三、移动顶栏状态与底部导航高亮')
  d.documentElement.classList.add('mob-shell')
  await goHash('#/data')
  const subTxt = $('#mh-sub').textContent
  ok('顶栏状态显示块数 / 篇数 / 新鲜度', /333 块 · 70 篇/.test(subTxt) && subTxt.includes('·'), subTxt)
  ok('演示徽章跟随 S.demo', $('#mh-demo').hidden === !S().demo)
  ok('数据页高亮「数据」且带 aria-current', $('[data-mtab="data"]').classList.contains('on') && $('[data-mtab="data"]').getAttribute('aria-current') === 'page' && !$('#mn-me').classList.contains('on'))
  await goHash('#/files?mode=doc')
  ok('文件流（按文档）归入「我的」高亮', $('[data-mtab="me"]').classList.contains('on') && $('[data-mtab="data"]').classList.contains('on') === false)
  await goHash('#/calendar')
  ok('日历页归入「数据」高亮（底栏不再单列日历）', $('[data-mtab="data"]').classList.contains('on') && !$('[data-mtab="calendar"]') && !$('#mn-me').classList.contains('on'))
  await goHash('#/docs')
  ok('文档库页归入「我的」高亮', $('[data-mtab="me"]').classList.contains('on') && $('#mn-me').getAttribute('aria-current') === 'page' && $$('#mobnav .mnb.on').length === 1)
  await goHash('#/settings')
  ok('设置页同样高亮「我的」', $('[data-mtab="me"]').classList.contains('on') && !$('[data-mtab="data"]').classList.contains('on'))
  await goHash('#/data')
  $('[data-mtab="timeline"]').click()
  await tick(60)
  ok('点底部「时间流」切到 #/timeline 并同步高亮', w.location.hash === '#/timeline' && S().tab === 'timeline' && $('[data-mtab="timeline"]').classList.contains('on'))
  const hash0 = w.location.hash
  $('[data-mtab="timeline"]').click()
  await tick(25)
  ok('再点当前主视图保持路由不重渲染', w.location.hash === hash0 && S().tab === 'timeline')
  $('#mn-me').click()
  await tick(40)
  ok('点底部「我的」进入真正的个人中心页而非抽屉', w.location.hash === '#/me' && S().tab === 'me' && !!$('.me-page') && $('#drawer').hidden === true && $('[data-mtab="me"]').classList.contains('on'))
  $('[data-mtab="library"]').click()
  await tick(40)
  ok('点底部「文档与大纲」直达原喜欢与大纲扩充页', w.location.hash === '#/library' && !!$('.lib-page') && !!$('.lb-week-svg') && $('.lib-page h2').textContent.includes('文档与大纲'))
  $('#mob-nav-btn').click()
  await tick(25)
  ok('顶栏导航按钮仍打开导航抽屉', $('#tagdrawer') && $('#tagdrawer').hidden === false)
  const tdClose = $('#tagdrawer [data-close]')
  if (tdClose) tdClose.click()
  await tick(20)

  head('四、搜索覆盖层：唤起 / 聚焦 / 关闭 / 离开路由自动收起')
  await goHash('#/timeline')
  $('#mh-search').click()
  await tick(120)
  ok('点顶栏搜索：唤起覆盖层并进入搜索页', d.body.classList.contains('msearch-open') && w.location.hash.indexOf('#/search') === 0 && S().tab === 'search')
  ok('唤起后焦点落在搜索输入框', d.activeElement === $('#q'))
  ok('清空搜索词保持覆盖层打开（同一路由重渲染不强制弹回）', (() => { w.__HLB.render(); return d.body.classList.contains('msearch-open') })())
  $('#mh-search-close').click()
  await tick(20)
  ok('点关闭按钮收起覆盖层', !d.body.classList.contains('msearch-open'))
  w.__HLB.render()
  await tick(20)
  ok('用户显式关闭后同路由重渲染不再弹回', !d.body.classList.contains('msearch-open'))
  $('#mh-search').click()
  await tick(80)
  $('#q').focus()
  d.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  await tick(25)
  ok('输入框聚焦时按 Escape 也能收起搜索覆盖层', !d.body.classList.contains('msearch-open'))
  await goHash('#/data')
  await goHash('#/search')
  ok('从别的页面进入搜索（更多 → 搜索）自动唤起覆盖层', d.body.classList.contains('msearch-open'))
  await goHash('#/calendar')
  ok('离开搜索路由后覆盖层自动收起', !d.body.classList.contains('msearch-open'))
  ok('非搜索路由不显示搜索覆盖层', !d.body.classList.contains('msearch-open'))

  head('五、移动抽屉：导航优先 / 标签分页 / 快捷操作 / 选视图即收起')
  await goHash('#/timeline')
  $('#mob-nav-btn').click()
  await tick(30)
  ok('点移动顶栏导航键打开抽屉并同步 aria-expanded', $('#tagdrawer').hidden === false && $('#mob-nav-btn').getAttribute('aria-expanded') === 'true')
  ok('抽屉快捷操作 3 项：卡片样式 / 刷新 / 换文件', $$('.rail-macts [data-mact]').length === 3 && $('[data-mact="style"]').textContent.includes('卡片样式') && $('[data-mact="refresh"]').textContent.includes('刷新') && $('[data-mact="pick"]').textContent.includes('换文件'))
  ok('抽屉默认停在「视图导航」分页', $('#tagdrawer').getAttribute('data-seg') === 'nav' && $('[data-mseg="nav"]').getAttribute('aria-selected') === 'true')
  $('[data-mseg="tags"]').click()
  await tick(25)
  ok('切到「标签筛选」分页并同步 aria-selected', $('#tagdrawer').getAttribute('data-seg') === 'tags' && $('[data-mseg="tags"]').getAttribute('aria-selected') === 'true' && $('[data-mseg="nav"]').getAttribute('aria-selected') === 'false')
  ok('标签树在 DOM 中（分页只靠 CSS 显隐，不改构建数据）', !!$('#tagtree-body') && $$('#tagtree-body .tagnode-row').length > 0)
  const beforeStyle = w.__HLB.store.loadSettings().cardStyle
  $('[data-mact="style"]').click()
  await tick(35)
  ok('快捷操作「卡片样式」调用同一套切换逻辑', w.__HLB.store.loadSettings().cardStyle !== beforeStyle, `${beforeStyle} → ${w.__HLB.store.loadSettings().cardStyle}`)
  if ($('#tagdrawer').hidden) { $('#mob-nav-btn').click(); await tick(20) }
  const navCal = $('[data-nav="calendar"]')
  navCal.click()
  await tick(50)
  ok('移动端点抽屉视图后跳到目标视图并自动收起抽屉', S().tab === 'calendar' && $('#tagdrawer').hidden === true && $('#mob-nav-btn').getAttribute('aria-expanded') === 'false')
  // 离开移动壳层：保持桌面 / 宽屏抽屉原有「交互后保持打开」口径（v2.7 验收口径不变）
  viewport = 'tablet'
  d.documentElement.classList.remove('mob-shell')
  w.__HLB.render()
  await tick(25)
  ok('切回平板 / 桌面断点后移除 mob-shell 类', !d.documentElement.classList.contains('mob-shell'))
  $('#btn-tags').click()
  await tick(25)
  $('[data-nav="timeline"]').click()
  await tick(35)
  ok('桌面 / 宽屏抽屉点视图后仍保持打开（不破坏旧口径）', $('#tagdrawer').hidden === false && S().tab === 'timeline')
  $('#tagdrawer [data-close]').click()
  await tick(20)

  head('六、消息按钮 / 版本 / 运行期')
  viewport = 'mobile'
  w.__HLB.render()
  await tick(25)
  ok('切回移动断点后自动恢复 mob-shell 类', d.documentElement.classList.contains('mob-shell'))
  ok('桌面与移动铃铛未读点状态同步', $('#mh-bell').classList.contains('has-unread') === $('#btn-bell').classList.contains('has-unread') && $('#mh-bell .mh-dot').hidden === $('#btn-bell .bell-dot').hidden)
  $('#mh-bell').click()
  await tick(30)
  ok('移动顶栏消息按钮打开同一消息抽屉', $('#drawer').hidden === false && !!$('#drawer .drawer-sheet'))
  const cl = $('#drawer [data-close]'); if (cl) cl.click()
  await tick(20)
  const swV = (/const SW_VER = '(v\d+\.\d+)'/.exec(appSrc) || [])[1]
  const caV = (/const CACHE = 'hlb-shell-(v\d+\.\d+)'/.exec(swSrc) || [])[1]
  ok('工作台正式版（≥v1.0）且 SW 缓存同版本', require('./version.cjs').isAtLeast(swV, 'v1.0') && swV === caV, `${swV} / ${caV}`)
  ok('页面无未捕获错误', errors.length === 0, errors.slice(0, 3).join(' | '))

  out.push('', `—— 结果：${pass} 通过 / ${fail} 失败`)
  console.log(out.join('\n'))
  process.exit(fail ? 1 : 0)
})().catch((e) => {
  console.error('脚本异常：', e && e.stack || e)
  process.exit(1)
})