#!/usr/bin/env node
/**
 * v2_5_polish.cjs —— 高亮块 App v2.5 品质打磨验收（jsdom）
 * 验证：响应式顶栏分段 / 数据页「本期速览」洞察 / 喜欢与大纲页统计卡 + 可折叠备份说明 + 大纲进度条 /
 *       命令面板直达数据与喜欢与大纲、三档卡片直切 / v2.5 样式无 !important / 无运行时报错
 * 用法：node verify/v2_5_polish.cjs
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
w.URL.createObjectURL = () => 'blob:stub'
if (!w.URL.revokeObjectURL) w.URL.revokeObjectURL = () => { }
w.URL.revokeObjectURL = () => { }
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
function openCmdk() {
  d.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }))
}
function typeCmdk(q) {
  const inp = $('#cmdk-q')
  inp.value = q
  inp.dispatchEvent(new w.Event('input', { bubbles: true }))
  return inp
}
function enterCmdk(inp) {
  inp.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
}

;(async () => {
  await wait()
  await tick(30)
  const rawSnapText = fs.readFileSync(SNAP, 'utf8')
  w.__HLB.ingestText(rawSnapText, 'snapshot.json')
  await tick(40)

  head('一、响应式顶栏：分段 + 窄屏 CSS 兜底')
  ok('状态条拆成分段 .sb-seg', $$('.sb-seg').length >= 4, `${$$('.sb-seg').length} 段`)
  ok('块数 / 篇数段带两个数字', /333\s*块 \/ \d+\s*篇/.test($('.sb-seg.sb-count')?.textContent || ''), ($('.sb-seg.sb-count')?.textContent || '').trim())
  ok('桌面仍显示体积段', /MB|KB/.test($('.sb-seg.sb-size')?.textContent || ''), ($('.sb-seg.sb-size')?.textContent || '').trim())
  ok('仍保留日期与相对时间段', !!$('.sb-seg.sb-time') && !!$('.sb-seg.sb-rel'), `${$('.sb-seg.sb-time')?.textContent || ''} / ${$('.sb-seg.sb-rel')?.textContent || ''}`)
  const css = fs.readFileSync(path.join(HERE, 'redesign.css'), 'utf8')
  ok('演示数据段有窄屏顺序规则', /\.sb-info \.sb-demo\{order:3\}/.test(css))
  ok('窄屏媒体查询隐藏次要段', /@media \(max-width:520px\)\{[\s\S]*?\.sb-info \.sb-time[\s\S]*?\.sb-info \.sb-size/.test(css))
  ok('窄屏让块数/篇数排最前且不带前置点', /\.sb-info \.sb-count\{order:1\}/.test(css) && /\.sb-info \.sb-count::before\{display:none\}/.test(css))

  head('二、数据页「本期速览」洞察卡')
  await goHash('#/data')
  ok('存在 .dt-insights 速览区', !!$('.dt-insights'))
  ok('速览区三张等宽卡', $$('.dt-insights .dt-insight').length === 3, `${$$('.dt-insights .dt-insight').length} 张`)
  const insText = $('.dt-insights').textContent.replace(/\s+/g, ' ')
  ok('阅读进度：全库已读率 28%', /阅读进度/.test(insText) && /全库已读率 28%/.test(insText), insText.slice(0, 80))
  ok('阅读进度用小环规显示 28%', !!$('.dt-insight.dt-has-gauge .dt-gauge') && /28%/.test($('.dt-insight .dt-gauge')?.textContent || '') && !!$('.dt-gauge-val'))
  ok('摘录节奏：天数 + 连续 + 篇均', /天有落笔/.test(insText) && /最长连续/.test(insText) && /篇均/.test(insText))
  ok('偏好焦点：最爱主题 + 高产文档', /最爱主题「/.test(insText) && /高产《/.test(insText), insText.slice(-90))
  const themeBtn = $('.dt-insight-action[data-dt-theme]')
  ok('偏好焦点是直达时间流的按钮', !!themeBtn && /去时间流/.test(themeBtn.textContent))
  const topTheme = themeBtn && themeBtn.getAttribute('data-dt-theme')
  if (themeBtn) { themeBtn.click(); await tick(25) }
  ok('点偏好焦点 → 时间流并只筛该主题', /#\/timeline/.test(w.location.hash) && !!$('.filterbar') && /联邦|帝国|央地|欧盟|共和|历史/.test($('.filterbar')?.textContent || topTheme || ''), `hash=${w.location.hash}`)
  await goHash('#/data')
  const pressed = $('[data-dt-range="30"]')
  ok('范围按钮带 aria-pressed', pressed && pressed.getAttribute('aria-pressed') === 'false')
  pressed.click(); await tick(20)
  ok('切换范围后 aria-pressed 同步', $('[data-dt-range="30"]')?.getAttribute('aria-pressed') === 'true' && $('[data-dt-range="all"]')?.getAttribute('aria-pressed') === 'false')
  ok('切换范围后速览仍在', !!$('.dt-insights') && $$('.dt-insight').length === 3)

  head('三、喜欢与大纲页：统计卡 / 折叠说明 / 进度条')
  await goHash('#/library')
  ok('四格统计卡', $$('.lib-page .dt-prefs-chips .dt-prefchip').length === 4, `${$$('.lib-page .dt-prefs-chips .dt-prefchip').length} 格`)
  const chipText = $('.lib-page .dt-prefs-chips').textContent.replace(/\s+/g, ' ')
  ok('统计卡含喜欢文档 / 大纲收藏 / 已读大纲 / md 备份', /喜欢文档/.test(chipText) && /大纲收藏/.test(chipText) && /已读大纲/.test(chipText) && /md 备份/.test(chipText), chipText.slice(0, 100))
  ok('备份说明默认不铺小字、收进 i 详情按钮', !!$('[data-lb-backup-help]') && !$('.dt-prefs-help'))
  $('[data-lb-backup-help]').click(); await tick(20)
  const bkD = $('#drawer')
  ok('点开 i 抽屉保留 JSON 回导路径与备份状态', !!bkD && !bkD.hidden && /从 JSON 备份回导/.test(bkD.textContent) && /当前备份状态/.test(bkD.textContent))
  w.__HLB.closeDrawer(); await tick(10)
  ok('关闭 i 抽屉后回到列表', $('#drawer').hidden === true)
  ok('大纲条目带进度条', $$('.dt-ol').length > 0 && $$('.dt-ol-bar').length === $$('.dt-ol').length, `${$$('.dt-ol-bar').length} / ${$$('.dt-ol').length}`)
  ok('进度条宽度跟 progress 一致', $$('.dt-ol-bar').some((b) => /width:\s*60%/.test(b.querySelector('i')?.getAttribute('style') || '')))
  ok('移动端修复规则：备份说明不按 flex-basis 撑高', /\.lib-page \.dt-prefs-note\{flex:0 0 auto;width:100%\}/.test(css))
  ok('四格统计移动端转两列', /\.lib-page \.dt-prefs-chips\{grid-template-columns:repeat\(2,minmax\(0,1fr\)\)\}/.test(css))
  ok('备份说明按钮为真按钮', $('[data-dt-backup]')?.tagName === 'BUTTON')
  $('[data-lib-filter="unread"]').click(); await tick(20)
  ok('只看未读筛选仍生效', $('[data-lib-filter="unread"]')?.getAttribute('aria-pressed') === 'true' && $$('.dt-fav').length > 0)
  $('[data-lib-filter="all"]').click(); await tick(20)

  head('四、命令面板补全：数据 / 喜欢与大纲 / 三档卡片')
  openCmdk(); await tick(10)
  ok('Ctrl+K 打开面板', $('#cmdk').hidden === false)
  const allCmdText = $('#cmdk-list').textContent
  ok('命令含「去 数据」', /去 数据/.test(allCmdText))
  ok('命令含「去 喜欢与大纲」', /去 喜欢与大纲/.test(allCmdText))
  ok('命令含三档卡片直切', /卡片 · 极简/.test(allCmdText) && /卡片 · 精美/.test(allCmdText), '')
  const inp1 = typeCmdk('喜欢与大纲'); await tick(10)
  ok('输入「喜欢与大纲」过滤到一条', $$('#cmdk-list .cmdk-row').length === 1 && /喜欢与大纲/.test($('#cmdk-list').textContent), `${$$('#cmdk-list .cmdk-row').length} 条`)
  enterCmdk(inp1); await tick(35)
  ok('回车执行 → 喜欢与大纲页', /#\/library/.test(w.location.hash) && !!$('.lib-page'), w.location.hash)
  openCmdk(); await tick(10)
  const inp2 = typeCmdk('卡片 · 极简'); await tick(10)
  enterCmdk(inp2); await tick(40)
  ok('命令面板直切极简卡片生效', d.documentElement.getAttribute('data-cstyle') === 'list', d.documentElement.getAttribute('data-cstyle') || '')
  await goHash('#/settings')
  const cardBack = $('[data-cstyle-pick="card"]')
  if (cardBack) { cardBack.click(); await tick(20) }
  ok('恢复标准卡片', d.documentElement.getAttribute('data-cstyle') === 'card')

  head('五、样式纪律与运行期')
  const marker = css.indexOf('v2.5 · 品质打磨')
  const v25 = css.slice(css.lastIndexOf('/*', marker)).replace(/\/\*[\s\S]*?\*\//g, '')
  ok('v2.5 新增样式规则无 !important', !!v25 && !/!important/.test(v25))
  ok('v2.5 样式覆盖速览 / 折叠说明 / 大纲进度条 / 窄屏', ['.dt-insights', '.dt-prefs-help', '.dt-ol-bar', '@media (max-width:720px)'].every((k) => v25.includes(k)))
  ok('运行期无未捕获错误', errors.length === 0, errors.slice(0, 3).join(' | '))

  out.push('', `—— 结果：${pass} 通过 / ${fail} 失败`)
  console.log(out.join('\n'))
  process.exit(fail ? 1 : 0)
})().catch((e) => {
  console.error('脚本异常：', e && e.stack || e)
  process.exit(1)
})