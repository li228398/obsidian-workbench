#!/usr/bin/env node
/**
 * v29.cjs —— 主题与卡片样式系统回归（jsdom）
 *
 * 主题收敛为五套完整气质后重写断言口径：
 *   ① 纸页 page / 日报 news / 墨夜 night / 玻璃 glass / 奶油 cream：名称、描述、预览块、CSS 规则
 *   ② 点选切换 data-theme / data-mode（仅墨夜深色）/ theme-color 同步 / 持久化
 *   ③ 侧栏快速换肤 [data-theme-quick]
 *   ④ 旧主题键别名迁移（anime/ink/forest/paper/season…）与未知键回落到纸页并回写清理
 *   ⑤ 旧「主题管理/自定义强调色」下线后不复活、不污染内联 --accent
 *   ⑥ 三档卡片样式（极简 list / 标准 card / 精美 mag）设置卡、时间流 DOM、顶栏循环按钮
 *   ⑦ 无障碍开关与运行期卫生
 *
 * 用法：node verify/v29.cjs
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

const css = ['styles.css', 'redesign.css', 'usage-pages.css', 'library-hub.css']
  .map((f) => fs.readFileSync(path.join(HERE, f), 'utf8')).join('\n')
const htmlRaw = fs.readFileSync(path.join(HERE, 'highlight-app.html'), 'utf8')

let html = htmlRaw
html = html.replace(/<script src="(src\/[^"]+)"[^>]*><\/script>/g, (_, p) =>
  `<script>\n${fs.readFileSync(path.join(HERE, p), 'utf8')}\n</script>`)
html = html.replace(/<script>\s*if \('serviceWorker'[\s\S]*?<\/script>/, '')

const errors = []
const dom = new JSDOM(html, {
  url: 'https://hlb.test/?nodemo=1',
  runScripts: 'dangerously',
  pretendToBeVisual: true,
  beforeParse(w) {
    w.Element.prototype.scrollIntoView = function () {}
    w.scrollTo = function () {}
    w.HTMLElement.prototype.scrollTo = function () {}
    if (!w.URL.createObjectURL) w.URL.createObjectURL = () => 'blob:stub'
    if (!w.URL.revokeObjectURL) w.URL.revokeObjectURL = () => {}
  },
})
const w = dom.window
const d = w.document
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
const goHash = async (h) => { w.location.hash = h; await tick(40) }

;(async () => {
  await wait()
  await tick(30)
  const store = w.HL.store

  head('一、五套主题清单、描述与缩略预览')
  await goHash('#/settings')
  await tick(40)
  const expectThemes = [
    ['page', '纸页', /暖纸|宋体/],
    ['news', '日报', /报刊|中性灰/],
    ['night', '墨夜', /暖金|深底/],
    ['glass', '玻璃', /磨砂|玻璃|流光/],
    ['cream', '奶油', /奶油|护眼|森/],
  ]
  const keys = $$('[data-theme-pick]').map((b) => b.getAttribute('data-theme-pick'))
  ok('设置页恰好列出 5 套主题且顺序固定', keys.join(',') === 'page,news,night,glass,cream', keys.join(','))
  for (const [k, name, descRe] of expectThemes) {
    const card = $(`[data-theme-pick="${k}"]`)
    const txt = card ? card.textContent.replace(/\s+/g, ' ') : ''
    ok(`主题卡 ${name}：名称与描述齐全`, !!card && txt.includes(name) && descRe.test(txt), txt.slice(0, 60))
    ok(`主题卡 ${name}：带 .tc-prev 缩略预览`, !!card && !!card.querySelector('.tc-prev'))
    ok(`主题卡 ${name}：CSS 有 html[data-theme="${k}"] 规则`, new RegExp(`html\\[data-theme="${k}"\\]`).test(css))
  }

  head('二、点选五套主题：data-theme / data-mode / theme-color / 持久化同步')
  const themeColor = { page: '#E9E5DB', news: '#D4D4D1', night: '#17191B', glass: '#E3ECFA', cream: '#ECEAE0' }
  for (const [k, name] of expectThemes.map((x) => [x[0], x[1]])) {
    $(`[data-theme-pick="${k}"]`).click()
    await tick(30)
    const htmlEl = d.documentElement
    const meta = (d.querySelector('meta[name="theme-color"]') || {}).content
    ok(`点选「${name}」主题生效且持久化`, htmlEl.getAttribute('data-theme') === k && store.loadSettings().theme === k)
    ok(`「${name}」深浅模式正确（仅墨夜深底）`, htmlEl.getAttribute('data-mode') === (k === 'night' ? 'dark' : 'light'), htmlEl.getAttribute('data-mode'))
    ok(`「${name}」浏览器 theme-color 同步`, meta === themeColor[k], String(meta))
    ok(`「${name}」选中态唯一且落对卡`, $$('.theme-card.on').length === 1 && $('.theme-card.on').getAttribute('data-theme-pick') === k)
  }
  $(`[data-theme-pick="page"]`).click()
  await tick(30)

  head('三、侧栏快速换肤 [data-theme-quick]')
  const quicks = $$('[data-theme-quick]')
  ok('侧栏有快速换肤按钮', quicks.length >= 3, `${quicks.length} 个`)
  if (quicks.length) {
    const qn = $('[data-theme-quick="night"]')
    ok('侧栏有墨夜快切按钮', !!qn)
    if (qn) {
      qn.click()
      await tick(30)
      ok('侧栏快切墨夜生效', d.documentElement.getAttribute('data-theme') === 'night' && store.loadSettings().theme === 'night')
      const nm = $('#th-theme-name')
      if (nm) ok('侧栏主题名同步显示「墨夜」', nm.textContent.trim() === '墨夜', nm.textContent.trim())
    }
    const qp = $('[data-theme-quick="page"]')
    if (qp) { qp.click(); await tick(30) }
  }

  head('四、旧主题键迁移与未知键回落（不丢老用户、不落回失效 CSS）')
  const aliasCases = [
    ['anime', 'news'], ['newspaper', 'news'], ['season', 'news'],
    ['ink', 'night'], ['dark', 'night'], ['forest', 'cream'], ['paper', 'page'],
    ['totally-unknown-theme', 'page'],
  ]
  for (const [oldK, newK] of aliasCases) {
    store.saveSettings({ theme: oldK })
    w.__HLB.applySettings()
    ok(`旧键 ${oldK} → ${newK} 并回写设置`, d.documentElement.getAttribute('data-theme') === newK && store.loadSettings().theme === newK)
  }

  head('五、旧主题管理 / 自定义强调色下线后不复活、不串色')
  store.saveSettings({ theme: 'page', themeManage: true, themeHidden: ['news', 'glass'], themeAccent: { page: '#B4553A' }, themeOrder: ['cream'] })
  d.documentElement.style.setProperty('--accent', '#B4553A')
  w.__HLB.applySettings()
  ok('旧自定义强调色内联覆盖被清除', d.documentElement.style.getPropertyValue('--accent').trim() === '')
  await goHash('#/settings')
  await tick(40)
  w.__HLB.render()
  await tick(40)
  ok('旧主题管理排序/隐藏面板不复活', $$('.tm-row').length === 0 && $$('[data-tm-hide]').length === 0)
  ok('旧隐藏配置不影响五套主题全部可选', $$('[data-theme-pick]').length === 5)
  store.saveSettings({ themeManage: false, themeHidden: [], themeAccent: {}, themeOrder: [] })
  w.__HLB.applySettings()

  head('六、三档卡片样式（极简 / 标准 / 精美）与时间流渲染')
  await goHash('#/settings')
  await tick(40)
  ok('三档样式按钮齐全', $$('[data-cstyle-pick]').map((b) => b.getAttribute('data-cstyle-pick')).join(',') === 'list,card,mag')
  ok('三档缩略预览结构各自正确', $$('.cs-prev').length === 3 && !!$('.cs-prev-list .p-theme') && !!$('.cs-prev-card .p-title') && !!$('.cs-prev-mag .p-band') && !!$('.cs-prev-mag .p-paper'))

  w.__HLB.ingestText(fs.readFileSync(SNAP, 'utf8'), 'snapshot.json')
  await tick(60)
  for (const cs of ['list', 'card', 'mag']) {
    await goHash('#/settings')
    $(`[data-cstyle-pick="${cs}"]`).click()
    await tick(30)
    ok(`点选 ${cs} 写入 html[data-cstyle] 与设置`, d.documentElement.getAttribute('data-cstyle') === cs && store.loadSettings().cardStyle === cs)
    await goHash('#/timeline')
    const total = w.__HLB.S.snap.blocks.length
    ok(`时间流 ${cs} 样式渲染满 ${total} 张对应卡 DOM`,
      total > 0 && (cs === 'card' ? $$('.card.kcard').length === total : cs === 'mag' ? $$('.card.mcard').length === total : ($$('.card').length === total && $$('.kcard').length === 0)),
      `card=${$$('.card').length} kcard=${$$('.kcard').length} mcard=${$$('.mcard').length}`)
  }

  store.saveSettings({ cardStyle: 'list' })
  w.__HLB.applySettings()
  await goHash('#/timeline')
  await tick(30)
  const seq = []
  for (let i = 0; i < 3; i++) { $('#btn-cstyle').click(); await tick(30); seq.push(d.documentElement.getAttribute('data-cstyle')) }
  ok('顶栏样式按钮按 list→card→mag→list 循环', seq.join(',') === 'card,mag,list', seq.join(','))

  head('七、无障碍开关与运行期卫生')
  await goHash('#/settings')
  const acBtn = $('[data-a11y-pick="a11yContrast"]')
  ok('设置页有高对比开关', !!acBtn)
  if (acBtn) {
    acBtn.click(); await tick(30)
    ok('开启高对比后 html[data-a11y] 含 contrast 且持久化', (d.documentElement.getAttribute('data-a11y') || '').includes('contrast') && store.loadSettings().a11yContrast === true)
    $('[data-a11y-pick="a11yContrast"]').click(); await tick(30)
    ok('再点关闭高对比并清理属性', !(d.documentElement.getAttribute('data-a11y') || '').includes('contrast'))
  }
  const { readVersion, isAtLeast } = require('./version.cjs')
  const { ver, cache } = readVersion(HERE)
  ok('SW_VER 与 SW 缓存版本一致且不低于 v1.0', ver === cache && isAtLeast(ver, 'v1.0'), `${ver} / ${cache}`)
  ok('全程无未捕获错误与 console.error', errors.length === 0, errors.slice(0, 3).join(' | '))

  console.log(out.join('\n'))
  console.log(`\n—— 结果：**${pass} 通过 / ${fail} 失败**`)
  process.exit(fail ? 1 : 0)
})().catch((e) => { console.error('异常:', e); process.exit(1) })
