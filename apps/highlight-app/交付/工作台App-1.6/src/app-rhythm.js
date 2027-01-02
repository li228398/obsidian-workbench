/**
 * app-rhythm.js —— 「插件使用概况」与「屏幕节律」页面的 App 侧胶水层（P1 拆分自 app.js，2027-01-02）
 * 只负责页面渲染、抽屉与事件绑定；纯视图模型/算法在 usage-pages.js / screentime.js / rhythm-store.js / net-stats.js。
 * 由 app.js 通过 window.HL.appRhythm.create(ctx) 注入 S / ic / esc / DOM 与导航助手，避免依赖 app.js 内部闭包。
 */
;(function () {
  'use strict'
  const HL = (window.HL = window.HL || {})
  HL.appRhythm = {
    create(ctx) {
      const { S, ic, esc, $, main, parseHash, go, toast, openDrawer, closeDrawer, refresh, downloadText } = ctx
      const setPageSub = typeof ctx.setPageSub === 'function' ? ctx.setPageSub : null


  const puUi = { temp: 'all' }
  const rtUi = {
    settingsOpen: false, adbOpen: false, poolDetailsOpen: false, folds: {}, busySync: false, todayTouchedAt: 0,
    monthKey: null, currentViewMonth: null, poolSettle: null, poolSimMin: 0, poolMode: 'live', poolVessel: null,
    perm: { checked: false, checking: false, supported: false, granted: false, xiaomi: false },
    visBound: false, fabDocBound: false, netRangeDays: 7, rangeDays: 14, lastAutoSyncAt: 0,
  }
  let rtStoreInst = null

  function upPages() { return (window.HL && window.HL.usagePages) || null }
  function stEng() { return (window.HL && window.HL.screentime) || null }
  function getRtStore() {
    if (rtStoreInst) return rtStoreInst
    const mod = (window.HL && window.HL.rhythmStore) || null
    if (!mod) return null
    try { rtStoreInst = mod.createStore() } catch (e) { rtStoreInst = null }
    return rtStoreInst
  }
  function onRhythmRoute() {
    const r = parseHash()
    return r.kind === 'tab' && r.tab === 'rhythm'
  }
  function subTitle(text) {
    const el = $('mh-sub')
    if (el) el.textContent = text
    if (typeof setPageSub === 'function') { try { setPageSub(text) } catch (e) { /* 忽略 */ } }
  }

  function renderPluginUsagePage() {
    const up = upPages()
    const host = main()
    if (!up) { host.innerHTML = '<div class="empty-box">插件使用页组件未加载</div>'; return }
    const libUsage = (S.snap && S.snap.library && S.snap.library.pluginUsage) || null
    const genAt = (S.snap && S.snap.meta && (S.snap.meta.generatedAt || S.snap.meta.createdAt)) || 0
    host.innerHTML = up.pluginUsageHtml({ ic, libUsage, tempFilter: puUi.temp, snapshotGeneratedAt: genAt })
    subTitle(libUsage ? `插件使用 · 今日 ${Math.round((libUsage.todaySec || 0) / 60)} 分` : '插件使用概况 · 待导出镜像')
    host.querySelectorAll('[data-pu-temp]').forEach((b) => {
      b.onclick = () => { puUi.temp = b.getAttribute('data-pu-temp') || 'all'; renderPluginUsagePage() }
    })
    host.querySelectorAll('[data-pu-refresh]').forEach((b) => {
      b.onclick = async () => {
        b.disabled = true
        try { await refresh() } catch (e) { toast('刷新失败：' + (e && e.message ? e.message : e)) }
        if (parseHash().tab === 'plugin-usage') renderPluginUsagePage()
      }
    })
    host.querySelectorAll('[data-pu-go-data]').forEach((b) => { b.onclick = () => go('#/data') })
  }

  async function rtPermCheck(force) {
    if (rtUi.perm.checking || (rtUi.perm.checked && !force)) return
    const U = window.HLBUsage
    if (!U || typeof U.permission !== 'function') {
      rtUi.perm = { checked: true, checking: false, supported: false, granted: false, xiaomi: false }
      return
    }
    rtUi.perm.checking = true
    try {
      const r = await U.permission()
      rtUi.perm = {
        checked: true, checking: false,
        supported: !!(r && r.supported), granted: !!(r && r.granted),
        xiaomi: !!(r && r.xiaomi), manufacturer: (r && r.manufacturer) || '',
      }
    } catch (e) {
      rtUi.perm = { checked: true, checking: false, supported: false, granted: false, xiaomi: false }
    }
  }

  function rtViewForDate(dateKey) {
    const rs = getRtStore(), st = stEng()
    if (!rs || !st) return null
    const settings = rs.settings()
    const anchors = rs.anchors()
    const meta = rs.meta()
    const autoOff = st.computeAutoOffset(rs.days(), anchors, settings, { maxPairs: 10 })
    const v = st.calibratedView(rs.days()[dateKey], anchors[dateKey], settings, autoOff, dateKey)
    // 把 labels 挂进 meta 让 dayDetailHtml 内的 st.appLabel 能读到中文名（引擎内 appLabel 默认查内置表）
    if (meta.labels) Object.keys(meta.labels).forEach((p) => { st.BUILTIN_APP_LABELS[p] = st.BUILTIN_APP_LABELS[p] || meta.labels[p] })
    return { v, status: st.dayCheckInStatus(v, settings, dateKey === st.dayKeyOf(Date.now()), rs.checkins()[dateKey]), anchorMin: anchors[dateKey] != null ? anchors[dateKey] : null }
  }

  function rtOpenAnchor(dateKey) {
    const rs = getRtStore(), st = stEng(), up = upPages()
    if (!rs || !st || !up) return
    const key = /^\d{4}-\d{2}-\d{2}$/.test(String(dateKey || '')) ? dateKey : st.dayKeyOf(Date.now())
    const anchors = rs.anchors()
    const hasAnchor = anchors[key] != null
    const raw = st.calibratedView(rs.days()[key], null, rs.settings(), null, key)
    const sysTxt = raw.sysMs ? ` · 系统（小米同源）日汇总 ${st.fmtShort(raw.sysMs)}` : ''
    const summary = raw.hasData
      ? `原始物理亮屏 ${st.fmtShort(raw.screenOnMs)} · 有效使用 ${st.fmtShort(raw.effectiveMs)}${sysTxt}` + (hasAnchor ? ` · 当前小米锚点 ${st.fmtShort(anchors[key] * 60000)}` : '')
      : '这一天还没有系统事件汇总，可直接用小米显示数字建立锚点。'
    const prefill = hasAnchor ? anchors[key] : Math.round(raw.screenOnMs / 300000) * 5
    openDrawer(key + ' · 小米时长校准', up.anchorDrawerHtml(key, summary, prefill, hasAnchor))
    const db = $('drawer-body')
    if (!db) return
    const ad = db.querySelector('.rt-adrawer')
    if (!ad) return
    const infoEl = () => {
      const d = $('rt-anc-date')
      return d && d.value
    }
    const getMin = () => {
      const h = Math.max(0, Number(($('rt-anc-h') || {}).value) || 0)
      const m = Math.min(59, Math.max(0, Number(($('rt-anc-m') || {}).value) || 0))
      return Math.round(h) * 60 + Math.round(m)
    }
    ad.querySelectorAll('[data-rt-anchor-chip]').forEach((b) => {
      b.onclick = () => {
        const mm = Number(b.getAttribute('data-rt-anchor-chip')) || 0
        if ($('rt-anc-h')) $('rt-anc-h').value = Math.floor(mm / 60)
        if ($('rt-anc-m')) $('rt-anc-m').value = mm % 60
      }
    })
    if ($('rt-anc-date')) {
      $('rt-anc-date').onchange = () => {
        const nv = infoEl()
        if (nv && nv !== key) rtOpenAnchor(nv)
      }
    }
    ad.querySelectorAll('[data-rt-anchor-save]').forEach((b) => {
      b.onclick = () => {
        const dk = infoEl()
        const total = getMin()
        if (!/^\d{4}-\d{2}-\d{2}$/.test(dk || '') || total < 1 || total > 1440) {
          toast('请填写 1 分钟到 24 小时之间的有效时长（小时 0–23、分钟 0–59）')
          return
        }
        rs.setAnchor(dk, total)
        closeDrawer()
        renderRhythmPage()
        toast(`已把 ${dk} 校准为 ${st.fmtShort(total * 60000)}`)
      }
    })
    ad.querySelectorAll('[data-rt-anchor-clear]').forEach((b) => {
      b.onclick = () => {
        rs.setAnchor(key, null)
        closeDrawer()
        renderRhythmPage()
        toast('已移除该日的小米时长锚点')
      }
    })
  }

  function rtOpenDay(dateKey) {
    const up = upPages()
    const info = rtViewForDate(dateKey)
    if (!up || !info) return
    openDrawer(dateKey + ' · 屏幕节律详情', up.dayDetailHtml(dateKey, info.v, info.status, info.anchorMin))
    const db = $('drawer-body')
    if (!db) return
    if (db) { try { db.scrollTop = 0 } catch (e) { /* 忽略 */ } }
    const box = db.querySelector('.rt-day-detail')
    if (!box) return
    box.querySelectorAll('[data-rt-day-checkin]').forEach((b) => {
      b.onclick = () => {
        const rs = getRtStore()
        if (!rs) return
        const doWhat = b.getAttribute('data-do')
        if (doWhat === 'undo') rs.setManualCheckIn(dateKey, info.status.source === 'manual' ? null : 'skip', Date.now())
        else rs.setManualCheckIn(dateKey, 'done', Date.now())
        closeDrawer()
        renderRhythmPage()
        toast(doWhat === 'undo' ? '已更新这天的打卡状态' : `已为 ${dateKey} 补签打卡`)
      }
    })
    box.querySelectorAll('[data-rt-open-anchor]').forEach((b) => {
      b.onclick = () => rtOpenAnchor(b.getAttribute('data-date') || dateKey)
    })
  }

  let netStoreInst = null
  function getNetStore() {
    if (netStoreInst) return netStoreInst
    const mod = (window.HL && window.HL.netStats) || null
    if (!mod) return null
    try { netStoreInst = mod.createNetStore() } catch (e) { netStoreInst = null }
    return netStoreInst
  }

  async function rtSyncNetworkSilent(now) {
    const U = window.HLBUsage
    if (!U || typeof U.queryNetworkStats !== 'function') return 0
    try {
      const r = await U.queryNetworkStats({ days: 30 })
      if (r && r.granted !== false && r.days) {
        const ns = getNetStore()
        if (ns) { ns.ingest(r.days, r.wifiDays || {}, now || Date.now()); return Object.keys(r.days).length }
      }
    } catch (e) { /* 流量读取异常不阻塞屏幕时长同步 */ }
    return 0
  }

  /**
   * 同步系统数据：
   *  - 事件明细：evDays=7（默认手动/自动）或 30（悬浮菜单「同步近 30 天」）；
   *  - 日汇总补齐：每次同步同时拉近 30 天 queryUsageStats(INTERVAL_DAILY) 补事件留存不到的第 8–30 天；
   *  - 流量：每次同步顺带拉取近 30 天蜂窝流量（NetworkStatsManager，同一权限）。
   */
  async function rtSyncEvents(opts) {
    const o = opts || {}
    const evDays = o.evDays === 30 ? 30 : 7
    const rs = getRtStore(), st = stEng(), U = window.HLBUsage
    if (rtUi.busySync || !rs || !st) return
    if (!U || typeof U.queryRange !== 'function') {
      toast('当前环境没有原生时长桥；请安装最新工作台 APK 或用「导入 ADB / CSV」')
      return
    }
    rtUi.busySync = true
    if (onRhythmRoute()) renderRhythmPage()
    try {
      const now = Date.now()
      const startMs = st.dayStartMs(st.addDaysKey(st.dayKeyOf(now), -(evDays - 1)))
      const res = await U.queryRange({ startMs, endMs: now })
      if (res && res.supported === false) {
        rtUi.perm = { checked: true, checking: false, supported: false, granted: false, xiaomi: false }
        if (!o.silent) toast('当前 APK 壳不支持系统事件读取，请安装最新 APK')
      } else if (res && res.granted === false) {
        rtUi.perm = { checked: true, checking: false, supported: true, granted: false, xiaomi: false }
        if (!o.silent) toast('还没有「使用情况访问」权限，点上方「开启权限」')
      } else {
        const events = (res && res.events) || []
        const r = rs.ingestEvents(events, 'native', (res && res.labels) || {}, now)
        rtUi.perm.checked = true; rtUi.perm.supported = true; rtUi.perm.granted = true
        let dailyCnt = 0
        if (typeof U.queryDailyUsage === 'function' && typeof rs.ingestDailySummary === 'function') {
          try {
            const dr = await U.queryDailyUsage({ days: 30 })
            if (dr && dr.days) dailyCnt = (rs.ingestDailySummary(dr.days, now).filledDays || []).length
          } catch (e) { /* 日汇总补齐失败不影响事件汇总 */ }
        }
        const netDays = await rtSyncNetworkSilent(now)
        rtUi.lastAutoSyncAt = Date.now()
        if (!o.silent) {
          const cnt = (r.addedDates || []).length
          toast(`已同步屏幕 ${cnt} 天${dailyCnt ? `（另补 ${dailyCnt} 天日汇总）` : ''} · 流量 ${netDays ? netDays + ' 天' : '暂无数据'}`)
        }
      }
    } catch (e) {
      if (!o.silent) toast('同步失败：' + (e && e.message ? e.message : e))
    } finally {
      rtUi.busySync = false
      if (onRhythmRoute()) renderRhythmPage()
    }
  }

  /** 自动同步节流：已授权且距上次同步超过 3 分钟时静默拉取（进健康管理页 / 从系统设置回前台触发） */
  function rtMaybeAutoSync() {
    if (!onRhythmRoute() || rtUi.busySync) return
    if (!rtUi.perm.checked || !rtUi.perm.supported || !rtUi.perm.granted) return
    const rs = getRtStore()
    const last = Math.max(rtUi.lastAutoSyncAt || 0, (rs && rs.meta() && rs.meta().lastIngestAt) || 0)
    if (Date.now() - last < 3 * 60000) return
    rtSyncEvents({ evDays: 7, silent: true })
  }

  function rtHandleImportFile(file) {
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => {
      const rs = getRtStore(), st = stEng()
      if (!rs || !st) return
      const text = String(reader.result || '')
      try {
        const trimmed = text.trim()
        if (trimmed.charAt(0) === '{') {
          const data = JSON.parse(trimmed)
          if (data && (data.app === 'hlb-rhythm' || data.anchors || data.days || data.checkins)) {
            const r = rs.importText(data, 'merge')
            renderRhythmPage()
            toast(`已合并恢复备份（锚点 ${r.anchorCount} 天、打卡 ${r.checkinCount} 天、事件 ${r.eventCount} 条）`)
            return
          }
        }
        const csvRows = trimmed.split(/\r?\n/).filter((l) => l.trim() && /^\d{4}[-/]\d{1,2}[-/]\d{1,2}\s*,/.test(l.trim()))
        if (/\.csv$/i.test(file.name || '') || csvRows.length) {
          const parsed = st.parseCsvText(text)
          Object.keys(parsed.anchors || {}).forEach((k) => rs.setAnchor(k, parsed.anchors[k]))
          const r = parsed.events && parsed.events.length ? rs.ingestEvents(parsed.events, 'csv', null, Date.now()) : { addedDates: [] }
          renderRhythmPage()
          toast(`CSV 导入完成：${Object.keys(parsed.anchors || {}).length} 条时长锚点、${parsed.events ? parsed.events.length : 0} 条事件，覆盖 ${(r.addedDates || []).length} 天`)
          return
        }
        const parsed = st.parseAdbText(text)
        if (!parsed.events.length) {
          renderRhythmPage()
          toast('没识别到有效 UsageEvents 行：请确认是 adb shell dumpsys usagestats 导出的原文（type=ACTIVITY_RESUMED / 1 等）')
          return
        }
        const r = rs.ingestEvents(parsed.events, 'adb', null, Date.now())
        renderRhythmPage()
        toast(`ADB 导入成功：解析事件 ${parsed.eventCount} 条，有效 ${parsed.events.length} 条，重算 ${(r.addedDates || []).length} 天`)
      } catch (e) {
        renderRhythmPage()
        toast('文件导入失败：' + (e && e.message ? e.message : e))
      }
    }
    reader.onerror = () => toast('文件读取失败，请重试')
    reader.readAsText(file, 'utf-8')
  }

  function rtOpenImportConfirm(file) {
    if (!file) return
    const rs = getRtStore()
    if (!rs) return
    const reader = new FileReader()
    reader.onload = () => {
      const text = String(reader.result || '')
      let preview = ''
      try {
        const d = JSON.parse(text)
        preview = `包含：设置 ${d.settings ? '1 份' : '无'} · 锚点 ${d.anchors ? Object.keys(d.anchors).length : 0} 天 · 打卡 ${d.checkins ? Object.keys(d.checkins).length : 0} 天 · 事件 ${Array.isArray(d.events) ? d.events.length : 0} 条`
      } catch (e) {
        toast('备份文件不是有效 JSON')
        return
      }
      openDrawer('恢复屏幕节律备份', `<div class="rt-day-detail">
        <p class="rt-note">${esc(preview)}</p>
        <p class="rt-note">「合并」会保留现有记录并叠加备份内容（推荐）；「覆盖」会先清掉当前屏幕节律数据再导入备份，不影响高亮块收藏、闪念与插件设置。</p>
        <div class="rt-acts">
          <button type="button" class="mini primary" data-rt-imp-ok="merge">合并恢复（推荐）</button>
          <button type="button" class="mini" data-rt-imp-ok="replace">覆盖恢复</button>
          <button type="button" class="mini" data-close="1">取消</button>
        </div></div>`)
      const db = $('drawer-body')
      if (!db) return
      db.querySelectorAll('[data-rt-imp-ok]').forEach((b) => {
        b.onclick = () => {
          try {
            const r = rs.importText(text, b.getAttribute('data-rt-imp-ok'))
            closeDrawer()
            renderRhythmPage()
            toast(`备份已恢复：${r.dayCount} 天日汇总、${r.anchorCount} 天锚点`)
          } catch (e) { toast(e && e.message ? e.message : '恢复失败') }
        }
      })
    }
    reader.readAsText(file, 'utf-8')
  }

  function rtPaint() {
    const rs = getRtStore(), st = stEng(), up = upPages()
    const host = main()
    if (!rs || !st || !up) {
      host.innerHTML = '<div class="empty-box">屏幕节律组件未加载，请确认 src/screentime.js、src/rhythm-store.js、src/usage-pages.js 已随包发布</div>'
      return
    }
    const nowMs = Date.now()
    // 用留存事件把「今天」延伸到当前时刻（节流 60s 一次，避免每次交互都写 localStorage）
    if (rs.retainedEventCount() > 0 && nowMs - (rs.meta().todayRefreshedAt || 0) > 60000 && nowMs - rtUi.todayTouchedAt > 60000) {
      rs.refreshToday(nowMs)
      rs.saveMeta({ todayRefreshedAt: nowMs })
      rtUi.todayTouchedAt = nowMs
    }
    const settings = rs.settings()
    const anchors = rs.anchors()
    const autoOff = st.computeAutoOffset(rs.days(), anchors, settings, { maxPairs: 10 })
    const buildM = (snaps) => up.buildRhythmModel({
      settings, anchors, checkins: rs.checkins(), days: rs.days(), meta: rs.meta(), poolSnaps: snaps,
      perm: rtUi.perm, ui: { rangeDays: rtUi.rangeDays || 14, monthKey: rtUi.monthKey }, nowMs,
    })
    let model = buildM(rs.poolSnaps ? rs.poolSnaps() : {})
    // 双层蓄水池：今日放水每天只算一次并存快照（当天后续重绘/用量变化都不改今日放出额度）
    if (model.settle && model.settle.pendingSnapshot && rs.setPoolSnap) {
      const ps = model.settle.pendingSnapshot
      rs.setPoolSnap(ps.dateKey, ps)
      model = buildM(rs.poolSnaps())
    }
    rtUi.currentViewMonth = model.monthKey
    rtUi.poolSettle = model.settle
    rtUi.poolSimMin = 0
    rtUi.poolMode = 'live'
    rtUi.poolVessel = null
    const ns = getNetStore()
    const netMod = (window.HL && window.HL.netStats) || null
    const netModel = (ns && netMod) ? netMod.buildNetModel({
      settings: ns.settings(), days: ns.days(), wifiDays: ns.wifiDays(), rangeDays: rtUi.netRangeDays || 7,
      updatedAt: ns.meta().updatedAt, perm: rtUi.perm, nowMs,
      nativeAvailable: !!(window.HLBUsage && typeof window.HLBUsage.queryNetworkStats === 'function'),
    }) : null
    host.innerHTML = up.rhythmHtml(model, { ic, settingsOpen: rtUi.settingsOpen, busySync: rtUi.busySync, poolDetailsOpen: rtUi.poolDetailsOpen, poolMode: rtUi.poolMode, poolVessel: rtUi.poolVessel || undefined, folds: rtUi.folds || (rtUi.folds = {}), netModel })
    subTitle(`屏幕节律 · 今日 ${st.fmtShort(model.tv.metricMs)}`)
    bindRhythmEvents(host)
    // 让 appLabel 在详情弹窗里也能读到本次同步的 App 中文名
    const labels = (rs.meta() || {}).labels || {}
    Object.keys(labels).forEach((p) => { if (!st.BUILTIN_APP_LABELS[p]) st.BUILTIN_APP_LABELS[p] = labels[p] })
  }

  function renderRhythmPage() {
    rtPaint()
    if (!rtUi.perm.checked && !rtUi.perm.checking) {
      rtPermCheck(true).then(() => { if (onRhythmRoute()) { rtPaint(); rtMaybeAutoSync() } })
    } else if (rtUi.perm.checked && rtUi.perm.granted) {
      rtMaybeAutoSync()
    }
    if (!rtUi.visBound) {
      rtUi.visBound = true
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && onRhythmRoute()) {
          rtPermCheck(true).then(() => { if (onRhythmRoute()) { rtPaint(); rtMaybeAutoSync() } })
        }
      })
    }
    if (!rtUi.fabDocBound) {
      rtUi.fabDocBound = true
      document.addEventListener('click', (e) => {
        if (!onRhythmRoute()) return
        const menu = main().querySelector('[data-rt-fab-menu]')
        if (menu && !menu.hidden && !(e.target && e.target.closest && e.target.closest('.rt-sync-fab'))) {
          menu.hidden = true
          const tg = main().querySelector('[data-rt-fab-toggle]')
          if (tg) tg.setAttribute('aria-expanded', 'false')
        }
      })
    }
  }

  function bindRhythmEvents(host) {
    const rs = getRtStore()
    if (!rs) return
    const st = stEng()
    const keepDetails = () => {
    const sd = host.querySelector('[data-rt-set-details]')
    const pd = host.querySelector('[data-rt-pool-details]')
    if (sd) rtUi.settingsOpen = !!sd.open
    if (pd) rtUi.poolDetailsOpen = !!pd.open
    host.querySelectorAll('[data-rt-fold]').forEach((d) => { rtUi.folds[d.getAttribute('data-rt-fold')] = !!d.open })
  }
  host.querySelectorAll('[data-rt-fold]').forEach((d) => {
    d.addEventListener('toggle', () => { rtUi.folds[d.getAttribute('data-rt-fold')] = !!d.open })
  })
  const sd = host.querySelector('[data-rt-set-details]')
  const pd = host.querySelector('[data-rt-pool-details]')
  if (sd) sd.addEventListener('toggle', () => { rtUi.settingsOpen = !!sd.open })
  if (pd) pd.addEventListener('toggle', () => { rtUi.poolDetailsOpen = !!pd.open })

  host.querySelectorAll('[data-rt-rhythm-help]').forEach((b) => {
    b.onclick = () => {
      const up = upPages(), kind = b.getAttribute('data-rt-rhythm-help')
      if (!up) return
      if (kind === 'sleep' && up.sleepGuideHtml) openDrawer('作息与睡前节律 · 口径说明', up.sleepGuideHtml(rs.settings()))
      else if (kind === 'week' && up.weekGuideHtml) openDrawer('每周节奏对比 · 口径说明', up.weekGuideHtml())
    }
  })

    // 打卡日历月份切换（同步驱动下方蓄水池与月度独立结算，保留按钮焦点）
    const todayMonth = st.dayKeyOf(Date.now()).slice(0, 7)
    host.querySelectorAll('[data-rt-cal-month]').forEach((b) => {
      b.onclick = () => {
        const delta = Number(b.getAttribute('data-rt-cal-month')) || 0
        let next = st.shiftMonthKey(rtUi.currentViewMonth || todayMonth, delta)
        if (next > todayMonth) next = todayMonth
        keepDetails()
        rtUi.monthKey = next
        rtPaint()
        const nb = host.querySelector('[data-rt-cal-month="' + delta + '"]:not(:disabled)')
        if (nb) { try { nb.focus({ preventScroll: true }) } catch (e) { nb.focus() } }
      }
    })
    host.querySelectorAll('[data-rt-cal-today]').forEach((b) => {
      b.onclick = () => {
        keepDetails()
        rtUi.monthKey = todayMonth
        rtPaint()
        const nb = host.querySelector('[data-rt-cal-month="1"]:not(:disabled)')
        if (nb) { try { nb.focus({ preventScroll: true }) } catch (e) { /* 忽略 */ } }
      }
    })

    // 云雨生态参考交互：无重绘更新生态动画与读数（滑块不丢焦点，水位 CSS 过渡自然流动）
    const applyPoolSim = (minutes) => {
      if (!rtUi.poolSettle) return
      const up = upPages()
      if (!up || typeof up.applyPoolVisual !== 'function') return
      const v = Math.max(0, Math.min(480, Math.round(Number(minutes) || 0)))
      rtUi.poolSimMin = v
      up.applyPoolVisual(host, st, rtUi.poolSettle, v, rtUi.poolMode || 'live', rtUi.poolVessel || undefined)
    }
    const simRange = host.querySelector('[data-rt-pool-sim]')
    if (simRange) {
      const onRange = () => {
        const v = Number(simRange.value) || 0
        rtUi.poolMode = v > 0 ? 'over' : 'live'
        applyPoolSim(v)
      }
      simRange.addEventListener('input', onRange)
      simRange.addEventListener('change', onRange)
    }
    host.querySelectorAll('[data-rt-pool-sim-add]').forEach((b) => {
      b.onclick = () => {
        const add = Number(b.getAttribute('data-rt-pool-sim-add')) || 0
        rtUi.poolMode = add === 0 ? 'live' : 'over'
        applyPoolSim(add === 0 ? 0 : rtUi.poolSimMin + add)
      }
    })
    host.querySelectorAll('[data-rt-pool-sim-reset]').forEach((b) => {
      b.onclick = () => { rtUi.poolMode = 'live'; applyPoolSim(0) }
    })
    // 三态演示页签：实时 / 结余入塘 / 超支试算
    host.querySelectorAll('[data-rt-pool-mode]').forEach((b) => {
      b.onclick = () => {
        const m = b.getAttribute('data-rt-pool-mode')
        if (!['live', 'save', 'over'].includes(m)) return
        rtUi.poolMode = m
        if (m === 'over') {
          const se = rtUi.poolSettle
          const exhaustMin = (se.today.grantMs - se.today.usedMs) / 60000
          const drawMin = Math.min(60, Math.max(30, (se.carryMs / 60000) * 0.5))
          const autoExtra = Math.min(480, Math.max(rtUi.poolSimMin || 0, Math.ceil(exhaustMin + drawMin)))
          applyPoolSim(autoExtra)
        } else {
          applyPoolSim(0)
        }
      }
    })
    // 容器切换（下方等宽小卡 + 图上点选云/流域/池塘）
    const pickVessel = (v) => {
      if (!['pool', 'cup', 'carry'].includes(v)) return
      rtUi.poolVessel = v
      applyPoolSim(rtUi.poolSimMin)
    }
    host.querySelectorAll('[data-pool-vchip]').forEach((b) => {
      b.onclick = () => pickVessel(b.getAttribute('data-pool-vchip'))
    })
    host.querySelectorAll('.rt-pool-svg [data-pool-vessel]').forEach((g) => {
      g.addEventListener('click', () => pickVessel(g.getAttribute('data-pool-vessel')))
    })
    // 「i」详情图标：口径、闭环调用与静态/动态隔离说明统一收进抽屉
    host.querySelectorAll('[data-rt-pool-help]').forEach((b) => {
      b.onclick = () => {
        const up = upPages()
        if (!up || typeof up.poolGuideHtml !== 'function') return
        openDrawer('低洼积水生态 · 口径与闭环说明', up.poolGuideHtml(rtUi.poolSettle, rs.settings(), ic))
      }
    })
    // 每日正负柱悬停提示位
    const barTip = host.querySelector('[data-pool-bar-tip]')
    if (barTip) {
      const defaultTip = barTip.textContent
      host.querySelectorAll('.pool-bar-col[data-bar-tip]').forEach((col) => {
        col.addEventListener('mouseenter', () => { barTip.textContent = col.getAttribute('data-bar-tip') })
        col.addEventListener('focus', () => { barTip.textContent = col.getAttribute('data-bar-tip') })
        col.addEventListener('mouseleave', () => { barTip.textContent = defaultTip })
        col.addEventListener('blur', () => { barTip.textContent = defaultTip })
      })
    }
    host.querySelectorAll('[data-rt-pool-recalc]').forEach((b) => {
      b.onclick = () => {
        if (rs.removePoolSnap) rs.removePoolSnap(st.dayKeyOf(Date.now()))
        toast('已按「剩余云量 ÷ 剩余天数」重新计算今日降水')
        rtPaint()
      }
    })

    host.querySelectorAll('[data-rt-metric]').forEach((b) => {
      b.onclick = () => { rs.saveSettings({ metric: b.getAttribute('data-rt-metric') }); rtPaint() }
    })
    host.querySelectorAll('[data-rt-range]').forEach((b) => {
      b.onclick = () => {
        const v = Number(b.getAttribute('data-rt-range'))
        rtUi.rangeDays = v === 30 ? 30 : v === 7 ? 7 : 14
        rtPaint()
      }
    })
    host.querySelectorAll('[data-rt-open-anchor]').forEach((b) => {
      b.onclick = () => { keepDetails(); rtOpenAnchor(b.getAttribute('data-date')) }
    })
    host.querySelectorAll('[data-rt-day]').forEach((b) => {
      b.onclick = () => { keepDetails(); rtOpenDay(b.getAttribute('data-rt-day')) }
    })
    host.querySelectorAll('[data-rt-checkin]').forEach((b) => {
      b.onclick = () => {
        const todayKey = st.dayKeyOf(Date.now())
        const cur = rs.checkins()[todayKey]
        if (cur && (cur.status === 'done' || cur.status === 'skip')) { rs.setManualCheckIn(todayKey, null, Date.now()); toast('已撤销手动记录，回到自动判定') }
        else { rs.setManualCheckIn(todayKey, 'done', Date.now()); toast('已为今天手动打卡') }
        rtPaint()
      }
    })
    host.querySelectorAll('[data-rt-perm]').forEach((b) => {
      b.onclick = async () => {
        try {
          const r = await window.HLBUsage.openUsagePermission()
          toast(r && r.opened ? '在列表里找到「高亮块」并开启使用情况访问，返回后本页会自动刷新授权状态' : '未能直接跳转，请到 系统设置 → 应用管理 → 特殊权限 → 使用情况访问 手动开启')
        } catch (e) { toast('跳转失败，请手动到系统设置开启「使用情况访问」') }
      }
    })
    host.querySelectorAll('[data-rt-open-xiaomi]').forEach((b) => {
      b.onclick = async () => {
        try {
          const r = await window.HLBUsage.openXiaomiScreenTime()
          toast(r && r.opened ? '已尝试打开小米屏幕使用时间：记下今日小时/分钟，回来点「填小米时长校准」' : '这台 ROM 未能直达小米组件，请到 设置 → 屏幕使用时长 / 健康使用手机 查看后填数')
        } catch (e) { toast('请手动到 设置 → 屏幕使用时长 / 健康使用手机 查看今日时长') }
      }
    })
    host.querySelectorAll('[data-rt-sync]').forEach((b) => { b.onclick = () => rtSyncEvents({ evDays: 7 }) })
    host.querySelectorAll('[data-rt-sync-30]').forEach((b) => { b.onclick = () => rtSyncEvents({ evDays: 30 }) })

    // 侧边悬浮渐进披露菜单：点圆钮展开/收起，点菜单项执行后自动收起
    const fabMenu = host.querySelector('[data-rt-fab-menu]')
    const fabToggle = host.querySelector('[data-rt-fab-toggle]')
    if (fabMenu && fabToggle) {
      fabToggle.onclick = (e) => {
        e.stopPropagation()
        const nextOpen = fabMenu.hidden
        fabMenu.hidden = !nextOpen
        fabToggle.setAttribute('aria-expanded', nextOpen ? 'true' : 'false')
      }
      fabMenu.addEventListener('click', (e) => {
        if (e.target && e.target.closest && e.target.closest('button')) {
          fabMenu.hidden = true
          fabToggle.setAttribute('aria-expanded', 'false')
        }
      })
    }

    const openSrcGuide = () => {
      const up = upPages()
      if (!up || typeof up.srcGuideHtml !== 'function') return
      openDrawer('数据同步与校准说明', up.srcGuideHtml({
        meta: rs.meta(), perm: rtUi.perm,
        nativeAvailable: !!(window.HLBUsage && typeof window.HLBUsage.queryNetworkStats === 'function'),
        settings: rs.settings(), days: rs.days(), anchors: rs.anchors(),
      }, { ic }))
      const db = $('drawer-body')
      if (!db) return
      db.querySelectorAll('[data-rt-toggle-calib]').forEach((b) => {
        b.onclick = () => {
          const cur = rs.settings().calibMode
          rs.saveSettings({ calibMode: cur === 'off' ? 'auto-offset' : 'off' })
          rtPaint()
          openSrcGuide()
        }
      })
      db.querySelectorAll('[data-rt-open-anchor]').forEach((b) => {
        b.onclick = () => { closeDrawer(); rtOpenAnchor(st.dayKeyOf(Date.now())) }
      })
      db.querySelectorAll('[data-rt-perm]').forEach((b) => {
        b.onclick = async () => {
          closeDrawer()
          try { await window.HLBUsage.openUsagePermission(); toast('开启「高亮块」的使用情况访问后返回，本页会自动同步') } catch (e) { toast('请手动到系统设置开启使用情况访问') }
        }
      })
      db.querySelectorAll('[data-rt-open-xiaomi]').forEach((b) => {
        b.onclick = async () => {
          try { const r = await window.HLBUsage.openXiaomiScreenTime(); toast(r && r.opened ? '已打开小米屏幕使用时间' : '未直达小米组件，请到系统设置查看') } catch (e) { toast('请手动到设置查看屏幕使用时长') }
        }
      })
      db.querySelectorAll('[data-rt-pick-file]').forEach((b) => {
        b.onclick = () => { closeDrawer(); const fi = $('rt-file-input'); if (fi) fi.click() }
      })
    }
    host.querySelectorAll('[data-rt-src-help]').forEach((b) => { b.onclick = openSrcGuide })

    // 健康目标（小时输入 → 分钟落库）
    host.querySelectorAll('[data-rt-goal-help]').forEach((b) => {
      b.onclick = () => { const up = upPages(); openDrawer('健康目标口径说明', up && up.goalGuideHtml ? up.goalGuideHtml(rs.settings()) : '') }
    })
    host.querySelectorAll('[data-rt-goal-hour]').forEach((el) => {
      el.addEventListener('change', () => {
        const key = el.getAttribute('data-rt-goal-hour')
        const h = Number(el.value)
        if (!key || !Number.isFinite(h) || h <= 0) { toast('请输入有效的目标小时数'); rtPaint(); return }
        rs.saveSettings({ [key]: Math.round(h * 60) })
        toast(key === 'monthGoalMin' ? '已更新每月健康总目标' : '已更新每日目标（同步调整打卡标准）')
        rtPaint()
      })
    })

    // 流量双卡：预算切换、7/30 天趋势切换、i 口径抽屉
    const netMod = (window.HL && window.HL.netStats) || null
    const ns = getNetStore()
    host.querySelectorAll('[data-net-budget]').forEach((b) => {
      b.onclick = () => {
        if (!netMod || !ns) return
        const g = Number(b.getAttribute('data-net-budget')) || 3
        ns.saveSettings({ dailyBudgetBytes: g * netMod.GB })
        toast(`流量每日预算已设为 ${g} GB`)
        rtPaint()
      }
    })
    host.querySelectorAll('[data-net-range]').forEach((b) => {
      b.onclick = () => { rtUi.netRangeDays = Number(b.getAttribute('data-net-range')) === 30 ? 30 : 7; rtPaint() }
    })
    host.querySelectorAll('[data-net-billing]').forEach((el) => {
      el.onchange = () => {
        if (!ns) return
        const day = Math.max(1, Math.min(28, Math.round(Number(el.value) || 1)))
        ns.saveSettings({ billingDay: day })
        toast(`流量账期已设为每月 ${day} 号起算`)
        rtPaint()
      }
    })
    host.querySelectorAll('[data-net-help]').forEach((b) => {
      b.onclick = () => {
        if (!netMod) return
        const nm = netMod.buildNetModel({ settings: ns ? ns.settings() : null, days: ns ? ns.days() : {}, updatedAt: ns ? ns.meta().updatedAt : 0 })
        openDrawer('流量健康 · 统计口径说明', netMod.netGuideHtml(nm))
        const db = $('drawer-body')
        const sysBtn = db && db.querySelector('[data-net-open-sys]')
        if (sysBtn) sysBtn.onclick = async () => {
          try {
            const U = window.HLBUsage
            if (U && typeof U.openNetworkUsage === 'function') {
              const r = await U.openNetworkUsage()
              if (r && r.opened) return
            }
            toast('当前环境无法直达系统流量页，请到 设置 → 流量使用情况 查看')
          } catch (e) { toast('请到 系统设置 → 流量使用情况 查看') }
        }
      }
    })

    host.querySelectorAll('[data-rt-pick-file]').forEach((b) => { b.onclick = () => { keepDetails(); const fi = $('rt-file-input'); if (fi) fi.click() } })
    const fi = $('rt-file-input')
    if (fi) fi.onchange = () => { const f = fi.files && fi.files[0]; fi.value = ''; rtHandleImportFile(f) }

    host.querySelectorAll('[data-rt-exempt]').forEach((b) => {
      b.onclick = () => {
        const pkg = b.getAttribute('data-rt-exempt')
        if (!pkg) return
        const list = (rs.settings().exemptPackages || []).slice()
        const idx = list.indexOf(pkg)
        if (idx >= 0) list.splice(idx, 1); else list.push(pkg)
        rs.saveSettings({ exemptPackages: list })
        rtPaint()
      }
    })
    const addEx = host.querySelector('[data-rt-add-exempt]')
    if (addEx) {
      addEx.onclick = () => {
        const inp = $('rt-exempt-input')
        const v = inp ? String(inp.value || '').trim() : ''
        if (!v || /\s/.test(v)) { toast('请输入不含空格的应用包名（如 com.miui.notes）') ; return }
        const list = (rs.settings().exemptPackages || []).slice()
        if (list.indexOf(v) < 0) list.push(v)
        rs.saveSettings({ exemptPackages: list })
        rtPaint()
        toast('已加入豁免应用')
      }
    }

    host.querySelectorAll('[data-rt-set]').forEach((el) => {
      el.addEventListener('change', () => {
        const key = el.getAttribute('data-rt-set')
        if (!key) return
        let val = el.value
        if (el.type === 'checkbox') val = el.checked
        else if (el.type === 'number') val = Number(el.value)
        if (key.indexOf('pool') !== 0) rtUi.settingsOpen = true
        else keepDetails()
        rs.saveSettings({ [key]: val })
        if (key.indexOf('pool') === 0 && rs.removePoolSnap) {
          rs.removePoolSnap(st.dayKeyOf(Date.now())) // 参数调整后重算一次今日快照，之后当天继续保持固定
          toast('已更新蓄水池参数并重算今日放水快照')
        }
        rtPaint()
      })
    })

    const exBtn = host.querySelector('[data-rt-export]')
    if (exBtn) exBtn.onclick = () => {
      downloadText('屏幕节律备份-' + st.dayKeyOf(Date.now()) + '.json', rs.exportText(), 'application/json;charset=utf-8')
      toast('已导出屏幕节律独立备份 JSON')
    }
    const rsBtn = host.querySelector('[data-rt-restore]')
    const rbInp = $('rt-backup-input')
    if (rsBtn && rbInp) rsBtn.onclick = () => rbInp.click()
    if (rbInp) rbInp.onchange = () => { const f = rbInp.files && rbInp.files[0]; rbInp.value = ''; rtOpenImportConfirm(f) }
    const clrBtn = host.querySelector('[data-rt-clear]')
    if (clrBtn) clrBtn.onclick = () => {
      openDrawer('清空屏幕节律数据', `<div class="rt-day-detail">
        <p class="rt-note">会清除本机保存的全部屏幕事件汇总、小米锚点、打卡记录与节律自定义设置（不影响高亮块快照、收藏和闪念）。建议先「导出 JSON 备份」。</p>
        <div class="rt-acts">
          <button type="button" class="mini" data-rt-clear-ok="1">确认清空</button>
          <button type="button" class="mini" data-close="1">取消</button>
        </div></div>`)
      const ok = $('drawer-body') && $('drawer-body').querySelector('[data-rt-clear-ok]')
      if (ok) ok.onclick = () => { rs.clearAll(); closeDrawer(); rtPaint(); toast('屏幕节律本机数据已清空') }
    }
  }

      return { renderRhythmPage, renderPluginUsagePage }
    },
  }
})()
