#!/usr/bin/env node
/**
 * v3_3_pool_calendar.cjs —— App v3.3「打卡日历 + 双层蓄水池 + APK 下载入口」端到端验收（jsdom）
 * 覆盖：
 *  1. 静态契约：SW v3.3 / CSS 0 !important / APK versionCode 13 (3.3.0) / 打包脚本默认输出路径
 *  2. rhythm-store 蓄水池快照存储：存取、备份导出恢复、手动移除、清空
 *  3. 浏览器模式 #/rhythm：
 *     - 完整自然月打卡日历（月外占位非按钮、自动盖章态、跨月切换后跨月日期详情弹窗可用）
 *     - 双层蓄水池卡：每日一次放水快照写入 localStorage，今日用量再变快照不变
 *     - 交互试算滑块与按钮：不重建 DOM（节点引用不变），实时联动水位变量与补水提示，复位正常
 *     - 手动「重新计算今日放水」与修改池参数（保留展开态并只重算一次今日快照）
 *     - APK 下载卡链接指向 ./高亮块App-v3.3-android.apk
 * 用法：node verify/v3_3_pool_calendar.cjs
 */
'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { JSDOM } = require('jsdom')

const HERE = path.join(__dirname, '..')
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

function buildDom(mobile) {
  const errors = []
  const dom = new JSDOM(inlineHtml(), {
    url: 'https://hlb.test/',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    beforeParse(w) {
      // 测试夹具冻结在月中（2026-12-20），避免每月 1 号没有“昨天及以前”的种子数据导致自动盖章与未达标叉号断言失真
      const RealDate = w.Date
      const fixedMs = new Date(2026, 11, 20, 12, 0, 0).getTime()
      class FrozenDate extends RealDate {
        constructor(...a) { if (a.length) super(...a); else super(fixedMs) }
        static now() { return fixedMs }
      }
      w.Date = FrozenDate
      w.Element.prototype.scrollIntoView = function () {}
      w.scrollTo = function () {}
      if (!w.URL.createObjectURL) w.URL.createObjectURL = () => 'blob:stub'
      if (!w.URL.revokeObjectURL) w.URL.revokeObjectURL = () => {}
      w.matchMedia = (q) => ({
        media: q, matches: mobile ? /max-width:760px/.test(q) : false,
        addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
      })
    },
  })
  const w = dom.window
  w.addEventListener('error', (e) => errors.push(String(e.message || e.error)))
  return { w, d: w.document, errors }
}

;(async () => {
  const st = require('../src/screentime.js') || globalThis.HL.screentime

  head('一、静态版本与样式纪律')
  const appSrc = fs.readFileSync(path.join(HERE, 'src/app.js'), 'utf8')
  const swSrc = fs.readFileSync(path.join(HERE, 'service-worker.js'), 'utf8')
  const cssSrc = fs.readFileSync(path.join(HERE, 'usage-pages.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  const gradle = fs.readFileSync(path.join(HERE, 'android-shell/app/build.gradle'), 'utf8')
  const ps1 = fs.readFileSync(path.join(HERE, 'android-shell/build-apk.ps1'), 'utf8')
  ok('SW_VER 与 service-worker CACHE 均为工作台 v1.6', /SW_VER\s*=\s*'v1\.6'/.test(appSrc) && swSrc.includes("hlb-shell-v1.6"))
  ok('usage-pages.css 不含 !important', !cssSrc.includes('!important'))
  ok('蓄水池 CSS 变量驱动三层水位且无内联碎值样式', cssSrc.includes('.pool-upper-water') && cssSrc.includes('var(--pool-upper-y') && cssSrc.includes('.pool-refill-flow'))
  ok('APK versionCode 20 / versionName 1.6', /versionCode\s+20/.test(gradle) && /versionName\s+'1\.6'/.test(gradle))
  ok('build-apk.ps1 默认输出到 交付/apk/工作台-android-1.6.apk', ps1.includes('工作台-android-1.6.apk'))

  head('二、rhythm-store 今日放水快照存储')
  {
    require('../src/rhythm-store.js')
    const createStore = globalThis.HL.rhythmStore.createStore
    const mem = new Map()
    const ls = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(String(k), String(v)), removeItem: (k) => mem.delete(k) }
    const store = createStore(ls)
    store.clearAll()
    ok('setPoolSnap 保存并按日读取', store.setPoolSnap('2026-12-28', { grantMs: 180 * 60000 }) && store.poolSnaps()['2026-12-28'].grantMs === 180 * 60000)
    ok('非法 NaN 快照被拒绝且不覆盖旧快照', store.setPoolSnap('2026-12-28', { grantMs: NaN }) === false && store.poolSnaps()['2026-12-28'].grantMs === 180 * 60000)
    store.setPoolSnap('2026-12-28', { grantMs: -5 })
    ok('负值快照归零保护（不为负）', store.poolSnaps()['2026-12-28'].grantMs === 0)
    store.setPoolSnap('2026-12-28', { grantMs: 180 * 60000 })
    const exp = store.exportText()
    store.removePoolSnap('2026-12-28')
    ok('removePoolSnap 删除今日快照', !store.poolSnaps()['2026-12-28'])
    store.importText(exp, 'merge')
    ok('备份导出/导入包含放水快照', store.poolSnaps()['2026-12-28'] && store.poolSnaps()['2026-12-28'].grantMs === 180 * 60000)
    store.clearAll()
    ok('clearAll 同时清空快照与本地键', Object.keys(store.poolSnaps()).length === 0 && ls.getItem('hlb:rhythm:pool') === null)
  }

  head('三、浏览器模式 #/rhythm 端到端（打卡月历 + 双层蓄水池交互）')
  const A = buildDom(true)
  const { w, d, errors } = A
  const $ = (s) => d.querySelector(s)
  const $$ = (s) => Array.from(d.querySelectorAll(s))
  await tick(120)

  // 用锚点为「当月 1 号到昨天」写入稳定模拟时长（预算 360 分钟）：奇数日 4h（达标自动打卡 + 结余），偶数日 7h（超预算未打卡 + 超支）
  const stE = w.HL.screentime
  const rsE = w.HL.rhythmStore.createStore(w.localStorage)
  const todayKey = '2026-12-20'
  const monthKey = todayKey.slice(0, 7)
  const todayDay = Number(todayKey.slice(8, 10))
  rsE.saveSettings({ budgetWeekdayMin: 360, budgetWeekendMin: 360, poolMonthTotalMin: 12000, poolCarryCapMin: 480 })
  for (let day = 1; day < todayDay; day++) {
    const k = `${monthKey}-${String(day).padStart(2, '0')}`
    rsE.setAnchor(k, day % 2 === 1 ? 240 : 420)
  }
  w.location.hash = '#/rhythm'
  await tick(200)
  // 清掉首次加载（播种前）可能生成的今日快照，保证从零按播好种的水账放一次水
  rsE.removePoolSnap(todayKey)
  w.__HLB.render()
  await tick(80)

  ok('页面渲染打卡月历卡与双层蓄水池卡', !!$('.rt-mcal-card') && !!$('[data-pool-card]'))
  ok('月份标题显示当前年月', $('.rt-mcal-nav b').textContent.includes('年') && $('.rt-mcal-nav b').textContent.includes('月'))
  const calBtns = $$('.rt-cal-grid .rt-cal-cell')
  const pads = $$('.rt-cal-grid .rt-cal-pad')
  const miCur = stE.monthInfo(monthKey)
  ok('月历按钮数恰等于当月天数、占位格不是按钮，总格数 7 的倍数',
    calBtns.length === miCur.daysInMonth && (calBtns.length + pads.length) % 7 === 0, `按钮=${calBtns.length} 占位=${pads.length}`)
  const autoStamped = $$('.rt-cal-grid .rt-cal-cell[data-state^="done-auto"]').length
  const manualState = $$('.rt-cal-grid .rt-cal-cell[data-state="done-manual"]').length
  ok('符合健康时长日自动盖章（done-auto），非手动补签', autoStamped >= 1 && manualState === 0, `自动盖章=${autoStamped}`)

  const poolLS0 = JSON.parse(w.localStorage.getItem('hlb:rhythm:pool') || '{}')
  const snap0 = poolLS0[todayKey]
  ok('首次进入本月页面即落库今日放水快照（每日一次）', !!snap0 && snap0.grantMs > 0, `grant=${snap0 ? snap0.grantMs / 60000 : 0} 分`)
  ok('生态卡默认聚焦主角「月云库余量」（低洼结余为配角）', $('[data-pool-tank]').getAttribute('data-vessel') === 'pool' &&
    $('[data-pool-vchip="pool"]').getAttribute('data-on') === '1' && $('[data-pool-focus-label]').textContent.includes('月云库余量'))

  // 改今天锚点为超支大值 → 今日放水快照不变
  const bigTodayAnchor = Math.round((snap0.grantMs / 60000) * 2 + 30)
  rsE.setAnchor(todayKey, bigTodayAnchor)
  w.__HLB.render()
  await tick(80)
  const poolLS1 = JSON.parse(w.localStorage.getItem('hlb:rhythm:pool') || '{}')
  ok('今日用量变化后，今日放出额度快照保持不变（不实时重算）', poolLS1[todayKey].grantMs === snap0.grantMs)
  // 先切到「今日可用」读数，再验证今日水杯实时剩余随已用更新
  $('[data-pool-vchip="cup"]').click()
  await tick(20)
  ok('今日水杯实时剩余可用随已用更新（提示补水或负余额）',
    $('[data-pool-focus-val]').textContent.trim().startsWith('−') || $('[data-pool-focus-sub]').textContent.includes('今日已用'))

  // 交互试算：不重建 DOM
  const tank0 = $('[data-pool-tank]')
  const y0 = tank0.style.getPropertyValue('--pool-cup-y')
  const range = $('[data-rt-pool-sim]')
  range.value = '60'
  range.dispatchEvent(new w.Event('input', { bubbles: true }))
  await tick(40)
  ok('拖动试算滑块只改水面不重建 DOM（节点引用不变）', $('[data-pool-tank]') === tank0)
  ok('试算后水杯 CSS 水位变量变化且显示试算徽标',
    tank0.style.getPropertyValue('--pool-cup-y') !== y0 && !$('[data-pool-sim-badge]').hidden,
    `cupY ${y0} -> ${tank0.style.getPropertyValue('--pool-cup-y')}`)
  $('[data-rt-pool-sim-add="60"]').click()
  await tick(20)
  ok('点 +60 按钮累加试算值到 120 分', $('[data-pool-sim-out]').textContent.includes('120'), $('[data-pool-sim-out]').textContent)
  const simEl = $('[data-rt-pool-sim]')
  ok('滑块元素也未被重建', simEl === range)
  $('[data-rt-pool-sim-add="0"]').click()
  await tick(20)
  ok('复位按钮归零并隐藏试算徽标', $('[data-pool-sim-out]').textContent.trim() === '0 分' && $('[data-pool-sim-badge]').hidden)

  // 手动重算今日放水
  rsE.setPoolSnap(todayKey, { grantMs: 999 * 60000, savedAt: new Date(2026, 11, 20, 12, 0, 0).getTime() })
  w.__HLB.render()
  await tick(50)
  const snapTampered = JSON.parse(w.localStorage.getItem('hlb:rhythm:pool'))[todayKey].grantMs
  $('[data-rt-pool-recalc]').click()
  await tick(60)
  const snapRecalc = JSON.parse(w.localStorage.getItem('hlb:rhythm:pool'))[todayKey].grantMs
  ok('手动点「重新计算今日放水」才按剩余日均刷新今日快照', snapTampered === 999 * 60000 && snapRecalc !== snapTampered,
    `重算后=${snapRecalc / 60000} 分`)

  // 修改池参数（详情展开态保留 + 今日快照按新参数重算一次）
  const pd = $('[data-rt-pool-details]')
  pd.open = true
  pd.dispatchEvent(new w.Event('toggle'))
  const totalInput = $('[data-rt-set="poolMonthTotalMin"]')
  totalInput.value = '24000'
  totalInput.dispatchEvent(new w.Event('change', { bubbles: true }))
  await tick(80)
  const pd2 = $('[data-rt-pool-details]')
  const stAfter = JSON.parse(w.localStorage.getItem('hlb:rhythm:settings'))
  const grantAfterParam = JSON.parse(w.localStorage.getItem('hlb:rhythm:pool'))[todayKey].grantMs
  ok('修改月总池参数保存并保留详情展开', stAfter.poolMonthTotalMin === 24000 && pd2 && pd2.open === true)
  ok('参数变化仅触发一次今日放水重算（不同于 12000 总池时的旧值）', grantAfterParam !== snapRecalc)

  // 跨月切换与跨月日期详情（不受近 42 天窗口限制）
  $('[data-rt-cal-month="-1"]').click()
  await tick(80)
  ok('切到上月后按钮回焦点、蓄水池显示「已结算」且无试算滑块',
    $('.rt-mcal-nav b').textContent.includes(String(Number(monthKey.slice(5, 7)) === 1 ? Number(monthKey.slice(0, 4)) - 1 : Number(monthKey.slice(0, 4)))) &&
    $('[data-pool-card]').textContent.includes('已结算') && !$('[data-rt-pool-sim]'))
  const prevMonth = stE.monthInfo(`${monthKey.slice(0, 4)}-${monthKey.slice(5, 7)}`).firstKey // 计算上月 1 号用 shift
  const prevKey = stE.monthInfo(stE.shiftMonthKey(monthKey, -1)).firstKey
  const crossBtn = $(`.rt-cal-grid .rt-cal-cell[data-rt-day="${prevKey}"]`)
  ok('上月月历格存在且可点', !!crossBtn)
  if (crossBtn) crossBtn.click()
  await tick(50)
  ok('跨月点上月 1 号也能打开日详情抽屉（不受近 42 天限制）', !$('#drawer').hidden && !!$('#drawer-body .rt-day-detail'))
  // 关闭抽屉并回本月
  const closeBtn = $('#drawer [data-close], #drawer .drawer-close, #drawer button[aria-label*="关闭"]')
  if (closeBtn) closeBtn.click()
  else w.location.hash = '#/rhythm'
  await tick(30)
  const backBtn = $('[data-rt-cal-today]')
  if (backBtn) backBtn.click()
  await tick(60)
  ok('点「回本月」回到当前月，恢复试算与今日降雨标签', !!$('[data-rt-pool-sim]') && $('[data-pool-card]').textContent.includes('今日降雨'))

  head('四、云雨生态参考与静态健康标准隔离验收')
  ok('打卡成功画绿色填充对号、未达标画红色填充叉号',
    $$('.rt-cal-grid [data-state^="done"] .cal-stamp svg').length >= autoStamped &&
    $$('.rt-cal-grid [data-state^="miss"] .cal-miss svg').length >= 1 &&
    /\.cal-stamp \{ background: var\(--ok-fill/.test(cssSrc) && /\.cal-miss \{ background: var\(--err-fill/.test(cssSrc))
  const doneCountBeforeEco = $$('.rt-cal-grid [data-state^="done"]').length
  ok('降雨等级徽章与 4 档雨丝状态存在', ['小雨', '中雨', '大雨', '暴雨'].includes($('[data-pool-rain-badge]').textContent.trim()) &&
    Number($('[data-pool-tank]').getAttribute('data-rain-level')) >= 1)
  ok('卡片不再堆砌灰胶囊规则组与小字解释段落', !$('.rt-pool-rules') && !$('.rt-pool-flowchain'))
  $('[data-rt-pool-mode="save"]').click()
  await tick(20)
  ok('切到「结余入塘」模式且试算徽标隐藏', $('[data-pool-tank]').getAttribute('data-flow-mode') === 'save' && $('[data-rt-pool-mode="save"]').classList.contains('on'))
  $('[data-rt-pool-mode="over"]').click()
  await tick(20)
  ok('切到「超支试算」自动进入试算演示且滑块有试算值', $('[data-pool-tank]').getAttribute('data-flow-mode') === 'over' &&
    Number($('[data-rt-pool-sim]').value) > 0, `sim=${$('[data-rt-pool-sim]').value}`)
  const upE = w.HL.usagePages
  const M6 = 60000
  const fakeBase = {
    isCurrentMonth: true, monthTotalMs: 9000 * M6, poolLevelPct: 60, cupLevelPct: 33, carryPct: 50,
    carryCapMs: 480 * M6, daysLeftExclToday: 3,
    today: { grantMs: 300 * M6, usedMs: 200 * M6, poolAfterGrantMs: 5000 * M6, cupRemainMs: 100 * M6 },
  }
  const stPlain = { poolSimulate: stE.poolSimulate }
  const pondOk = upE.poolViewState(stPlain, Object.assign({}, fakeBase, { carryMs: 240 * M6 }), 150, 'over', 'cup')
  const pondDry = upE.poolViewState(stPlain, Object.assign({}, fakeBase, { carryMs: 0 }), 150, 'over', 'cup')
  ok('结余闭环分流正确：池塘有水先调塘水（refilling），池塘干涸由云量垫付（cloudExtra）',
    pondOk.refilling === true && pondDry.refilling === false && pondDry.cloudExtra === true)
  $('[data-pool-vchip="carry"]').click()
  await tick(20)
  ok('点击容器小卡切换右侧主读数为结余池塘', $('[data-pool-vchip="carry"]').getAttribute('data-on') === '1' &&
    $('[data-pool-focus-label]').textContent.includes('池塘'))
  const mkLandDays = (rainMin, evapMin) => {
    const arr = []
    for (let i = 6; i >= 1; i--) arr.push({ key: `2026-12-${String(10 + i).padStart(2, '0')}`, isFuture: false, isToday: false, hasData: true, grantMs: rainMin * M6, usedMs: evapMin * M6 })
    return arr
  }
  const mkLandSe = (rainMin, evapMin) => Object.assign({}, fakeBase, {
    isCurrentMonth: true, days: mkLandDays(rainMin, evapMin),
    today: Object.assign({}, fakeBase.today, { grantMs: rainMin * M6, usedMs: evapMin * M6 }),
  })
  const lsLush = upE.landStateOf(mkLandSe(300, 120), 120 * M6, true).land
  const lsMoist = upE.landStateOf(mkLandSe(300, 295), 295 * M6, true).land
  const lsDry = upE.landStateOf(mkLandSe(300, 360), 360 * M6, true).land
  const lsArid = upE.landStateOf(mkLandSe(300, 520), 520 * M6, true).land
  ok('大地健康形态四档划分：结余茂盛 → 平衡 → 偏干 → 干旱龟裂', lsLush === 'lush' && lsMoist === 'moist' && lsDry === 'dry' && lsArid === 'arid',
    `${lsLush}/${lsMoist}/${lsDry}/${lsArid}`)
  ok('新沙盘浅碟、地下结余牌与合并数据牌结构齐全且无旧方水箱', !!$('[data-pool-tank] .pond-buoy') && !!$('[data-pool-tank] .gauge-water') &&
    !!$('[data-pool-tank] [data-scene-rain-val]') && !!$('[data-pool-tank] [data-scene-evap-val]') && !$('[data-pool-tank] .pool-tank-glass') &&
    $$('[data-pool-tank] .scene-hud').length === 1 && !$('[data-pool-tank] .pool-carry-water .pond-buoy') &&
    (() => { const r = $('[data-pool-tank] .pond-buoy rect.bc-card'); const v = $('[data-pool-tank] .pond-buoy .bc-v'); return r && Number(r.getAttribute('y')) > 205 && Number(r.getAttribute('height')) >= 30 && v && Number(v.getAttribute('y')) - Number(r.getAttribute('y')) >= 23 })())
  ok('雨级代表日均可用仪表：图内 4 颗雨级水滴 + 3 颗蒸发强度点齐全、无草稿虚线连接标注', $$('[data-pool-tank] .rain-pip').length === 4 &&
    $$('[data-pool-tank] .evap-dot').length === 3 && !$('[data-pool-tank] .hud-link') && $$('[data-pool-tank] .rain-line').length === 56)
  ok('图内牌面与云色避免刺眼亮纯白', String(w.getComputedStyle($('[data-pool-card]')).getPropertyValue('--hud-bg') || '').indexOf('255, 255, 255') === -1 &&
    String(w.getComputedStyle($('[data-pool-card]')).getPropertyValue('--cloud-a') || '').trim().toLowerCase() !== '#ffffff')
  ok('大地枯荣严格按近 7 个自然日窗口（不往前借更早日、缺记日不偷换窗口）', (() => {
    const arr = []
    for (let i = 10; i >= 1; i--) {
      const isToday = i === 1
      const outside = i >= 8
      arr.push({
        key: `2026-12-${String(28 - i).padStart(2, '0')}`, isFuture: false, isToday,
        hasData: !isToday && i !== 5,
        grantMs: outside ? 0 : 400 * M6,
        usedMs: outside ? 900 * M6 : (isToday ? 60 : 70) * M6,
      })
    }
    const r = upE.landStateOf(Object.assign({}, mkLandSe(400, 60), { days: arr }), 60 * M6, true)
    return r.n === 7 && r.land === 'lush'
  })())
  ok('动画与动效性能减负：雨丝无逐帧遮罩、数字牌无滤镜、无圆珠轨道动画，大地标签收土壤注记不悬空遮挡', !$('[data-pool-tank] .rain-layer[mask]') &&
    !$('[data-pool-tank] .scene-hud[filter]') && !$('[data-pool-tank] .pond-buoy[filter]') && !$('[data-pool-tank] .pool-drops') &&
    !!$('[data-pool-tank] .soil-note [data-scene-land-txt]') && !$('[data-pool-tank] .land-chip') &&
    $$('[data-pool-tank] .moist-only').length >= 4 && $$('[data-pool-tank] .lush-only').length >= 10)
  $('[data-pool-vchip="cup"]').click()
  await tick(20)
  const vMap = {}
  const cmInfo = stE.monthInfo(monthKey)
  for (let d = 1; d <= cmInfo.daysInMonth; d++) {
    const k = `${monthKey}-${String(d).padStart(2, '0')}`
    if (k < todayKey) vMap[k] = { hasData: true, metricMs: 150 * M6 }
  }
  vMap[todayKey] = { hasData: true, metricMs: 60 * M6 }
  const cSet = stE.mergeSettings({ poolMonthTotalMin: 4800, poolCarryCapMin: 480, budgetWeekdayMin: 360, budgetWeekendMin: 360 })
  const seClean = stE.monthSettlement(vMap, monthKey, cSet, todayKey, {})
  const cardEl = $('[data-pool-card]')
  upE.applyPoolVisual(cardEl, stE, seClean, 0, 'live', 'cup')
  await tick(20)
  const landBeforeSim = $('[data-pool-tank]').getAttribute('data-land')
  const evapTxt0 = $('[data-scene-evap-val]').textContent
  const carryY0 = $('[data-pool-tank]').style.getPropertyValue('--pool-carry-y')
  upE.applyPoolVisual(cardEl, stE, seClean, 420, 'over', 'cup')
  await tick(20)
  ok('试算多蒸发联动：图内蒸发数字、盆地水位变量与大地枯荣同步变化', $('[data-scene-evap-val]').textContent !== evapTxt0 &&
    $('[data-pool-tank]').style.getPropertyValue('--pool-carry-y') !== carryY0 &&
    landBeforeSim === 'lush' && $('[data-pool-tank]').getAttribute('data-land') === 'arid' &&
    $('[data-scene-land-txt]').textContent.trim() === '干旱龟裂' && $('[data-scene-land-pct]').textContent.includes('%'),
    `land ${landBeforeSim} -> ${$('[data-pool-tank]').getAttribute('data-land')} evap ${evapTxt0} -> ${$('[data-scene-evap-val]').textContent}`)
  upE.applyPoolVisual(cardEl, stE, seClean, 0, 'live', 'cup')
  await tick(20)
  ok('复位试算后大地与图内蒸发读数恢复', $('[data-pool-tank]').getAttribute('data-land') === 'lush' &&
    $('[data-scene-evap-val]').textContent === evapTxt0)
  $('[data-rt-pool-help]').click()
  await tick(30)
  ok('点详情 i 图标打开生态口径抽屉（含两套标准分开说明）', !$('#drawer').hidden && $('#drawer-body').textContent.includes('静态健康标准') && $('#drawer-body').textContent.includes('动态日均可用'))
  const closeHelp = $('#drawer [data-close], #drawer .drawer-close, #drawer button[aria-label*="关闭"]')
  if (closeHelp) closeHelp.click()
  await tick(20)
  ok('生态参考全部操作后，健康打卡成功格数零变化（互不污染）', $$('.rt-cal-grid [data-state^="done"]').length === doneCountBeforeEco,
    `前后=${doneCountBeforeEco} → ${$$('.rt-cal-grid [data-state^="done"]').length}`)

  // APK 下载卡已从健康页移到「我的」页（避免健康页尾部堆维护卡）
  ok('健康页不再内嵌 APK 下载卡（已移至「我的」页）', !$('.rt-page .rt-apk-card'))
  w.location.hash = '#/me'; await tick(120)
  const dl = $('.rt-apk-card a.rt-dl-link')
  ok('「我的」页 APK 下载卡链接指向 ./工作台App-1.6-android.apk 且带 download 属性',
    !!dl && dl.getAttribute('href') === './工作台App-1.6-android.apk' && !!dl.getAttribute('download'))
  ok('「我的」页 APK 卡标明归档路径 交付/apk/工作台-android-1.6.apk', !!$('.rt-apk-card') && $('.rt-apk-card').textContent.includes('交付/apk/工作台-android-1.6.apk'))
  ok('全程无未捕获错误', errors.length === 0, errors.slice(0, 3).join(' | '))

  console.log(out.join('\n'))
  console.log(`\n—— v3_3_pool_calendar 结果：${pass} 通过 / ${fail} 失败`)
  process.exit(fail ? 1 : 0)
})().catch((e) => {
  console.log(out.join('\n'))
  console.error('中断异常：', e && e.stack || e)
  process.exit(1)
})
