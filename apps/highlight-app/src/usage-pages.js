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

  function waveLineD(period, amp) {
    const p = Number(period) || 180
    const a = Number(amp) || 4
    let d = `M ${(-2 * p).toFixed(1)} 0`
    for (let x = -2 * p; x <= 3 * p; x += 4) {
      const y = a * Math.sin((x / p) * Math.PI * 2)
      d += ` L ${x.toFixed(1)} ${y.toFixed(2)}`
    }
    return d
  }

  /** 池卡紧凑中文时长（不带多余空格，窄屏不折行） */
  function fmtPoolDur(ms) {
    const m = Math.max(0, Math.round(Math.abs(Number(ms) || 0) / MIN))
    const h = Math.floor(m / 60), r = m % 60
    if (h > 0) return r > 0 ? `${h}小时${r}分` : `${h}小时`
    return `${m}分`
  }
  function fmtPoolSign(ms) {
    const n = Number(ms) || 0
    return (n < 0 ? '−' : '') + fmtPoolDur(Math.abs(n))
  }

  const POOL_VESSELS = ['cup', 'pool', 'carry']

  /** 降雨等级：按今日动态降水量（今日放出额度）分 4 档，直观表达「日均可用」高低 */
  function rainLevelOf(grantMs) {
    const min = Math.max(0, Number(grantMs) || 0) / MIN
    if (min < 240) return { level: 1, name: '小雨' }
    if (min < 360) return { level: 2, name: '中雨' }
    if (min < 480) return { level: 3, name: '大雨' }
    return { level: 4, name: '暴雨' }
  }

  /** 统一计算云雨生态参考当前展示状态（首次 HTML 与无重绘 applyPoolVisual 共用） */
  function poolViewState(st, settle, simMin, modeIn, vesselIn) {
    const se = settle
    const isCur = se.isCurrentMonth
    const mode = isCur && (modeIn === 'save' || modeIn === 'over') ? modeIn : 'live'
    const vessel = POOL_VESSELS.includes(vesselIn) ? vesselIn : (isCur ? 'cup' : 'pool')
    const t = se.today
    const rain = rainLevelOf(t.grantMs)
    const sim = isCur ? st.poolSimulate(se, mode === 'save' ? 0 : (simMin || 0)) : null
    const simClose = isCur && mode === 'save' ? st.poolSimulate(se, 0) : null

    let upP = se.poolLevelPct, cupP = se.cupLevelPct, carP = se.carryPct
    let poolMs = se.poolBeforeTodayGrantMs, cupMs = se.today.cupRemainMs, carryMs = se.carryMs
    let refilling = false, saveFlow = false, overflow = false, emptyCup = false
    let simExtra = 0

    if (isCur) {
      if (mode === 'save' && simClose) {
        upP = simClose.poolClosePct
        cupP = simClose.toCarryMs > 0 || simClose.backMs > 0 ? 3 : se.cupLevelPct
        carP = simClose.carryClosePct
        poolMs = simClose.poolCloseMs
        cupMs = Math.max(0, simClose.cupRemainMs - simClose.toCarryMs - simClose.backMs)
        carryMs = simClose.carryCloseMs
        saveFlow = simClose.toCarryMs > 0
        overflow = simClose.backMs > 0
      } else {
        upP = sim.poolLevelPct
        cupP = sim.cupLevelPct
        carP = sim.carryPct
        poolMs = sim.poolMs
        cupMs = sim.cupRemainMs
        carryMs = sim.carryMs
        refilling = sim.carryUsedMs > 0
        emptyCup = sim.empty
        simExtra = mode === 'save' ? 0 : sim.extraMin
      }
    }
    const usedNow = sim ? sim.simUsedMs : t.usedMs
    const evapLv = usedNow >= t.grantMs * 1.15 ? 3 : usedNow >= t.grantMs * 0.85 ? 2 : 1

    let bigLabel = '', bigVal = '', sub = '', verdict = '', verdictTone = 'info'
    let stats = []
    if (!isCur) {
      if (vessel === 'pool') {
        bigLabel = '月末云量剩余'
        bigVal = fmtPoolSign(se.poolRemainingMs)
        sub = `月度云量总库 ${fmtPoolDur(se.monthTotalMs)} · 已结算消耗 ${fmtPoolDur(se.settledUsedMs)}`
        poolMs = se.poolRemainingMs
      } else if (vessel === 'carry') {
        bigLabel = '月末结余池塘蓄水'
        bigVal = fmtPoolDur(se.carryMs)
        sub = `池塘封顶 ${fmtPoolDur(se.carryCapMs)} · 本月池塘补水累计 ${fmtPoolDur(se.carryRefilledMs)}`
      } else {
        bigLabel = '本月日均蒸发（日均使用）'
        bigVal = fmtPoolDur(se.avgUsedMs)
        sub = `按 ${se.recordedDays} 天有记录日期统计 · 全月预估 ${fmtPoolDur(se.recordedDays ? Math.round((se.totalUsedMs / se.recordedDays) * se.daysInMonth) : 0)}`
      }
      verdict = `本月每日结余 ${fmtPoolDur(se.totalSaveMs)}、每日超出 ${fmtPoolDur(se.totalOverMs)}；本沙盘仅作月度动态参考。`
      verdictTone = 'info'
      stats = [
        { l: '每日结余合计', v: fmtPoolDur(se.totalSaveMs) },
        { l: '每日超出合计', v: fmtPoolDur(se.totalOverMs) },
        { l: '本月日均', v: fmtPoolDur(se.avgUsedMs) },
      ]
      cupP = se.cupScaleMs > 0 ? Math.max(0, Math.min(100, Math.round((se.avgUsedMs / se.cupScaleMs) * 1000) / 10)) : 0
      return {
        mode, vessel, isCur, bigLabel, bigVal, tone: se.poolRemainingMs < 0 && vessel === 'pool' ? 'warn' : '',
        sub, verdict, verdictTone, simExtra: 0, simBadgeTxt: '',
        rainName: rain.name, rainLevel: rain.level, evapLv: 1, cloudExtra: false,
        refilling: false, saveFlow: false, overflow: false, emptyCup: false,
        upperY: (122 - (upP / 100) * 86).toFixed(2) + 'px',
        cupY: (301 - (cupP / 100) * 92).toFixed(2) + 'px',
        carryY: (301 - (carP / 100) * 92).toFixed(2) + 'px',
        poolCapTxt: fmtPoolDur(poolMs), cupCapTxt: fmtPoolDur(se.avgUsedMs), carryCapTxt: fmtPoolDur(carryMs),
        upperPctTxt: `${Math.round(se.poolLevelPct)}%`, cupPctTxt: `日均占 ${Math.round(cupP)}%`, carryPctTxt: `${Math.round(carP)}%`,
        stats,
      }
    }

    if (vessel === 'pool') {
      bigLabel = mode === 'save' || simExtra > 0 ? '预计月末云量剩余' : '当前天空云量（月度余量）'
      bigVal = fmtPoolSign(poolMs)
      sub = `月度云量总库 ${fmtPoolDur(se.monthTotalMs)} · 今日降水后余量 ${fmtPoolDur(t.poolAfterGrantMs)}`
    } else if (vessel === 'carry') {
      bigLabel = mode === 'save' ? '今晚入塘后池塘蓄水' : (refilling ? '池塘调水后剩余蓄水' : '结余池塘当前蓄水')
      bigVal = fmtPoolDur(carryMs)
      sub = `池塘蓄水封顶 ${fmtPoolDur(se.carryCapMs)} · 已蓄 ${Math.round(carP)}%`
    } else {
      if (mode === 'save' && simClose) {
        bigLabel = '今晚收工预计结余总量'
        bigVal = fmtPoolDur(simClose.toCarryMs + simClose.backMs)
        sub = `其中入塘蓄水 ${fmtPoolDur(simClose.toCarryMs)} · 满塘回云 ${fmtPoolDur(simClose.backMs)}`
      } else {
        bigLabel = simExtra > 0 ? '试算后今日降水余量' : '今日降水剩余可用'
        bigVal = fmtPoolSign(cupMs)
        sub = `${rain.name} · 今日动态降水 ${fmtPoolDur(t.grantMs)} · 今日已用（蒸发）${fmtPoolDur(usedNow)}`
      }
    }
    const tone = (vessel === 'cup' && cupMs < 0) || (vessel === 'pool' && poolMs < 0) ? 'warn' : ''

    if (mode === 'save' && simClose) {
      if (simClose.backMs > 0) { verdict = `池塘已满，今晚多余结余 ${fmtPoolDur(simClose.backMs)} 化作水汽回流云层。`; verdictTone = 'carry' }
      else if (simClose.toCarryMs > 0) { verdict = `今晚收工把未用完的降水结余 ${fmtPoolDur(simClose.toCarryMs)} 汇入池塘，明早照常下雨。`; verdictTone = 'save' }
      else { verdict = '今日降水已用尽或超支，今晚无新增结余入塘，明早照常按剩余日均降水。'; verdictTone = 'info' }
      stats = [
        { l: '今晚入塘结余', v: fmtPoolDur(simClose.toCarryMs) },
        { l: '满塘回流云量', v: fmtPoolDur(simClose.backMs) },
        { l: '明日预计降水', v: fmtPoolDur(simClose.tomorrowGrantMs) },
      ]
    } else {
      if (sim.overMs > 0) {
        if (sim.poolExtraMs > 0) { verdict = `蒸发超支 ${fmtPoolDur(sim.overMs)}：池塘补水 ${fmtPoolDur(sim.carryUsedMs)}，云量垫付 ${fmtPoolDur(sim.poolExtraMs)}。`; verdictTone = 'warn' }
        else { verdict = `蒸发超出今日降水 ${fmtPoolDur(sim.overMs)}：正从结余池塘调水补入 ${fmtPoolDur(sim.carryUsedMs)}。`; verdictTone = 'carry' }
      } else if (sim.toCarryMs > 0) {
        verdict = sim.backMs > 0
          ? `预计今晚结余入塘 ${fmtPoolDur(sim.toCarryMs)}，满塘后多出的 ${fmtPoolDur(sim.backMs)} 蒸腾回云。`
          : `预计今晚结余 ${fmtPoolDur(sim.toCarryMs)} 汇入池塘（明早仍按剩余日均降水）。`
        verdictTone = 'save'
      } else if (sim.backMs > 0 && sim.cupRemainMs > 0) {
        verdict = `结余池塘已蓄满，预计今晚结余 ${fmtPoolDur(sim.backMs)} 将全部化作水汽回流云层。`
        verdictTone = 'carry'
      } else {
        verdict = `今日降水（${rain.name}）刚好用完，池塘暂未调水。`
        verdictTone = 'info'
      }
      stats = [
        { l: '今日降水（动态）', v: `${rain.name} ${fmtPoolDur(t.grantMs)}` },
        { l: simExtra > 0 ? '试算蒸发总量' : '蒸发已用', v: fmtPoolDur(sim.simUsedMs) },
        { l: '明日预计降水', v: fmtPoolDur(sim.tomorrowGrantMs) },
      ]
    }

    return {
      mode, vessel, isCur, bigLabel, bigVal, tone, sub, verdict, verdictTone,
      simExtra, simBadgeTxt: `试算 +${simExtra} 分 · 复位`,
      rainName: rain.name, rainLevel: rain.level, evapLv, cloudExtra: !!(sim && sim.poolExtraMs > 0),
      refilling, saveFlow, overflow, emptyCup,
      upperY: (122 - (upP / 100) * 86).toFixed(2) + 'px',
      cupY: (301 - (cupP / 100) * 92).toFixed(2) + 'px',
      carryY: (301 - (carP / 100) * 92).toFixed(2) + 'px',
      poolCapTxt: fmtPoolSign(poolMs), carryCapTxt: fmtPoolDur(carryMs), cupCapTxt: mode === 'save' ? '收工后' : fmtPoolSign(cupMs),
      upperPctTxt: `${Math.round(upP)}%`, cupPctTxt: mode === 'save' ? `${fmtPoolDur(cupMs)}` : `${Math.round(cupP)}%`, carryPctTxt: `${Math.round(carP)}%`,
      stats,
    }
  }

  /** 交互无重绘更新生态水位、降雨等级、蒸发强度、水流状态与选中态 */
  function applyPoolVisual(root, st, settle, simMin, modeArg, vesselArg) {
    if (!root || !st || !settle) return null
    const tank = root.querySelector('[data-pool-tank]')
    const prevMode = tank ? tank.getAttribute('data-flow-mode') : 'live'
    const prevVessel = tank ? tank.getAttribute('data-vessel') : 'cup'
    const mode = modeArg || prevMode || 'live'
    const vessel = vesselArg || prevVessel || 'cup'
    const t = poolViewState(st, settle, simMin, mode, vessel)
    if (tank) {
      tank.style.setProperty('--pool-upper-y', t.upperY)
      tank.style.setProperty('--pool-cup-y', t.cupY)
      tank.style.setProperty('--pool-carry-y', t.carryY)
      tank.setAttribute('data-flow-mode', t.mode)
      tank.setAttribute('data-vessel', t.vessel)
      tank.setAttribute('data-rain-level', String(t.rainLevel))
      tank.setAttribute('data-evap', String(t.evapLv))
      if (t.cloudExtra) tank.setAttribute('data-cloud-extra', '1'); else tank.removeAttribute('data-cloud-extra')
      if (t.refilling) tank.setAttribute('data-refilling', '1'); else tank.removeAttribute('data-refilling')
      if (t.saveFlow) tank.setAttribute('data-save-flow', '1'); else tank.removeAttribute('data-save-flow')
      if (t.overflow) tank.setAttribute('data-overflow', '1'); else tank.removeAttribute('data-overflow')
      if (t.emptyCup) tank.setAttribute('data-cup-zero', '1'); else tank.removeAttribute('data-cup-zero')
    }
    const card = root.querySelector('[data-pool-card]')
    if (card) card.setAttribute('data-sim', t.simExtra > 0 ? '1' : '0')
    const setTxt = (sel, val, tone) => {
      const el = root.querySelector(sel)
      if (!el) return
      el.textContent = val
      if (tone !== undefined) el.setAttribute('data-tone', tone)
    }
    setTxt('[data-pool-focus-label]', t.bigLabel)
    setTxt('[data-pool-focus-val]', t.bigVal, t.tone)
    setTxt('[data-pool-focus-sub]', t.sub)
    const rb = root.querySelector('[data-pool-rain-badge]')
    if (rb) { rb.textContent = t.rainName; rb.setAttribute('data-level', String(t.rainLevel)); rb.hidden = !t.isCur || t.vessel !== 'cup' }
    const vd = root.querySelector('[data-pool-refill]')
    if (vd) { vd.textContent = t.verdict; vd.setAttribute('data-tone', t.verdictTone) }
    setTxt('[data-pool-upper-cap]', t.poolCapTxt)
    setTxt('[data-pool-cup-cap]', t.cupCapTxt)
    setTxt('[data-pool-carry-cap]', t.carryCapTxt)
    setTxt('[data-pool-upper-pct]', t.upperPctTxt)
    setTxt('[data-pool-cup-pct]', t.cupPctTxt)
    setTxt('[data-pool-carry-pct]', t.carryPctTxt)
    t.stats.forEach((s, i) => {
      setTxt(`[data-pool-sl="${i}"]`, s.l)
      setTxt(`[data-pool-sv="${i}"]`, s.v)
    })
    root.querySelectorAll('[data-rt-pool-mode]').forEach((b) => {
      const on = b.getAttribute('data-rt-pool-mode') === t.mode
      b.setAttribute('data-on', on ? '1' : '0')
      b.classList.toggle('on', on)
      b.setAttribute('aria-pressed', on ? 'true' : 'false')
    })
    root.querySelectorAll('[data-pool-vchip]').forEach((b) => {
      b.setAttribute('data-on', b.getAttribute('data-pool-vchip') === t.vessel ? '1' : '0')
    })
    const badge = root.querySelector('[data-pool-sim-badge]')
    if (badge) { badge.hidden = t.simExtra <= 0; badge.textContent = t.simBadgeTxt || `试算预览 +${t.simExtra} 分钟 · 点击复位` }
    const range = root.querySelector('[data-rt-pool-sim]')
    const rVal = Math.max(0, Math.min(480, Math.round(Number(simMin) || 0)))
    if (range && Number(range.value) !== rVal) range.value = String(rVal)
    setTxt('[data-pool-sim-out]', `${rVal} 分`)
    return t
  }

  /** 「i」详情图标点击后打开的抽屉说明：生态系统口径、闭环调用、静态与动态隔离边界 */
  function poolGuideHtml(se, settings, icFn) {
    const ic = typeof icFn === 'function' ? icFn : () => ''
    if (!se) return '<p class="rt-note">暂无数据</p>'
    const s = settings || {}
    const capMin = Math.round(se.carryCapMs / MIN)
    const capH = Math.round((capMin / 60) * 10) / 10
    const capLabel = capMin + ' 分钟（' + capH + ' 小时）'
    return `<div class="rt-pg">
      <div class="rt-pg-eq">
        <small>两套标准完全分开（最重要）</small>
        <div class="rt-pg-eq-f">健康打卡看「固定健康标准」：不统计、不结转每日结余或超支；云雨生态只看「月度动态余量」，是你个人的参考沙盘。</div>
        <span class="rt-pg-ok">${se.poolConservationOk ? '✓ 生态参考账本内部逐毫秒守恒，且不会改动打卡预算' : '按已结算日汇总'}</span>
      </div>
      <ol class="rt-pg-list">
        <li><span class="rt-pg-ic">${ic('inbox')}</span><div><b>① 云量 → 降水（月度总量 → 动态日均可用）</b><p>「云量」是月度动态总水量。每天首次打开时按「剩余云量 ÷ 本月剩余天数」下一场雨，这就是<strong>今日动态日均可用降水</strong>；下完存快照，当天不再重算，第二天按新的剩余日均再下。</p></div></li>
        <li><span class="rt-pg-ic">${ic('bolt')}</span><div><b>② 降雨等级怎么分</b><p>按今日降水时长（今日动态放出额度）分 4 档：<strong>小雨 &lt;4小时、中雨 4–6小时、大雨 6–8小时、暴雨 ≥8小时</strong>。雨丝疏密与动画速度随等级变化，只用来直观感受当天余量宽裕程度。</p></div></li>
        <li><span class="rt-pg-ic">${ic('sun')}</span><div><b>③ 蒸发量与结余入塘</b><p>「蒸发量」就是当天真实使用时长，太阳热蒸汽强度随已用量上升。今天用不完的降水不会消失，收工跨日结算时汇入右侧<strong>结余池塘</strong>蓄水；第二天照样按剩余日均正常降水。</p></div></li>
        <li><span class="rt-pg-ic">${ic('refresh')}</span><div><b>④ 结余如何被调用：池塘补水与满塘回云</b><p>当天蒸发超过今日降水（超支）时，优先从「结余池塘」调水补进流域（左侧弧形水流），池塘抽干了还不够才由「云量」额外垫付。池塘蓄水达到封顶（当前 ${capLabel}，默认 8 小时）即不再自动补入，多出的结余化作水汽沿右侧外环回流云量，闭环不浪费。</p></div></li>
      </ol>
      <div class="rt-pg-sep">静态健康标准 vs 动态生态参考</div>
      <ul class="rt-pg-notes">
        <li><b>静态健康标准（用于打卡）</b>：就是上方设置里的固定每日健康预算（平日 ${s.budgetWeekdayMin || '—'} 分 / 周末 ${s.budgetWeekendMin || '—'} 分，加上你开启的睡眠、解锁规则）。每天用量不超这个固定标准就算达标，<strong>不算昨日结余抵扣、也不算历史超支欠账</strong>，因此一个月下来不会自我污染。</li>
        <li><b>动态日均可用（生态参考用）</b>：只用于这张生态卡，告诉你「按本月剩下的总量平均到剩下的日子，每天还能用多久」。它和上方静态标准互不相通，试算滑块和「结余入塘 / 超支试算」演示也不会写回打卡。</li>
        <li><b>边界规则</b>：无记录的日子不降水也不结算；已存快照的过去日按当天原降水量结算，中途改月度参数不会追溯改写过去；点「重新计算今日降水」才会把今日降水按当前剩余日均重算并固定。</li>
      </ul>
      ${s.poolMonthTotalMin ? `<p class="rt-pg-foot">当前参考参数：月度云量 ${fmtPoolDur(Number(s.poolMonthTotalMin) * MIN)} · 池塘蓄水封顶 ${capLabel}（内部账本口径：monthTotalMin / carryCapMin）</p>` : ''}
    </div>`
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
      const stamp = c.state.indexOf('done') === 0 ? `<i class="cal-stamp">${ic('check')}</i>` : c.state.indexOf('miss') === 0 ? `<i class="cal-miss">${ic('close')}</i>` : ''
      return `<button type="button" class="rt-cal-cell" data-state="${esc(c.state)}" data-rt-day="${esc(c.key)}" ${c.state === 'future' ? 'disabled' : ''} title="${esc(c.tip)}" aria-label="${esc(c.tip)}"><span class="cal-dnum">${c.day}</span>${stamp}</button>`
    }).join('')
    const todayPill = !m.ts.pass ? (m.tv.hasData ? '今日超预算未打卡' : '今日待记录') : (m.ts.source === 'manual' ? '今日手动打卡' : '今日已自动盖章')
    const cheer = cs.elapsedDays === 0 ? '新的一天还没开始，今晚留半小时无屏时间就很棒。'
      : cs.passRatePct >= 80 ? '本月节律非常稳，你把留白过成了日常。'
      : cs.passRatePct >= 50 ? '已经有一半以上日子守住了节奏，继续保持自己的步调。'
      : '记录本身就是好的开始，今晚睡前早放 20 分钟手机就是下一格绿章。'
    const checkCard = `<section class="rt-card rt-mcal-card">
      <div class="rt-card-h"><div><h3>打卡日历</h3><p>按固定健康标准自动打卡 · 成功绿对号 / 失败红叉</p></div></div>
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
            <b>静态健康标准（固定）</b>
            <p>当日用量 ≤ 平日 ${s.budgetWeekdayMin} 分 / 周末 ${s.budgetWeekendMin} 分${s.enableSleepRule ? `，且睡眠 ≤ ${s.sleepLimitMin} 分` : ''}${s.enableUnlockRule ? `，且解锁 ≤ ${s.maxUnlocks} 次` : ''}。</p>
            <p>只看当天固定标准，不统计也不结转每日结余与超支，与下方生态参考互不影响。</p>
            <p class="rt-cheer">${esc(cheer)}</p>
          </div>
        </div>
      </div>
      <div class="rt-cal-legend"><span><i class="lg-ic lg-ok" data-state="done-auto">${ic('check')}</i>打卡成功</span><span><i class="lg-ic lg-no" data-state="miss">${ic('close')}</i>未达健康标准</span><span><i data-state="none"></i>无记录</span><span class="rt-cal-hint">点任意日期看详情 / 补签</span></div>
    </section>`

    // 2) 云雨生态参考（月度云量 → 今日动态降水 → 蒸发；结余入池塘、超支池塘补水、满塘回云；仅个人参考）
    const se = m.settle
    const isCurM = se.isCurrentMonth
    const mode0 = isCurM && (opts.poolMode === 'save' || opts.poolMode === 'over') ? opts.poolMode : 'live'
    const vessel0 = POOL_VESSELS.includes(opts.poolVessel) ? opts.poolVessel : (isCurM ? 'cup' : 'pool')
    const ft = poolViewState(st, se, 0, mode0, vessel0)
    const waveB1 = wavePathD(180, 3.4, 2.4), waveA1 = wavePathD(180, 4.2, 0), waveL1 = waveLineD(180, 4.2)
    const maxBarMs = Math.max(30 * MIN, se.days.reduce((mx, d) => Math.max(mx, d.overMs || 0, d.saveMs || 0), 0))
    const poolBars = se.days.map((d) => {
      const upPct = !d.isFuture && d.saveMs > 0 ? Math.max(14, Math.round((d.saveMs / maxBarMs) * 100)) : 0
      const dnPct = !d.isFuture && d.overMs > 0 ? Math.max(14, Math.round((d.overMs / maxBarMs) * 100)) : 0
      const stTxt = d.isFuture ? '未来日期' : !d.settled && !d.isToday ? '无记录 · 不结算'
        : d.isToday ? `今日放水 ${fmtPoolDur(d.grantMs)} · 已用 ${fmtPoolDur(d.usedMs)}（明早入账）`
        : `放水 ${fmtPoolDur(d.grantMs)} · 已用 ${fmtPoolDur(d.usedMs)}`
      const dayNum = Number(d.key.slice(8, 10))
      const tip = `${dayNum}日 · ` + (!d.isFuture && d.hasData && !d.isToday
        ? (d.overMs > 0 ? `超出 ${fmtPoolDur(d.overMs)}` : d.saveMs > 0 ? `结余 ${fmtPoolDur(d.saveMs)}` : '刚好持平') + `（${stTxt}）`
        : stTxt)
      return `<button type="button" class="pool-bar-col${d.isToday ? ' today' : ''}${d.isFuture ? ' future' : ''}" data-rt-day="${esc(d.key)}" data-bar-tip="${esc(tip)}" ${d.isFuture ? 'disabled' : ''} aria-label="${esc(d.key + '：' + stTxt)}"><span class="pool-bar-pos">${upPct ? `<i style="--bh:${upPct}%"></i>` : ''}</span><span class="pool-bar-neg">${dnPct ? `<i style="--bh:${dnPct}%"></i>` : ''}</span></button>`
    }).join('')

    const pipeDrops = (targetId, cls, specs) => `<g class="pool-drops ${cls}">${specs.map(([r, dur, begin]) => `<circle class="pool-drop" r="${r}"><animateMotion dur="${dur}" begin="${begin}" repeatCount="indefinite"><mpath href="#${targetId}"/></animateMotion></circle>`).join('')}</g>`
    const cloudD = 'M 64 122 C 44 122 34 108 40 94 C 45 82 60 79 72 84 C 80 62 106 54 126 64 C 140 40 176 34 200 48 C 220 34 252 42 262 66 C 284 60 308 74 306 98 C 318 106 312 122 296 122 Z'
    const basinInD = 'M 40 202 L 188 202 C 193 202 195 206 194 212 L 189 290 C 188 297 183 301 175 301 L 53 301 C 45 301 40 297 39 290 L 34 212 C 33 206 35 202 40 202 Z'
    const rainSpecs = [[58, 124], [72, 118], [86, 128], [100, 122], [114, 126], [128, 120], [142, 128], [156, 122], [170, 125]]

    const svgMarkup = `<svg class="rt-pool-svg" viewBox="0 0 360 336" role="img" aria-label="云雨生态系统图：云量降雨形成今日降水，蒸发消耗，结余汇入池塘，超支由池塘补水，满塘回云">
            <defs>
              <linearGradient id="rtUpGrad" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" class="pool-gs-0"/><stop offset="32%" class="pool-gs-a"/><stop offset="100%" class="pool-gs-b"/></linearGradient>
              <linearGradient id="rtCupGrad" class="rt-cup-grad" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" class="pool-gs-0"/><stop offset="32%" class="pool-gs-a"/><stop offset="100%" class="pool-gs-b"/></linearGradient>
              <linearGradient id="rtCarGrad" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" class="pool-gs-a"/><stop offset="100%" class="pool-gs-b"/></linearGradient>
              <linearGradient id="rtCloudShell" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" class="cloud-sh-0"/><stop offset="100%" class="cloud-sh-1"/></linearGradient>
              <linearGradient id="rtSheenGrad" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" class="pool-sh-0"/><stop offset="45%" class="pool-sh-1"/><stop offset="100%" class="pool-sh-2"/></linearGradient>
              <clipPath id="rtClipUp"><path d="${cloudD}"/></clipPath>
              <clipPath id="rtClipCup"><path d="${basinInD}"/></clipPath>
              <clipPath id="rtClipCar"><rect x="238" y="202" width="84" height="99" rx="27"/></clipPath>
              <path id="rtPipeRefill" d="M 234 228 C 218 214, 206 216, 194 236"/>
              <path id="rtPipeSave" d="M 196 270 C 210 270, 220 272, 236 272"/>
              <path id="rtPipeOver" d="M 324 198 C 352 192, 350 106, 298 82"/>
            </defs>

            <ellipse class="eco-sky-glow" cx="178" cy="118" rx="156" ry="104"/>

            <path class="cloudlet cl-a" d="M 14 62 C 8 62 6 56 10 52 C 13 48 20 48 23 51 C 27 43 40 44 42 53 C 48 54 48 62 42 62 Z"/>
            <path class="cloudlet cl-b" d="M 318 44 C 312 44 311 38 315 35 C 318 31 325 32 327 35 C 331 28 342 29 344 37 C 349 38 349 44 344 44 Z"/>

            <g class="pool-vessel" data-pool-vessel="pool" aria-hidden="true">
              <path class="pool-tank-shadow" d="${cloudD}" transform="translate(0 4)"/>
              <path class="cloud-shell-bg" d="${cloudD}" fill="url(#rtCloudShell)"/>
              <g clip-path="url(#rtClipUp)"><g class="pool-upper-water">
                <path class="pool-wave pool-wave-b" d="${waveB1}" fill="url(#rtUpGrad)"/>
                <path class="pool-wave pool-wave-a" d="${waveA1}" fill="url(#rtUpGrad)"/>
                <path class="pool-wave-line" d="${waveL1}" fill="none"/>
                <circle class="pool-bub pb1" cx="92" cy="54" r="2.3"/><circle class="pool-bub pb2" cx="172" cy="60" r="1.9"/><circle class="pool-bub pb3" cx="248" cy="52" r="2.4"/>
              </g></g>
              <path class="cloud-shell-rim" d="${cloudD}"/>
              <path class="pool-focus-ring cloud-focus" d="${cloudD}"/>
            </g>

            <g class="rain-layer" aria-hidden="true">
              ${rainSpecs.map(([x, y], i) => `<line class="rain-line rl${i + 1}" x1="${x}" y1="${y}" x2="${x - 3}" y2="${y + 12}"/>`).join('')}
            </g>
            <g class="evap-layer" aria-hidden="true">
              <path class="evap-wisp ew1" d="M 206 188 C 201 179 211 171 206 162 C 202 154 210 148 208 140"/>
              <path class="evap-wisp ew2" d="M 217 190 C 212 181 222 173 217 164 C 213 156 221 150 219 142"/>
              <path class="evap-wisp ew3" d="M 197 186 C 192 178 202 170 197 161"/>
            </g>

            <g class="eco-streams" fill="none" stroke-linecap="round">
              <path class="eco-stream-bed" d="M 196 270 C 210 270, 220 272, 236 272"/>
              <path class="eco-stream-bed" d="M 234 228 C 218 214, 206 216, 194 236"/>
              <path class="pool-flow-line pool-refill-flow f-refill" d="M 234 228 C 218 214, 206 216, 194 236"/>
              <path class="pool-flow-line f-save" d="M 196 270 C 210 270, 220 272, 236 272"/>
              <path class="pool-flow-line f-over" d="M 324 198 C 352 192, 350 106, 298 82"/>
              ${pipeDrops('rtPipeRefill', 'drops-refill', [[3, '1.8s', '0s'], [2.2, '1.8s', '-0.9s']])}
              ${pipeDrops('rtPipeSave', 'drops-save', [[2.8, '1.5s', '0s'], [2.1, '1.5s', '-0.75s']])}
              ${pipeDrops('rtPipeOver', 'drops-over', [[2.8, '2.2s', '0s'], [2.1, '2.2s', '-1.1s']])}
            </g>

            <g class="pool-vessel" data-pool-vessel="cup" aria-hidden="true">
              <path class="pool-tank-shadow" d="M 38 194 L 190 194 C 198 194 202 200 201 210 L 195 292 C 194 302 186 308 176 308 L 52 308 C 42 308 34 302 33 292 L 27 210 C 26 200 30 194 38 194 Z" transform="translate(0 4)"/>
              <path class="pool-tank-bg" d="M 38 194 L 190 194 C 198 194 202 200 201 210 L 195 292 C 194 302 186 308 176 308 L 52 308 C 42 308 34 302 33 292 L 27 210 C 26 200 30 194 38 194 Z"/>
              <g clip-path="url(#rtClipCup)">
                <g class="pool-cup-water">
                  <path class="pool-wave pool-wave-b" d="${waveB1}" fill="url(#rtCupGrad)"/>
                  <path class="pool-wave pool-wave-a" d="${waveA1}" fill="url(#rtCupGrad)"/>
                  <path class="pool-wave-line" d="${waveL1}" fill="none"/>
                  <rect class="pool-cup-refill-glow" x="20" y="0" width="180" height="105"/>
                  <ellipse class="rain-ripple rrp1" cx="88" cy="2.5" rx="6" ry="2"/>
                  <ellipse class="rain-ripple rrp2" cx="138" cy="3" rx="6" ry="2"/>
                </g>
                <g class="pool-inflow-sparks"><circle class="pis p1" cx="192" cy="232" r="2.4"/><circle class="pis p2" cx="196" cy="234" r="1.9"/><circle class="pis p3" cx="188" cy="233" r="1.7"/></g>
              </g>
              <path class="pool-glass-sheen" d="M 40 202 L 188 202 C 193 202 195 206 194 212 L 189 290 C 188 297 183 301 175 301 L 53 301 C 45 301 40 297 39 290 L 34 212 C 33 206 35 202 40 202 Z" fill="url(#rtSheenGrad)"/>
              <path class="pool-tank-glass" d="M 38 194 L 190 194 C 198 194 202 200 201 210 L 195 292 C 194 302 186 308 176 308 L 52 308 C 42 308 34 302 33 292 L 27 210 C 26 200 30 194 38 194 Z"/>
              <rect class="pool-focus-ring" x="23" y="190" width="182" height="122" rx="30"/>
            </g>

            <g class="pool-vessel" data-pool-vessel="carry" aria-hidden="true">
              <rect class="pool-tank-shadow" x="235" y="200" width="90" height="112" rx="34"/>
              <rect class="pool-tank-bg" x="232" y="194" width="96" height="114" rx="34"/>
              <g clip-path="url(#rtClipCar)"><g class="pool-carry-water">
                <path class="pool-wave pool-wave-b" d="${waveB1}" fill="url(#rtCarGrad)"/>
                <path class="pool-wave pool-wave-a" d="${waveA1}" fill="url(#rtCarGrad)"/>
                <path class="pool-wave-line" d="${waveL1}" fill="none"/>
                <ellipse class="lotus-leaf" cx="272" cy="3.5" rx="8.5" ry="3"/>
              </g></g>
              <rect class="pool-glass-sheen" x="238" y="202" width="84" height="99" rx="27" fill="url(#rtSheenGrad)"/>
              <rect class="pool-tank-glass" x="232" y="194" width="96" height="114" rx="34"/>
              <line class="pool-cap-line" x1="240" y1="209" x2="320" y2="209"/>
              <rect class="pool-focus-ring" x="228" y="190" width="104" height="122" rx="38"/>
            </g>
          </svg>`

    const poolCard = `<section class="rt-card rt-pool-card" data-pool-card data-sim="${ft.simExtra > 0 ? '1' : '0'}">
      <div class="rt-card-h rt-pool-head"><div><h3>云雨生态参考</h3><p>云量降水与蒸发 · 结余入池塘、超支池塘补水</p></div>
        <div class="rt-pool-hr"><span class="rt-pool-mtag">${esc(mInfo.label.split('年').pop().trim())}${isCurM ? ` · 今日放水 ${esc(fmtPoolDur(se.today.grantMs))}` : ' · 已结算'}</span>
          <button type="button" class="rt-pool-help" data-rt-pool-help aria-label="查看生态参考口径与闭环说明" title="生态口径与闭环说明">${ic('info')}</button>
        </div></div>

      <div class="rt-pool-main">
        <div class="rt-pool-left">
          ${isCurM ? `<div class="rt-pool-modes" role="group" aria-label="生态参考演示模式">
            <button type="button" class="rt-pool-mode${ft.mode === 'live' ? ' on' : ''}" data-rt-pool-mode="live" data-on="${ft.mode === 'live' ? '1' : '0'}" aria-pressed="${ft.mode === 'live'}">${ic('clock')}<span>实时</span></button>
            <button type="button" class="rt-pool-mode${ft.mode === 'save' ? ' on' : ''}" data-rt-pool-mode="save" data-on="${ft.mode === 'save' ? '1' : '0'}" aria-pressed="${ft.mode === 'save'}">${ic('inbox')}<span>结余入塘</span></button>
            <button type="button" class="rt-pool-mode${ft.mode === 'over' ? ' on' : ''}" data-rt-pool-mode="over" data-on="${ft.mode === 'over' ? '1' : '0'}" aria-pressed="${ft.mode === 'over'}">${ic('bolt')}<span>超支试算</span></button>
          </div>` : ''}

          <div class="rt-pool-stage" data-pool-tank data-flow-mode="${ft.mode}" data-vessel="${ft.vessel}" data-rain-level="${ft.rainLevel}" data-evap="${ft.evapLv}"${ft.cloudExtra ? ' data-cloud-extra="1"' : ''}${ft.refilling ? ' data-refilling="1"' : ''}${ft.saveFlow ? ' data-save-flow="1"' : ''}${ft.overflow ? ' data-overflow="1"' : ''}${ft.emptyCup ? ' data-cup-zero="1"' : ''} style="--pool-upper-y:${ft.upperY};--pool-cup-y:${ft.cupY};--pool-carry-y:${ft.carryY}">
            ${svgMarkup}
          </div>

          <div class="pool-vchips">
            <button type="button" class="pool-vchip" data-pool-vchip="pool" data-on="${ft.vessel === 'pool' ? '1' : '0'}"><span class="pvc-l"><i class="sw-up"></i>云量</span><span class="pvc-v"><b data-pool-upper-cap>${esc(ft.poolCapTxt)}</b><small data-pool-upper-pct>${esc(ft.upperPctTxt)}</small></span></button>
            <button type="button" class="pool-vchip" data-pool-vchip="cup" data-on="${ft.vessel === 'cup' ? '1' : '0'}"><span class="pvc-l"><i class="sw-cup"></i>今日降水</span><span class="pvc-v"><b data-pool-cup-cap>${esc(ft.cupCapTxt)}</b><small data-pool-cup-pct>${esc(ft.cupPctTxt)}</small></span></button>
            <button type="button" class="pool-vchip" data-pool-vchip="carry" data-on="${ft.vessel === 'carry' ? '1' : '0'}"><span class="pvc-l"><i class="sw-car"></i>结余池塘</span><span class="pvc-v"><b data-pool-carry-cap>${esc(ft.carryCapTxt)}</b><small data-pool-carry-pct>${esc(ft.carryPctTxt)}</small></span></button>
          </div>
        </div>

        <div class="rt-pool-read">
          <div class="rt-pool-label-row"><span class="rt-pool-label" data-pool-focus-label>${esc(ft.bigLabel)}</span><span class="rt-rain-badge" data-pool-rain-badge data-level="${ft.rainLevel}"${isCurM && ft.vessel === 'cup' ? '' : ' hidden'}>${esc(ft.rainName)}</span></div>
          <div class="rt-pool-focus-row"><b class="rt-pool-big" data-pool-focus-val data-tone="${ft.tone}">${esc(ft.bigVal)}</b>
            <button type="button" class="rt-pool-sim-badge" data-pool-sim-badge data-rt-pool-sim-reset="1" ${ft.simExtra > 0 ? '' : 'hidden'}>${esc(ft.simBadgeTxt || '试算预览 · 点击复位')}</button></div>
          <p class="rt-pool-subline" data-pool-focus-sub>${esc(ft.sub)}</p>
          <div class="rt-pool-stats">${ft.stats.map((s, i) => `<div class="rt-pool-st"><small data-pool-sl="${i}">${esc(s.l)}</small><b data-pool-sv="${i}">${esc(s.v)}</b></div>`).join('')}</div>
          <p class="rt-pool-verdict" data-pool-refill data-tone="${ft.verdictTone}">${esc(ft.verdict)}</p>

          ${isCurM ? `<div class="rt-pool-simbox">
            <div class="rt-pool-sim-h"><label for="rt-pool-sim-range">试算今天多蒸发一会儿</label><b data-pool-sim-out>0 分</b></div>
            <input type="range" id="rt-pool-sim-range" min="0" max="480" step="10" value="0" data-rt-pool-sim aria-label="试算额外使用分钟数">
            <div class="rt-pool-sim-acts">
              <button type="button" class="mini" data-rt-pool-sim-add="30">+30分</button>
              <button type="button" class="mini" data-rt-pool-sim-add="60">+1小时</button>
              <button type="button" class="mini" data-rt-pool-sim-add="120">+2小时</button>
              <button type="button" class="mini" data-rt-pool-sim-add="0">复位</button>
            </div>
          </div>` : ''}
        </div>
      </div>

      <div class="rt-pool-settle-wrap">
        <div class="rt-pool-sec-h"><span>月度独立结算</span><small>动态日均参考 · 与健康打卡预算分开</small></div>
        <div class="rt-pool-settle">
          <div class="rt-ps-cell" data-k="save"><div class="ps-top"><small>每日结余合计</small><em>${se.saveDays} 天</em></div><b>${esc(fmtPoolDur(se.totalSaveMs))}</b></div>
          <div class="rt-ps-cell" data-k="over"><div class="ps-top"><small>每日超出合计</small><em>${se.overDays} 天</em></div><b>${esc(fmtPoolDur(se.totalOverMs))}</b></div>
          <div class="rt-ps-cell" data-k="net"><div class="ps-top"><small>本月净结余</small><em>${se.poolConservationOk ? '守恒 ✓' : ''}</em></div><b data-tone="${se.netMs < 0 ? 'warn' : 'ok'}">${esc(fmtPoolSign(se.netMs))}</b></div>
          <div class="rt-ps-cell" data-k="avg"><div class="ps-top"><small>本月日均时长</small><em>${se.recordedDays} 天记录</em></div><b>${esc(fmtPoolDur(se.avgUsedMs))}</b></div>
        </div>
      </div>

      <div class="rt-pool-bars-box">
        <div class="rt-pool-bars-head">
          <span class="rt-pool-bars-title"><i class="bkey-up"></i>结余<i class="bkey-dn"></i>超出</span>
          <span class="rt-pool-bars-tip" data-pool-bar-tip>${isCurM ? '今日明早入账 · 点柱子看详情' : '点柱子看当天明细'}</span>
        </div>
        <div class="rt-pool-bars">${poolBars}</div>
        <div class="rt-pool-bars-x"><span>1 日</span><span>5</span><span>10</span><span>15</span><span>20</span><span>25</span><span>${se.daysInMonth} 日</span></div>
      </div>

      <details class="rt-details" data-rt-pool-details${opts && opts.poolDetailsOpen ? ' open' : ''}>
        <summary>调整生态参考参数</summary>
        <div class="rt-form">
          <div class="rt-fgrid">
            <label class="rt-field"><span>月度云量总水量（分钟，9000＝150小时）</span><input type="number" min="60" max="50000" step="60" value="${s.poolMonthTotalMin}" data-rt-set="poolMonthTotalMin" inputmode="numeric"></label>
            <label class="rt-field"><span>结余池塘蓄水封顶（分钟，480＝8小时）</span><input type="number" min="30" max="1440" step="30" value="${s.poolCarryCapMin}" data-rt-set="poolCarryCapMin" inputmode="numeric"></label>
          </div>
          ${isCurM ? `<div class="rt-pool-recalc-row"><button type="button" class="mini" data-rt-pool-recalc="1">重新计算今日降水</button></div>` : ''}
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
      <div class="rt-card-h"><div><h3>安卓 App 下载与安装</h3><p>工作台 1.0 · APK 离线构建在仓库内 · 含系统用量直读桥</p></div></div>
      <div class="rt-apk-meta">版本 1.0（构建 14）<br>包名 <code>com.highlightblock.reader</code>（覆盖安装保留本机数据）</div>
      <p class="rt-note">打包位置：<code>apps/highlight-app/交付/apk/工作台-android-1.0.apk</code>（交付文件夹与 zip 根目录也各放了一份）。</p>
      <div class="rt-acts">
        <a class="mini primary rt-dl-link" href="./工作台App-1.0-android.apk" download="工作台-android-1.0.apk">${ic('download')}<span>下载本目录内 APK</span></a>
      </div>
      <ol class="rt-apk-steps">
        <li>电脑下载后发到小米手机直接装；若数据线连电脑并开了 USB 调试，双击交付目录里的 <code>安装APK到手机.bat</code> 一键安装。</li>
        <li>打开 App → 屏幕节律 → 开启「使用情况访问权限」→ 点「同步近 7 天系统事件」。</li>
      </ol>
    </section>`

    return `<div class="rt-page" id="rt-root">${hero}<div class="rt-duo">${trendCard}${appsCard}</div>${checkCard}${poolCard}<div class="rt-duo">${heatCard}${apkCard}</div>${srcCard}${settingsCard}${backupCard}</div>`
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
    applyPoolVisual, poolGuideHtml, poolViewState, rainLevelOf,
  }
})
