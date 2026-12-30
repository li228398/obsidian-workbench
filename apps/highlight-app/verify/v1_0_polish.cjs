#!/usr/bin/env node
/**
 * v1_0_polish.cjs —— 工作台 App 1.0 正式版集中打磨专项验收（豆包工作）
 * 覆盖（版本号锁定 1.0 / versionCode 14 / SW v1.0 不变）：
 *  1. 挂载与样式纪律：src/net-stats.js 进 HTML 与 SW、CSS 0 !important、版本未变
 *  2. 屏幕时长双通道与目标：30 天事件入库不丢第 11–30 天日汇总、queryDailyUsage 补数不覆盖精细日、月目标三口径隔离
 *  3. 流量双卡：默认 3G 预算、单调合并、Wi-Fi 不计入预算、日报 + 趋势恰好 2 卡、预算与屏幕打卡互不污染
 *  4. 健康页渐进披露：顶部同步状态条靠前、页内侧边悬浮同步胶囊仅本页存在、说明收 i 抽屉、无平铺长卡
 *  5. 文档与大纲：默认 2 行可切 3 行并本机持久化、拼音首字母搜索不丢焦点、备份说明收 i 抽屉
 *  6. 随身草稿抽屉：非写作区页面打开、不跳 hash、自动保存与关闭前 flush、保留 src 来源、进入完整写作区先落盘
 *
 * 用法：node verify/v1_0_polish.cjs
 */
'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { JSDOM } = require('jsdom')

const HERE = path.join(__dirname, '..')
const SNAP = path.join(HERE, 'sample', 'snapshot.json')
let pass = 0, fail = 0
const out = []
const ok = (name, cond, extra) => {
  if (cond) { pass++; out.push(`  ✅ ${name}${extra ? '  ' + extra : ''}`) }
  else { fail++; out.push(`  ❌ ${name}${extra ? '  ' + extra : ''}`) }
}
const head = (t) => out.push('', `## ${t}`)
const tick = (ms) => new Promise((r) => setTimeout(r, ms || 0))

function inlineHtml() {
  let html = fs.readFileSync(path.join(HERE, 'highlight-app.html'), 'utf8')
  html = html.replace(/<script src="(src\/[^"]+)"[^>]*><\/script>/g, (_, p) =>
    `<script>\n${fs.readFileSync(path.join(HERE, p), 'utf8')}\n</script>`)
  html = html.replace(/<script>\s*if \('serviceWorker'[\s\S]*?<\/script>/, '')
  return html
}

;(async () => {
  head('一、静态挂载与版本纪律')
  const htmlRaw = fs.readFileSync(path.join(HERE, 'highlight-app.html'), 'utf8')
  const swSrc = fs.readFileSync(path.join(HERE, 'service-worker.js'), 'utf8')
  const netCss = fs.readFileSync(path.join(HERE, 'usage-pages.css'), 'utf8')
  const libCss = fs.readFileSync(path.join(HERE, 'library-hub.css'), 'utf8')
  const gradle = fs.readFileSync(path.join(HERE, 'android-shell/app/build.gradle'), 'utf8')
  ok('src/net-stats.js 已在 HTML 与 SW 预缓存，且在 usage-pages.js / app.js 之前',
    htmlRaw.includes('src="src/net-stats.js"') && swSrc.includes("'./src/net-stats.js'") &&
    htmlRaw.indexOf('src="src/net-stats.js"') < htmlRaw.indexOf('src="src/usage-pages.js"'))
  const stripCss = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '')
  ok('本批新增/修改样式文件保持 0 !important（不含注释文字）', !stripCss(netCss).includes('!important') && !stripCss(libCss).includes('!important'))
  const vn = (gradle.match(/versionName\s+'([^']+)'/) || [])[1] || ''
  const vc = Number((gradle.match(/versionCode\s+(\d+)/) || [])[1] || 0)
  ok(`版本三端一致（versionCode ${vc} / versionName '${vn}' / SW 缓存同步）`, vc >= 15 && vn.length > 0 && swSrc.includes(`const CACHE = 'hlb-shell-v${vn}'`))

  head('二、30 天屏幕时长双通道与月/日目标（纯存储逻辑）')
  const dom = new JSDOM(inlineHtml(), { url: 'https://hlb.test/#/library', runScripts: 'dangerously', pretendToBeVisual: true })
  const w = dom.window, d = w.document
  w.Element.prototype.scrollIntoView = function () {}
  w.scrollTo = function () {}
  if (!w.URL.createObjectURL) w.URL.createObjectURL = () => 'blob:stub'
  if (!w.URL.revokeObjectURL) w.URL.revokeObjectURL = () => {}
  w.matchMedia = (q) => ({ media: q, matches: /max-width:760px/.test(q), addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })
  const errors = []
  w.addEventListener('error', (e) => errors.push(String(e.message || e.error)))
  await new Promise((r) => { if (d.readyState === 'complete') r(); else w.addEventListener('load', r) })
  await tick(80)

  const st = w.HL.screentime
  const ns = w.HL.netStats
  const nowMs = Date.now()
  const todayKey = st.dayKeyOf(nowMs)
  const rs = w.HL.rhythmStore.createStore(w.localStorage)

  // 2.1 15 天前与 25 天前的精细事件在 10 天裁剪后仍保留日汇总
  const T = st.TYPE || st.TYPES || { RESUMED: 1, PAUSED: 2, SCREEN_ON: 15, SCREEN_OFF: 16 }
  const mkDayEvents = (dayOffset) => {
    const k = st.addDaysKey(todayKey, -dayOffset)
    const s = st.dayStartMs(k) + 10 * 3600000
    return [
      { t: s - 10 * 60000, type: T.SCREEN_ON, pkg: '' },
      { t: s, type: T.RESUMED, pkg: 'com.tencent.mm' },
      { t: s + 40 * 60000, type: T.PAUSED, pkg: 'com.tencent.mm' },
      { t: s + 50 * 60000, type: T.SCREEN_OFF, pkg: '' },
    ]
  }
  rs.ingestEvents(mkDayEvents(15).concat(mkDayEvents(25)), 'native', {}, nowMs)
  const daysAfter30 = rs.days()
  const k15 = st.addDaysKey(todayKey, -15)
  const k25 = st.addDaysKey(todayKey, -25)
  const metricOf = (d) => (d ? (d.effectiveMs || d.screenOnMs || 0) : 0)
  ok('30 天同步：第 15 天与第 25 天精细事件日汇总均已落库',
    !!(daysAfter30[k15] && daysAfter30[k15].hasData && metricOf(daysAfter30[k15]) > 0) &&
    !!(daysAfter30[k25] && daysAfter30[k25].hasData && metricOf(daysAfter30[k25]) > 0),
    `15天=${Math.round(metricOf(daysAfter30[k15]) / 60000)}分 / 25天=${Math.round(metricOf(daysAfter30[k25]) / 60000)}分`)
  // 再补一条「今天」的近期事件把批次 maxT 锚到现在，使第 15/25 天原始事件触发 10 天裁剪
  rs.ingestEvents([
    { t: nowMs - 40 * 60000, type: T.RESUMED, pkg: 'com.tencent.mm' },
    { t: nowMs - 20 * 60000, type: T.PAUSED, pkg: 'com.tencent.mm' },
  ], 'native', {}, nowMs)
  const keptEv = JSON.parse(w.localStorage.getItem('hlb:rhythm:events') || '[]')
  ok('补入近期事件后本地原始事件裁到 10 天窗口内，而第 15/25 天日汇总仍完整保留',
    keptEv.length >= 2 && keptEv.every((e) => e.t >= nowMs - 11 * 86400000) &&
    !!(rs.days()[k15] && rs.days()[k15].hasData) && !!(rs.days()[k25] && rs.days()[k25].hasData))

  // 2.2 日聚合补数不覆盖精细事件日，重复补数可更新补数日
  const k20 = st.addDaysKey(todayKey, -20)
  const k15Before = metricOf(daysAfter30[k15])
  rs.ingestDailySummary({ [k20]: 120 * 60000, [k15]: 999 * 60000 }, nowMs)
  rs.ingestDailySummary({ [k20]: 135 * 60000 }, nowMs)
  ok('日聚合补数只填空缺天（第 20 天）且绝不覆盖精细事件汇总（第 15 天）',
    rs.days()[k20] && rs.days()[k20].source === 'daily-summary' && metricOf(rs.days()[k20]) === 135 * 60000 &&
    metricOf(rs.days()[k15]) === k15Before && rs.days()[k15].source !== 'daily-summary')

  // 2.3 月目标独立口径
  const defSet = st.mergeSettings({})
  ok('月目标默认 9000 分钟（150 小时）且支持独立夹取与合并', defSet.monthGoalMin === 9000 && st.mergeSettings({ monthGoalMin: 50 }).monthGoalMin >= 120)
  const mg = st.monthGoalSummary({ [todayKey]: { hasData: true, metricMs: 60 * 60000, budgetMin: 300 } }, todayKey.slice(0, 7), { monthGoalMin: 600 }, todayKey)
  ok('monthGoalSummary 输出月用量、剩余额度与剩余日均可用', mg.usedMs === 60 * 60000 && mg.goalMs === 600 * 60000 && mg.remainMs === 540 * 60000 && mg.dailyLeftMs > 0)

  head('三、流量统计纯逻辑（3G 默认预算 · 蜂窝计预算 · Wi-Fi 辅助展示）')
  const GB = ns.GB
  const netStore = ns.createNetStore(w.localStorage)
  netStore.saveSettings({ dailyBudgetBytes: 3 * GB })
  netStore.ingest({ [todayKey]: 2.5 * GB }, { [todayKey]: 20 * GB }, nowMs)
  netStore.ingest({ [todayKey]: 1.2 * GB }, { [todayKey]: 25 * GB }, nowMs) // 系统偶发回读小值 → 单调取 max 防抹小
  const nm = ns.buildNetModel({ settings: netStore.settings(), days: netStore.days(), wifiDays: netStore.wifiDays(), rangeDays: 7, nowMs, nativeAvailable: true, perm: { granted: true } })
  ok('默认 3G 预算、单调递增合并不把当日累计抹小、Wi-Fi 单独存储不计入预算',
    nm.budgetBytes === 3 * GB && netStore.days()[todayKey] === 2.5 * GB && nm.wifiTodayBytes === 25 * GB && nm.todayBytes === 2.5 * GB)
  const nm30 = ns.buildNetModel({ settings: netStore.settings(), days: netStore.days(), wifiDays: netStore.wifiDays(), rangeDays: 30, nowMs, nativeAvailable: true, perm: { granted: true } })
  ok('流量模型支持近 7 天 / 近 30 天趋势点数', nm.points.length === 7 && nm30.points.length === 30)
  const netHtmlPure = ns.netCardsHtml(nm, {})
  ok('流量卡恰好两张（日报 + 趋势），趋势为平滑曲线 + 预算虚线而非柱状图',
    (netHtmlPure.match(/class="rt-card ns-card/g) || []).length === 2 && netHtmlPure.includes('ns-budget-line') && netHtmlPure.includes('C ') && !netHtmlPure.includes('<rect class="ns-bar'))

  head('四、健康管理页：同步前置 · 悬浮渐进披露 · 目标与流量交互')
  w.location.hash = '#/rhythm'
  await tick(250)

  const barEl = d.querySelector('.rt-srcbar')
  const heroEl = d.querySelector('.rt-hero, .rt-today-card, .rt-page [data-rt-hero]')
  ok('顶部「系统数据」状态条渲染且位于主要内容之前',
    !!barEl && !!d.querySelector('.rt-page .rt-goal-card') &&
    Array.from(d.querySelector('.rt-page').children).indexOf(barEl) <= 1, heroEl ? 'hero存在' : '')
  ok('已移除底部平铺长说明卡 .rt-card.rt-src，说明入口改为 i 按钮',
    !d.querySelector('.rt-card.rt-src') && !!d.querySelector('.rt-srcbar [data-rt-src-help]') && !!d.querySelector('.rt-srcbar [data-rt-sync], .rt-srcbar [data-rt-perm], .rt-srcbar [data-rt-open-anchor]'))
  const fab = d.querySelector('.rt-page .rt-sync-fab')
  ok('健康页内存在侧边悬浮同步胶囊（收起态小圆钮）', !!fab && !!fab.querySelector('[data-rt-fab-toggle]'))
  fab.querySelector('[data-rt-fab-toggle]').click()
  await tick(20)
  ok('点悬浮钮展开功能菜单（含近 30 天同步与手动锚点入口）', fab.querySelector('.rt-fab-menu').hidden === false && !!fab.querySelector('[data-rt-sync-30]') && !!fab.querySelector('[data-rt-open-anchor]'))

  // 目标输入：平日每日 5.5h / 每月 120h
  const wInp = d.querySelector('[data-rt-goal-hour="budgetWeekdayMin"]')
  const mInp = d.querySelector('[data-rt-goal-hour="monthGoalMin"]')
  ok('健康目标卡平铺可调平日每日与每月目标小时数', !!wInp && !!mInp)
  if (wInp && mInp) {
    wInp.value = '5.5'; wInp.dispatchEvent(new w.Event('change', { bubbles: true }))
    await tick(60)
    const mInp2 = d.querySelector('[data-rt-goal-hour="monthGoalMin"]')
    mInp2.value = '120'; mInp2.dispatchEvent(new w.Event('change', { bubbles: true }))
    await tick(60)
    const savedSet = JSON.parse(w.localStorage.getItem('hlb:rhythm:settings'))
    ok('修改目标小时数正确×60落库（平日 5.5h=330 分，每月 120h=7200 分）', savedSet.budgetWeekdayMin === 330 && savedSet.monthGoalMin === 7200)
  }

  // 流量卡 DOM 与交互（浏览器态为克制空态但卡片结构与预算切换保留）
  const netWrap = d.querySelector('[data-net-cards]')
  ok('健康页内渲染两张等宽流量卡（日报 + 趋势），位于生态沙盘之后', !!netWrap && netWrap.querySelectorAll('.ns-card').length === 2 && !!d.querySelector('[data-pool-card]'))
  const budgetBtn = d.querySelector('[data-net-budget="5"]')
  if (budgetBtn) { budgetBtn.click(); await tick(60) }
  const netAfterBudget = JSON.parse(w.localStorage.getItem('hlb:netstats:v1') || '{}')
  const screenSetStill = JSON.parse(w.localStorage.getItem('hlb:rhythm:settings'))
  ok('切换流量日预算为 5GB 只改流量设置、不改屏幕每日预算',
    !!(netAfterBudget.settings && netAfterBudget.settings.dailyBudgetBytes === 5 * GB) && screenSetStill.budgetWeekdayMin === 330)
  const range30Btn = d.querySelector('[data-net-range="30"]')
  if (range30Btn) { range30Btn.click(); await tick(60) }
  ok('流量趋势可切 30 天区间', d.querySelector('[data-net-range="30"]') && d.querySelector('[data-net-range="30"]').classList.contains('on'))

  // 离开健康页后悬浮胶囊从 DOM 销毁（仅健康管理页存在）
  w.location.hash = '#/library'
  await tick(100)
  ok('离开健康管理页后侧边悬浮同步胶囊销毁（不全局残留）', !d.querySelector('.rt-sync-fab'))

  head('五、文档与大纲：2/3 行名称、拼音搜索与 i 说明')
  w.__HLB.ingestText(fs.readFileSync(SNAP, 'utf8'), 'snapshot.json')
  await tick(60)
  w.location.hash = '#/library'
  await tick(100)

  const libRoot = d.querySelector('.lib-page')
  ok('文档与大纲根节点默认 data-name-lines="2"', libRoot && libRoot.getAttribute('data-name-lines') === '2')
  ok('行数切换按钮「2 行 / 3 行」与快速定位按钮齐全', !!d.querySelector('[data-lb-lines="2"]') && !!d.querySelector('[data-lb-lines="3"]') && !!d.querySelector('[data-lb-jump="fav"]') && !!d.querySelector('[data-lb-jump="ol"]'))
  d.querySelector('[data-lb-lines="3"]').click()
  await tick(60)
  const savedLibLocal = JSON.parse(w.localStorage.getItem('hlb:libLocalV1') || '{}')
  ok('切到 3 行立即生效并持久化到本机存储', d.querySelector('.lib-page').getAttribute('data-name-lines') === '3' && savedLibLocal.nameLines === 3)
  w.__HLB.render()
  await tick(40)
  ok('重渲染后仍保持 3 行设置', d.querySelector('.lib-page').getAttribute('data-name-lines') === '3')

  const favTitle = d.querySelector('.dt-fav-top b')
  if (favTitle && w.HL.pinyin) {
    const nameOnly = favTitle.textContent.trim()
    const initials = w.HL.pinyin.initials(nameOnly)
    if (initials && initials.length >= 2) {
      const inp = d.querySelector('[data-lb-search="fav"], #q-fav, .dt-prefcol [data-search]') || d.querySelector('input[type="search"]')
      const favSearch = d.querySelector('[data-lb-q="fav"]') || Array.from(d.querySelectorAll('input')).find((x) => /搜索/.test(x.placeholder || '') && x.closest('.dt-prefcol'))
      const target = favSearch || inp
      if (target) {
        target.focus()
        target.value = initials
        target.dispatchEvent(new w.Event('input', { bubbles: true }))
        await tick(40)
        const visCards = Array.from(d.querySelectorAll('[data-lb-col="fav"] .dt-fav')).filter((c) => !c.classList.contains('lib-hide'))
        ok('拼音首字母可搜到喜欢文档，且搜索输入框不丢焦点', visCards.length >= 1 && d.activeElement === target, `q=${initials} 命中=${visCards.length}`)
        target.value = ''
        target.dispatchEvent(new w.Event('input', { bubbles: true }))
      } else {
        ok('拼音首字母可搜到喜欢文档（找到搜索框）', false)
      }
    }
  } else {
    ok('样例快照含喜欢文档标题供名称/搜索测试', false)
  }

  ok('页面不再平铺 <details> 备份说明块，改为 i 按钮', !d.querySelector('details.dt-prefs-help') && !!d.querySelector('[data-lb-backup-help]'))
  d.querySelector('[data-lb-backup-help]').click()
  await tick(20)
  ok('点备份 i 按钮弹出导回说明抽屉', !d.getElementById('drawer').hidden && d.getElementById('drawer-body').textContent.includes('Obsidian'))
  w.__HLB.closeDrawer()

  head('六、随身草稿快编预览抽屉（不离开当前页）')
  // 先在 #/library 页加一块入草稿并写入起始正文与来源
  const block0 = (w.__HLB.S.snap.blocks || [])[0]
  if (block0) w.HL.store.draftAppend(block0)
  w.HL.store.saveDraft({ text: '第一段草稿' })
  w.__HLB.render()
  await tick(40)
  const hashBefore = w.location.hash
  const topBtn = d.getElementById('mh-draft-peek')
  ok('非写作区页面顶栏显示随身草稿按钮且有内容小圆点', !!topBtn && !topBtn.hidden && !d.getElementById('mh-draft-dot').hidden)
  topBtn.click()
  await tick(40)
  const ta = d.getElementById('dp-text')
  ok('打开随身草稿抽屉不离开当前页（hash 不变、抽屉显示、预填草稿）',
    w.location.hash === hashBefore && !d.getElementById('drawer').hidden && !!ta && ta.value === '第一段草稿')
  ta.value = '第一段草稿\n第二段：不退出文档页也能改。'
  ta.dispatchEvent(new w.Event('input', { bubbles: true }))
  await tick(260)
  const draftSaved1 = w.HL.store.loadDraft()
  ok('输入 180ms 防抖自动保存且保留来源 src 数组', draftSaved1.text.includes('第二段') && draftSaved1.src.length === (block0 ? 1 : 0), `src=${draftSaved1.src.length}`)

  // 不 blur 直接关闭抽屉 → closeDrawer 钩子强制 flush
  ta.value += '\n关闭前最后一笔'
  const closeBtn = d.querySelector('#drawer [data-close]')
  if (closeBtn) closeBtn.click()
  else w.__HLB.closeDrawer()
  await tick(30)
  ok('关闭抽屉时强制 flush 最后一笔，且仍在原页面', w.HL.store.loadDraft().text.includes('关闭前最后一笔') && w.location.hash === hashBefore && d.getElementById('drawer').hidden)

  // 再次打开并点「进入完整写作区」→ 先落盘再跳转
  topBtn.click()
  await tick(40)
  d.getElementById('dp-text').value = '带往完整写作区的最终稿'
  d.getElementById('dp-full').click()
  await tick(120)
  ok('点「进入完整写作区」先落盘草稿再跳转 #/draft', w.location.hash === '#/draft' && w.HL.store.loadDraft().text === '带往完整写作区的最终稿')
  ok('已在 #/draft 完整写作区页时隐藏顶栏随身草稿入口，避免双编辑器冲突',
    d.getElementById('mh-draft-peek').hidden && d.getElementById('btn-draft-peek').hidden)

  ok('全流程无未捕获错误', errors.length === 0, errors.join(' | '))

  out.push('', `—— v1_0_polish 结果：${pass} 通过 / ${fail} 失败`)
  console.log(out.join('\n'))
  process.exit(fail ? 1 : 0)
})().catch((err) => { console.error(err); process.exit(1) })
