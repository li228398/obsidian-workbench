/**
 * net-stats.js — 蜂窝流量健康模块（工作台 1.0 打磨 · 豆包工作）
 *
 * 定位：作为「屏幕健康时长」的轻量补充，只提供两张紧凑卡：
 *   1) 流量日报表（今日蜂窝用量 + 每日预算进度，默认 3 GB/天）；
 *   2) 最近流量趋势图（7 天 / 30 天平滑曲线 + 每日预算参考虚线）。
 * 口径：
 *   - 预算默认按「蜂窝移动数据」（TYPE_MOBILE，含上下行 rx+tx）统计；Wi-Fi 单独留存作辅助参考，不计入套餐预算。
 *   - 换算统一 1024 进制（1 GB = 1024 MB = 1024³ 字节），界面明示 GB。
 *   - 流量超支只影响流量自身显示，绝不写入或改变屏幕健康打卡绿对号/红叉。
 *   - 数据来自系统 NetworkStatsManager（与屏幕时长共用「使用情况访问权限」，无需额外权限弹窗）。
 *
 * UMD：浏览器挂 window.HL.netStats；Node 直接 require 单测。
 */
;(function (root, factory) {
  const api = factory()
  if (typeof module === 'object' && module.exports) module.exports = api
  root.HL = Object.assign(root.HL || {}, { netStats: api })
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict'

  const MB = 1024 * 1024
  const GB = 1024 * MB
  const DAY_MS = 86400000
  const STORAGE_KEY = 'hlb:netstats:v1'
  const KEEP_DAYS = 150

  const DEFAULT_SETTINGS = Object.freeze({
    dailyBudgetBytes: 3 * GB, // 默认每日 3G 预算
    billingDay: 1, // 账单日起算日（1–28 日，默认 1 号 = 自然月）
  })

  const esc = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;')

  const pad2 = (n) => String(n).padStart(2, '0')

  function dayKeyLocal(ms) {
    const d = new Date(ms)
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
  }

  function addDaysKey(key, delta) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(key || ''))
    if (!m) return String(key || '')
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + (Number(delta) || 0))
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
  }

  function clampNum(v, min, max, dflt) {
    const n = Number(v)
    if (!Number.isFinite(n)) return dflt
    return Math.max(min, Math.min(max, n))
  }

  function mergeNetSettings(raw) {
    const base = { dailyBudgetBytes: DEFAULT_SETTINGS.dailyBudgetBytes, billingDay: 1 }
    if (raw && typeof raw === 'object' && raw.dailyBudgetBytes !== undefined && raw.dailyBudgetBytes !== null) {
      base.dailyBudgetBytes = clampNum(raw.dailyBudgetBytes, 256 * MB, 50 * GB, DEFAULT_SETTINGS.dailyBudgetBytes)
    }
    if (raw && typeof raw === 'object' && raw.billingDay !== undefined && raw.billingDay !== null) {
      base.billingDay = Math.round(clampNum(raw.billingDay, 1, 28, 1))
    }
    return base
  }

  /** 当前账期起始日 YYYY-MM-DD：今天日号 >= billingDay 取本月 billingDay，否则取上月 billingDay（支持跨年） */
  function billingPeriodStart(todayKey, billingDay) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(todayKey || ''))
    if (!m) return ''
    const bd = Math.round(clampNum(billingDay, 1, 28, 1))
    let y = Number(m[1]), mo = Number(m[2]) // 1-12
    if (Number(m[3]) < bd) {
      mo -= 1
      if (mo < 1) { mo = 12; y -= 1 }
    }
    return `${y}-${pad2(mo)}-${pad2(bd)}`
  }

  function fmtBytes(bytes) {
    const b = Math.max(0, Number(bytes) || 0)
    if (b < 0.5 * MB) return b > 0 ? '<1 MB' : '0 MB'
    if (b < GB) {
      const mb = b / MB
      return (mb < 10 ? mb.toFixed(1).replace(/\.0$/, '') : String(Math.round(mb))) + ' MB'
    }
    const g = b / GB
    const txt = g < 10 ? g.toFixed(2).replace(/0$/, '').replace(/\.00$/, '') : (g < 100 ? g.toFixed(1) : String(Math.round(g)))
    return txt + ' GB'
  }

  function cleanDays(obj) {
    const out = {}
    if (!obj || typeof obj !== 'object') return out
    Object.keys(obj).forEach((k) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(k)) return
      const v = Number(obj[k])
      if (Number.isFinite(v) && v >= 0) out[k] = Math.round(v)
    })
    return out
  }

  function createNetStore(storage) {
    let store = storage || (typeof localStorage !== 'undefined' ? localStorage : null)
    let mem = null
    const load = () => {
      if (mem) return mem
      let o = null
      try { o = store ? JSON.parse(store.getItem(STORAGE_KEY) || 'null') : null } catch (e) { o = null }
      mem = {
        settings: mergeNetSettings(o && o.settings),
        days: cleanDays(o && o.days),
        wifiDays: cleanDays(o && o.wifiDays),
        updatedAt: Number(o && o.updatedAt) || 0,
        lastSource: String((o && o.lastSource) || ''),
      }
      return mem
    }
    const save = () => {
      if (!store) return false
      try { store.setItem(STORAGE_KEY, JSON.stringify(mem)); return true } catch (e) { return false }
    }
    const prune = () => {
      for (const field of ['days', 'wifiDays']) {
        const keys = Object.keys(mem[field]).sort()
        if (keys.length > KEEP_DAYS) keys.slice(0, keys.length - KEEP_DAYS).forEach((k) => { delete mem[field][k] })
      }
    }
    return {
      KEY: STORAGE_KEY,
      settings() { return load().settings },
      days() { return load().days },
      wifiDays() { return load().wifiDays },
      meta() { const m = load(); return { updatedAt: m.updatedAt, lastSource: m.lastSource } },
      saveSettings(patch) {
        load()
        mem.settings = mergeNetSettings(Object.assign({}, mem.settings, patch || {}))
        save()
        return mem.settings
      },
      /** 单调递增合并每日累计字节：系统当日累计在一天内只增不减，防止午夜异常读数把已有用量抹小 */
      ingest(daysObj, wifiObj, nowMs) {
        load()
        const d = cleanDays(daysObj)
        const w = cleanDays(wifiObj)
        let touched = 0
        Object.keys(d).forEach((k) => {
          const prev = mem.days[k] || 0
          const next = Math.max(prev, d[k])
          if (next !== prev || !mem.days[k]) { mem.days[k] = next; touched++ }
          else if (d[k] !== prev) touched++
        })
        Object.keys(w).forEach((k) => { mem.wifiDays[k] = Math.max(mem.wifiDays[k] || 0, w[k]) })
        prune()
        mem.updatedAt = nowMs || Date.now()
        mem.lastSource = 'native'
        save()
        return { count: Object.keys(d).length, touched, updatedAt: mem.updatedAt }
      },
      exportText() {
        load()
        return JSON.stringify({ app: 'hlb-netstats', version: 1, exportedAt: Date.now(), data: mem })
      },
      importText(text, mode) {
        load()
        const o = typeof text === 'string' ? JSON.parse(text) : text
        const src = (o && o.data && typeof o.data === 'object') ? o.data : o
        if (!src || typeof src !== 'object') throw new Error('不是有效的流量备份')
        const incomingD = cleanDays(src.days)
        const incomingW = cleanDays(src.wifiDays)
        if (mode === 'replace') { mem.days = {}; mem.wifiDays = {} }
        Object.keys(incomingD).forEach((k) => { mem.days[k] = Math.max(mem.days[k] || 0, incomingD[k]) })
        Object.keys(incomingW).forEach((k) => { mem.wifiDays[k] = Math.max(mem.wifiDays[k] || 0, incomingW[k]) })
        if (src.settings) mem.settings = mergeNetSettings(Object.assign({}, mem.settings, mode === 'replace' ? src.settings : {}))
        prune()
        save()
        return { count: Object.keys(mem.days).length }
      },
    }
  }

  function buildNetModel(input) {
    const o = input || {}
    const settings = mergeNetSettings(o.settings)
    const days = cleanDays(o.days)
    const wifiDays = cleanDays(o.wifiDays)
    const nowMs = Number(o.nowMs) || Date.now()
    const todayKey = /^\d{4}-\d{2}-\d{2}$/.test(String(o.todayKey || '')) ? o.todayKey : dayKeyLocal(nowMs)
    const budget = settings.dailyBudgetBytes
    const todayBytes = days[todayKey] || 0
    const wifiTodayBytes = wifiDays[todayKey] || 0

    const rangeDays = Number(o.rangeDays) === 30 ? 30 : 7
    const points = []
    for (let i = rangeDays - 1; i >= 0; i--) {
      const k = addDaysKey(todayKey, -i)
      const bytes = days[k] || 0
      points.push({
        key: k, label: k.slice(5), bytes,
        over: bytes > budget, hasData: bytes > 0,
      })
    }
    const last7 = []
    for (let i = 6; i >= 0; i--) last7.push(days[addDaysKey(todayKey, -i)] || 0)
    const weekSum = last7.reduce((a, b) => a + b, 0)
    const weekOverDays = last7.filter((v) => v > budget).length
    let monthBytes = 0, monthOverDays = 0, daysWithData = 0
    const periodStart = billingPeriodStart(todayKey, settings.billingDay)
    for (const k of Object.keys(days)) {
      if (k > todayKey) continue
      if (k >= periodStart && k <= todayKey) {
        monthBytes += days[k]
        if (days[k] > budget) monthOverDays++
      }
      if (days[k] > 0) daysWithData++
    }
    const rSum = points.reduce((a, p) => a + p.bytes, 0)
    const rMax = points.reduce((m, p) => Math.max(m, p.bytes), 0)
    return {
      settings, todayKey, budgetBytes: budget,
      todayBytes, wifiTodayBytes,
      remainBytes: budget - todayBytes,
      ratio: budget > 0 ? todayBytes / budget : 0,
      isOver: todayBytes > budget,
      avg7Bytes: Math.round(weekSum / 7), weekOverDays,
      monthBytes, monthOverDays, daysWithData, billingDay: settings.billingDay, periodStart,
      hasData: daysWithData > 0 || todayBytes > 0,
      rangeDays, points,
      rangeSum: rSum, rangeAvg: Math.round(rSum / points.length), rangeMax: rMax,
      perm: o.perm || { checked: false, supported: false, granted: false },
      nativeAvailable: !!o.nativeAvailable,
      updatedAt: Number(o.updatedAt) || 0,
    }
  }

  function smoothPath(pts) {
    if (!pts.length) return ''
    if (pts.length === 1) return `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`
    let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[i - 1] || pts[i]
      const p1 = pts[i]
      const p2 = pts[i + 1]
      const p3 = pts[i + 2] || p2
      const t = 0.18
      const c1x = p1.x + (p2.x - p0.x) * t
      const c1y = p1.y + (p2.y - p0.y) * t
      const c2x = p2.x - (p3.x - p1.x) * t
      const c2y = p2.y - (p3.y - p1.y) * t
      d += ` C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`
    }
    return d
  }

  function trendSvg(model) {
    const W = 640, H = 156, left = 44, right = 14, top = 20, bottom = 28
    const plotW = W - left - right, plotH = H - top - bottom
    const budget = model.budgetBytes || 1
    // 上限留出余量，至少容纳预算线的 1.25 倍，避免曲线贴顶或预算线消失
    const maxV = Math.max(model.rangeMax * 1.18, budget * 1.25, 0.5 * GB)
    const xAt = (i) => left + (model.points.length <= 1 ? plotW / 2 : (i / (model.points.length - 1)) * plotW)
    const yAt = (v) => top + plotH - Math.min(1, Math.max(0, v / maxV)) * plotH
    const pts = model.points.map((p, i) => ({ x: xAt(i), y: yAt(p.bytes) }))
    const line = smoothPath(pts)
    const area = pts.length ? `${line} L ${pts[pts.length - 1].x.toFixed(1)} ${(top + plotH).toFixed(1)} L ${pts[0].x.toFixed(1)} ${(top + plotH).toFixed(1)} Z` : ''
    const yb = yAt(budget)
    const ticks = [0, 0.5, 1].map((r) => {
      const y = (top + plotH * (1 - r)).toFixed(1)
      return `<line class="ns-grid" x1="${left}" y1="${y}" x2="${W - right}" y2="${y}"/>`
    })
    const step = model.rangeDays === 30 ? 5 : 1
    const labels = model.points.map((p, i) => {
      const isEdge = i === 0 || i === model.points.length - 1
      if (!isEdge && i % step !== 0) return ''
      const anchor = i === 0 ? 'start' : (i === model.points.length - 1 ? 'end' : 'middle')
      const txt = model.rangeDays === 30 ? String(Number(p.key.slice(8))) + '日' : p.key.slice(5).replace('-', '/')
      return `<text class="ns-xlab" x="${xAt(i).toFixed(1)}" y="${H - 8}" text-anchor="${anchor}">${esc(txt)}</text>`
    }).join('')
    const dots = pts.map((pt, i) => {
      if (model.rangeDays === 30 && i !== pts.length - 1) return `<circle class="ns-hit" cx="${pt.x.toFixed(1)}" cy="${pt.y.toFixed(1)}" r="10"><title>${esc(model.points[i].key)} · ${esc(fmtBytes(model.points[i].bytes))}${model.points[i].over ? '（超预算）' : ''}</title></circle>`
      return `<circle class="ns-dot${model.points[i].over ? ' over' : ''}" cx="${pt.x.toFixed(1)}" cy="${pt.y.toFixed(1)}" r="3.2"><title>${esc(model.points[i].key)} · ${esc(fmtBytes(model.points[i].bytes))}</title></circle><circle class="ns-hit" cx="${pt.x.toFixed(1)}" cy="${pt.y.toFixed(1)}" r="12"><title>${esc(model.points[i].key)} · ${esc(fmtBytes(model.points[i].bytes))}${model.points[i].over ? '（超预算）' : ''}</title></circle>`
    }).join('')
    return `<svg class="ns-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="最近 ${model.rangeDays} 天蜂窝流量趋势">
      <defs><linearGradient id="nsAreaGrad" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" class="ns-grad-top"/><stop offset="100%" class="ns-grad-bot"/></linearGradient></defs>
      ${ticks.join('')}
      <line class="ns-budget-line" x1="${left}" y1="${yb.toFixed(1)}" x2="${W - right}" y2="${yb.toFixed(1)}"/>
      <text class="ns-budget-lab" x="${W - right}" y="${Math.max(11, yb - 5).toFixed(1)}" text-anchor="end">预算 ${esc(fmtBytes(budget))}/天</text>
      <path class="ns-area" d="${area}"/>
      <path class="ns-line" d="${line}"/>
      ${dots}
      ${labels}
    </svg>`
  }

  function netGuideHtml(model) {
    const m = model || {}
    return `<div class="rt-day-detail ns-guide">
      <p class="rt-note"><b>流量预算口径</b>：默认按「蜂窝移动数据」的下载+上传总量计入每日预算（默认 3 GB/天，按 1024 进制，1 GB = 1024 MB）。Wi-Fi 流量单独统计在卡片辅助项里，不占用套餐预算。</p>
      <p class="rt-note"><b>数据从哪来</b>：APK 通过系统 NetworkStatsManager 读取自然日流量，与屏幕时长共用同一个「使用情况访问权限」，不需要另外开权限。读不到时请先确认权限已开启，再点同步。</p>
      <p class="rt-note"><b>与屏幕打卡分开</b>：流量超支只在流量卡片上变色提示，不会影响屏幕健康的绿对号 / 红叉打卡，也不改动低洼积水生态。</p>
      <p class="rt-note"><b>账单日与本期累计</b>：默认每月 1 号起算（即自然月）。若套餐每月在其它日期重置流量，可在「流量日报」卡底部修改账单日（1–28 号），「本月累计」会自动切换为自本期账单日以来的累计用量；每日 3 GB 预算线不受账单日影响。</p>
      <div class="rt-acts">
        <button type="button" class="mini" data-net-open-sys="1">查看系统流量详情</button>
        <button type="button" class="mini" data-close="1">知道了</button>
      </div>
      <p class="rt-note">同步更新时间：${m.updatedAt ? esc(new Date(m.updatedAt).toLocaleString('zh-CN', { hour12: false })) : '尚未同步'}</p>
    </div>`
  }

  function netCardsHtml(model, opts) {
    const m = model || buildNetModel({})
    const o = opts || {}
    const ic = typeof o.ic === 'function' ? o.ic : (() => '')
    const pct = Math.min(100, Math.round(m.ratio * 100))
    const barPct = Math.min(100, Math.max(2, pct))
    const infoBtn = `<button type="button" class="ns-info-btn" data-net-help="1" title="流量统计口径说明" aria-label="流量统计口径说明">${ic('info') || 'i'}</button>`

    // 未授权 / 非原生环境且无本地数据时显示克制空态；已有缓存数据时即使离开原生壳也能回看图表
    const hasCachedNet = Array.isArray(m.points) && m.points.some((p) => p && p.bytes > 0)
    let reportBody = ''
    let trendBody = ''
    if (!m.nativeAvailable && !hasCachedNet) {
      const emptyInner = `<div class="ns-empty-state">
        <p class="ns-empty-t">需在 APK 原生壳内读取系统流量</p>
        <p class="ns-empty-s">浏览器预览不开放系统流量接口</p>
      </div>`
      reportBody = `<div class="ns-head-num"><b>${esc(fmtBytes(m.budgetBytes))}</b><span>每日默认预算</span></div>${emptyInner}`
      trendBody = emptyInner
    } else if (m.nativeAvailable && !m.perm.granted && !hasCachedNet) {
      reportBody = `<div class="ns-head-num"><b>${esc(fmtBytes(m.budgetBytes))}</b><span>每日预算 · 待授权</span></div>
        <div class="ns-empty-state"><p class="ns-empty-s">授权使用情况访问后自动读取</p>
        <div class="rt-acts"><button type="button" class="mini primary" data-rt-perm="1">开启权限</button></div></div>`
      trendBody = `<div class="ns-empty-state"><p class="ns-empty-s">开启权限并同步后展示 7 / 30 天趋势</p></div>`
    } else {
      const remainTxt = m.isOver ? `超出 ${esc(fmtBytes(Math.abs(m.remainBytes)))}` : `剩余 ${esc(fmtBytes(m.remainBytes))}`
      reportBody = `
        <div class="ns-head-num"><b class="${m.isOver ? 'over' : ''}" data-net-today>${esc(fmtBytes(m.todayBytes))}</b><span>今日蜂窝流量 · 预算 ${esc(fmtBytes(m.budgetBytes))}</span></div>
        <div class="ns-bar" data-on="${m.isOver ? '1' : '0'}"><i style="width:${barPct}%"></i></div>
        <div class="ns-bar-meta"><span>${remainTxt}</span><span>${Math.round(m.ratio * 100)}%</span></div>
        <div class="ns-kpis">
          <div class="ns-kpi"><span>近 7 天日均</span><b>${esc(fmtBytes(m.avg7Bytes))}</b></div>
          <div class="ns-kpi"><span>7 天超支</span><b class="${m.weekOverDays > 0 ? 'warn' : ''}">${m.weekOverDays} 天</b></div>
          <div class="ns-kpi"><span>${m.billingDay > 1 ? '本期累计（' + m.billingDay + '日起）' : '本月累计'}</span><b>${esc(fmtBytes(m.monthBytes))}</b></div>
        </div>
        ${m.wifiTodayBytes > 0 ? `<div class="ns-wifi-line">今日 Wi-Fi 辅助参考：${esc(fmtBytes(m.wifiTodayBytes))}（不计入套餐预算）</div>` : ''}
      `
      trendBody = `
        <div class="ns-trend-sum"><b>${esc(fmtBytes(m.rangeSum))}</b><span>${m.rangeDays} 天累计 · 日均 ${esc(fmtBytes(m.rangeAvg))}</span></div>
        ${m.hasData ? trendSvg(m) : `<div class="ns-empty-state"><p class="ns-empty-s">暂无流量记录，点上方「立即同步」拉取</p></div>`}
      `
    }

    const presets = [1, 2, 3, 5].map((g) => `<button type="button" class="ns-b-chip${m.budgetBytes === g * GB ? ' on' : ''}" data-net-budget="${g}" aria-pressed="${m.budgetBytes === g * GB ? 'true' : 'false'}">${g}G</button>`).join('')
    const seg = [7, 30].map((d) => `<button type="button" class="${m.rangeDays === d ? 'on' : ''}" data-net-range="${d}" aria-pressed="${m.rangeDays === d ? 'true' : 'false'}">${d}天</button>`).join('')

    return `<div class="rt-duo ns-duo" data-net-cards="1">
      <section class="rt-card ns-card ns-report" aria-label="流量日报表">
        <div class="rt-card-h ns-h"><div><h3>流量日报</h3><p>蜂窝流量 · 每日预算</p></div><div class="ns-h-r">${infoBtn}</div></div>
        ${reportBody}
        <div class="ns-budget-row"><span class="ns-b-label">日预算</span><div class="ns-b-seg" role="group" aria-label="流量每日预算">${presets}</div></div>
        <div class="ns-budget-row ns-billing-row"><span class="ns-b-label">账单日</span><label class="ns-b-day-label"><select class="ns-b-day" data-net-billing="1" aria-label="流量账单日起算日">${Array.from({ length: 28 }, (_, i) => i + 1).map((d) => `<option value="${d}"${(m.billingDay || 1) === d ? ' selected' : ''}>${d}</option>`).join('')}</select><span>号起算</span></label></div>
      </section>
      <section class="rt-card ns-card ns-trend" aria-label="最近流量趋势图">
        <div class="rt-card-h ns-h"><div><h3>流量趋势</h3><p>最近 ${m.rangeDays} 天 · 含预算线</p></div><div class="ns-h-r"><div class="ns-seg" role="group" aria-label="流量趋势天数">${seg}</div>${infoBtn}</div></div>
        ${trendBody}
      </section>
    </div>`
  }

  return {
    GB, MB, DAY_MS, STORAGE_KEY, DEFAULT_SETTINGS,
    mergeNetSettings, fmtBytes, dayKeyLocal, addDaysKey, billingPeriodStart,
    createNetStore, buildNetModel, netCardsHtml, netGuideHtml, trendSvg,
  }
})
