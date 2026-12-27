/**
 * views.js —— 三视图索引构建（纯函数，可在 Node 里直接测）
 *
 * 口径全部照抄规格 §2.3：
 *   增量时间轴 = createdAt > 0 ? createdAt : parseInt(id.split('-')[1]) * 1000
 */
;(function (root, factory) {
  const api = factory()
  if (typeof module === 'object' && module.exports) module.exports = api
  root.HL = Object.assign(root.HL || {}, { views: api })
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict'

  const pad = (n) => String(n).padStart(2, '0')

  /** @returns {number} 毫秒时间戳 */
  /**
   * 块创建时间（ms）。
   *
   * 2026-10-25 性能：加了 WeakMap 记忆化。
   * 为什么值得：这个函数在排序里被调 O(n log n) 次 —— 时间流按天分组后每天再排、
   * 搜索结果同分再排、卡片再算相对时间。原来是「拆 id + parseInt」每次重算，
   * 2000 块排序时是几万次字符串切割；现在每块只算一次，块对象本身做 key，
   * 块被回收缓存也跟着回收，不需要手动失效。
   */
  const TS_CACHE = new WeakMap()
  function blockCreatedAt(b) {
    if (!b || typeof b !== 'object') return 0
    const hit = TS_CACHE.get(b)
    if (hit !== undefined) return hit
    let v = 0
    if (b.createdAt && b.createdAt > 0) v = b.createdAt
    else if (typeof b.id === 'string' && b.id.startsWith('hl-')) {
      const ts = parseInt(b.id.split('-')[1], 10)
      if (!Number.isNaN(ts) && ts > 0) v = ts * 1000
    }
    TS_CACHE.set(b, v)
    return v
  }

  function dayKey(ms) {
    const d = new Date(ms)
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
  }
  function monthKey(ms) {
    const d = new Date(ms)
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`
  }
  function yearKey(ms) {
    return String(new Date(ms).getFullYear())
  }

  const WEEK = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']
  function prettyDay(day) {
    const [y, m, d] = day.split('-').map(Number)
    const dt = new Date(y, m - 1, d)
    const today = new Date(); today.setHours(0, 0, 0, 0)
    const diff = Math.round((today - dt) / 86400000)
    const w = WEEK[dt.getDay()]
    if (diff === 0) return `今天 · ${w}`
    if (diff === 1) return `昨天 · ${w}`
    if (diff > 1 && diff < 7) return `${diff} 天前 · ${w}`
    return `${y} 年 ${m} 月 ${d} 日 · ${w}`
  }

  function relativeTime(ms, now) {
    if (!ms) return '—'
    const n = now || Date.now()
    const s = Math.floor((n - ms) / 1000)
    if (s < 60) return '刚刚'
    if (s < 3600) return `${Math.floor(s / 60)} 分钟前`
    if (s < 86400) return `${Math.floor(s / 3600)} 小时前`
    const d = Math.floor(s / 86400)
    if (d < 30) return `${d} 天前`
    if (d < 365) return `${Math.floor(d / 30)} 个月前`
    return `${Math.floor(d / 365)} 年前`
  }

  function fmtDate(ms) {
    if (!ms) return '—'
    const d = new Date(ms)
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
  }

  /* ------------------------------------------------------- ① 时间流 */

  /**
   * 日分组，日期倒序；组内块按时间倒序
   * @returns {Array<{day:string,count:number,blocks:object[]}>}
   */
  function buildTimeline(blocks) {
    const byDay = new Map()
    for (const b of blocks) {
      const k = dayKey(blockCreatedAt(b))
      if (!byDay.has(k)) byDay.set(k, [])
      byDay.get(k).push(b)
    }
    return Array.from(byDay.entries())
      .sort((a, b) => (a[0] < b[0] ? 1 : -1))
      .map(([day, bs]) => ({
        day,
        count: bs.length,
        blocks: bs.slice().sort((x, y) => blockCreatedAt(y) - blockCreatedAt(x)),
      }))
  }

  /* ------------------------------------------------------- ② 文件流 */

  const FILE_SORTS = [
    { key: 'blocks', label: '按块数' },
    { key: 'ctime', label: '按创建' },
    { key: 'mtime', label: '按修改' },
  ]

  /**
   * @param {object[]} files 快照 files[]
   * @param {object[]} blocks 快照 blocks[]
   * @param {string} sortBy blocks | ctime | mtime
   */
  function buildFileFlow(files, blocks, sortBy) {
    const byPath = new Map()
    for (const b of blocks) {
      if (!byPath.has(b.filePath)) byPath.set(b.filePath, [])
      byPath.get(b.filePath).push(b)
    }
    const list = files.map((f) => ({
      ...f,
      blocks: (byPath.get(f.path) || [])
        .slice()
        .sort((x, y) => (x.lineNumber ?? 1e9) - (y.lineNumber ?? 1e9) || blockCreatedAt(x) - blockCreatedAt(y)),
    }))

    const cmp = {
      blocks: (a, b) => b.blocks.length - a.blocks.length || (a.path < b.path ? -1 : 1),
      ctime: (a, b) => (b.ctime || 0) - (a.ctime || 0) || (a.path < b.path ? -1 : 1),
      mtime: (a, b) => (b.mtime || 0) - (a.mtime || 0) || (a.path < b.path ? -1 : 1),
    }[sortBy] || ((a, b) => (a.path < b.path ? -1 : 1))

    return list.sort(cmp)
  }

  /* -------------------------------------------------- ③ 文件增量流 */

  /**
   * 年 → 月 → 日 → 文档 → 当日新增块
   * @returns {Array<{year:string,count:number,months:Array}>} 年份倒序
   */
  function buildIncremental(blocks) {
    const tree = new Map() // year -> Map(month -> Map(day -> Map(path -> count)))
    for (const b of blocks) {
      const ms = blockCreatedAt(b)
      const y = yearKey(ms), m = monthKey(ms), d = dayKey(ms)
      if (!tree.has(y)) tree.set(y, new Map())
      const mm = tree.get(y)
      if (!mm.has(m)) mm.set(m, new Map())
      const dd = mm.get(m)
      if (!dd.has(d)) dd.set(d, new Map())
      const ff = dd.get(d)
      ff.set(b.filePath, (ff.get(b.filePath) || 0) + 1)
    }

    return Array.from(tree.entries())
      .sort((a, b) => (a[0] < b[0] ? 1 : -1))
      .map(([year, mm]) => {
        const months = Array.from(mm.entries())
          .sort((a, b) => (a[0] < b[0] ? 1 : -1))
          .map(([month, dd]) => {
            const days = Array.from(dd.entries())
              .sort((a, b) => (a[0] < b[0] ? 1 : -1))
              .map(([day, ff]) => {
                const files = Array.from(ff.entries())
                  .map(([path, count]) => ({ path, name: path.split('/').pop(), count }))
                  .sort((a, b) => b.count - a.count || (a.path < b.path ? -1 : 1))
                return { day, count: files.reduce((n, f) => n + f.count, 0), files }
              })
            return { month, count: days.reduce((n, d) => n + d.count, 0), days }
          })
        return { year, count: months.reduce((n, m) => n + m.count, 0), months }
      })
  }

  /** 在增量树里按面包屑路径下钻，返回当前层的数据 */
  function drillIncremental(tree, path) {
    if (!path.length) return { level: 'year', items: tree.map((y) => ({ key: y.year, label: `${y.year} 年`, count: y.count })) }
    const y = tree.find((x) => x.year === path[0])
    if (!y) return { level: 'year', items: [] }
    if (path.length === 1) return { level: 'month', items: y.months.map((m) => ({ key: m.month, label: m.month, count: m.count })) }
    const m = y.months.find((x) => x.month === path[1])
    if (!m) return { level: 'month', items: [] }
    if (path.length === 2) return { level: 'day', items: m.days.map((d) => ({ key: d.day, label: d.day, count: d.count })) }
    const d = m.days.find((x) => x.day === path[2])
    if (!d) return { level: 'day', items: [] }
    return { level: 'file', items: d.files.map((f) => ({ key: f.path, label: f.name, count: f.count })) }
  }

  /* --------------------------------------------------------- 搜索 */

  const SEARCH_SCOPES = [
    { key: 'block', label: '块正文' },
    { key: 'doc', label: '文档全文' },
    { key: 'tag', label: '标签' },
  ]

  /**
   * @param {string} scope block|doc|tag
   * @returns {{blocks:object[], docs:Array<{doc:object,hits:number}>}}
   */
  /* ------------------------------------------------------------------ 搜索索引
   *
   * 2026-10-25 性能：搜索改成「每份快照建一次索引，之后每键只做 indexOf」。
   *
   * 原来的开销在哪儿：每次按键都对全部块跑一遍
   *   `${content}\n${title}\n${note}`.toLowerCase()
   * —— 这行会为**每个块**现场拼一个长字符串、再整体转小写。
   * 2000 块的中文库，等于每次按键分配 2000 个新字符串（总量≈整份快照），
   * 手机上是每秒几十兆的内存抖动，输入就跟不上手。
   *
   * 现在：内容只小写一次并缓存；中文里没有大写字母，`/[A-Z]/` 不命中就**一个字节都不拷贝**
   * （V8 对未改变的字符串直接复用原串），所以中文库的索引几乎零额外内存。
   * 索引挂在 WeakMap 上（key = 快照对象），换快照自动丢，不用手动清。
   */
  const HAS_UPPER = /[A-Z]/
  function norm(s) {
    const str = String(s == null ? '' : s)
    return HAS_UPPER.test(str) ? str.toLowerCase() : str
  }

  const SNAP_IX = new WeakMap()
  function snapIndex(snap) {
    let ix = SNAP_IX.get(snap)
    if (ix) return ix
    const blocks = new Map()
    for (const b of (snap.blocks || [])) {
      if (!b || !b.id) continue
      blocks.set(b.id, {
        c: norm(b.content), t: norm(b.title), n: norm(b.note),
        g: (b.tags || []).map(norm),
      })
    }
    // 文档全文同样只小写一次：文档正文通常占整份快照的大头，重复小写比块更贵
    const docs = new Map()
    for (const d of (snap.docs || [])) if (d && d.path) docs.set(d.path, norm(d.text))
    ix = { blocks, docs }
    SNAP_IX.set(snap, ix)
    return ix
  }

  /** 打分：用索引里已小写的字段，不再现场转小写 */
  function scoreEntry(e, key) {
    const title = e.t, content = e.c, note = e.n, tags = e.g
    let s = 0
    // 标题命中权重最高：完全相等 > 前缀 > 包含
    if (title === key) s += 1000
    else if (title.startsWith(key)) s += 700
    else if (title.includes(key)) s += 450
    // 标签：精确命中 > 包含
    if (tags.some((t) => t === key)) s += 400
    else if (tags.some((t) => t.includes(key))) s += 260
    // 备注
    if (note.includes(key)) s += 80
    // 正文：命中频次 + 首次出现位置（越靠前越相关）
    if (content.includes(key)) {
      let cnt = 0, from = 0
      while (cnt < 20) {
        const i = content.indexOf(key, from)
        if (i < 0) break
        cnt++; from = i + key.length
      }
      s += Math.min(cnt, 10) * 22 + 12
      s += Math.max(0, 28 - Math.floor(content.indexOf(key) / 60))
    }
    return s
  }

  /** 兼容旧签名（外部没用到，留着防回归脚本直接调） */
  function scoreBlock(b, key) {
    return scoreEntry({ c: norm(b.content), t: norm(b.title), n: norm(b.note), g: (b.tags || []).map(norm) }, key)
  }

  function search(snap, q, scope) {
    const key = norm((q || '').trim())
    const res = { blocks: [], docs: [] }
    if (!key) return res
    if (!snap) return res
    const recency = (b) => blockCreatedAt(b) || 0
    const ix = snapIndex(snap)

    if (scope === 'block') {
      const scored = []
      for (const b of snap.blocks) {
        const e = ix.blocks.get(b.id)
        if (!e) continue
        // 三处 indexOf 代替原先的「拼串 + 转小写 + includes」，零分配
        if (e.c.indexOf(key) < 0 && e.t.indexOf(key) < 0 && e.n.indexOf(key) < 0) continue
        scored.push({ b, s: scoreEntry(e, key) })
      }
      // 相关性优先，同分按时间新→旧
      scored.sort((x, y) => y.s - x.s || recency(y.b) - recency(x.b))
      res.blocks = scored.map((x) => x.b)
    } else if (scope === 'tag') {
      const scored = []
      for (const b of snap.blocks) {
        const e = ix.blocks.get(b.id)
        if (!e) continue
        const tags = e.g
        if (tags.some((t) => t.includes(key))) {
          const exact = tags.some((t) => t === key) ? 2 : tags.some((t) => t.startsWith(key)) ? 1 : 0
          scored.push({ b, exact })
        }
      }
      scored.sort((x, y) => y.exact - x.exact || recency(y.b) - recency(x.b))
      res.blocks = scored.map((x) => x.b)
    } else {
      const docs = Array.isArray(snap.docs) ? snap.docs : []
      for (const d of docs) {
        let hits = 0, from = 0, at = -1
        const hay = ix.docs.get(d.path) || ''
        while (true) {
          const i = hay.indexOf(key, from)
          if (i < 0) break
          if (at < 0) at = i
          hits++
          from = i + key.length
          if (hits > 999) break
        }
        if (hits) res.docs.push({ doc: d, hits, at })
      }
      res.docs.sort((a, b) => b.hits - a.hits)
    }
    return res
  }

  /* ------------------------------------------------------ 标签树 / 筛选 */

  const UNTAGGED = '__untagged__'

  function splitTags(tags) {
    return (tags || []).map(String).filter(Boolean)
  }

  /**
   * 构建标签树（按 '/' 分层）。
   * 根节点 count = 总块数；每个子节点 count = 包含该标签（含后代）的块数；
   * 未打标签的块计入名为「未打标签」、full=UNTAGGED 的特殊子节点。
   * @returns {{name:string,full:string,count:number,children:Map<string,object>}}
   */
  function buildTagTree(blocks) {
    const root = { name: '', full: '', count: (blocks || []).length, children: new Map() }
    const ensure = (node, name) => {
      if (!node.children.has(name)) {
        node.children.set(name, {
          name,
          full: node.full ? node.full + '/' + name : name,
          count: 0,
          children: new Map(),
        })
      }
      return node.children.get(name)
    }
    const untagged = { name: '未打标签', full: UNTAGGED, count: 0, children: new Map() }
    root.children.set(UNTAGGED, untagged)

    for (const b of blocks || []) {
      const tags = splitTags(b.tags)
      if (!tags.length) { untagged.count++; continue }
      for (const t of tags) {
        const parts = t.split('/')
        let node = root
        for (const p of parts) { node = ensure(node, p); node.count++ }
      }
    }
    return root
  }

  /** 标签筛选：filter 为空 → 全过；UNTAGGED → 仅未打标签；否则标签等于或以其为前缀 */
  function matchTag(b, filter) {
    if (!filter) return true
    if (filter === UNTAGGED) return splitTags(b.tags).length === 0
    const tags = splitTags(b.tags)
    return tags.some((t) => t === filter || t.startsWith(filter + '/'))
  }

  /* --------------------------------------------------------- 统计 */

  const STATUS_KEY = {
    inbox: 'inbox', digested: 'digested', evergreen: 'evergreen', archived: 'archived',
  }
  const STATUS_LABEL = {
    inbox: '待消化', digested: '已消化', evergreen: '常青', archived: '归档', none: '未标记',
  }

  /**
   * 统计聚合（纯函数，Node 里可直接测）。
   * 已读比例由调用方用 store.readCount 计算（这里不碰 localStorage）。
   * @returns {object}
   */
  function buildStats(snap) {
    const blocks = (snap && snap.blocks) || []
    const total = blocks.length
    const months = new Map()
    const tags = new Map()
    const themes = new Map()
    const filesMap = new Map()
    const status = { inbox: 0, digested: 0, evergreen: 0, archived: 0, none: 0 }
    const daySet = new Set()
    let minMs = Infinity, maxMs = -Infinity

    for (const b of blocks) {
      const ms = blockCreatedAt(b)
      if (ms) {
        if (ms < minMs) minMs = ms
        if (ms > maxMs) maxMs = ms
        daySet.add(dayKey(ms))
        months.set(monthKey(ms), (months.get(monthKey(ms)) || 0) + 1)
      }
      const cs = (b.meta && b.meta.cardStatus) || ''
      const sk = STATUS_KEY[cs] || 'none'
      status[sk] = (status[sk] || 0) + 1
      for (const t of splitTags(b.tags)) tags.set(t, (tags.get(t) || 0) + 1)
      if (b.theme) themes.set(b.theme, (themes.get(b.theme) || 0) + 1)
      filesMap.set(b.filePath, (filesMap.get(b.filePath) || 0) + 1)
    }

    const byMonth = Array.from(months.entries())
      .sort((a, b) => (a[0] < b[0] ? -1 : 1))
      .map(([key, count]) => ({ key, count }))

    const topTags = Array.from(tags.entries())
      .sort((a, b) => b[1] - a[1]).slice(0, 10)
      .map(([tag, count]) => ({ tag, count }))

    const topThemes = Array.from(themes.entries())
      .sort((a, b) => b[1] - a[1]).slice(0, 8)
      .map(([theme, count]) => ({ theme, count }))

    const nameOf = (p) => {
      const f = (snap.files || []).find((x) => x.path === p)
      return f ? f.name : (p || '').split('/').pop()
    }
    const topFiles = Array.from(filesMap.entries())
      .sort((a, b) => b[1] - a[1]).slice(0, 8)
      .map(([path, count]) => ({ path, name: nameOf(path), count }))

    const spanDays = (minMs !== Infinity && maxMs !== -Infinity)
      ? Math.round((maxMs - minMs) / 86400000) + 1 : 0

    return {
      total,
      docs: Array.isArray(snap.docs) ? snap.docs.length : 0,
      distinctDays: daySet.size,
      spanDays,
      byMonth, topTags, topThemes, topFiles,
      status, STATUS_LABEL,
    }
  }

  return {
    blockCreatedAt, dayKey, monthKey, yearKey,
    prettyDay, relativeTime, fmtDate,
    buildTimeline, buildFileFlow, FILE_SORTS,
    buildIncremental, drillIncremental,
    search, SEARCH_SCOPES,
    UNTAGGED, buildTagTree, matchTag, splitTags,
    STATUS_LABEL, buildStats, snapIndex, scoreEntry,
  }
})
