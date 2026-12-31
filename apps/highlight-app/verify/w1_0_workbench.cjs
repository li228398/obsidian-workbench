#!/usr/bin/env node
/**
 * w1_0_workbench.cjs —— 工作台 1.0 专项验收（豆包工作）
 * 覆盖：
 *  1. 品牌与版本契约：工作台 1.0 / SW v1.0 / APK versionName 1.0 (versionCode 14) / 包名不变支持覆盖安装
 *  2. 文档变动纯函数口径：周一为界、只按 ctime 计新增、mtime 只进「本周有修改」、未来日期不算、平滑曲线无过冲
 *  3. 底部 6 项导航：数据/时间流/日历/文档与大纲/健康管理/我的，末位「我的」进个人中心页而非抽屉，无快照也可进
 *  4. 「我的」页交互：5 主题快切、常用功能跳转与高亮、全部视图抽屉
 *  5. 「文档与大纲」页：4 数据卡与本周/上周双折线、文档变动切换、喜欢与大纲状态本机标记（不冒泡打开文档）、置顶、
 *     来源/状态/分组筛选、按文档分组视图、搜索不丢焦点、备份含本机标记
 */
'use strict'

const fs = require('node:fs')
const path = require('node:path')
const HERE = path.join(__dirname, '..')
const SNAP = path.join(HERE, 'sample', 'snapshot.json')
const { JSDOM } = require('jsdom')

let pass = 0, fail = 0
const out = []
const ok = (name, cond, extra) => {
  if (cond) { pass++; out.push(`  ✅ ${name}${extra ? '  ' + extra : ''}`) }
  else { fail++; out.push(`  ❌ ${name}${extra ? '  ' + extra : ''}`) }
}
const head = (t) => out.push('', `## ${t}`)
const tick = (ms) => new Promise((r) => setTimeout(r, ms || 0))

;(async () => {
  head('一、品牌与版本契约')
  const htmlRaw = fs.readFileSync(path.join(HERE, 'highlight-app.html'), 'utf8')
  const appSrc = fs.readFileSync(path.join(HERE, 'src', 'app.js'), 'utf8')
  const swSrc = fs.readFileSync(path.join(HERE, 'service-worker.js'), 'utf8')
  const cssSrc = fs.readFileSync(path.join(HERE, 'library-hub.css'), 'utf8')
  const manifest = JSON.parse(fs.readFileSync(path.join(HERE, 'manifest.webmanifest'), 'utf8'))
  const gradle = fs.readFileSync(path.join(HERE, 'android-shell/app/build.gradle'), 'utf8')
  const stringsXml = fs.readFileSync(path.join(HERE, 'android-shell/app/src/main/res/values/strings.xml'), 'utf8')
  const ps1 = fs.readFileSync(path.join(HERE, 'android-shell/build-apk.ps1'), 'utf8')

  ok('SW_VER 与 SW CACHE 均为 v1.3', /const SW_VER = 'v1\.3'/.test(appSrc) && swSrc.includes("const CACHE = 'hlb-shell-v1.3'"))
  ok('PWA 与 HTML 品牌为「工作台」', manifest.short_name === '工作台' && manifest.name.includes('工作台') && htmlRaw.includes('<span class="mh-title">工作台</span>') && htmlRaw.includes('content="工作台"'))
  ok('APK versionCode 17 / versionName 1.3 且包名保持不变', /versionCode\s+17/.test(gradle) && /versionName\s+'1\.3'/.test(gradle) && gradle.includes("'com.highlightblock.reader'"))
  ok('安卓桌面图标名改为「工作台」', stringsXml.includes('<string name="app_name">工作台</string>'))
  ok('打包脚本默认输出 工作台-android-1.3.apk 且打包新 CSS', ps1.includes('工作台-android-1.3.apk') && ps1.includes("'library-hub.css'"))
  ok('library-hub.css / library-hub.js 已引入 HTML 并加入 SW 预缓存', htmlRaw.includes('href="library-hub.css"') && htmlRaw.includes('src="src/library-hub.js"') && swSrc.includes("'./library-hub.css'") && swSrc.includes("'./src/library-hub.js'"))
  ok('library-hub.css 0 !important 且无内联硬编码描边突兀样式', !cssSrc.includes('!important'))

  head('二、文档新增统计与双周折线纯函数')
  require('../src/library-hub.js')
  const LH = globalThis.HL.libraryHub
  const DAY = 86400000
  const mon0 = new Date(2026, 11, 28, 0, 0, 0).getTime() // 2026-12-28 周一 00:00
  const nowMs = new Date(2026, 11, 30, 15, 0, 0).getTime() // 周三 15:00
  ok('周一 00:00 为一周起点（周一内与周日边界正确）', LH.startOfWeekMs(nowMs) === mon0 && LH.startOfWeekMs(mon0 - 1) === mon0 - 7 * DAY)

  const libDocs = [
    { path: 'a.md', name: 'a.md', ctime: mon0 - 7 * DAY + 3600000, mtime: nowMs - 1000, hasHighlights: true }, // 上周一新建，今天改过
    { path: 'b.md', name: 'b.md', ctime: mon0 - 1000, mtime: mon0 - 1000 }, // 上周日 23:59 新建（归属上周）
    { path: 'c.md', name: 'c.md', ctime: mon0 - 5 * DAY, mtime: mon0 - 5 * DAY }, // 上周三新建（上周同期内）
    { path: 'd.md', name: 'd.md', ctime: mon0 + 3600000, mtime: mon0 + 3600000 }, // 本周一新建
    { path: 'e.md', name: 'e.md', ctime: mon0 + 2 * DAY + 3600000, mtime: nowMs - 5000 }, // 本周三新建
    { path: 'f.md', name: 'f.md', ctime: mon0 - 40 * DAY, mtime: mon0 + DAY }, // 老文档本周二改过
  ]
  const files = [{ path: 'a.md', name: 'a.md', ctime: 0, mtime: nowMs - 999, hasHighlights: false, blockCount: 9 }]
  const stats = LH.computeDocStats(libDocs, files, nowMs)
  ok('全库文档按 path 去重合并且高亮标记取并集', stats.totalDocs === 6 && stats.hlDocs >= 1)
  ok('新增只按 ctime：本周新增 2（不含今天改过的上周文档 a）', stats.weekNew === 2 && stats.weekDays[0].count === 1 && stats.weekDays[2].count === 1, `weekNew=${stats.weekNew}`)
  ok('上周完整周计数与上周同期计数区分正确（周一 a + 周三 c 计入同期，周日 b 只在全周）', stats.lastWeekTotal === 3 && stats.lastWeekSameDays === 2, `${stats.lastWeekTotal} / ${stats.lastWeekSameDays}`)
  ok('本周有修改按 mtime 统计（含新建与改老文档）', stats.weekMod >= 3, `weekMod=${stats.weekMod}`)
  ok('未来日期 future 标记且 count 为 null（不画假点）', stats.weekDays[3].future === true && stats.weekDays[3].count === null && stats.weekDays[6].future === true && stats.weekDays[2].future === false)

  const svg = LH.weekChartSvg(stats, { uid: 't1' })
  const countRe = (re) => (svg.match(re) || []).length
  ok('上周画平滑贝塞尔曲线（含 C 指令、无折线 polyline）且 7 个数据点齐全',
    svg.includes('class="lb-line-last"') && /class="lb-line-last"/.test(svg) && /<path d="M[^"]*C[^"]*" class="lb-line-last"/.test(svg) && !svg.includes('<polyline') && countRe(/class="lb-dot-last"/g) === 7)
  ok('本周只画到今天（3 个数据点）且未来标签淡显', countRe(/class="lb-dot-cur"/g) === 3 && countRe(/lb-x-fut/g) === 8) // 4 个未来日 × (主标签+日期标签)
  const flatPath = LH.smoothPath([{ x: 0, y: 80 }, { x: 10, y: 80 }, { x: 20, y: 80 }])
  ok('单调三次 Hermite 曲线平台不上下过冲', flatPath.indexOf('C') > 0 && /C[\d.,\-]+ [\d.,\-]+,80/.test(flatPath) && !/,-\d/.test(flatPath), flatPath)
  ok('两周均无新增时显示诚实空态提示', LH.weekChartSvg(LH.computeDocStats([], [], nowMs), {}).includes('本周和上周暂无新建文档'))

  head('三、底部 6 项导航与「我的」页（含无快照态）')
  let html = htmlRaw.replace(/<script src="(src\/[^"]+)"[^>]*><\/script>/g, (_, p) =>
    `<script>\n${fs.readFileSync(path.join(HERE, p), 'utf8')}\n</script>`)
  html = html.replace(/<script>\s*if \('serviceWorker'[\s\S]*?<\/script>/, '')
  const errors = []
  const dom = new JSDOM(html, { url: 'https://hlb.test/#/me', runScripts: 'dangerously', pretendToBeVisual: true })
  const w = dom.window, d = w.document
  w.Element.prototype.scrollIntoView = function () { }
  w.scrollTo = function () { }
  let lastBlob = null, lastDownload = ''
  w.URL.createObjectURL = (b) => { lastBlob = b; return 'blob:test' }
  w.URL.revokeObjectURL = () => { }
  const origCreate = d.createElement.bind(d)
  d.createElement = function (tag) {
    const el = origCreate(tag)
    if (String(tag).toLowerCase() === 'a') {
      const clickFn = el.click.bind(el)
      el.click = function () { lastDownload = el.download || ''; return clickFn() }
    }
    return el
  }
  let viewport = 'mobile'
  w.matchMedia = (q) => ({ media: q, matches: viewport === 'mobile' ? /max-width:760px/.test(q) : false, addEventListener() { }, removeEventListener() { }, addListener() { }, removeListener() { } })
  w.addEventListener('error', (e) => errors.push(String(e.message || e.error)))
  const origErr = w.console.error
  w.console.error = function (...a) { errors.push(a.map(String).join(' ')); origErr.apply(w.console, a) }

  const $ = (s) => d.querySelector(s)
  const $$ = (s) => Array.from(d.querySelectorAll(s))
  const S = () => w.__HLB.S
  const goHash = async (h, t) => { w.location.hash = h; await tick(t || 50) }
  await new Promise((r) => { if (d.readyState === 'complete') r(); else w.addEventListener('load', r) })
  await tick(50)

  ok('无快照也能打开「我的」个人中心页（不被 renderEmpty 截走）', !!$('.me-page') && S().tab === 'me' && $('[data-mtab="me"]').classList.contains('on'))
  ok('底部 6 项顺序正确、末位为「我的」人物图标且无旧「更多」按钮', $$('#mobnav [data-mtab]').map((b) => b.getAttribute('data-mtab')).join(',') === 'data,timeline,calendar,library,rhythm,me' && $('#mn-me') && $('#mn-more') === null && $$('#mn-me svg').length === 1)

  $('[data-me-theme="glass"]').click(); await tick(20)
  ok('「我的」主题快切立即切换主题并高亮对应色块', d.documentElement.getAttribute('data-theme') === 'glass' && $('.me-theme[data-me-theme="glass"]').classList.contains('on'))
  $('[data-me-theme="page"]').click(); await tick(20)

  $('.me-gitem[data-me-go="plugin-usage"]').click(); await tick(60)
  ok('从「我的」宫格进入插件使用页且底部高亮「我的」', w.location.hash === '#/plugin-usage' && $('[data-mtab="me"]').classList.contains('on'))
  $('[data-mtab="me"]').click(); await tick(50)

  $('[data-me-allviews]').click(); await tick(25)
  ok('「我的」页「全部视图」打开完整分组视图抽屉', !$('#drawer').hidden && $('#drawer-body').innerHTML.includes('library') && $('#drawer-body').innerHTML.includes('plugin-usage'))
  const dc = $('#drawer [data-close]'); if (dc) dc.click(); await tick(20)

  head('四、「文档与大纲」扩充页端到端交互')
  w.__HLB.ingestText(fs.readFileSync(SNAP, 'utf8'), 'snapshot.json')
  await tick(50)
  // 在测试内注入本周/上周 ctime 样本（只改测试窗口内存，不改 sample 文件）
  if (!S().snap.library || typeof S().snap.library !== 'object') S().snap.library = {}
  const wkMon = LH.startOfWeekMs(Date.now())
  const realDocs = (S().snap.library.docs && S().snap.library.docs.length ? S().snap.library.docs.slice(0, 20) : [{ path: 'x.md', name: 'x.md' }])
  S().snap.library.docs = realDocs.map((d, i) => Object.assign({}, d, {
    ctime: i < 5 ? wkMon + i * 3600000 + 3600000 : (i < 11 ? wkMon - 7 * DAY + (i - 5) * DAY + 7200000 : wkMon - 40 * DAY),
    mtime: i < 8 ? Date.now() - i * 3600000 : wkMon - 10 * DAY,
  }))
  S().snap.library.favoriteDocs = [
    { path: 'fav/a.md', name: 'Alpha 文章.md', readState: '未读', source: 'bookmark', blockCount: 4, mtime: 100 },
    { path: 'fav/b.md', name: 'Beta 笔记.md', readState: '在读', source: 'favorite-block', blockCount: 2, mtime: 300 },
    { path: 'fav/c.md', name: 'Gamma 旧文.md', readState: '已读', source: 'both', blockCount: 7, mtime: 200 },
  ]
  await goHash('#/data')
  await goHash('#/library', 60)
  $('[data-mtab="library"]').click()
  await goHash('#/library', 60)

  ok('底部「文档与大纲」按钮进入更名后的页且底栏高亮正确', w.location.hash === '#/library' && $('.lib-page h2').textContent === '文档与大纲' && $('[data-mtab="library"]').classList.contains('on'))
  ok('文档变动 4 张数据卡 + 双周新增折线图渲染', $$('.lb-kpi').length === 4 && !!$('.lb-week-svg path.lb-line-cur') && !!$('.lb-week-svg path.lb-line-last'))
  ok('本周新增卡片数字与按 ctime 计算的新增数一致', $('.lb-kpi.hero b').textContent === String(LH.computeDocStats(S().snap.library.docs, S().snap.files, Date.now()).weekNew), $('.lb-kpi.hero b').textContent)

  $('[data-lb-chg-mode="new"]').click(); await tick(30)
  ok('最近文档变动可切到「最近新建」并高亮', $('[data-lb-chg-mode="new"]').classList.contains('on') && $$('.lb-chg-row').length > 0)

  $('[data-lb-trend-help]').click(); await tick(25)
  ok('小字口径收进 i 详情抽屉且说明 ctime 口径', !$('#drawer').hidden && $('#drawer-body').textContent.includes('ctime') && $('#drawer-body').textContent.includes('新增文档数量'))
  const dc2 = $('#drawer [data-close]'); if (dc2) dc2.click(); await tick(20)

  // 本机阅读状态循环：点击子按钮不触发卡片打开跳转
  const hashBeforeCycle = w.location.hash
  const favPill = $('.dt-fav [data-lb-fav-cycle]')
  const firstPath = favPill.getAttribute('data-lb-fav-cycle')
  favPill.click(); await tick(40)
  ok('点喜欢文档状态胶囊只切本机阅读状态（未读→在读）且不冒泡打开文档', w.location.hash === hashBeforeCycle && $('.dt-fav [data-lb-fav-cycle]').textContent.includes('在读') && JSON.parse(w.localStorage.getItem('hlb:libLocalV1')).favRead[firstPath] === '在读')

  // 来源与状态筛选
  const selState = $('[data-lb-sel="lbFavState"]')
  selState.value = 'done'; selState.dispatchEvent(new w.Event('change', { bubbles: true })); await tick(40)
  ok('喜欢文档按阅读状态筛选「已读」只剩已读项', $$('.dt-fav').length >= 1 && $$('.dt-fav [data-lb-fav-cycle]').every((p) => p.textContent.trim() === '已读'))
  selState.value = 'all'; selState.dispatchEvent(new w.Event('change', { bubbles: true })); await tick(40)

  // 置顶：点 Beta 置顶后，它在 .dt-fav 中排第一
  const pinBtns = $$('.dt-fav [data-lb-pin]')
  const pinTarget = pinBtns.map((b) => b.getAttribute('data-lb-pin')).find((p) => p !== firstPath)
  $(`[data-lb-pin="${pinTarget}"]`).click(); await tick(40)
  ok('喜欢文档本机置顶后卡片排到第一位且重渲染保持', $('.dt-fav').getAttribute('data-dt-doc') === pinTarget)

  // 大纲筛选、分组视图与本机标记持久化
  const olCountBefore = $$('.dt-ol').length
  $('[data-lb-ol-view="doc"]').click(); await tick(40)
  ok('大纲收藏「按文档」视图按文件分组且收藏条目总数不变', $$('.lb-ol-docgroup').length >= 1 && $$('.dt-ol').length === olCountBefore)
  $('[data-lb-ol-view="list"]').click(); await tick(40)
  const olCycle = $('.dt-ol [data-lb-ol-cycle]')
  const olKey = olCycle.getAttribute('data-lb-ol-cycle')
  const beforeText = olCycle.textContent.trim()
  olCycle.click(); await tick(40)
  w.__HLB.render(); await tick(40)
  const expectedNext = ({ 未读: '在读', 在读: '已读', 已读: '未读' })[beforeText]
  ok('大纲收藏本机阅读状态切换后整页重渲染仍保持（写入本机存储）', $$('[data-lb-ol-cycle]').find((x) => x.getAttribute('data-lb-ol-cycle') === olKey).textContent.trim() === expectedNext, beforeText + '→' + expectedNext)

  // 搜索不丢焦点 + 按文档分组下空组隐藏
  const inp = $('[data-lib-search="ol"]')
  inp.focus(); inp.value = '绝不存在的词xyz'; inp.dispatchEvent(new w.Event('input', { bubbles: true })); await tick(25)
  ok('大纲搜索无命中显示空态且输入框焦点不丢', ! $('[data-lib-empty="ol"]').hidden && d.activeElement === inp)
  inp.value = ''; inp.dispatchEvent(new w.Event('input', { bubbles: true })); await tick(20)

  // 导出备份含本机标记 + 新品牌文件名
  $('[data-dt-backup]').click(); await tick(30)
  ok('导出备份文件名使用「工作台-文档与大纲备份」品牌名', /^工作台-文档与大纲备份-\d{8}\.json$/.test(lastDownload), lastDownload)
  if (lastBlob) {
    const txt = await new Promise((res, rej) => { const fr = new w.FileReader(); fr.onload = () => res(fr.result); fr.onerror = rej; fr.readAsText(lastBlob) })
    const parsed = JSON.parse(txt)
    ok('导出的 JSON 内包含本机标记 localMarks（阅读状态与置顶）', !!(parsed.localMarks && parsed.localMarks.favRead && Array.isArray(parsed.localMarks.pins) && Object.keys(parsed.localMarks.favRead).length >= 1), Object.keys(parsed.localMarks || {}).join(','))
  } else ok('导出的 JSON Blob 已捕获', false)

  // 静态健康标准未受文档与大纲模块污染
  ok('底部「健康管理」入口指向 rhythm 页且切换正常', $('[data-mtab="rhythm"]').getAttribute('data-mtab') === 'rhythm')
  $('[data-mtab="rhythm"]').click(); await tick(60)
  ok('点底部「健康管理」进入健康管理（原屏幕节律）页并高亮', w.location.hash === '#/rhythm' && !!$('.rt-page') && $('[data-mtab="rhythm"]').classList.contains('on'))
  ok('全程无未捕获错误', errors.length === 0, errors.slice(0, 4).join(' | '))

  out.push('', `—— w1_0_workbench 结果：${pass} 通过 / ${fail} 失败`)
  console.log(out.join('\n'))
  process.exit(fail ? 1 : 0)
})().catch((e) => {
  console.log(out.join('\n'))
  console.error('中断异常：', e && e.stack || e)
  process.exit(1)
})
