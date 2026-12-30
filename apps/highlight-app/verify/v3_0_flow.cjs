#!/usr/bin/env node
/**
 * v3_0_flow.cjs —— 高亮块 App v3.0 验收（jsdom）
 * 验证：文件流合并「按文档 / 按增量」、旧 #/incr 深链收敛、模式持久化；
 *       按文档就地展开 + 全局展开/收起（含筛选残留旧展开项的判定修复）；
 *       按增量年 / 月切换 + 日 → 文档两级（无面包屑）、切日只重绘右栏、文档展开就地插删、
 *       展开块只属于「当日 + 该文档」、增量树尊重当前筛选；
 *       列表 / 控件 CSS 0 !important、版本与 SW 同版、无运行时报错。
 * 用法：node verify/v3_0_flow.cjs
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
async function goHash(h) { w.location.hash = h; await tick(30) }
const css = fs.readFileSync(path.join(HERE, 'redesign.css'), 'utf8')
const appSrc = fs.readFileSync(path.join(HERE, 'src', 'app.js'), 'utf8')
const swSrc = fs.readFileSync(path.join(HERE, 'service-worker.js'), 'utf8')
const S = () => w.__HLB.S

;(async () => {
  await wait()
  await tick(30)
  w.__HLB.ingestText(fs.readFileSync(SNAP, 'utf8'), 'snapshot.json')
  await tick(40)

  head('一、单页入口与导航收敛')
  ok('不再存在独立「增量流」导航项', !/\{ key: 'incr', icon: 'incr', label: '增量流'/.test(appSrc) && !/if \(tab === 'incr'\) return renderIncr\(\)/.test(appSrc))
  ok('文件流导航描述已覆盖按文档 / 按增量', /key: 'files', icon: 'files', label: '文件流', desc: '按文档或按增量时间浏览/.test(appSrc))
  await goHash('#/files')
  ok('文件流页头有「按文档 / 按增量」分段切换', $$('.flow-segb').length === 2 && $('[data-flow-mode="doc"]').classList.contains('on'))
  ok('默认按文档：文件行已渲染', $$('.fileitem').length > 0, `${$$('.fileitem').length} 个文件`)
  ok('按文档保留排序条与全局展开按钮', !!$('.sortbar') && !!$('[data-globaltoggle="files"]') && $('[data-globaltoggle="files"]').textContent === '全部展开')

  head('二、按文档：就地展开 + 全局态判定修复')
  const firstItem = $('.fileitem')
  const firstPath = firstItem.getAttribute('data-path')
  const otherItem = $$('.fileitem')[1]
  const sortbar0 = $('.sortbar')
  const firstToggle = firstItem.querySelector('.fi-toggle')
  ok('折叠时 aria-expanded=false', firstToggle.getAttribute('aria-expanded') === 'false')
  firstToggle.click()
  await tick(20)
  ok('展开后就地出现 .fileblocks 与卡片', $$('.fileblocks').length === 1 && $('.fileblocks .card[data-block]'))
  ok('排序条与其它文件行未被重建', $('.sortbar') === sortbar0 && $$('.fileitem')[1] === otherItem)
  ok('展开按钮同步 open 与 aria-expanded', firstToggle.classList.contains('open') && firstToggle.getAttribute('aria-expanded') === 'true')
  firstItem.click()
  await tick(20)
  ok('点行收起同样就地移除', $$('.fileblocks').length === 0 && !firstToggle.classList.contains('open') && firstToggle.getAttribute('aria-expanded') === 'false')

  // 旧逻辑：Set.size >= 当前列表长度 就显示「全部收起」；残留旧展开项会导致误判
  const paths = $$('.fileitem').map((x) => x.getAttribute('data-path'))
  S().expandedFiles = new Set(['ghost-a.md', 'ghost-b.md'].concat(paths.slice(1)))
  S().expandedFiles.add(paths[0])
  // 构造 size 已接近列表长度、但当前列表并未全部展开的状态
  S().expandedFiles = new Set(paths.slice(0, Math.max(1, paths.length - 3)).map((p) => p))
  for (let i = 0; i < 10; i++) S().expandedFiles.add('ghost/' + i + '.md')
  w.__HLB.render()
  await tick(25)
  ok('残留旧展开项不再误判为「全部收起」', $('[data-globaltoggle="files"]').textContent === '全部展开', $('[data-globaltoggle="files"]').textContent)
  $('[data-globaltoggle="files"]').click()
  await tick(40)
  ok('点「全部展开」后当前列表每个文件都有展开段', paths.every((p) => S().expandedFiles.has(p)) && $$('.fileblocks').length === paths.length,
    `${$$('.fileblocks').length} / ${paths.length}`)
  ok('全部展开后按钮变「全部收起」', $('[data-globaltoggle="files"]').textContent === '全部收起')
  $('[data-globaltoggle="files"]').click()
  await tick(40)
  ok('点「全部收起」后当前列表全部移除展开段', paths.every((p) => !S().expandedFiles.has(p)) && $$('.fileblocks').length === 0)
  ok('全部收起后按钮回到「全部展开」', $('[data-globaltoggle="files"]').textContent === '全部展开')

  head('三、切换到按增量：年 / 月切换 + 日 → 文档两级（无面包屑）')
  $('[data-flow-mode="incr"]').click()
  await tick(35)
  ok('切模式写入 hash #/files?mode=incr', w.location.hash.indexOf('#/files?mode=incr') === 0, w.location.hash)
  ok('页面切到 .flow-incr 且状态同步', !!$('.flow-incr') && S().tab === 'files' && S().flowMode === 'incr')
  ok('模式已持久化到 localStorage', w.localStorage.getItem('hlb:flowMode') === 'incr')
  ok('不再渲染面包屑 / 旧逐层下钻项', !$('.crumbs') && !$('.incritem') && !$('.incrPath'))
  ok('年份切换有 2 个年份（2026 / 2025）', $$('[data-incr-year]').length === 2 && $('[data-incr-year="2026"]').classList.contains('on'))
  ok('月份切换固定 12 个月，仅当前月高亮', $$('[data-incr-month]').length === 12 && $$('[data-incr-month].on').length === 1 && $('[data-incr-month="2026-10"]').classList.contains('on'))
  ok('默认选中最新有新增的月份与日', S().incrYear === '2026' && S().incrMonth === '2026-10' && S().incrDay === '2026-10-18' && $$('.incr-day').length === 1)
  ok('右侧直接是当日文档（含块数 / 看全文）', $$('.incgroup').length > 0 && $('.incgroup .ig-n') && $('.incr-files-date').textContent.indexOf('10 月 18 日') >= 0)
  ok('空月份按钮禁用', $$('.incr-mbtn').filter((b) => b.disabled).length > 0)

  head('四、年 / 月切换与默认日回落')
  $('[data-incr-year="2025"]').click()
  await tick(30)
  ok('切到 2025 年自动落到该年最新月与最新日', S().incrYear === '2025' && S().incrMonth === '2025-12' && S().incrDay === '2025-12-29', `${S().incrMonth} / ${S().incrDay}`)
  ok('2025 年 12 月显示 11 个新增日', $$('.incr-day').length === 11, String($$('.incr-day').length))
  ok('右侧日期标题同步 12 月 29 日', $('.incr-files-date').textContent.indexOf('12 月 29 日') >= 0)
  ok('切年重渲染后焦点回到年份按钮', d.activeElement === $('[data-incr-year="2025"]'))
  $('[data-incr-year="2026"]').click()
  await tick(30)
  $('[data-incr-month="2026-09"]').click()
  await tick(30)
  ok('切到 2026-09 显示 16 个新增日并落到 09-25', S().incrMonth === '2026-09' && S().incrDay === '2026-09-25' && $$('.incr-day').length === 16, `${S().incrDay} / ${$$('.incr-day').length}`)
  ok('未选中月份不显示 old crumbs，右侧标题 9 月 25 日', !$('.crumbs') && $('.incr-files-date').textContent.indexOf('9 月 25 日') >= 0)
  const disabledM = $$('.incr-mbtn').filter((b) => b.disabled)[0]
  if (disabledM) {
    const beforeM = S().incrMonth
    disabledM.click()
    await tick(20)
    ok('点击禁用空月份不改变当前月', S().incrMonth === beforeM)
  }

  head('五、切日只重绘右栏；展开文档就地插删')
  const incrRoot0 = $('.flow-incr')
  const dayList0 = $('.incr-day-list')
  const day2 = $$('.incr-day')[1]
  const day2Key = day2.getAttribute('data-incr-day')
  day2.click()
  await tick(25)
  ok('切日后 .flow-incr / 日列表 DOM 未被重建', $('.flow-incr') === incrRoot0 && $('.incr-day-list') === dayList0)
  ok('切日后选中态与右侧标题同步', S().incrDay === day2Key && day2.classList.contains('on') && $('.incr-day.on') === day2 && $('.incr-files-date').textContent.indexOf(parseInt(day2Key.slice(8), 10) + ' 日') >= 0)
  const panel0 = $('[data-incr-panel]')
  const groups0 = $$('.incgroup')
  const g0 = groups0[0]
  const gOther = groups0[1]
  const g0Path = g0.getAttribute('data-path')
  const igBtn = g0.querySelector('[data-itoggle]')
  const key0 = igBtn.getAttribute('data-itoggle')
  igBtn.click()
  await tick(25)
  const box0 = panel0.querySelector('.incblocks')
  const cardIds = box0 ? Array.from(box0.querySelectorAll('.card[data-block]')).map((c) => c.getAttribute('data-block')) : []
  const expectedIds = S().snap.blocks.filter((b) => {
    const ms = b.createdAt > 0 ? b.createdAt : parseInt(String(b.id).split('-')[1], 10) * 1000
    const dt = new Date(ms)
    const dk = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`
    return b.filePath === g0Path && dk === day2Key
  }).map((b) => b.id)
  ok('展开文档只插入 .incblocks，面板 / 根节点不变', !!box0 && g0.nextElementSibling === box0 && $('[data-incr-panel]') === panel0 && $('.flow-incr') === incrRoot0)
  ok('展开出的卡片只属于「该日 + 该文档」', expectedIds.length > 0 && cardIds.length === expectedIds.length && cardIds.every((id) => expectedIds.indexOf(id) >= 0), `${cardIds.length} / ${expectedIds.length} · ${day2Key} · ${g0Path} · ${key0}`)
  ok('展开按钮同步 open / aria-expanded', igBtn.classList.contains('open') && igBtn.getAttribute('aria-expanded') === 'true' && S().expandedIncr.has(key0))
  if (gOther) ok('同屏其它文档行未被重建', $$('.incgroup')[1] === gOther)
  igBtn.click()
  await tick(20)
  ok('再次点击就地收起，其它 DOM 不变', !panel0.querySelector('.incblocks') && !S().expandedIncr.has(key0) && !igBtn.classList.contains('open') && igBtn.getAttribute('aria-expanded') === 'false')
  const gt0 = $('[data-globaltoggle="incr"]')
  const nGroups = $$('.incgroup').length
  gt0.click()
  await tick(35)
  ok('当日「全部展开」展开全部文档', $$('.incblocks').length === nGroups && gt0.textContent === '全部收起' && $('.flow-incr') === incrRoot0)
  gt0.click()
  await tick(35)
  ok('当日「全部收起」收起全部文档', $$('.incblocks').length === 0 && gt0.textContent === '全部展开')

  head('六、增量树尊重当前筛选（旧逻辑会与筛选结果对不上）')
  const theme = (S().snap.blocks.find((b) => b.theme) || {}).theme
  S().themeFilter = theme
  w.__HLB.rebuildOrder()
  w.__HLB.render()
  await tick(35)
  const fb = w.__HLB.filteredBlocks()
  const tree = w.HL.views.buildIncremental(fb)
  const yNode = tree.find((y) => y.year === S().incrYear)
  const mNode = yNode && yNode.months.find((m) => m.month === S().incrMonth)
  const summaryM = /共\s*(\d+)\s*块/.exec($('.incr-summary').textContent)
  ok('主题筛选后增量月汇总 = filteredBlocks 口径', !!mNode && !!summaryM && Number(summaryM[1]) === mNode.count, `${summaryM && summaryM[1]} / ${mNode && mNode.count}`)
  ok('主题筛选后日列表天数 = filteredBlocks 口径', $$('.incr-day').length === (mNode ? mNode.days.length : 0), `${$$('.incr-day').length} / ${mNode ? mNode.days.length : 0}`)
  const daySum = $$('.incr-day .id-n').reduce((n, el) => n + parseInt(el.textContent, 10), 0)
  ok('主题筛选后日块数之和 = 该月总块数', daySum === (mNode ? mNode.count : -1), `${daySum} / ${mNode && mNode.count}`)
  S().themeFilter = ''
  w.__HLB.rebuildOrder()
  w.__HLB.render()
  await tick(30)

  head('七、旧深链收敛、模式持久化与切回按文档')
  await goHash('#/incr')
  ok('旧 #/incr 自动进入统一文件流的按增量模式', !!$('.flow-incr') && S().tab === 'files' && S().flowMode === 'incr' && !$('.crumbs'))
  await goHash('#/files')
  ok('无 mode 参数时沿用上次保存的增量模式', !!$('.flow-incr') && S().flowMode === 'incr')
  $('[data-flow-mode="doc"]').click()
  await tick(35)
  ok('点「按文档」切回文档列表并写回 hash', !!$('.flow-doc') && $('[data-flow-mode="doc"]').classList.contains('on') && w.location.hash.indexOf('mode=doc') > 0 && S().flowMode === 'doc')
  ok('切回按文档后列表仍可用', $$('.fileitem').length > 0 && !!$('.sortbar'))
  await goHash('#/files?mode=incr')
  ok('深链 #/files?mode=incr 直达按增量', !!$('.flow-incr') && S().flowMode === 'incr')

  head('八、样式纪律 / 版本 / 运行期')
  const v3pos = css.indexOf('v3.0 文件流：按文档 / 按增量统一页')
  const v3css = v3pos >= 0 ? css.slice(v3pos) : ''
  ok('v3.0 样式区块存在且 0 !important', v3css.length > 2500 && !/!important/.test(v3css), `${v3css.length} 字符`)
  ok('v3.0 样式覆盖分段切换 / 年 / 月 / 日列表 / 文档行 / 移动端适配', [
    '.flow-head', '.flow-seg', '.incr-ybtn', '.incr-months', '.incr-day-list', '.incr-day', '.incr-layout',
    '.incr-files-date', '.flow-doc .fileitem', '.flow-incr .incgroup', '@media (max-width:860px)',
  ].every((k) => v3css.includes(k)))
  ok('v3.0 样式不含面包屑规则', !/\.crumbs\{/.test(v3css))
  const v3sw = /const SW_VER = '(v\d+\.\d+)'/.exec(appSrc)
  const v3ca = /const CACHE = 'hlb-shell-(v\d+\.\d+)'/.exec(swSrc)
  ok('版本为语义化正式版（≥v1.0）且 SW 缓存同版本', !!v3sw && !!v3ca && require('./version.cjs').isAtLeast(v3sw[1], 'v1.0') && v3sw[1] === v3ca[1],
    `${v3sw && v3sw[1]} / ${v3ca && v3ca[1]}`)
  ok('store 暴露 flowMode 持久化接口', typeof w.__HLB.store.saveFlowMode === 'function' && typeof w.__HLB.store.loadFlowMode === 'function')
  ok('页面无未捕获错误', errors.length === 0, errors.slice(0, 3).join(' | '))

  out.push('', `—— 结果：${pass} 通过 / ${fail} 失败`)
  console.log(out.join('\n'))
  process.exit(fail ? 1 : 0)
})().catch((e) => {
  console.error('脚本异常：', e && e.stack || e)
  process.exit(1)
})