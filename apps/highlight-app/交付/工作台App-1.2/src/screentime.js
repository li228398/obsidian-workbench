/**
 * screentime.js —— 手机屏幕时长与节律健康纯函数引擎（豆包工作 v3.2）
 *
 * 与插件侧完全无关：不读快照、不碰插件文件、不写 Obsidian；输入是手机系统 UsageEvents
 * （原生壳 UsageStatsManager 或 ADB dumpsys usagestats 导入）与「小米显示时长」锚点。
 *
 * 防「多算 1～2 小时」的核心算法口径（对应学界方法论 primer 与 Android 官方事件定义）：
 *   1. 双口径分开算，绝不混为一谈：
 *      - 物理亮屏（screenOnMs）：SCREEN_INTERACTIVE(15) → SCREEN_NON_INTERACTIVE(16) 的时间轴并集，
 *        相邻重叠取并集不重复累加；16 同时终结一切前台应用段，息屏后 App 后台运行绝不算前台使用。
 *      - 有效使用（effectiveMs）：屏幕亮 且 已解锁（17 KEYGUARD_SHOWN / 18 KEYGUARD_HIDDEN 跟踪锁屏态）
 *        且 前台为真实应用（排除桌面 Launcher / SystemUI / 空包名），并剔除 < minSessionSec 的瞬切碎片。
 *      - 锁屏瞥屏（glanceMs）：15→16 期间仍处于锁屏态的部分（看通知亮屏 / 锁屏预览，不进入有效使用）。
 *      - 其它亮屏（otherMs）：桌面 / 系统界面 / 极短碎片 = screenOnMs - effectiveMs - glanceMs ≥ 0。
 *      恒等式 screenOnMs = effectiveMs + glanceMs + otherMs 永远成立，每一分钟都有去向。
 *   2. App 切换按「新 ACTIVITY_RESUMED(1) 到来才结束上一段」切分，不用 ACTIVITY_PAUSED(2) 或
 *      ACTIVITY_STOPPED(23) 配对（官方文档注明 2 对应 onPause、多 Activity 交叉且 23 延迟上报会重叠）。
 *      同时只保留一个「当前前台包」槽位，分屏/小窗多 App 同时 resumed 也不会重复计时。
 *   3. 跨午夜状态带入：先扫描窗口起点之前的事件重建屏幕/锁屏/前台状态，所有区间再裁剪到
 *      [dayStart, min(dayEnd, now)]，既不丢 0 点前亮屏尾巴，也不把昨天的时长算进今天。
 *   4. 小米自带「屏幕使用时间」作为每日校准锚点：直接对照日按差值精确修正；未对照日可用近期锚点
 *      差值的中位数做「智能偏移修正」（默认模式），把原始统计固定多算的时间扣回去。原始值、修正量、
 *      修正后值三列并存展示，绝不悄悄改数。
 *
 * UMD：浏览器挂在 window.HL.screentime，Node 单测直接 require()。
 */
;(function (root, factory) {
  const api = factory()
  if (typeof module === 'object' && module.exports) module.exports = api
  root.HL = Object.assign(root.HL || {}, { screentime: api })
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict'

  const DAY_MS = 86400000
  const MIN_MS = 60000

  const TYPE = {
    RESUMED: 1, PAUSED: 2, STOPPED: 23,
    SCREEN_ON: 15, SCREEN_OFF: 16, KEYGUARD_SHOWN: 17, KEYGUARD_HIDDEN: 18,
  }

  const TYPE_NAME_TO_CODE = {
    ACTIVITY_RESUMED: 1, MOVE_TO_FOREGROUND: 1,
    ACTIVITY_PAUSED: 2, MOVE_TO_BACKGROUND: 2,
    ACTIVITY_STOPPED: 23,
    SCREEN_INTERACTIVE: 15,
    SCREEN_NON_INTERACTIVE: 16,
    KEYGUARD_SHOWN: 17,
    KEYGUARD_HIDDEN: 18,
  }

  const SYSTEM_NON_APP_RE = /^(com\.android\.systemui|com\.android\.keyguard|android)$/i
  const LAUNCHER_RE = /(launcher|^com\.miui\.home$|nexuslauncher|pixel launcher)/i

  const BUILTIN_APP_LABELS = {
    'com.tencent.mm': '微信', 'com.tencent.mobileqq': 'QQ', 'com.ss.android.ugc.aweme': '抖音',
    'com.smile.gifmaker': '快手', 'com.xingin.xhs': '小红书', 'tv.danmaku.bili': '哔哩哔哩',
    'com.sina.weibo': '微博', 'com.zhihu.android': '知乎', 'com.taobao.taobao': '淘宝',
    'com.jingdong.app.mall': '京东', 'com.xunmeng.pinduoduo': '拼多多', 'com.sankuai.meituan': '美团',
    'me.ele': '饿了么', 'com.autonavi.minimap': '高德地图', 'com.baidu.BaiduMap': '百度地图',
    'com.netease.cloudmusic': '网易云音乐', 'com.tencent.qqmusic': 'QQ 音乐', 'com.dragon.read': '番茄小说',
    'com.qidian.QDReader': '起点读书', 'com.tencent.weread': '微信读书', 'com.android.chrome': 'Chrome',
    'com.microsoft.emmx': 'Edge', 'md.obsidian': 'Obsidian', 'com.miui.home': '系统桌面',
    'com.android.launcher3': '系统桌面', 'com.android.systemui': '系统界面', 'com.android.camera': '相机',
    'com.miui.gallery': '相册', 'com.android.dialer': '电话', 'com.google.android.dialer': '电话',
    'com.android.mms': '短信', 'com.google.android.apps.messaging': '信息', 'com.android.browser': '小米浏览器',
    'com.xiaomi.smarthome': '米家', 'com.android.calendar': '日历', 'com.android.deskclock': '时钟',
    'com.tencent.map': '腾讯地图', 'com.eg.android.AlipayGphone': '支付宝', 'com.sdu.didi.psnger': '滴滴出行',
  }

  const DEFAULT_SETTINGS = Object.freeze({
    metric: 'effective',          // effective | clean（剔除豁免应用） | screenOn
    budgetWeekdayMin: 360,
    budgetWeekendMin: 420,
    monthGoalMin: 9000,         // 每月健康总目标（分钟，默认 150 小时）：独立于每日打卡标准与生态月云库，只看月度总进度
    // 双层蓄水池独立结算参数（与上方「每日设定时长」budgetWeekdayMin/budgetWeekendMin 完全分开）
    poolMonthTotalMin: 9000,    // 第一层「月总池」满水容量（分钟，默认 150 小时）：月初自带总水量
    poolCarryCapMin: 480,       // 「结余储蓄池」封顶水量（分钟，默认 480 = 8 小时）：结余蓄到 8h 不再补入，多余回流月总池
    sleepStart: '23:30',
    sleepEnd: '07:00',
    sleepLimitMin: 30,
    enableSleepRule: true,
    maxUnlocks: 60,
    enableUnlockRule: false,
    minSessionSec: 3,
    calibMode: 'auto-offset',     // off | auto-offset | manual-offset
    manualOffsetMin: 0,
    anchorBasis: 'screenOn',      // screenOn | effective（小米数字对照哪个原始口径）
    exemptPackages: ['com.android.dialer', 'com.google.android.dialer', 'com.android.contacts'],
    appLabels: {},
  })

  /* --------------------------------------------------------- 基础工具 */

  const pad2 = (n) => String(n).padStart(2, '0')
  const escHtml = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))

  function dayKeyOf(ms) {
    const d = new Date(ms)
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
  }

  function dayStartMs(keyOrMs) {
    if (typeof keyOrMs === 'number') {
      const d = new Date(keyOrMs)
      return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
    }
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(keyOrMs || ''))
    if (!m) return NaN
    return new Date(+m[1], +m[2] - 1, +m[3]).getTime()
  }

  function addDaysKey(key, delta) {
    const s = dayStartMs(key)
    if (!Number.isFinite(s)) return ''
    return dayKeyOf(s + delta * DAY_MS + 3600000) // +1h 防 DST 边界
  }

  function recentDayKeys(todayKey, n) {
    const out = []
    for (let i = n - 1; i >= 0; i--) out.push(addDaysKey(todayKey, -i))
    return out.filter(Boolean)
  }

  function hhmmToMinutes(hhmm, fallback) {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || '').trim())
    if (!m) return fallback
    const h = Math.max(0, Math.min(23, +m[1])), mi = Math.max(0, Math.min(59, +m[2]))
    return h * 60 + mi
  }

  function isWeekendKey(key) {
    const s = dayStartMs(key)
    const w = new Date(s).getDay()
    return w === 0 || w === 6
  }

  function fmtDuration(ms) {
    const m = Math.max(0, Math.round((Number(ms) || 0) / MIN_MS))
    const h = Math.floor(m / 60), r = m % 60
    if (h <= 0) return `${r} 分钟`
    return r ? `${h} 小时 ${r} 分` : `${h} 小时`
  }

  function fmtShort(ms) {
    const m = Math.max(0, Math.round((Number(ms) || 0) / MIN_MS))
    const h = Math.floor(m / 60), r = m % 60
    if (h <= 0) return `${r}m`
    return r ? `${h}h${r}m` : `${h}h`
  }

  function fmtSignedMin(ms) {
    const m = Math.round((Number(ms) || 0) / MIN_MS)
    if (!m) return '0 分钟'
    return (m > 0 ? '+' : '−') + fmtDuration(Math.abs(m) * MIN_MS)
  }

  function defaultSettings() {
    return JSON.parse(JSON.stringify(DEFAULT_SETTINGS))
  }

  function mergeSettings(saved) {
    const base = defaultSettings()
    if (!saved || typeof saved !== 'object') return base
    for (const k of Object.keys(base)) {
      if (saved[k] !== undefined && saved[k] !== null) base[k] = saved[k]
    }
    base.budgetWeekdayMin = clampNum(base.budgetWeekdayMin, 15, 1440, 360)
    base.budgetWeekendMin = clampNum(base.budgetWeekendMin, 15, 1440, 420)
    base.monthGoalMin = clampNum(base.monthGoalMin, 120, 30000, 9000)
    base.poolMonthTotalMin = clampNum(base.poolMonthTotalMin, 60, 50000, 9000)
    base.poolCarryCapMin = clampNum(base.poolCarryCapMin, 30, 1440, 480)
    base.sleepLimitMin = clampNum(base.sleepLimitMin, 0, 600, 30)
    base.maxUnlocks = clampNum(base.maxUnlocks, 1, 5000, 60)
    base.minSessionSec = clampNum(base.minSessionSec, 0, 120, 3)
    base.manualOffsetMin = clampNum(base.manualOffsetMin, -480, 480, 0)
    if (['effective', 'clean', 'screenOn'].indexOf(base.metric) < 0) base.metric = 'effective'
    if (['off', 'auto-offset', 'manual-offset'].indexOf(base.calibMode) < 0) base.calibMode = 'auto-offset'
    if (['screenOn', 'effective'].indexOf(base.anchorBasis) < 0) base.anchorBasis = 'screenOn'
    base.exemptPackages = Array.isArray(base.exemptPackages) ? Array.from(new Set(base.exemptPackages.map(String).filter(Boolean))) : []
    base.appLabels = (base.appLabels && typeof base.appLabels === 'object') ? Object.assign({}, base.appLabels) : {}
    return base
  }

  function clampNum(v, min, max, dflt) {
    const n = Number(v)
    if (!Number.isFinite(n)) return dflt
    return Math.max(min, Math.min(max, n))
  }

  function appLabel(pkg, labels) {
    if (!pkg) return '未知应用'
    if (labels && labels[pkg]) return String(labels[pkg])
    if (BUILTIN_APP_LABELS[pkg]) return BUILTIN_APP_LABELS[pkg]
    return pkg.split('.').filter(Boolean).pop() || pkg
  }

  /* --------------------------------------------------------- 事件规范化 */

  function eventCode(type) {
    if (typeof type === 'number' && Number.isFinite(type)) return type
    const s = String(type || '').trim().toUpperCase()
    if (!s) return -1
    if (TYPE_NAME_TO_CODE[s] !== undefined) return TYPE_NAME_TO_CODE[s]
    const n = Number(s)
    return Number.isFinite(n) ? n : -1
  }

  /** 把原生桥 [ts,type,pkg] 元组或对象统一成 {t,type,pkg}，排序并去重（重复事件叠加是常见多算来源） */
  function normalizeEvents(input) {
    const out = []
    if (!Array.isArray(input)) return out
    const seen = new Set()
    for (const raw of input) {
      if (!raw) continue
      let t, type, pkg
      if (Array.isArray(raw)) { t = raw[0]; type = raw[1]; pkg = raw[2] }
      else { t = raw.t != null ? raw.t : (raw.ts != null ? raw.ts : (raw.time != null ? raw.time : raw.timestamp)); type = raw.type != null ? raw.type : raw.eventType; pkg = raw.pkg != null ? raw.pkg : (raw.packageName != null ? raw.packageName : raw.package) }
      const ts = Number(t)
      const code = eventCode(type)
      if (!Number.isFinite(ts) || ts <= 0 || code <= 0) continue
      // 秒级时间戳容错（10 位秒 → 13 位毫秒）
      const ms = ts < 1e12 ? Math.round(ts * 1000) : Math.round(ts)
      const p = String(pkg || '')
      const key = `${ms}|${code}|${p}`
      if (seen.has(key)) continue
      seen.add(key)
      out.push({ t: ms, type: code, pkg: p })
    }
    out.sort((a, b) => a.t - b.t)
    return out
  }

  /** 合并两批事件（如原生近 7 天 + 近 1 天刷新）并去重 */
  function mergeEvents(a, b) {
    return normalizeEvents([...(Array.isArray(a) ? a : []), ...(Array.isArray(b) ? b : [])])
  }

  function isIgnoredForeground(pkg, opts) {
    if (!pkg) return true
    if (SYSTEM_NON_APP_RE.test(pkg) || LAUNCHER_RE.test(pkg)) return true
    const extra = opts && Array.isArray(opts.extraIgnorePackages) ? opts.extraIgnorePackages : []
    return extra.indexOf(pkg) >= 0
  }

  /* --------------------------------------------------------- 单日时间轴计算 */

  // 区间工具：half-open [s, e)
  function mergeIntervals(list, gapMergeMs) {
    const sorted = list.filter((r) => r && r.e > r.s).map((r) => [r.s, r.e]).sort((a, b) => a[0] - b[0] || a[1] - b[1])
    const out = []
    const gap = Number(gapMergeMs) || 0
    for (const r of sorted) {
      const last = out[out.length - 1]
      if (last && r[0] <= last[1] + gap) {
        if (r[1] > last[1]) last[1] = r[1]
      } else out.push([r[0], r[1]])
    }
    return out
  }

  function sumIntervals(list) {
    let s = 0
    for (const r of list) s += Math.max(0, r[1] - r[0])
    return s
  }

  function intersectIntervals(a, b) {
    const out = []
    let i = 0, j = 0
    while (i < a.length && j < b.length) {
      const s = Math.max(a[i][0], b[j][0]), e = Math.min(a[i][1], b[j][1])
      if (e > s) out.push([s, e])
      if (a[i][1] < b[j][1]) i++; else j++
    }
    return out
  }

  function subtractIntervals(base, cut) {
    let cur = base.map((r) => [r[0], r[1]])
    for (const c of cut) {
      const next = []
      for (const b of cur) {
        if (c[1] <= b[0] || c[0] >= b[1]) { next.push(b); continue }
        if (c[0] > b[0]) next.push([b[0], c[0]])
        if (c[1] < b[1]) next.push([c[1], b[1]])
      }
      cur = next
    }
    return cur.filter((r) => r[1] > r[0]).sort((a, b) => a[0] - b[0])
  }

  function compactTimeline(segments) {
    // 合并同类相邻且间隔 <2s 的碎片段，减少日缓存体积
    const sorted = segments.filter((s) => s.e - s.s >= 1000).sort((a, b) => a.s - b.s || a.k.localeCompare(b.k))
    const out = []
    for (const s of sorted) {
      const last = out[out.length - 1]
      if (last && last.k === s.k && s.s - last.e <= 2000) last.e = Math.max(last.e, s.e)
      else out.push({ s: s.s, e: s.e, k: s.k })
    }
    return out
  }

  /**
   * 计算某一天（自然日）的原始屏幕指标。
   * @param {Array} events 归一化或原始事件数组（应覆盖 [dayStart - 12h, dayEnd] 以保证跨午夜状态正确）
   * @param {string|number} keyOrMs 日期 key 'YYYY-MM-DD' 或当日任意毫秒
   * @param {object} opts { nowMs, minSessionSec }
   */
  function computeDay(events, keyOrMs, opts) {
    const o = opts || {}
    const dayStart = dayStartMs(keyOrMs)
    const key = dayKeyOf(dayStart)
    const dayEnd = dayStart + DAY_MS
    const nowMs = o.nowMs != null ? Number(o.nowMs) : Date.now()
    const endMs = Math.max(dayStart, Math.min(dayEnd, nowMs))
    const minFragMs = Math.max(0, Number(o.minSessionSec != null ? o.minSessionSec : 3)) * 1000
    const evs = o.normalized && Array.isArray(events) ? events : normalizeEvents(events)

    // 1) 精确切点扫描：把所有状态事件作为切点，先扫描 ≤ dayStart 的事件重建起点状态，
    //    再在每个原子区间 [ub[j], ub[j+1]) 内判定一次屏幕/锁屏/前台包状态（严格不重叠）。
    let hasKeyguardEvent = false
    let unlocks = 0
    const sessionGaps = 60000
    const bounds = [dayStart, endMs]
    let s0 = false, k0 = false, f0 = ''
    for (const ev of evs) {
      if (ev.t > endMs) break
      if (ev.t >= dayStart) bounds.push(ev.t)
      // 重建起点状态（不在这里累计 unlocks，避免重复计数）
      if (ev.t <= dayStart) {
        if (ev.type === TYPE.SCREEN_ON) { s0 = true }
        else if (ev.type === TYPE.SCREEN_OFF) { s0 = false }
        else if (ev.type === TYPE.KEYGUARD_SHOWN) { k0 = true; hasKeyguardEvent = true }
        else if (ev.type === TYPE.KEYGUARD_HIDDEN) { k0 = false; hasKeyguardEvent = true }
        else if (ev.type === TYPE.RESUMED) { f0 = ev.pkg }
      }
    }
    bounds.sort((a, b) => a - b)
    const ub = []
    for (const b of bounds) if (!ub.length || b > ub[ub.length - 1]) ub.push(b)

    // 状态变量从 ub[0]=dayStart 前的 s0/k0/f0 起步，遍历相邻切点
    let curScreen = s0, curLocked = k0, curFg = f0
    let idx = 0
    // 注意 s0/k0/f0 已由 ≤dayStart 的事件推出，因此从 ub 起点开始只需消费 (dayStart, ub[j]] 内的事件
    let pointer = 0
    while (pointer < evs.length && evs[pointer].t <= dayStart) pointer++

    const screenSpans = []
    const unlockedSpans = []
    const fgSlices = [] // {s, e, pkg, screen, locked}
    for (let j = 0; j < ub.length; j++) {
      const segStart = ub[j]
      while (pointer < evs.length && evs[pointer].t <= segStart) {
        const e2 = evs[pointer]
        if (e2.type === TYPE.SCREEN_ON) curScreen = true
        else if (e2.type === TYPE.SCREEN_OFF) curScreen = false
        else if (e2.type === TYPE.KEYGUARD_SHOWN) { curLocked = true; hasKeyguardEvent = true }
        else if (e2.type === TYPE.KEYGUARD_HIDDEN) { if (curLocked) unlocks++; curLocked = false; hasKeyguardEvent = true }
        else if (e2.type === TYPE.RESUMED) curFg = e2.pkg
        pointer++
      }
      const segEnd = j + 1 < ub.length ? ub[j + 1] : endMs
      if (segEnd > segStart) {
        if (curScreen) screenSpans.push([segStart, segEnd])
        if (curScreen && !curLocked) unlockedSpans.push([segStart, segEnd])
        fgSlices.push({ s: segStart, e: segEnd, pkg: curFg, screen: curScreen, locked: curLocked })
      }
    }

    const onMerged = mergeIntervals(screenSpans.map((r) => ({ s: r[0], e: r[1] })), 0)
    const unlockedMerged = mergeIntervals(unlockedSpans.map((r) => ({ s: r[0], e: r[1] })), 0)
    const glanceMerged = subtractIntervals(onMerged, unlockedMerged)

    // 有效候选段：屏幕亮 且 未锁 且 前台是真实应用；相邻同包且间隔 ≤4s 合并后剔除 <minFragMs 碎片
    const rawCand = []
    for (const sl of fgSlices) {
      if (!sl.screen || sl.locked || isIgnoredForeground(sl.pkg, o)) continue
      // 先把短于阈值的单段瞬切剔除（如 1.5s 切到别的 App 又回来），再按同包 ≤4s 间隙合并
      if (minFragMs > 0 && (sl.e - sl.s) < minFragMs) continue
      rawCand.push({ s: sl.s, e: sl.e, pkg: sl.pkg })
    }
    rawCand.sort((a, b) => a.s - b.s || a.e - b.e)
    const runs = []
    for (const c of rawCand) {
      const last = runs[runs.length - 1]
      if (last && last.pkg === c.pkg && c.s - last.e <= 4000) {
        if (c.e > last.e) last.e = c.e
      } else runs.push({ s: c.s, e: c.e, pkg: c.pkg })
    }
    const kept = []
    const appMs = Object.create(null)
    let effectiveMs = 0
    for (const r of runs.filter((x) => (x.e - x.s) >= minFragMs || minFragMs <= 0)) {
      kept.push([r.s, r.e])
      const dur = r.e - r.s
      effectiveMs += dur
      appMs[r.pkg] = (appMs[r.pkg] || 0) + dur
    }

    const screenOnMs = sumIntervals(onMerged)
    const glanceMs = Math.max(0, sumIntervals(glanceMerged))
    // 不变量保护：浮点/毫秒取整可能差 1ms，钳制到 [0, screenOnMs]
    const safeEffective = Math.max(0, Math.min(screenOnMs, effectiveMs))
    const safeGlance = Math.max(0, Math.min(screenOnMs - safeEffective, glanceMs))
    const otherMs = Math.max(0, screenOnMs - safeEffective - safeGlance)

    // 睡眠时段（按自然日归属：00:00–sleepEnd 与 sleepStart–24:00；凌晨部分对应前一晚熬夜）
    const sleepS = hhmmToMinutes(o.sleepStart != null ? o.sleepStart : '23:30', 23 * 60 + 30)
    const sleepE = hhmmToMinutes(o.sleepEnd != null ? o.sleepEnd : '07:00', 7 * 60)
    const sleepSpans = []
    if (sleepE > 0) sleepSpans.push([dayStart, Math.min(endMs, dayStart + sleepE * MIN_MS)])
    if (sleepS < 1440) sleepSpans.push([Math.max(dayStart, dayStart + sleepS * MIN_MS), endMs])
    const effMerged = mergeIntervals(kept.map((r) => ({ s: r[0], e: r[1] })), 0)
    const nightMs = sumIntervals(intersectIntervals(effMerged, sleepSpans.filter((r) => r[1] > r[0])))

    // 连续使用与 session（息屏/锁屏间隔 ≤60s 视为同一次连续使用）
    const cont = mergeIntervals(unlockedMerged.map((r) => ({ s: r[0], e: r[1] })), sessionGaps)
    let maxContinuousMs = 0
    for (const r of cont) maxContinuousMs = Math.max(maxContinuousMs, r[1] - r[0])
    const sessions = cont.length

    // 无 keyguard 事件时（例如部分 ADB 片段或关闭了锁屏），按亮屏开启段估算解锁次数并标记估算
    let unlockEstimated = false
    if (!hasKeyguardEvent && unlocks === 0) {
      unlocks = cont.length
      unlockEstimated = cont.length > 0
    }

    // 非重叠 timeline 段：active=有效使用，glance=锁屏亮屏，other=其它亮屏（桌面/碎片）
    const otherSpans = subtractIntervals(onMerged, mergeIntervals(effMerged.concat(glanceMerged).map((r) => ({ s: r[0], e: r[1] })), 0))
    const timeline = compactTimeline(
      effMerged.map((r) => ({ s: r[0], e: r[1], k: 'active' }))
        .concat(glanceMerged.map((r) => ({ s: r[0], e: r[1], k: 'glance' })))
        .concat(otherSpans.map((r) => ({ s: r[0], e: r[1], k: 'other' })))
    ).map((t) => ({ s: Math.max(0, t.s - dayStart), e: Math.min(DAY_MS, t.e - dayStart), k: t.k }))

    const hasData = screenOnMs > 0
    return {
      date: key,
      screenOnMs: Math.round(screenOnMs),
      effectiveMs: Math.round(safeEffective),
      glanceMs: Math.round(safeGlance),
      otherMs: Math.round(otherMs),
      nightMs: Math.round(nightMs),
      unlocks,
      unlockEstimated,
      sessions,
      maxContinuousMs: Math.round(maxContinuousMs),
      appMs,
      timeline,
      hasData: hasData && (screenOnMs > 0 || hasKeyguardEvent),
      eventCount: evs.filter((e) => e.t >= dayStart && e.t < endMs).length,
    }
  }

  /* --------------------------------------------------------- 校准（小米锚点 + 智能偏移） */

  /**
   * 根据所有有锚点的历史日计算「自动偏移量」中位数（ms）。
   * 返回 { offsetMs, pairs, medianDeltaMin, sampleDates }。
   * 锚点单位：分钟（小米页面显示的当天总时长）。
   */
  function computeAutoOffset(daysMap, anchors, settings, opts) {
    const o = opts || {}
    const maxPairs = Math.max(1, Math.min(30, Number(o.maxPairs) || 10))
    const maxOffsetMs = 8 * 3600000 // 单日偏移保护在 ±8 小时内
    const list = []
    const keys = Object.keys(anchors || {}).sort().reverse()
    for (const k of keys) {
      if (list.length >= maxPairs) break
      const aMin = Number(anchors[k])
      const st = daysMap && daysMap[k]
      if (!st || !st.hasData || !Number.isFinite(aMin) || aMin <= 0) continue
      // 只采纳覆盖窗口完整的事件明细日：粗聚合日（daily-summary）或事件留存不全的碎片段会污染偏移中位数
      if (st.source === 'daily-summary' || !Array.isArray(st.timeline) || !st.timeline.length) continue
      let minS = Infinity, maxE = -Infinity
      for (const seg of st.timeline) {
        if (seg && seg.e > seg.s) { if (seg.s < minS) minS = seg.s; if (seg.e > maxE) maxE = seg.e }
      }
      if (!Number.isFinite(minS) || maxE - minS < 5 * 3600000) continue
      const basisMs = settings.anchorBasis === 'effective' ? st.effectiveMs : st.screenOnMs
      if (basisMs <= 0) continue
      // 单样本钳制在 -150~+120 分钟，避免个别异常对照日拉偏整体中位数
      const delta = Math.max(-150 * MIN_MS, Math.min(120 * MIN_MS, aMin * MIN_MS - basisMs))
      if (Math.abs(delta) <= maxOffsetMs) list.push({ date: k, delta })
    }
    if (!list.length) return { offsetMs: 0, pairs: 0, medianDeltaMin: 0, sampleDates: [] }
    const vals = list.map((x) => x.delta).sort((a, b) => a - b)
    const mid = vals.length >> 1
    const med = vals.length % 2 ? vals[mid] : Math.round((vals[mid - 1] + vals[mid]) / 2)
    // 量化到 5 分钟步进，避免逐分钟抖动引起日期重算噪音
    const quant = Math.round(med / (5 * MIN_MS)) * (5 * MIN_MS)
    return {
      offsetMs: quant,
      pairs: list.length,
      medianDeltaMin: Math.round(med / MIN_MS),
      sampleDates: list.map((x) => x.date),
    }
  }

  function metricRawMs(st, settings) {
    if (settings.metric === 'screenOn') return st.screenOnMs
    if (settings.metric === 'clean') {
      const ex = settings.exemptPackages || []
      let exemptMs = 0
      for (const p of ex) exemptMs += Number(st.appMs?.[p] || 0)
      return Math.max(0, st.effectiveMs - Math.min(st.effectiveMs, exemptMs))
    }
    return st.effectiveMs
  }

  /**
   * 汇总「用于节律判定的时长」：保留原始值、修正量、修正后值、小米锚点值与修正来源。
   */
  function emptyRawDay(dateKey) {
    return {
      date: String(dateKey || ''), screenOnMs: 0, effectiveMs: 0, glanceMs: 0, otherMs: 0, nightMs: 0,
      unlocks: 0, unlockEstimated: false, sessions: 0, maxContinuousMs: 0, appMs: {}, timeline: [],
      hasData: false, eventCount: 0,
    }
  }

  function calibratedView(stRaw, anchorMin, settings, autoOffsetInfo, fallbackDate) {
    const st = stRaw && typeof stRaw === 'object' ? stRaw : emptyRawDay(fallbackDate)
    if (!st.date) st.date = String(fallbackDate || '')
    if (!st.appMs) st.appMs = {}
    if (!Number.isFinite(Number(st.screenOnMs))) st.screenOnMs = 0
    if (!Number.isFinite(Number(st.effectiveMs))) st.effectiveMs = 0
    const rawMetric = metricRawMs(st, settings)
    const hasAnchor = Number.isFinite(Number(anchorMin)) && Number(anchorMin) > 0
    const aMs = hasAnchor ? Number(anchorMin) * MIN_MS : null
    // 2026-12-31：系统（小米「屏幕使用时间」同源）按日总时长 st.sysMs 直接为准，优先于事件推算与偏移估算
    const hasSys = Number.isFinite(Number(st.sysMs)) && Number(st.sysMs) > 0
    const sysMs = hasSys ? Number(st.sysMs) : null
    const basisRaw = settings.anchorBasis === 'effective' ? st.effectiveMs : st.screenOnMs
    const basisAnchor = hasAnchor ? aMs : null
    const dayDiffMs = hasAnchor ? (basisAnchor - basisRaw) : null // 小米显示 − 原始基准（负值=原始多算）

    let calBasisMs = basisRaw
    let corrApplied = 'none'
    // 直接录入的小米锚点日始终精确对齐（与是否开启偏移校准无关）；「off」只关闭未对照日的偏移估算
    if (hasAnchor) {
      calBasisMs = aMs
      corrApplied = 'direct-anchor'
    } else if (hasSys) {
      calBasisMs = sysMs
      corrApplied = 'sys-total'
    } else if (settings.calibMode !== 'off' && basisRaw > 0) {
      if (settings.calibMode === 'manual-offset') {
        calBasisMs = Math.max(basisRaw * 0.25, basisRaw + Number(settings.manualOffsetMin || 0) * MIN_MS)
        corrApplied = Number(settings.manualOffsetMin || 0) !== 0 ? 'manual-offset' : 'none'
      } else if (settings.calibMode === 'auto-offset' && autoOffsetInfo && autoOffsetInfo.pairs > 0) {
        // 负向智能偏移最多下调 45%，防止清晨短时长（如 1h16m）被减成 0 分钟或虚增达标率
        calBasisMs = Math.max(basisRaw * 0.55, basisRaw + autoOffsetInfo.offsetMs)
        corrApplied = autoOffsetInfo.offsetMs !== 0 ? 'auto-offset' : 'none'
      }
    }
    const sameBasis = (settings.metric === 'screenOn' && settings.anchorBasis === 'screenOn') ||
      (settings.metric === 'effective' && settings.anchorBasis === 'effective')
    // 非对照基准口径（例如亮屏做锚点、有效时长做指标）按比例同步缩放，避免把亮屏差值硬减到有效时长上；
    // 完全没有事件明细、只录了小米锚点的日子，直接用锚点数值作为当天指标。
    let metricMs
    if (sameBasis || basisRaw <= 0) metricMs = calBasisMs
    else metricMs = rawMetric * (calBasisMs / basisRaw)

    const ratio = rawMetric > 0 ? (metricMs / rawMetric) : 1
    // 按修正比例同步缩放应用时长（用于 App 排行展示），总和与校准后 metricMs 口径一致
    const apps = Object.keys(st.appMs || {})
      .map((pkg) => ({ pkg, ms: Math.round(st.appMs[pkg] * ratio) }))
      .filter((x) => x.ms > 0)
      .sort((a, b) => b.ms - a.ms)

    return {
      date: st.date,
      metricMs: Math.round(metricMs),
      rawMetricMs: Math.round(rawMetric),
      corrMs: Math.round(metricMs - rawMetric),
      corrApplied,
      hasAnchor,
      anchorMin: hasAnchor ? Number(anchorMin) : null,
      dayDiffMs: hasAnchor ? Math.round(dayDiffMs) : null,
      sysMs: hasSys ? Math.round(sysMs) : null,
      screenOnMs: st.screenOnMs,
      effectiveMs: st.effectiveMs,
      glanceMs: st.glanceMs,
      otherMs: st.otherMs,
      nightMs: st.nightMs,
      unlocks: st.unlocks,
      unlockEstimated: !!st.unlockEstimated,
      sessions: st.sessions,
      maxContinuousMs: st.maxContinuousMs,
      apps,
      timeline: st.timeline,
      hasData: !!(st.hasData || hasAnchor || hasSys),
      hasEvents: !!st.hasData,
      ratio,
    }
  }

  /* --------------------------------------------------------- 节律评估与打卡 */

  function budgetMsFor(key, settings) {
    return (isWeekendKey(key) ? settings.budgetWeekendMin : settings.budgetWeekdayMin) * MIN_MS
  }

  /**
   * 评估某一天是否达成节律（返回自动判定，不覆盖手动打卡记录）。
   */
  function evaluateAuto(view, settings, isToday) {
    const budget = budgetMsFor(view.date, settings)
    if (!view.hasData) {
      return {
        pass: false, hasData: false, provisional: !!isToday, budgetMs: budget,
        failedRules: [], tip: '还没有屏幕时长数据：在新 APK 里同步系统事件，或填一下小米显示的时长。',
        praise: '',
      }
    }
    const failed = []
    if (view.metricMs > budget) failed.push('budget')
    if (settings.enableSleepRule && view.hasEvents && view.nightMs > settings.sleepLimitMin * MIN_MS) failed.push('sleep')
    if (settings.enableUnlockRule && view.hasEvents && view.unlocks > settings.maxUnlocks) failed.push('unlocks')

    const pass = failed.length === 0
    let tip = ''
    if (pass) {
      if (view.hasEvents && view.nightMs <= 5 * MIN_MS && settings.enableSleepRule) {
        tip = '睡眠时段很安静，屏幕预算也守住了，今天给专注力留了位置。'
      } else {
        tip = isToday ? '目前还在今日预算内，节奏保持得不错。' : '今天守住了屏幕预算，做得很好。'
      }
    } else if (failed.indexOf('budget') >= 0) {
      const over = view.metricMs - budget
      tip = isToday
        ? `已比今日预算多 ${fmtDuration(over)}；接下来安排一段无屏休息就很好。`
        : `比预算多 ${fmtDuration(over)}，明天从睡前半小时留白开始找回节奏。`
    } else if (failed.indexOf('sleep') >= 0) {
      tip = `睡眠时段用了 ${fmtDuration(view.nightMs)}，试着把 ${settings.sleepStart} 设成「手机放到客厅」的时间。`
    } else {
      tip = `解锁 ${view.unlocks} 次，比目标多 ${view.unlocks - settings.maxUnlocks} 次；把非必要通知关几个最见效。`
    }
    return { pass, hasData: true, provisional: !!isToday, budgetMs: budget, failedRules: failed, tip, praise: (!isToday && pass) ? '今日达标' : '' }
  }

  /**
   * 合并手动打卡记录：manual 记录优先级最高（done=打卡成功，skip=不计入连续但也标记已处理）。
   * records: { [date]: { status: 'done'|'skip', at: number, note?: string } }
   */
  function dayCheckInStatus(view, settings, isToday, manual) {
    const auto = evaluateAuto(view, settings, isToday)
    if (manual && (manual.status === 'done' || manual.status === 'skip')) {
      return Object.assign({}, auto, {
        pass: manual.status === 'done',
        source: 'manual',
        manualStatus: manual.status,
        at: manual.at || 0,
      })
    }
    return Object.assign({}, auto, { source: auto.hasData ? 'auto' : 'none' })
  }

  /** 连续达标天数：今天尚未达标不清零（从今天开始往前找，若今天未达标则从昨天起算） */
  function calcStreak(statusByDate, todayKey) {
    let cur = todayKey
    let streak = 0
    const first = statusByDate[cur]
    if (!first || !first.pass) cur = addDaysKey(todayKey, -1)
    while (cur && statusByDate[cur] && statusByDate[cur].pass) {
      streak++
      cur = addDaysKey(cur, -1)
      if (streak > 3650) break
    }
    return streak
  }

  /* --------------------------------------------------------- 时段分布与热力 */

  /** 近 N 天星期 × 2 小时时段（7×12）有效使用热力矩阵 */
  function rhythmHeatmap(viewsByDate, endKey, days) {
    const n = Math.max(7, Math.min(84, Number(days) || 28))
    const keys = recentDayKeys(endKey, n)
    const grid = Array.from({ length: 7 }, () => Array(12).fill(0))
    const totals = Array(12).fill(0)
    for (const k of keys) {
      const v = viewsByDate[k]
      if (!v || !v.timeline) continue
      const d = new Date(dayStartMs(k)).getDay()
      // timeline 的 s/e 是相对当日 0 点的毫秒偏移
      for (const seg of v.timeline) {
        if (seg.k !== 'active') continue
        const startB = Math.floor(seg.s / (2 * 3600000))
        const endB = Math.floor((Math.max(seg.s, seg.e - 1)) / (2 * 3600000))
        for (let b = startB; b <= endB && b < 12; b++) {
          const bs = b * 2 * 3600000, be = (b + 1) * 2 * 3600000
          const overlap = Math.max(0, Math.min(seg.e, be) - Math.max(seg.s, bs))
          if (overlap > 0) { grid[d][b] += overlap; totals[b] += overlap }
        }
      }
    }
    let peakBucket = 0, peakVal = -1, maxCell = 0
    for (let b = 0; b < 12; b++) if (totals[b] > peakVal) { peakVal = totals[b]; peakBucket = b }
    for (let r = 0; r < 7; r++) for (let c = 0; c < 12; c++) maxCell = Math.max(maxCell, grid[r][c])
    const peakStartH = peakBucket * 2
    return { grid, maxCell, peakLabel: `${pad2(peakStartH)}:00–${pad2(peakStartH + 2)}:00`, peakMs: Math.max(0, peakVal), days: n }
  }

  /* --------------------------------------------------------- ADB dumpsys / CSV 解析 */

  /** 宽容解析时间字符串为本地毫秒（避免 Date.parse 对斜杠/中文 AM/PM 的跨时区歧义） */
  function parseLocalTimeString(s) {
    const str = String(s || '').trim()
    if (!str) return NaN
    if (/^\d{10}$/.test(str)) return Number(str) * 1000
    if (/^\d{13}$/.test(str)) return Number(str)
    // 2026-12-27 14:23:05(.SSS) 或 2026/12/27 14:23:05
    let m = /(\d{4})[-/](\d{1,2})[-/](\d{1,2})[ T]+(\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?/.exec(str)
    if (m) {
      return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0), m[7] ? Number(m[7].padEnd(3, '0')) : 0).getTime()
    }
    // M/D/YYYY, h:mm:ss AM/PM 或 M/D/YYYY h:mm:ss a
    m = /(\d{1,2})\/(\d{1,2})\/(\d{4})[, ]+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AaPp][Mm])?/.exec(str)
    if (m) {
      let h = +m[4]
      const ap = (m[7] || '').toLowerCase()
      if (ap === 'pm' && h < 12) h += 12
      if (ap === 'am' && h === 12) h = 0
      return new Date(+m[3], +m[1] - 1, +m[2], h, +m[5], +(m[6] || 0)).getTime()
    }
    const t = Date.parse(str)
    return Number.isFinite(t) ? t : NaN
  }

  /**
   * 解析 `adb shell dumpsys usagestats` 输出（兼容 Android 9~16 常见行格式）：
   *   time="2023-05-11 01:14:16" type=ACTIVITY_RESUMED package=com.foo
   *   Event(time=..., type=ACTIVITY_RESUMED, package=...) / type=1 / 2026-12-27 08:00:00 ACTIVITY_RESUMED pkg
   * 返回 { events, eventCount, skipped }（只保留屏幕/锁屏/前后台核心事件，避免无关事件污染）。
   */
  function parseAdbText(text) {
    const lines = String(text || '').split(/\r?\n/)
    const raw = []
    const KEEP_TYPES = { 1: 1, 2: 2, 15: 15, 16: 16, 17: 17, 18: 18, 23: 23 }
    let skipped = 0
    for (const line of lines) {
      if (!line || line.indexOf('time') < 0 && !/^\s*\d{4}[-/]\d{1,2}[-/]\d{1,2}/.test(line)) continue
      let typeRaw = ''
      let tm = /\btype\s*[=:]\s*"?([A-Z_]+|\d+)"?/i.exec(line)
      if (tm) typeRaw = tm[1]
      else {
        // 兼容 `2026-12-27 08:00:00 ACTIVITY_RESUMED pkg` 空格分隔格式
        tm = /\b(ACTIVITY_RESUMED|MOVE_TO_FOREGROUND|ACTIVITY_PAUSED|MOVE_TO_BACKGROUND|ACTIVITY_STOPPED|SCREEN_INTERACTIVE|SCREEN_NON_INTERACTIVE|KEYGUARD_SHOWN|KEYGUARD_HIDDEN)\b/.exec(line)
        if (tm) typeRaw = tm[1]
      }
      const code = eventCode(typeRaw)
      if (!KEEP_TYPES[code]) { if (typeRaw || /\btime=/.test(line)) skipped++; continue }

      let ts = NaN
      let qm = /\btime\s*=\s*"([^"]+)"/i.exec(line)
      if (!qm) qm = /\b(?:time|timestamp|eventTime)\s*=\s*(\d{10,13})/i.exec(line)
      if (qm) ts = parseLocalTimeString(qm[1])
      else ts = parseLocalTimeString(line.slice(0, 30))

      let pkg = ''
      const pm = /\bpackage(?:Name)?\s*[=:]\s*"?([^\s,"')]+)"?/i.exec(line)
      if (pm) pkg = pm[1]
      else {
        // 空格分隔无 package= 时取类型后面的第一个 token
        const tail = line.slice(tm ? tm.index + (tm[0] ? tm[0].length : 0) : 0).trim()
        const tk = tail.split(/[\s,]+/)[0]
        if (tk && /^[a-zA-Z][\w.]+$/.test(tk)) pkg = tk
      }

      if (!Number.isFinite(ts) || ts <= 0) { skipped++; continue }
      raw.push({ t: ts, type: code, pkg })
    }
    const events = normalizeEvents(raw)
    return { events, eventCount: events.length, skipped }
  }

  /**
   * 解析 CSV：
   *  - 锚点行：`YYYY-MM-DD,分钟数`（或 `date,totalMin` 表头），如 `2026-12-26,285`
   *  - 事件行：`时间戳或时间字符串,类型,包名`
   */
  function parseCsvText(text) {
    const lines = String(text || '').split(/\r?\n/)
    const anchors = {}
    const rawEv = []
    for (const line of lines) {
      const s = line.trim()
      if (!s || /^date[,，]/i.test(s) || /^时间/.test(s)) continue
      const cols = s.split(/[,，\t]/).map((c) => c.trim().replace(/^"|"$/g, ''))
      if (cols.length < 2) continue
      if (/^\d{4}-\d{2}-\d{2}$/.test(cols[0]) && /^\d+(\.\d+)?$/.test(cols[1]) && cols.length === 2) {
        const m = Number(cols[1])
        if (m >= 0 && m <= 1440) anchors[cols[0]] = m
        continue
      }
      if (cols.length >= 3) {
        const t = parseLocalTimeString(cols[0])
        const code = eventCode(cols[1])
        if (Number.isFinite(t) && code > 0) rawEv.push({ t, type: code, pkg: cols[2] || '' })
      }
    }
    return { events: normalizeEvents(rawEv), anchors }
  }

  /* --------------------------------------------------------- 平滑折线 SVG（单调三次插值） */

  /** Fritsch–Carlson 单调三次 Hermite：保证节点间不 overshoot、不跌破 0 基线 */
  function monotoneTangents(xs, ys) {
    const n = xs.length
    if (n === 0) return []
    if (n === 1) return [0]
    const d = []
    for (let i = 0; i < n - 1; i++) d.push((ys[i + 1] - ys[i]) / Math.max(1e-6, xs[i + 1] - xs[i]))
    const m = new Array(n).fill(0)
    m[0] = d[0]
    m[n - 1] = d[n - 2]
    for (let i = 1; i < n - 1; i++) {
      if (d[i - 1] * d[i] <= 0) m[i] = 0
      else m[i] = (2 / (1 / d[i - 1] + 1 / d[i])) // 等距 x 下的调和平均，严格单调
    }
    // 端点也防过冲：端点切线若指向图外，夹到 0 或区间内
    if (n >= 2) {
      if (m[0] * d[0] < 0) m[0] = 0
      else if (Math.abs(m[0]) > Math.abs(3 * d[0])) m[0] = 3 * d[0]
      if (m[n - 1] * d[n - 2] < 0) m[n - 1] = 0
      else if (Math.abs(m[n - 1]) > Math.abs(3 * d[n - 2])) m[n - 1] = 3 * d[n - 2]
    }
    return m
  }

  /**
   * 生成好看的平滑折线 + 渐变面积 SVG：
   *  - 支持 null（断线）与 0（基线真实值）区分；
   *  - vector-effect: non-scaling-stroke，卡片拉伸时线宽不变粗；
   *  - 整数友好小时刻度，细虚线参考线 + 预算线（可选），去掉与节点重复的密集纵轴文字；
   *  - 渐变面积填充、最高值与末值节点强调光环；返回 { svg, maxValue, stepMs }。
   */
  function smoothLineChart(opts) {
    const o = opts || {}
    const items = Array.isArray(o.points) ? o.points : [] // [{ label, valueMs: number|null, sub?: string }]
    const W = Number(o.width) || 640, H = Number(o.height) || 210
    const padL = Number(o.padLeft) || 10, padR = Number(o.padRight) || 16, padT = 26, padB = 30
    const iw = Math.max(40, W - padL - padR), ih = Math.max(40, H - padT - padB)
    let bSeriesMax = 0
    if (Array.isArray(o.budgetSeries)) {
      for (const bv of o.budgetSeries) if (Number.isFinite(Number(bv)) && Number(bv) > 0) bSeriesMax = Math.max(bSeriesMax, Number(bv))
    }
    const yMaxRaw = items.reduce((m, p) => Math.max(m, p && Number.isFinite(p.valueMs) ? p.valueMs : 0), Math.max(Number(o.budgetMs) || 0, bSeriesMax))
    // 刻度按小时向上取整到 0.5/1/2 小时间隔
    const rawH = yMaxRaw / (60 * MIN_MS)
    const stepH = rawH <= 2 ? 0.5 : rawH <= 6 ? 1 : rawH <= 12 ? 2 : rawH <= 24 ? 4 : 6
    const maxH = Math.max(stepH, Math.ceil((rawH * 1.06) / stepH) * stepH)
    const maxMs = maxH * 3600000
    const yPx = (ms) => padT + ih - (Math.max(0, ms) / maxMs) * ih

    const idxOf = items.map((_, i) => padL + (items.length <= 1 ? iw / 2 : (i / (items.length - 1)) * iw))
    const validIdx = []
    for (let i = 0; i < items.length; i++) if (items[i] && items[i].valueMs != null && Number.isFinite(items[i].valueMs)) validIdx.push(i)

    let linesHtml = ''
    // 参考横线（最多 4 条，虚线细格，不印重复数字）
    const gridCount = 3
    for (let g = 0; g <= gridCount; g++) {
      const yy = padT + (g / gridCount) * ih
      linesHtml += `<line class="st-grid-line" x1="${padL}" x2="${W - padR}" y1="${yy.toFixed(1)}" y2="${yy.toFixed(1)}" stroke="currentColor" stroke-opacity="${g === gridCount ? 0.18 : 0.08}" stroke-width="1" stroke-dasharray="${g === gridCount ? '' : '3 5'}" vector-effect="non-scaling-stroke"/>`
    }
    // Y 轴只标基线与最高参考刻度（2 个小字标签，不与节点值重复）
    const lbl = (ms) => (ms === 0 ? '0' : fmtShort(ms))
    linesHtml += `<text x="${W - padR}" y="${padT - 8}" text-anchor="end" class="st-y-cap">${escHtml(lbl(maxMs))}</text>`

    // 预算参考线（支持平日/周末不同预算的阶梯虚线 budgetSeries）
    if (Array.isArray(o.budgetSeries) && o.budgetSeries.length === items.length && items.length) {
      let dPath = ''
      for (let i = 0; i < items.length; i++) {
        const bv = Number(o.budgetSeries[i]) || Number(o.budgetMs) || 0
        const x = idxOf[i], y = yPx(bv)
        if (i === 0) dPath = `M ${x.toFixed(1)} ${y.toFixed(1)}`
        else dPath += ` L ${x.toFixed(1)} ${yPrev.toFixed(1)} L ${x.toFixed(1)} ${y.toFixed(1)}`
        var yPrev = y
      }
      linesHtml += `<path d="${dPath}" fill="none" stroke="var(--warn-tx, #B0832E)" stroke-opacity="0.65" stroke-width="1.3" stroke-dasharray="5 4" vector-effect="non-scaling-stroke"/>`
    } else if (o.budgetMs && Number(o.budgetMs) > 0 && Number(o.budgetMs) <= maxMs * 1.2) {
      const by = yPx(Number(o.budgetMs))
      linesHtml += `<line x1="${padL}" x2="${W - padR}" y1="${by.toFixed(1)}" y2="${by.toFixed(1)}" stroke="var(--warn-tx, #B0832E)" stroke-opacity="0.65" stroke-width="1.3" stroke-dasharray="5 5" vector-effect="non-scaling-stroke"/>`
      linesHtml += `<text x="${padL + 2}" y="${(by - 6).toFixed(1)}" class="st-budget-tag">预算 ${escHtml(fmtShort(Number(o.budgetMs)))}</text>`
    }

    // 分段（null 断线）
    const segs = []
    let cur = []
    for (let i = 0; i < items.length; i++) {
      const p = items[i]
      if (p && p.valueMs != null && Number.isFinite(p.valueMs)) cur.push(i)
      else if (cur.length) { segs.push(cur); cur = [] }
    }
    if (cur.length) segs.push(cur)

    const color = o.color || 'var(--accent)'
    const gid = o.gradId || ('stg' + Math.random().toString(36).slice(2, 8))
    let areaHtml = ''
    for (const seg of segs) {
      const xs = seg.map((i) => idxOf[i])
      const ys = seg.map((i) => yPx(items[i].valueMs))
      const ms = monotoneTangents(xs, ys)
      if (seg.length === 1) {
        const cx = xs[0], cy = ys[0]
        areaHtml += `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="3.5" fill="${color}"/>`
        continue
      }
      let dLine = `M ${xs[0].toFixed(1)} ${ys[0].toFixed(1)}`
      for (let k = 0; k < seg.length - 1; k++) {
        const h = xs[k + 1] - xs[k]
        let c1y = ys[k] + (ms[k] * h) / 3
        let c2y = ys[k + 1] - (ms[k + 1] * h) / 3
        const lo = Math.min(ys[k], ys[k + 1]), hi = Math.max(ys[k], ys[k + 1])
        c1y = Math.min(hi, Math.max(lo, c1y))
        c2y = Math.min(hi, Math.max(lo, c2y))
        dLine += ` C ${(xs[k] + h / 3).toFixed(1)} ${c1y.toFixed(1)}, ${(xs[k + 1] - h / 3).toFixed(1)} ${c2y.toFixed(1)}, ${xs[k + 1].toFixed(1)} ${ys[k + 1].toFixed(1)}`
      }
      const lastX = xs[xs.length - 1], firstX = xs[0], baseY = padT + ih
      const dArea = `${dLine} L ${lastX.toFixed(1)} ${baseY.toFixed(1)} L ${firstX.toFixed(1)} ${baseY.toFixed(1)} Z`
      areaHtml += `<path d="${dArea}" fill="url(#${gid})"/>`
      linesHtml += `<path d="${dLine}" fill="none" stroke="${color}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>`
    }

    // 节点与标注：默认只标最高节点与最后一个有值节点，其余用小点保持清爽
    let maxI = -1, lastValI = -1
    validIdx.forEach((i) => { if (maxI < 0 || items[i].valueMs >= items[maxI].valueMs) maxI = i; lastValI = i })
    for (const i of validIdx) {
      const cx = idxOf[i], cy = yPx(items[i].valueMs)
      const isMax = i === maxI && items.length > 1, isLast = i === lastValI
      if (isLast || isMax) {
        linesHtml += `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="7.5" fill="${color}" opacity="0.16"/>`
      }
      const r = isLast || isMax ? 4 : 2.4
      linesHtml += `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${r}" fill="${isLast || isMax ? color : 'var(--panel, #fff)'}" stroke="${color}" stroke-width="1.8" vector-effect="non-scaling-stroke"/>`
      if ((isMax || isLast) && items[i].valueMs > 0) {
        const anchor = cx > W - 60 ? 'end' : cx < padL + 40 ? 'start' : 'middle'
        const ty = cy - 12 < 12 ? cy + 20 : cy - 12
        linesHtml += `<text x="${cx.toFixed(1)}" y="${ty.toFixed(1)}" text-anchor="${anchor}" class="st-node-val">${escHtml(fmtShort(items[i].valueMs))}</text>`
      }
    }

    // X 轴标签：最多 5 个严格等距抽样（首尾必含且相邻抽样位不会挤在一起）
    const lblCount = Math.min(items.length, 5)
    const lblIdx = new Set()
    for (let k = 0; k < lblCount; k++) lblIdx.add(Math.round((k * (items.length - 1)) / Math.max(1, lblCount - 1)))
    for (let i = 0; i < items.length; i++) {
      if (!lblIdx.has(i)) continue
      const x = idxOf[i]
      const anchor = i === 0 ? 'start' : i === items.length - 1 ? 'end' : 'middle'
      linesHtml += `<text x="${x.toFixed(1)}" y="${H - 8}" text-anchor="${anchor}" class="st-x-lbl">${escHtml(items[i].shortLabel != null ? items[i].shortLabel : items[i].label)}</text>`
    }

    const svg = `<svg class="st-chart-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${escHtml(o.aria || '趋势图')}" style="width:100%;height:auto;display:block;overflow:visible">` +
      `<defs><linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1">` +
      `<stop offset="0%" stop-color="${color}" stop-opacity="0.26"/>` +
      `<stop offset="100%" stop-color="${color}" stop-opacity="0.01"/>` +
      `</linearGradient></defs>${areaHtml}${linesHtml}</svg>`
    return { svg, maxMs, pointsCount: items.length, segments: segs.length }
  }

  /* ------------------------------------------------- 月度打卡日历 & 独立月度结算 & 蓄水池 */

  function monthInfo(monthKey) {
    const m = /^(\d{4})-(\d{2})$/.exec(String(monthKey || ''))
    if (!m) return null
    const y = Number(m[1]), mo = Number(m[2])
    if (mo < 1 || mo > 12) return null
    const daysInMonth = new Date(y, mo, 0).getDate()
    const mk = `${y}-${pad2(mo)}`
    return {
      monthKey: mk, year: y, month: mo, daysInMonth,
      firstKey: `${mk}-01`, lastKey: `${mk}-${pad2(daysInMonth)}`,
      label: `${y} 年 ${mo} 月`,
    }
  }

  /** 每月健康总目标汇总（与每日打卡静态标准、生态动态月云库三者口径分离） */
  function monthGoalSummary(viewByDate, monthKey, settings, todayKey) {
    const s = mergeSettings(settings)
    const tKey = /^\d{4}-\d{2}-\d{2}$/.test(String(todayKey || '')) ? todayKey : dayKeyOf(Date.now())
    const mi = monthInfo(monthKey || tKey.slice(0, 7)) || monthInfo(tKey.slice(0, 7))
    const goalMs = Math.round(s.monthGoalMin * MIN_MS)
    let usedMs = 0, daysWithData = 0, overDays = 0, elapsedDays = 0
    for (let d = 1; d <= mi.daysInMonth; d++) {
      const k = `${mi.monthKey}-${pad2(d)}`
      if (k > tKey) continue
      elapsedDays++
      const v = viewByDate && viewByDate[k]
      if (v && v.hasData) {
        daysWithData++
        const m = Math.max(0, Math.round(Number(v.metricMs) || 0))
        usedMs += m
        if (m > budgetMsFor(k, s)) overDays++
      }
    }
    const remainMs = goalMs - usedMs
    const daysLeft = Math.max(1, mi.daysInMonth - elapsedDays + 1)
    return {
      monthKey: mi.monthKey, label: mi.label, daysInMonth: mi.daysInMonth, elapsedDays, daysLeft,
      usedMs, goalMs, remainMs, ratio: goalMs > 0 ? usedMs / goalMs : 0, isOver: remainMs < 0,
      daysWithData, overDays,
      avgUsedMs: elapsedDays > 0 ? Math.round(usedMs / elapsedDays) : 0,
      dailyLeftMs: remainMs > 0 ? Math.round(remainMs / daysLeft) : 0,
    }
  }

  function shiftMonthKey(monthKey, delta) {
    const mi = monthInfo(monthKey)
    if (!mi) return String(monthKey || '').slice(0, 7)
    const d = new Date(mi.year, mi.month - 1 + (Number(delta) || 0), 1)
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`
  }

  /**
   * 双层蓄水池 · 月度独立结算（严格与每日设定时长 budgetWeekdayMin/budgetWeekendMin 分开）：
   *
   * 结构：月总池（第一层总水量 M）→ 每天放一次水 → 当日水杯（第二层每日用量）。
   * 规则：
   *  1. 每日放水额 = 放水前月总池剩水 ÷ 本月剩余天数（含当天），即「剩余日均可用」；
   *     **但不超过「月预算日均」dailyCapMs = 月总池 ÷ 当月天数（向下取整到分钟）**（2026-12-31 拍板月末按日均封顶：
   *     原规则在月末最后一天会把整月剩水一次全放成今日降雨，20h+ 不现实）；封顶后多出来的水留在月总池不动；
   *     今天只计算并落库快照一次（snapshots[todayKey]），当天内不随用量/时间实时重算；
   *  2. 放出去的水不论当日是否用完都计作当日放出量：有结余不留在杯里给明天少放水，第二天照常按剩余日均放水；
   *     当日没用完的结余转入「结余储蓄池」（上限 poolCarryCapMin，默认 8 小时），达到 8 小时即不再补入储蓄池，多余回流月总池；
   *  3. 当日超支则补水：超出部分先从结余储蓄池抽水补进当日水杯，储蓄不够的部分再从月总池补扣（月库可记负值欠水）；
   *  4. 过去的无记录日不结算（既不抽水也不白送结余）；今天尚未收盘，今天的结余/超支明早跨日结算时才正式入账；
   *  5. 水量严格守恒：月总水量 M ≡ 月总池当前剩水 R + 结余储蓄存水 C + 过去已结算日总用量（逐毫秒恒等）。
   *
   * snapshots 形如 { 'YYYY-MM-DD': { grantMs: number, savedAt: number } }。
   */
  function monthSettlement(viewByDate, monthKey, settings, todayKey, snapshots) {
    const s = mergeSettings(settings)
    const tKey = /^\d{4}-\d{2}-\d{2}$/.test(String(todayKey || '')) ? todayKey : dayKeyOf(Date.now())
    const mi = monthInfo(monthKey) || monthInfo(tKey.slice(0, 7))
    const M = Math.round(s.poolMonthTotalMin * MIN_MS)
    const capMs = Math.round(s.poolCarryCapMin * MIN_MS)
    // 月预算日均（每日降雨封顶）：月总池 ÷ 当月天数，向下取整到分钟
    const dailyCapMs = Math.round(Math.floor(M / mi.daysInMonth / MIN_MS) * MIN_MS)
    const grantOf = (remMs, leftDays) => Math.max(0, Math.min(dailyCapMs, Math.floor(remMs / Math.max(1, leftDays) / MIN_MS) * MIN_MS))
    const snaps = (snapshots && typeof snapshots === 'object') ? snapshots : {}
    let R = M, C = 0, settledUsedMs = 0
    let totalUsedAllMs = 0, recordedAllDays = 0
    let totalOverMs = 0, totalSaveMs = 0, overDays = 0, saveDays = 0, carryRefilledMs = 0, overflowBackMs = 0, carryCappedDays = 0
    const days = []
    let todayInfo = null
    let pendingSnapshot = null

    for (let d = 1; d <= mi.daysInMonth; d++) {
      const k = `${mi.monthKey}-${pad2(d)}`
      const isFuture = k > tKey
      const isToday = k === tKey
      if (isFuture) {
        days.push({ key: k, day: d, isFuture: true, isToday: false, hasData: false, grantMs: 0, usedMs: 0, overMs: 0, saveMs: 0, poolAfterMs: R, carryAfterMs: C, settled: false })
        continue
      }
      const v = viewByDate && viewByDate[k]
      const hasData = !!(v && v.hasData)
      const usedMs = hasData ? Math.max(0, Math.round(v.metricMs || 0)) : 0

      const snap = snaps[k]
      const hasSnap = !!(snap && Number.isFinite(Number(snap.grantMs)) && Number(snap.grantMs) >= 0)
      const daysLeft = mi.daysInMonth - d + 1
      if (isToday) {
        let grantMs
        if (hasSnap) {
          grantMs = Math.round(Number(snap.grantMs))
        } else {
          grantMs = grantOf(R, daysLeft)
          pendingSnapshot = { dateKey: k, grantMs, poolBeforeGrantMs: R, daysLeft, savedAt: Date.now() }
        }
        const poolAfterGrantMs = R - grantMs
        const cupRemainMs = grantMs - usedMs // 今日水杯自身余量（可负=已超出今日放出，差额由储蓄/月库补）
        const surplusMs = Math.max(0, cupRemainMs)
        const overMs = Math.max(0, -cupRemainMs)
        const carryRoomMs = Math.max(0, capMs - C)
        const previewToCarryMs = Math.min(surplusMs, carryRoomMs) // 今晚预计存入储蓄罐的结余
        const previewBackMs = surplusMs - previewToCarryMs // 储蓄满 8h 装不下、今晚回流月总库的结余
        const liveCarryInMs = Math.min(C, overMs) // 当前超支正由储蓄罐补进水杯的水
        const livePoolInMs = overMs - liveCarryInMs // 储蓄不够时当前由月总库垫付的水
        const previewCarryCloseMs = C + previewToCarryMs - liveCarryInMs
        const previewPoolCloseMs = poolAfterGrantMs - livePoolInMs + previewBackMs
        const daysLeftNext = Math.max(0, daysLeft - 1)
        const tomorrowGrantMs = daysLeftNext > 0 ? grantOf(Math.max(0, previewPoolCloseMs), daysLeftNext) : 0
        todayInfo = {
          grantMs, poolBeforeGrantMs: R, poolAfterGrantMs, usedMs: hasData ? usedMs : 0, hasData,
          daysLeft, daysLeftTotal: daysLeftNext,
          cupRemainMs, surplusMs, overMs, carryRoomMs,
          previewToCarryMs, previewBackMs, previewCarryCloseMs, previewPoolCloseMs,
          liveCarryInMs, livePoolInMs, tomorrowGrantMs,
          previewOverMs: overMs,
          previewCarryCoverMs: liveCarryInMs, // 兼容旧调用：当前储蓄可补多少（仅预览，不实扣）
        }
        // 今天未收盘：只把已放出额度扣出月库用于显示账面库水位，储蓄罐在实际跨日结算才动；实时动效只改展示层
        R = poolAfterGrantMs
        if (hasData) { totalUsedAllMs += usedMs; recordedAllDays++ }
        days.push({ key: k, day: d, isFuture: false, isToday: true, hasData, grantMs, usedMs: hasData ? usedMs : 0, overMs: Math.max(0, -cupRemainMs), saveMs: Math.max(0, cupRemainMs), poolAfterMs: R, carryAfterMs: C, settled: false })
        continue
      }

      // 过去完整日：有记录才正式放水结算；若当天已存过放水快照则优先按当天快照结算（改参数不追溯改写历史放水）
      if (!hasData) {
        days.push({ key: k, day: d, isFuture: false, isToday: false, hasData: false, grantMs: 0, usedMs: 0, overMs: 0, saveMs: 0, poolAfterMs: R, carryAfterMs: C, settled: false })
        continue
      }
      const grantMs = hasSnap ? Math.round(Number(snap.grantMs)) : grantOf(R, daysLeft)
      R -= grantMs // 放水出库：不论结余与否这部分水都放出去了
      let overMs = 0, saveMs = 0, takeCarryMs = 0, toCarryMs = 0, backMs = 0
      if (usedMs <= grantMs) {
        saveMs = grantMs - usedMs
        const room = Math.max(0, capMs - C)
        toCarryMs = Math.min(saveMs, room) // 结余储蓄达 8h 后不再自动补入
        backMs = saveMs - toCarryMs        // 封顶外的结余回流月总池，水不凭空消失
        C += toCarryMs
        R += backMs
        if (room <= 0 && saveMs > 0) carryCappedDays++
        overflowBackMs += backMs
      } else {
        overMs = usedMs - grantMs
        takeCarryMs = Math.min(C, overMs)  // 超支则先用结余储蓄补水
        C -= takeCarryMs
        carryRefilledMs += takeCarryMs
        R -= (overMs - takeCarryMs)        // 储蓄不够补的部分由月总池补扣（可为负=欠水）
      }
      settledUsedMs += usedMs
      totalUsedAllMs += usedMs
      recordedAllDays++
      totalOverMs += overMs
      totalSaveMs += saveMs
      if (overMs > 0) overDays++
      else if (saveMs > 0) saveDays++
      days.push({ key: k, day: d, isFuture: false, isToday: false, hasData: true, grantMs, usedMs, overMs, saveMs, takeCarryMs, toCarryMs, backMs, poolAfterMs: R, carryAfterMs: C, settled: true })
    }

    const elapsedDays = days.filter((x) => !x.isFuture).length
    const netMs = totalSaveMs - totalOverMs
    const poolCapTotalMs = M
    const poolLevelPct = poolCapTotalMs > 0 ? Math.max(0, Math.min(100, Math.round((R / poolCapTotalMs) * 1000) / 10)) : 0
    const carryPct = capMs > 0 ? Math.max(0, Math.min(100, Math.round((C / capMs) * 1000) / 10)) : 0
    const cupScaleMs = Math.max(todayInfo ? todayInfo.grantMs : 0, Math.round(M / mi.daysInMonth), MIN_MS)
    const cupLevelPct = cupScaleMs > 0 && todayInfo ? Math.max(0, Math.min(100, Math.round((todayInfo.cupRemainMs / cupScaleMs) * 1000) / 10)) : 0
    const rBeforeTodayGrant = todayInfo ? todayInfo.poolBeforeGrantMs : R
    const daysLeftExclToday = todayInfo ? Math.max(0, todayInfo.daysLeft - 1) : 0
    const tomorrowGrantPreviewMs = todayInfo ? todayInfo.tomorrowGrantMs : 0

    return {
      info: mi, monthTotalMs: M, carryCapMs: capMs, dailyCapMs,
      poolRemainingMs: R, poolBeforeTodayGrantMs: rBeforeTodayGrant, carryMs: C,
      poolLevelPct, carryPct, daysLeftExclToday, tomorrowGrantPreviewMs,
      daysInMonth: mi.daysInMonth, elapsedDays, recordedDays: recordedAllDays,
      overDays, saveDays,
      totalUsedMs: totalUsedAllMs, totalOverMs, totalSaveMs, netMs,
      avgUsedMs: recordedAllDays > 0 ? Math.round(totalUsedAllMs / recordedAllDays) : 0,
      settledUsedMs, carryRefilledMs, overflowBackMs, carryCappedDays,
      poolConservationOk: Math.abs((rBeforeTodayGrant + C + settledUsedMs) - M) <= 1,
      today: todayInfo || { grantMs: 0, usedMs: 0, hasData: false, cupRemainMs: 0, daysLeft: 0, poolAfterGrantMs: R, previewOverMs: 0, previewCarryCoverMs: 0, tomorrowGrantMs: 0, previewToCarryMs: 0, previewBackMs: 0, previewCarryCloseMs: C, previewPoolCloseMs: R, liveCarryInMs: 0, livePoolInMs: 0 },
      cupScaleMs, cupLevelPct,
      isCurrentMonth: mi.monthKey === tKey.slice(0, 7),
      pendingSnapshot, days,
    }
  }

  /** 蓄水池交互试算：extraMin 为「今天额外多用几分钟」，演示水杯消耗与储蓄补水联动，不改真实账本 */
  function poolSimulate(settle, extraMin) {
    const addMin = Math.max(0, Number(extraMin) || 0)
    const addMs = addMin * MIN_MS
    if (!settle || !settle.today) return null
    const simUsedMs = settle.today.usedMs + addMs
    const simCupRemainMs = settle.today.grantMs - simUsedMs
    const simOverMs = Math.max(0, -simCupRemainMs)
    const simCarryUsedMs = Math.min(settle.carryMs, simOverMs)
    const simPoolExtraMs = simOverMs - simCarryUsedMs // 储蓄不够时月总池垫付
    const simCarryMs = settle.carryMs - simCarryUsedMs
    const simPoolMs = settle.today.poolAfterGrantMs - simPoolExtraMs
    const simSurplusMs = Math.max(0, simCupRemainMs)
    const simToCarryMs = Math.min(simSurplusMs, Math.max(0, settle.carryCapMs - settle.carryMs))
    const simBackMs = simSurplusMs - simToCarryMs
    const simCarryCloseMs = simCarryMs + simToCarryMs
    const simPoolCloseMs = simPoolMs + simBackMs
    const daysLeftNext = settle.daysLeftExclToday || 0
    const simTomorrowGrantMs = daysLeftNext > 0
      ? Math.max(0, Math.min(Number(settle.dailyCapMs) > 0 ? settle.dailyCapMs : Infinity, Math.floor(Math.max(0, simPoolCloseMs) / daysLeftNext / MIN_MS) * MIN_MS))
      : 0
    const cupPct = settle.cupScaleMs > 0 ? Math.max(0, Math.min(100, Math.round((simCupRemainMs / settle.cupScaleMs) * 1000) / 10)) : 0
    const carryPct = settle.carryCapMs > 0 ? Math.max(0, Math.min(100, Math.round((simCarryMs / settle.carryCapMs) * 1000) / 10)) : 0
    const poolPct = settle.monthTotalMs > 0 ? Math.max(0, Math.min(100, Math.round((simPoolMs / settle.monthTotalMs) * 1000) / 10)) : 0
    const closeCarryPct = settle.carryCapMs > 0 ? Math.max(0, Math.min(100, Math.round((simCarryCloseMs / settle.carryCapMs) * 1000) / 10)) : 0
    const closePoolPct = settle.monthTotalMs > 0 ? Math.max(0, Math.min(100, Math.round((simPoolCloseMs / settle.monthTotalMs) * 1000) / 10)) : 0
    return {
      extraMin: addMin, simUsedMs, cupRemainMs: simCupRemainMs, cupLevelPct: cupPct,
      overMs: simOverMs, carryUsedMs: simCarryUsedMs, poolExtraMs: simPoolExtraMs,
      carryMs: simCarryMs, carryPct, poolMs: simPoolMs, poolLevelPct: poolPct,
      refilling: simCarryUsedMs > 0, empty: cupPct <= 0.05,
      toCarryMs: simToCarryMs, backMs: simBackMs,
      carryCloseMs: simCarryCloseMs, poolCloseMs: simPoolCloseMs,
      carryClosePct: closeCarryPct, poolClosePct: closePoolPct,
      tomorrowGrantMs: simTomorrowGrantMs,
    }
  }

  /** 月历打卡汇总：自动打卡（符合每日预算等规则即自动盖章）/ 手动补签分开计数 */
  function monthCheckinSummary(statusByDate, monthKey, todayKey) {
    const tKey = /^\d{4}-\d{2}-\d{2}$/.test(String(todayKey || '')) ? todayKey : dayKeyOf(Date.now())
    const mi = monthInfo(monthKey) || monthInfo(tKey.slice(0, 7))
    let passDays = 0, autoDays = 0, manualDays = 0, missDays = 0, elapsedDays = 0, ratedDays = 0, bestStreak = 0, run = 0
    const upto = mi.lastKey < tKey ? mi.lastKey : tKey
    for (let d = 1; d <= mi.daysInMonth; d++) {
      const k = `${mi.monthKey}-${pad2(d)}`
      if (k > tKey) continue
      elapsedDays++
      const st = statusByDate && statusByDate[k]
      // 今天未结束、以及过去无数据的日子不计入月打卡率分母，避免清晨绿章与大面积灰日拉低比率
      const settled = k < tKey && st && (st.hasData !== false || st.source === 'manual')
      if (!settled) continue
      ratedDays++
      const pass = !!st.pass
      if (pass) {
        passDays++
        if (st.source === 'manual') manualDays++
        else autoDays++
      } else {
        if (st.hasData) missDays++
      }
    }
    // 连续达标只看已结算日（今天 provisional 达标不提前续章；昨天起算）
    for (let d = 1; d <= mi.daysInMonth; d++) {
      const k = `${mi.monthKey}-${pad2(d)}`
      if (k >= tKey) break
      const st = statusByDate && statusByDate[k]
      const settled = st && (st.hasData !== false || st.source === 'manual')
      if (!settled) { run = 0; continue }
      if (st.pass) { run++; if (run > bestStreak) bestStreak = run } else run = 0
    }
    let curStreak = 0
    let cur = upto < tKey ? upto : addDaysKey(upto, -1)
    while (cur && cur.slice(0, 7) === mi.monthKey && cur < tKey && statusByDate[cur] && (statusByDate[cur].hasData !== false || statusByDate[cur].source === 'manual') && statusByDate[cur].pass) {
      curStreak++
      cur = addDaysKey(cur, -1)
    }
    return {
      passDays, autoDays, manualDays, missDays, elapsedDays, ratedDays, daysInMonth: mi.daysInMonth,
      passRatePct: ratedDays > 0 ? Math.round((passDays / ratedDays) * 100) : 0,
      bestStreak, curStreak,
    }
  }

  /** 作息与睡前节律小结：只看有事件时间线的天（daily-summary 日没有夜间分布，不混入均值稀释） */
  function sleepRhythmSummary(viewMap, settings, todayKey) {
    const s = mergeSettings(settings)
    const keys = recentDayKeys(todayKey, 7)
    const sMin = hhmmToMinutes(s.sleepStart, 23 * 60 + 30)
    const preStartMs = Math.max(0, sMin - 60) * MIN_MS
    const preEndMs = sMin * MIN_MS
    let evDays = 0, nightSum = 0, preSum = 0, unlockSum = 0, contPeakMs = 0, nightOverDays = 0
    const bars = []
    for (const k of keys) {
      const v = viewMap && viewMap[k]
      const tl = v && Array.isArray(v.timeline) ? v.timeline : []
      const hasTl = tl.length > 0
      const nMs = hasTl ? Math.max(0, Number(v.nightMs) || 0) : 0
      if (hasTl) {
        evDays++
        nightSum += nMs
        unlockSum += Math.max(0, Number(v.unlocks) || 0)
        contPeakMs = Math.max(contPeakMs, Math.max(0, Number(v.maxContinuousMs) || 0))
        if (nMs > s.sleepLimitMin * MIN_MS) nightOverDays++
        let preMs = 0
        for (const sg of tl) {
          if (!sg || sg.k !== 'active') continue
          const lo = Math.max(preStartMs, Number(sg.s) || 0), hi = Math.min(preEndMs, Number(sg.e) || 0)
          if (hi > lo) preMs += hi - lo
        }
        preSum += preMs
      }
      bars.push({ key: k, dayNum: Number(k.slice(8, 10)), nightMs: nMs, hasData: hasTl })
    }
    const maxBar = Math.max(s.sleepLimitMin * MIN_MS, ...bars.map((b) => b.nightMs), 1)
    bars.forEach((b) => { b.pct = b.nightMs > 0 ? Math.max(10, Math.round((b.nightMs / maxBar) * 100)) : 0 })
    return {
      eventDays: evDays,
      nightAvgMs: evDays ? nightSum / evDays : 0,
      bedtimeAvgMs: evDays ? preSum / evDays : 0,
      unlockAvg: evDays ? Math.round((unlockSum / evDays) * 10) / 10 : 0,
      maxContPeakMs: contPeakMs,
      nightOverDays, sleepLimitMin: s.sleepLimitMin, sleepWindow: `${s.sleepStart}–${s.sleepEnd}`,
      bars,
    }
  }

  /** 每周节奏对比：近 7 天（含今天进行中，均值只按有数据日）对比前 7 天；达标只计已结算历史日 */
  function weekCompareSummary(viewMap, statusMap, settings, todayKey) {
    const s = mergeSettings(settings)
    const curKeys = recentDayKeys(todayKey, 7)
    const prevKeys = recentDayKeys(addDaysKey(todayKey, -7), 7)
    const statWindow = (keys) => {
      let dataDays = 0, appDays = 0, metricSum = 0, nightSum = 0, rated = 0, pass = 0
      const appSum = {}
      for (const k of keys) {
        const v = viewMap && viewMap[k]
        if (v && v.hasData) {
          dataDays++
          metricSum += v.metricMs || 0
          nightSum += v.nightMs || 0
          const apps = Array.isArray(v.apps) ? v.apps : []
          if (apps.length) {
            appDays++
            for (const a of apps) appSum[a.pkg] = (appSum[a.pkg] || 0) + (Number(a.ms) || 0)
          }
        }
        const stt = statusMap && statusMap[k]
        if (k < todayKey && stt && (stt.hasData !== false || stt.source === 'manual')) {
          rated++
          if (stt.pass) pass++
        }
      }
      const appsAvg = {}
      Object.keys(appSum).forEach((p) => { appsAvg[p] = appSum[p] / appDays })
      return { dataDays, appDays, avgMs: dataDays ? metricSum / dataDays : 0, nightAvgMs: dataDays ? nightSum / dataDays : 0, rated, pass, appsAvg }
    }
    const cur = statWindow(curKeys), prev = statWindow(prevKeys)
    const avgDiffMs = cur.avgMs - prev.avgMs
    const nightDiffMs = cur.nightAvgMs - prev.nightAvgMs
    const appCompareReady = cur.appDays >= 2 && prev.appDays >= 2
    let movers = []
    if (appCompareReady) {
      const pk = new Set(Object.keys(cur.appsAvg).concat(Object.keys(prev.appsAvg)))
      const all = []
      pk.forEach((p) => { all.push({ pkg: p, deltaMs: (cur.appsAvg[p] || 0) - (prev.appsAvg[p] || 0) }) })
      all.sort((a, b) => Math.abs(b.deltaMs) - Math.abs(a.deltaMs))
      movers = all.filter((x) => Number.isFinite(x.deltaMs) && Math.abs(x.deltaMs) >= 5 * MIN_MS).slice(0, 3)
    }
    return { hasData: cur.dataDays > 0, prevHasData: prev.dataDays > 0, cur, prev, avgDiffMs, nightDiffMs, appCompareReady, movers }
  }

  return {
    TYPE, DEFAULT_SETTINGS, BUILTIN_APP_LABELS,
    dayKeyOf, dayStartMs, addDaysKey, recentDayKeys, isWeekendKey, hhmmToMinutes,
    fmtDuration, fmtShort, fmtSignedMin, defaultSettings, mergeSettings, appLabel,
    normalizeEvents, mergeEvents, computeDay, computeAutoOffset, metricRawMs, emptyRawDay,
    calibratedView, evaluateAuto, dayCheckInStatus, calcStreak, budgetMsFor,
    monthInfo, shiftMonthKey, monthSettlement, poolSimulate, monthCheckinSummary, monthGoalSummary,
    sleepRhythmSummary, weekCompareSummary,
    rhythmHeatmap, parseLocalTimeString, parseAdbText, parseCsvText, smoothLineChart,
  }
})
