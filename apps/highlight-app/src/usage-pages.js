/**
 * usage-pages.js —— 「插件使用概况」与「屏幕节律」页面的纯 HTML/视图模型生成器（豆包工作 v3.2）
 *
 * 只负责把数据算成视图模型并产出 HTML 字符串（UMD，Node 可直接测结构），
 * 事件绑定、原生桥调用、存储读写由 app.js 里的薄控制器完成。
 */
;(function (root, factory) {
  const api = factory()
  if (typeof module === 'object' && module.exports) module.exports = api
  root.HL = Object.assign(root.HL || {}, { usagePages: api })
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict'

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
  const MIN = 60000
  const pad2 = (n) => String(n).padStart(2, '0')

  function stEngine() {
    const st = (typeof window !== 'undefined' && window.HL && window.HL.screentime) ||
      (typeof globalThis !== 'undefined' && globalThis.HL && globalThis.HL.screentime)
    if (!st) throw new Error('screentime.js 未加载')
    return st
  }

  function metricLabel(metric) {
    if (metric === 'screenOn') return '物理亮屏'
    if (metric === 'clean') return '有效使用 · 已剔除豁免'
    return '有效使用'
  }

  function corrSourceLabel(code) {
    if (code === 'direct-anchor') return '小米锚点直接对照'
    if (code === 'auto-offset') return '近期锚点智能偏移'
    if (code === 'manual-offset') return '固定偏移'
    return '未校准'
  }

  /* ------------------------------------------------------- 插件使用概况 */

  function pluginUsageHtml(opts) {
    const o = opts || {}
    const ic = typeof o.ic === 'function' ? o.ic : () => ''
    const lib = o.libUsage
    if (!lib || typeof lib !== 'object') {
      return `<div class="pu-page">
        <section class="rt-card pu-empty">
          <div class="pu-empty-ico">${ic('clock')}</div>
          <h3>插件使用情况还没同步过来</h3>
          <p>这个页面直接展示插件已有的「使用概况」模块（统计插件内各视图的停留时长与采集、复习等互动事件），不在 App 里重新造一套口径。</p>
          <ol class="pu-steps">
            <li>确认 Obsidian 里的「工作台 · 三插件合一」已升级到 <b>v0.9.4</b> 或更新版本</li>
            <li>到插件设置 → App 镜像 → 点「<b>立即导出</b>」生成一次新镜像</li>
            <li>回到这里点下方「刷新读取快照」（APK 内会自动重新扫描已授权目录）</li>
          </ol>
          <div class="rt-acts">
            <button class="mini primary" type="button" data-pu-refresh>${ic('updates')}<span>刷新读取快照</span></button>
            <button class="mini" type="button" data-pu-go-data>去数据页</button>
          </div>
          <p class="rt-note">如果插件刚升级、还没在视图里累积停留，导出后各指标会是 0，这是正常的——在插件视图里停留几分钟再导出就会增长。</p>
        </section>
      </div>`
    }

    const fmtS = (sec) => {
      const m = Math.round((Number(sec) || 0) / 60)
      if (m < 60) return m + ' 分'
      const h = Math.floor(m / 60), r = m % 60
      return r ? `${h} 小时 ${r} 分` : `${h} 小时`
    }
    const fmtShortS = (sec) => {
      const m = Math.round((Number(sec) || 0) / 60)
      const h = Math.floor(m / 60), r = m % 60
      return h ? (r ? `${h}时${r}分` : `${h}时`) : `${m}分`
    }
    const st = stEngine()
    const daily = Array.isArray(lib.daily) ? lib.daily : []
    const peakDaily = daily.reduce((mx, d) => Math.max(mx, Number(d.sec) || 0), 0)
    const avgDaily = daily.length ? daily.reduce((s, d) => s + (Number(d.sec) || 0), 0) / daily.length : 0
    const trend = st.smoothLineChart({
      points: daily.map((d) => ({
        label: d.date.slice(5),
        shortLabel: `${Number(d.date.slice(5, 7))}/${Number(d.date.slice(8, 10))}`,
        valueMs: (Number(d.sec) || 0) * 1000,
      })),
      width: 380, height: 188, gradId: 'puTrendGrad', aria: '插件使用时长趋势',
    })

    const allViews = Array.isArray(lib.topViews) ? lib.topViews : []
    const tf = o.tempFilter || 'all'
    const views = tf === 'all' ? allViews : allViews.filter((v) => v.temperature === tf)
    const maxViewSec = Math.max(1, ...allViews.map((v) => Number(v.seconds) || 0))
    const tempName = { hot: '热', warm: '温', cold: '冷' }
    const segBtn = (key, label) => `<button type="button" class="seg${tf === key ? ' on' : ''}" data-pu-temp="${key}">${label}</button>`

    const viewRows = views.length ? views.map((v, i) => {
      const w = Math.max(2, Math.round(((Number(v.seconds) || 0) / maxViewSec) * 100))
      return `<li class="pu-vrow">
        <div class="pu-vtop">
          <span class="pu-rank">${i + 1}</span>
          <span class="pu-vname"><b>${esc(v.label)}</b><small>${esc(v.moduleLabel || '')}${v.moduleLabel ? ' · ' : ''}今日 ${esc(fmtShortS(v.todaySeconds))}</small></span>
          <span class="pu-ttemp" data-temp="${esc(v.temperature)}">${tempName[v.temperature] || '温'}</span>
          <b class="pu-vsec">${esc(fmtS(v.seconds))}</b>
        </div>
        <div class="pu-vtrack"><i data-temp="${esc(v.temperature)}" style="width:${w}%"></i></div>
      </li>`
    }).join('') : `<li class="rt-quiet">这个温度分组下暂无排行数据（最多展示总停留 Top ${allViews.length || 16} 视图）。</li>`

    const evKinds = Array.isArray(lib.eventKinds) ? lib.eventKinds : []
    const totalHotWarmCold = (Number(lib.hotCount) || 0) + (Number(lib.warmCount) || 0) + (Number(lib.coldCount) || 0)
    const wdays = lib.windowDays || 180
    const genAt = Number(o.snapshotGeneratedAt) || 0
    const genStr = genAt ? new Date(genAt).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—'

    return `<div class="pu-page">
      <div class="rt-title-row">
        <div><h2>插件使用概况</h2><p>来自插件「使用概况」模块 · 只读镜像摘要，与手机屏幕时长分开统计</p></div>
        <button class="mini" type="button" data-pu-refresh title="重新读取镜像快照">${ic('updates')}<span>刷新</span></button>
      </div>

      <div class="pu-kpis">
        <section class="rt-card pu-kpi"><small>今日插件停留</small><b>${esc(fmtS(lib.todaySec))}</b><span>本地当天累计</span></section>
        <section class="rt-card pu-kpi"><small>近 7 天停留</small><b>${esc(fmtS(lib.weekSec))}</b><span>含今天滚动 7 天</span></section>
        <section class="rt-card pu-kpi"><small>累计停留</small><b>${esc(fmtS(lib.totalSec))}</b><span>近 ${wdays} 天窗口</span></section>
        <section class="rt-card pu-kpi"><small>活跃天数</small><b>${Number(lib.activeDays) || 0}<em> 天</em></b><span>实质互动 ${Number(lib.eventTotal) || 0} 次</span></section>
      </div>

      <section class="rt-card">
        <div class="rt-card-h"><div><h3>近 ${daily.length || 14} 天使用趋势</h3><p>日均 ${esc(fmtS(avgDaily))} · 峰值 ${esc(fmtS(peakDaily))}</p></div><span class="rt-tag">view-dwell</span></div>
        <div class="rt-chart-box">${trend.svg}</div>
      </section>

      <section class="rt-card">
        <div class="rt-card-h"><div><h3>视图使用排行</h3><p>热 ${Number(lib.hotCount) || 0} · 温 ${Number(lib.warmCount) || 0} · 冷 ${Number(lib.coldCount) || 0} · 未使用 ${Number(lib.unusedCount) || 0}${totalHotWarmCold > allViews.length ? `（展示前 ${allViews.length} 个视图）` : ''}</p></div></div>
        <div class="segbar pu-seg">${segBtn('all', '全部')}${segBtn('hot', '热')}${segBtn('warm', '温')}${segBtn('cold', '冷')}</div>
        <ul class="pu-vlist">${viewRows}</ul>
        <p class="rt-note">温度口径与插件内一致：热 = 占比 ≥15% 或并列第一且 ≥10 分钟；冷 = 有停留但不足 1 分钟。小字为该视图今日停留。</p>
      </section>

      ${evKinds.length ? `<section class="rt-card">
        <div class="rt-card-h"><div><h3>互动事件类型</h3><p>采集 / 复习 / 检索等实质互动事件计数，共 ${Number(lib.eventTotal) || 0} 次</p></div></div>
        <div class="pu-ev-grid">${evKinds.map((e) => `<div class="pu-ev-item"><b>${esc(e.count)}</b><span>${esc(e.label || e.kind)}</span></div>`).join('')}</div>
      </section>` : ''}

      <p class="rt-note">数据随插件快照导出时间更新（${esc(genStr)}）。来源为插件目录下的 data/view-dwell 与 data/memory-logs，只读汇总，不写回插件。</p>
    </div>`
  }

  /* ------------------------------------------------- 蓄水池 SVG 波形与月历格 */

  function wavePathD(period, amp, baseY) {
    const p = Number(period) || 160
    const a = Number(amp) || 4
    const y0 = Number(baseY) || 10
    let d = `M ${(-2 * p).toFixed(1)} ${y0.toFixed(1)}`
    for (let x = -2 * p; x <= 3 * p; x += 4) {
      const y = y0 + a * Math.sin((x / p) * Math.PI * 2)
      d += ` L ${x.toFixed(1)} ${y.toFixed(2)}`
    }
    return `${d} L ${(3 * p).toFixed(1)} 340 L ${(-2 * p).toFixed(1)} 340 Z`
  }

  function poolFocusText(st, settle, simMin) {
    const se = settle
    const isCur = se.isCurrentMonth
    const sim = isCur ? st.poolSimulate(se, simMin || 0) : null
    const fmt = (ms) => st.fmtDuration(Math.max(0, ms))
    const signFmt = (ms) => (ms < 0 ? '−' : '') + fmt(Math.abs(ms))
    const upLevel = sim ? sim.poolLevelPct : se.poolLevelPct
    const carryLevel = sim ? sim.carryPct : se.carryPct
    let cupLevel = se.cupLevelPct
    let bigVal = '', bigLabel = '', sub = '', refill = '', poolCapTxt = '', carryCapTxt = ''
    if (isCur) {
      bigLabel = '今日水杯剩余可用（随已用减少）'
      bigVal = signFmt(sim.cupRemainMs)
      const t = se.today
      sub = `今日放出 ${fmt(t.grantMs)} ＝ 放水前月库 ${fmt(t.poolBeforeGrantMs)} ÷ 剩余 ${t.daysLeft} 天 · 今日已用 ${fmt(t.usedMs)}` +
        (sim.extraMin > 0 ? ` · 试算再加 ${sim.extraMin} 分` : '')
      if (sim.overMs > 0) {
        refill = `已超今日放出额度 ${fmt(sim.overMs)} → 结余储蓄池自动补水 ${fmt(sim.carryUsedMs)}` +
          (sim.poolExtraMs > 0 ? `，还差 ${fmt(sim.poolExtraMs)} 由月总池垫付` : '，储蓄池足够覆盖')
      } else {
        refill = `今日还没超放出额度；若收工有结余，明早计入储蓄池（当前 ${fmt(se.carryMs)}）。`
      }
      cupLevel = sim.cupLevelPct
      poolCapTxt = `剩 ${signFmt(sim.poolMs)}`, carryCapTxt = ''
    } else {
      bigLabel = '该月末月总池剩余水量'
      bigVal = signFmt(se.poolRemainingMs)
      sub = `月度总水量 ${fmt(se.monthTotalMs)} · 有记录 ${se.recordedDays} 天 · 累计超出 ${fmt(se.totalOverMs)}、累计结余 ${fmt(se.totalSaveMs)}`
      refill = `月末结余储蓄池存水 ${fmt(se.carryMs)}（8h 封顶线 ${se.carryCapMs / MIN / 60} 小时）；历史月份为已结算快照。`
      cupLevel = se.cupScaleMs > 0 ? Math.max(0, Math.min(100, (se.avgUsedMs / se.cupScaleMs) * 100)) : 0
      poolCapTxt = `剩 ${signFmt(se.poolRemainingMs)}`
    }
    carryCapTxt = `${fmt((sim ? sim.carryMs : se.carryMs))}`
    const cupCapTxt = isCur ? `剩 ${signFmt(sim.cupRemainMs)}` : `日均 ${fmt(se.avgUsedMs)}`
    return {
      bigLabel, bigVal, tone: (isCur && sim.cupRemainMs < 0) || (!isCur && se.poolRemainingMs < 0) ? 'warn' : '',
      sub, refill,
      refilling: isCur && !!(sim && sim.refilling),
      emptyCup: isCur ? sim.empty : cupLevel <= 0.05,
      upperY: (134 - (upLevel / 100) * 120).toFixed(2) + 'px',
      cupY: (298 - (cupLevel / 100) * 106).toFixed(2) + 'px',
      carryY: (298 - (carryLevel / 100) * 106).toFixed(2) + 'px',
      poolCapTxt, carryCapTxt, cupCapTxt,
      simExtra: sim ? sim.extraMin : 0,
    }
  }

  /** 交互无重绘更新水箱视图（app.js 滑块试算直接调用） */
  function applyPoolVisual(root, st, settle, simMin) {
    if (!root || !st || !settle) return null
    const t = poolFocusText(st, settle, simMin)
    const tank = root.querySelector('[data-pool-tank]')
    if (tank) {
      tank.style.setProperty('--pool-upper-y', t.upperY)
      tank.style.setProperty('--pool-cup-y', t.cupY)
      tank.style.setProperty('--pool-carry-y', t.carryY)
      if (t.refilling) tank.setAttribute('data-refilling', '1')
      else tank.removeAttribute('data-refilling')
      if (t.emptyCup) tank.setAttribute('data-cup-zero', '1')
      else tank.removeAttribute('data-cup-zero')
    }
    const card = root.querySelector('[data-pool-card]')
    if (card) card.setAttribute('data-sim', t.simExtra > 0 ? '1' : '0')
    const setTxt = (sel, val, tone) => {
      const el = root.querySelector(sel)
      if (!el) return
      el.textContent = val
      if (tone !== undefined) el.setAttribute('data-tone', tone)
    }
    setTxt('[data-pool-focus-val]', t.bigVal, t.tone)
    setTxt('[data-pool-focus-sub]', t.sub)
    setTxt('[data-pool-refill]', t.refill)
    setTxt('[data-pool-upper-cap]', t.poolCapTxt)
    setTxt('[data-pool-cup-cap]', t.cupCapTxt)
    setTxt('[data-pool-carry-cap]', t.carryCapTxt)
    const badge = root.querySelector('[data-pool-sim-badge]')
    if (badge) { badge.hidden = t.simExtra <= 0; badge.textContent = `试算预览 +${t.simExtra} 分钟 · 点击复位` }
    const range = root.querySelector('[data-rt-pool-sim]')
    if (range && Number(range.value) !== t.simExtra) range.value = String(t.simExtra)
    setTxt('[data-pool-sim-out]', `${t.simExtra} 分`)
    return t
  }

  /* ------------------------------------------------------- 屏幕节律模型 */

  function buildRhythmModel(input) {
    const st = stEngine()
    const o = input || {}
    const settings = st.mergeSettings(o.settings)
    const nowMs = Number(o.nowMs) || Date.now()
    const todayKey = o.todayKey || st.dayKeyOf(nowMs)
    const days = (o.days && typeof o.days === 'object') ? o.days : {}
    const anchors = (o.anchors && typeof o.anchors === 'object') ? o.anchors : {}
    const checkins = (o.checkins && typeof o.checkins === 'object') ? o.checkins : {}
    const meta = (o.meta && typeof o.meta === 'object') ? o.meta : {}
    const perm = o.perm || { checked: false, supported: false, granted: false }
    const ui = o.ui || {}
    const rangeDays = ui.rangeDays === 30 ? 30 : 14
    const monthInfoSel = st.monthInfo(ui.monthKey) || st.monthInfo(todayKey.slice(0, 7))
    const monthKeySel = monthInfoSel.monthKey > todayKey.slice(0, 7) ? todayKey.slice(0, 7) : monthInfoSel.monthKey
    const monthInfoFinal = st.monthInfo(monthKeySel)

    const autoOffset = st.computeAutoOffset(days, anchors, settings, { maxPairs: 10 })
    const calcKeys = st.recentDayKeys(todayKey, 42)
    const viewMap = {}
    const statusMap = {}
    for (const k of calcKeys) {
      const v = st.calibratedView(days[k], anchors[k], settings, autoOffset, k)
      viewMap[k] = v
      statusMap[k] = st.dayCheckInStatus(v, settings, k === todayKey, checkins[k])
    }
    const tv = viewMap[todayKey] || st.calibratedView(st.emptyRawDay(todayKey), anchors[todayKey], settings, autoOffset, todayKey)
    const ts = statusMap[todayKey] || st.dayCheckInStatus(tv, settings, true, checkins[todayKey])
    const budgetMs = st.budgetMsFor(todayKey, settings)
    const budgetRatio = budgetMs > 0 ? tv.metricMs / budgetMs : 0

    // 24h 时间带 SVG（填色全部走 CSS 变量类，不内联颜色）
    const W = 720, H = 44, top = 6, barH = 26
    const sx = (ms) => (Math.max(0, Math.min(86400000, ms)) / 86400000) * W
    const sleepS = st.hhmmToMinutes(settings.sleepStart, 23 * 60 + 30)
    const sleepE = st.hhmmToMinutes(settings.sleepEnd, 7 * 60)
    const sleepRects = []
    if (sleepE > 0) sleepRects.push(`<rect class="tl-sleep-bg" x="0" y="${top}" width="${sx(sleepE * MIN).toFixed(2)}" height="${barH}"/>`)
    if (sleepS < 1440) {
      const wx = sx(sleepS * MIN), ww = W - wx
      if (ww > 0.5) sleepRects.push(`<rect class="tl-sleep-bg" x="${wx.toFixed(2)}" y="${top}" width="${ww.toFixed(2)}" height="${barH}"/>`)
    }
    const segsSvg = (Array.isArray(tv.timeline) ? tv.timeline : [])
      .map((sg) => {
        const x = sx(sg.s), w = sx(sg.e) - x
        if (w < 0.35) return ''
        const hh = Math.floor(sg.s / 3600000), mm = Math.floor((sg.s % 3600000) / MIN)
        return `<rect class="tl-seg" data-k="${esc(sg.k)}" x="${x.toFixed(2)}" y="${top}" width="${w.toFixed(2)}" height="${barH}"><title>${esc(sg.k === 'active' ? '有效使用' : sg.k === 'glance' ? '锁屏瞥屏' : '桌面/碎片')} · ${pad2(hh)}:${pad2(mm)}</title></rect>`
      }).join('')
    const nowMark = tv.date === todayKey && nowMs < st.dayStartMs(todayKey) + 86400000
      ? `<line class="tl-now" x1="${sx(nowMs - st.dayStartMs(todayKey)).toFixed(2)}" x2="${sx(nowMs - st.dayStartMs(todayKey)).toFixed(2)}" y1="${top - 3}" y2="${top + barH + 3}"/>` : ''
    const timelineSvg = `<svg class="rt-tl-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="今日 24 小时屏幕使用时间带"><defs><pattern id="rtSleepHatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="6" class="tl-hatch-line"/></pattern></defs><rect class="tl-base" x="0" y="${top}" width="${W}" height="${barH}" rx="5"/>${sleepRects.join('')}${segsSvg}${nowMark}</svg>`

    // 趋势图（14 或 30 天，含平日/周末阶梯预算虚线）
    const rangeKeys = st.recentDayKeys(todayKey, rangeDays)
    const trendPoints = rangeKeys.map((k) => {
      const v = viewMap[k] || st.calibratedView(days[k], anchors[k], settings, autoOffset, k)
      viewMap[k] = v
      return {
        label: k.slice(5),
        shortLabel: rangeDays > 16 ? `${Number(k.slice(8, 10))}` : `${Number(k.slice(5, 7))}/${Number(k.slice(8, 10))}`,
        valueMs: v.hasData ? v.metricMs : null,
      }
    })
    const budgetSeries = rangeKeys.map((k) => st.budgetMsFor(k, settings))
    const trend = st.smoothLineChart({
      points: trendPoints, budgetSeries, width: 380, height: 194, gradId: 'rtTrendGrad', aria: `近 ${rangeDays} 天屏幕使用趋势`,
    })

    // 补齐所选月份每一天的校准视图与打卡状态（跨月浏览不限于近 42 天）
    const ensureDay = (k) => {
      if (!viewMap[k]) viewMap[k] = st.calibratedView(days[k], anchors[k], settings, autoOffset, k)
      if (!statusMap[k]) statusMap[k] = st.dayCheckInStatus(viewMap[k], settings, k === todayKey, checkins[k])
      return statusMap[k]
    }
    for (let d = 1; d <= monthInfoFinal.daysInMonth; d++) {
      ensureDay(`${monthKeySel}-${pad2(d)}`)
    }

    // 本月打卡与连续天数
    const monthPrefix = todayKey.slice(0, 7)
    const monthKeys = calcKeys.filter((k) => k.slice(0, 7) === monthPrefix && k <= todayKey)
    let monthPass = 0
    for (const k of monthKeys) {
      const stt = k === todayKey ? ts : ensureDay(k)
      if (stt.pass) monthPass++
    }
    const streak = st.calcStreak(statusMap, todayKey)
    const last7 = st.recentDayKeys(todayKey, 7)
    const d7 = last7.map((k) => (ensureDay(k), viewMap[k])).filter((v) => v.hasData)
    const avg7Ms = d7.length ? d7.reduce((s, v) => s + v.metricMs, 0) / d7.length : 0

    // 打卡日历组件：完整自然月，周一开头，4~6 行对齐，月外空格不伪造按钮
    const firstDow = new Date(st.dayStartMs(monthInfoFinal.firstKey)).getDay()
    const lead = (firstDow + 6) % 7
    const gridCount = Math.ceil((lead + monthInfoFinal.daysInMonth) / 7) * 7
    const calCells = []
    for (let i = 0; i < gridCount; i++) {
      const k = st.addDaysKey(monthInfoFinal.firstKey, i - lead)
      const inMonth = i >= lead && i - lead < monthInfoFinal.daysInMonth
      if (!inMonth) { calCells.push({ key: k, inMonth: false }); continue }
      const stt = ensureDay(k)
      const v = viewMap[k]
      let state = 'none'
      if (k > todayKey) state = 'future'
      else if (stt.pass) state = stt.source === 'manual' ? 'done-manual' : 'done-auto'
      else if (v.hasData) state = 'miss'
      if (k === todayKey) state += ' today'
      calCells.push({ key: k, inMonth: true, day: Number(k.slice(8, 10)), state, manual: stt.source === 'manual' && stt.pass, tip: `${k}：${k > todayKey ? '未来日期' : stt.pass ? (stt.source === 'manual' ? '手动补签打卡' : '已自动达标打卡') : v.hasData ? '超出健康时长，未打卡' : '无记录'}` })
    }
    const calSummary = st.monthCheckinSummary(statusMap, monthKeySel, todayKey)
    const settle = st.monthSettlement(viewMap, monthKeySel, settings, todayKey, o.poolSnaps)

    // App 排行：取最近一个有 App 明细的一天
    let appDay = tv.apps && tv.apps.length ? tv : null
    if (!appDay) {
      for (let i = calcKeys.length - 1; i >= 0; i--) {
        const v = viewMap[calcKeys[i]] || st.calibratedView(days[calcKeys[i]], anchors[calcKeys[i]], settings, autoOffset, calcKeys[i])
        viewMap[calcKeys[i]] = v
        if (v.apps && v.apps.length) { appDay = v; break }
      }
    }
    const labels = Object.assign({}, meta.labels || {}, settings.appLabels || {})
    const appTotal = appDay ? appDay.apps.reduce((s, a) => s + a.ms, 0) : 0
    const topApps = appDay ? appDay.apps.slice(0, 8).map((a) => ({
      pkg: a.pkg,
      name: st.appLabel(a.pkg, labels),
      ms: a.ms,
      pct: appTotal > 0 ? Math.round((a.ms / appTotal) * 100) : 0,
      barPct: appDay.apps[0] && appDay.apps[0].ms > 0 ? Math.max(3, Math.round((a.ms / appDay.apps[0].ms) * 100)) : 0,
      exempt: settings.exemptPackages.indexOf(a.pkg) >= 0,
    })) : []

    const heatmap = st.rhythmHeatmap(viewMap, todayKey, 28)
    const heatRows = []
    for (let d = 0; d < 7; d++) {
      const row = []
      for (let c = 0; c < 12; c++) {
        const val = heatmap.grid[d][c]
        const level = heatmap.maxCell > 0 ? (val <= 0 ? 0 : Math.max(1, Math.min(4, Math.ceil((val / heatmap.maxCell) * 4)))) : 0
        row.push({ level, val, title: `${['周日', '周一', '周二', '周三', '周四', '周五', '周六'][d]} ${pad2(c * 2)}:00–${pad2(c * 2 + 2)}:00：${val ? st.fmtDuration(val) : '无记录'}` })
      }
      heatRows.push(row)
    }

    let statusLabel = '预算内 · 进行中'
    if (!tv.hasData) statusLabel = '等待数据'
    else if (ts.pass) statusLabel = ts.source === 'manual' ? '已手动打卡' : '今日达标'
    else if (tv.metricMs > ts.budgetMs) statusLabel = '超出预算'

    return {
      todayKey, nowMs, settings, meta, perm, ui: { rangeDays },
      tv, ts, budgetMs, budgetRatio, statusLabel,
      autoOffset, viewMap, statusMap,
      streak, monthPass, avg7Ms,
      monthKey: monthKeySel, monthInfo: monthInfoFinal, calCells, calSummary, settle,
      timelineSvg, trendSvg: trend.svg, rangeKeys,
      cells: calCells.filter((c) => c.inMonth), topApps, appDayLabel: appDay ? appDay.date.slice(5) : '', appTotal,
      heatmap, heatRows,
    }
  }

  /* ------------------------------------------------------- 屏幕节律 HTML */

  function rhythmHtml(m, opts) {
    const st = stEngine()
    const ic = (opts && typeof opts.ic === 'function') ? opts.ic : () => ''
    const s = m.settings, tv = m.tv, ts = m.ts
    const settingOpen = opts && opts.settingsOpen ? ' open' : ''
    const adbOpen = opts && opts.adbOpen ? ' open' : ''
    const busy = !!(opts && opts.busySync)

    const metricBtns = [['effective', '有效'], ['clean', '净有效'], ['screenOn', '亮屏']].map(([k, label]) =>
      `<button type="button" class="seg${s.metric === k ? ' on' : ''}" data-rt-metric="${k}" title="${k === 'clean' ? '有效使用剔除豁免应用（如电话/地图）' : k === 'screenOn' ? '屏幕亮着且可交互的全部时长' : '已解锁且前台为真实应用的时长'}">${label}</button>`).join('')

    const stState = !tv.hasData ? 'none' : ts.pass ? 'pass' : tv.metricMs > ts.budgetMs ? 'over' : 'near'
    const budgetPct = Math.min(100, Math.round(Math.max(0, m.budgetRatio) * 100))
    const budgetDiff = ts.budgetMs - tv.metricMs

    let calibHtml = ''
    if (!tv.hasEvents && tv.hasAnchor) {
      calibHtml = `<div class="rt-calib-line"><b>小米锚点直接计时</b><span>这天没有系统事件明细，直接以小米显示时长 ${esc(st.fmtShort(tv.anchorMin * MIN))} 作为当天数值</span></div>`
    } else if (Math.abs(tv.corrMs) > 1000 || tv.hasAnchor || (m.autoOffset && m.autoOffset.pairs > 0 && s.calibMode === 'auto-offset')) {
      if (Math.abs(tv.corrMs) > 1000) {
        calibHtml = `<div class="rt-calib-line"><b>校准 ${esc(st.fmtSignedMin(tv.corrMs))}</b><span>原始 ${esc(st.fmtShort(tv.rawMetricMs))} → 校准 ${esc(st.fmtShort(tv.metricMs))} · ${esc(corrSourceLabel(tv.corrApplied))}${tv.hasAnchor ? '' : '（未直接对照日按近期偏差估算）'}</span></div>`
      } else if (tv.hasAnchor) {
        calibHtml = `<div class="rt-calib-line"><b>小米锚点 ${esc(st.fmtShort(tv.anchorMin * MIN))}</b><span>原始 ${esc(st.fmtShort(tv.rawMetricMs))}，已按小米对照比例折算为 ${esc(st.fmtShort(tv.metricMs))}（应用排行同步缩放）</span></div>`
      } else {
        calibHtml = `<div class="rt-calib-line"><b>近期对照偏移</b><span>已有 ${m.autoOffset.pairs} 天对照样本，当前中位偏差为 0（无需额外修正）</span></div>`
      }
    }

    const hero = `<section class="rt-card rt-hero" data-state="${stState}">
      <div class="rt-hero-top">
        <div class="rt-eyebrow"><b>今日屏幕</b><span class="rt-date">${esc(m.todayKey.slice(5).replace('-', '/'))}</span></div>
        <span class="rt-status" data-state="${stState}">${esc(m.statusLabel)}</span>
      </div>
      <div class="rt-big-row">
        <div><div class="rt-big">${esc(st.fmtDuration(tv.metricMs))}</div>
          <div class="rt-big-sub">${esc(metricLabel(s.metric))}${Math.abs(tv.corrMs) > 1000 ? '（校准后）' : ''} · 预算 ${esc(st.fmtDuration(ts.budgetMs))}</div></div>
        <div class="rt-budget-side">${tv.hasData ? (budgetDiff >= 0 ? `<b>${esc(st.fmtDuration(budgetDiff))}</b><small>预算剩余</small>` : `<b data-tone="warn">${esc(st.fmtDuration(-budgetDiff))}</b><small>超出预算</small>`) : '<b>—</b><small>待录入</small>'}</div>
      </div>
      <div class="rt-budget-track" data-state="${stState}" role="progressbar" aria-valuenow="${budgetPct}" aria-valuemin="0" aria-valuemax="100" aria-label="今日预算进度"><i style="width:${budgetPct}%"></i></div>
      <div class="rt-seg-row"><span class="rt-mini-lbl">统计口径</span><div class="segbar rt-seg">${metricBtns}</div></div>

      <div class="rt-quad">
        <div class="rt-qcell"><small><i class="rt-dot" data-k="all"></i>物理亮屏</small><b>${esc(st.fmtShort(tv.screenOnMs))}</b></div>
        <div class="rt-qcell"><small><i class="rt-dot" data-k="active"></i>有效使用</small><b>${esc(st.fmtShort(tv.effectiveMs))}</b></div>
        <div class="rt-qcell"><small><i class="rt-dot" data-k="glance"></i>锁屏瞥屏</small><b>${esc(st.fmtShort(tv.glanceMs))}</b></div>
        <div class="rt-qcell"><small><i class="rt-dot" data-k="other"></i>桌面与碎片</small><b>${esc(st.fmtShort(tv.otherMs))}</b></div>
      </div>

      ${tv.hasEvents ? `<div class="rt-tl">
        <div class="rt-tl-head"><span>24 小时时间带</span><span>斜纹底为睡眠时段 ${esc(s.sleepStart)}–${esc(s.sleepEnd)}</span></div>
        <div class="rt-tl-svgbox">${m.timelineSvg}</div>
        <div class="rt-tl-axis"><span>0 时</span><span>6 时</span><span>12 时</span><span>18 时</span><span>24 时</span></div>
        <div class="rt-mini-stats">
          <span>解锁 <b>${tv.unlocks}</b>${tv.unlockEstimated ? '<small>（估）</small>' : ''}</span>
          <span>最长连续 <b>${esc(st.fmtShort(tv.maxContinuousMs))}</b></span>
          <span>睡眠时段 <b>${esc(st.fmtShort(tv.nightMs))}</b></span>
        </div>
      </div>` : ''}

      ${calibHtml}
      <p class="rt-tip">${esc(ts.tip)}</p>
      <div class="rt-acts">
        <button class="mini ${ts.pass ? '' : 'primary'}" type="button" data-rt-checkin>${ic(ts.pass ? 'check' : 'grow')}<span>${ts.source === 'manual' ? '已手动打卡 · 点按撤销' : ts.pass ? '今日已自动达标' : '为今日打卡'}</span></button>
        <button class="mini" type="button" data-rt-open-anchor data-date="${esc(m.todayKey)}">${ic('clock')}<span>填小米时长校准</span></button>
      </div>
    </section>`

    // 数据源状态卡
    const perm = m.perm || {}
    let srcState = '', srcActs = '', srcNote = ''
    if (perm.checked && perm.supported && perm.granted) {
      srcState = `<span class="rt-src-pill" data-on="1">系统事件直连 · 已授权</span>`
      srcActs = `<button class="mini primary" type="button" data-rt-sync ${busy ? 'disabled' : ''}>${ic('updates')}<span>${busy ? '正在同步…' : '同步近 7 天系统事件'}</span></button>
        <button class="mini" type="button" data-rt-open-xiaomi>${ic('clock')}<span>打开小米屏幕使用时间</span></button>`
      srcNote = `最近同步：${m.meta.lastIngestAt ? new Date(m.meta.lastIngestAt).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '尚未同步'} · 留存事件 ${m.meta.retainedEvents || 0} 条 · 只读时间与包名，不上传。`
    } else if (perm.checked && perm.supported && !perm.granted) {
      srcState = `<span class="rt-src-pill" data-on="0">原生桥就绪 · 待授权使用情况访问</span>`
      srcActs = `<button class="mini primary" type="button" data-rt-perm>${ic('lock')}<span>去开启使用情况访问权限</span></button>
        <button class="mini" type="button" data-rt-open-xiaomi>${ic('clock')}<span>小米屏幕使用时间</span></button>`
      srcNote = `在系统列表里找到「高亮块」打开开关，回到本页点「同步近 7 天」。授权前也可以先用「填小米时长校准」或导入 ADB 文件。`
    } else {
      srcState = `<span class="rt-src-pill" data-on="2">网页 / 旧壳 · 浏览器沙箱不能直接读整机统计</span>`
      srcActs = `<button class="mini primary" type="button" data-rt-open-anchor data-date="${esc(m.todayKey)}">${ic('clock')}<span>录入小米显示时长</span></button>
        <button class="mini" type="button" data-rt-pick-file>${ic('upload')}<span>导入 ADB / CSV</span></button>`
      srcNote = '浏览器安全限制无法直接调用 Android UsageStatsManager。两种方案：① 每天 10 秒录入小米显示的屏幕时长做锚点，趋势、预算、打卡立即可用；② 安装交付包内 v3.3 APK（下方有下载按钮）并开启「使用情况访问」，即可自动直读并一键打开小米屏幕使用时间对照。'
    }
    if (m.meta.storageWarn) srcNote += ` 注意：${m.meta.storageWarn}`

    const srcCard = `<section class="rt-card rt-src">
      <div class="rt-card-h"><div><h3>数据从哪里来</h3><p>与 Obsidian 插件完全无关，数据只存在这台设备上</p></div>${srcState}</div>
      <div class="rt-acts">${srcActs}</div>
      <p class="rt-note">${srcNote}</p>
      <details class="rt-details" data-rt-adb-details${adbOpen}>
        <summary>为什么会多算 1～2 小时？ADB 导入说明</summary>
        <div class="rt-detail-body">
          <ul class="rt-why-list">
            <li><b>把「亮屏物理时长」当成「有效使用」</b>：看一眼通知亮屏、锁屏预览、解锁前停留也全算进去。</li>
            <li><b>用 onPause(2) / onStop(23) 配对累加</b>：同 App 多 Activity 交叉、type 23 停止事件延迟上报会产生区间重叠；分屏/小窗多 App 同时前台也会重复相加。</li>
            <li><b>息屏未终结悬空片段</b>：进程被杀、重启或跨午夜未裁剪，把熄屏后直到下次亮屏的几小时整段算进 App。</li>
            <li><b>窗口口径不一致</b>：电池页「亮屏时长」常是「上次充满电以来」而非自然日；跨午夜不裁剪会把昨天的算进今天。</li>
            <li><b>小米自身也有虚高反馈</b>：小米社区有微博等应用多算几十分钟的案例，所以本页把小米数值当「校准锚点」而非绝对真理，原始、修正量、修正后三列并存。</li>
          </ul>
          <p class="rt-note">电脑端 ADB 导出（手机开启 USB 调试连接电脑后执行）：</p>
          <pre class="rt-code">adb shell dumpsys usagestats &gt; usage.txt</pre>
          <p class="rt-note">把 <code>usage.txt</code> 拷到手机，点上方「导入 ADB / CSV」即可（支持 Android 9~16 常见事件行与 <code>日期,分钟数</code> CSV）。HyperOS 一般只保留近 24 小时事件明细，长期累积建议用 v3.3 APK 定期同步。</p>
        </div>
      </details>
      <input type="file" id="rt-file-input" accept=".txt,.log,.csv,.json,text/plain,text/csv,application/json" hidden>
      <input type="file" id="rt-backup-input" accept=".json,application/json" hidden>
    </section>`

    const trendCard = `<section class="rt-card">
      <div class="rt-card-h"><div><h3>屏幕时长趋势</h3><p>${esc(metricLabel(s.metric))} · 金色虚线为每日预算</p></div>
        <div class="segbar rt-mini-seg"><button type="button" class="seg${m.ui.rangeDays === 14 ? ' on' : ''}" data-rt-range="14">14 天</button><button type="button" class="seg${m.ui.rangeDays === 30 ? ' on' : ''}" data-rt-range="30">30 天</button></div></div>
      <div class="rt-chart-box">${m.trendSvg}</div>
      <div class="rt-mini-stats">
        <span>近 7 天有数据日均 <b>${esc(st.fmtDuration(m.avg7Ms))}</b></span>
        <span>智能偏移 <b>${m.autoOffset && m.autoOffset.pairs ? esc(st.fmtSignedMin(m.autoOffset.offsetMs)) : '—'}</b></span>
      </div>
    </section>`

    // 1) 打卡日历组件（完整自然月 + 自动盖章 + 月份切换）
    const mInfo = m.monthInfo, cs = m.calSummary
    const isCurMonth = m.monthKey === m.todayKey.slice(0, 7)
    const monthNav = `<div class="rt-mcal-bar">
      <div class="rt-mcal-nav">
        <button type="button" class="mini" data-rt-cal-month="-1" aria-label="上个月">‹</button>
        <b>${esc(mInfo.label)}</b>
        <button type="button" class="mini" data-rt-cal-month="1" aria-label="下个月" ${isCurMonth ? 'disabled' : ''}>›</button>
        ${!isCurMonth ? '<button type="button" class="rt-linkbtn" data-rt-cal-today="1">回本月</button>' : ''}
      </div>
      <span class="rt-mcal-auto-tag">${ic('check')} 达标自动盖章</span>
    </div>`
    const weekLabels = ['一', '二', '三', '四', '五', '六', '日'].map((w) => `<span>${w}</span>`).join('')
    const cellHtml = m.calCells.map((c) => {
      if (!c.inMonth) return '<span class="rt-cal-pad" aria-hidden="true"></span>'
      const stamp = c.state.indexOf('done') === 0 ? `<i class="cal-stamp">${ic('check')}</i>` : c.state.indexOf('miss') === 0 ? '<i class="cal-miss-dot"></i>' : ''
      return `<button type="button" class="rt-cal-cell" data-state="${esc(c.state)}" data-rt-day="${esc(c.key)}" ${c.state === 'future' ? 'disabled' : ''} title="${esc(c.tip)}" aria-label="${esc(c.tip)}"><span class="cal-dnum">${c.day}</span>${stamp}</button>`
    }).join('')
    const todayPill = !m.ts.pass ? (m.tv.hasData ? '今日超预算未打卡' : '今日待记录') : (m.ts.source === 'manual' ? '今日手动打卡' : '今日已自动盖章')
    const cheer = cs.elapsedDays === 0 ? '新的一天还没开始，今晚留半小时无屏时间就很棒。'
      : cs.passRatePct >= 80 ? '本月节律非常稳，你把留白过成了日常。'
      : cs.passRatePct >= 50 ? '已经有一半以上日子守住了节奏，继续保持自己的步调。'
      : '记录本身就是好的开始，今晚睡前早放 20 分钟手机就是下一格绿章。'
    const checkCard = `<section class="rt-card rt-mcal-card">
      <div class="rt-card-h"><div><h3>打卡日历</h3><p>符合设置的健康时长与健康规则就自动打卡，无需每天手点</p></div></div>
      <div class="rt-mcal-body">
        <div class="rt-mcal-left">
          ${monthNav}
          <div class="rt-cal-head">${weekLabels}</div>
          <div class="rt-cal-grid rt-mcal-grid">${cellHtml}</div>
        </div>
        <div class="rt-mcal-side">
          <div class="rt-cal-stats">
            <div class="rt-cal-st"><b>${cs.passRatePct}<small>%</small></b><span>本月打卡率</span><em>${cs.passDays} / ${cs.elapsedDays} 天</em></div>
            <div class="rt-cal-st"><b>${cs.autoDays}<small> 天</small></b><span>自动打卡</span><em>手动补签 ${cs.manualDays} 天</em></div>
            <div class="rt-cal-st"><b>${cs.curStreak}<small> 天</small></b><span>当前连续</span><em>本月最长 ${cs.bestStreak} 天</em></div>
            <div class="rt-cal-st" data-tone="${m.ts.pass ? 'ok' : m.tv.hasData ? 'warn' : 'none'}"><b class="rt-cal-st-txt">${esc(todayPill)}</b><span>今日打卡态</span><em>${m.ts.source === 'manual' ? '手动覆盖' : '自动规则'}</em></div>
          </div>
          <div class="rt-mcal-rule">
            <b>自动打卡规则（取每日设定时长）</b>
            <p>用量 ≤ 每日预算（平日 ${s.budgetWeekdayMin} 分 / 周末 ${s.budgetWeekendMin} 分）${s.enableSleepRule ? `，且睡眠时段 ≤ ${s.sleepLimitMin} 分` : ''}${s.enableUnlockRule ? `，且解锁 ≤ ${s.maxUnlocks} 次` : ''}。</p>
            <p class="rt-cheer">${esc(cheer)}</p>
          </div>
        </div>
      </div>
      <div class="rt-cal-legend"><span><i data-state="done-auto"></i>自动打卡</span><span><i data-state="done-manual"></i>手动补签</span><span><i data-state="miss"></i>超预算未打卡</span><span><i data-state="none"></i>无记录</span><span class="rt-cal-hint">点任意日期看详情 / 补签</span></div>
    </section>`

    // 2) 双层蓄水池（月总池 → 每日放出杯 + 8h 结余储蓄池；独立结算 + 动画 + 交互试算）
    const se = m.settle
    const ft = poolFocusText(st, se, 0)
    const isCurM = se.isCurrentMonth
    const waveA = wavePathD(160, 4, 10), waveB = wavePathD(160, 3.4, 13)
    const maxBarMs = Math.max(30 * MIN, se.days.reduce((mx, d) => Math.max(mx, d.overMs || 0, d.saveMs || 0), 0))
    const poolBars = se.days.map((d) => {
      const upPct = !d.isFuture && d.saveMs > 0 ? Math.max(12, Math.round((d.saveMs / maxBarMs) * 100)) : 0
      const dnPct = !d.isFuture && d.overMs > 0 ? Math.max(12, Math.round((d.overMs / maxBarMs) * 100)) : 0
      const stTxt = d.isFuture ? '未来日期' : !d.settled && !d.isToday ? '无记录（不参与结算）'
        : d.isToday ? `今日放出 ${st.fmtDuration(d.grantMs)} · 已用 ${st.fmtDuration(d.usedMs)}（进行中，明早入账）`
        : `放出 ${st.fmtDuration(d.grantMs)} · 用量 ${st.fmtDuration(d.usedMs)}`
      const title = `${d.key}：${stTxt}` + (!d.isToday && d.hasData ? ` · ${d.overMs > 0 ? '超出 ' + st.fmtDuration(d.overMs) : d.saveMs > 0 ? '结余 ' + st.fmtDuration(d.saveMs) : '刚好持平'}` : '')
      return `<button type="button" class="pool-bar-col${d.isToday ? ' today' : ''}${d.isFuture ? ' future' : ''}" data-rt-day="${esc(d.key)}" ${d.isFuture ? 'disabled' : ''} title="${esc(title)}" aria-label="${esc(title)}"><span class="pool-bar-pos">${upPct ? `<i style="height:${upPct}%"></i>` : ''}</span><span class="pool-bar-neg">${dnPct ? `<i style="height:${dnPct}%"></i>` : ''}</span></button>`
    }).join('')
    const poolCard = `<section class="rt-card rt-pool-card" data-pool-card data-sim="0">
      <div class="rt-card-h"><div><h3>双层蓄水池</h3><p>上层月总池每天放一次水到今日水杯 · 单独结算，与每日设定时长分开</p></div>
        <span class="rt-pool-mtag">${esc(mInfo.label)}${isCurM ? ` · 今日放水 ${esc(st.fmtDuration(se.today.grantMs))}` : ' · 已结算'}</span></div>
      <div class="rt-pool-top">
        <div class="rt-pool-tankbox" data-pool-tank${ft.refilling ? ' data-refilling="1"' : ''}${ft.emptyCup ? ' data-cup-zero="1"' : ''} style="--pool-upper-y:${ft.upperY};--pool-cup-y:${ft.cupY};--pool-carry-y:${ft.carryY}">
          <svg class="rt-pool-svg" viewBox="0 0 320 336" role="img" aria-label="双层蓄水池水位动画：上月总池、左今日水杯、右结余储蓄池">
            <defs>
              <linearGradient id="rtUpGrad" class="pool-grad-up" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" class="pool-gs-a"/><stop offset="100%" class="pool-gs-b"/></linearGradient>
              <linearGradient id="rtCupGrad" class="pool-grad-cup" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" class="pool-gs-a"/><stop offset="100%" class="pool-gs-b"/></linearGradient>
              <linearGradient id="rtCarGrad" class="pool-grad-car" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" class="pool-gs-a"/><stop offset="100%" class="pool-gs-b"/></linearGradient>
              <clipPath id="rtClipUp"><rect x="36" y="20" width="248" height="120" rx="15"/></clipPath>
              <clipPath id="rtClipCup"><rect x="40" y="198" width="128" height="106" rx="13"/></clipPath>
              <clipPath id="rtClipCar"><rect x="198" y="198" width="84" height="106" rx="13"/></clipPath>
            </defs>
            <rect class="pool-tank-bg" x="30" y="14" width="260" height="132" rx="20"/>
            <g clip-path="url(#rtClipUp)">
              <g class="pool-upper-water">
                <path class="pool-wave pool-wave-b" d="${waveB}" fill="url(#rtUpGrad)"/>
                <path class="pool-wave pool-wave-a" d="${waveA}" fill="url(#rtUpGrad)"/>
                <circle class="pool-bub pool-b1" cx="80" cy="115" r="3.4"/><circle class="pool-bub pool-b2" cx="160" cy="118" r="2.4"/><circle class="pool-bub pool-b3" cx="240" cy="116" r="3.2"/>
              </g>
            </g>
            <rect class="pool-tank-glass" x="30" y="14" width="260" height="132" rx="20"/>
            <rect class="pool-glass-shine" x="43" y="26" width="7" height="100" rx="3.5"/>
            <line class="pool-tick" x1="266" y1="50" x2="284" y2="50"/><line class="pool-tick" x1="258" y1="80" x2="284" y2="80"/><line class="pool-tick" x1="266" y1="110" x2="284" y2="110"/>

            <rect class="pool-pipe-body" x="152" y="146" width="16" height="46" rx="6"/>
            <line class="pool-pipe-stream" x1="160" y1="150" x2="160" y2="188"/>
            <path class="pool-refill-bg" d="M 104 310 L 104 318 Q 104 322 108 322 L 236 322 Q 240 322 240 318 L 240 310"/>
            <path class="pool-refill-flow" d="M 240 310 L 240 318 Q 240 322 236 322 L 108 322 Q 104 322 104 318 L 104 310"/>

            <rect class="pool-tank-bg" x="34" y="192" width="140" height="118" rx="18"/>
            <g clip-path="url(#rtClipCup)">
              <g class="pool-cup-water">
                <path class="pool-wave pool-wave-b" d="${waveB}" fill="url(#rtCupGrad)"/>
                <path class="pool-wave pool-wave-a" d="${waveA}" fill="url(#rtCupGrad)"/>
                <circle class="pool-bub pool-b2" cx="80" cy="292" r="2.8"/><circle class="pool-bub pool-b4" cx="130" cy="294" r="2.2"/>
              </g>
            </g>
            <rect class="pool-tank-glass" x="34" y="192" width="140" height="118" rx="18"/>

            <rect class="pool-tank-bg" x="192" y="192" width="96" height="118" rx="18"/>
            <g clip-path="url(#rtClipCar)">
              <g class="pool-carry-water">
                <path class="pool-wave pool-wave-b" d="${waveB}" fill="url(#rtCarGrad)"/>
                <path class="pool-wave pool-wave-a" d="${waveA}" fill="url(#rtCarGrad)"/>
              </g>
            </g>
            <rect class="pool-tank-glass" x="192" y="192" width="96" height="118" rx="18"/>
            <line class="pool-cap-line" x1="188" y1="198" x2="292" y2="198"/>
          </svg>
          <div class="pool-legend">
            <span title="第一层：月度总池"><i class="sw-up"></i>月总池<b data-pool-upper-cap>${esc(ft.poolCapTxt)}</b></span>
            <span title="第二层：今日放出量形成的水杯（显示当前剩余水量）"><i class="sw-cup"></i>今日水杯<b data-pool-cup-cap>${esc(ft.cupCapTxt)}</b></span>
            <span title="未用完结余存这里，蓄满 8 小时不再补入"><i class="sw-car"></i>结余储蓄<b data-pool-carry-cap>${esc(ft.carryCapTxt)}</b></span>
          </div>
        </div>
        <div class="rt-pool-info">
          <div class="rt-pool-focus-label" data-pool-focus-label>${esc(ft.bigLabel)}</div>
          <div class="rt-pool-focus-row"><b class="rt-pool-big" data-pool-focus-val data-tone="${ft.tone}">${esc(ft.bigVal)}</b>
            <button type="button" class="rt-pool-sim-badge" data-pool-sim-badge data-rt-pool-sim-reset="1" ${ft.simExtra > 0 ? '' : 'hidden'}>试算预览 · 点击复位</button></div>
          <p class="rt-pool-formula" data-pool-focus-sub>${esc(ft.sub)}</p>
          <p class="rt-pool-refill" data-pool-refill>${esc(ft.refill)}</p>
          ${isCurM ? `<div class="rt-pool-flowchain" aria-label="放水链路">
            <span>放水前月库 <em>${esc(st.fmtDuration(se.today.poolBeforeGrantMs))}</em></span>
            <span class="hl">今日放出 <em>${esc(st.fmtDuration(se.today.grantMs))}</em></span>
            <span>明日预计 <em>${esc(st.fmtDuration(se.tomorrowGrantPreviewMs))}</em></span>
          </div>` : ''}
          <div class="rt-pool-rules">
            <span>每天放 1 次水</span><span>明天照常放水</span><span>超支储蓄补水</span><span>满 ${esc(String(Math.round(se.carryCapMs / MIN / 60 * 10) / 10))} 小时停补</span>
          </div>
        </div>
      </div>
      <div class="rt-pool-settle">
        <div class="rt-ps-cell" data-k="over"><small>本月每日超出合计</small><b>${esc(st.fmtDuration(se.totalOverMs))}</b><span>相对当日放出超出 ${se.overDays} 天</span></div>
        <div class="rt-ps-cell" data-k="save"><small>本月每日结余合计</small><b>${esc(st.fmtDuration(se.totalSaveMs))}</b><span>相对当日放出结余 ${se.saveDays} 天</span></div>
        <div class="rt-ps-cell" data-k="net"><small>本月净结余（结余−超出）</small><b data-tone="${se.netMs < 0 ? 'warn' : 'ok'}">${esc(st.fmtSignedMin(se.netMs))}</b><span>${se.poolConservationOk ? '月库＋储蓄＋已结算账实守恒 ✓' : '按过去已结算日汇总'}</span></div>
        <div class="rt-ps-cell" data-k="avg"><small>本月日均时长</small><b>${esc(st.fmtDuration(se.avgUsedMs))}</b><span>按 ${se.recordedDays} 天记录 · 全月预估 ${esc(st.fmtDuration(se.recordedDays ? Math.round((se.totalUsedMs / se.recordedDays) * se.daysInMonth) : 0))}</span></div>
      </div>

      <div class="rt-pool-bars-box">
        <div class="rt-pool-bars-head"><span>每日结余（上）与超出（下）</span><span>今日实时预览 · 明早入账</span></div>
        <div class="rt-pool-bars">${poolBars}</div>
        <div class="rt-pool-bars-x"><span>1 日</span><span>5</span><span>10</span><span>15</span><span>20</span><span>25</span><span>${se.daysInMonth} 日</span></div>
        <p class="rt-note">每天放出的水无论结余都归当天用量：结余存进结余储蓄池（满 8 小时停补），超支由储蓄池补水。点柱子看当天详情。</p>
      </div>

      ${isCurM ? `<div class="rt-pool-simbox">
        <div class="rt-pool-sim-h"><label for="rt-pool-sim-range">试算：今天再多用一会儿</label><b data-pool-sim-out>0 分</b></div>
        <input type="range" id="rt-pool-sim-range" min="0" max="480" step="10" value="0" data-rt-pool-sim aria-label="试算额外使用分钟数">
        <div class="rt-pool-sim-acts">
          <button type="button" class="mini" data-rt-pool-sim-add="30">+30 分</button>
          <button type="button" class="mini" data-rt-pool-sim-add="60">+60 分</button>
          <button type="button" class="mini" data-rt-pool-sim-add="120">+120 分</button>
          <button type="button" class="mini" data-rt-pool-sim-add="0">复位</button>
          <span class="rt-note">只动水面演示，不改真实账本</span>
        </div>
      </div>` : ''}

      <details class="rt-details" data-rt-pool-details${opts && opts.poolDetailsOpen ? ' open' : ''}>
        <summary>调整双层蓄水池口径（独立于每日打卡预算）</summary>
        <div class="rt-form">
          <div class="rt-fgrid">
            <label class="rt-field"><span>月总池满水量（分钟，9000＝150小时）</span><input type="number" min="60" max="50000" step="60" value="${s.poolMonthTotalMin}" data-rt-set="poolMonthTotalMin" inputmode="numeric"></label>
            <label class="rt-field"><span>结余储蓄封顶（分钟，480＝8小时）</span><input type="number" min="30" max="1440" step="30" value="${s.poolCarryCapMin}" data-rt-set="poolCarryCapMin" inputmode="numeric"></label>
          </div>
          ${isCurM ? `<div class="rt-pool-recalc-row"><button type="button" class="mini" data-rt-pool-recalc="1">重新计算今日放水</button><span class="rt-note">平时无需点：每天首次打开自动放一次水并记住；手动重算后才刷新今日放出额度。</span></div>` : ''}
          <p class="rt-note">算账闭环：① 每天放水量 ＝ 月库当前剩水 ÷ 本月剩余天数（含今天），存为今日快照、当天不随用量重算；② 当天用不完的结余存进「结余储蓄池」，攒到 ${esc(String(s.poolCarryCapMin))} 分钟（默认 8 小时）即不再补入，多余回流月总池；③ 当天超支则先从储蓄池补水，不够再扣月总池。无记录的日子不放水也不结算，避免没同步时虚扣或虚攒。</p>
        </div>
      </details>
    </section>`

    const appsCard = `<section class="rt-card">
      <div class="rt-card-h"><div><h3>应用使用排行</h3><p>${m.topApps.length ? `${esc(m.appDayLabel)} 有效使用分布${m.appDayLabel !== m.todayKey.slice(5) ? '（最近有明细的一天）' : ''}` : '同步系统事件后展示 Top 应用'}</p></div></div>
      ${m.topApps.length ? `<ul class="rt-apps">${m.topApps.map((a) => `<li class="rt-app-row">
        <div class="rt-app-top"><span class="rt-app-name" title="${esc(a.pkg)}">${esc(a.name)}</span><b>${esc(st.fmtShort(a.ms))}</b></div>
        <div class="rt-app-bar"><i style="width:${a.barPct}%"></i></div>
        <div class="rt-app-sub"><span>占比 ${a.pct}%</span><button type="button" class="rt-linkbtn" data-rt-exempt="${esc(a.pkg)}" title="豁免应用不计入「净有效」口径（适合电话、地图等必要工具）">${a.exempt ? '已豁免 · 取消' : '设为豁免'}</button></div>
      </li>`).join('')}</ul>` : `<div class="rt-quiet">${perm.granted ? '点上方「同步近 7 天系统事件」，即可看到各 App 的有效使用排行。' : '当前没有事件明细；录入小米总时长可做趋势与打卡，App 排行需同步事件或导入 ADB。'}</div>`}
    </section>`

    const heatCard = `<section class="rt-card">
      <div class="rt-card-h"><div><h3>一周时段节律</h3><p>${m.heatmap.maxCell > 0 ? `近 4 周最常刷手机的时段：<b>${esc(m.heatmap.peakLabel)}</b>` : '近 4 周每个时段的有效使用分布'}</p></div></div>
      ${m.heatmap.maxCell > 0 ? `<div class="rt-heat-scroll"><div class="rt-heat">
        <div class="rt-heat-x"><span></span>${Array.from({ length: 12 }, (_, i) => `<span>${i % 2 === 0 ? i * 2 : ''}</span>`).join('')}</div>
        ${m.heatRows.map((row, r) => `<div class="rt-heat-r"><small>${['日', '一', '二', '三', '四', '五', '六'][r]}</small>${row.map((cell) => `<i data-level="${cell.level}" title="${esc(cell.title)}"></i>`).join('')}</div>`).join('')}
      </div></div>` : `<div class="rt-quiet">同步 UsageEvents 后生成「星期 × 时段」热力格，找出最容易无意识刷手机的时段。</div>`}
    </section>`

    const exemptChips = (s.exemptPackages || []).map((pkg) => `<span class="rt-chip">${esc(st.appLabel(pkg, m.meta.labels))}<button type="button" data-rt-exempt="${esc(pkg)}" aria-label="移除豁免" title="${esc(pkg)}">×</button></span>`).join('')

    const settingsCard = `<section class="rt-card rt-settings-card">
      <details class="rt-details rt-set-details" data-rt-set-details${settingOpen}>
        <summary><b>自定义节律、预算与校准</b><span>改动即时生效 · 自动存本机</span></summary>
        <div class="rt-form">
          <div class="rt-form-grp">
            <h4>每日预算与睡眠</h4>
            <div class="rt-fgrid">
              <label class="rt-field"><span>平日预算（分钟）</span><div class="rt-inwrap"><input type="number" min="15" max="1440" step="15" value="${s.budgetWeekdayMin}" data-rt-set="budgetWeekdayMin" inputmode="numeric"><em>${esc(st.fmtShort(s.budgetWeekdayMin * MIN))}</em></div></label>
              <label class="rt-field"><span>周末预算（分钟）</span><div class="rt-inwrap"><input type="number" min="15" max="1440" step="15" value="${s.budgetWeekendMin}" data-rt-set="budgetWeekendMin" inputmode="numeric"><em>${esc(st.fmtShort(s.budgetWeekendMin * MIN))}</em></div></label>
              <label class="rt-field"><span>睡眠开始</span><input type="time" value="${esc(s.sleepStart)}" data-rt-set="sleepStart"></label>
              <label class="rt-field"><span>睡眠结束</span><input type="time" value="${esc(s.sleepEnd)}" data-rt-set="sleepEnd"></label>
            </div>
            <p class="rt-note">凌晨 0 点到「睡眠结束」之间的使用计入当天熬夜额度（对应前一晚没睡）。</p>
            <label class="rt-switch"><input type="checkbox" data-rt-set="enableSleepRule" ${s.enableSleepRule ? 'checked' : ''}><span>睡眠时段上限（分钟）</span><input type="number" min="0" max="600" step="5" value="${s.sleepLimitMin}" data-rt-set="sleepLimitMin" class="rt-inline-num" inputmode="numeric"></label>
            <label class="rt-switch"><input type="checkbox" data-rt-set="enableUnlockRule" ${s.enableUnlockRule ? 'checked' : ''}><span>每日解锁次数上限</span><input type="number" min="1" max="5000" step="5" value="${s.maxUnlocks}" data-rt-set="maxUnlocks" class="rt-inline-num" inputmode="numeric"></label>
            <label class="rt-field rt-narrow"><span>最短有效会话（秒，过滤瞬切）</span><input type="number" min="0" max="120" step="1" value="${s.minSessionSec}" data-rt-set="minSessionSec" inputmode="numeric"></label>
          </div>

          <div class="rt-form-grp">
            <h4>小米屏幕使用时间校准</h4>
            <div class="rt-fgrid">
              <label class="rt-field"><span>校准方式</span><select data-rt-set="calibMode">
                <option value="auto-offset" ${s.calibMode === 'auto-offset' ? 'selected' : ''}>智能锚点偏移（推荐）</option>
                <option value="manual-offset" ${s.calibMode === 'manual-offset' ? 'selected' : ''}>固定偏移分钟</option>
                <option value="off" ${s.calibMode === 'off' ? 'selected' : ''}>关闭校准（看原始值）</option>
              </select></label>
              <label class="rt-field"><span>小米数值对照哪个口径</span><select data-rt-set="anchorBasis">
                <option value="screenOn" ${s.anchorBasis === 'screenOn' ? 'selected' : ''}>物理亮屏（推荐对照小米）</option>
                <option value="effective" ${s.anchorBasis === 'effective' ? 'selected' : ''}>有效使用</option>
              </select></label>
              <label class="rt-field"><span>固定偏移（分钟，正加负减）</span><input type="number" min="-480" max="480" step="5" value="${s.manualOffsetMin}" data-rt-set="manualOffsetMin" inputmode="numeric"></label>
              <div class="rt-field"><span>当前自动偏移估算</span><div class="rt-readonly">${m.autoOffset && m.autoOffset.pairs ? `${esc(st.fmtSignedMin(m.autoOffset.offsetMs))}（${m.autoOffset.pairs} 天对照中位数）` : '还没有对照样本（录入 1 天以上小米时长即可）'}</div></div>
            </div>
            <p class="rt-note">智能锚点偏移：在你同时有系统事件又填了小米时长的日期，计算「小米 − 原始」差值并取近 10 天中位数（量化到 5 分钟）。有锚点的当天精确对齐到小米值，没锚点的日期按中位数扣减——正好抵消固定多算一两个小时的情况。</p>
          </div>

          <div class="rt-form-grp">
            <h4>豁免应用（不计入「净有效」口径）</h4>
            <p class="rt-note">电话、地图、工作必需工具等不算「沉迷使用」。默认已豁免系统电话，可自由增删。</p>
            <div class="rt-chips">${exemptChips || '<span class="rt-quiet">暂无豁免应用</span>'}</div>
            <div class="rt-addrow">
              <input type="text" id="rt-exempt-input" placeholder="输入应用包名（或在上方排行点「设为豁免」）">
              <button type="button" class="mini" data-rt-add-exempt>添加</button>
            </div>
          </div>
        </div>
      </details>
    </section>`

    const backupCard = `<section class="rt-card rt-backup">
      <div class="rt-card-h"><div><h3>独立备份与恢复</h3><p>只含屏幕时长、锚点、打卡与节律设置 · 不涉及插件数据</p></div></div>
      <div class="rt-acts">
        <button class="mini" type="button" data-rt-export>${ic('download')}<span>导出 JSON 备份</span></button>
        <button class="mini" type="button" data-rt-restore>${ic('upload')}<span>恢复备份</span></button>
        <button class="mini danger" type="button" data-rt-clear>${ic('warn')}<span>清空本页数据</span></button>
      </div>
    </section>`

    const apkCard = `<section class="rt-card rt-apk-card">
      <div class="rt-card-h"><div><h3>安卓 App 下载与安装</h3><p>APK 离线构建在仓库内 · 新版含系统用量直读桥</p></div></div>
      <div class="rt-apk-meta">版本 3.3.0（构建 13）<br>包名 <code>com.highlightblock.reader</code></div>
      <p class="rt-note">打包位置：<code>apps/highlight-app/交付/apk/高亮块-android-v3.3.apk</code>（交付文件夹与 zip 根目录也各放了一份）。</p>
      <div class="rt-acts">
        <a class="mini primary rt-dl-link" href="./高亮块App-v3.3-android.apk" download="高亮块-android-v3.3.apk">${ic('download')}<span>下载本目录内 APK</span></a>
      </div>
      <ol class="rt-apk-steps">
        <li>电脑下载后发到小米手机直接装；若数据线连电脑并开了 USB 调试，双击交付目录里的 <code>安装APK到手机.bat</code> 一键安装。</li>
        <li>打开 App → 屏幕节律 → 开启「使用情况访问权限」→ 点「同步近 7 天系统事件」。</li>
      </ol>
    </section>`

    return `<div class="rt-page" id="rt-root">${hero}${checkCard}${poolCard}<div class="rt-duo">${trendCard}${appsCard}</div><div class="rt-duo">${heatCard}${apkCard}</div>${srcCard}${settingsCard}${backupCard}</div>`
  }

  /* ------------------------------------------------------- 抽屉小部件 HTML */

  function anchorDrawerHtml(dateKey, daySummaryText, initialMinutes, hasAnchor) {
    const mins = Number(initialMinutes) || 0
    const h = Math.floor(mins / 60), m = mins % 60
    const chip = (mm) => `<button type="button" class="mini" data-rt-anchor-chip="${mm}">${Math.floor(mm / 60)}h${mm % 60 ? (mm % 60) + 'm' : ''}</button>`
    return `<div class="rt-adrawer" data-date="${esc(dateKey)}">
      <label class="rt-field"><span>哪一天</span><input type="date" id="rt-anc-date" value="${esc(dateKey)}"></label>
      <p class="rt-adrawer-day" id="rt-anc-info">${esc(daySummaryText || '')}</p>
      <div class="rt-time-row">
        <label class="rt-timebox"><input type="number" id="rt-anc-h" min="0" max="23" step="1" value="${h}" inputmode="numeric"><span>小时</span></label>
        <label class="rt-timebox"><input type="number" id="rt-anc-m" min="0" max="59" step="1" value="${m}" inputmode="numeric"><span>分钟</span></label>
      </div>
      <div class="rt-chips rt-quick-h">${[120, 180, 240, 300, 360, 480].map(chip).join('')}</div>
      <p class="rt-note">填小米「屏幕使用时间 / 健康使用手机」里显示的数字。保存后作为这天的精确校准锚点；没同步事件的日子会直接用这个数画趋势和判打卡。</p>
      <div class="rt-acts">
        <button type="button" class="mini primary" data-rt-anchor-save>保存校准</button>
        ${(hasAnchor == null ? mins > 0 : hasAnchor) ? '<button type="button" class="mini" data-rt-anchor-clear>清除该日锚点</button>' : ''}
        <button type="button" class="mini" data-close="1">取消</button>
      </div>
    </div>`
  }

  function dayDetailHtml(dateKey, v, status, anchorMin) {
    const st = stEngine()
    if (!v) return '<p class="rt-quiet">这一天还没有数据。</p>'
    const rows = [
      `统计时长（校准后） <b>${esc(st.fmtDuration(v.metricMs != null ? v.metricMs : v.effectiveMs))}</b>`,
      `原始物理亮屏 <b>${esc(st.fmtDuration(v.screenOnMs))}</b>`,
      `锁屏瞥屏 <b>${esc(st.fmtDuration(v.glanceMs))}</b>`,
      `睡眠时段 <b>${esc(st.fmtDuration(v.nightMs))}</b>`,
    ]
    const apps = (v.apps || []).slice(0, 6).map((a) => `<li class="rt-mini-app"><span>${esc(st.appLabel(a.pkg))}</span><b>${esc(st.fmtShort(a.ms))}</b></li>`).join('')
    const onlyAnchorNote = anchorMin != null && v.screenOnMs <= 0 ? '<p class="rt-note">本日录入的是小米时长锚点（未同步系统事件明细），已按锚点时长参与打卡与蓄水池结算。</p>' : ''
    return `<div class="rt-day-detail" data-date="${esc(dateKey)}">
      <div class="rt-day-status">${status.pass ? '<b class="ok">✓ 这天达标</b>' : v.hasData ? '<b data-tone="warn">这天超出当前节律</b>' : '<span>这天还没有记录</span>'}</div>
      <p class="rt-note">${esc(status.tip || '')}</p>
      <div class="rt-day-kpis">${rows.map((r) => `<span>${r}</span>`).join('')}</div>
      ${anchorMin != null ? `<p class="rt-note">小米锚点：<b>${esc(st.fmtDuration(anchorMin * MIN))}</b></p>` : ''}
      ${onlyAnchorNote}
      ${apps ? `<h4 class="rt-sub-h">应用明细（校准后分布）</h4><ul class="rt-mini-apps">${apps}</ul>` : ''}
      <div class="rt-acts">
        <button type="button" class="mini primary" data-rt-day-checkin data-date="${esc(dateKey)}" data-do="${status.pass ? 'undo' : 'done'}">${status.source === 'manual' ? '撤销手动打卡' : status.pass ? '标记这天未达标' : '为这天补签打卡'}</button>
        <button type="button" class="mini" data-rt-open-anchor data-date="${esc(dateKey)}">修改小米时长锚点</button>
      </div>
    </div>`
  }

  return {
    pluginUsageHtml, buildRhythmModel, rhythmHtml,
    anchorDrawerHtml, dayDetailHtml, metricLabel, corrSourceLabel,
    applyPoolVisual,
  }
})
