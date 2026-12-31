/**
 * pack.js —— 「我的数据包 v1」· 本机数据的备份 / 恢复 / 差异预览（v1.0）
 *
 * 设计原则：
 *   1. 只收 App 自己的 localStorage 键，**绝不含镜像快照正文**（那是插件派生产物，
 *      几 MB 且可从 Obsidian 重新导出）；导入也绝不写「高亮块镜像/」目录。
 *   2. 键是原样存取，不做语义解析 —— 以后新增本机状态自动进包，不用改这里。
 *   3. 导入前必须先给差异预览、由用户选「合并 / 覆盖」并二次确认，绝不静默覆盖。
 *   4. checksum 只用于发现文件被截断 / 改坏，是完整性校验，**不是加密、不防篡改**。
 */
;(function (root, factory) {
  const api = factory()
  if (typeof module === 'object' && module.exports) module.exports = api
  root.HL = Object.assign(root.HL || {}, { pack: api })
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict'

  const APP = 'highlight-block-reader'
  const KIND = 'hlbpack'
  const FORMAT = 1
  const LAST_EXPORT_KEY = 'hlb:pack:lastExportAt'
  // 与 store.js 的标记键保持一致；这里不 import，保持零依赖
  const SNAP_IDB_FLAG = 'hlb:snap:idb'

  /** 只收这些前缀的本机键；快照副本单独排除 */
  const PREFIXES = ['hlb:', 'hl-read:', 'hl-like:', 'hl-likemeta:', 'hl-copy:', 'hl-pet:']
  const EXCLUDE = ['hlb:snap:cur', 'hlb:snap:prev', SNAP_IDB_FLAG, 'hlb:ghsync:cfg']

  const GROUPS = [
    { key: 'like', name: '喜欢 / 特别喜欢', test: (k) => k.startsWith('hl-like:') || k.startsWith('hl-likemeta:') },
    { key: 'read', name: '已读标记', test: (k) => k.startsWith('hl-read:') },
    { key: 'copy', name: '复制次数', test: (k) => k.startsWith('hl-copy:') },
    { key: 'archive', name: '归档箱', test: (k) => k === 'hlb:archive' },
    { key: 'notes', name: '闪念', test: (k) => k === 'hlb:notes' },
    { key: 'draft', name: '写作区草稿', test: (k) => k === 'hlb:draft' || k === 'hlb:draftId' },
    { key: 'reply', name: '回复 / 引用台账', test: (k) => k === 'hlb:replies' || k === 'hlb:cite' },
    { key: 'usage', name: '使用事件 / 批次', test: (k) => k.startsWith('hlb:usage') },
    { key: 'review', name: '每日回顾', test: (k) => k === 'hlb:review' },
    { key: 'grow', name: '养成', test: (k) => k.startsWith('hl-pet:') },
    { key: 'search', name: '搜索历史', test: (k) => k === 'hlb:searchHist' || k === 'hlb:searchScope' },
    { key: 'log', name: '消息记录', test: (k) => k === 'hlb:log' || k === 'hlb:logSeen' },
    // v1.1 频道：订阅定义 / 稍后 / 不再推荐 / UI 状态，全是 App 本机数据，不写插件侧
    { key: 'channel', name: '频道订阅与标记', test: (k) => k.startsWith('hlb:channel:') },
    { key: 'updates', name: '镜像更新流水', test: (k) => k === 'hlb:updates' },
    { key: 'settings', name: '设置 / 主题', test: (k) => k === 'hlb:settings' },
    { key: 'ui', name: '界面状态', test: (k) => /^hlb:(tab|fileSort|flip:|src:meta|pack:)/.test(k) },
    { key: 'other', name: '其它本机数据', test: () => true },
  ]

  const ls = () => {
    try { return typeof localStorage !== 'undefined' ? localStorage : null } catch { return null }
  }

  function byteLen(s) {
    try { return new TextEncoder().encode(String(s)).length } catch { return String(s).length }
  }

  function isMine(k) {
    return !!k && EXCLUDE.indexOf(k) < 0 && PREFIXES.some((p) => k.startsWith(p))
  }

  function collect() {
    const L = ls()
    const data = {}
    if (!L) return data
    for (let i = 0; i < L.length; i++) {
      const k = L.key(i)
      if (!isMine(k)) continue
      const v = L.getItem(k)
      if (v != null) data[k] = v
    }
    return data
  }

  /** 按 key 排序后再算，避免编辑器重排 JSON 字段顺序就误判为「文件被改过」 */
  function canonical(keys) {
    const out = {}
    Object.keys(keys).sort().forEach((k) => { out[k] = keys[k] })
    return JSON.stringify(out)
  }

  function checksum(str) {
    let h = 0x811c9dc5
    for (let i = 0; i < str.length; i++) {
      const c = str.charCodeAt(i)
      h ^= (c & 0xff); h = Math.imul(h, 0x01000193) >>> 0
      h ^= (c >>> 8); h = Math.imul(h, 0x01000193) >>> 0
    }
    return ('00000000' + h.toString(16)).slice(-8)
  }

  function build(data, meta) {
    const keys = data || collect()
    const m = meta || {}
    const payload = {
      app: APP,
      kind: KIND,
      formatVersion: FORMAT,
      exportedAt: Date.now(),
      appVer: m.appVer || '',
      snapshot: m.snapshot || { sha256: '', generatedAt: 0, blocks: 0 },
      snapshotIncluded: false,   // P3-9：只记来源指纹，不带正文；换机要重新导入镜像
      note: '本机数据，不含镜像快照正文；导入只写 App 自己的存储，不会写回 Obsidian 仓库。',
      sections: { keys, count: Object.keys(keys).length },
    }
    payload.checksum = checksum(canonical(keys))
    return { payload, text: JSON.stringify(payload, null, 2) }
  }

  function parse(text) {
    let p
    try { p = JSON.parse(text) } catch { return { ok: false, reason: 'json-failed', errors: ['这不是合法的 JSON 文件'] } }
    if (!p || p.app !== APP || p.kind !== KIND) {
      return { ok: false, reason: 'not-hlbpack', errors: ['这不是「高亮块 · 我的数据包」，请选 .hlbpack.json'] }
    }
    if (Number(p.formatVersion) > FORMAT) {
      return { ok: false, reason: 'too-new', errors: [`数据包格式 v${p.formatVersion} 比本 App 支持的 v${FORMAT} 新，请先更新 App`] }
    }
    const sec = p.sections
    if (!sec || !sec.keys || typeof sec.keys !== 'object' || Array.isArray(sec.keys)) {
      return { ok: false, reason: 'no-sections', errors: ['数据包里没有 sections.keys，文件可能不完整'] }
    }
    // 先用文件里的原始键算校验值（这样增删键也会被抓到），再过滤白名单。
    // 顺序无关：canonical 会按 key 排序，编辑器重排字段不会误判。
    const raw = {}
    Object.keys(sec.keys).forEach((k) => {
      if (typeof sec.keys[k] === 'string') raw[k] = sec.keys[k]
    })
    if (p.checksum !== checksum(canonical(raw))) {
      return { ok: false, reason: 'checksum', errors: ['校验值不匹配：文件可能被截断或改过，已拒绝导入'] }
    }
    // 只接受白名单键，永远不写快照副本 / 存储标记 / 路径样式的键
    const keys = {}
    let filtered = 0
    Object.keys(raw).forEach((k) => {
      if (!isMine(k)) { filtered++; return }
      keys[k] = raw[k]
    })
    return {
      ok: true, payload: p, keys,
      warnings: filtered ? [`已跳过 ${filtered} 个不属于本机数据白名单的键`] : [],
    }
  }

  function groupOf(k) {
    for (const g of GROUPS) if (g.test(k)) return g
    return GROUPS[GROUPS.length - 1]
  }

  /** 按组统计「条数 / 键数 / 字节」：JSON 数组按元素数算，散键按 1 项算 */
  function summarize(keys) {
    const by = {}
    GROUPS.forEach((g) => { by[g.key] = { key: g.key, name: g.name, items: 0, keys: 0, bytes: 0 } })
    Object.keys(keys || {}).forEach((k) => {
      const v = String(keys[k])
      const row = by[groupOf(k).key]
      row.keys++
      row.bytes += byteLen(k) + byteLen(v)
      let n = 1
      try { const p = JSON.parse(v); if (Array.isArray(p)) n = p.length } catch { /* 单值 */ }
      row.items += n
    })
    return by
  }

  /** 导入前的差异预览：绝不在这里写任何东西 */
  function diff(keys) {
    const cur = collect()
    const curKeys = Object.keys(cur), inKeys = Object.keys(keys || {})
    const curSet = new Set(curKeys), inSet = new Set(inKeys)
    let added = 0, changed = 0, same = 0
    inKeys.forEach((k) => {
      if (!curSet.has(k)) added++
      else if (cur[k] !== keys[k]) changed++
      else same++
    })
    return {
      current: summarize(cur),
      incoming: summarize(keys || {}),
      added, changed, same,
      removed: curKeys.filter((k) => !inSet.has(k)).length,
      currentKeys: curKeys.length,
      incomingKeys: inKeys.length,
      bytes: inKeys.reduce((n, k) => n + byteLen(k) + byteLen(String(keys[k])), 0),
    }
  }

  /**
   * @param {'merge'|'replace'} mode
   *   merge   包里的键覆盖同名键，本机多出来的保留（默认，最安全）
   *   replace 先清空本机全部白名单键，再写入包里的键
   */
  function apply(keys, mode) {
    const L = ls()
    if (!L) return { ok: false, reason: 'no-storage', written: 0, removed: 0 }
    let removed = 0, written = 0, skipped = 0
    if (mode === 'replace') {
      const cur = collect()
      Object.keys(cur).forEach((k) => {
        try { L.removeItem(k); removed++ } catch { /* 忽略单键失败 */ }
      })
    }
    for (const k of Object.keys(keys || {})) {
      if (!isMine(k)) { skipped++; continue }
      try { L.setItem(k, keys[k]); written++ } catch {
        return { ok: false, reason: 'quota', written, removed, skipped }
      }
    }
    return { ok: true, written, removed, skipped, mode: mode === 'replace' ? 'replace' : 'merge' }
  }

  function markExported() {
    const L = ls()
    if (L) { try { L.setItem(LAST_EXPORT_KEY, String(Date.now())) } catch { /* 配额不足就算了 */ } }
  }
  function lastExportAt() {
    const L = ls()
    const n = L ? Number(L.getItem(LAST_EXPORT_KEY) || 0) : 0
    return Number.isFinite(n) ? n : 0
  }

  /** 数据健康页用：快照副本的大小与存储模式（不含在数据包里） */
  function snapshotInfo() {
    const L = ls()
    if (!L) return { mode: 'none', bytes: 0, curBytes: 0, prevBytes: 0, hasPrev: false }
    if (L.getItem(SNAP_IDB_FLAG) === '1') {
      return { mode: 'idb', bytes: 0, curBytes: 0, prevBytes: 0, hasPrev: null }
    }
    const cur = L.getItem('hlb:snap:cur') || ''
    const prev = L.getItem('hlb:snap:prev') || ''
    const curBytes = byteLen(cur), prevBytes = byteLen(prev)
    return { mode: 'localStorage', bytes: curBytes + prevBytes, curBytes, prevBytes, hasPrev: !!prev }
  }

  /** 整个 localStorage 的估算占用（含快照副本），用于配额条 */
  function storageUsage() {
    const L = ls()
    let bytes = 0, keys = 0
    if (L) {
      for (let i = 0; i < L.length; i++) {
        const k = L.key(i)
        if (!k) continue
        keys++
        bytes += byteLen(k) + byteLen(L.getItem(k) || '')
      }
    }
    return { bytes, keys, estimatedQuota: 5 * 1024 * 1024 }
  }

  return {
    APP, KIND, FORMAT, GROUPS, PREFIXES, EXCLUDE, LAST_EXPORT_KEY,
    collect, build, parse, diff, apply, summarize,
    markExported, lastExportAt, snapshotInfo, storageUsage,
    checksum, canonical, byteLen,
  }
})
