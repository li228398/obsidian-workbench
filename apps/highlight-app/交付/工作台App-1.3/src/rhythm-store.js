/**
 * rhythm-store.js —— 屏幕节律与手机使用时长的独立本机存储（豆包工作 v3.2）
 *
 * 「与插件侧无关」：只用独立的 `hlb:rhythm:*` localStorage 键，绝不读/写 Obsidian 镜像、
 * 不进插件属性、不混进 App 的 .hlbpack 数据包（本模块自带独立 JSON 备份与恢复）。
 *
 * 缓存与性能设计：
 *   - 事件层：只保留最近 ≤10 天（最多 3 万条，超限保留最新），存紧凑 [t,type,pkg] 数组并去重；
 *     计算时一次性 normalizeEvents，多天重算走 normalized 直传，11 天约十几毫秒；
 *   - 日汇总层：已算好的按日指标缓存 `days`（保留 150 天），改预算/校准/豁免只重算汇总不重跑事件；
 *     只有改 minSessionSec / sleepStart / sleepEnd 才用留存事件重算近 10 天日指标；
 *   - 超配额（QuotaExceededError）：先砍一半最老原始事件重试，仍失败则转内存态并在 meta.storageWarn 提示，不崩页。
 */
;(function (root, factory) {
  const api = factory()
  if (typeof module === 'object' && module.exports) module.exports = api
  root.HL = Object.assign(root.HL || {}, { rhythmStore: api })
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict'

  const NS = 'hlb:rhythm:'
  const K = {
    settings: NS + 'settings',
    anchors: NS + 'anchors',
    checkins: NS + 'checkins',
    days: NS + 'days',
    events: NS + 'events',
    meta: NS + 'meta',
    pool: NS + 'pool',
    // 2026-12-31：系统（小米屏幕使用时间同源）按日总时长，独立存一份「以它为准」的底账
    sys: NS + 'sys',
  }
  const MAX_EVENTS = 30000
  const KEEP_EVENT_DAYS = 10
  const KEEP_SUMMARY_DAYS = 150

  function safeStorage(storage) {
    if (storage) return storage
    try {
      const s = window.localStorage
      s.getItem(NS + 'probe')
      return s
    } catch (e) {
      const map = new Map()
      return {
        getItem: (k) => (map.has(k) ? map.get(k) : null),
        setItem: (k, v) => map.set(k, String(v)),
        removeItem: (k) => map.delete(k),
      }
    }
  }

  function createStore(storageLike) {
    const ls = safeStorage(storageLike)
    const mem = {
      settings: null, anchors: null, checkins: null, days: null, events: null, meta: null, pool: null, sys: null,
    }

    function stEngine() {
      const st = (typeof window !== 'undefined' && window.HL && window.HL.screentime) ||
        (typeof globalThis !== 'undefined' && globalThis.HL && globalThis.HL.screentime)
      if (!st) throw new Error('screentime.js 尚未加载')
      return st
    }

    function readJson(key, fallback) {
      try {
        const raw = ls.getItem(key)
        if (!raw) return fallback
        return JSON.parse(raw)
      } catch (e) {
        return fallback
      }
    }

    function writeJson(key, val, allowEvict) {
      try {
        ls.setItem(key, JSON.stringify(val))
        return true
      } catch (e) {
        if (allowEvict && key === K.events && mem.events && mem.events.length > 500) {
          // 砍掉最老一半原始事件再试一次（日汇总 days 不受影响）
          mem.events = mem.events.slice(Math.floor(mem.events.length / 2))
          try {
            ls.setItem(key, JSON.stringify(mem.events))
            mem.meta.storageWarn = '本机空间不足，已精简部分早期原始事件（日汇总与打卡记录仍完整保留）'
            writeJson(K.meta, mem.meta, false)
            return true
          } catch (e2) { /* 落入提示 */ }
        }
        mem.meta = mem.meta || {}
        mem.meta.storageWarn = '本机存储写入失败（空间可能已满）：本次改动暂存于当前页面，建议先导出备份'
        return false
      }
    }

    function ensure() {
      const st = stEngine()
      if (mem.settings === null) mem.settings = st.mergeSettings(readJson(K.settings, null))
      if (mem.anchors === null) {
        const a = readJson(K.anchors, {})
        mem.anchors = {}
        if (a && typeof a === 'object') {
          Object.keys(a).forEach((k) => {
            if (/^\d{4}-\d{2}-\d{2}$/.test(k) && Number.isFinite(Number(a[k])) && Number(a[k]) > 0) mem.anchors[k] = Number(a[k])
          })
        }
      }
      if (mem.checkins === null) {
        const c = readJson(K.checkins, {})
        mem.checkins = (c && typeof c === 'object') ? c : {}
      }
      if (mem.days === null) {
        const d = readJson(K.days, {})
        mem.days = {}
        if (d && typeof d === 'object') {
          const keys = Object.keys(d).filter((k) => /^\d{4}-\d{2}-\d{2}$/.test(k)).sort()
          const keep = keys.slice(-KEEP_SUMMARY_DAYS)
          keep.forEach((k) => { if (d[k] && typeof d[k] === 'object') mem.days[k] = d[k] })
        }
      }
      if (mem.events === null) mem.events = st.normalizeEvents(readJson(K.events, []))
      if (mem.meta === null) {
        const m = readJson(K.meta, {})
        mem.meta = m && typeof m === 'object' ? m : {}
        if (!mem.meta.labels || typeof mem.meta.labels !== 'object') mem.meta.labels = {}
      }
      if (mem.pool === null) {
        const p = readJson(K.pool, {})
        mem.pool = {}
        if (p && typeof p === 'object') {
          Object.keys(p).forEach((k) => {
            const it = p[k]
            if (/^\d{4}-\d{2}-\d{2}$/.test(k) && it && Number.isFinite(Number(it.grantMs)) && Number(it.grantMs) >= 0) {
              mem.pool[k] = { grantMs: Math.round(Number(it.grantMs)), savedAt: Number(it.savedAt) || 0 }
            }
          })
        }
      }
      if (mem.sys === null) {
        const sy = readJson(K.sys, {})
        mem.sys = {}
        if (sy && typeof sy === 'object') {
          const keys = Object.keys(sy).filter((k) => /^\d{4}-\d{2}-\d{2}$/.test(k) && Number.isFinite(Number(sy[k])) && Number(sy[k]) > 0).sort()
          keys.slice(-KEEP_SUMMARY_DAYS).forEach((k) => { mem.sys[k] = Math.round(Number(sy[k])) })
        }
      }
      applySys()
      return mem
    }

    /** 把「系统日总时长」贴到对应日汇总上（sysMs），供 screentime.calibratedView 以它为准 */
    function applySys() {
      if (!mem.days || !mem.sys) return
      Object.keys(mem.days).forEach((k) => {
        const v = mem.sys[k]
        if (Number.isFinite(v) && v > 0) mem.days[k].sysMs = v
        else if (mem.days[k] && mem.days[k].sysMs != null) delete mem.days[k].sysMs
      })
    }

    function saveDays() {
      writeJson(K.days, mem.days, false)
    }

    /** 用留存事件重算指定日期集合（跨午夜需覆盖新事件前后 ±1 天），daysMap 可选原地更新；poolOverride 可在裁剪前传入完整批次 */
    function recomputeDates(dateKeys, nowMs, poolOverride, sourceTag) {
      ensure()
      const st = stEngine()
      const pool = Array.isArray(poolOverride) ? poolOverride : mem.events
      const opts = {
        nowMs: nowMs || Date.now(),
        minSessionSec: mem.settings.minSessionSec,
        sleepStart: mem.settings.sleepStart,
        sleepEnd: mem.settings.sleepEnd,
        normalized: true,
      }
      const set = new Set()
      for (const k of dateKeys) {
        if (!k || !Number.isFinite(st.dayStartMs(k))) continue
        set.add(k)
        set.add(st.addDaysKey(k, 1))
        set.add(st.addDaysKey(k, -1))
      }
      const todayKey = st.dayKeyOf(opts.nowMs)
      // 晚于今天或超出批次事件范围太多的日期不重算成空覆盖旧缓存：只重算与批次事件时间相交的日期
      const evMin = pool.length ? pool[0].t - 86400000 : Infinity
      const evMax = pool.length ? pool[pool.length - 1].t + 86400000 : -Infinity
      const keys = Array.from(set).filter((k) => {
        const s = st.dayStartMs(k)
        return k <= todayKey && (s + 86400000) >= evMin && s <= evMax
      }).sort()
      for (const k of keys) {
        const rec = st.computeDay(pool, k, opts)
        // 不用不完整/空汇总覆盖已有的有效日汇总（例如本地留存窗口裁剪后残留的个别孤件事件）
        if (!rec.hasData && mem.days[k] && mem.days[k].hasData) continue
        if (mem.days[k] && mem.days[k].source === 'daily-summary' && rec.screenOnMs < mem.days[k].screenOnMs * 0.85) continue
        if (rec.eventCount > 0 || rec.hasData) rec.source = sourceTag || mem.meta.lastSource || 'events'
        if (mem.sys && mem.sys[k] > 0) rec.sysMs = mem.sys[k]
        mem.days[k] = rec
      }
      // 顺带裁掉超期日汇总
      const allK = Object.keys(mem.days).sort()
      if (allK.length > KEEP_SUMMARY_DAYS) {
        allK.slice(0, allK.length - KEEP_SUMMARY_DAYS).forEach((k) => { delete mem.days[k] })
      }
      saveDays()
      return keys
    }

    const api = {
      KEY_NS: NS,
      settings() { ensure(); return mem.settings },
      saveSettings(patch) {
        ensure()
        const st = stEngine()
        const before = mem.settings
        const next = st.mergeSettings(Object.assign({}, before, patch || {}))
        const rawChanged = next.minSessionSec !== before.minSessionSec || next.sleepStart !== before.sleepStart || next.sleepEnd !== before.sleepEnd
        mem.settings = next
        writeJson(K.settings, next, false)
        if (rawChanged && mem.events.length) {
          const keys = Array.from(new Set(mem.events.map((e) => st.dayKeyOf(e.t))))
          recomputeDates(keys, Date.now())
        }
        return next
      },

      anchors() { ensure(); return mem.anchors },
      setAnchor(dateKey, minutesOrNull) {
        ensure()
        const k = String(dateKey || '')
        if (!/^\d{4}-\d{2}-\d{2}$/.test(k)) return false
        if (minutesOrNull === null || minutesOrNull === '' || minutesOrNull === undefined) {
          delete mem.anchors[k]
        } else {
          const n = Number(minutesOrNull)
          if (!Number.isFinite(n) || n < 0 || n > 1440) return false
          mem.anchors[k] = Math.round(n * 10) / 10
        }
        writeJson(K.anchors, mem.anchors, false)
        return true
      },

      checkins() { ensure(); return mem.checkins },
      setManualCheckIn(dateKey, statusOrNull, nowMs) {
        ensure()
        const k = String(dateKey || '')
        if (!/^\d{4}-\d{2}-\d{2}$/.test(k)) return false
        if (!statusOrNull) delete mem.checkins[k]
        else if (statusOrNull === 'done' || statusOrNull === 'skip') mem.checkins[k] = { status: statusOrNull, at: nowMs || Date.now() }
        else return false
        writeJson(K.checkins, mem.checkins, false)
        return true
      },

      days() { ensure(); return mem.days },
      poolSnaps() { ensure(); return mem.pool },
      /** 存某日「每日一次放水」快照（当日有效，非实时重算；仅保留最近 62 个快照防膨胀） */
      setPoolSnap(dateKey, data) {
        ensure()
        if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dateKey || '')) || !data || !Number.isFinite(Number(data.grantMs))) return false
        mem.pool[dateKey] = { grantMs: Math.max(0, Math.round(Number(data.grantMs))), savedAt: Number(data.savedAt) || Date.now() }
        const keys = Object.keys(mem.pool).sort()
        if (keys.length > 62) keys.slice(0, keys.length - 62).forEach((k) => { delete mem.pool[k] })
        writeJson(K.pool, mem.pool, false)
        return true
      },
      removePoolSnap(dateKey) {
        ensure()
        if (mem.pool[dateKey]) { delete mem.pool[dateKey]; writeJson(K.pool, mem.pool, false) }
        return true
      },
      meta() { ensure(); return mem.meta },
      saveMeta(patch) {
        ensure()
        mem.meta = Object.assign({}, mem.meta, patch || {})
        writeJson(K.meta, mem.meta, false)
        return mem.meta
      },

      /** 合并一批新事件进留存池，并重算受影响日期的日汇总。返回 { addedDates, totalEvents } */
      ingestEvents(rawEvents, source, labels, nowMs) {
        ensure()
        const st = stEngine()
        const now = nowMs || Date.now()
        const merged = st.mergeEvents(mem.events, rawEvents || [])
        if (labels && typeof labels === 'object') {
          const nextLabels = Object.assign({}, mem.meta.labels)
          Object.keys(labels).forEach((k) => { if (labels[k] && String(labels[k]).trim()) nextLabels[k] = String(labels[k]) })
          mem.meta.labels = nextLabels
        }
        // 先基于「完整合并批次」重算日期（最多回看 31 天），再裁剪本地留存原始事件到 10 天：
        // 否则第 11–30 天事件被裁掉后才重算，30 天同步会静默丢掉 11–30 天日汇总。
        const minSummaryT = now - 32 * 86400000
        const newEvNorm = st.normalizeEvents(rawEvents || [])
        const dates = Array.from(new Set(newEvNorm.filter((e) => e.t >= minSummaryT).map((e) => st.dayKeyOf(e.t))))
        const touched = recomputeDates(dates, now, merged, source || 'native')
        // 保留以最新事件为锚的 ≤10 天窗口，且不超过 MAX_EVENTS
        const maxT = merged.length ? merged[merged.length - 1].t : now
        const minT = maxT - KEEP_EVENT_DAYS * 86400000
        let pruned = merged.filter((e) => e.t >= minT)
        if (pruned.length > MAX_EVENTS) pruned = pruned.slice(pruned.length - MAX_EVENTS)
        mem.events = pruned
        writeJson(K.events, mem.events, true)
        mem.meta.lastIngestAt = now
        mem.meta.lastSource = source || 'unknown'
        mem.meta.retainedEvents = mem.events.length
        writeJson(K.meta, mem.meta, false)
        return { addedDates: touched, totalEvents: pruned.length }
      },

      /**
       * 系统按日聚合（UsageStatsManager.queryUsageStats INTERVAL_DAILY，与小米「屏幕使用时间」同源）：
       * 2026-12-31 起：**所有日期都记进 sys 账本，以它为准**（用户反馈事件推算不准）。
       *  - 无精细事件的日期：仍按旧口径补一条 daily-summary 日汇总兜底；
       *  - 有精细事件的日期：事件汇总保留（时间线/解锁/应用排行还用），但贴上 sysMs，
       *    screentime.calibratedView 会优先拿 sysMs 当「当日总时长」，再按比例缩放应用排行。
       */
      ingestDailySummary(dayTotals, nowMs) {
        ensure()
        const st = stEngine()
        const now = nowMs || Date.now()
        const todayKey = st.dayKeyOf(now)
        const minKey = st.addDaysKey(todayKey, -31)
        const filled = []
        let sysChanged = false
        if (dayTotals && typeof dayTotals === 'object') {
          Object.keys(dayTotals).sort().forEach((k) => {
            if (!/^\d{4}-\d{2}-\d{2}$/.test(k) || k < minKey || k > todayKey) return
            const ms = Number(dayTotals[k])
            if (!Number.isFinite(ms) || ms <= 0) return
            if (mem.sys[k] !== Math.round(ms)) { mem.sys[k] = Math.round(ms); sysChanged = true }
            const cur = mem.days[k]
            if (cur && cur.hasData && cur.source !== 'daily-summary') return
            mem.days[k] = {
              date: k, screenOnMs: Math.round(ms), effectiveMs: Math.round(ms), glanceMs: 0, otherMs: 0, nightMs: 0,
              unlocks: 0, unlockEstimated: false, sessions: 0, maxContinuousMs: 0, appMs: {}, timeline: [],
              hasData: true, eventCount: 0, source: 'daily-summary',
            }
            filled.push(k)
          })
        }
        if (sysChanged) {
          const sysKeys = Object.keys(mem.sys).sort()
          if (sysKeys.length > KEEP_SUMMARY_DAYS) sysKeys.slice(0, sysKeys.length - KEEP_SUMMARY_DAYS).forEach((k) => { delete mem.sys[k] })
          writeJson(K.sys, mem.sys, false)
        }
        const allK = Object.keys(mem.days).sort()
        if (allK.length > KEEP_SUMMARY_DAYS) allK.slice(0, allK.length - KEEP_SUMMARY_DAYS).forEach((k) => { delete mem.days[k] })
        applySys()
        saveDays()
        return { filledDays: filled, sysDays: Object.keys(mem.sys).length }
      },

      /** 系统日总时长账本（{ 'YYYY-MM-DD': ms }），只读副本 */
      sysTotals() { ensure(); return Object.assign({}, mem.sys) },

      /** 让进行中的「今天」把最后一段开着的状态延伸到 nowMs（不引入新事件，仅重算今天） */
      refreshToday(nowMs) {
        ensure()
        const st = stEngine()
        const now = nowMs || Date.now()
        const tk = st.dayKeyOf(now)
        const opts = {
          nowMs: now, minSessionSec: mem.settings.minSessionSec,
          sleepStart: mem.settings.sleepStart, sleepEnd: mem.settings.sleepEnd, normalized: true,
        }
        // 只在留存事件确实覆盖今天时才重算；若今天只有系统日聚合补数且本地无今日事件，保留日聚合值不被清零
        const hasTodayEv = mem.events.some((e) => st.dayKeyOf(e.t) === tk)
        if (hasTodayEv || (mem.events.length && !(mem.days[tk] && mem.days[tk].source === 'daily-summary'))) {
          const rec = st.computeDay(mem.events, tk, opts)
          rec.source = 'native'
          if (mem.sys && mem.sys[tk] > 0) rec.sysMs = mem.sys[tk]
          mem.days[tk] = rec
          saveDays()
        }
        return mem.days[tk]
      },

      exportText() {
        ensure()
        return JSON.stringify({
          app: 'hlb-rhythm',
          version: 1,
          exportedAt: Date.now(),
          settings: mem.settings,
          anchors: mem.anchors,
          checkins: mem.checkins,
          pool: mem.pool,
          sys: mem.sys,
          days: mem.days,
          events: mem.events.map((e) => [e.t, e.type, e.pkg]),
          meta: mem.meta,
        })
      },

      importText(text, mode) {
        ensure()
        let data
        try { data = typeof text === 'string' ? JSON.parse(text) : text } catch (e) { throw new Error('备份文件不是有效的 JSON') }
        if (!data || typeof data !== 'object' || (data.app !== 'hlb-rhythm' && !data.days && !data.anchors && !data.events)) {
          throw new Error('这不是屏幕节律的备份文件（需要屏幕节律页导出的 JSON）')
        }
        const replace = mode === 'replace'
        const st = stEngine()
        if (data.settings) {
          mem.settings = st.mergeSettings(replace ? data.settings : Object.assign({}, mem.settings, data.settings))
          writeJson(K.settings, mem.settings, false)
        }
        if (data.anchors && typeof data.anchors === 'object') {
          if (replace) mem.anchors = {}
          Object.keys(data.anchors).forEach((k) => {
            const v = Number(data.anchors[k])
            if (/^\d{4}-\d{2}-\d{2}$/.test(k) && Number.isFinite(v) && v > 0 && v <= 1440) mem.anchors[k] = v
          })
          writeJson(K.anchors, mem.anchors, false)
        }
        if (data.checkins && typeof data.checkins === 'object') {
          if (replace) mem.checkins = {}
          Object.keys(data.checkins).forEach((k) => {
            const rec = data.checkins[k]
            if (rec && (rec.status === 'done' || rec.status === 'skip')) mem.checkins[k] = { status: rec.status, at: Number(rec.at) || Date.now() }
          })
          writeJson(K.checkins, mem.checkins, false)
        }
        if (data.days && typeof data.days === 'object') {
          if (replace) mem.days = {}
          Object.keys(data.days).forEach((k) => {
            if (/^\d{4}-\d{2}-\d{2}$/.test(k) && data.days[k] && typeof data.days[k] === 'object') mem.days[k] = data.days[k]
          })
          saveDays()
        }
        if (data.pool && typeof data.pool === 'object') {
          if (replace) mem.pool = {}
          Object.keys(data.pool).forEach((k) => {
            const it = data.pool[k]
            if (/^\d{4}-\d{2}-\d{2}$/.test(k) && it && Number.isFinite(Number(it.grantMs)) && Number(it.grantMs) >= 0) {
              mem.pool[k] = { grantMs: Math.round(Number(it.grantMs)), savedAt: Number(it.savedAt) || Date.now() }
            }
          })
          writeJson(K.pool, mem.pool, false)
        }
        if (data.sys && typeof data.sys === 'object') {
          if (replace) mem.sys = {}
          Object.keys(data.sys).forEach((k) => {
            const v = Number(data.sys[k])
            if (/^\d{4}-\d{2}-\d{2}$/.test(k) && Number.isFinite(v) && v > 0) mem.sys[k] = Math.round(v)
          })
          writeJson(K.sys, mem.sys, false)
          applySys()
          saveDays()
        }
        if (Array.isArray(data.events) && data.events.length) {
          const merged = replace ? st.normalizeEvents(data.events) : st.mergeEvents(mem.events, data.events)
          mem.events = merged.length > MAX_EVENTS ? merged.slice(merged.length - MAX_EVENTS) : merged
          writeJson(K.events, mem.events, true)
        }
        if (data.meta && data.meta.labels) {
          mem.meta.labels = Object.assign({}, mem.meta.labels, data.meta.labels)
          writeJson(K.meta, mem.meta, false)
        }
        return {
          ok: true,
          anchorCount: Object.keys(mem.anchors).length,
          dayCount: Object.keys(mem.days).length,
          checkinCount: Object.keys(mem.checkins).length,
          eventCount: mem.events.length,
        }
      },

      clearAll() {
        Object.keys(K).forEach((kk) => {
          try { ls.removeItem(K[kk]) } catch (e) { /* 忽略 */ }
        })
        mem.settings = null; mem.anchors = null; mem.checkins = null
        mem.days = null; mem.events = null; mem.meta = null; mem.pool = null; mem.sys = null
        ensure()
      },

      /** 仅测试/诊断用：留存原始事件条数 */
      retainedEventCount() { ensure(); return mem.events.length },
    }
    return api
  }

  return { createStore, NS, K }
})
