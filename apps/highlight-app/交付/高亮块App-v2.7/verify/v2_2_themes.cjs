#!/usr/bin/env node
/**
 * v2_2_themes.cjs —— 高亮块 App v2.2 主题 / 卡片 / 筛选亮点验收（jsdom）
 * 验证：侧栏三色点快切主题、三主题材质令牌、设置页迷你预览、
 *       卡片主题/标签芯片按钮可点直接筛选、三档卡片芯片覆盖、无运行时报错
 * 用法：node verify/v2_2_themes.cjs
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
async function goHash(h) { w.location.hash = h; await tick(15) }
const css = fs.readFileSync(path.join(HERE, 'redesign.css'), 'utf8')

;(async () => {
  await wait()
  await tick(30)
  w.__HLB.ingestText(fs.readFileSync(SNAP, 'utf8'), 'snapshot.json')
  await tick(40)

  head('一、侧栏五主题快切：主题随时一键换肤')
  ok('侧栏有 5 个主题快切按钮', $$('[data-theme-quick]').length === 5, `${$$('[data-theme-quick]').length} 个`)
  ok('快切按钮覆盖 page/mist/night/glass/cream', ['page', 'mist', 'night', 'glass', 'cream'].every((k) => !!$(`[data-theme-quick="${k}"]`)))
  ok('侧栏显示当前主题名（初始纸页）', $('#th-theme-name') && $('#th-theme-name').textContent.trim() === '纸页')
  const pageBtn = $('[data-theme-quick="page"]')
  ok('当前主题按钮带 on 与 aria-pressed', pageBtn.classList.contains('on') && pageBtn.getAttribute('aria-pressed') === 'true')

  $('[data-theme-quick="mist"]').click(); await tick(20)
  ok('点雾岚色点 → data-theme=mist', d.documentElement.getAttribute('data-theme') === 'mist')
  ok('侧栏主题名同步为雾岚', $('#th-theme-name').textContent.trim() === '雾岚')
  ok('雾岚按钮选中、纸页取消', $('[data-theme-quick="mist"]').classList.contains('on') && !$('[data-theme-quick="page"]').classList.contains('on'))
  ok('存储同步保存 mist', w.localStorage.getItem('hlb:settings') && /"theme":"mist"/.test(w.localStorage.getItem('hlb:settings')))

  // 在设置页点快切，设置卡选中态也应同步刷新
  await goHash('#/settings')
  $('[data-theme-quick="night"]').click(); await tick(20)
  ok('设置页点墨夜色点 → 主题卡选中墨夜', !!$('.theme-card.on[data-theme-pick="night"]'))
  ok('墨夜 aria-pressed=true', $('[data-theme-quick="night"]').getAttribute('aria-pressed') === 'true')
  $('[data-theme-quick="page"]').click(); await tick(20)

  head('二、五主题材质与氛围令牌')
  ok('CSS 含侧栏快切样式', /\.tq-btn\{/.test(css) && /\.th-brand\{/.test(css))
  ok('五套主题均定义 --bg-art', (css.match(/--bg-art:/g) || []).length === 5, `${(css.match(/--bg-art:/g) || []).length} 处`)
  ok('五套主题均定义卡片顶部质感 --card-art', (css.match(/--card-art:/g) || []).length === 5)
  ok('五套主题均定义精美卡材质 --mcard-art', (css.match(/--mcard-art:/g) || []).length === 5)
  ok('body 使用主题氛围底图', /body\{[\s\S]*?background-image:var\(--bg-art\)/.test(css))
  ok('纸页精美卡有横格签名', /data-theme="page"\]\[data-cstyle="mag"\][\s\S]*?repeating-linear-gradient/.test(css))
  ok('墨夜精美卡有金线/渐变头签名', /data-theme="night"\]\[data-cstyle="mag"\][\s\S]*?linear-gradient/.test(css))
  ok('玻璃主题有壳层磨砂与清透流光', /html\[data-theme="glass"\][\s\S]*?backdrop-filter/.test(css) && /\.tc-glass\{/.test(css))
  ok('奶油主题有护眼奶油底与柔和拟态投影', /html\[data-theme="cream"\][\s\S]*?--sh-1:3px 3px 8px/.test(css) && /\.tc-cream\{/.test(css))

  head('三、设置页主题卡：迷你界面预览')
  ok('每张主题卡有 .tc-win 迷你界面', $$('.theme-card .tc-prev .tc-win').length === 5)
  ok('迷你界面含侧栏 + 正文 + 卡片 + 标签', $$('.theme-card .tc-side').length === 5 && $$('.theme-card .tc-body').length === 5 && $$('.theme-card .tc-card').length === 5 && $$('.theme-card .tc-tags').length === 5)
  ok('预览字标为「字」', $$('.theme-card .tc-card b').length === 5 && $$('.theme-card .tc-card b').every((b) => b.textContent === '字'))
  ok('五张预览各自绑定主题色板', ['.tc-page', '.tc-mist', '.tc-night', '.tc-glass', '.tc-cream'].every((k) => new RegExp(k.replace('.', '\\.') + '\\{').test(css)))

  head('四、卡片主题 / 标签芯片可直接筛选')
  await goHash('#/timeline')
  await tick(20)
  const themeChip = $('.card.kcard .kc-theme[data-cardtheme]')
  ok('标准卡主题芯片是按钮', !!themeChip && themeChip.tagName === 'BUTTON', themeChip ? themeChip.getAttribute('data-cardtheme') : '无')
  if (themeChip) {
    const themeName = themeChip.getAttribute('data-cardtheme')
    themeChip.click(); await tick(30)
    ok('点主题芯片 → 只看该主题', w.__HLB.S.themeFilter === themeName, w.__HLB.S.themeFilter)
    ok('点主题芯片 → 停在时间流而非块详情', /#\/timeline/.test(w.location.hash), w.location.hash)
    w.__HLB.S.themeFilter = ''
    w.__HLB.render(); await tick(20)
  }
  const tagChip = $('.card.kcard .kc-tags .tag[data-cardtag]')
  ok('标准卡标签芯片是按钮且带 data-cardtag', !!tagChip && tagChip.tagName === 'BUTTON', tagChip ? tagChip.getAttribute('data-cardtag') : '无')
  if (tagChip) {
    const tagName = tagChip.getAttribute('data-cardtag')
    tagChip.click(); await tick(30)
    ok('点标签芯片 → 只看该标签', w.__HLB.S.tagFilter === tagName && w.__HLB.S.tagsSel.size === 1, w.__HLB.S.tagFilter)
    ok('点标签芯片 → 停在时间流而非块详情', /#\/timeline/.test(w.location.hash), w.location.hash)
    w.__HLB.S.tagsSel.clear(); w.__HLB.S.tagFilter = ''; w.__HLB.S.dateRange = null
    w.__HLB.render(); await tick(20)
  }

  head('五、三档卡片芯片覆盖')
  await goHash('#/settings')
  $$('[data-cstyle-pick="list"]')[0].click(); await tick(15)
  await goHash('#/timeline'); await tick(20)
  const listTheme = $('.card .c-theme[data-cardtheme]')
  const listTag = $('.card .tag-btn[data-cardtag]')
  ok('极简档主题芯片为按钮', !!listTheme && listTheme.tagName === 'BUTTON')
  ok('极简档标签芯片为按钮', !!listTag && listTag.tagName === 'BUTTON')

  await goHash('#/settings')
  $$('[data-cstyle-pick="mag"]')[0].click(); await tick(15)
  await goHash('#/timeline'); await tick(20)
  const magTag = $('.card.mcard .mc-tags .tag-btn[data-cardtag]')
  ok('精美档标签芯片为按钮', !!magTag && magTag.tagName === 'BUTTON')
  const kickers = $$('.card.mcard .mc-kicker')
  ok('精美档主题 kicker 为可点筛选按钮', kickers.length > 0 && kickers.every((k) => k.tagName === 'BUTTON' && k.hasAttribute('data-cardtheme')), `${kickers.length} 个`)

  head('六、运行期无报错')
  ok('页面无未捕获错误', errors.length === 0, errors.slice(0, 3).join(' | '))

  out.push('', `—— 结果：${pass} 通过 / ${fail} 失败`)
  console.log(out.join('\n'))
  process.exit(fail ? 1 : 0)
})().catch((e) => {
  console.error('脚本异常：', e && e.stack || e)
  process.exit(1)
})