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
    if (code === 'sys-total') return '系统日汇总（小米屏幕使用时间同源）'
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
    const p = Number(period) || 120
    const a = Number(amp) || 4
    const y0 = Number(baseY) || 0
    let d = `M ${(-4 * p).toFixed(1)} ${y0.toFixed(1)}`
    for (let x = -4 * p; x <= 5 * p; x += 4) {
      const y = y0 + a * Math.sin((x / p) * Math.PI * 2)
      d += ` L ${x.toFixed(1)} ${y.toFixed(2)}`
    }
    return `${d} L ${(5 * p).toFixed(1)} 180 L ${(-4 * p).toFixed(1)} 180 Z`
  }

  function waveLineD(period, amp) {
    const p = Number(period) || 120
    const a = Number(amp) || 4
    let d = `M ${(-4 * p).toFixed(1)} 0`
    for (let x = -4 * p; x <= 5 * p; x += 4) {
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

  const POOL_VESSELS = ['pool', 'cup', 'carry']

  /** 降雨等级：按今日动态降水量（今日放出额度）分 4 档，直观表达「日均可用」高低 */
  function rainLevelOf(grantMs) {
    const min = Math.max(0, Number(grantMs) || 0) / MIN
    if (min < 240) return { level: 1, name: '小雨' }
    if (min < 360) return { level: 2, name: '中雨' }
    if (min < 480) return { level: 3, name: '大雨' }
    return { level: 4, name: '暴雨' }
  }

  /**
   * 大地健康形态：看近 7 天（含今日试算蒸发）蒸发量与降雨量的净余率。
   * 蒸发长期大于降雨 → 偏干/干旱龟裂；蒸发小于降雨持续结余 → 草木葱茏长出绿植。
   * 仅作生态可视化参考，不读写任何打卡与健康预算。
   */
  function landStateOf(se, todayEvapMs, isCur) {
    const days = Array.isArray(se.days) ? se.days : []
    const pick = (d) => ({ r: Math.max(0, Number(d.grantMs) || 0), e: Math.max(0, Number(d.usedMs) || 0) })
    let win
    if (isCur) {
      const cal7 = days.filter((d) => d && !d.isFuture).slice(-7)
      win = cal7.map((d) => {
        if (d.isToday) {
          const todayRain = Math.max(0, Number(se.today && se.today.grantMs) || 0)
          return { r: todayRain, e: Math.max(0, Number(todayEvapMs) || 0) }
        }
        return d.hasData ? pick(d) : { r: 0, e: 0 }
      })
    } else {
      win = days.filter((d) => d && !d.isFuture).slice(-7).map((d) => (d.hasData ? pick(d) : { r: 0, e: 0 }))
    }
    const rainSum = win.reduce((a, b) => a + b.r, 0)
    const evapSum = win.reduce((a, b) => a + b.e, 0)
    let netRatio
    if (isCur && win.length > 1) {
      const past = win.slice(0, -1)
      const pr = past.reduce((a, b) => a + b.r, 0), pe = past.reduce((a, b) => a + b.e, 0)
      const recentRatio = pr > 0 ? (pr - pe) / pr : (pe > 0 ? -1 : 0)
      const todayR = win[win.length - 1].r, todayE = win[win.length - 1].e
      const todayRatio = todayR > 0 ? (todayR - todayE) / Math.max(todayR, 120 * MIN) : (todayE > 0 ? -1 : 0)
      netRatio = recentRatio * 0.6 + todayRatio * 0.4
    } else {
      netRatio = rainSum > 0 ? (rainSum - evapSum) / rainSum : (evapSum > 0 ? -1 : 0)
    }
    let land = 'moist', label = '水土平衡'
    if (netRatio >= 0.12) { land = 'lush'; label = '草木葱茏' }
    else if (netRatio < -0.2) { land = 'arid'; label = '干旱龟裂' }
    else if (netRatio < -0.06) { land = 'dry'; label = '土壤偏干' }
    const pctTxt = (netRatio >= 0 ? '+' : '') + Math.round(netRatio * 100) + '%'
    return { land, label, netRatio, pctTxt, n: win.length, rainMs: rainSum, evapMs: evapSum }
  }

  /**
   * 低洼积水生态统一地形几何（模块级只算一次，所有渲染与滑块实时更新共用）：
   * - 大地草甸是画面绝对主角：左岸草甸 x 61..134、右岸大草甸 x 256..406，连续成片；
   * - 低洼积水只是草地间的小浅碟：口宽 122px（x 134..256）、深约 17px，大部分时间只有浅浅一汪水甚至见底；
   * - 左岸今日余雨是一泓小巧山泉潭：x 19..61、深约 12px。
   * 所有植物根部、草皮、裂纹、岸石、泉潭与雨丝触地裁剪都通过同一个 landY(x) 求值，与绘制曲线数学一致。
   */
  const LAND_GEO = (() => {
    const pts = [
      [-6, 187.2], [8, 186.4], [18.5, 186.3],
      [22.5, 187.2], [27.5, 197.4], [37, 199.4], [48.5, 198.2], [55.5, 190.4], [59.5, 186.4],
      [73, 185.6], [89, 184.8], [106, 185.3], [122, 186], [136, 186.2],
      [143.5, 186.4], [150, 193.6], [164, 205.2], [182, 208.8], [196, 209.4], [210, 209.0], [227, 205.0], [240, 193.6], [247.5, 186.4],
      [262, 185.2], [280, 183.9], [302, 183.2], [326, 183.1], [350, 184], [376, 185.3], [406, 187.6],
    ]
    const samples = []
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || pts[i + 1]
      const N = 24
      for (let j = 0; j < N; j++) {
        const t = j / N, t2 = t * t, t3 = t2 * t
        const x = 0.5 * ((2 * p1[0]) + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3)
        const y = 0.5 * ((2 * p1[1]) + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3)
        if (!samples.length || x > samples[samples.length - 1][0] + 0.15) samples.push([x, y])
      }
    }
    samples.push([pts[pts.length - 1][0], pts[pts.length - 1][1]])

    const landY = (x) => {
      if (x <= samples[0][0]) return samples[0][1]
      if (x >= samples[samples.length - 1][0]) return samples[samples.length - 1][1]
      let lo = 0, hi = samples.length - 1
      while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (samples[mid][0] <= x) lo = mid; else hi = mid }
      const [x0, y0] = samples[lo], [x1, y1] = samples[hi]
      return y0 + ((x - x0) / (x1 - x0 || 1)) * (y1 - y0)
    }
    const ptsD = (list) => list.map(([x, y]) => `${x.toFixed(2)} ${y.toFixed(2)}`).join(' L ')
    const subList = (x0, x1) => {
      const list = [[x0, landY(x0)]]
      samples.forEach(([x, y]) => { if (x > x0 + 0.05 && x < x1 - 0.05) list.push([x, y]) })
      list.push([x1, landY(x1)])
      return list
    }
    const subD = (x0, x1) => 'M ' + ptsD(subList(x0, x1))
    const turfD = (x0, x1) => {
      const list = subList(x0, x1)
      const top = list.map(([x, y], i) => `${x.toFixed(2)} ${(y - 1.05 - Math.sin(i * 1.7) * 0.45).toFixed(2)}`)
      const bot = list.slice().reverse().map(([x, y]) => `${x.toFixed(2)} ${(y + 2.2).toFixed(2)}`)
      return `M ${top.join(' L ')} L ${bot.join(' L ')} Z`
    }

    const topD = 'M ' + ptsD(samples)
    const groundD = topD + ' L 406 286 L -6 286 Z'
    const shoreArcD = subD(143.5, 247.5)
    const basinD = shoreArcD + ` L 143.5 ${landY(143.5).toFixed(2)} Z`
    const springShoreD = subD(19, 59.5)
    const springD = springShoreD + ` L 19 ${landY(19).toFixed(2)} Z`
    // 浅碟盆底最低点与地下结余牌顶坐标联动：坑加深时地下牌自动顺移，永不压盆缘水面
    const basinBottomY = subList(143.5, 247.5).reduce((m, p) => Math.max(m, p[1]), 0)
    const bcTop = Number((basinBottomY + 6).toFixed(2))
    const soilNoteY = Number((bcTop + 31 + 11).toFixed(2))
    const carryY = (carP) => (basinBottomY - 0.8 - (carP / 100) * 19).toFixed(2) + 'px'
    const cupY = (cupPc) => (198.7 - (cupPc / 100) * 10).toFixed(2) + 'px'

    // 雨丝触地裁剪路径：下边界精确贴合草甸与浅碟地形，供原生 <clipPath>（userSpaceOnUse 用户坐标）在静止外层 <g> 上使用，零 alpha 蒙版开销
    const rainGroundD = 'M 100 108 L 288 108 L ' + subList(100, 288).reverse().map(([x, y]) => `${x.toFixed(2)} ${(y + 0.4).toFixed(2)}`).join(' L ') + ' Z'

    // 干旱裂纹与枯黄草茬：独立种子 LCG，根系均取 landY(x)，避开两处水面
    let cSeed = 20261219
    const rnd = () => { cSeed = (Math.imul(cSeed, 1664525) + 1013904223) >>> 0; return cSeed / 4294967296 }
    const cracks = [], stubble = [], roots = []
    const dryZones = [[4, 16], [63, 140], [251, 394]]
    dryZones.forEach(([za, zb]) => {
      const count = Math.round((zb - za) / 9)
      for (let i = 0; i < count; i++) {
        const cx = za + ((i + 0.25 + rnd() * 0.5) / count) * (zb - za)
        const cy = landY(cx) + 2.4 + rnd() * 3.2
        const len = 5.5 + rnd() * 8
        cracks.push(`M ${cx.toFixed(1)} ${cy.toFixed(1)} l ${(len * 0.45).toFixed(1)} ${(2.5 + rnd() * 3).toFixed(1)} l ${(len * 0.3).toFixed(1)} ${(-1.5 + rnd() * 3).toFixed(1)} l ${(len * 0.35).toFixed(1)} ${(2 + rnd() * 3).toFixed(1)} M ${(cx + len * 0.45).toFixed(1)} ${(cy + 3.5).toFixed(1)} l ${(rnd() * 3 - 1.5).toFixed(1)} 3.4`)
        const sx = cx + (rnd() - 0.5) * 4
        const sy = landY(sx)
        stubble.push(`M ${sx.toFixed(1)} ${sy.toFixed(1)} l -1.4 -3.6 M ${(sx + 1.1).toFixed(1)} ${sy.toFixed(1)} l 0.2 -4.4 M ${(sx + 2).toFixed(1)} ${sy.toFixed(1)} l 1.6 -3.4`)
      }
    })
    ;[6, 70, 99, 124, 268, 298, 334, 374].forEach((rx) => {
      const ry = landY(rx)
      roots.push(`M ${rx} ${ry.toFixed(1)} q -1 5 -3 10 M ${rx} ${ry.toFixed(1)} q 2 6 3.5 12 M ${rx} ${ry.toFixed(1)} l 0.5 14`)
    })
    const bedCracks = []
    for (let i = 0; i < 5; i++) {
      const cx = 168 + i * 12 + rnd() * 3
      const cy = Math.max(landY(cx) - 1.6, 206.4 + rnd() * 1.2)
      bedCracks.push(`M ${cx.toFixed(1)} ${cy.toFixed(1)} l 2.6 1.1 l 1.8 -0.8 M ${(cx + 2.6).toFixed(1)} ${(cy + 1.1).toFixed(1)} l -0.6 1.6`)
    }

    return {
      landY, groundD, shoreArcD, basinD, springD, springShoreD, carryY, cupY, rainGroundD, basinBottomY, bcTop, soilNoteY,
      turfBands: [turfD(2, 18.2), turfD(60.8, 402)],
      cracksD: cracks.join(' '),
      stubbleD: stubble.join(' '),
      rootNetD: roots.join(' '),
      bedCracksD: bedCracks.join(' '),
      seepD: 'M ' + subList(61, 144).reverse().map(([x, y]) => `${x.toFixed(1)} ${(y - 0.3).toFixed(1)}`).join(' L '),
    }
  })()

  /** 统一计算低洼积水生态沙盘当前展示状态（首次 HTML 与无重绘 applyPoolVisual 共用） */
  function poolViewState(st, settle, simMin, modeIn, vesselIn) {
    const se = settle
    const isCur = se.isCurrentMonth
    const mode = isCur && (modeIn === 'save' || modeIn === 'over') ? modeIn : 'live'
    const vessel = POOL_VESSELS.includes(vesselIn) ? vesselIn : 'pool'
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
    const ls = landStateOf(se, usedNow, isCur)
    const cupPc = Math.max(0, Math.min(100, cupP))
    const geoVars = {
      upperY: (116 - (upP / 100) * 62).toFixed(2) + 'px',
      cupY: LAND_GEO.cupY(cupPc),
      carryY: LAND_GEO.carryY(carP),
    }

    let bigLabel = '', bigVal = '', sub = '', verdict = '', verdictTone = 'info'
    let stats = []
    if (!isCur) {
      if (vessel === 'pool') {
        bigLabel = '月末云库剩余（月库总量余水）'
        bigVal = fmtPoolSign(se.poolRemainingMs)
        sub = `月度云库总库 ${fmtPoolDur(se.monthTotalMs)} · 已结算消耗 ${fmtPoolDur(se.settledUsedMs)}`
        poolMs = se.poolRemainingMs
      } else if (vessel === 'carry') {
        bigLabel = '月末低洼池塘蓄水'
        bigVal = fmtPoolDur(se.carryMs)
        sub = `低洼池塘封顶 ${fmtPoolDur(se.carryCapMs)} · 本月池塘补水累计 ${fmtPoolDur(se.carryRefilledMs)}`
      } else {
        bigLabel = '本月日均蒸发（日均使用）'
        bigVal = fmtPoolDur(se.avgUsedMs)
        sub = `按 ${se.recordedDays} 天有记录日期统计 · 全月预估 ${fmtPoolDur(se.recordedDays ? Math.round((se.totalUsedMs / se.recordedDays) * se.daysInMonth) : 0)}`
      }
      verdict = `本月每日结余 ${fmtPoolDur(se.totalSaveMs)}、每日超出 ${fmtPoolDur(se.totalOverMs)}；近 7 个记录日净余率 ${ls.pctTxt}，大地呈「${ls.label}」。本沙盘仅作月度动态参考。`
      verdictTone = 'info'
      stats = [
        { l: '每日结余合计', v: fmtPoolDur(se.totalSaveMs) },
        { l: '每日超出合计', v: fmtPoolDur(se.totalOverMs) },
        { l: '大地形态', v: ls.label },
      ]
      cupP = se.cupScaleMs > 0 ? Math.max(0, Math.min(100, Math.round((se.avgUsedMs / se.cupScaleMs) * 1000) / 10)) : 0
      const cupPc0 = Math.max(0, Math.min(100, cupP))
      return Object.assign({
        mode, vessel, isCur, bigLabel, bigVal, tone: se.poolRemainingMs < 0 && vessel === 'pool' ? 'warn' : '',
        sub, verdict, verdictTone, simExtra: 0, simBadgeTxt: '',
        rainName: rain.name, rainLevel: rain.level, evapLv: 1, cloudExtra: false,
        refilling: false, saveFlow: false, overflow: false, emptyCup: false,
        land: ls.land, landLabel: ls.label, landPctTxt: ls.pctTxt,
        sceneRainK: '日均雨云', sceneRainVal: fmtPoolDur(se.monthTotalMs / Math.max(1, se.daysInMonth)),
        sceneEvapK: '日均蒸发', sceneEvapVal: fmtPoolDur(se.avgUsedMs),
        poolCapTxt: fmtPoolDur(poolMs), cupCapTxt: fmtPoolDur(se.avgUsedMs), carryCapTxt: fmtPoolDur(carryMs),
        upperPctTxt: `${Math.round(se.poolLevelPct)}%`, cupPctTxt: `日均占 ${Math.round(cupP)}%`, carryPctTxt: `${Math.round(carP)}%`,
        stats,
      }, geoVars)
    }

    if (vessel === 'pool') {
      bigLabel = mode === 'save' || simExtra > 0 ? '预计月末云库余量' : '本月云库余量（月库剩余可用）'
      bigVal = fmtPoolSign(poolMs)
      sub = `月总量 ${fmtPoolDur(se.monthTotalMs)} · 云库余水水位 ${Math.round(upP)}%`
    } else if (vessel === 'carry') {
      bigLabel = mode === 'save' ? '今晚入洼后低洼池塘蓄水' : (refilling ? '低洼池塘调水后蓄水' : '低洼池塘当前蓄水')
      bigVal = fmtPoolDur(carryMs)
      sub = `池塘封顶 ${fmtPoolDur(se.carryCapMs)} · 已蓄 ${Math.round(carP)}%`
    } else {
      if (mode === 'save' && simClose) {
        bigLabel = '今晚收工预计结余总量'
        bigVal = fmtPoolDur(simClose.toCarryMs + simClose.backMs)
        sub = `其中汇入低洼池塘 ${fmtPoolDur(simClose.toCarryMs)} · 满洼溢流回补云库 ${fmtPoolDur(simClose.backMs)}`
      } else {
        bigLabel = simExtra > 0 ? '试算后今日降雨余量' : '今日降雨剩余可用'
        bigVal = fmtPoolSign(cupMs)
        sub = `${rain.name} ${fmtPoolDur(t.grantMs)} · 今日已用 ${fmtPoolDur(usedNow)}`
      }
    }
    const tone = (vessel === 'cup' && cupMs < 0) || (vessel === 'pool' && poolMs < 0) ? 'warn' : ''
    if (mode === 'save' && simClose) {
      if (simClose.backMs > 0) { verdict = `低洼池塘已蓄满，今晚多余结余 ${fmtPoolDur(simClose.backMs)} 溢流化作水汽回补云库`; verdictTone = 'carry' }
      else if (simClose.toCarryMs > 0) { verdict = `今晚收工把结余 ${fmtPoolDur(simClose.toCarryMs)} 汇入低洼池塘，明早照常下雨`; verdictTone = 'save' }
      else { verdict = `今日降雨已用尽或超支，今晚无新增结余入洼`; verdictTone = 'info' }
      stats = [
        { l: '今晚入洼结余', v: fmtPoolDur(simClose.toCarryMs) },
        { l: '满洼回补云库', v: fmtPoolDur(simClose.backMs) },
        { l: '大地形态', v: ls.label },
      ]
    } else {
      if (sim.overMs > 0) {
        if (sim.poolExtraMs > 0) { verdict = `蒸发超支 ${fmtPoolDur(sim.overMs)}：池塘调水 ${fmtPoolDur(sim.carryUsedMs)}，云库额外补雨 ${fmtPoolDur(sim.poolExtraMs)}`; verdictTone = 'warn' }
        else { verdict = `蒸发超出降雨 ${fmtPoolDur(sim.overMs)}：抽低洼池塘蓄水补入 ${fmtPoolDur(sim.carryUsedMs)}，水位下降`; verdictTone = 'carry' }
      } else if (sim.toCarryMs > 0) {
        verdict = sim.backMs > 0
          ? `预计今晚结余入洼 ${fmtPoolDur(sim.toCarryMs)}，满洼溢流 ${fmtPoolDur(sim.backMs)} 回补云库`
          : `预计今晚结余 ${fmtPoolDur(sim.toCarryMs)} 汇入低洼池塘，明早按剩余日均下雨`
        verdictTone = 'save'
      } else if (sim.backMs > 0 && sim.cupRemainMs > 0) {
        verdict = `池塘已满，今晚预计结余 ${fmtPoolDur(sim.backMs)} 化作水汽回补云库`
        verdictTone = 'carry'
      } else {
        verdict = `今日降雨（${rain.name}）刚好用完，池塘暂不补水`
        verdictTone = 'info'
      }
      stats = [
        { l: '今日降雨', v: `${rain.name} ${fmtPoolDur(t.grantMs)}` },
        { l: simExtra > 0 ? '试算蒸发' : '今日蒸发', v: fmtPoolDur(sim.simUsedMs) },
        { l: '大地形态', v: ls.label },
      ]
    }

    return Object.assign({
      mode, vessel, isCur, bigLabel, bigVal, tone, sub, verdict, verdictTone,
      simExtra, simBadgeTxt: `试算 +${simExtra} 分 · 复位`,
      rainName: rain.name, rainLevel: rain.level, evapLv, cloudExtra: !!(sim && sim.poolExtraMs > 0),
      refilling, saveFlow, overflow, emptyCup,
      land: ls.land, landLabel: ls.label, landPctTxt: ls.pctTxt,
      sceneRainK: '今日降雨', sceneRainVal: fmtPoolDur(t.grantMs),
      sceneEvapK: '今日蒸发', sceneEvapVal: fmtPoolDur(usedNow),
      poolCapTxt: fmtPoolSign(poolMs), carryCapTxt: fmtPoolDur(carryMs), cupCapTxt: mode === 'save' ? '收工后' : fmtPoolSign(cupMs),
      upperPctTxt: `${Math.round(upP)}%`, cupPctTxt: mode === 'save' ? `${fmtPoolDur(cupMs)}` : `${Math.round(cupP)}%`, carryPctTxt: `${Math.round(carP)}%`,
      stats,
    }, geoVars)
  }

  /** 交互无重绘更新生态水位、降雨等级、蒸发强度、水流状态与选中态 */
  function applyPoolVisual(root, st, settle, simMin, modeArg, vesselArg) {
    if (!root || !st || !settle) return null
    const tank = root.querySelector('[data-pool-tank]')
    const prevMode = tank ? tank.getAttribute('data-flow-mode') : 'live'
    const prevVessel = tank ? tank.getAttribute('data-vessel') : 'pool'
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
      tank.setAttribute('data-land', t.land)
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
    setTxt('[data-scene-rain-k]', t.sceneRainK)
    setTxt('[data-scene-rain-val]', t.sceneRainVal)
    setTxt('[data-scene-rain-lv]', t.rainName)
    setTxt('[data-scene-evap-k]', t.sceneEvapK)
    setTxt('[data-scene-evap-val]', t.sceneEvapVal)
    setTxt('[data-scene-carry-val]', t.carryCapTxt)
    setTxt('[data-scene-carry-pct]', `${t.carryPctTxt}`)
    setTxt('[data-scene-land-txt]', t.landLabel)
    setTxt('[data-scene-land-pct]', t.landPctTxt)
    t.stats.forEach((s, i) => {
      setTxt(`[data-pool-sl="${i}"]`, s.l)
      setTxt(`[data-pool-sv="${i}"]`, s.v)
      if (i === 2) {
        const sv = root.querySelector('[data-pool-sv="2"]')
        if (sv) sv.setAttribute('data-land-tone', t.land)
      }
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

  /** 「i」详情图标点击后打开的抽屉说明：低洼积水生态口径、闭环调用、大地枯荣、静态与动态隔离边界 */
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
        <div class="rt-pg-eq-f">健康打卡看「静态健康标准」：不统计、不结转每日结余或超支；这张生态沙盘只看「月度动态余量」与近 7 天蒸发/降雨关系，是你个人的动态参考画。</div>
        <span class="rt-pg-ok">${se.poolConservationOk ? '✓ 生态参考账本内部逐毫秒守恒，且不会改动打卡预算' : '按已结算日汇总'}</span>
      </div>
      <ol class="rt-pg-list">
        <li><span class="rt-pg-ic">${ic('sun')}</span><div><b>① 主角：月云库总量与余量 → 天空云库</b><p>月度总量与月余量是这幅生态画的主角：<strong>天空主云内的蓝色蓄水层高度＝月云库余量比例</strong>（默认选中云库，下方大读数显示<strong>月云库余量</strong>与<strong>月总量</strong>）。每天首次打开按「剩余云库 ÷ 本月剩余天数」放出<strong>今日动态日均可用</strong>化作今日降雨（左上仪表牌雨级与时长，以及左岸小泉潭水位＝今日剩余可用）。下雨后存快照，当天不再重算，次日按新的剩余日均再下。</p></div></li>
        <li><span class="rt-pg-ic">${ic('bolt')}</span><div><b>② 主角：每日降水与每日蒸发</b><p>左上<strong>今日降雨</strong>（雨级＋时长）与右上<strong>今日蒸发</strong>（强度点＋时长）对应每日降水与每日实际使用；下方三栏指标也同步列出今日降雨与今日蒸发。蒸腾水汽团随蒸发强度从水面袅袅升起。</p></div></li>
        <li><span class="rt-pg-ic">${ic('inbox')}</span><div><b>③ 配角：草地浅洼小积水 → 低洼结余</b><p>大地中央只留一泓<strong>小小的草地浅洼积水</strong>（只占地面约四分之一宽、浅浅的碟形）代表累积结余，封顶容量 ${capLabel}。浅洼两肩铺满草皮与岸边芦苇草丛：<strong>没结余或结余很少时，看到的仍是连片有生命的草地和小小水洼，而不是大空坑</strong>。浮在浅水面上的木托小牌随水位升降显示蓄水百分比与结余时长。</p></div></li>
        <li><span class="rt-pg-ic">${ic('refresh')}</span><div><b>④ 闭环调水：超支抽池水，池干云库补，满洼回补云</b><p>当蒸发（实际使用）超过今日降雨时，优先抽低洼池塘蓄水补进今日用水（贴土坡的柔和水脉渗流回补左岸山泉池、池塘水位随之下降）；山泉池抽干还不够才由月云库向左岸额外补雨。池塘蓄满封顶后，多出的结余化作右侧水汽弧线回补云库，闭环不浪费。</p></div></li>
        <li><span class="rt-pg-ic">${ic('check')}</span><div><b>⑤ 大地枯荣＝近 7 天健康形态（直接决定植被）</b><p>看<strong>近 7 个自然日（含今天及今日试算蒸发）累计蒸发与累计降雨的净余率</strong>，植被随水分盈亏枯荣：<br><strong>草木葱茏</strong>（净余 ≥+12%）：近 7 天持续滋润，两岸长满多层繁茂群落——灌木、乔木、水边芦苇香蒲与成片野花；<br><strong>水土平衡</strong>（−6%～+12%）：正常青草地与适量灌木，不长高大乔木；<br><strong>土壤偏干</strong>（−20%～−6%）：近 7 天蒸发开始压过降雨，草木枯黄低矮稀疏，无灌木乔木；<br><strong>干旱龟裂</strong>（净余 &lt;−20%）：近 7 天长期干旱，地表与盆底龟裂、土皮转为干沙色，<strong>地面没有任何绿色活植被</strong>，只剩枯黄草茬与浅洼细泥纹。拖动试算滑块或切「结余入洼 / 超支试算」可实时观察枯荣过渡。</p></div></li>
      </ol>
      <div class="rt-pg-sep">静态健康标准 vs 动态日均可用</div>
      <ul class="rt-pg-notes">
        <li><b>静态健康标准（用于打卡）</b>：就是上方设置里的固定每日健康预算（平日 ${s.budgetWeekdayMin || '—'} 分 / 周末 ${s.budgetWeekendMin || '—'} 分，加上你开启的睡眠、解锁规则）。每天用量不超这个固定标准就算达标，<strong>不算昨日结余抵扣、也不算历史超支欠账</strong>，月历上的绿对号、红叉只认这个标准，一个月下来不会自我污染。</li>
        <li><b>动态日均可用（生态参考用）</b>：只用于这张生态沙盘，告诉你「按本月剩下的总量平均到剩下的日子，每天还能用多久（下多少雨）」。它和上方静态标准互不相通，试算滑块、模式切换与大地枯荣都不会写回打卡。</li>
        <li><b>每日降雨封顶（月预算日均）</b>：每天最多放出「月云库总量 ÷ 当月天数」，不会因为省着用或月末剩余天数变少，就把整月余水在最后一天一次放成 20 小时；封顶后没放出的水留在云端，不丢也不算进今天。</li>
        <li><b>边界规则</b>：无记录的日子不降雨也不结算；已存快照的过去日按当天原降雨量结算，中途改月度参数不会追溯改写过去；点「重新计算今日放水」才会把今日动态额度按当前剩余日均（仍受日均封顶）重算并固定。</li>
        <li><b>时长口径</b>：能拿到系统（小米「屏幕使用时间」同源）的按日总时长时，以它为准；拿不到的日子才按事件推算 / 小米锚点校准。</li>
      </ul>
      ${s.poolMonthTotalMin ? `<p class="rt-pg-foot">当前参考参数：月度云库 ${fmtPoolDur(Number(s.poolMonthTotalMin) * MIN)} · 低洼池塘封顶 ${capLabel}（内部账本字段：poolMonthTotalMin / poolCarryCapMin）</p>` : ''}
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
    const rangeDays = ui.rangeDays === 30 ? 30 : ui.rangeDays === 7 ? 7 : 14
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
      const isTodayOpen = k === todayKey && stt.provisional && stt.source !== 'manual'
      let state = 'none'
      if (k > todayKey) state = 'future'
      else if (isTodayOpen) state = stt.hasData ? (stt.pass ? 'today-ok' : 'today-over') : 'today'
      else if (stt.pass) state = stt.source === 'manual' ? 'done-manual' : 'done-auto'
      else if (v.hasData) state = 'miss'
      if (k === todayKey && !isTodayOpen) state += ' today'
      const tipTxt = k > todayKey ? '未来日期' : isTodayOpen ? (stt.pass ? '今日进行中（暂在预算内，明天结算）' : '今日进行中（当前已超预算）') : stt.pass ? (stt.source === 'manual' ? '手动补签打卡' : '已达标') : v.hasData ? '超出健康时长，未达标' : '无记录'
      calCells.push({ key: k, inMonth: true, day: Number(k.slice(8, 10)), state, manual: stt.source === 'manual' && stt.pass, tip: `${k}：${tipTxt}` })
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
    else if (ts.pass) statusLabel = ts.source === 'manual' ? '已手动打卡' : '进行中 · 预算内'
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
      sleepSummary: st.sleepRhythmSummary(viewMap, settings, todayKey),
      weekCompare: st.weekCompareSummary(viewMap, statusMap, settings, todayKey),
      monthGoal: st.monthGoalSummary(viewMap, todayKey.slice(0, 7), settings, todayKey),
    }
  }

  /* ------------------------------------------------------- 屏幕节律 HTML */

  function rhythmHtml(m, opts) {
    const st = stEngine()
    const ic = (opts && typeof opts.ic === 'function') ? opts.ic : () => ''
    const s = m.settings, tv = m.tv, ts = m.ts
    const settingOpen = opts && opts.settingsOpen ? ' open' : ''
    const folds = (opts && opts.folds) || {}
    const fOpen = (k) => (folds[k] ? ' open' : '')
    const busy = !!(opts && opts.busySync)

    const metricBtns = [['effective', '有效'], ['clean', '净有效'], ['screenOn', '亮屏']].map(([k, label]) =>
      `<button type="button" class="seg${s.metric === k ? ' on' : ''}" data-rt-metric="${k}" title="${k === 'clean' ? '有效使用剔除豁免应用（如电话/地图）' : k === 'screenOn' ? '屏幕亮着且可交互的全部时长' : '已解锁且前台为真实应用的时长'}">${label}</button>`).join('')

    const stState = !tv.hasData ? 'none' : ts.pass ? 'pass' : tv.metricMs > ts.budgetMs ? 'over' : 'near'
    const budgetPct = Math.min(100, Math.round(Math.max(0, m.budgetRatio) * 100))
    const budgetDiff = ts.budgetMs - tv.metricMs

    // 校准信息收敛为首屏一枚内联小胶囊，点击打开口径抽屉；不再铺绿色方框长段小字
    let calibHtml = ''
    if (tv.corrApplied === 'sys-total' && tv.sysMs) {
      calibHtml = `<button type="button" class="rt-corr-chip" data-rt-src-help="1" title="按系统日汇总 ${esc(st.fmtShort(tv.sysMs))}（与小米屏幕使用时间同源）· 点按查看口径">${ic('info')}<span>系统时长</span></button>`
    } else if (!tv.hasEvents && tv.hasAnchor) {
      calibHtml = `<button type="button" class="rt-corr-chip" data-rt-src-help="1" title="小米锚点直接计时 · 点按查看口径说明">${ic('info')}<span>小米锚点 ${esc(st.fmtShort(tv.anchorMin * MIN))}</span></button>`
    } else if (Math.abs(tv.corrMs) > 1000) {
      calibHtml = `<button type="button" class="rt-corr-chip" data-rt-src-help="1" title="校准 ${esc(st.fmtSignedMin(tv.corrMs))} · 原始 ${esc(st.fmtShort(tv.rawMetricMs))} · 点按查看口径">${ic('info')}<span>校准 ${esc(st.fmtSignedMin(tv.corrMs))}</span></button>`
    } else if (tv.hasAnchor) {
      calibHtml = `<button type="button" class="rt-corr-chip" data-rt-src-help="1" title="已按小米锚点校准 · 点按查看口径">${ic('info')}<span>小米锚点</span></button>`
    }

    const hero = `<section class="rt-card rt-hero" data-state="${stState}">
      <div class="rt-hero-top">
        <div class="rt-eyebrow"><b>今日屏幕</b><span class="rt-date">${esc(m.todayKey.slice(5).replace('-', '/'))}</span></div>
        <span class="rt-status" data-state="${stState}">${esc(m.statusLabel)}</span>
      </div>
      <div class="rt-big-row">
        <div><div class="rt-big">${esc(st.fmtDuration(tv.metricMs))}</div>
          <div class="rt-big-sub">${esc(metricLabel(s.metric))}${Math.abs(tv.corrMs) > 1000 ? '（校准后）' : ''} · 预算 ${esc(st.fmtDuration(ts.budgetMs))}${calibHtml}</div></div>
        <div class="rt-budget-side">${tv.hasData ? (budgetDiff >= 0 ? `<b>${esc(st.fmtDuration(budgetDiff))}</b><small>预算剩余</small>` : `<b data-tone="warn">${esc(st.fmtDuration(-budgetDiff))}</b><small>超出预算</small>`) : '<b>—</b><small>待录入</small>'}</div>
      </div>
      <div class="rt-budget-track" data-state="${stState}" role="progressbar" aria-valuenow="${budgetPct}" aria-valuemin="0" aria-valuemax="100" aria-label="今日预算进度"><i style="width:${budgetPct}%"></i></div>
      <div class="rt-seg-row"><span class="rt-mini-lbl">统计口径</span><div class="segbar rt-seg">${metricBtns}</div></div>

      <details class="rt-details rt-fold-inline" data-rt-fold="heroMore"${fOpen('heroMore')}>
        <summary><span>亮屏 ${esc(st.fmtShort(tv.screenOnMs))} · 解锁 ${tv.unlocks} 次 · 睡眠时段 ${esc(st.fmtShort(tv.nightMs))}</span></summary>
        <div class="rt-fold-body">
          <div class="rt-quad">
            <div class="rt-qcell"><small><i class="rt-dot" data-k="all"></i>物理亮屏</small><b>${esc(st.fmtShort(tv.screenOnMs))}</b></div>
            <div class="rt-qcell"><small><i class="rt-dot" data-k="active"></i>有效使用</small><b>${esc(st.fmtShort(tv.effectiveMs))}</b></div>
            <div class="rt-qcell"><small><i class="rt-dot" data-k="glance"></i>锁屏瞥屏</small><b>${esc(st.fmtShort(tv.glanceMs))}</b></div>
            <div class="rt-qcell"><small><i class="rt-dot" data-k="other"></i>桌面与碎片</small><b>${esc(st.fmtShort(tv.otherMs))}</b></div>
          </div>
          ${tv.hasEvents ? `<div class="rt-tl">
            <div class="rt-tl-head"><span>24 小时时间带</span><span>${esc(s.sleepStart)}–${esc(s.sleepEnd)}</span></div>
            <div class="rt-tl-svgbox">${m.timelineSvg}</div>
            <div class="rt-tl-axis"><span>0 时</span><span>6 时</span><span>12 时</span><span>18 时</span><span>24 时</span></div>
            <div class="rt-mini-stats">
              <span>解锁 <b>${tv.unlocks}</b>${tv.unlockEstimated ? '<small>（估）</small>' : ''}</span>
              <span>最长连续 <b>${esc(st.fmtShort(tv.maxContinuousMs))}</b></span>
              <span>睡眠时段 <b>${esc(st.fmtShort(tv.nightMs))}</b></span>
            </div>
          </div>` : ''}
        </div>
      </details>

      <div class="rt-acts">
        <button class="mini ${ts.source !== 'manual' ? 'primary' : ''}" type="button" data-rt-checkin>${ic(ts.source === 'manual' ? 'undo' : 'check')}<span>${ts.source === 'manual' ? '撤销手动打卡' : '手动打卡'}</span></button>
        <button class="mini" type="button" data-rt-open-anchor data-date="${esc(m.todayKey)}">${ic('clock')}<span>填小米时长校准</span></button>
      </div>
    </section>`

    // 顶部紧凑同步状态条（渐进披露：只留状态胶囊 + 主同步按钮 + i 说明；长解释全部收进抽屉）
    const perm = m.perm || {}
    let srcPill = '', srcMainAct = ''
    if (perm.checked && perm.supported && perm.granted) {
      const lastTxt = m.meta.lastIngestAt ? new Date(m.meta.lastIngestAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false }) : ''
      srcPill = `<span class="rt-src-pill" data-on="1" title="已开启使用情况访问权限${lastTxt ? ' · 最近同步 ' + lastTxt : ''}">${lastTxt ? '已同步 ' + lastTxt : '已授权'}</span>`
      srcMainAct = `<button class="mini primary rt-sync-now" type="button" data-rt-sync ${busy ? 'disabled' : ''}>${ic('updates')}<span>${busy ? '正在同步…' : '立即同步'}</span></button>`
    } else if (perm.checked && perm.supported && !perm.granted) {
      srcPill = `<span class="rt-src-pill" data-on="0">待授权</span>`
      srcMainAct = `<button class="mini primary" type="button" data-rt-perm>${ic('lock')}<span>开启权限</span></button>`
    } else {
      srcPill = `<span class="rt-src-pill" data-on="2">网页预览</span>`
      srcMainAct = `<button class="mini primary" type="button" data-rt-open-anchor data-date="${esc(m.todayKey)}">${ic('clock')}<span>填小米时长</span></button>`
    }
    const srcHelpBtn = `<button type="button" class="lb-info-btn rt-info-btn" data-rt-src-help="1" title="数据同步与口径说明" aria-label="数据同步与口径说明">${ic('info')}</button>`
    const fabMenuItems = []
    if (perm.checked && perm.supported && perm.granted) {
      fabMenuItems.push(`<button type="button" class="rt-fab-item on" data-rt-sync ${busy ? 'disabled' : ''}>${ic('updates')}<span>立即同步近 7 天</span></button>`)
    } else if (perm.checked && perm.supported && !perm.granted) {
      fabMenuItems.push(`<button type="button" class="rt-fab-item on" data-rt-perm>${ic('lock')}<span>开启使用情况访问</span></button>`)
    }
    fabMenuItems.push(`<button type="button" class="rt-fab-item" data-rt-sync-30="1" ${busy || !perm.granted ? 'disabled' : ''}>${ic('calendar')}<span>同步近 30 天</span></button>`)
    if (perm.supported) fabMenuItems.push(`<button type="button" class="rt-fab-item" data-rt-open-xiaomi>${ic('clock')}<span>打开小米屏幕时间</span></button>`)
    fabMenuItems.push(`<button type="button" class="rt-fab-item" data-rt-open-anchor data-date="${esc(m.todayKey)}">${ic('note')}<span>填小米时长对照</span></button>`)
    fabMenuItems.push(`<button type="button" class="rt-fab-item" data-rt-pick-file>${ic('upload')}<span>导入 ADB / CSV</span></button>`)
    fabMenuItems.push(`<button type="button" class="rt-fab-item" data-rt-src-help="1">${ic('info')}<span>同步与校准说明</span></button>`)
    const fabDotState = perm.granted ? 'ok' : (perm.checked && perm.supported ? 'warn' : 'idle')
    const syncFab = `<div class="rt-sync-fab" data-rt-fab>
      <button type="button" class="mini icon-only rt-fab-trigger" data-rt-fab-toggle="1" data-on="${fabDotState}" aria-expanded="false" title="更多同步与快捷入口" aria-label="更多同步与快捷入口">${ic('more')}<i class="rt-fab-dot" aria-hidden="true"></i></button>
      <div class="rt-fab-menu" data-rt-fab-menu hidden>${fabMenuItems.join('')}</div>
    </div>`
    const srcBar = `<div class="rt-srcbar" role="region" aria-label="系统数据同步">
      <div class="rt-srcbar-l">${ic('health')}<span class="rt-srcbar-title">系统数据</span>${srcPill}</div>
      <div class="rt-srcbar-r">${srcMainAct}${srcHelpBtn}${syncFab}</div>
    </div>`

    // 每日 + 每月健康目标卡（月目标只看总量进度；每日目标管静态打卡）
    const mg = m.monthGoal || { usedMs: 0, goalMs: s.monthGoalMin * MIN, remainMs: 0, ratio: 0, daysLeft: 1, dailyLeftMs: 0, isOver: false }
    const mgPct = Math.min(100, Math.round(Math.max(0, mg.ratio) * 100))
    const mgBarPct = Math.min(100, Math.max(0, mgPct))
    const mgRemainTxt = mg.isOver ? `已超 ${esc(st.fmtShort(-mg.remainMs))}` : `余 ${esc(st.fmtShort(mg.remainMs))} · 日均可用 ${esc(st.fmtShort(mg.dailyLeftMs))}`
    const hourVal = (min) => String(Math.round(min / 6) / 10)
    const goalCard = `<section class="rt-card rt-goal-card" aria-label="健康目标设置">
      <div class="rt-card-h"><div><h3>健康目标</h3></div><button type="button" class="lb-info-btn rt-info-btn" data-rt-goal-help="1" title="目标口径说明" aria-label="目标口径说明">${ic('info')}</button></div>
      <div class="rt-mgoal">
        <div class="rt-mgoal-top"><span>本月屏幕目标进度</span><b>${esc(st.fmtShort(mg.usedMs))} <small>/ ${esc(st.fmtShort(mg.goalMs))}</small></b></div>
        <div class="rt-budget-track rt-mgoal-track" data-state="${mg.isOver ? 'over' : 'near'}" role="progressbar" aria-valuenow="${mgPct}" aria-valuemin="0" aria-valuemax="100"><i style="width:${mgBarPct}%"></i></div>
        <div class="rt-mgoal-sub"><span>${mgRemainTxt}</span><span>本月剩 ${mg.daysLeft} 天</span></div>
      </div>
      <details class="rt-details" data-rt-fold="goalMore"${fOpen('goalMore')}>
        <summary>修改平日 / 周末 / 每月目标</summary>
        <div class="rt-fold-body"><div class="rt-goal-grid">
      <div class="rt-goal-grid">
        <label class="rt-goal-field"><span>平日每日目标</span><div class="rt-goal-in"><input type="number" min="0.5" max="24" step="0.5" value="${hourVal(s.budgetWeekdayMin)}" data-rt-goal-hour="budgetWeekdayMin" inputmode="decimal" aria-label="平日每日目标小时"><em>h</em></div></label>
        <label class="rt-goal-field"><span>周末每日目标</span><div class="rt-goal-in"><input type="number" min="0.5" max="24" step="0.5" value="${hourVal(s.budgetWeekendMin)}" data-rt-goal-hour="budgetWeekendMin" inputmode="decimal" aria-label="周末每日目标小时"><em>h</em></div></label>
        <label class="rt-goal-field"><span>每月总目标</span><div class="rt-goal-in"><input type="number" min="2" max="500" step="5" value="${Math.round(s.monthGoalMin / 60 * 10) / 10}" data-rt-goal-hour="monthGoalMin" inputmode="decimal" aria-label="每月总目标小时"><em>h</em></div></label>
        </div></div>
      </details>
    </section>`

    const trendCard = `<section class="rt-card">
      <div class="rt-card-h"><div><h3>屏幕时长趋势</h3></div>
        <div class="segbar rt-mini-seg"><button type="button" class="seg${m.ui.rangeDays === 7 ? ' on' : ''}" data-rt-range="7">7 天</button><button type="button" class="seg${m.ui.rangeDays === 14 ? ' on' : ''}" data-rt-range="14">14 天</button><button type="button" class="seg${m.ui.rangeDays === 30 ? ' on' : ''}" data-rt-range="30">30 天</button></div></div>
      <div class="rt-chart-box">${m.trendSvg}</div>
      <div class="rt-mini-stats"><span>近 7 天日均 <b>${esc(st.fmtShort(m.avg7Ms))}</b></span></div>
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
    </div>`
    const weekLabels = ['一', '二', '三', '四', '五', '六', '日'].map((w) => `<span>${w}</span>`).join('')
    const cellHtml = m.calCells.map((c) => {
      if (!c.inMonth) return '<span class="rt-cal-pad" aria-hidden="true"></span>'
      const stamp = c.state.indexOf('done') === 0 ? `<i class="cal-stamp">${ic('check')}</i>` : c.state.indexOf('miss') === 0 ? `<i class="cal-miss">${ic('close')}</i>` : c.state.indexOf('today-') === 0 ? '<i class="cal-live" aria-hidden="true"></i>' : ''
      return `<button type="button" class="rt-cal-cell" data-state="${esc(c.state)}" data-rt-day="${esc(c.key)}" ${c.state === 'future' ? 'disabled' : ''} title="${esc(c.tip)}" aria-label="${esc(c.tip)}"><span class="cal-dnum">${c.day}</span>${stamp}</button>`
    }).join('')
    const isManualToday = m.ts.source === 'manual'
    const todayPill = isManualToday ? (m.ts.manualStatus === 'skip' ? '今日已跳过' : '今日手动打卡') : m.tv.hasData ? (m.ts.pass ? '今日进行中' : '今日超预算中') : '今日待记录'
    const todayTone = isManualToday && m.ts.pass ? 'ok' : (!m.ts.pass && m.tv.hasData ? 'warn' : 'none')
    const checkCard = `<section class="rt-card rt-mcal-card">
      <div class="rt-card-h"><div><h3>打卡日历</h3></div><button type="button" class="lb-info-btn rt-info-btn" data-rt-goal-help="1" title="健康打卡标准说明" aria-label="健康打卡标准说明">${ic('info')}</button></div>
      <div class="rt-mcal-body">
        <div class="rt-mcal-left">
          ${monthNav}
          <div class="rt-cal-head">${weekLabels}</div>
          <div class="rt-cal-grid rt-mcal-grid">${cellHtml}</div>
        </div>
      </div>
      <div class="rt-mcal-strip">
        <b>${cs.passRatePct}<small>%</small></b><span>月打卡率</span><em>${cs.passDays}/${cs.ratedDays} 天已结算</em>
        <span class="rt-mcal-strip-st" data-tone="${todayTone}">${esc(todayPill)}</span>
      </div>
      <details class="rt-details rt-mcal-more" data-rt-fold="calMore"${fOpen('calMore')}>
        <summary>月度详情与图例</summary>
        <div class="rt-fold-body">
          <div class="rt-cal-stats">
            <div class="rt-cal-st"><b>${cs.passRatePct}<small>%</small></b><span>月打卡率</span><em>${cs.passDays} / ${cs.ratedDays} 天已结算</em></div>
            <div class="rt-cal-st"><b>${cs.autoDays}<small> 天</small></b><span>自动达标</span><em>手动补签 ${cs.manualDays} 天</em></div>
            <div class="rt-cal-st"><b>${cs.curStreak}<small> 天</small></b><span>连续达标</span><em>本月最长 ${cs.bestStreak} 天</em></div>
            <div class="rt-cal-st" data-tone="${todayTone}"><b class="rt-cal-st-txt">${esc(todayPill)}</b><span>今日状态</span><em>${isManualToday ? '手动打卡' : '明日自动结算'}</em></div>
          </div>
          <div class="rt-cal-legend"><span><i class="lg-ic lg-ok" data-state="done-auto">${ic('check')}</i>达标</span><span><i class="lg-ic lg-no" data-state="miss">${ic('close')}</i>未达标</span><span><i class="lg-live-dot"></i>进行中</span><span><i data-state="none"></i>无数据</span></div>
        </div>
      </details>
    </section>`

    // 2) 低洼积水生态沙盘（降雨＝日均可用、蒸发＝实际使用、大地低洼积水＝结余蓄水池；大地枯荣映射近期蒸发/降雨净余）
    const se = m.settle
    const isCurM = se.isCurrentMonth
    const mode0 = isCurM && (opts.poolMode === 'save' || opts.poolMode === 'over') ? opts.poolMode : 'live'
    const vessel0 = POOL_VESSELS.includes(opts.poolVessel) ? opts.poolVessel : 'pool'
    const ft = poolViewState(st, se, 0, mode0, vessel0)
    const waveB1 = wavePathD(120, 2.4, 1.8), waveA1 = wavePathD(120, 2.8, 0), waveL1 = waveLineD(120, 2.8)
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

    // 自然风景几何：层积雨云、多层远山薄雾、草齿草皮与左岸山泉池、低洼盆地、地裂纹、坡地植被
    const cloudD = 'M 120 120 C 104 120 96 108 104 98 C 98 86 110 74 124 76 C 130 60 150 54 164 60 C 178 46 206 46 218 58 C 232 52 250 60 254 72 C 272 70 286 82 282 94 C 294 100 288 120 272 120 Z'
    const G = LAND_GEO
    const groundD = G.groundD, basinD = G.basinD, shoreArcD = G.shoreArcD
    const springD = G.springD, springShoreD = G.springShoreD
    const grassTurfL1 = G.turfBands[0], grassTurfL2 = G.turfBands[1]

    // 三层纵深雨丝：独立种子 LCG 分别生成 x / y / 相位（三者零相关，杜绝斜纹聚集），落点沿地形轮廓精确触地
    const rainDrops = []
    let rainSeed = 20261228
    const rainRnd = () => { rainSeed = (Math.imul(rainSeed, 1664525) + 1013904223) >>> 0; return rainSeed / 4294967296 }
    for (let i = 0; i < 56; i++) {
      const x = 108 + rainRnd() * 180
      const y = 119 + rainRnd() * 7
      // 黄金比例低差异相位：任意累积雨级前缀（16/30/43/56）都均匀分布；与随机 x 独立，杜绝扎堆与斜梳齿
      const ph = (-(((i * 0.61803398875 + 0.41) % 1).toFixed(4))).toString()
      const rg = i < 16 ? 'rg1' : i < 30 ? 'rg2' : i < 43 ? 'rg3' : 'rg4'
      const tier = i % 3 === 0 ? 'rf' : i % 3 === 1 ? 'rm' : 'rn'
      const dy = tier === 'rf' ? 27 : tier === 'rm' ? 33 : 39
      rainDrops.push(`<line class="rain-line ${rg} ${tier}" style="--ph:${ph}" x1="${x.toFixed(1)}" y1="${y.toFixed(1)}" x2="${(x - dy * 0.167).toFixed(1)}" y2="${(y + dy).toFixed(1)}"/>`)
    }

    // 所有植物根部取统一地形 landY(x)，尺寸差异放在 .sprout 内部缩放层，不干扰萌发/枯萎动画
    const sproutWrap = (x, cls, inner, s) => {
      const yy = G.landY(x).toFixed(2), xx = Number(x.toFixed(2))
      return `<g transform="translate(${xx} ${yy})"><g class="sprout ${cls}"><g${s && s !== 1 ? ` transform="scale(${s})"` : ''}>${inner}</g></g></g>`
    }
    const tuft = (x, s, cls) => sproutWrap(x, cls, `<path d="M 0 0 C -2 -5, -5 -8, -7 -9 M 0 0 C -1 -6, 0 -10, 1 -12 M 0 0 C 2 -5, 5 -7, 7 -8" class="blade-path"/>`, s)
    const shrub = (x, s, cls) => sproutWrap(x, cls, `<path d="M -12 0 C -14 -5, -10 -9, -6 -8 C -6 -12, 1 -14, 4 -10 C 8 -12, 13 -8, 11 -4 C 14 -3, 13 0, 10 0 Z" class="shrub-body"/><ellipse cx="-3" cy="-8.5" rx="4.5" ry="2.6" class="shrub-hl"/>`, s)
    const sapling = (x, s) => sproutWrap(x, 'lush-only', `<path d="M -1.6 0 L -0.9 -12 L 1.1 -12 L 1.6 0 Z" class="trunk-body"/><path d="M 0 -8 L -5 -14 M 0.5 -10 L 5.5 -15" class="trunk-path"/><path d="M -11 -12 C -15 -18, -10 -25, -5 -24 C -3 -30, 7 -31, 9 -24 C 14 -23, 15 -15, 10 -12 C 7 -8, -6 -8, -11 -12 Z" class="tree-crown"/><ellipse cx="-3.5" cy="-22" rx="4.8" ry="3.4" class="shrub-hl"/>`, s)
    const reed = (x) => sproutWrap(x, 'lush-only', `<path d="M 0 0 C -1 -8, -2 -14, -3 -18 M 0 0 C 1 -7, 3 -13, 4 -16 M 0 0 L 0.5 -14" class="reed-stem"/><ellipse cx="-3" cy="-18" rx="1.6" ry="3.4" class="reed-head"/><ellipse cx="4" cy="-16" rx="1.5" ry="3" class="reed-head"/>`, 1)
    const flower = (x, alt) => sproutWrap(x, 'lush-only', `<path d="M 0 0 L 0 -7" class="stem-path"/><g transform="translate(0 -8.5)"><circle cx="0" cy="-2" r="1.5" class="flower-c ${alt ? 'alt-f' : ''}"/><circle cx="1.9" cy="-0.6" r="1.5" class="flower-c ${alt ? 'alt-f' : ''}"/><circle cx="1.2" cy="1.7" r="1.5" class="flower-c ${alt ? 'alt-f' : ''}"/><circle cx="-1.2" cy="1.7" r="1.5" class="flower-c ${alt ? 'alt-f' : ''}"/><circle cx="-1.9" cy="-0.6" r="1.5" class="flower-c ${alt ? 'alt-f' : ''}"/><circle cx="0" cy="0" r="1.1" class="flower-core"/></g>`, 1)

    // 层次化草甸群落：底层青草贯穿湿润/偏干，中层灌木撑起水土平衡，乔木/野花/水岸芦苇只在繁茂出现；干旱整片裸土龟裂只剩枯草茬
    const floraMarkup = [
      // 底层青草：横跨左岸草甸、浅碟两肩与右岸大草甸
      tuft(6, 0.85, 'base-grass'),
      tuft(65, 0.85, 'base-grass'), tuft(78, 0.95, 'base-grass'), tuft(93, 0.9, 'base-grass'), tuft(106, 0.95, 'base-grass'), tuft(120, 0.9, 'base-grass'), tuft(133, 0.86, 'base-grass'),
      tuft(257.5, 0.86, 'base-grass'),
      tuft(263, 0.9, 'base-grass'), tuft(278, 0.95, 'base-grass'), tuft(293, 0.85, 'base-grass'), tuft(306, 0.9, 'base-grass'), tuft(320, 0.85, 'base-grass'),
      tuft(334, 0.9, 'base-grass'), tuft(349, 0.95, 'base-grass'), tuft(362, 0.85, 'base-grass'), tuft(377, 0.9, 'base-grass'), tuft(390, 0.9, 'base-grass'), tuft(398, 0.8, 'base-grass'),

      // 中层灌木（水土平衡 moist 即出现，偏干退场，与乔木错落分层）
      shrub(72, 0.92, 'moist-only'), shrub(114, 0.95, 'moist-only'),
      shrub(286, 0.95, 'moist-only'), shrub(326, 1, 'moist-only'), shrub(384, 0.92, 'moist-only'),

      // 繁茂专属上层：四棵乔木错落成林，配下层小灌木、野花与水岸芦苇
      sapling(92, 0.95), shrub(101, 0.75, 'lush-only'), flower(83, 0), flower(106, 1), flower(124, 1),
      sapling(270, 1.05), sapling(309, 1.14), sapling(364, 1.08),
      shrub(340, 0.78, 'lush-only'), shrub(396, 0.78, 'lush-only'),
      flower(267, 0), flower(279, 1), flower(299, 0), flower(317, 1), flower(355, 0), flower(374, 1), flower(392, 0),
      reed(14.8), reed(64.2), reed(138.2), reed(253.2),
    ].join('')
    const pipD = 'M 0 -5 C 2.6 -1.6 3.5 0.2 3.5 1.7 A 3.5 3.5 0 1 1 -3.5 1.7 C -3.5 0.2 -2.6 -1.6 0 -5 Z'

    const svgMarkup = `<svg class="rt-pool-svg" viewBox="0 0 400 286" role="img" aria-label="低洼积水生态动态画：天空云库代表月总量与余量，降雨等级代表今日可用降水，蒸发代表实际使用，低洼浅积水为配角结余，大地随近7天蒸发与降水关系呈现草木葱茏或干旱龟裂">
            <defs>
              <linearGradient id="ecoSkyGrad" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" class="sky-s0"/><stop offset="55%" class="sky-m1"/><stop offset="100%" class="sky-s1"/></linearGradient>
              <radialGradient id="ecoSunHalo"><stop offset="0%" class="sun-hs0"/><stop offset="52%" class="sun-hs1"/><stop offset="100%" class="sun-hs2"/></radialGradient>
              <radialGradient id="steamMistGrad"><stop offset="0%" stop-color="#f5efe2" stop-opacity=".62"/><stop offset="55%" stop-color="#f5efe2" stop-opacity=".26"/><stop offset="100%" stop-color="#f5efe2" stop-opacity="0"/></radialGradient>
              <radialGradient id="sunDiscGrad" cx="38%" cy="32%" r="70%"><stop offset="0%" class="sd-s0"/><stop offset="100%" class="sd-s1"/></radialGradient>
              <linearGradient id="mtFarGrad" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" class="mf-s0"/><stop offset="100%" class="mf-s1"/></linearGradient>
              <linearGradient id="mtMidGrad" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" class="mm-s0"/><stop offset="100%" class="mm-s1"/></linearGradient>
              <linearGradient id="mtNearGrad" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" class="mn-s0"/><stop offset="100%" class="mn-s1"/></linearGradient>
              <linearGradient id="grassGrad" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" class="g-s0"/><stop offset="100%" class="g-s1"/></linearGradient>
              <linearGradient id="soilGrad" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" class="s-s0"/><stop offset="100%" class="s-s1"/></linearGradient>
              <linearGradient id="basinBedGrad" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" class="bb-s0"/><stop offset="100%" class="bb-s1"/></linearGradient>
              <linearGradient id="pondWaterGrad" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" class="pw-s0"/><stop offset="45%" class="pw-s1"/><stop offset="100%" class="pw-s2"/></linearGradient>
              <linearGradient id="cloudBodyGrad" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" class="cl-s0"/><stop offset="100%" class="cl-s1"/></linearGradient>
              <linearGradient id="cloudWaterGrad" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" class="pool-gs-0" stop-opacity=".76"/><stop offset="45%" class="pool-gs-a" stop-opacity=".88"/><stop offset="100%" class="pool-gs-b" stop-opacity=".96"/></linearGradient>
              <linearGradient id="cloudBellyGrad" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" class="cb-s0"/><stop offset="100%" class="cb-s1"/></linearGradient>
              <linearGradient id="mistGrad" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" class="mist-s" stop-opacity="0"/><stop offset="50%" class="mist-s" stop-opacity=".62"/><stop offset="100%" class="mist-s" stop-opacity="0"/></linearGradient>
              <linearGradient id="waterRayGrad" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" class="wr-s0"/><stop offset="100%" class="wr-s1" stop-opacity="0"/></linearGradient>
              <linearGradient id="rainVeilGrad" x1="0" y1="116" x2="0" y2="189" gradientUnits="userSpaceOnUse"><stop offset="0%" class="rv-s0" stop-opacity=".42"/><stop offset="72%" class="rv-s0" stop-opacity=".14"/><stop offset="100%" class="rv-s1" stop-opacity="0"/></linearGradient>
              <clipPath id="ecoFrameClip"><rect x="0" y="0" width="400" height="286" rx="18"/></clipPath>
              <clipPath id="cloudWaterClip"><path d="${cloudD}"/></clipPath>
              <clipPath id="basinWaterClip"><path d="${basinD}"/></clipPath>
              <clipPath id="springWaterClip"><path d="${springD}"/></clipPath>
              <clipPath id="rainGroundClip"><path d="${G.rainGroundD}"/></clipPath>
              <path id="ecoStreamSave" d="M 64 ${G.landY(64).toFixed(1)} C 84 ${(G.landY(84) - 0.8).toFixed(1)}, 114 ${(G.landY(114) - 0.6).toFixed(1)}, 134 ${(G.landY(134) - 0.4).toFixed(1)} C 142 187.5, 148 ${(G.landY(148) - 2).toFixed(1)}, 155 ${(G.landY(155) - 0.6).toFixed(1)}"/>
              <path id="ecoSeepRefill" d="${G.seepD}"/>
              <path id="ecoVaporBack" d="M 246 187 C 258 174, 266 148, 262 125"/>
              <path id="ecoCloudExtra" d="M 118 125 C 100 140, 72 164, 41 190"/>
            </defs>

            <g clip-path="url(#ecoFrameClip)">
              <rect x="0" y="0" width="400" height="286" fill="url(#ecoSkyGrad)"/>
              <ellipse cx="32" cy="36" rx="32" ry="28" fill="url(#ecoSunHalo)" class="sky-glow-sun"/>
              <g class="night-stars">
                <circle cx="14" cy="16" r="1.2"/><circle cx="48" cy="12" r="1"/><circle cx="22" cy="78" r=".9"/><circle cx="46" cy="86" r="1"/><circle cx="352" cy="14" r="1.1"/><circle cx="378" cy="20" r="1"/><circle cx="364" cy="76" r=".9"/><circle cx="386" cy="52" r=".8"/><circle cx="88" cy="108" r="1.1"/><circle cx="346" cy="82" r="1"/><circle cx="24" cy="94" r="1"/>
              </g>
              <circle cx="32" cy="36" r="26" fill="url(#ecoSunHalo)" class="sun-halo"/>
              <circle cx="32" cy="36" r="11.5" fill="url(#sunDiscGrad)" class="sun-disc"/>
              <circle cx="32" cy="36" r="15.5" fill="none" class="sun-corona"/>

              <path class="cloudlet cl-a" d="M 20 134 C 13 134 12 127 17 124 C 21 119 29 121 31 124 C 36 118 46 121 46 129 C 52 130 50 134 44 134 Z"/>
              <path class="cloudlet cl-b" d="M 326 134 C 320 134 319 128 323 125 C 327 120 335 122 337 125 C 342 119 352 122 352 130 C 357 131 355 134 350 134 Z"/>

              <g class="sky-birds" transform="translate(302 142)"><path d="M 0 0 Q 3.5 -3.2 7 0 Q 10.5 -3.2 14 0"/><path d="M 19 7 Q 21.5 4.8 24 7 Q 26.5 4.8 29 7"/></g>

              <path class="mt-far" d="M 0 154 C 22 140, 38 122, 58 126 C 76 130, 88 110, 110 108 C 132 106, 146 128, 166 128 C 186 128, 198 118, 216 122 C 236 126, 254 104, 278 106 C 302 108, 314 128, 336 126 C 358 124, 378 116, 400 130 L 400 226 L 0 226 Z" fill="url(#mtFarGrad)"/>
              <path class="mt-far-hl" d="M 110 108 C 96 117, 86 134, 74 150 L 146 150 C 136 128, 126 110, 110 108 Z"/>
              <path class="mt-mid" d="M 0 176 C 20 162, 42 146, 66 150 C 88 154, 102 138, 124 142 C 148 146, 162 162, 186 160 C 210 158, 228 138, 254 140 C 280 142, 294 160, 318 158 C 344 156, 370 144, 400 162 L 400 230 L 0 230 Z" fill="url(#mtMidGrad)"/>
              <ellipse cx="200" cy="156" rx="210" ry="12" fill="url(#mistGrad)" class="mist-band"/>
              <path class="mt-near" d="M 0 184 C 34 172, 62 164, 92 172 C 124 180, 150 164, 184 172 C 218 180, 248 160, 284 170 C 320 180, 358 166, 400 178 L 400 232 L 0 232 Z" fill="url(#mtNearGrad)"/>
              <ellipse cx="180" cy="180" rx="200" ry="10" fill="url(#mistGrad)" class="mist-band mist-band-2"/>

              <path d="${groundD}" fill="url(#soilGrad)"/>
              <path d="${groundD}" fill="none" class="soil-humus-edge"/>
              <g class="soil-texture">
                <path d="M 8 222 C 44 217, 86 224, 124 221 M 267 221 C 306 216, 350 224, 394 220"/>
                <path d="M 14 238 C 50 234, 92 240, 124 238 M 267 238 C 306 234, 346 240, 388 237"/>
                <path d="M 10 251 C 44 248, 80 253, 112 251 M 279 251 C 312 248, 352 253, 390 250"/>
                <ellipse cx="22" cy="208" rx="2.8" ry="1.7"/><ellipse cx="96" cy="212" rx="2.2" ry="1.4"/><ellipse cx="318" cy="206" rx="2.6" ry="1.6"/><ellipse cx="376" cy="212" rx="2.2" ry="1.3"/><ellipse cx="54" cy="243" rx="1.8" ry="1.1"/><ellipse cx="354" cy="244" rx="1.9" ry="1.2"/>
              </g>
              <path class="root-net" fill="none" d="${G.rootNetD}"/>
              <path d="${basinD}" fill="url(#basinBedGrad)" class="basin-bed-fill"/>
              <g class="bed-pebbles">
                <ellipse cx="176" cy="${G.landY(176).toFixed(2)}" rx="2.8" ry="1.2"/><ellipse cx="186" cy="${G.landY(186).toFixed(2)}" rx="2" ry="1"/><ellipse cx="210" cy="${G.landY(210).toFixed(2)}" rx="2.6" ry="1.1"/><ellipse cx="219" cy="${G.landY(219).toFixed(2)}" rx="1.8" ry=".9"/>
              </g>

              <g class="basin-vessel pool-vessel" data-pool-vessel="carry">
                <g clip-path="url(#basinWaterClip)">
                  <g class="pool-carry-water">
                    <path class="pond-wave-b" d="${waveB1}" fill="url(#pondWaterGrad)"/>
                    <path class="pond-wave-a" d="${waveA1}" fill="url(#pondWaterGrad)"/>
                    <path class="pond-wave-line" d="${waveL1}" fill="none"/>
                    <ellipse class="rain-ripple rrp1" cx="172" cy="2.4" rx="4.2" ry="1.3"/>
                    <ellipse class="rain-ripple rrp2" cx="196" cy="3" rx="4.8" ry="1.4"/>
                    <ellipse class="rain-ripple rrp3" cx="220" cy="2.4" rx="4.2" ry="1.3"/>
                    <g class="lotus-float" transform="translate(214 2.2) scale(.68)">
                      <ellipse cx="0" cy="0" rx="8.5" ry="2.7" class="lotus-leaf"/>
                      <path d="M 0 0 L 7 -1.2" class="lotus-notch"/>
                      <path d="M -2 -0.5 C -4.5 -2.5, -4 -5.5, -2 -6 C 0 -5.5, 0.5 -2.5, -2 -0.5 Z" class="lotus-petal"/>
                      <circle cx="-2" cy="-2" r="1.3" class="lotus-core"/>
                    </g>
                    <g class="pond-sheen"><path d="M 166 5 H 180 M 204 8 H 222 M 184 14 H 200" fill="none"/></g>
                  </g>
                </g>
                <path d="${shoreArcD}" fill="none" class="basin-inner-rim"/>
                <path d="${shoreArcD}" class="basin-focus-ring pool-focus-ring"/>
              </g>
              <path d="${grassTurfL1}" class="grass-turf"/>
              <path d="${grassTurfL2}" class="grass-turf"/>
              <path d="${G.bedCracksD}" class="bed-cracks" fill="none"/>

              <!-- 地表裂纹（干旱形态显现，只裂在表层土，避地下牌）与枯草茬；前景绿植群落放在雨丝层之后渲染 -->
              <path d="${G.cracksD}" class="crack-net" fill="none"/>
              <path d="${G.stubbleD}" class="dry-stubble" fill="none"/>

              <!-- 自然水系流线：左岸泉潭顺坡入洼溪流、池塘水脉沿土坡渗流补泉、满洼金汽回云、云库补雨 -->
              <g class="eco-flows">
                <use href="#ecoStreamSave" class="stream-bed"/>
                <use href="#ecoStreamSave" class="pool-flow-line f-save"/>
                <use href="#ecoSeepRefill" class="seep-bed"/>
                <use href="#ecoSeepRefill" class="pool-flow-line pool-refill-flow f-refill"/>
                <path class="pool-flow-line f-over" d="M 246 187 C 258 174, 266 148, 262 125"/>
                <path class="cloud-extra-arc" d="M 118 125 C 100 140, 72 164, 41 190"/>
              </g>

              <!-- 左岸山泉池（今日剩余降雨的泉潭水位：地形一体凹出的天然泉潭，岸石环绕、泉眼涟漪） -->
              <g class="pool-vessel rain-gauge" data-pool-vessel="cup">
                <path d="${springD}" fill="url(#basinBedGrad)" class="spring-bed"/>
                <g clip-path="url(#springWaterClip)">
                  <g class="gauge-water">
                    <path class="pond-wave-b" d="${waveB1}" fill="url(#pondWaterGrad)"/>
                    <path class="pond-wave-a" d="${waveA1}" fill="url(#pondWaterGrad)"/>
                    <path class="pond-wave-line" d="${waveL1}" fill="none"/>
                    <ellipse class="rain-ripple sp-ring1" cx="33" cy="2.4" rx="3.2" ry="1.1"/>
                    <ellipse class="rain-ripple sp-ring2" cx="43" cy="2.8" rx="3" ry="1.1"/>
                  </g>
                </g>
                <path d="${springShoreD}" fill="none" class="spring-moss-rim"/>
                <ellipse cx="19.2" cy="${(G.landY(19.2) + 0.2).toFixed(2)}" rx="2.7" ry="1.5" class="spring-stone"/>
                <ellipse cx="59.3" cy="${(G.landY(59.3) + 0.2).toFixed(2)}" rx="3" ry="1.7" class="spring-stone"/>
                <ellipse cx="14.8" cy="${(G.landY(14.8) + 0.2).toFixed(2)}" rx="1.8" ry="1.1" class="spring-stone"/>
                <path d="M 13 ${(G.landY(13) + 0.2).toFixed(1)} l -2 -4 M 13 ${(G.landY(13) + 0.2).toFixed(1)} l 1.5 -4.5 M 62 ${(G.landY(62) + 0.2).toFixed(1)} l 1.8 -4.2" class="spring-tuft"/>
                <g class="cloud-extra-rain">
                  <line x1="20" y1="150" x2="18.5" y2="158"/><line x1="30" y1="146" x2="28.5" y2="155"/><line x1="40" y1="150" x2="38.5" y2="159"/>
                  <line x1="25" y1="161" x2="23.8" y2="168"/><line x1="36" y1="161" x2="34.8" y2="168"/>
                </g>
                <path d="${springShoreD}" class="pool-focus-ring" fill="none"/>
              </g>

              <!-- 浅碟岸边细水线刻度（与地形融为一体的短刻痕，取消突兀工业水尺桩） -->
              <path d="M 241 190.4 h -3.4 M 236.5 195.4 h -3.8 M 232 200.2 h -3.4" class="shore-water-ticks" fill="none"/>

              <!-- 蒸发水汽：贴水面袅袅升起的柔圆雾团，不与雨丝线条交叉 -->
              <g class="steam-level" aria-hidden="true">
                <ellipse class="evap-wisp ew1" cx="168" cy="-3.5" rx="11" ry="4.5"/>
                <ellipse class="evap-wisp ew2" cx="182" cy="-3" rx="13" ry="5"/>
                <ellipse class="evap-wisp ew3" cx="196" cy="-4" rx="14" ry="5.5"/>
                <ellipse class="evap-wisp ew4" cx="210" cy="-3" rx="13" ry="5"/>
                <ellipse class="evap-wisp ew5" cx="223" cy="-3.5" rx="10.5" ry="4.5"/>
              </g>

              <!-- 雨幕薄纱与三层纵深雨丝（雨级 = 日均可用：小雨轻丝、中雨成线、大雨雨幕、暴雨倾盆；薄纱在草面收尽） -->
              <g class="rain-stage-layer" aria-hidden="true">
                <polygon class="rain-veil" points="112,126 288,126 283,188 107,188" fill="url(#rainVeilGrad)"/>
                <g clip-path="url(#rainGroundClip)"><g class="rain-layer">${rainDrops.join('')}</g></g>
              </g>

              <!-- 前景坡地绿植群落（置于雨丝之后：雨落进草丛不划树叶，植株完整清晰） -->
              <g class="land-flora">${floraMarkup}</g>

              <!-- 主降雨云（云内含水量代表月云库饱满度，云底积雨色随雨级加重；云顶退到合并牌下方净空区不擦边） -->
              <g transform="translate(2 22)">
              <g class="pool-vessel main-cloud" data-pool-vessel="pool">
                <ellipse cx="196" cy="121" rx="82" ry="6.5" class="cloud-under-shadow"/>
                <path class="cloud-shell-bg" d="${cloudD}" fill="url(#cloudBodyGrad)"/>
                <g clip-path="url(#cloudWaterClip)"><g class="pool-upper-water">
                  <path class="pond-wave-b" d="${waveB1}" fill="url(#cloudWaterGrad)"/>
                  <path class="pond-wave-a" d="${waveA1}" fill="url(#cloudWaterGrad)"/>
                  <path class="pond-wave-line" d="${waveL1}" fill="none"/>
                </g></g>
                <path class="cloud-belly-tint" d="${cloudD}" fill="url(#cloudBellyGrad)"/>
                <path class="cloud-shell-rim" d="${cloudD}"/>
                <path class="pool-focus-ring" d="${cloudD}"/>
              </g>
              </g>
              <!-- 合并「今日降雨 + 今日蒸发」一体数据牌（顶部居中一横牌，左降雨右蒸发细线分栏，悬于云层上方互不遮挡） -->
              <g class="scene-hud merged-hud" data-pool-vessel="cup" transform="translate(64 9)">
                <rect x="0" y="2.2" width="272" height="52" rx="14" class="card-drop-sh"/>
                <rect width="272" height="52" rx="14" class="sh-bg"/>
                <path d="M 14 1.2 H 258" class="sh-inner-hi"/>
                <path d="M 138 11 V 41" class="sh-divide"/>

                <text x="14" y="18" class="sh-k" data-scene-rain-k>${esc(ft.sceneRainK)}</text>
                <g class="rain-pips" aria-hidden="true">
                  <g transform="translate(97 14.5)"><path d="${pipD}" class="rain-pip rp1"/></g>
                  <g transform="translate(106 14.5)"><path d="${pipD}" class="rain-pip rp2"/></g>
                  <g transform="translate(115 14.5)"><path d="${pipD}" class="rain-pip rp3"/></g>
                  <g transform="translate(124 14.5)"><path d="${pipD}" class="rain-pip rp4"/></g>
                </g>
                <rect x="14" y="25.5" width="30" height="18" rx="9" class="sh-pill"/>
                <text x="29" y="38" text-anchor="middle" class="sh-pill-t" data-scene-rain-lv>${esc(ft.rainName)}</text>
                <text x="50" y="39.8" class="sh-v" data-scene-rain-val>${esc(ft.sceneRainVal)}</text>

                <text x="152" y="18" class="sh-k" data-scene-evap-k>${esc(ft.sceneEvapK)}</text>
                <g class="evap-dots" aria-hidden="true">
                  <circle cx="229" cy="14.5" r="3.1" class="evap-dot ed1"/>
                  <circle cx="238.5" cy="14.5" r="3.1" class="evap-dot ed2"/>
                  <circle cx="248" cy="14.5" r="3.1" class="evap-dot ed3"/>
                </g>
                <text x="152" y="39.8" class="sh-v warm" data-scene-evap-val>${esc(ft.sceneEvapVal)}</text>
              </g>

              <!-- 低洼结余数据牌移至地面以下：嵌在浅碟正下方土层里（地下水位读数铭牌），不遮水面、不遮草皮与雨丝；固定深度不随水位上下漂 -->
              <g class="pond-buoy-layer" data-pool-vessel="carry">
                <g class="pond-buoy">
                  <path d="M 195.5 ${(G.basinBottomY - 0.2).toFixed(2)} V ${(G.bcTop - 1.2).toFixed(2)}" class="buoy-drop-line"/>
                  <rect x="137.5" y="${(G.bcTop + 2.4).toFixed(2)}" width="116" height="31" rx="9" class="card-drop-sh"/>
                  <rect x="137.5" y="${G.bcTop}" width="116" height="31" rx="9" class="bc-card"/>
                  <rect x="137.5" y="${G.bcTop}" width="116" height="31" rx="9" class="pool-focus-ring"/>
                  <text x="149" y="${(G.bcTop + 11.6).toFixed(2)}" class="bc-k">低洼结余</text>
                  <text x="242" y="${(G.bcTop + 11.6).toFixed(2)}" text-anchor="end" class="bc-p" data-scene-carry-pct>${esc(ft.carryPctTxt)}</text>
                  <text x="149" y="${(G.bcTop + 24.6).toFixed(2)}" class="bc-v" data-scene-carry-val>${esc(ft.carryCapTxt)}</text>
                </g>
              </g>

              <!-- 大地健康形态：收在地下结余牌下方的土壤注记条，与牌保持 13px 间距不叠压 -->
              <g class="soil-note" transform="translate(124.5 ${G.soilNoteY})">
                <rect width="142" height="13.5" rx="6.75" class="sn-bg"/>
                <path d="M 10 9.8 C 8.3 5.8, 11.8 3, 15.3 3.9 C 15.5 7.4, 12.8 10.4, 10 9.8 Z" class="lc-leaf-f"/>
                <text x="19.5" y="9.9" class="sn-t" data-scene-land-txt>${esc(ft.landLabel)}</text>
                <text x="133" y="9.9" text-anchor="end" class="sn-p" data-scene-land-pct>${esc(ft.landPctTxt)}</text>
              </g>
            </g>
            <rect x="0.5" y="0.5" width="399" height="285" rx="17.5" class="scene-frame-bd"/>
          </svg>`

    const poolCard = `<section class="rt-card rt-pool-card" data-pool-card data-sim="${ft.simExtra > 0 ? '1' : '0'}">
      <div class="rt-card-h rt-pool-head"><div><h3>云库与大地生态</h3></div>
        <div class="rt-pool-hr"><span class="rt-pool-mtag">${esc(mInfo.label.split('年').pop().trim())}${isCurM ? ` · 今日降雨 ${esc(fmtPoolDur(se.today.grantMs))}` : ' · 已结算'}</span>
          <button type="button" class="rt-pool-help" data-rt-pool-help aria-label="查看低洼积水生态口径与闭环说明" title="生态口径与闭环说明">${ic('info')}</button>
        </div></div>

      ${isCurM ? `<div class="rt-pool-modes" role="group" aria-label="生态参考演示模式">
        <button type="button" class="rt-pool-mode${ft.mode === 'live' ? ' on' : ''}" data-rt-pool-mode="live" data-on="${ft.mode === 'live' ? '1' : '0'}" aria-pressed="${ft.mode === 'live'}">${ic('clock')}<span>实时水况</span></button>
        <button type="button" class="rt-pool-mode${ft.mode === 'save' ? ' on' : ''}" data-rt-pool-mode="save" data-on="${ft.mode === 'save' ? '1' : '0'}" aria-pressed="${ft.mode === 'save'}">${ic('inbox')}<span>结余入洼</span></button>
        <button type="button" class="rt-pool-mode${ft.mode === 'over' ? ' on' : ''}" data-rt-pool-mode="over" data-on="${ft.mode === 'over' ? '1' : '0'}" aria-pressed="${ft.mode === 'over'}">${ic('bolt')}<span>超支试算</span></button>
      </div>` : ''}

      <div class="rt-pool-stage" data-pool-tank data-flow-mode="${ft.mode}" data-vessel="${ft.vessel}" data-rain-level="${ft.rainLevel}" data-evap="${ft.evapLv}" data-land="${ft.land}"${ft.cloudExtra ? ' data-cloud-extra="1"' : ''}${ft.refilling ? ' data-refilling="1"' : ''}${ft.saveFlow ? ' data-save-flow="1"' : ''}${ft.overflow ? ' data-overflow="1"' : ''}${ft.emptyCup ? ' data-cup-zero="1"' : ''} style="--pool-upper-y:${ft.upperY};--pool-cup-y:${ft.cupY};--pool-carry-y:${ft.carryY}">
        ${svgMarkup}
      </div>

      <div class="pool-vchips">
        <button type="button" class="pool-vchip" data-pool-vchip="pool" data-on="${ft.vessel === 'pool' ? '1' : '0'}"><span class="pvc-l"><i class="sw-up"></i>月云库余量</span><span class="pvc-v"><b data-pool-upper-cap>${esc(ft.poolCapTxt)}</b><small data-pool-upper-pct>${esc(ft.upperPctTxt)}</small></span></button>
        <button type="button" class="pool-vchip" data-pool-vchip="cup" data-on="${ft.vessel === 'cup' ? '1' : '0'}"><span class="pvc-l"><i class="sw-cup"></i>今日可用</span><span class="pvc-v"><b data-pool-cup-cap>${esc(ft.cupCapTxt)}</b><small data-pool-cup-pct>${esc(ft.cupPctTxt)}</small></span></button>
        <button type="button" class="pool-vchip" data-pool-vchip="carry" data-on="${ft.vessel === 'carry' ? '1' : '0'}"><span class="pvc-l"><i class="sw-car"></i>低洼结余</span><span class="pvc-v"><b data-pool-carry-cap>${esc(ft.carryCapTxt)}</b><small data-pool-carry-pct>${esc(ft.carryPctTxt)}</small></span></button>
      </div>

      <div class="rt-pool-read">
        <div class="rt-pool-label-row"><span class="rt-pool-label" data-pool-focus-label>${esc(ft.bigLabel)}</span><span class="rt-rain-badge" data-pool-rain-badge data-level="${ft.rainLevel}"${isCurM && ft.vessel === 'cup' ? '' : ' hidden'}>${esc(ft.rainName)}</span></div>
        <div class="rt-pool-focus-row"><b class="rt-pool-big" data-pool-focus-val data-tone="${ft.tone}">${esc(ft.bigVal)}</b>
          <button type="button" class="rt-pool-sim-badge" data-pool-sim-badge data-rt-pool-sim-reset="1" ${ft.simExtra > 0 ? '' : 'hidden'}>${esc(ft.simBadgeTxt || '试算预览 · 点击复位')}</button></div>
        <p class="rt-pool-subline" data-pool-focus-sub>${esc(ft.sub)}</p>
      </div>

      <details class="rt-details rt-pool-more" data-rt-fold="poolMore"${fOpen('poolMore')}>
        <summary>试算滑块、月度结算与结余柱图</summary>
        <div class="rt-fold-body rt-pool-detail-body">
          <div class="rt-pool-stats">${ft.stats.map((s, i) => `<div class="rt-pool-st"><small data-pool-sl="${i}">${esc(s.l)}</small><b data-pool-sv="${i}"${i === 2 ? ` data-land-tone="${ft.land}"` : ''}>${esc(s.v)}</b></div>`).join('')}</div>
          <p class="rt-pool-verdict" data-pool-refill data-tone="${ft.verdictTone}">${esc(ft.verdict)}</p>

          ${isCurM ? `<div class="rt-pool-simbox">
            <div class="rt-pool-sim-h"><label for="rt-pool-sim-range">试算今日多使用</label><b data-pool-sim-out>0 分</b></div>
            <input type="range" id="rt-pool-sim-range" min="0" max="480" step="10" value="0" data-rt-pool-sim aria-label="试算额外使用分钟数">
            <div class="rt-pool-sim-acts">
              <button type="button" class="mini" data-rt-pool-sim-add="30">+30分</button>
              <button type="button" class="mini" data-rt-pool-sim-add="60">+1小时</button>
              <button type="button" class="mini" data-rt-pool-sim-add="120">+2小时</button>
              <button type="button" class="mini" data-rt-pool-sim-add="0">复位</button>
            </div>
          </div>` : ''}

          <div class="rt-pool-settle-wrap">
            <div class="rt-pool-sec-h"><span>月度独立结算</span></div>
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
              <span class="rt-pool-bars-tip" data-pool-bar-tip>${isCurM ? '点柱子看详情' : '点柱子看详情'}</span>
            </div>
            <div class="rt-pool-bars">${poolBars}</div>
            <div class="rt-pool-bars-x"><span>1 日</span><span>5</span><span>10</span><span>15</span><span>20</span><span>25</span><span>${se.daysInMonth} 日</span></div>
          </div>
        </div>
      </details>

      <details class="rt-details" data-rt-pool-details${opts && opts.poolDetailsOpen ? ' open' : ''}>
        <summary>调整生态参考参数</summary>
        <div class="rt-form">
          <div class="rt-fgrid">
            <label class="rt-field"><span>月度云库总量（分钟，9000＝150小时）</span><input type="number" min="60" max="50000" step="60" value="${s.poolMonthTotalMin}" data-rt-set="poolMonthTotalMin" inputmode="numeric"></label>
            <label class="rt-field"><span>低洼池塘蓄水封顶（分钟，480＝8小时）</span><input type="number" min="30" max="1440" step="30" value="${s.poolCarryCapMin}" data-rt-set="poolCarryCapMin" inputmode="numeric"></label>
          </div>
          ${isCurM ? `<div class="rt-pool-recalc-row"><button type="button" class="mini" data-rt-pool-recalc="1">重新计算今日放水</button></div>` : ''}
        </div>
      </details>
    </section>`

    const appRowHtml = (a) => `<li class="rt-app-row">
        <div class="rt-app-top"><span class="rt-app-name" title="${esc(a.pkg)}">${esc(a.name)}</span><b>${esc(st.fmtShort(a.ms))}</b></div>
        <div class="rt-app-bar"><i style="width:${a.barPct}%"></i></div>
        <div class="rt-app-sub"><span>占比 ${a.pct}%</span><button type="button" class="rt-linkbtn" data-rt-exempt="${esc(a.pkg)}" title="豁免应用不计入「净有效」口径（适合电话、地图等必要工具）">${a.exempt ? '已豁免 · 取消' : '设为豁免'}</button></div>
      </li>`
    const appsCard = `<section class="rt-card rt-apps-card">
      <div class="rt-card-h"><div><h3>应用使用排行</h3></div>${m.topApps.length ? `<span class="rt-h-tag">${esc(m.appDayLabel)}</span>` : ''}</div>
      ${m.topApps.length ? `<ul class="rt-apps">${m.topApps.slice(0, 4).map(appRowHtml).join('')}</ul>` : `<div class="rt-quiet">${perm.granted ? '点上方「立即同步」即可看到各 App 的有效使用排行。' : '同步系统事件后生成应用排行。'}</div>`}
      ${m.topApps.length > 4 ? `<details class="rt-details" data-rt-fold="appsMore"${fOpen('appsMore')}><summary>其余 ${m.topApps.length - 4} 个应用</summary><div class="rt-fold-body"><ul class="rt-apps">${m.topApps.slice(4).map(appRowHtml).join('')}</ul></div></details>` : ''}
    </section>`

    const heatCard = `<section class="rt-card rt-heat-card">
      <div class="rt-card-h"><div><h3>一周时段节律</h3></div>${m.heatmap.maxCell > 0 ? `<span class="rt-h-tag">高频 ${esc(m.heatmap.peakLabel)}</span>` : ''}</div>
      ${m.heatmap.maxCell > 0 ? `<div class="rt-heat-scroll"><div class="rt-heat">
        <div class="rt-heat-x"><span></span>${Array.from({ length: 12 }, (_, i) => `<span>${i % 2 === 0 ? i * 2 : ''}</span>`).join('')}</div>
        ${m.heatRows.map((row, r) => `<div class="rt-heat-r"><small>${['日', '一', '二', '三', '四', '五', '六'][r]}</small>${row.map((cell) => `<i data-level="${cell.level}" title="${esc(cell.title)}"></i>`).join('')}</div>`).join('')}
      </div></div>` : `<div class="rt-quiet">同步系统事件后生成「星期 × 时段」热力格。</div>`}
    </section>`

    // 新增①：作息与睡前节律卡（睡眠时段使用、睡前 1 小时、解锁、最长连续 + 近 7 天夜间柱）
    const slp = m.sleepSummary
    const slpBars = slp.bars.map((b) => `<div class="rt-slp-col" title="${esc(b.key)}：夜间 ${esc(st.fmtShort(b.nightMs))}" aria-label="${esc(b.key + ' 睡眠时段使用 ' + st.fmtShort(b.nightMs))}">
      <div class="rt-slp-track"><i style="height:${b.pct}%" data-on="${b.nightMs > 0 ? '1' : '0'}"></i></div><span>${b.dayNum}</span></div>`).join('')
    const sleepCard = `<section class="rt-card rt-sleep-card" aria-label="作息与睡前节律">
      <div class="rt-card-h"><div><h3>作息与睡前节律</h3></div>
        <div class="rt-h-acts"><span class="rt-h-tag">近 7 天</span><button type="button" class="lb-info-btn rt-info-btn" data-rt-rhythm-help="sleep" title="作息口径说明" aria-label="作息口径说明">${ic('info')}</button></div></div>
      ${slp.eventDays > 0 ? `
        <div class="rt-slp-kpis">
          <div class="rt-slp-k"><small>睡眠时段日均</small><b data-tone="${slp.nightOverDays > 0 ? 'warn' : 'ok'}">${esc(st.fmtShort(slp.nightAvgMs))}</b></div>
          <div class="rt-slp-k"><small>睡前 1 小时日均</small><b>${esc(st.fmtShort(slp.bedtimeAvgMs))}</b></div>
          <div class="rt-slp-k"><small>日均解锁</small><b>${slp.unlockAvg}<small class="rt-slp-unit"> 次</small></b></div>
          <div class="rt-slp-k"><small>7 天单次最长连续</small><b>${esc(st.fmtShort(slp.maxContPeakMs))}</b></div>
        </div>
        <div class="rt-slp-bars" role="group" aria-label="近 7 天睡眠时段使用柱图">${slpBars}</div>
        <div class="rt-slp-foot"><span class="rt-slp-chip" data-tone="${slp.nightOverDays > 0 ? 'warn' : 'ok'}">夜间超量 ${slp.nightOverDays} 天</span><span class="rt-slp-chip">睡眠窗 ${esc(slp.sleepWindow)}</span></div>
      ` : `<div class="rt-quiet">同步系统事件后展示睡眠时段、睡前 1 小时与解锁节律。</div>`}
    </section>`

    // 新增②：每周节奏对比小结卡（近 7 天 vs 前 7 天 + 变化最大 App）
    const wc = m.weekCompare
    const fmtDeltaChip = (dMs, invert) => {
      const better = invert ? dMs > 0 : dMs <= 0 // invert=true 表示“越大越好”（达标率），默认时长越少越好
      const sign = Math.abs(dMs) < 30000 ? '持平' : (dMs > 0 ? '多 ' : '少 ')
      const txt = Math.abs(dMs) < 30000 ? '持平' : `${sign}${st.fmtShort(Math.abs(dMs))}`
      return `<span class="rt-wk-delta" data-tone="${Math.abs(dMs) < 30000 ? 'flat' : (better ? 'ok' : 'warn')}">${esc(txt)}</span>`
    }
    const weekCard = `<section class="rt-card rt-week-card" aria-label="每周节奏对比小结">
      <div class="rt-card-h"><div><h3>每周节奏对比</h3></div>
        <div class="rt-h-acts"><span class="rt-h-tag">近 7 天 vs 前 7 天</span><button type="button" class="lb-info-btn rt-info-btn" data-rt-rhythm-help="week" title="周环比口径说明" aria-label="周环比口径说明">${ic('info')}</button></div></div>
      ${wc.hasData ? `
        <div class="rt-wk-rows">
          <div class="rt-wk-row"><span class="rt-wk-l">日均有效时长</span><div class="rt-wk-r"><b>${esc(st.fmtShort(wc.cur.avgMs))}</b>${fmtDeltaChip(wc.avgDiffMs, false)}<small class="rt-wk-prev">${wc.prevHasData ? `前 ${esc(st.fmtShort(wc.prev.avgMs))}` : '前周无数据'}</small></div></div>
          <div class="rt-wk-row"><span class="rt-wk-l">已结算达标</span><div class="rt-wk-r"><b>${wc.cur.pass}/${wc.cur.rated} 天</b><small class="rt-wk-prev">前周 ${wc.prev.pass}/${wc.prev.rated} 天</small></div></div>
          <div class="rt-wk-row"><span class="rt-wk-l">夜间睡眠时段日均</span><div class="rt-wk-r"><b>${esc(st.fmtShort(wc.cur.nightAvgMs))}</b>${wc.prevHasData ? fmtDeltaChip(wc.nightDiffMs, false) : ''}<small class="rt-wk-prev">${wc.prevHasData ? `前 ${esc(st.fmtShort(wc.prev.nightAvgMs))}` : '前周无数据'}</small></div></div>
        </div>
        ${wc.movers.length ? `<div class="rt-wk-movers" aria-label="日均变化最大的应用"><span class="rt-wk-mv-l">变化最多</span>${wc.movers.map((mv) => `<span class="rt-wk-mv" title="日均使用变化">${esc(st.appLabel(mv.pkg, m.meta.labels))}<b data-tone="${mv.deltaMs <= 0 ? 'ok' : 'warn'}">${mv.deltaMs > 0 ? '+' : '−'}${esc(st.fmtShort(Math.abs(mv.deltaMs)))}</b></span>`).join('')}</div>` : (wc.appCompareReady ? '<div class="rt-wk-flatline">各应用日均变化均小于 5 分钟</div>' : `<div class="rt-wk-more-act"><button type="button" class="mini" data-rt-sync-30="1" ${busy ? 'disabled' : ''}>${ic('updates')}<span>同步近 30 天明细以对比 App 涨跌</span></button></div>`)}
      ` : `<div class="rt-quiet">有记录后自动生成本周与前一周的对比小结。</div>`}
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
                <option value="off" ${s.calibMode === 'off' ? 'selected' : ''}>关闭智能偏移（对照日仍按小米值）</option>
              </select></label>
              <label class="rt-field"><span>小米数值对照哪个口径</span><select data-rt-set="anchorBasis">
                <option value="screenOn" ${s.anchorBasis === 'screenOn' ? 'selected' : ''}>物理亮屏（推荐对照小米）</option>
                <option value="effective" ${s.anchorBasis === 'effective' ? 'selected' : ''}>有效使用</option>
              </select></label>
              <label class="rt-field"><span>固定偏移（分钟，正加负减）</span><input type="number" min="-480" max="480" step="5" value="${s.manualOffsetMin}" data-rt-set="manualOffsetMin" inputmode="numeric"></label>
              <div class="rt-field"><span>当前自动偏移估算</span><div class="rt-readonly">${m.autoOffset && m.autoOffset.pairs ? `${esc(st.fmtSignedMin(m.autoOffset.offsetMs))}（${m.autoOffset.pairs} 天对照中位数）` : '还没有对照样本（录入 1 天以上小米时长即可）'}</div></div>
            </div>
            <p class="rt-note">智能锚点偏移：在你同时有系统事件又填了小米时长的日期，计算「小米 − 原始」差值并取近 10 天中位数（量化到 5 分钟）。有锚点或有系统日汇总的当天直接按小米值，其余日期才按中位数扣减——正好抵消固定多算一两个小时的情况。</p>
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
      <div class="rt-card-h"><div><h3>备份与恢复</h3></div></div>
      <div class="rt-acts">
        <button class="mini" type="button" data-rt-export>${ic('download')}<span>导出 JSON</span></button>
        <button class="mini" type="button" data-rt-restore>${ic('upload')}<span>恢复备份</span></button>
        <button class="mini danger" type="button" data-rt-clear>${ic('warn')}<span>清空本页数据</span></button>
      </div>
    </section>`

    const netMod = (typeof window !== 'undefined' && window.HL && window.HL.netStats) || null
    const netHtml = netMod && typeof netMod.netCardsHtml === 'function' ? netMod.netCardsHtml(opts && opts.netModel, { ic }) : ''

    return `<div class="rt-page" id="rt-root">${srcBar}${hero}${checkCard}${poolCard}<div class="rt-duo">${trendCard}${appsCard}</div>${netHtml}<div class="rt-duo">${heatCard}${sleepCard}</div>${weekCard}${goalCard}${settingsCard}${backupCard}<input type="file" id="rt-file-input" accept=".txt,.log,.csv,.json,text/plain,text/csv,application/json" hidden><input type="file" id="rt-backup-input" accept=".json,application/json" hidden></div>`
  }

  /** 作息与睡前节律口径说明（i 抽屉） */
  function sleepGuideHtml(settings) {
    const s = settings || {}
    return `<div class="rt-form">
      <div class="rt-form-grp"><h4>四项指标怎么算</h4><ul class="rt-why-list">
        <li>只统计带「事件时间线」的天（整段录入的小米日汇总没有时段分布，不混进均值把数据摊薄）。</li>
        <li><b>睡眠时段日均</b>：你在「${esc(s.sleepStart || '23:30')}–${esc(s.sleepEnd || '07:00')}」睡眠窗口内的屏幕使用日均值。</li>
        <li><b>睡前 1 小时日均</b>：睡眠开始之前 60 分钟内（如 22:30–23:30）的真实前台使用均值，衡量入睡前刷机程度。</li>
        <li><b>夜间超量天数</b>：睡眠时段使用超过你设定上限（当前 ${s.sleepLimitMin || 30} 分钟）的天数。</li>
      </ul></div>
      <div class="rt-form-grp"><h4>想改睡眠窗口</h4><p class="rt-note">页面最底部「自定义节律、预算与校准」里可调整睡眠开始 / 结束时间与夜间上限。</p></div>
    </div>`
  }

  /** 每周节奏对比口径说明（i 抽屉） */
  function weekGuideHtml() {
    return `<div class="rt-form">
      <div class="rt-form-grp"><h4>对比区间与口径</h4><ul class="rt-why-list">
        <li><b>近 7 天</b>包含今天（今天还在进行中），时长均值只按有数据的天计算，未记录的日子不当作 0 摊低均值。</li>
        <li><b>已结算达标</b>只统计今天之前已经过去且有数据的天，今天不提前计达标。</li>
        <li><b>变化最多</b>对比各 App 在两周内有明细天的日均使用差值（两周都至少有 2 天明细才计算），取绝对增减最大的 3 个；若前一周只有总时长汇总、缺 App 明细，下方会给出一键「同步近 30 天明细」按钮。</li>
        <li>颜色含义：绿色＝变好（用时/夜间减少），暖色＝变差（用时/夜间增加）。</li>
      </ul></div>
    </div>`
  }

  /** 数据同步与口径说明（原数据源卡的长解释统一收进 i 抽屉，主页面不再平铺小字） */
  function srcGuideHtml(m, opts) {
    const st = stEngine()
    const ic = (opts && typeof opts.ic === 'function') ? opts.ic : () => ''
    const model = m || {}
    const meta = model.meta || {}
    const perm = model.perm || {}
    const s = st.mergeSettings(model.settings || {})
    const offMs = s.anchorBasis === 'effective' ? 0 : 0
    const ao = st.computeAutoOffset(model.days || {}, model.anchors || {}, s, { maxPairs: 10 })
    void offMs
    const calOn = s.calibMode !== 'off'
    const lastAt = meta.lastIngestAt ? new Date(meta.lastIngestAt).toLocaleString('zh-CN', { hour12: false }) : '尚未同步'
    const autoNote = model.nativeAvailable
      ? (perm.granted
          ? `<p class="rt-note">已开启自动同步：进入本页或切回前台超 3 分钟自动刷新近 7 天事件与近 30 天系统日汇总。最近同步：${esc(lastAt)}。</p>`
          : `<p class="rt-note">尚未获得「使用情况访问权限」。开启后本页自动读取系统屏幕时长，无需每天手动填数。</p>`)
      : `<p class="rt-note">当前是浏览器预览环境，网页沙箱不能直接读取整机统计；安装 APK 并开启权限后自动读取。</p>`
    return `<div class="rt-day-detail rt-src-guide">
      ${autoNote}
      <div class="rt-acts">
        ${perm.supported ? `<button type="button" class="mini primary" data-rt-perm>${ic('lock')}<span>${perm.granted ? '重新检查权限' : '去开启使用情况访问'}</span></button>` : ''}
        ${perm.granted ? `<button type="button" class="mini" data-rt-open-xiaomi>${ic('clock')}<span>打开小米屏幕时间</span></button>` : ''}
        <button type="button" class="mini" data-rt-pick-file>${ic('upload')}<span>导入 ADB / CSV</span></button>
      </div>
      <div class="rt-form-grp">
        <h4>校准口径</h4>
        <p class="rt-note">当前模式：<b>${calOn ? (s.calibMode === 'manual-offset' ? '固定偏移 ' + s.manualOffsetMin + ' 分' : '智能锚点偏移') : '关闭智能偏移（看原始值）'}</b> · 近期对照偏移 <b>${ao.pairs ? esc(st.fmtSignedMin(ao.offsetMs)) : '—'}</b>${ao.pairs ? `（${ao.pairs} 个完整样本日）` : ''}。</p>
        <p class="rt-note">只采纳覆盖窗口 ≥5 小时的事件明细日计算中位偏移（粗日汇总与碎片日不参与）；负向偏移最多下调当天原始值的 45%，避免清晨短时长被减成 0。直接录入小米时长的当天始终精确按锚点值计算。</p>
        <div class="rt-acts">
          <button type="button" class="mini" data-rt-toggle-calib="1">${ic('refresh')}<span>${calOn ? '关闭智能偏移' : '开启智能偏移'}</span></button>
          <button type="button" class="mini" data-rt-open-anchor>${ic('clock')}<span>填小米时长对照</span></button>
        </div>
      </div>
      <div class="rt-form-grp">
        <h4>关于「小米健康时长」与 1～2 小时偏差</h4>
        <p class="rt-note">小米「屏幕使用时间」不开放内部数据库接口，本页用同源系统 UsageStats 读取：能拿到系统按日汇总（INTERVAL_DAILY）的日子一律以它为准，事件时间线只用来画分布和排行；只有系统日汇总缺失的日子才退回事件推算 / 锚点校准。</p>
        <p class="rt-note">物理亮屏常比有效使用多 1～2 小时，主要来自锁屏通知亮屏、解锁前停留、分屏多 Activity 重复计时，以及电池页「充满电以来」口径差异。想与小米页面数字对齐可点上方「填小米时长对照」。</p>
      </div>
      <details class="rt-details">
        <summary>电脑 ADB 兜底导入</summary>
        <p class="rt-note">手机开 USB 调试连电脑执行，把 <code>usage.txt</code> 传回手机点上方「导入」即可（也支持 <code>日期,分钟数</code> CSV）：</p>
        <pre class="rt-code">adb shell dumpsys usagestats &gt; usage.txt</pre>
      </details>
    </div>`
  }

  function goalGuideHtml(settings) {
    const st = stEngine()
    const s = st.mergeSettings(settings || {})
    return `<div class="rt-day-detail">
      <div class="rt-form-grp">
        <h4>静态健康标准（打卡口径）</h4>
        <p class="rt-note">当日统计时长 ≤ 平日 <b>${s.budgetWeekdayMin}</b> 分 / 周末 <b>${s.budgetWeekendMin}</b> 分${s.enableSleepRule ? `，且睡眠时段使用 ≤ ${s.sleepLimitMin} 分` : ''}${s.enableUnlockRule ? `，且解锁 ≤ ${s.maxUnlocks} 次` : ''} 即达标。</p>
        <p class="rt-note">过去的日子按标准自动判定绿对号或红叉；<b>今天未结束只显示「进行中」圆点</b>，不提前盖章，明天自动结算。月打卡率只统计已结算且有数据的天数，无数据灰格不计入分母。</p>
        <p class="rt-note">绿对号与低洼积水生态（动态日均可用）是两套独立口径：生态蓄水池看余量结转，健康打卡只看当天固定标准，互不结转污染。</p>
      </div>
      <div class="rt-form-grp">
        <h4>每月总目标</h4>
        <p class="rt-note">统计当月 1 号到今天累计屏幕时长，给出月度剩余额度与剩余天数日均可用，只管月度节奏，不直接改每日绿对号。</p>
      </div>
    </div>`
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
    if (v.sysMs) rows.push(`系统日汇总（小米同源，以此为准） <b>${esc(st.fmtDuration(v.sysMs))}</b>`)
    const apps = (v.apps || []).slice(0, 6).map((a) => `<li class="rt-mini-app"><span>${esc(st.appLabel(a.pkg))}</span><b>${esc(st.fmtShort(a.ms))}</b></li>`).join('')
    const onlyAnchorNote = anchorMin != null && v.screenOnMs <= 0 ? '<p class="rt-note">本日录入的是小米时长锚点（未同步系统事件明细），已按锚点时长参与打卡与蓄水池结算。</p>' : ''
    return `<div class="rt-day-detail" data-date="${esc(dateKey)}">
      <div class="rt-day-status">${status.provisional && status.source !== 'manual' ? '<b>今天进行中 · 明日自动结算</b>' : status.pass ? '<b class="ok">✓ 这天达标</b>' : v.hasData ? '<b data-tone="warn">这天超出当前节律</b>' : '<span>这天还没有记录</span>'}</div>
      <p class="rt-note">${esc(status.tip || '')}</p>
      <div class="rt-day-kpis">${rows.map((r) => `<span>${r}</span>`).join('')}</div>
      ${anchorMin != null ? `<p class="rt-note">小米锚点：<b>${esc(st.fmtDuration(anchorMin * MIN))}</b></p>` : ''}
      ${onlyAnchorNote}
      ${apps ? `<h4 class="rt-sub-h">应用明细（校准后分布）</h4><ul class="rt-mini-apps">${apps}</ul>` : ''}
      <div class="rt-acts">
        <button type="button" class="mini primary" data-rt-day-checkin data-date="${esc(dateKey)}" data-do="${status.source === 'manual' || (status.pass && !status.provisional) ? 'undo' : 'done'}">${status.source === 'manual' ? '撤销手动打卡' : status.provisional ? '为今天手动盖章' : status.pass ? '标记这天未达标' : '为这天补签打卡'}</button>
        <button type="button" class="mini" data-rt-open-anchor data-date="${esc(dateKey)}">修改小米时长锚点</button>
      </div>
    </div>`
  }

  return {
    pluginUsageHtml, buildRhythmModel, rhythmHtml, srcGuideHtml, goalGuideHtml, sleepGuideHtml, weekGuideHtml,
    anchorDrawerHtml, dayDetailHtml, metricLabel, corrSourceLabel,
    applyPoolVisual, poolGuideHtml, poolViewState, rainLevelOf, landStateOf,
  }
})
