/**
 * channel.js —— 「频道」视图的数据层（v1.1）
 *
 * 形态借鉴手机 QQ 频道：底栏入口 → 我订阅的频道列表 → 进频道后分区 tab + 帖子流。
 * 与「高级搜索」的区别：搜索是一次提问，频道是常驻订阅；同一套块数据，两种心智。
 *
 * 硬红线：
 *   1. 频道定义 / 稍后 / 不再推荐 全是 App 本机数据（hlb:channel* 前缀），
 *      **绝不写镜像快照、绝不写插件侧任何文件**。
 *   2. 判定只读块的元数据字段（theme / tags / meta / 时间 / 字数），
 *      不额外读盘、不改块对象。基础池由 app.js 传入 = 全量块只排除归档，
 *      不叠加全局标签 / 日期 / 主题筛选，避免与标签树出现两套计数。
 *   3. 这三个键都带 hlb: 前缀 → 自动进「我的数据包」，可备份 / 恢复 / 迁移。
 *
 * 三种来源产出同一种定义（与参考稿「二者同源」同思路）：
 *   theme 自动 · tag 自动 · custom 自建点选 —— 求值只走 evaluate() 一条路。
 */
;(function (root, factory) {
  const api = factory()
  if (typeof module === 'object' && module.exports) module.exports = api
  root.HL = Object.assign(root.HL || {}, { channel: api })
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict'

  const DEFS_KEY = 'hlb:channel:defs'
  const LATER_KEY = 'hlb:channel:later'
  const MUTE_KEY = 'hlb:channel:mute'
  const STATE_KEY = 'hlb:channel:state'
  const MIN_AUTO = 3          // 自动频道至少 3 条才出现，防止左栏变成第二个标签树
  const MUTE_DAYS = 30         // 「不再推荐」30 天自动过期，不永久拉黑
  const LATER_DAYS = 7         // 「稍后」7 天后进今日工作台的待办提醒
  const BATCH = 12             // 每次加载条数（手机一屏约 3 条）

  // factory 内部拿不到外层的 root 形参，统一走 globalThis（与 store.js 的同款写法）
  const gRoot = () => (typeof globalThis !== 'undefined' ? globalThis : null)
  const storeApi = () => {
    const g = gRoot()
    return (g && g.HL && g.HL.store) || null
  }

  const ls = () => {
    try { return typeof localStorage !== 'undefined' ? localStorage : null } catch { return null }
  }
  function readJSON(key, fallback) {
    const L = ls()
    if (!L) return fallback
    try {
      const v = JSON.parse(L.getItem(key) || '')
      return v == null ? fallback : v
    } catch { return fallback }
  }
  function writeJSON(key, value) {
    const L = ls()
    if (!L) return false
    try { L.setItem(key, JSON.stringify(value)); return true } catch { return false }
  }

  const day = (n) => 24 * 60 * 60 * 1000 * n
  const nowMs = () => Date.now()
  const esc = (s) => String(s == null ? '' : s)

  /** 一级标签：插件的层级标签形如 根/领域/关键词，频道只取第一段 */
  function topTag(tag) {
    return String(tag || '').split('/')[0].trim()
  }

  /** 块的主题：与 app.js 的 b.theme 口径一致 */
  function themeOf(b) {
    return String((b && b.theme) || '').trim()
  }

  /** 字数：正文长度，与统计口径同源（content 优先，其次 note） */
  function bodyLen(b) {
    if (!b) return 0
    const s = String(b.content != null ? b.content : (b.note || ''))
    return s.length
  }

  /** 块时间：优先 meta.createdAt / createdAt，与 views.blockCreatedAt 一致的兜底 */
  function createdAt(b) {
    if (!b) return 0
    const v = b.createdAt != null ? b.createdAt : (b.meta && (b.meta.createdAt || b.meta.at))
    const n = Date.parse(v)
    return Number.isFinite(n) ? n : 0
  }

  /* ------------------------------------------------------- 自动频道派生 */

  /**
   * 从全量块派生主题 / 标签两类自动频道。
   * @param {Array} blocks 快照里的块（调用方传入，通常是 filteredBlocks 或等价口径）
   * @returns {Array<ChannelDef>} 只含 source='theme'|'tag' 的自动频道
   */
  function deriveAuto(blocks) {
    const themes = new Map(), tags = new Map()
    for (const b of (Array.isArray(blocks) ? blocks : [])) {
      const t = themeOf(b)
      if (t) themes.set(t, (themes.get(t) || 0) + 1)
      const seen = new Set()
      for (const tag of (Array.isArray(b && b.tags) ? b.tags : [])) {
        const top = topTag(tag)
        if (top && !seen.has(top)) { seen.add(top); tags.set(top, (tags.get(top) || 0) + 1) }
      }
    }
    const out = []
    themes.forEach((count, name) => {
      if (count >= MIN_AUTO) {
        out.push({ id: 'th:' + name, name, source: 'theme', rules: [{ field: 'theme', op: 'eq', value: name }], count })
      }
    })
    tags.forEach((count, name) => {
      if (count >= MIN_AUTO) {
        out.push({ id: 'tg:' + name, name, source: 'tag', rules: [{ field: 'tag', op: 'eq', value: name }], count })
      }
    })
    out.sort((a, b) => (b.count - a.count) || a.name.localeCompare(b.name, 'zh'))
    return out
  }

  /* ------------------------------------------------------- 自建频道（点选式） */

  const FIELD_OPTIONS = [
    { key: 'theme', name: '主题', hint: '按笔记主题' },
    { key: 'tag', name: '标签', hint: '按一级标签' },
    { key: 'read', name: '已读', hint: '本机已读标记' },
    { key: 'like', name: '喜欢', hint: '喜欢 / 特别喜欢' },
    { key: 'len', name: '字数', hint: '正文较长' },
    { key: 'age', name: '时间', hint: '最近落笔' },
  ]

  /** 值候选：只从真实数据里取，避免手输错字导致频道永远空 */
  function valuesFor(field, blocks, store) {
    const out = []
    const S = store || storeApi()
    if (field === 'theme') {
      const set = new Set()
      for (const b of blocks) { const t = themeOf(b); if (t) set.add(t) }
      Array.from(set).sort((a, b) => a.localeCompare(b, 'zh')).forEach((v) => out.push({ value: v, name: v }))
    } else if (field === 'tag') {
      const set = new Set()
      for (const b of blocks) for (const t of (Array.isArray(b && b.tags) ? b.tags : [])) {
        const top = topTag(t); if (top) set.add(top)
      }
      Array.from(set).sort((a, b) => a.localeCompare(b, 'zh')).forEach((v) => out.push({ value: v, name: v }))
    } else if (field === 'read') {
      out.push({ value: 'unread', name: '未读' }, { value: 'read', name: '已读' })
    } else if (field === 'like') {
      out.push({ value: 'liked', name: '喜欢过' }, { value: 'special', name: '特别喜欢' }, { value: 'none', name: '没标喜欢' })
    } else if (field === 'len') {
      out.push({ value: '200', name: '200 字以上' }, { value: '800', name: '800 字以上' }, { value: '2000', name: '2000 字以上' })
    } else if (field === 'age') {
      out.push({ value: '7', name: '最近 7 天' }, { value: '30', name: '最近 30 天' }, { value: '365', name: '最近一年' })
    }
    return out
  }

  function loadDefs() {
    const v = readJSON(DEFS_KEY, [])
    if (!Array.isArray(v)) return []
    return v.filter((d) => d && d.id && d.name && Array.isArray(d.rules)).map((d) => ({
      id: String(d.id), name: String(d.name), source: 'custom',
      rules: d.rules.filter((r) => r && r.field && r.value != null).map((r) => ({
        field: String(r.field), op: String(r.op || 'eq'), value: String(r.value),
      })),
      match: d.match === 'any' ? 'any' : 'all',
      sort: String(d.sort || 'recent'),
    }))
  }

  function saveDefs(list) {
    return writeJSON(DEFS_KEY, Array.isArray(list) ? list.slice(0, 100) : [])
  }

  function addDef(def) {
    const list = loadDefs()
    const d = Object.assign({}, def, {
      id: def && def.id ? String(def.id) : 'cu:' + nowMs().toString(36),
      source: 'custom',
    })
    list.push(d)
    return saveDefs(list) ? d : null
  }

  function removeDef(id) {
    return saveDefs(loadDefs().filter((d) => d.id !== String(id)))
  }

  /* ------------------------------------------------------------- 求值 */

  function one(b, rule, store, now) {
    const field = rule.field
    const val = String(rule.value == null ? '' : rule.value)
    const id = b && b.id
    if (field === 'theme') return themeOf(b) === val
    if (field === 'tag') {
      const set = new Set()
      for (const t of (Array.isArray(b && b.tags) ? b.tags : [])) { const top = topTag(t); if (top) set.add(top) }
      return set.has(val)
    }
    if (field === 'read') return store && typeof store.isRead === 'function'
      ? (val === 'read' ? store.isRead(id) : !store.isRead(id))
      : false
    if (field === 'like') {
      const lv = store && typeof store.likeLevel === 'function' ? store.likeLevel(id) : 0
      if (val === 'liked') return lv >= 1
      if (val === 'special') return lv >= 2
      return lv === 0
    }
    if (field === 'len') {
      const n = Number(val) || 0
      return bodyLen(b) >= n
    }
    if (field === 'age') {
      const d = Number(val) || 0
      const t = createdAt(b)
      return !!t && (now - t) <= day(d)
    }
    return false
  }

  /**
   * 频道求值：AND / OR + 已读过滤 + 本机排除表，纯函数不改任何入参。
   * @returns {Array} 命中块的数组（保持入参顺序）
   */
  function evaluate(def, blocks, opts) {
    const o = opts || {}
    const store = o.store || storeApi()
    const now = o.now || nowMs()
    const rules = (def && def.rules) || []
    if (!rules.length) return []
    const matchAny = def && def.match === 'any'
    const muted = muteOf(o.channelId || (def && def.id), now)
    const out = []
    for (const b of (Array.isArray(blocks) ? blocks : [])) {
      if (muted[b && b.id]) continue
      const hit = matchAny ? rules.some((r) => one(b, r, store, now)) : rules.every((r) => one(b, r, store, now))
      if (hit) out.push(b)
    }
    if (o.section === 'unread') {
      return out.filter((b) => !(store && typeof store.isRead === 'function' && store.isRead(b.id)))
    }
    if (o.section === 'later') {
      const later = laterOf(now)
      return out.filter((x) => !!(x && x.id && later[x.id]))
    }
    return out
  }

  /* --------------------------------------------------------- 三个出口 */

  /** 稍后：7 天到期；返回带到期时间的对象，供今日工作台显示「本机待读 N 条」 */
  function laterOf(now) {
    const v = readJSON(LATER_KEY, {})
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {}
    const t = now || nowMs()
    const out = {}
    let changed = false
    Object.keys(v).forEach((id) => {
      const until = Number(v[id])
      if (Number.isFinite(until) && until > t) out[id] = until
      else changed = true
    })
    if (changed) writeJSON(LATER_KEY, out)
    return out
  }

  function markLater(id, days) {
    const v = laterOf()
    v[String(id)] = nowMs() + day(Number(days) || LATER_DAYS)
    return writeJSON(LATER_KEY, v)
  }

  function unmarkLater(id) {
    const v = laterOf()
    delete v[String(id)]
    return writeJSON(LATER_KEY, v)
  }

  /** 不再推荐：按频道分开记，30 天过期；绝不写已读 / 喜欢 / 标签 / 归档 */
  function muteOf(channelId, now) {
    const all = readJSON(MUTE_KEY, {})
    if (!all || typeof all !== 'object' || Array.isArray(all)) return {}
    const raw = all[String(channelId || '')]
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
    const t = now || nowMs()
    const out = {}
    let changed = false
    Object.keys(raw).forEach((id) => {
      const until = Number(raw[id])
      if (Number.isFinite(until) && until > t) out[id] = until
      else changed = true
    })
    if (changed) {
      all[String(channelId || '')] = out
      writeJSON(MUTE_KEY, all)
    }
    return out
  }

  function mute(channelId, blockId, days) {
    const all = readJSON(MUTE_KEY, {})
    const obj = (all && typeof all === 'object' && !Array.isArray(all)) ? all : {}
    const key = String(channelId || '')
    const row = (obj[key] && typeof obj[key] === 'object' && !Array.isArray(obj[key])) ? obj[key] : {}
    row[String(blockId)] = nowMs() + day(Number(days) || MUTE_DAYS)
    obj[key] = row
    return writeJSON(MUTE_KEY, obj)
  }

  function unmute(channelId, blockId) {
    const all = readJSON(MUTE_KEY, {})
    if (!all || typeof all !== 'object' || Array.isArray(all)) return false
    const key = String(channelId || '')
    if (!all[key] || typeof all[key] !== 'object') return false
    delete all[key][String(blockId)]
    return writeJSON(MUTE_KEY, all)
  }

  /* --------------------------------------------------------- UI 状态 */

  function loadState() {
    const v = readJSON(STATE_KEY, {})
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {}
    return {
      last: v.last ? String(v.last) : '',
      section: ['all', 'unread', 'later'].includes(v.section) ? v.section : 'all',
      sort: ['recent', 'shuffle'].includes(v.sort) ? v.sort : 'recent',
      seed: String(v.seed || ''),
    }
  }

  function saveState(patch) {
    return writeJSON(STATE_KEY, Object.assign(loadState(), patch || {}))
  }

  /** 当天稳定的洗牌种子：同一天顺序不变，隔天换（参考稿 §7） */
  function todaySeed(now) {
    const d = new Date(now || nowMs())
    return String(d.getFullYear()) + '-' + String(d.getMonth() + 1) + '-' + String(d.getDate())
  }

  function hash(str) {
    let h = 0x811c9dc5
    const s = String(str || '')
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0
    }
    return h >>> 0
  }

  /** 排序：recent 按创建时间倒序（复合 id 兜底同秒）；shuffle 按 hash(id+seed) */
  function sortBlocks(list, sort, seed) {
    const arr = Array.isArray(list) ? list.slice() : []
    if (sort === 'shuffle') {
      const s = String(seed || todaySeed())
      arr.sort((a, b) => (hash((a && a.id) + s) - hash((b && b.id) + s)) || String(a && a.id).localeCompare(String(b && b.id)))
      return arr
    }
    arr.sort((a, b) => (createdAt(b) - createdAt(a)) || String(a && a.id).localeCompare(String(b && b.id)))
    return arr
  }

  /** 数据健康页：本机频道数据的条目数 */
  function stats(now) {
    const defs = loadDefs()
    const later = laterOf(now)
    const mute = readJSON(MUTE_KEY, {})
    let muted = 0
    const t = now || nowMs()
    Object.keys(mute || {}).forEach((cid) => {
      const row = mute[cid]
      if (!row || typeof row !== 'object') return
      Object.keys(row).forEach((id) => { if (Number(row[id]) > t) muted++ })
    })
    return { defs: defs.length, later: Object.keys(later).length, muted }
  }

  /** 清空全部频道本机数据（设置页 / clearAll 用） */
  function clearAll() {
    const L = ls()
    if (!L) return false
    ;[DEFS_KEY, LATER_KEY, MUTE_KEY, STATE_KEY].forEach((k) => { try { L.removeItem(k) } catch {} })
    return true
  }

  return {
    DEFS_KEY, LATER_KEY, MUTE_KEY, STATE_KEY, MIN_AUTO, MUTE_DAYS, LATER_DAYS, BATCH,
    FIELD_OPTIONS,
    topTag, themeOf, bodyLen, createdAt,
    deriveAuto, valuesFor,
    loadDefs, saveDefs, addDef, removeDef,
    evaluate, one,
    laterOf, markLater, unmarkLater,
    muteOf, mute, unmute,
    loadState, saveState, todaySeed, hash, sortBlocks,
    stats, clearAll,
  }
})
