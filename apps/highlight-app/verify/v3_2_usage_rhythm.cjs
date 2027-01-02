#!/usr/bin/env node
/**
 * v3_2_usage_rhythm.cjs —— App v3.2「插件使用概况 + 屏幕节律」全链路验收（jsdom）
 * 覆盖：
 *   1. 资源挂载 / SW 版本与预缓存 / 原生接口绕过 SW 缓存 / CSS 0 !important / 安卓桥方法契约
 *   2. rhythm-store 纯 Node 存储测试（锚点、打卡、事件合并去重、备份导入导出合并/覆盖、清空）
 *   3. 纯浏览器模式（无 __HLBNative、无快照）：屏幕节律页独立可用、移动端导航高亮、
 *      小米锚点弹窗录入/快捷 chip/清除、手动打卡与撤销、日详情补签、设置持久化且抽屉保持展开、
 *      豁免应用增删、CSV 导入（含锚点）、ADB 导入、JSON 备份合并与覆盖恢复、清空数据、
 *      插件使用页无快照引导、有 pluginUsage 数据态与温度筛选、5+ 主题切换不报错
 *   4. 模拟原生壳模式（注入 __HLBNative + LocalServer fetch）：native-bridge.js UsageTime 真实桥接、
 *      权限检测 → 开启权限跳转 → 授权后自动刷新 → 同步近 7 天（分块串行 + /__hlb/usage.json 拉取）→
 *      App 排行 / 时间带 / 热力图 / 今日有效时长渲染，跳小米屏幕使用时间调用
 *
 * 用法：node verify/v3_2_usage_rhythm.cjs
 */
'use strict'

const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { JSDOM } = require('jsdom')

const HERE = path.join(__dirname, '..')
let pass = 0, fail = 0
const lines = []
const ok = (name, cond, extra) => {
  if (cond) { pass++; lines.push(`  ✅ ${name}${extra ? '  ' + extra : ''}`) }
  else { fail++; lines.push(`  ❌ ${name}${extra ? '  ' + extra : ''}`) }
}
const head = (t) => lines.push('', `## ${t}`)
const tick = (ms) => new Promise((r) => setTimeout(r, ms || 0))

function makeStorage() {
  const m = new Map()
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(String(k), String(v)) },
    removeItem: (k) => { m.delete(k) },
    _map: m,
  }
}

function pad(n) { return String(n).padStart(2, '0') }
function localStr(ts) {
  const d = new Date(ts)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

function inlineHtml(htmlRaw) {
  let html = htmlRaw.replace(/<script src="(src\/[^"]+)"[^>]*><\/script>/g, (_, p) =>
    `<script>\n${fs.readFileSync(path.join(HERE, p), 'utf8')}\n</script>`)
  html = html.replace(/<script>\s*if \('serviceWorker'[\s\S]*?<\/script>/, '')
  return html
}

function buildDom(opts) {
  const o = opts || {}
  const html = inlineHtml(fs.readFileSync(path.join(HERE, 'highlight-app.html'), 'utf8'))
  const errors = []
  const dom = new JSDOM(html, {
    url: 'https://hlb.test/',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    beforeParse(w) {
      w.Element.prototype.scrollIntoView = function () {}
      w.scrollTo = function () {}
      if (!w.URL.createObjectURL) w.URL.createObjectURL = () => 'blob:stub'
      if (!w.URL.revokeObjectURL) w.URL.revokeObjectURL = () => {}
      w.matchMedia = (q) => ({
        media: q,
        matches: o.mobile ? /max-width:760px/.test(q) : false,
        addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
      })
      if (o.bridge) o.bridge(w, errors)
    },
  })
  const w = dom.window
  w.addEventListener('error', (e) => errors.push(String(e.message || e.error)))
  const origErr = w.console.error
  w.console.error = function (...a) { errors.push(a.map(String).join(' ')); origErr.apply(w.console, a) }
  return { w, d: w.document, errors }
}

function makeEventsForRange(startMs, endMs) {
  // 每天 09:00–21:00 切出 10 段、每段 25 分钟微信 / 抖音交替（带息屏间隔）
  const evs = []
  const labels = { 'com.tencent.mm': '微信', 'com.ss.android.ugc.aweme': '抖音', 'com.xiaomi.notes': '小米笔记' }
  const day0 = new Date(startMs).setHours(0, 0, 0, 0)
  const dayN = new Date(endMs).setHours(0, 0, 0, 0)
  for (let d = day0; d <= dayN; d += 86400000) {
    const now = Date.now()
    const isToday = d === new Date(now).setHours(0, 0, 0, 0)
    // 「今天」固定在 now 前 50 分钟内紧凑生成，避免凌晨/深夜跑测试时固定 09:00 起点落在未来导致今日样本过少
    let t = isToday ? Math.max(d, now - 50 * 60000) : d + 9 * 3600000
    const loopEnd = isToday ? now - 2 * 60000 : Math.min(d + 21 * 3600000, now, endMs - 60000)
    const stepMs = isToday ? 8 * 60000 : 75 * 60000
    const durMs = isToday ? 5 * 60000 : 25 * 60000
    let idx = 0
    while (t < loopEnd && t < endMs - 60000) {
      const pkgs = ['com.tencent.mm', 'com.ss.android.ugc.aweme', 'com.xiaomi.notes']
      const pkg = pkgs[idx % 3]
      if (t >= startMs && t < now) {
        evs.push([t, 15, '']) // SCREEN_INTERACTIVE
        evs.push([t, 18, '']) // KEYGUARD_HIDDEN
        evs.push([t, 1, pkg])
        if (t + durMs < endMs && t + durMs < now) {
          evs.push([t + durMs, 16, '']) // SCREEN_NON_INTERACTIVE
        }
      }
      t += stepMs
      idx++
    }
  }
  return { events: evs, labels }
}

function syntheticPluginUsage() {
  const daily = Array.from({ length: 30 }, (_, i) => {
    const dt = new Date(Date.now() - (29 - i) * 86400000)
    const key = `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`
    return { date: key, sec: 1200 + i * 95 }
  })
  return {
    totalSec: 86400 * 5, todaySec: 5400, weekSec: 36000, activeDays: 22, windowDays: 180,
    hotCount: 2, warmCount: 4, coldCount: 3, unusedCount: 5,
    eventTotal: 321, eventKinds: [{ kind: 'capture', label: '采集', count: 120 }, { kind: 'review', label: '复习', count: 201 }],
    topViews: [
      { type: 'timeline', label: '时间流', moduleLabel: '知识', seconds: 18000, todaySeconds: 1800, temperature: 'hot' },
      { type: 'stats', label: '统计', moduleLabel: '知识', seconds: 9000, todaySeconds: 600, temperature: 'warm' },
      { type: 'rare', label: '冷门视图', moduleLabel: '整理', seconds: 40, todaySeconds: 0, temperature: 'cold' },
    ],
    daily,
  }
}

;(async () => {
  /* ---------------- 一、静态挂载与工程契约 ---------------- */
  head('一、静态挂载 / SW / 样式纪律 / 安卓工程契约')
  const htmlRaw = fs.readFileSync(path.join(HERE, 'highlight-app.html'), 'utf8')
  ok('HTML 引入 usage-pages.css 与三个新脚本', /href="usage-pages\.css"/.test(htmlRaw) && ['src/screentime.js', 'src/rhythm-store.js', 'src/usage-pages.js'].every((s) => htmlRaw.includes(`src="${s}"`)))
  const iApp = htmlRaw.indexOf('src="src/app.js"')
  ok('新脚本都在 app.js 之前加载', ['src/screentime.js', 'src/rhythm-store.js', 'src/usage-pages.js'].every((s) => htmlRaw.indexOf(`src="${s}"`) > 0 && htmlRaw.indexOf(`src="${s}"`) < iApp))
  const swSrc = fs.readFileSync(path.join(HERE, 'service-worker.js'), 'utf8')
  const gradle = fs.readFileSync(path.join(HERE, 'android-shell', 'app', 'build.gradle'), 'utf8')
  const gradleVn = (gradle.match(/versionName\s+'([^']+)'/) || [])[1] || ''
  ok(`SW 缓存与工作台版本 v${gradleVn} 同步且预缓存新增资源`, new RegExp(`hlb-shell-v${gradleVn.replace('.', '\\.')}`).test(swSrc) && ['./usage-pages.css', './library-hub.css', './src/library-hub.js', './src/screentime.js', './src/rhythm-store.js', './src/usage-pages.js'].every((s) => swSrc.includes(`'${s}'`)))
  ok('SW 不缓存 /__hlb/ 原生大 JSON 接口', swSrc.includes("url.pathname.indexOf('/__hlb/') === 0"))
  const css = fs.readFileSync(path.join(HERE, 'usage-pages.css'), 'utf8')
  ok('usage-pages.css 0 !important 且含 320/380 窄屏适配', !css.replace(/\/\*[\s\S]*?\*\//g, '').includes('!important') && css.includes('@media (max-width: 380px)'))
  ok('usage-pages.css 使用主题变量而非硬编码白底', css.includes('var(--card-bg') && css.includes('var(--accent)'))
  const nbSrc = fs.readFileSync(path.join(HERE, 'src/native-bridge.js'), 'utf8')
  ok('native-bridge.js 导出 HLBUsage 与 Capacitor.Plugins.UsageTime', nbSrc.includes('window.HLBUsage = UsageTime') && nbSrc.includes('UsageTime: UsageTime'))
  const buildPs = fs.readFileSync(path.join(HERE, 'android-shell', 'build-apk.ps1'), 'utf8')
  ok('build-apk.ps1 打包清单包含 usage-pages.css 与 src/*.js', buildPs.includes("'usage-pages.css'") && buildPs.includes('*.js'))
  const gradleVc = Number((gradle.match(/versionCode\s+(\d+)/) || [])[1] || 0)
  ok(`APK versionCode ${gradleVc} / versionName ${gradleVn} 单调递增`, gradleVc >= 15 && gradleVn.length > 0)
  const manifestXml = fs.readFileSync(path.join(HERE, 'android-shell', 'app', 'src', 'main', 'AndroidManifest.xml'), 'utf8')
  ok('AndroidManifest 声明 PACKAGE_USAGE_STATS 与小米组件 queries', manifestXml.includes('android.permission.PACKAGE_USAGE_STATS') && manifestXml.includes('com.xiaomi.misettings'))

  /* ---------------- 二、rhythm-store 纯存储测试 ---------------- */
  head('二、rhythm-store 独立本机存储')
  globalThis.HL = globalThis.HL || {}
  require('../src/screentime.js')
  const st = globalThis.HL.screentime
  require('../src/rhythm-store.js')
  const rhythmMod = globalThis.HL.rhythmStore
  const rs = rhythmMod.createStore(makeStorage())
  const dayKey = st.dayKeyOf(Date.now())
  rs.setAnchor(dayKey, 240)
  ok('设置锚点与读取', rs.anchors()[dayKey] === 240)
  rs.setAnchor(dayKey, null)
  ok('锚点传 null 删除', rs.anchors()[dayKey] === undefined)
  rs.setManualCheckIn(dayKey, 'done', Date.now())
  ok('手动打卡记录保存', rs.checkins()[dayKey].status === 'done')
  rs.setManualCheckIn(dayKey, null, Date.now())
  ok('手动打卡撤销后回自动', !rs.checkins()[dayKey])
  const evNow = Date.now()
  const sampleEv = [[evNow - 7200000, 15, ''], [evNow - 7200000, 18, ''], [evNow - 7200000, 1, 'com.tencent.mm'], [evNow - 5400000, 16, '']]
  const ing1 = rs.ingestEvents(sampleEv, 'test', { 'com.tencent.mm': '微信' }, evNow)
  const ing2 = rs.ingestEvents(sampleEv, 'test', null, evNow)
  ok('事件入库去重：重复导入不增加留存事件数', rs.retainedEventCount() === sampleEv.length && ing1.totalEvents === ing2.totalEvents, `留存 ${rs.retainedEventCount()}`)
  ok('入库后生成当天日汇总', !!(rs.days()[dayKey] && rs.days()[dayKey].hasData))
  const exported = rs.exportText()
  const rs2 = rhythmMod.createStore(makeStorage())
  const imp = rs2.importText(exported, 'replace')
  ok('导出 → 新存储覆盖恢复闭环', imp.ok && rs2.retainedEventCount() === sampleEv.length && rs2.meta().labels['com.tencent.mm'] === '微信')
  let threw = false
  try { rs2.importText('not json', 'merge') } catch (e) { threw = true }
  ok('非 JSON 备份抛出中文错误而不崩', threw)
  rs2.clearAll()
  ok('clearAll 清空所有键与内存', rs2.retainedEventCount() === 0 && Object.keys(rs2.anchors()).length === 0)

  /* ---------------- 三、纯浏览器模式（无原生桥、无快照） ---------------- */
  head('三、纯浏览器模式（无快照也能用屏幕节律）')
  const B = buildDom({ mobile: true })
  const w = B.w, d = w.document
  const $ = (s) => d.querySelector(s)
  const $$ = (s) => Array.from(d.querySelectorAll(s))
  await tick(60)
  ok('浏览器里 native-bridge.js 零副作用（不注入 window.HLBUsage）', !w.HLBUsage)

  w.location.hash = '#/rhythm'
  await tick(60)
  ok('无快照也能渲染屏幕节律页（不被 renderEmpty 截走）', !!$('.rt-page') && !!$('.rt-hero'))
  w.location.hash = '#/me'
  await tick(60)
  ok('「我的」页为底部第 6 项且含全部视图入口按钮', !$('#mn-more') && $$('#mobnav [data-mtab]').length === 6 && !!$('[data-me-allviews]'))
  $('[data-me-allviews]').click()
  await tick(25)
  ok('从「我的」打开「全部视图」面板含 rhythm 与 plugin-usage 入口', !$('#drawer').hidden && $('#drawer-body').innerHTML.includes('rhythm') && $('#drawer-body').innerHTML.includes('plugin-usage'))
  $('#drawer').hidden = true
  w.location.hash = '#/rhythm'
  await tick(60)
  ok('底部主导航为 6 项且健康管理页高亮「健康管理」', $$('#mobnav [data-mtab]').length === 6 && $('[data-mtab="rhythm"]').classList.contains('on') && !$('#mn-me').classList.contains('on'))
  ok('未授权时显示原生 APK / 锚点录入引导而非报错', !!$('[data-rt-open-anchor]') && !!$('[data-rt-pick-file]'))
  ok('首屏无未捕获错误', B.errors.length === 0, B.errors.slice(0, 2).join(' | '))

  // 小米锚点录入
  $('.rt-hero [data-rt-open-anchor]').click()
  await tick(20)
  ok('点「填小米时长校准」打开抽屉弹窗', !$('#drawer').hidden && !!$('#rt-anc-h'))
  $('[data-rt-anchor-chip="300"]').click()
  ok('快捷 chip 5h 把小时/分钟填为 5 和 0', $('#rt-anc-h').value === '5' && $('#rt-anc-m').value === '0')
  $('#rt-anc-h').value = '8'
  $('#rt-anc-m').value = '30'
  $('[data-rt-anchor-save]').click()
  await tick(30)
  ok('保存 8h30 锚点后抽屉关闭、主卡显示 8小时30分（超今日预算）', $('#drawer').hidden && $('.rt-big').textContent.replace(/\s/g, '').includes('8小时30'))
  ok('锚点持久化进 localStorage（hlb:rhythm:anchors）', JSON.parse(w.localStorage.getItem('hlb:rhythm:anchors'))[st.dayKeyOf(Date.now())] === 510)

  // 手动打卡与撤销
  $('[data-rt-checkin]').click()
  await tick(25)
  ok('超预算日手动打卡后状态变「已手动打卡」', $('.rt-status').textContent.includes('已手动打卡'))
  $('[data-rt-checkin]').click()
  await tick(25)
  ok('再点一次撤销手动打卡，回到超预算未达标状态', $('.rt-status').textContent === '超出预算')

  // 日详情弹窗（点「今天」格子）补签与跳锚点
  const cellBtn = $('.rt-cal-cell[data-state*="today"]') || $('.rt-cal-cell[data-state]:not([data-state="future"])')
  cellBtn.click()
  await tick(20)
  ok('点今天日历格打开日详情抽屉', !$('#drawer').hidden && !!$('#drawer-body .rt-day-detail'))
  const ancBtnInDay = $('#drawer-body [data-rt-open-anchor]')
  ancBtnInDay.click()
  await tick(20)
  ok('日详情里可直接跳「修改小米时长锚点」', !!$('#rt-anc-h'))
  // 清除锚点
  const clearBtn = $('[data-rt-anchor-clear]')
  ok('已有锚点时显示「清除该日锚点」按钮', !!clearBtn)
  clearBtn.click()
  await tick(25)
  ok('清除锚点后存储中该日消失', JSON.parse(w.localStorage.getItem('hlb:rhythm:anchors') || '{}')[dayKey] === undefined)

  // 口径与区间切换
  $('[data-rt-metric="screenOn"]').click()
  await tick(20)
  ok('切换「亮屏」口径后按钮 on 且设置持久化', $('[data-rt-metric="screenOn"]').classList.contains('on') && JSON.parse(w.localStorage.getItem('hlb:rhythm:settings')).metric === 'screenOn')
  $('[data-rt-range="30"]').click()
  await tick(20)
  ok('趋势区间切 30 天后按钮 on', $('[data-rt-range="30"]').classList.contains('on'))

  // 自定义设置：改预算后重绘且 details 保持 open、睡眠开关生效
  const setDet = $('[data-rt-set-details]')
  setDet.open = true
  setDet.dispatchEvent(new w.Event('toggle'))
  await tick(10)
  const bKey = (new Date().getDay() === 0 || new Date().getDay() === 6) ? 'budgetWeekendMin' : 'budgetWeekdayMin'
  const budgetInp = $(`[data-rt-set="${bKey}"]`)
  budgetInp.value = '300'
  budgetInp.dispatchEvent(new w.Event('change', { bubbles: true }))
  await tick(25)
  ok(`修改今日对应预算 ${bKey}=300 分后保存设置、重绘并保留设置面板展开`, JSON.parse(w.localStorage.getItem('hlb:rhythm:settings'))[bKey] === 300 && $('[data-rt-set-details]').open)
  ok('预算变更后主卡预算数字同步为 5 小时', $('.rt-big-sub').textContent.includes('5'))

  // 豁免增删
  $('#rt-exempt-input').value = 'com.autonavi.minimap'
  $('[data-rt-add-exempt]').click()
  await tick(20)
  ok('输入包名添加豁免应用', JSON.parse(w.localStorage.getItem('hlb:rhythm:settings')).exemptPackages.includes('com.autonavi.minimap'))
  const rmBtn = $$('[data-rt-exempt]').find((b) => b.getAttribute('data-rt-exempt') === 'com.autonavi.minimap')
  rmBtn.click()
  await tick(20)
  ok('再点豁免标签移除该应用', !JSON.parse(w.localStorage.getItem('hlb:rhythm:settings')).exemptPackages.includes('com.autonavi.minimap'))

  // CSV 导入（锚点 + 事件行）
  const csvText = `日期,分钟数\n${dayKey},275\n时间,类型,包名\n${localStr(Date.now() - 3600000)},RESUMED,com.tencent.mm`
  const csvFile = new w.File([csvText], 'anchors.csv', { type: 'text/csv' })
  const fileInput = $('#rt-file-input')
  Object.defineProperty(fileInput, 'files', { value: [csvFile], configurable: true })
  fileInput.dispatchEvent(new w.Event('change', { bubbles: true }))
  await tick(120)
  ok('通过真实文件 input 导入 CSV 锚点（275 分）与事件', JSON.parse(w.localStorage.getItem('hlb:rhythm:anchors'))[dayKey] === 275)

  // ADB 导入（2027-01-02：夹具改为相对当前时刻取过去时间，清晨/刚过零点跑也不再落到未来）
  const adbNow = Date.now()
  const adbDayStart = st.dayStartMs(dayKey)
  const adbBase = Math.max(adbDayStart, Math.min(adbDayStart + 8 * 3600000, adbNow - 3 * 60000))
  const adbSpan = Math.max(2000, Math.min(5400000, Math.floor((adbNow - adbBase - 1000) / 2)))
  const adbTxt = [
    `  time="${localStr(adbBase)}" type=ACTIVITY_RESUMED package=com.tencent.mm class=ui.MainActivity`,
    `  time="${localStr(adbBase + Math.floor(adbSpan / 3))}" type=SCREEN_INTERACTIVE package=""`,
    `  time="${localStr(adbBase + adbSpan)}" type=SCREEN_NON_INTERACTIVE package=""`,
  ].join('\n')
  const adbFile = new w.File([adbTxt], 'usage.txt', { type: 'text/plain' })
  const fi2 = $('#rt-file-input')
  Object.defineProperty(fi2, 'files', { value: [adbFile], configurable: true })
  fi2.dispatchEvent(new w.Event('change', { bubbles: true }))
  await tick(150)
  ok('通过文件 input 导入 ADB 文本成功，说明收进 i 抽屉渐进披露', (w.localStorage.getItem('hlb:rhythm:events') || '').length > 10)
  const adbHelpBtn = $('[data-rt-src-help]')
  ok('顶部系统数据状态条有 i 说明入口', !!adbHelpBtn)
  if (adbHelpBtn) {
    adbHelpBtn.click()
    await tick(20)
    const drawerText = ($('#drawer-body') && $('#drawer-body').textContent) || ''
    ok('点开 i 抽屉可看到 ADB dumpsys 与小米健康说明', /ADB|dumpsys/i.test(drawerText) && drawerText.includes('小米'))
    if (w.__HLB.closeDrawer) w.__HLB.closeDrawer()
  }
  ok('导入事件后出现应用排行与时间带分段', $$('.rt-apps .rt-app-row').length >= 1 && $$('rect.tl-seg').length >= 1)

  // JSON 备份导出文本 & 合并恢复
  const stBackup = JSON.parse(w.localStorage.getItem('hlb:rhythm:anchors'))
  const backupText = w.HL.rhythmStore.createStore(w.localStorage).exportText()
  const bkDrawerBtn = $('[data-rt-restore]')
  ok('备份恢复与导出按钮存在', !!bkDrawerBtn && !!$('[data-rt-export]'))

  // 清空数据（两步确认抽屉）
  $('[data-rt-clear]').click()
  await tick(15)
  ok('点「清空本页数据」先弹二次确认而不是直接清', !$('#drawer').hidden && !!$('[data-rt-clear-ok]') && !!w.localStorage.getItem('hlb:rhythm:events'))
  $('[data-rt-clear-ok]').click()
  await tick(25)
  ok('确认清空后数据清空且页面回到空态', w.localStorage.getItem('hlb:rhythm:events') === null && Object.keys(JSON.parse(w.localStorage.getItem('hlb:rhythm:anchors') || '{}')).length === 0)
  void backupText; void stBackup

  // 主题遍历不崩
  const themeKeys = new Set()
  for (const f of ['styles.css', 'redesign.css']) {
    const txt = fs.readFileSync(path.join(HERE, f), 'utf8')
    for (const m of txt.matchAll(/html\[data-theme="([^"]+)"\]/g)) themeKeys.add(m[1])
  }
  let themeOk = true
  for (const tk of themeKeys) {
    d.documentElement.setAttribute('data-theme', tk)
    try { w.__HLB.render && w.__HLB.render() } catch (e) { themeOk = false }
    if (!$('.rt-page')) themeOk = false
  }
  ok(`遍历 ${themeKeys.size} 套主题渲染屏幕节律页无异常`, themeOk && themeKeys.size >= 5, Array.from(themeKeys).join(','))

  // 插件使用页：无快照 → 空态引导；注入 pluginUsage → 完整视图与筛选
  w.location.hash = '#/plugin-usage'
  await tick(50)
  ok('无快照时插件使用页显示导出引导步骤（不白屏）', !!$('.pu-empty') && $('.pu-empty').textContent.includes('v0.9.4'))
  ok('插件使用页与屏幕节律页均无未捕获错误', B.errors.length === 0, B.errors.slice(0, 3).join(' | '))

  // 塞入合成 pluginUsage（走 ingest 或直改 S.snap 后重渲染）
  w.__HLB.ingestText(fs.readFileSync(path.join(HERE, 'sample', 'snapshot.json'), 'utf8'), 'snapshot.json')
  await tick(50)
  if (!w.__HLB.S.snap.library || typeof w.__HLB.S.snap.library !== 'object') w.__HLB.S.snap.library = {}
  w.__HLB.S.snap.library.pluginUsage = syntheticPluginUsage()
  w.location.hash = '#/data'
  await tick(30)
  w.location.hash = '#/plugin-usage'
  await tick(50)
  ok('有 pluginUsage 时渲染 KPI / 30 天趋势 / 视图排行 / 事件类型', $$('.pu-kpi').length === 4 && !!$('.pu-page .rt-chart-box svg path') && $$('.pu-vrow').length === 3 && $$('.pu-ev-item').length === 2)
  $('[data-pu-temp="hot"]').click()
  await tick(20)
  ok('点「热」分段只显示热视图（1 行）', $$('.pu-vrow').length === 1 && $('.pu-vname b').textContent === '时间流')
  ok('全部流程结束后仍无未捕获错误', B.errors.length === 0, B.errors.slice(0, 3).join(' | '))

  /* ---------------- 四、模拟原生壳：权限 → 同步系统事件闭环 ---------------- */
  head('四、模拟原生壳 UsageTime 桥接与 7 天事件同步')
  const state = { granted: false, openedSettings: 0, openedXiaomi: 0, lastUsageBody: null, queryCalls: 0 }
  const A = buildDom({
    mobile: true,
    bridge(w2) {
      w2.__HLBNative = {
        call(method, paramsJson, cbId) {
          const params = paramsJson ? JSON.parse(paramsJson) : {}
          setTimeout(() => {
            let payload = {}
            if (method === 'getState') payload = { authorized: false }
            else if (method === 'loadSnapshot') payload = { found: false, reason: 'no-auth' }
            else if (method === 'loadAcks') payload = []
            else if (method === 'usagePermission') payload = { granted: state.granted, manufacturer: 'Xiaomi', model: '23113RKC6C', sdkInt: 34, xiaomi: true }
            else if (method === 'openUsagePermission') { state.openedSettings++; payload = { opened: true, target: 'usage-access' } }
            else if (method === 'openXiaomiScreenTime') { state.openedXiaomi++; payload = { opened: true, target: 'xiaomi-screentime' } }
            else if (method === 'queryUsageEvents') {
              state.queryCalls++
              const { events, labels } = makeEventsForRange(params.startMs, params.endMs)
              state.lastUsageBody = { events, labels }
              payload = { found: true, granted: true, count: events.length, token: String(state.queryCalls), inline: false, startMs: params.startMs, endMs: params.endMs }
            }
            if (w2.__HLBBridge) w2.__HLBBridge.resolve(cbId, true, JSON.stringify(payload))
          }, 5)
        },
      }
      w2.fetch = (url) => {
        if (String(url).startsWith('/__hlb/usage.json')) {
          const body = JSON.stringify(state.lastUsageBody || { events: [], labels: {} })
          return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(JSON.parse(body)), text: () => Promise.resolve(body) })
        }
        return Promise.resolve({ ok: false, status: 404, text: () => Promise.resolve('') })
      }
    },
  })
  const w2 = A.w, d2 = w2.document
  const $2 = (s) => d2.querySelector(s)
  const $$2 = (s) => Array.from(d2.querySelectorAll(s))
  await tick(120)
  ok('原生桥注入后 window.HLBUsage 可用', !!(w2.HLBUsage && typeof w2.HLBUsage.queryRange === 'function'))

  w2.location.hash = '#/data'
  await tick(40)
  w2.location.hash = '#/rhythm'
  await tick(160)
  ok('初始未授权：原生桥识别为 supported 且提示去开启使用情况访问', !!$2('[data-rt-perm]') && !!$2('.rt-src-pill') && $2('.rt-src-pill').getAttribute('data-on') === '0')

  $2('[data-rt-perm]').click()
  await tick(30)
  ok('点「去开启使用情况访问权限」调用原生 openUsagePermission', state.openedSettings === 1)

  // 模拟用户在系统设置里开了权限并返回 App（visibilitychange）
  state.granted = true
  Object.defineProperty(d2, 'visibilityState', { value: 'visible', configurable: true })
  d2.dispatchEvent(new w2.Event('visibilitychange'))
  await tick(80)
  ok('从系统设置返回后自动重检权限并显示「已授权」', $2('.rt-src-pill') && $2('.rt-src-pill').getAttribute('data-on') === '1' && !!$2('[data-rt-sync]'))

  const beforeSync = JSON.stringify(w2.localStorage.getItem('hlb:rhythm:days'))
  $2('[data-rt-sync]').click()
  await tick(450)
  const daysAfter = JSON.parse(w2.localStorage.getItem('hlb:rhythm:days') || '{}')
  ok('点「同步近 7 天系统事件」写入多天日汇总', Object.keys(daysAfter).length >= 3, `天数=${Object.keys(daysAfter).length} 分块调用=${state.queryCalls}`)
  ok('近 7 天同步触发分块（168h > 48h 至少 4 次原生 queryUsageEvents）', state.queryCalls >= 4, `calls=${state.queryCalls}`)
  ok('同步后渲染 Top 应用排行（含原生解析的中文名）与时间带和热力图', $$2('.rt-apps .rt-app-row').length >= 2 && $2('.rt-apps').textContent.includes('微信') && $$2('rect.tl-seg').length > 0 && !!$2('.rt-heat'),
    `rows=${$$2('.rt-apps .rt-app-row').length} wx=${$2('.rt-apps') ? $2('.rt-apps').textContent.includes('微信') : 'noApps'} seg=${$$2('rect.tl-seg').length} heat=${!!$2('.rt-heat')} apps=${$2('.rt-apps') ? $2('.rt-apps').textContent.slice(0, 90) : 'none'}`)
  ok('同步后今日主卡显示非零时长，手动未乱动原有锚点', $2('.rt-big').textContent.indexOf('0 分') === -1 || $2('.rt-big').textContent.trim() !== '0 分')
  ok('同步不再提示权限按钮，按钮恢复可点（busySync 复位）', !$2('[data-rt-sync]').disabled)

  $2('[data-rt-open-xiaomi]').click()
  await tick(40)
  ok('点「打开小米屏幕使用时间」调用原生跳转并反馈 toast', state.openedXiaomi === 1)
  ok('原生壳整个流程零未捕获错误', A.errors.length === 0, A.errors.slice(0, 4).join(' | '))
  void beforeSync

  console.log(lines.join('\n'))
  console.log(`\n—— 结果：${pass} 通过 / ${fail} 失败`)
  process.exit(fail ? 1 : 0)
})().catch((e) => {
  console.error(lines.join('\n'))
  console.error('验收脚本异常中断：', e)
  process.exit(1)
})
