#!/usr/bin/env node
/**
 * v2_7_themes_nav_heat.cjs —— 高亮块 App v2.7 验收（jsdom）
 * 验证：
 *   A. 五套主题（新增玻璃 / 奶油）、材质令牌、5 张等宽主题卡与预览、旧键迁移；
 *   B. 导航抽屉窄屏交互后保持打开（切主题 / 切视图 / 点标签 / 点节律柱），仅显式关闭；
 *   C. 宽屏 Escape 不再误改常驻侧栏折叠态；
 *   D. 侧栏「活跃节律」脉冲卡：4 指标 / 当月脉冲柱 / 近 12 周 12 列堆叠 / 点柱筛选 / 空态；
 *   E. 性能与样式纪律：毛玻璃只上壳层、卡面无滤镜、v2.7 区块 0 !important、移动端关模糊。
 * 用法：node verify/v2_7_themes_nav_heat.cjs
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

const $ = (s) => d.querySelector(s)
const $$ = (s) => Array.from(d.querySelectorAll(s))
const tick = (ms) => new Promise((r) => setTimeout(r, ms || 0))
const wait = () => new Promise((r) => {
  if (d.readyState === 'complete') return r()
  w.addEventListener('load', r)
})
async function goHash(h) { w.location.hash = h; await tick(20) }
const css = fs.readFileSync(path.join(HERE, 'redesign.css'), 'utf8')
const V27_POS = css.indexOf('v2.7 · 玻璃拟态 / 森系奶油拟态')
const V27_START = V27_POS >= 0 ? css.lastIndexOf('/*', V27_POS) : -1
const v27Css = V27_START >= 0 ? css.slice(V27_START) : ''
const v27Clean = v27Css.replace(/\/\*[\s\S]*?\*\//g, '')

;(async () => {
  await wait()
  await tick(30)
  w.__HLB.ingestText(fs.readFileSync(SNAP, 'utf8'), 'snapshot.json')
  await tick(50)
  await goHash('#/settings'); await tick(20)

  head('一、五套主题：新增玻璃拟态 / 森系奶油拟态')
  ok('设置页 5 张主题卡', $$('[data-theme-pick]').length === 5, `${$$('[data-theme-pick]').length} 张`)
  ok('主题键为 page/news/night/glass/cream', ['page', 'news', 'night', 'glass', 'cream'].every((k) => $$(`[data-theme-pick="${k}"]`).length === 1))
  ok('每张主题卡都有迷你界面 .tc-win', $$('.theme-card .tc-prev .tc-win').length === 5, `${$$('.theme-card .tc-prev .tc-win').length} 个`)
  ok('两张新主题预览绑定各自色板', !!$('.tc-prev.tc-glass') && !!$('.tc-prev.tc-cream') && /\.tc-glass\{/.test(css) && /\.tc-cream\{/.test(css))
  ok('设置页主题区说明写到五套主题', /五套完整气质/.test(d.body.textContent))
  ok('五套主题主题色卡等宽', /\.theme-cards\{grid-template-columns:repeat\(5,minmax\(0,1fr\)\)/.test(v27Css))
  ok('侧栏快切 5 个按钮并带文字', $$('[data-theme-quick]').length === 5 && $$('[data-theme-quick] span').length === 5,
    $$('[data-theme-quick]').map((b) => b.textContent.trim()).join('/'))

  const gBtn = $('[data-theme-quick="glass"]')
  gBtn.click(); await tick(20)
  ok('点玻璃 → data-theme=glass', d.documentElement.getAttribute('data-theme') === 'glass')
  ok('玻璃主题固定浅色', d.documentElement.getAttribute('data-mode') === 'light')
  ok('玻璃主题名同步 + aria 选中', $('#th-theme-name').textContent.trim() === '玻璃' && gBtn.getAttribute('aria-pressed') === 'true')
  ok('玻璃主题持久化', /"theme":"glass"/.test(w.localStorage.getItem('hlb:settings') || ''))
  const cBtn = $('[data-theme-quick="cream"]')
  cBtn.click(); await tick(20)
  ok('点奶油 → data-theme=cream', d.documentElement.getAttribute('data-theme') === 'cream')
  ok('奶油主题固定浅色', d.documentElement.getAttribute('data-mode') === 'light')
  ok('奶油主题名同步', $('#th-theme-name').textContent.trim() === '奶油')
  w.__HLB.store.saveSettings({ theme: 'forest' }); w.__HLB.applySettings(); await tick(10)
  ok('旧 forest 键迁移到奶油', d.documentElement.getAttribute('data-theme') === 'cream')
  w.__HLB.store.saveSettings({ theme: 'glass' }); w.__HLB.applySettings(); await tick(10)
  ok('旧 glass 键保留玻璃', d.documentElement.getAttribute('data-theme') === 'glass')
  ok('五套主题都有主题色 theme-color 元数据', ['page', 'news', 'night', 'glass', 'cream'].every((k) => new RegExp(k + ':\\s*\\[').test(fs.readFileSync(path.join(HERE, 'src', 'app.js'), 'utf8'))))

  head('二、材质令牌与预览')
  const count = (re) => (css.match(re) || []).length
  ok('五套主题均定义 --bg-art', count(/--bg-art:/g) >= 5, `${count(/--bg-art:/g)} 处`)
  ok('五套主题均定义 --card-art 与 --mcard-art', count(/--card-art:/g) >= 5 && count(/--mcard-art:/g) >= 5)
  ok('玻璃主题令牌齐全（浅色/强调/半透明壳/模糊档）', /html\[data-theme="glass"\]\{[\s\S]*?--blur:14px;/.test(css) && /html\[data-theme="glass"\]\{[\s\S]*?--accent:#0A66D8;/.test(css))
  ok('奶油主题令牌齐全（奶油底/鼠尾草绿/拟态投影）', /html\[data-theme="cream"\]\{[\s\S]*?--bg:#ECEAE0;/.test(css) && /html\[data-theme="cream"\]\{[\s\S]*?--accent:#466B52;/.test(css) && /html\[data-theme="cream"\]\{[\s\S]*?--sh-1:3px 3px 8px/.test(css))
  ok('玻璃壳层使用 backdrop-filter（顶栏/侧栏/弹层）', /html\[data-theme="glass"\] #topbar\{[\s\S]*?backdrop-filter:blur\(var\(--blur\)\)/.test(css) && /html\[data-theme="glass"\] #tagdrawer \.tagsheet/.test(css))
  ok('玻璃卡面不铺 backdrop-filter', !/html\[data-theme="glass"\][^{]*\.card[^{]*\{[^}]*backdrop-filter/.test(css))
  ok('手机端关闭玻璃模糊并改近实底', /@media \(max-width:720px\)\{[\s\S]*?html\[data-theme="glass"\] #topbar[\s\S]*?backdrop-filter:none/.test(v27Css))
  ok('减少透明/高对比模式有降级', /prefers-reduced-transparency:reduce/.test(v27Css) && /data-a11y~="contrast"\]\[data-theme="glass"\] #topbar/.test(v27Css))
  ok('玻璃/奶油有产品级交互反馈（hover/active/focus）', /html\[data-theme="glass"\] \.mini:active\{transform:scale\(\.97\)\}/.test(v27Css) && /html\[data-theme="cream"\] \.mini:active\{box-shadow:var\(--sh-in\)/.test(v27Css) && /\.tq-btn:focus-visible\{outline-offset:1px\}/.test(v27Css))

  head('三、导航抽屉：交互后保持打开')
  // jsdom 没有真实视口，显式模拟窄屏（<921px）
  w.matchMedia = (q) => ({ matches: false, media: q, addListener() { }, removeListener() { }, addEventListener() { }, removeEventListener() { } })
  await goHash('#/timeline'); await tick(20)
  ok('窄屏初始抽屉关闭', $('#tagdrawer').hidden === true)
  $('#btn-tags').click(); await tick(20)
  ok('打开抽屉并同步 aria-expanded', $('#tagdrawer').hidden === false && $('#btn-tags').getAttribute('aria-expanded') === 'true')
  $('[data-theme-quick="cream"]').click(); await tick(20)
  ok('抽屉内切主题后仍打开', $('#tagdrawer').hidden === false)
  $('[data-nav="calendar"]').click(); await tick(30)
  ok('抽屉内切视图后仍打开', $('#tagdrawer').hidden === false && /#\/calendar/.test(w.location.hash), w.location.hash)
  ok('抽屉导航选中态已同步到新视图', !!$('.rail-item.on[data-nav="calendar"]'))
  $('[data-nav="timeline"]').click(); await tick(30)
  ok('再切回时间流抽屉仍打开', $('#tagdrawer').hidden === false && /#\/timeline/.test(w.location.hash))
  const tagRow = $$('.tagnode-row').find((r) => r.getAttribute('data-tag'))
  if (tagRow) { tagRow.click(); await tick(20) }
  ok('点标签后抽屉仍打开', $('#tagdrawer').hidden === false)
  const dayCell = $('.rh-cell[data-day]')
  if (dayCell) { dayCell.click(); await tick(30) }
  ok('点节律柱筛选日期后抽屉仍打开', $('#tagdrawer').hidden === false && !!w.__HLB.S.dateRange)
  w.__HLB.S.dateRange = null; w.__HLB.S.tagsSel.clear(); w.__HLB.S.tagFilter = ''; w.__HLB.rebuildOrder(); w.__HLB.render(); await tick(20)
  const closeBtn = $('#tagdrawer .tag-close')
  closeBtn.click(); await tick(10)
  ok('只有显式点关闭才收起', $('#tagdrawer').hidden === true && $('#btn-tags').getAttribute('aria-expanded') === 'false')
  $('#btn-tags').click(); await tick(10)
  $('#tagdrawer .tagmask').click(); await tick(10)
  ok('点遮罩收起', $('#tagdrawer').hidden === true)
  $('#btn-tags').click(); await tick(10)
  d.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await tick(10)
  ok('Escape 收起抽屉', $('#tagdrawer').hidden === true)

  head('四、宽屏 Escape 不改常驻侧栏折叠态')
  w.matchMedia = (q) => ({ matches: /min-width/.test(String(q)), media: q, addListener() { }, removeListener() { }, addEventListener() { }, removeEventListener() { } })
  d.body.classList.add('nav-off')
  w.__HLB.render(); await tick(10)
  d.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await tick(10)
  ok('宽屏折叠态下 Escape 不再擅自展开侧栏', d.body.classList.contains('nav-off') === true)
  d.body.classList.remove('nav-off')
  w.__HLB.render(); await tick(10)
  ok('宽屏渲染后 aria-expanded 反映展开态', $('#btn-tags').getAttribute('aria-expanded') === 'true')
  delete w.matchMedia
  w.__HLB.render(); await tick(10)

  head('五、侧栏「活跃节律」脉冲卡')
  w.matchMedia = (q) => ({ matches: false, media: q, addListener() { }, removeListener() { }, addEventListener() { }, removeEventListener() { } })
  if ($('#tagdrawer').hidden) $('#btn-tags').click()
  await tick(20)
  ok('节律卡在抽屉中打开', $('#tagdrawer').hidden === false && !!$('.rail-heat'))
  const heat = $('.rail-heat')
  ok('存在活跃节律卡', !!heat)
  const nowHeat = new Date()
  const ymTitle = `${nowHeat.getFullYear()} 年 ${nowHeat.getMonth() + 1} 月`
  const daysInHeatMonth = new Date(nowHeat.getFullYear(), nowHeat.getMonth() + 1, 0).getDate()
  const elapsedDays = nowHeat.getDate()
  ok('标题写清月份', /活跃节律/.test($('.rh-title').textContent) && $('.rh-title').textContent.includes(ymTitle), $('.rh-title').textContent.trim())
  ok('四格指标：块数 / 活跃天 / 连续天 / 峰值', $$('.rh-metric').length === 4 && /块数/.test($('.rh-metrics').textContent) && /活跃天/.test($('.rh-metrics').textContent) && /连续天/.test($('.rh-metrics').textContent) && /峰值/.test($('.rh-metrics').textContent))
  ok('当月默认：日期脉冲柱 + 稀疏刻度（未来日期只占位不画按钮）', $('.rail-heat').getAttribute('data-heatrange') === 'month' && $$('.rh-cell.rh-bar[data-day]').length === elapsedDays && $$('.rh-axis span').length === daysInHeatMonth,
    `${$$('.rh-cell.rh-bar[data-day]').length}/${elapsedDays} 柱，${$$('.rh-axis span').length}/${daysInHeatMonth} 刻度`)
  const hasCurrentMonthBlocks = (w.__HLB.S.snap.blocks || []).some((b) => {
    const d = new Date(b.createdAt)
    return d.getFullYear() === nowHeat.getFullYear() && d.getMonth() === nowHeat.getMonth()
  })
  ok('当月无数据有空态提示 / 有数据不丢图表', hasCurrentMonthBlocks ? !$('.rh-empty-tip') : (!!$('.rh-empty-tip') && /本月还没有新增/.test($('.rh-empty-tip').textContent)))
  ok('图例与口径行保留', !!$('.rh-legend') && /按块创建时间/.test($('.rh-sum').textContent))
  $('.rh-mode').click(); await tick(25)
  ok('切近 12 周：12 列周柱 + 84 个日段', $$('.rh-wk').length === 12 && $$('.rh-wk .rh-seg').length === 84)
  ok('周柱带月份标签', $$('.rh-wk .rh-wn').length === 12 && $$('.rh-wk .rh-wn').some((s) => /月/.test(s.textContent)))
  const nums = $$('.rh-metric b').map((b) => Number(b.textContent))
  const recentFrom = Date.now() - 84 * 86400000
  const recentN = (w.__HLB.S.snap.blocks || []).filter((b) => Number(b.createdAt) >= recentFrom).length
  ok('近 12 周指标与快照数据一致（不再依赖演示样例月份）', nums[0] === recentN && (recentN ? nums[1] > 0 : nums[1] === 0) && nums[2] >= 0, `${nums.join('/')} · 近期块 ${recentN}`)
  ok('周柱空天用弱化段', $$('.rh-seg.rh-c0').length > 0)
  const wk = $$('.rh-wk')[8]
  wk.click(); await tick(30)
  ok('点周柱筛选整周并落到时间流', !!w.__HLB.S.dateRange && w.__HLB.S.dateRange.from === wk.getAttribute('data-wfrom') && /#\/timeline/.test(w.location.hash))
  ok('周柱选中态', !!$('.rh-wk.sel'))
  ok('筛选后显示筛选胶囊', !!$('.rh-hint') && /筛选/.test($('.rh-hint').textContent))
  w.__HLB.S.dateRange = null; w.__HLB.rebuildOrder(); w.__HLB.render(); await tick(20)
  $('.rh-mode').click(); await tick(20)
  ok('切回当月', $('.rail-heat').getAttribute('data-heatrange') === 'month')
  const firstDay = $('.rh-cell[data-day]')
  firstDay.click(); await tick(30)
  ok('点天柱筛选当天并落到时间流', !!w.__HLB.S.dateRange && w.__HLB.S.dateRange.from === firstDay.getAttribute('data-day') && /#\/timeline/.test(w.location.hash))
  w.__HLB.S.dateRange = null; w.__HLB.rebuildOrder(); w.__HLB.render(); await tick(20)

  head('六、样式纪律与运行期')
  ok('v2.7 区块存在且 0 !important', v27Clean.length > 3000 && !/!important/.test(v27Clean), `${v27Clean.length} 字符`)
  ok('v2.6 旧侧栏长提示/旧网格样式已被新卡覆盖（新 markup 不再输出 rh-sub）', !/rh-sub/.test($('.rail-heat').innerHTML))
  ok('移动端背景改随内容滚动', /@media \(max-width:720px\)\{[\s\S]*?body\{background-attachment:scroll\}/.test(v27Css))
  ok('标签树与标签池有快照级缓存', /tagPoolCache/.test(fs.readFileSync(path.join(HERE, 'src', 'app.js'), 'utf8')))
  ok('页面无未捕获错误', errors.length === 0, errors.slice(0, 3).join(' | '))

  out.push('', `—— 结果：${pass} 通过 / ${fail} 失败`)
  console.log(out.join('\n'))
  process.exit(fail ? 1 : 0)
})().catch((e) => {
  console.error('脚本异常：', e && e.stack || e)
  process.exit(1)
})