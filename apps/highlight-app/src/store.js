/**
 * store.js —— 私有副本持久化 + 本地「已读」标记
 *
 * 规格 §5：导入 → 校验 → 原子替换私有副本（保留上一份）→ 从私有副本渲染
 * 规格 §4.3：已读只存 localStorage，键 `hl-read:<blockId>`，
 *           **禁止**写 dynamic-data.json 或任何插件文件
 * 喜欢/特别喜欢：同样只存 localStorage（键 `hl-like:<blockId>`，值 1/2），
 *           与插件侧无对应功能，不写快照、不同步
 */
;(function (root, factory) {
  const api = factory()
  if (typeof module === 'object' && module.exports) module.exports = api
  root.HL = Object.assign(root.HL || {}, { store: api })
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict'

  const K = {
    cur: 'hlb:snap:cur',
    prev: 'hlb:snap:prev',
    meta: 'hlb:src:meta',
    flip: 'hlb:flip:pos',
    flipSize: 'hlb:flip:size',
    flipPage: 'hlb:flip:page',
    tab: 'hlb:tab',
    fileSort: 'hlb:fileSort',
    flowMode: 'hlb:flowMode',
    scope: 'hlb:searchScope',
    settings: 'hlb:settings',
  }
  const READ_PREFIX = 'hl-read:'
  // 喜欢：值 '1' = 喜欢，'2' = 特别喜欢。纯 localStorage，与插件缓存隔离、不写快照
  const LIKE_PREFIX = 'hl-like:'
  // 喜欢摘要（v5 §1.2）：值 = JSON {t:标题前20字, f:来源文件名, at:标记时间}
  // 存在的意义：块被删 / 换快照之后，用户仍看得到「我喜欢过什么」，导出文件也自解释
  const LIKE_META_PREFIX = 'hl-likemeta:'
  // 孤儿（已不在当前快照里的喜欢项）保留上限，防止 localStorage 无限堆积
  const ORPHAN_CAP = 300
  // 复制次数：值 = 次数数字字符串。与喜欢同族：纯 localStorage，不写镜像/快照
  const COPY_PREFIX = 'hl-copy:'

  // v1.0 · 大快照存储：超过阈值的快照正文与上一版改存 IndexedDB，
  // 免得 cur + prev 两份把 localStorage 的约 5MB 配额撑爆（评审 P2-03）。
  // 标记键只记「当前副本在哪」，idbCache 让所有同步调用点在本次会话里照常能读。
  const SNAP_IDB_FLAG = 'hlb:snap:idb'
  const SNAP_BIG = 700000
  const idbCache = { cur: null, prev: null }
  const idbApi = () => (typeof globalThis !== 'undefined' && globalThis.HL && globalThis.HL.snapstore) || null

  const hasLS = (() => {
    try { return typeof localStorage !== 'undefined' && !!localStorage } catch { return false }
  })()

  /**
   * 喜欢 / 复制次数的内存缓存。
   *
   * 2026-10-25 性能：原先 likeLevel(id)/copyCount(id) 每调用一次就 getItem 一次，
   * 一张卡片渲染要读 2 次（列表样式还更多）。1000 张卡的整页重渲染 = 几千次同步
   * localStorage 读，典型 3~8ms 一次累加，就是「点一下要顿半秒」的来源之一。
   *
   * 现在：第一次访问时把全部 hl-like: / hl-copy: 键扫进 Map（一次），
   * 之后的写操作通过 set()/del() 自动增量更新缓存（下面 invalidateFor），
   * 所以缓存永远不会脏 —— 现有所有调用点一个都不用改。
   */
  let likeCache = null
  let copyCache = null
  // 归档集合：filteredBlocks 会**逐块**问一次 isArchived，绝不能每次去 parse JSON
  let archCache = null

  function scanPrefix(prefix) {
    const m = new Map()
    if (!hasLS) return m
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i)
        if (!k || !k.startsWith(prefix)) continue
        const id = k.slice(prefix.length)
        const v = localStorage.getItem(k)
        if (prefix === LIKE_PREFIX) m.set(id, v === '2' ? 2 : 1)
        else {
          const n = parseInt(v || '0', 10)
          if (Number.isFinite(n) && n > 0) m.set(id, n)
        }
      }
    } catch { /* 隐私模式等场景下枚举可能抛错 */ }
    return m
  }

  const likeMap = () => (likeCache || (likeCache = scanPrefix(LIKE_PREFIX)))
  const copyMap = () => (copyCache || (copyCache = scanPrefix(COPY_PREFIX)))

  /** 写入后同步缓存：保持缓存与 localStorage 一致，不需要调用方关心 */
  function invalidateFor(k, v) {
    if (!k) return
    if (likeCache && k.startsWith(LIKE_PREFIX)) {
      const id = k.slice(LIKE_PREFIX.length)
      const lv = v === '2' ? 2 : v === '1' ? 1 : 0
      if (lv) likeCache.set(id, lv); else likeCache.delete(id)
    } else if (copyCache && k.startsWith(COPY_PREFIX)) {
      const id = k.slice(COPY_PREFIX.length)
      const n = parseInt(v || '0', 10)
      if (Number.isFinite(n) && n > 0) copyCache.set(id, n); else copyCache.delete(id)
    }
  }
  function resetCaches() { likeCache = null; copyCache = null; archCache = null }

  function get(k) { try { return hasLS ? localStorage.getItem(k) : null } catch { return null } }
  function set(k, v) { try { if (hasLS) { localStorage.setItem(k, v); invalidateFor(k, v); return true } } catch { /* quota */ } return false }
  function del(k) { try { if (hasLS) { localStorage.removeItem(k); invalidateFor(k, null) } } catch { } }

  /* ------------------------------------------------------ 快照私有副本 */

  /**
   * 原子替换：先备份当前 → 再写新副本；写失败则整体回滚
   *
   * v1.0 修评审 P2-03：以前 `set(K.prev, old)` 的返回值被忽略，配额不足时
   * 「上一版快照」悄悄没写进去，而 loadSnapshot() 的回退承诺还写在文档里，
   * 用户完全看不到。现在把备份状态返回给上层，由状态条 / 数据健康页给可见提示；
   * 大文本（> SNAP_BIG）主动迁到 IndexedDB，把 localStorage 留给交互态。
   * IndexedDB 不可用时整段跳过，走原来的纯 localStorage 路径，行为不变。
   * @param {string} text
   * @param {(r:{persisted:boolean,note:string,backup:string})=>void} [onDone]
   *        大快照走 IndexedDB 是异步落盘：写失败时 onDone 会收到「未保存 / 已回退」的真实结果，
   *        调用方据此改状态条。以前这里同步返回 persisted:true，失败后用户仍以为存住了（P1-2）。
   * @returns {{persisted:boolean, note:string, backup:string, pending?:boolean}}
   */
  function saveSnapshot(text, onDone) {
    const finish = (r) => { try { onDone && onDone(r) } catch { } return r }
    if (!hasLS) return { persisted: false, note: '当前环境没有 localStorage，副本只保留在本次会话中', backup: 'none' }

    const wasIdb = get(SNAP_IDB_FLAG) === '1'
    const old = wasIdb ? idbCache.cur : get(K.cur)
    // v39 性能：同一份文本重读时不必再写 3MB（cur + prev 各 1.5MB 同步写，实测 ~10ms）。
    // 备份语义不变：内容没变，prev 里保留的仍然是「上一份不同的内容」。
    if (old === text) return { persisted: true, note: '', backup: wasIdb ? 'idb' : 'ok' }
    const oldPrev = wasIdb ? idbCache.prev : get(K.prev)

    // 大快照：异步写 IndexedDB；期间 idbCache 让同步调用点照样能读，旧代码零改动。
    const api = idbApi()
    if (text.length > SNAP_BIG && api && api.available()) {
      idbCache.cur = text
      idbCache.prev = old || oldPrev || null
      const wantPrev = (old || oldPrev) != null
      // IDB 落盘失败：先退回 localStorage（能写多少写多少），写不下就如实说没存住。
      const fallbackLS = () => {
        del(SNAP_IDB_FLAG)
        idbCache.cur = null; idbCache.prev = null
        let prevOk = false
        if (wantPrev) prevOk = set(K.prev, old || oldPrev)
        let ok = set(K.cur, text)
        if (!ok && wantPrev) { del(K.prev); ok = set(K.cur, text); if (ok) prevOk = false }
        if (!ok) {
          del(K.cur)
          if (old != null) set(K.cur, old)
          if (oldPrev != null) set(K.prev, oldPrev); else del(K.prev)
          finish({
            persisted: false,
            note: '本机副本没写进去（IndexedDB 不可用，localStorage 空间也不够），这份数据只保留在本次会话里。建议先导出「我的数据包」。',
            backup: 'none',
          })
          return
        }
        finish(prevOk || !wantPrev
          ? { persisted: true, note: '', backup: wantPrev ? 'ok' : 'none' }
          : { persisted: true, note: '本机副本已保存，但「上一版快照」备份没能写入；出问题时可能回退到更旧的一份。', backup: 'lost' })
      }
      const jobs = [api.put(K.cur, text)]
      if (idbCache.prev) jobs.push(api.put(K.prev, idbCache.prev))
      Promise.all(jobs).then((rs) => {
        if (rs.every(Boolean)) {
          del(K.cur); del(K.prev)             // 腾出 localStorage 给喜欢 / 草稿等交互态
          set(SNAP_IDB_FLAG, '1')
          finish({ persisted: true, note: '', backup: 'idb' })
        } else {
          fallbackLS()
        }
      }).catch(fallbackLS)
      return { persisted: true, note: '', backup: 'idb', pending: true }
    }

    // 从大快照换回小快照：清掉 IndexedDB 副本与标记，回到纯 localStorage
    if (wasIdb) {
      del(SNAP_IDB_FLAG)
      idbCache.cur = null; idbCache.prev = null
      if (api && api.available()) Promise.all([api.del(K.cur), api.del(K.prev)]).catch(() => { })
    }

    const wantPrev = old != null
    let prevOk = wantPrev ? set(K.prev, old) : false
    let ok = set(K.cur, text)
    let backup = wantPrev ? (prevOk ? 'ok' : 'lost') : 'none'

    // 配额紧张：上一份把空间撑爆时，删掉 prev 再给新数据一次机会（新数据优先）
    if (!ok && wantPrev) {
      del(K.prev)
      ok = set(K.cur, text)
      if (ok) { backup = 'dropped'; prevOk = false }
    }

    if (!ok) {
      // 回滚：尽力把 cur / prev 还原到写入前的状态
      del(K.cur)
      if (old != null) set(K.cur, old)
      if (oldPrev != null) set(K.prev, oldPrev); else del(K.prev)
      return {
        persisted: false,
        note: '本地存储写入失败（可能超出配额），副本只保留在本次会话中。建议导出「我的数据包」备份后清理本机数据。',
        backup: 'none',
      }
    }

    if (backup === 'lost' || backup === 'dropped') {
      return {
        persisted: true,
        note: '本次快照已保存，但本机空间不足，「上一版快照」备份未能更新；出问题时可能回退到更旧的一份。建议在「数据健康」导出一份备份。',
        backup,
      }
    }
    return { persisted: true, note: '', backup }
  }

  /**
   * 同步读取。IndexedDB 模式下先给内存缓存（本次会话一定已经填过），
   * 只有「刚启动、还没异步读出来」时才返回 needAsync，由启动流程调 loadSnapshotAsync()。
   * @returns {{text:string|null, from:'cur'|'prev'|'idb'|'none', needAsync?:boolean}}
   */
  function loadSnapshot() {
    // 内存缓存优先：大快照刚发起异步写、标记还没落定的那几十毫秒里，
    // 同步调用也必须读到「新的一份」，否则回退路径会拿到上一版。
    if (idbCache.cur) return { text: idbCache.cur, from: 'cur' }
    if (idbCache.prev) return { text: idbCache.prev, from: 'prev' }
    if (get(SNAP_IDB_FLAG) === '1') return { text: null, from: 'idb', needAsync: true }
    const cur = get(K.cur)
    if (cur) return { text: cur, from: 'cur' }
    const prev = get(K.prev)
    if (prev) return { text: prev, from: 'prev' }
    return { text: null, from: 'none' }
  }

  /** 启动流程专用：把 IndexedDB 里的副本读进内存缓存，之后同步读法照常可用 */
  async function loadSnapshotAsync() {
    const s = loadSnapshot()
    if (!s.needAsync) return s
    const api = idbApi()
    if (!api || !api.available()) return { text: null, from: 'none' }
    try {
      idbCache.cur = await api.get(K.cur)
      idbCache.prev = await api.get(K.prev)
    } catch {
      idbCache.cur = null; idbCache.prev = null
    }
    return loadSnapshot()
  }

  function clearAll() {
    del(K.cur); del(K.prev); del(K.meta); del(USAGE_DROP_KEY)
    // v1.0：大快照可能在 IndexedDB 里，一并清掉，别留「删了却还在」的残留
    del(SNAP_IDB_FLAG)
    idbCache.cur = null; idbCache.prev = null
    const api = idbApi()
    const idbDone = (api && api.available()) ? api.clear().catch(() => { }) : Promise.resolve()
    // v23 本机数据：归档 / 消息日志 / 搜索历史（同样是「App 自己的」，一并不留残留）
    del(ARCHIVE_KEY); del(LOG_KEY); del(LOG_SEEN_KEY); del(SEARCH_HIST_KEY); del(REPLY_KEY)
    // v1.1 频道：定义 / 稍后 / 不再推荐 / UI 状态也是本机数据，一并清掉。
    // 走 HL.channel.clearAll()（零依赖、有就调），不在这里硬编码键名，避免两处漂移。
    try {
      const ch = typeof globalThis !== 'undefined' && globalThis.HL && globalThis.HL.channel
      if (ch && typeof ch.clearAll === 'function') ch.clearAll()
    } catch { /* 隐私模式下忽略 */ }
    // 喜欢 / 喜欢摘要 / 已读 / 复制计数：本机数据一并清掉（设置页「清除本机数据」）
    try {
      if (hasLS) {
        const keys = []
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i)
          if (!k) continue
          if (k.startsWith(LIKE_PREFIX) || k.startsWith(LIKE_META_PREFIX)
            || k.startsWith(READ_PREFIX) || k.startsWith(COPY_PREFIX)) keys.push(k)
        }
        for (const k of keys) localStorage.removeItem(k)
      }
    } catch { /* 隐私模式下忽略 */ }
    resetCaches()   // 上面绕过 del() 直接 removeItem，缓存必须手动失效
    return idbDone
  }

  function saveMeta(meta) { set(K.meta, JSON.stringify(meta || {})) }
  function loadMeta() { try { return JSON.parse(get(K.meta) || '{}') } catch { return {} } }

  /* ------------------------------------------------------------ 已读 */

  function markRead(id, on) {
    if (!id) return
    if (on === false) del(READ_PREFIX + id)
    else set(READ_PREFIX + id, String(Date.now()))
  }
  function isRead(id) { return get(READ_PREFIX + id) != null }
  function toggleRead(id) { const v = isRead(id); markRead(id, !v); return !v }
  function readCount(ids) {
    let n = 0
    for (const id of ids) if (isRead(id)) n++
    return n
  }

  /* ------------------------------------------------------ 喜欢 / 特别喜欢 */

  /** @returns {0|1|2} 0=未喜欢 1=喜欢 2=特别喜欢 */
  function likeLevel(id) {
    if (!id) return 0
    return likeMap().get(id) || 0
  }
  /** @returns {{t:string,f:string,at:number}|null} 喜欢摘要（块被删后仍能显示"喜欢过什么"） */
  function likeMeta(id) {
    if (!id) return null
    const raw = get(LIKE_META_PREFIX + id)
    if (!raw) return null
    try {
      const o = JSON.parse(raw)
      if (!o || typeof o !== 'object') return null
      return { t: String(o.t || ''), f: String(o.f || ''), at: Number(o.at) || 0 }
    } catch { return null }
  }

  /**
   * 设置级别（0 = 取消）；返回设置后的级别
   * @param {object} [meta] {t:标题前20字, f:来源文件名} —— 只在标记时给，用于导出/孤儿展示
   */
  function setLike(id, level, meta) {
    if (!id) return 0
    const lv = level >= 2 ? 2 : level >= 1 ? 1 : 0
    if (!lv) { del(LIKE_PREFIX + id); del(LIKE_META_PREFIX + id); return 0 }
    set(LIKE_PREFIX + id, String(lv))
    const old = likeMeta(id)
    const next = {
      t: (meta && meta.t != null) ? String(meta.t).slice(0, 40) : (old ? old.t : ''),
      f: (meta && meta.f != null) ? String(meta.f) : (old ? old.f : ''),
      at: old && old.at ? old.at : Date.now(),   // 首次标记时间，更新不刷新
    }
    set(LIKE_META_PREFIX + id, JSON.stringify(next))
    return likeLevel(id)
  }
  /** 循环切换：无 → 喜欢 → 特别喜欢 → 无 */
  function cycleLike(id, meta) {
    const cur = likeLevel(id)
    return setLike(id, (cur + 1) % 3, meta)
  }
  /** 枚举全部已喜欢的块 @returns {Map<string,0|1|2>} id → 级别 */
  function allLiked() {
    // 返回副本：调用方只读遍历，但别让人误改到缓存本体
    return new Map(likeMap())
  }
  /** 枚举全部喜欢项（含摘要）@returns {Map<string,{level:number,meta:object|null}>} */
  function allLikedWithMeta() {
    const m = new Map()
    for (const [id, level] of allLiked()) m.set(id, { level, meta: likeMeta(id) })
    return m
  }

  /** 已喜欢、但不在当前快照里的（块被删 / 换了库）→ 靠摘要兜底展示 */
  function orphanLiked(liveIds) {
    const live = new Set(liveIds || [])
    const out = []
    for (const [id, o] of allLikedWithMeta()) {
      if (live.has(id)) continue
      out.push({ id, level: o.level, meta: o.meta })
    }
    return out.sort((a, b) => ((b.meta && b.meta.at) || 0) - ((a.meta && a.meta.at) || 0))
  }

  /** 手动清掉全部孤儿（设置页「清理失效的喜欢」用）@returns {number} */
  function forgetOrphans(liveIds) {
    let n = 0
    for (const o of orphanLiked(liveIds)) { del(LIKE_PREFIX + o.id); del(LIKE_META_PREFIX + o.id); n++ }
    return n
  }

  /**
   * v4 之前：换快照就把失效 id 全删。v5 §1.2 要求"块被删也看得到喜欢过什么"，
   * 所以这里**不再删标记**，只做孤儿上限淘汰（超出按标记时间淘汰最老的）。
   * @returns {{orphans:number, evicted:number}}
   */
  function pruneLikes(snap) {
    const live = new Set((snap && Array.isArray(snap.blocks) ? snap.blocks : []).map((b) => b && b.id))
    const orphans = orphanLiked(Array.from(live))
    let evicted = 0
    if (orphans.length > ORPHAN_CAP) {
      for (const o of orphans.slice(ORPHAN_CAP)) {
        del(LIKE_PREFIX + o.id); del(LIKE_META_PREFIX + o.id); evicted++
      }
    }
    return { orphans: orphans.length, evicted }
  }

  /** 导出喜欢清单（v5 §1.2-1）：一份自解释的 json，用户可自行存档 */
  function exportLikes(snap) {
    const live = new Map()
    for (const b of (snap && Array.isArray(snap.blocks) ? snap.blocks : [])) if (b && b.id) live.set(b.id, b)
    const items = []
    for (const [id, o] of allLikedWithMeta()) {
      const b = live.get(id)
      const m = o.meta || {}
      const title = b ? String(b.title || b.content || '') : (m.t || '')
      const file = b ? (b.fileName || String(b.filePath || '').split('/').pop() || '') : (m.f || '')
      items.push({
        id,
        level: o.level,                                  // 1=喜欢 2=特别喜欢
        title: String(title).replace(/\s+/g, ' ').trim().slice(0, 40),
        file,
        at: m.at || 0,
        missing: !b,                                     // true = 已不在本次快照里
      })
    }
    items.sort((a, b) => b.at - a.at)
    return JSON.stringify({
      app: 'highlight-block-reader',
      kind: 'liked-blocks',
      v: 1,
      exportedAt: Date.now(),
      vaultName: (snap && snap.vaultName) || '',
      count: items.length,
      items,
    }, null, 2)
  }

  /**
   * 导入喜欢清单（v5 §1.2-2）：同 blockId 后来者覆盖
   * @returns {{added:number, updated:number, skipped:number, total:number}}
   * @throws 格式不对就抛（调用方负责 toast）
   */
  function importLikes(text) {
    let o = null
    try { o = JSON.parse(text) } catch (e) { throw new Error('不是合法的 JSON') }
    if (!o || typeof o !== 'object') throw new Error('内容不是喜欢清单')
    const items = Array.isArray(o.items) ? o.items : null
    if (!items) throw new Error('缺少 items 字段（这不是喜欢清单文件）')
    let added = 0
    let updated = 0
    let skipped = 0
    for (const it of items) {
      if (!it || typeof it.id !== 'string' || !it.id) { skipped++; continue }
      const lv = Number(it.level) >= 2 ? 2 : Number(it.level) >= 1 ? 1 : 0
      if (!lv) { skipped++; continue }
      const had = likeLevel(it.id)
      setLike(it.id, lv, {
        t: String(it.title || '').slice(0, 40),
        f: String(it.file || ''),
      })
      if (had) updated++; else added++
    }
    return { added, updated, skipped, total: items.length }
  }

  /** 清空全部喜欢（含摘要） */
  function clearLikes() {
    let n = 0
    for (const [id] of allLiked()) { del(LIKE_PREFIX + id); del(LIKE_META_PREFIX + id); n++ }
    return n
  }

  /** ids 中达到 level 级的数量（level 省略 = 任意喜欢） */
  function likeCount(ids, level) {
    let n = 0
    for (const id of ids || []) {
      const lv = likeLevel(id)
      if (lv && (level == null || lv >= level)) n++
    }
    return n
  }

  /* ------------------------------------------------------ 复制次数（本机） */

  /** @returns {number} 该块在 App 内被复制正文的次数（0 = 没复制过） */
  function copyCount(id) {
    if (!id) return 0
    return copyMap().get(id) || 0
  }
  /** +1 并返回最新次数；无 localStorage 环境返回 0（不崩、不持久） */
  function bumpCopy(id) {
    if (!id) return 0
    const n = copyCount(id) + 1
    set(COPY_PREFIX + id, String(n))
    return hasLS ? n : 0
  }
  /** 枚举全部有复制记录的块 @returns {Map<string,number>} id → 次数 */
  function allCopyCounts() {
    return new Map(copyMap())
  }
  /** 清掉当前快照里已不存在 id 的孤儿键（导入/启动时调用，防无限堆积） */
  function pruneCopyCounts(snap) {
    if (!hasLS || !snap || !Array.isArray(snap.blocks)) return 0
    const live = new Set(snap.blocks.map((b) => b.id))
    let killed = 0
    try {
      for (const id of Array.from(allCopyCounts().keys())) {
        if (!live.has(id)) { del(COPY_PREFIX + id); killed++ }
      }
    } catch { /* 枚举失败就跳过，下次再清 */ }
    return killed
  }

  /* ------------------------------------------------------ 设置（外观/阅读） */

  /**
   * cardStyle：块卡片的呈现样式
   *   'list' = 紧凑列表（既有样式，正文三行截断，主题胶囊在顶部）
   *   'card' = 知识卡片（主题 / 标题 / 正文 / 标签 分区，附时间与字数）
   * 只影响 App 自己的渲染，与镜像数据无关。
   */
  const SET_DEFAULTS = {
    // v2.0：主题收敛为 3 套（纸页 / 雾岚 / 墨夜），每套固定深浅；卡片三档（极简 / 标准 / 精美）
    theme: 'page', mode: 'auto', fontScale: 'md', font: 'sys', cardStyle: 'card',
    topCollapsed: false, logCap: 50,
    a11yContrast: false, a11yMotion: false,
    themeOrder: [],
    themeHidden: [],
    themeAccent: {},
    themeManage: false,
    // v2.0 · 启动页默认进「数据」：不开 Obsidian 也能先看数
    startView: 'data',
  }
  const CARD_STYLES = [
    { key: 'list', name: '极简', desc: '纯文字高密度，一屏看很多块，适合快速滚动' },
    { key: 'card', name: '标准', desc: '主题 / 标题 / 正文 / 标签分区，日常阅读默认' },
    { key: 'mag', name: '精美', desc: '纸感排版与衬线标题，适合慢读与收藏' },
  ]
  function loadSettings() {
    const raw = get(K.settings)
    if (!raw) return { ...SET_DEFAULTS }
    try {
      const o = JSON.parse(raw)
      return { ...SET_DEFAULTS, ...(o && typeof o === 'object' ? o : {}) }
    } catch { return { ...SET_DEFAULTS } }
  }
  function saveSettings(patch) {
    const next = { ...loadSettings(), ...patch }
    set(K.settings, JSON.stringify(next))
    return next
  }

  /* ------------------------------------------- 镜像更新流水（本机记录） */
  /**
   * 插件每次重写「高亮块镜像」，App 这边记一笔：多了哪几块、改了哪几块、没了哪几块。
   * 来源全部是 App 自己读到的两份快照做对比 —— 只读镜像，不回写、不依赖插件额外字段。
   * 只存本机 localStorage（键 hlb:updates），上限 UPDATE_CAP 条，按时间倒序。
   */
  const UPDATE_KEY = 'hlb:updates'
  const UPDATE_CAP = 50

  /** @returns {object[]} 更新记录（新的在前） */
  function loadUpdates() {
    try {
      const o = JSON.parse(get(UPDATE_KEY) || '[]')
      return Array.isArray(o) ? o.filter((x) => x && typeof x === 'object') : []
    } catch { return [] }
  }

  /**
   * 记一笔。同一个 generatedAt 视为同一次导出 → 覆盖旧条目（避免重复读镜像刷出一堆重复项）
   * @returns {object[]} 写入后的完整列表
   */
  function pushUpdate(entry) {
    if (!entry || typeof entry !== 'object') return loadUpdates()
    const list = loadUpdates().filter((x) => !(entry.gen && x.gen === entry.gen))
    list.unshift(entry)
    const next = list.slice(0, UPDATE_CAP)
    set(UPDATE_KEY, JSON.stringify(next))
    return next
  }

  function clearUpdates() { del(UPDATE_KEY) }

  /** 汇总：累计新增 / 修改 / 删除 */
  function updateTotals() {
    let add = 0, mod = 0, del = 0
    for (const e of loadUpdates()) { add += e.addN || 0; mod += e.modN || 0; del += e.delN || 0 }
    return { add, mod, del, count: loadUpdates().length }
  }

  /* ------------------------------------------- 养成系统（桌宠 / 光 / 互动） */
  // 纯本机：不写镜像、不读插件缓存。state = { on, init, seen[], days{date:count}, pos{x,y} }
  const PET_KEY = 'hl-pet:state'
  const PET_DEFAULTS = { on: true, init: false, seen: [], days: {}, pos: null }
  const PET_CAP = 5 // 每日互动上限（防刷分）

  function loadPet() {
    const raw = get(PET_KEY)
    if (!raw) return { ...PET_DEFAULTS, seen: [], days: {} }
    try {
      const o = JSON.parse(raw)
      return {
        ...PET_DEFAULTS,
        ...(o && typeof o === 'object' ? o : {}),
        seen: Array.isArray(o && o.seen) ? o.seen : [],
        days: (o && typeof o.days === 'object' && o.days) || {},
      }
    } catch { return { ...PET_DEFAULTS, seen: [], days: {} } }
  }
  function savePet(patch) {
    const next = { ...loadPet(), ...(patch || {}) }
    set(PET_KEY, JSON.stringify(next))
    return next
  }
  /** 今日互动次数 */
  function petToday() {
    const p = loadPet()
    const k = new Date()
    const key = k.getFullYear() + '-' + String(k.getMonth() + 1).padStart(2, '0') + '-' + String(k.getDate()).padStart(2, '0')
    const n = parseInt((p.days || {})[key] || '0', 10)
    return { key, count: Number.isFinite(n) ? n : 0, cap: PET_CAP }
  }
  /** 互动一次：未超上限则 +1，@returns {{gained:number, count:number, cap:number}} */
  function petInteract() {
    const p = loadPet()
    const t = petToday()
    if (t.count >= PET_CAP) return { gained: 0, count: t.count, cap: PET_CAP }
    const days = { ...(p.days || {}) }
    days[t.key] = t.count + 1
    savePet({ days })
    return { gained: 1, count: t.count + 1, cap: PET_CAP }
  }
  /** 互动累计（跨天求和） */
  function petTotal() {
    const p = loadPet()
    let n = 0
    for (const k of Object.keys(p.days || {})) {
      const v = parseInt(p.days[k] || '0', 10)
      if (Number.isFinite(v) && v > 0) n += v
    }
    return n
  }
  const savePetPos = (x, y) => savePet({ pos: { x: Math.round(x), y: Math.round(y) } })

  /* ------------------------------------------------------ 归档（本机，软删除） */
  /**
   * 2026-11-03 · v23：镜像对 App 是只读的，用户没法删块，但「不想再看到」是真实需求。
   * 归档 = 只在本机打标记，块仍留在快照里、随时能恢复，**绝不写镜像**。
   *
   * 存成**单个 JSON 键**而不是逐块前缀键：
   *   ① 归档量级远小于喜欢，一次 parse 可接受（且已加内存缓存）；
   *   ② 导出/导入天然是一份文件，和喜欢清单同一个心智模型；
   *   ③ 带上 t/f 摘要，块被删之后归档箱里仍认得出「当初藏了什么」。
   */
  const ARCHIVE_KEY = 'hlb:archive'
  const ARCHIVE_CAP = 3000

  function parseArchive() {
    const m = new Map()
    try {
      const o = JSON.parse(get(ARCHIVE_KEY) || '{}')
      if (!o || typeof o !== 'object') return m
      for (const id of Object.keys(o)) {
        const v = o[id]
        if (!v || typeof v !== 'object') continue
        m.set(id, { ts: Number(v.ts) || 0, t: String(v.t || ''), f: String(v.f || '') })
      }
    } catch { /* 坏 JSON 当作没有归档，不影响其它功能 */ }
    return m
  }
  const archMap = () => (archCache || (archCache = parseArchive()))

  function saveArchMap(m) {
    // 超上限按归档时间淘汰最老的，防止无限增长
    if (m.size > ARCHIVE_CAP) {
      const old = Array.from(m.entries()).sort((a, b) => (a[1].ts || 0) - (b[1].ts || 0))
      for (const [id] of old.slice(0, m.size - ARCHIVE_CAP)) m.delete(id)
    }
    const o = {}
    for (const [id, v] of m) o[id] = v
    set(ARCHIVE_KEY, JSON.stringify(o))
    archCache = m
  }

  const isArchived = (id) => !!id && archMap().has(id)
  const archiveCount = () => archMap().size
  const archiveIds = () => new Set(archMap().keys())
  /** @returns {Array<{id:string,ts:number,t:string,f:string}>} 按归档时间倒序 */
  function archiveList() {
    return Array.from(archMap(), ([id, v]) => ({ id, ts: v.ts, t: v.t, f: v.f }))
      .sort((a, b) => b.ts - a.ts)
  }
  /** 归档一块；meta = {t:标题摘要, f:文件名}（只在归档时给，用于块消失后仍可辨认） */
  function setArchive(id, meta) {
    if (!id) return false
    const m = new Map(archMap())
    const old = m.get(id)
    m.set(id, {
      ts: Date.now(),
      t: String((meta && meta.t) || (old && old.t) || '').slice(0, 40),
      f: String((meta && meta.f) || (old && old.f) || ''),
    })
    saveArchMap(m)
    return true
  }
  function unarchive(id) {
    if (!id) return false
    const m = new Map(archMap())
    if (!m.delete(id)) return false
    saveArchMap(m)
    return true
  }
  function clearArchive() {
    const n = archMap().size
    del(ARCHIVE_KEY)
    archCache = null
    return n
  }

  /** 导出归档清单：与喜欢清单同构，自解释、可存档、可回灌 */
  function exportArchive(snap) {
    const live = new Map()
    for (const b of (snap && Array.isArray(snap.blocks) ? snap.blocks : [])) if (b && b.id) live.set(b.id, b)
    const items = archiveList().map((a) => {
      const b = live.get(a.id)
      const title = b ? String(b.title || b.content || '') : a.t
      return {
        id: a.id,
        at: a.ts || 0,
        title: String(title).replace(/\s+/g, ' ').trim().slice(0, 40),
        file: b ? (b.fileName || String(b.filePath || '').split('/').pop() || '') : a.f,
        missing: !b,
      }
    })
    return JSON.stringify({
      app: 'highlight-block-reader',
      kind: 'archived-blocks',
      v: 1,
      exportedAt: Date.now(),
      vaultName: (snap && snap.vaultName) || '',
      count: items.length,
      items,
    }, null, 2)
  }

  /** @returns {{added:number, updated:number, skipped:number, total:number}} */
  function importArchive(text) {
    let o = null
    try { o = JSON.parse(text) } catch { throw new Error('不是合法的 JSON') }
    if (!o || typeof o !== 'object') throw new Error('内容不是归档清单')
    const items = Array.isArray(o.items) ? o.items : null
    if (!items) throw new Error('缺少 items 字段（这不是归档清单文件）')
    const m = new Map(archMap())
    let added = 0, updated = 0, skipped = 0
    for (const it of items) {
      if (!it || typeof it.id !== 'string' || !it.id) { skipped++; continue }
      const had = m.has(it.id)
      m.set(it.id, {
        ts: Number(it.at) || Date.now(),
        t: String(it.title || '').slice(0, 40),
        f: String(it.file || ''),
      })
      if (had) updated++; else added++
    }
    saveArchMap(m)
    return { added, updated, skipped, total: items.length }
  }

  /* ------------------------------------------------------ 搜索历史（本机） */
  const SEARCH_HIST_KEY = 'hlb:searchHist'
  const SEARCH_HIST_CAP = 20

  function loadSearchHist() {
    try {
      const o = JSON.parse(get(SEARCH_HIST_KEY) || '[]')
      return Array.isArray(o) ? o.filter((x) => typeof x === 'string' && x) : []
    } catch { return [] }
  }
  /** 记一次搜索：去重（忽略大小写）+ 置顶 + 截断；太短的不记（避免留下 "a" 这种噪音） */
  function pushSearchHist(q) {
    const s = String(q || '').trim()
    if (s.length < 2) return loadSearchHist()
    const low = s.toLowerCase()
    const next = [s, ...loadSearchHist().filter((x) => x.toLowerCase() !== low)].slice(0, SEARCH_HIST_CAP)
    set(SEARCH_HIST_KEY, JSON.stringify(next))
    return next
  }
  const delSearchHist = (q) => {
    const low = String(q || '').toLowerCase()
    set(SEARCH_HIST_KEY, JSON.stringify(loadSearchHist().filter((x) => x.toLowerCase() !== low)))
  }
  function clearSearchHist() { del(SEARCH_HIST_KEY) }

  /* ------------------------------------------------------ 消息日志（本机） */
  /**
   * v23 通知中心：toast 弹完就没了，用户错过了就永远不知道「刚才发生了什么」。
   * 这里把值得回看的事件落一份，上限由设置里 logCap 决定（0 = 不留，20/50/100）。
   * 只记 App 自己的事（导入结果 / 刷新 / 归档 / 失败），不记点一下复制这种高频动作。
   */
  const LOG_KEY = 'hlb:log'
  const LOG_SEEN_KEY = 'hlb:logSeen'
  const LOG_CAPS = [0, 20, 50, 100]
  const LOG_DEFAULT_CAP = 50

  function loadLog() {
    try {
      const o = JSON.parse(get(LOG_KEY) || '[]')
      return Array.isArray(o) ? o.filter((x) => x && typeof x === 'object' && x.text) : []
    } catch { return [] }
  }
  function logCap() {
    const v = Number(loadSettings().logCap)
    return LOG_CAPS.indexOf(v) >= 0 ? v : LOG_DEFAULT_CAP
  }
  /** 记一条；cap = 0 时直接丢弃（用户在设置里关了） */
  function pushLog(entry) {
    const cap = logCap()
    if (!cap || !entry || !entry.text) return loadLog()
    const list = loadLog()
    list.unshift({
      ts: Number(entry.ts) || Date.now(),
      level: entry.level || 'info',      // info | ok | warn | err
      text: String(entry.text).slice(0, 300),
      act: entry.act || '',              // 可点的动作 key（如 'archive' / 'search'）
      actLabel: entry.actLabel || '',
    })
    const next = list.slice(0, cap)
    set(LOG_KEY, JSON.stringify(next))
    return next
  }
  function clearLog() { del(LOG_KEY); del(LOG_SEEN_KEY) }
  /** 未读数：ts 大于上次「看过」的时间戳 */
  function unreadLog() {
    const seen = Number(get(LOG_SEEN_KEY) || 0)
    let n = 0
    for (const e of loadLog()) if ((e.ts || 0) > seen) n++
    return n
  }
  function markLogSeen() { set(LOG_SEEN_KEY, String(Date.now())) }

  /* ---------------------------------------------- 回复（引用台账，v23 / B1.5） */
  /**
   * 用户真实用法：在论坛写完回复，回头才想知道"这段借了哪几张卡"。
   * 所以不存"我点过引用"，而是存**回复原文 + 自动识别出的来源**。
   *
   * 存全文（cap 200 条）而不是只存 id：没有原文就没法回看"当时怎么改的"，
   * 也没法在块被插件删掉之后还知道自己用过它。
   */
  const REPLY_KEY = 'hlb:replies'
  const REPLY_CAP = 200
  const REPLY_TEXT_MAX = 20000
  let citeCache = null

  function loadReplies() {
    try {
      const o = JSON.parse(get(REPLY_KEY) || '[]')
      return Array.isArray(o) ? o.filter((x) => x && typeof x === 'object' && x.id) : []
    } catch { return [] }
  }
  function saveReplies(list) {
    const next = list.slice(0, REPLY_CAP)
    set(REPLY_KEY, JSON.stringify(next))
    citeCache = null
    return next
  }
  /** @returns {object[]} 写入后的列表 */
  function addReply(rec) {
    if (!rec || !String(rec.text || '').trim()) return loadReplies()
    const entry = {
      id: 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      ts: Number(rec.ts) || Date.now(),
      text: String(rec.text).slice(0, REPLY_TEXT_MAX),
      src: Array.isArray(rec.src) ? rec.src.slice(0, 12).map((x) => ({
        id: String(x.id || ''), cover: Number(x.cover) || 0, hit: Number(x.hit) || 0,
      })) : [],
      ownRatio: Math.max(0, Math.min(1, Number(rec.ownRatio) || 0)),
    }
    return saveReplies([entry, ...loadReplies()])
  }
  function delReply(id) {
    if (!id) return loadReplies()
    return saveReplies(loadReplies().filter((x) => x.id !== id))
  }
  function clearReplies() { del(REPLY_KEY); citeCache = null }

  /**
   * 引用统计（派生，不单独存）：id → { n, lastTs, bestCover }
   * 派生而不是维护一个计数器：回复删掉之后计数必须跟着回去，
   * 两个真相源一定会有对不上的那天。
   */
  function citeStats() {
    if (citeCache) return citeCache
    const m = new Map()
    for (const r of loadReplies()) {
      for (const s of (r.src || [])) {
        if (!s || !s.id) continue
        const cur = m.get(s.id) || { n: 0, lastTs: 0, bestCover: 0 }
        cur.n++
        if ((r.ts || 0) > cur.lastTs) cur.lastTs = r.ts || 0
        if ((s.cover || 0) > cur.bestCover) cur.bestCover = s.cover || 0
        m.set(s.id, cur)
      }
    }
    citeCache = m
    return m
  }
  const citeCount = (id) => (id ? (citeStats().get(id) || {}).n || 0 : 0)
  /** 最常被引用的卡 @returns {Array<{id,n,lastTs,bestCover}>} */
  function topCited(k) {
    return Array.from(citeStats(), ([id, v]) => ({ id, ...v }))
      .sort((a, b) => b.n - a.n || b.lastTs - a.lastTs)
      .slice(0, k || 10)
  }

  function exportReplies() {
    return JSON.stringify({
      app: 'highlight-block-reader',
      kind: 'replies',
      v: 1,
      exportedAt: Date.now(),
      count: loadReplies().length,
      items: loadReplies(),
    }, null, 2)
  }

  /* ---------------------------------------- 引用台账（hlb:cite，记内容不只记次数） */

  /**
   * 为什么单开一张表，而不是复用 copyCount：
   * copyCount 只记「这个块被复制过几次」，记不到「复制的是哪一句、什么时候」。
   * 用户原话是「想分析我最常引用哪些卡片」——光有次数排不出时间线，也对不上具体哪一次。
   * 台账只留摘要（400 字），全文仍在只读快照里按 id 取，不复制第二份真相。
   */
  const CITE_LOG_KEY = 'hlb:cite'
  const CITE_LOG_CAP = 500
  const CITE_EXCERPT_MAX = 400
  let citeLogCache = null
  let citeFlushTimer = 0

  function loadCiteLog() {
    if (citeLogCache) return citeLogCache
    try {
      const o = JSON.parse(get(CITE_LOG_KEY) || '[]')
      citeLogCache = Array.isArray(o) ? o.filter((x) => x && typeof x === 'object' && x.id) : []
    } catch { citeLogCache = [] }
    return citeLogCache
  }

  /** 立即落盘（离开页面 / 测试要用；正常路径靠 300ms 节流） */
  function flushCiteLog() {
    if (citeFlushTimer) { clearTimeout(citeFlushTimer); citeFlushTimer = 0 }
    if (!citeLogCache) return []
    try { set(CITE_LOG_KEY, JSON.stringify(citeLogCache)) } catch { /* 配额满就丢这一批，内存里还在 */ }
    return citeLogCache
  }

  /**
   * 落一条引用记录。300ms 节流写盘：连续点复制不该每次都卡在主线程上做 JSON.stringify。
   * 内存列表同步更新，所以紧接着读能立刻看到（UI 不用等落盘）。
   */
  function pushCite(rec) {
    if (!rec || !rec.id) return loadCiteLog()
    const entry = {
      id: String(rec.id),
      ts: Number(rec.ts) || Date.now(),
      chars: Math.max(0, Number(rec.chars) || 0),
      // draft = 从写作区整份复制时记的那一笔（v26）：同样是「我真的用了这块」的证据
      mode: rec.mode === 'quote' ? 'quote' : rec.mode === 'draft' ? 'draft' : 'copy',
    }
    if (rec.title) entry.title = String(rec.title).slice(0, 120)
    if (rec.excerpt) entry.excerpt = String(rec.excerpt).slice(0, CITE_EXCERPT_MAX)
    // 引用台账顺手产出一条可写回的使用事件；整份草稿复制传 _noUsage，
    // 改由 copyDraft 写一条带完整 cardIds 的批量事件，避免逐卡拆成 N 条。
    if (!rec._noUsage) {
      pushUsageEvent({
        draftId: rec.draftId || loadDraftId(),
        cardIds: rec.cardIds || [entry.id],
        mode: entry.mode,
        ts: entry.ts,
        title: rec.title,
      })
    }
    citeLogCache = [entry, ...loadCiteLog()].slice(0, CITE_LOG_CAP)
    if (citeFlushTimer) clearTimeout(citeFlushTimer)
    citeFlushTimer = setTimeout(() => { citeFlushTimer = 0; flushCiteLog() }, 300)
    return citeLogCache
  }

  /** 某块在台账里的记录（新 → 旧） */
  function citeLogFor(id) {
    if (!id) return []
    return loadCiteLog().filter((x) => x.id === id)
  }

  /** 台账口径的引用次数（区别于 citeCount：那个数的是「回复里引用」，这个是「复制/引用动作」） */
  function citeLogTop(k) {
    const m = new Map()
    for (const x of loadCiteLog()) m.set(x.id, (m.get(x.id) || 0) + 1)
    return Array.from(m, ([id, n]) => ({ id, n })).sort((a, b) => b.n - a.n).slice(0, k || 10)
  }

  function clearCiteLog() {
    del(CITE_LOG_KEY)
    citeLogCache = []
    if (citeFlushTimer) { clearTimeout(citeFlushTimer); citeFlushTimer = 0 }
  }

  /* ---------------------------------------------------- 闪念收集箱（hlb:notes） */

  /**
   * 闪念 = 本机可写的一层，跟镜像完全隔离：它不进快照、不改任何 md。
   * 闭环靠「导出成插件块格式 + 你手动粘贴」——那一步之前，它只能出 App 就消失。
   */
  const NOTE_KEY = 'hlb:notes'
  const NOTE_CAP = 300
  const NOTE_BODY_MAX = 20000
  const NOTE_THEME_DEF = '笔记'

  function loadNotes() {
    try {
      const o = JSON.parse(get(NOTE_KEY) || '[]')
      return Array.isArray(o) ? o.filter((x) => x && typeof x === 'object' && x.id) : []
    } catch { return [] }
  }
  function saveNotes(list) {
    const next = list.slice(0, NOTE_CAP)
    set(NOTE_KEY, JSON.stringify(next))
    return next
  }
  /** 标签归一：去掉前导 #、去空、去重、限 12 个（插件侧同样只认正文内联 #tag） */
  function normTags(v) {
    const arr = Array.isArray(v) ? v : String(v || '').split(/[\s,，]+/)
    const out = []
    for (const t of arr) {
      const s = String(t || '').replace(/^#+/, '').trim()
      if (s && out.indexOf(s) < 0) out.push(s)
    }
    return out.slice(0, 12)
  }
  function mkNoteId(ts) {
    return 'n' + (ts || Date.now()).toString(36) + Math.random().toString(36).slice(2, 6)
  }
  function normSrc(src) {
    if (!src || !src.blockId) return null
    return {
      blockId: String(src.blockId),
      doc: String(src.doc || ''),
      line: Number(src.line) || 0,
      date: Number(src.date) || 0,
      title: String(src.title || '').slice(0, 120),
    }
  }
  /** @returns {object[]} 写入后的列表（空正文直接忽略，不建空闪念） */
  function addNote(rec) {
    const body = String((rec && rec.body) || '').replace(/\r\n/g, '\n').trim()
    if (!body) return loadNotes()
    const ts = Number(rec.ts) || Date.now()
    const entry = {
      id: (rec && rec.id) || mkNoteId(ts),
      ts,
      upd: ts,
      body: body.slice(0, NOTE_BODY_MAX),
      theme: String((rec && rec.theme) || NOTE_THEME_DEF).trim() || NOTE_THEME_DEF,
      tags: normTags(rec && rec.tags),
      src: normSrc(rec && rec.src),
      exportedAt: 0,
    }
    return saveNotes([entry, ...loadNotes()])
  }
  function updNote(id, patch) {
    if (!id) return loadNotes()
    const p = patch || {}
    return saveNotes(loadNotes().map((x) => {
      if (x.id !== id) return x
      const next = Object.assign({}, x, { upd: Date.now() })
      if (p.body != null) next.body = String(p.body).replace(/\r\n/g, '\n').trim().slice(0, NOTE_BODY_MAX)
      if (p.theme != null) next.theme = String(p.theme).trim() || NOTE_THEME_DEF
      if (p.tags != null) next.tags = normTags(p.tags)
      if (p.src !== undefined) next.src = normSrc(p.src)
      return next
    }))
  }
  function delNote(id) { return id ? saveNotes(loadNotes().filter((x) => x.id !== id)) : loadNotes() }
  /** 导出成功后打时间戳，列表上就能标「已导出」（没导出过的才需要提醒） */
  function markNotesExported(ids) {
    const want = new Set(ids || [])
    const ts = Date.now()
    return saveNotes(loadNotes().map((x) => (want.has(x.id) ? Object.assign({}, x, { exportedAt: ts }) : x)))
  }
  function clearNotes() { del(NOTE_KEY) }
  /** 某个块被写成过几条闪念（详情页/卡片上显示，回答「我在哪儿写过它」） */
  function noteCountFor(blockId) {
    if (!blockId) return 0
    return loadNotes().filter((x) => x.src && x.src.blockId === blockId).length
  }

  /* -------------------------------------------------- 写作区（hlb:draft）
   *
   * 场景：先在论坛写完，回头才想「这段是借了哪几张卡」。
   * 所以不做「复制时记一笔」的手动台账 —— 用户不会点那个按钮。
   * 做法是：挑几张卡 → 正文按顺序汇进一个可编辑草稿 → 复制时自动记引用。
   *
   * 三条硬约定：
   *   1. **编号不进正文**：src 记 id / 顺序 / 字数，正文里只有文字，
   *      粘去论坛不会有「[1]」这种人肉标记（那句原话就是这么要求的）。
   *   2. 正文归用户：一旦落进 text 就是用户的草，移除来源卡不自动删正文属于预期内
   *      （见 draftRemove 的 tryDrop：只有原文还整段躺着才顺手摘掉）。
   *   3. 大文本不进 localStorage 之外的地方：上限 200k 字符，与单篇正文同口径。
   */
  const DRAFT_KEY = 'hlb:draft'
  const DRAFT_CAP = 60
  const DRAFT_TEXT_MAX = 200000

  /* ---------------------------------------------- 回复草稿 / 使用事件（P1 §7.6）
   * draftId 单独存一个 key：清空写作区只删正文，同时换一个 id，
   * 于是「同一草稿生命周期内复用、清空后重新开始」有明确边界。
   * usage 事件是写回插件的**唯一载荷**：只有编号集合 / 时间 / 模式，
   * 不带正文、不带聚合值；聚合由插件按 (source,draftId,cardId,mode) 重算。
   */
  const DRAFT_ID_KEY = 'hlb:draftId'
  const USAGE_KEY = 'hlb:usage'
  const USAGE_CAP = 500
  // 队列满了被挤掉的最早事件数：以前 slice 掉就没了，用户完全不知道（P3-7）
  const USAGE_DROP_KEY = 'hlb:usage:dropped'

  function newDraftId() {
    return 'app-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8)
  }
  function loadDraftId() {
    let id = ''
    try { id = String(get(DRAFT_ID_KEY) || '') } catch { id = '' }
    if (!id) { id = newDraftId(); set(DRAFT_ID_KEY, id) }
    return id
  }
  function loadUsageEvents() {
    try {
      const o = JSON.parse(get(USAGE_KEY) || '[]')
      return Array.isArray(o)
        ? o.filter((x) => x && typeof x === 'object' && x.draftId && Array.isArray(x.cardIds))
        : []
    } catch { return [] }
  }
  function pushUsageEvent(ev) {
    if (!ev || !Array.isArray(ev.cardIds) || !ev.cardIds.length) return loadUsageEvents()
    const entry = {
      draftId: String(ev.draftId || loadDraftId()),
      cardIds: Array.from(new Set(ev.cardIds.map(String).filter(Boolean))).sort(),
      mode: ev.mode === 'quote' ? 'quote' : ev.mode === 'draft' ? 'draft' : 'copy',
      ts: Number(ev.ts) || Date.now(),
    }
    if (ev.title) entry.title = String(ev.title).slice(0, 120)
    const list = loadUsageEvents()
    const key = entry.draftId + '|' + entry.cardIds.join(',') + '|' + entry.mode
    if (list.some((x) => x.draftId + '|' + (x.cardIds || []).join(',') + '|' + x.mode === key)) return list
    const next = [entry, ...list].slice(0, USAGE_CAP)
    if (list.length >= USAGE_CAP) {
      // 新事件永远优先；被挤掉的是最老的一条。记下来，让界面能说清「丢了 N 条」。
      set(USAGE_DROP_KEY, String((Number(get(USAGE_DROP_KEY)) || 0) + 1))
    }
    set(USAGE_KEY, JSON.stringify(next))
    return next
  }
  function loadUsageDropped() { return Number(get(USAGE_DROP_KEY)) || 0 }
  function clearUsageDropped() { del(USAGE_DROP_KEY) }
  /** 只有当批事件「真的导出过一次」才允许清，避免把没递交的记录一起抹掉 */
  const USAGE_EXPORT_KEY = 'hlb:usage:exportedAt'
  function markUsageExported(at) {
    const t = Number(at) || Date.now()
    set(USAGE_EXPORT_KEY, String(t))
    return t
  }
  function loadUsageExportedAt() { return Number(get(USAGE_EXPORT_KEY)) || 0 }
  /**
   * 清空待递交队列。传 beforeTs 只清「那次导出之前」的事件，
   * 导出之后新产生的事件保留 —— 否则用户导出完继续用，一点清空就把新记录也删了。
   */
  function clearUsageEvents(beforeTs) {
    const t = Number(beforeTs) || 0
    del(USAGE_DROP_KEY)   // 已导出 / 清空即视为已知晓，被挤掉的旧事件不再重复提醒
    if (!t) { del(USAGE_KEY); return [] }
    const keep = loadUsageEvents().filter((x) => (Number(x.ts) || 0) > t)
    if (keep.length) set(USAGE_KEY, JSON.stringify(keep)); else del(USAGE_KEY)
    return keep
  }

  /* ------------------------------------------------ 导出批次台账（v39）
   * 旧版只记「上次导出时刻」一个数字，多次导出后无法回答
   * 「哪一批交了、哪一批还没被插件合并」。而 APK 的 SAF 是只读授权，
   * App 扫不到 usage-ack/ 目录 —— 唯一能确认的办法是把回执文件导进来，
   * 和这里记的文件名 / 条数 / 内容 hash 对上。
   * 台账只存本机 localStorage，不写镜像，不给契约加字段。
   */
  const USAGE_BATCH_KEY = 'hlb:usage:batches'
  const USAGE_BATCH_CAP = 40

  function loadUsageBatches() {
    try {
      const o = JSON.parse(get(USAGE_BATCH_KEY) || '[]')
      return Array.isArray(o) ? o.filter((x) => x && typeof x === 'object' && x.file) : []
    } catch { return [] }
  }

  function recordUsageBatch(b) {
    if (!b || !b.file) return loadUsageBatches()
    // 同一份内容重复导出（文件名 = 内容 hash）只留一条，不制造假批次
    const list = loadUsageBatches().filter((x) => x.file !== b.file)
    list.unshift({
      file: String(b.file).slice(0, 160),
      count: Number(b.count) || 0,
      hash: String(b.hash || '').slice(0, 16),
      at: Number(b.at) || Date.now(),
      maxTs: Number(b.maxTs) || 0,
      status: 'pending',
    })
    set(USAGE_BATCH_KEY, JSON.stringify(list.slice(0, USAGE_BATCH_CAP)))
    return loadUsageBatches()
  }

  /**
   * 对上插件写的 usage-ack/<同名>.json。
   * 契约 §7.6 §2：{ file, status, appliedAt, accepted, skipped, conflicts[], reason?, hash?, received? }
   * v1.1 起：回执若带 hash（文件名里的 8 位）/ received（信封里的 events 条数），
   * 就先和本机批次对账；对不上只标 warn，绝不假装已合并。
   * 老回执没有这两个字段时退回「只认文件名」，并在回执里记 verified:false。
   */
  function markBatchAcked(ack) {
    if (!ack || typeof ack !== 'object') return { ok: false, reason: '不是 JSON 对象' }
    const file = String(ack.file || '').split(/[\\/]/).pop()
    if (!file) return { ok: false, reason: '回执里没有 file 字段' }
    const list = loadUsageBatches()
    const i = list.findIndex((x) => x.file === file)
    const row = i >= 0 ? list[i] : { file, count: 0, hash: '', at: 0, maxTs: 0 }
    const st = String(ack.status || '').toLowerCase()
    let status = /ok|applied|done|success|partial/.test(st) ? 'acked' : 'warn'
    if (st === 'rejected') status = 'warn'

    const ackHash = String(ack.hash || '').toLowerCase().trim()
    const ackN = Number(ack.received)
    const ownHash = String(row.hash || '').toLowerCase()
    let hashOk = false
    let countOk = false
    let mismatch = ''
    if (ackHash) {
      // 批次存的是 sha256 前 16 位；回执只带文件名里的前 8 位
      if (ownHash && ownHash.indexOf(ackHash) !== 0) {
        status = 'warn'
        mismatch = `回执 hash ${ackHash} 与本批 ${ownHash.slice(0, 8)} 对不上`
      } else if (ownHash) {
        hashOk = true
      }
    }
    if (!mismatch && Number.isFinite(ackN) && ackN > 0 && row.count > 0) {
      if (ackN !== row.count) {
        status = 'warn'
        mismatch = `回执条数 ${ackN} 与本批 ${row.count} 对不上`
      } else {
        countOk = true
      }
    }
    const verified = hashOk && countOk

    row.status = status
    row.ack = {
      status: String(ack.status || '').slice(0, 40),
      appliedAt: Number(ack.appliedAt) || 0,
      accepted: Number(ack.accepted) || 0,
      skipped: Number(ack.skipped) || 0,
      conflicts: Array.isArray(ack.conflicts) ? ack.conflicts.length : 0,
      reason: String(ack.reason || '').slice(0, 160),
      hash: ackHash.slice(0, 16),
      received: Number.isFinite(ackN) ? ackN : 0,
      verified,
      mismatch: mismatch.slice(0, 160),
    }
    if (i >= 0) list[i] = row; else list.unshift(row)
    set(USAGE_BATCH_KEY, JSON.stringify(list.slice(0, USAGE_BATCH_CAP)))
    return { ok: true, matched: i >= 0, row, verified, hashOk, countOk, mismatch }
  }

  function usageBatchSummary() {
    const list = loadUsageBatches()
    return {
      total: list.length,
      pending: list.filter((x) => x.status !== 'acked').length,
      acked: list.filter((x) => x.status === 'acked').length,
      list,
    }
  }

  function cleanDraftSrc(list) {
    if (!Array.isArray(list)) return []
    const out = []
    for (let i = 0; i < list.length && out.length < DRAFT_CAP; i++) {
      const x = list[i]
      if (!x || !x.id) continue
      const addAt = Number(x.addAt) || 0
      out.push({
        id: String(x.id),
        addAt,
        theme: String(x.theme || '').slice(0, 40),
        chars: Number(x.chars) || 0,
        occ: x.occ != null && x.occ !== '' ? String(x.occ) : (String(addAt || 1) + '-' + i),
        note: String(x.note || '').slice(0, 200),
        rawLen: Math.max(0, Number(x.rawLen) || 0),
        auto: !!x.auto,
        refOnly: !!x.refOnly,
      })
    }
    return out
  }

  function draftToolsApi() {
    const g = (typeof globalThis !== 'undefined' && globalThis.HL) ? globalThis.HL.draftTools : null
    return g || null
  }

  const draftEmpty = () => ({ text: '', src: [], updatedAt: 0, copiedAt: 0, draftId: loadDraftId(), libId: '', title: '' })

  function loadDraft() {
    try {
      const o = JSON.parse(get(DRAFT_KEY) || 'null')
      if (!o || typeof o !== 'object') return draftEmpty()
      return {
        text: typeof o.text === 'string' ? o.text : '',
        src: cleanDraftSrc(o.src),
        updatedAt: Number(o.updatedAt) || 0,
        copiedAt: Number(o.copiedAt) || 0,
        draftId: loadDraftId(),
        libId: o.libId ? String(o.libId) : '',
        title: typeof o.title === 'string' ? String(o.title).slice(0, 40) : '',
      }
    } catch { return draftEmpty() }
  }

  function saveDraft(d) {
    const cur = loadDraft()
    const out = {
      text: String(d && d.text != null ? d.text : cur.text).slice(0, DRAFT_TEXT_MAX),
      src: Array.isArray(d && d.src) ? cleanDraftSrc(d.src) : cur.src,
      updatedAt: Date.now(),
      copiedAt: Number(d && d.copiedAt != null ? d.copiedAt : cur.copiedAt) || 0,
      libId: d && d.libId != null ? String(d.libId || '') : cur.libId,
      title: d && d.title != null ? String(d.title || '').slice(0, 40) : cur.title,
    }
    set(DRAFT_KEY, JSON.stringify(out))
    // 已入草稿库的稿：自动保存时同步更新库里的那一篇，库与编辑区永远是同一份最新内容
    if (out.libId) draftLibUpsert({ lid: out.libId, title: out.title, text: out.text, src: out.src })
    return out
  }

  /** 追加一张卡：正文按「空行分隔」接在末尾，同时把来源记进 src（重复加入不重复追加） */
  function draftAppend(block, body) {
    const d = loadDraft()
    if (!block || !block.id) return { draft: d, added: false, reason: 'no-block' }
    if (d.src.some((x) => x.id === String(block.id))) return { draft: d, added: false, reason: 'dup' }
    const bodyText = String(body != null ? body : (block.content || '')).replace(/\r\n/g, '\n').trim()
    if (!bodyText) return { draft: d, added: false, reason: 'empty' }
    const text = d.text.trim() ? d.text.replace(/\s+$/, '') + '\n\n' + bodyText : bodyText
    const now = Date.now()
    const src = d.src.concat([{
      id: String(block.id),
      addAt: now,
      theme: String(block.theme || '').slice(0, 40),
      chars: bodyText.replace(/\s/g, '').length,
      occ: String(now) + '-a',
      note: '',
      rawLen: bodyText.length,
      auto: false,
    }])
    return { draft: saveDraft({ text, src }), added: true }
  }

  /**
   * C1 光标处插入片段（允许同卡多次引用，每次一条独立 occ 的 src）：
   *  - mode='block'（默认）段落插入 / 'inline' 句中插入
   *  - pos/end 不传时默认追加到文末
   *  - 防连点：同一 id 在上一次插入后 800ms 内重复触发且片段仍在正文里，忽略本次
   */
  function draftInsertSnippet(block, body, opts) {
    const o = opts || {}
    const d = loadDraft()
    if (!block || !block.id) return { draft: d, added: false, reason: 'no-block' }
    const snippet = String(body != null ? body : (block.content || '')).replace(/\r\n/g, '\n').trim()
    if (!snippet) return { draft: d, added: false, reason: 'empty' }
    const now = Number(o.now) || Date.now()
    const prevAt = d.src.reduce((m, x) => (x.id === String(block.id) ? Math.max(m, x.addAt) : m), 0)
    if (prevAt && now - prevAt < 800 && d.text.indexOf(snippet) >= 0) {
      return { draft: d, added: false, reason: 'debounce' }
    }
    let res
    const dt = draftToolsApi()
    const pos = o.pos != null ? Number(o.pos) : d.text.length
    const end = o.end != null ? Number(o.end) : pos
    if (dt && dt.computeInsert) {
      res = dt.computeInsert(d.text, snippet, pos, end, { mode: o.mode || 'block' })
    } else {
      const a = Math.max(0, Math.min(d.text.length, pos))
      const b = Math.max(a, Math.min(d.text.length, end))
      const sep = a === 0 || /\n\n$/.test(d.text.slice(0, a)) ? '' : '\n\n'
      const piece = sep + snippet
      res = { text: d.text.slice(0, a) + piece + d.text.slice(b), caret: a + piece.length, rawInserted: piece }
    }
    const item = {
      id: String(block.id),
      addAt: now,
      theme: String(block.theme || '').slice(0, 40),
      chars: snippet.replace(/\s/g, '').length,
      occ: String(now) + '-' + Math.random().toString(36).slice(2, 6),
      note: String(o.note || '').slice(0, 200),
      rawLen: String(block.content || '').length,
      auto: false,
    }
    const saved = saveDraft({ text: res.text.slice(0, DRAFT_TEXT_MAX), src: d.src.concat([item]) })
    return { draft: saved, added: true, occ: item.occ, caret: res.caret, rawInserted: res.rawInserted }
  }

  /** 引用模式插入（不复制原文）：正文只存 `〔引:id|短标题〕` token，导出/复制时再展开全文 */
  function draftInsertRef(block, opts) {
    const d = loadDraft()
    if (!block || !block.id) return { draft: d, added: false, reason: 'no-block' }
    const dt = draftToolsApi()
    const token = dt && dt.makeBlockRefToken ? dt.makeBlockRefToken(block) : `〔引:${String(block.id)}|引用〕`
    if (!token) return { draft: d, added: false, reason: 'empty' }
    const o = opts || {}
    const now = Number(o.now) || Date.now()
    const prevAt = d.src.reduce((m, x) => (x.id === String(block.id) && x.refOnly ? Math.max(m, x.addAt) : m), 0)
    if (prevAt && now - prevAt < 800 && d.text.indexOf(token) >= 0) return { draft: d, added: false, reason: 'debounce' }
    let res
    const pos = o.pos != null ? Number(o.pos) : d.text.length
    const end = o.end != null ? Number(o.end) : pos
    if (dt && dt.computeInsert) res = dt.computeInsert(d.text, token, pos, end, { mode: o.mode || 'block' })
    else res = { text: d.text + token, caret: d.text.length + token.length, rawInserted: token }
    const item = {
      id: String(block.id), addAt: now, theme: String(block.theme || '').slice(0, 40),
      chars: 0, occ: String(now) + '-r' + Math.random().toString(36).slice(2, 6),
      note: String(o.note || '').slice(0, 200), rawLen: String(block.content || '').length,
      auto: false, refOnly: true,
    }
    const saved = saveDraft({ text: res.text.slice(0, DRAFT_TEXT_MAX), src: d.src.concat([item]) })
    return { draft: saved, added: true, occ: item.occ, caret: res.caret, rawInserted: res.rawInserted, token }
  }

  /** 批量登记来源条目（entries: [{block, snippet, note, occ}]），不改 text（配合 DOM setRangeText 原子同步） */
  function draftAddSrcEntries(entries) {
    const cur = loadDraft()
    const list = Array.isArray(entries) ? entries : []
    const now = Date.now()
    const added = []
    list.forEach((e, i) => {
      if (!e || !e.block || !e.block.id || cur.src.length + added.length >= DRAFT_CAP) return
      const snippet = String(e.snippet != null ? e.snippet : (e.block.content || '')).replace(/\r\n/g, '\n').trim()
      added.push({
        id: String(e.block.id),
        addAt: now + i,
        theme: String(e.block.theme || '').slice(0, 40),
        chars: e.refOnly ? 0 : snippet.replace(/\s/g, '').length,
        occ: e.occ != null && e.occ !== '' ? String(e.occ) : (String(now + i) + '-' + Math.random().toString(36).slice(2, 6)),
        note: String(e.note || '').slice(0, 200),
        rawLen: String(e.block.content || '').length,
        auto: !!e.auto,
        refOnly: !!e.refOnly,
      })
    })
    if (!added.length) return { draft: cur, added: 0 }
    const saved = saveDraft({ src: cur.src.concat(added) })
    return { draft: saved, added: added.length, items: added }
  }

  /** 只删某一条来源记录（按下标），正文一个字不动（同卡多次引用时精确移除单条） */
  function draftRemoveOne(srcIndex) {
    const d = loadDraft()
    const idx = Number(srcIndex)
    if (!Number.isInteger(idx) || idx < 0 || idx >= d.src.length) return { draft: d, removed: false }
    const next = d.src.filter((_, i) => i !== idx)
    return { draft: saveDraft({ src: next }), removed: true }
  }

  /** C3 写后识别补来源清单：只增不删、已有同 id 完全不碰（不双计、不重复加） */
  function draftMergeSources(blocks, opts) {
    const o = opts || {}
    const d = loadDraft()
    const have = new Set(d.src.map((x) => String(x.id)))
    const addedIds = []
    const extra = []
    const now = Date.now()
    const list = Array.isArray(blocks) ? blocks : []
    for (let i = 0; i < list.length; i++) {
      const b = list[i]
      if (!b || !b.id || have.has(String(b.id))) continue
      if (d.src.length + extra.length >= DRAFT_CAP) break
      const raw = String(b.content || '').replace(/\r\n/g, '\n').trim()
      have.add(String(b.id))
      addedIds.push(String(b.id))
      extra.push({
        id: String(b.id),
        addAt: now + i,
        theme: String(b.theme || '').slice(0, 40),
        chars: raw.replace(/\s/g, '').length,
        occ: String(now) + '-m' + i,
        note: String((o.notes && o.notes[b.id]) || '').slice(0, 200),
        rawLen: raw.length,
        auto: o.auto !== false,
      })
    }
    if (!extra.length) return { draft: d, addedIds }
    return { draft: saveDraft({ src: d.src.concat(extra) }), addedIds }
  }

  /**
   * 移除一张来源卡。
   * tryDrop：如果它的原文还整段躺在草稿里（用户没改过那一段），顺手摘掉 + 收拾多余空行；
   * 改过就只摘来源记录，正文一个字都不动 —— 那是用户的草，不能替他删。
   */
  function draftRemove(id, tryDrop) {
    const d = loadDraft()
    if (!id) return { draft: d, dropped: false }
    let text = d.text
    let dropped = false
    const refRe = new RegExp('〔引:' + String(id).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?:\\|[^〕\\n]*)?〕', 'g')
    if (refRe.test(text)) {
      text = text.replace(refRe, '').replace(/\n{3,}/g, '\n\n').replace(/^\n+/, '').replace(/\s+$/, '')
      dropped = true
    }
    const raw = String(tryDrop || '').replace(/\r\n/g, '\n').trim()
    if (raw && text.indexOf(raw) >= 0) {
      text = text.replace(raw, '')
      text = text.replace(/\n{3,}/g, '\n\n').replace(/^\n+/, '').replace(/\s+$/, '')
      dropped = true
    }
    return { draft: saveDraft({ text, src: d.src.filter((x) => x.id !== id) }), dropped }
  }

  /* ── C4 最近草稿保险箱（hlb:draft:history，上限 10 篇）与最近使用素材（hlb:draft:recent） ── */
  const DRAFT_HIST_KEY = 'hlb:draft:history'
  const DRAFT_RECENT_KEY = 'hlb:draft:recent'
  const DRAFT_FMT_PREFS_KEY = 'hlb:draft:fmtPrefs'

  function loadDraftHistory() {
    try {
      const arr = JSON.parse(get(DRAFT_HIST_KEY) || '[]')
      if (!Array.isArray(arr)) return []
      return arr.filter((x) => x && x.hid && typeof x.text === 'string').map((x) => ({
        hid: String(x.hid), title: String(x.title || '未命名草稿').slice(0, 40),
        text: x.text, src: cleanDraftSrc(x.src),
        updatedAt: Number(x.updatedAt) || 0, archivedAt: Number(x.archivedAt) || 0,
      })).slice(0, 10)
    } catch { return [] }
  }
  function saveDraftHistory(list) {
    const arr = (Array.isArray(list) ? list : []).slice(0, 10)
    set(DRAFT_HIST_KEY, JSON.stringify(arr))
    return arr
  }
  function archiveCurrentDraftNow(now) {
    const cur = loadDraft()
    const dt = draftToolsApi()
    const ts = Number(now) || Date.now()
    let next
    if (dt && dt.archiveCurrentDraft) next = dt.archiveCurrentDraft(cur, loadDraftHistory(), ts)
    else {
      if (!cur.text.trim()) return loadDraftHistory()
      const prev = loadDraftHistory()
      if (prev[0] && prev[0].text === cur.text) return prev
      next = [{ hid: 'h' + ts.toString(36), title: cur.text.trim().slice(0, 24), text: cur.text, src: cur.src, updatedAt: cur.updatedAt, archivedAt: ts }].concat(prev).slice(0, 10)
    }
    return saveDraftHistory(next)
  }

  /** 归档当前稿并开启新一轮（新 draftId）。已在草稿库里的稿库内已是最新，只备份未入库的稿 */
  function draftArchiveAndNew() {
    const cur = loadDraft()
    if (!cur.libId) archiveCurrentDraftNow()
    return draftClear()
  }

  /** 恢复指定历史稿：先把当前未入库的稿自动存进历史箱，再换新 draftId 恢复正文与 src */
  function restoreDraftHistory(hid) {
    const item = loadDraftHistory().find((x) => x.hid === hid)
    if (!item) return null
    if (!loadDraft().libId) archiveCurrentDraftNow()
    const cleared = draftClear() // 先清空并换新 draftId，避免沿用上一篇生命周期
    saveDraft({ text: item.text, src: item.src, title: '' })
    return loadDraft()
  }

  function deleteDraftHistory(hid) {
    return saveDraftHistory(loadDraftHistory().filter((x) => x.hid !== hid))
  }

  /* ── 草稿库（hlb:draft:lib）：用户主动保存的稿，不自动淘汰；编辑区打开的那一篇与库内同 lid 同步 ── */
  const DRAFT_LIB_KEY = 'hlb:draft:lib'
  const DRAFT_LIB_CAP = 60

  function loadDraftLib() {
    try {
      const arr = JSON.parse(get(DRAFT_LIB_KEY) || '[]')
      if (!Array.isArray(arr)) return []
      return arr.filter((x) => x && x.lid && typeof x.text === 'string').map((x) => ({
        lid: String(x.lid), title: String(x.title || '未命名草稿').slice(0, 40),
        text: x.text, src: cleanDraftSrc(x.src),
        createdAt: Number(x.createdAt) || 0, savedAt: Number(x.savedAt) || 0, updatedAt: Number(x.updatedAt) || 0,
      }))
    } catch { return [] }
  }
  function saveDraftLib(list) {
    const arr = (Array.isArray(list) ? list : []).slice(0, DRAFT_LIB_CAP)
    set(DRAFT_LIB_KEY, JSON.stringify(arr))
    return arr
  }
  function draftLibTitleOf(d, title) {
    const dt = draftToolsApi()
    const t = String(title || '').trim().slice(0, 40)
    if (t) return t
    if (dt && dt.buildDraftTitle) return dt.buildDraftTitle(String((d && d.text) || ''))
    return '未命名草稿'
  }
  /** 按 lid 写入/更新库内一篇（保持原创建时间与位置） */
  function draftLibUpsert(entry) {
    const e = entry || {}
    if (!e.lid) return loadDraftLib()
    const cur = loadDraftLib()
    const now = Date.now()
    const prev = cur.find((x) => x.lid === String(e.lid))
    const item = {
      lid: String(e.lid), title: draftLibTitleOf(e, e.title),
      text: String(e.text || '').slice(0, DRAFT_TEXT_MAX), src: cleanDraftSrc(e.src),
      createdAt: prev ? prev.createdAt : (Number(e.createdAt) || now),
      savedAt: Number(e.savedAt) || (prev ? prev.savedAt : now),
      updatedAt: now,
    }
    const next = prev ? cur.map((x) => (x.lid === item.lid ? item : x)) : [item].concat(cur)
    return saveDraftLib(next)
  }
  /** 把当前稿存入草稿库：已入库则原地更新；返回 { ok, lid, title, count, reason } */
  function draftLibSave(title) {
    const d = loadDraft()
    if (!d.text.trim() && !d.src.length) return { ok: false, reason: 'empty', count: loadDraftLib().length }
    const lid = d.libId || ('l' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6))
    const t = String(title || '').trim().slice(0, 40)
    const list = draftLibUpsert({ lid, title: t || d.title, text: d.text, src: d.src })
    saveDraft({ libId: lid, title: t || d.title })
    const item = list.find((x) => x.lid === lid)
    return { ok: true, lid, title: item ? item.title : t, count: list.length }
  }
  function draftLibRename(lid, title) {
    const t = String(title || '').trim().slice(0, 40)
    if (!t) return loadDraftLib()
    const list = saveDraftLib(loadDraftLib().map((x) => (x.lid === String(lid) ? Object.assign({}, x, { title: t, updatedAt: Date.now() }) : x)))
    const d = loadDraft()
    if (d.libId === String(lid)) saveDraft({ title: t })
    return list
  }
  /** 删除库内一篇；若正是编辑区当前稿，解除关联（正文保留在编辑区，之后可重新存入） */
  function draftLibDelete(lid) {
    const list = saveDraftLib(loadDraftLib().filter((x) => x.lid !== String(lid)))
    const d = loadDraft()
    if (d.libId === String(lid)) saveDraft({ libId: '' })
    return list
  }
  /** 把库内一篇换进编辑区：当前未入库的稿先自动备份到最近草稿，当前已在库里的稿库内已是最新 */
  function draftLibOpen(lid) {
    const item = loadDraftLib().find((x) => x.lid === String(lid))
    if (!item) return null
    if (!loadDraft().libId) archiveCurrentDraftNow()
    draftClear()
    saveDraft({ text: item.text, src: item.src, libId: item.lid, title: item.title })
    return loadDraft()
  }

  function loadDraftRecent() {
    try {
      const arr = JSON.parse(get(DRAFT_RECENT_KEY) || '[]')
      return Array.isArray(arr) ? arr.filter((x) => x && x.id).map((x) => ({ id: String(x.id), at: Number(x.at) || 0 })).slice(0, 30) : []
    } catch { return [] }
  }
  function recordDraftRecent(ids) {
    const list = Array.isArray(ids) ? ids : [ids]
    const dt = draftToolsApi()
    let cur = loadDraftRecent()
    const now = Date.now()
    list.forEach((id, i) => {
      if (dt && dt.pushRecent) cur = dt.pushRecent(cur, id, now - i * 10, 30)
      else cur = [{ id: String(id), at: now - i }].concat(cur.filter((x) => x.id !== String(id))).slice(0, 30)
    })
    set(DRAFT_RECENT_KEY, JSON.stringify(cur))
    return cur
  }

  function loadDraftFmtPrefs() {
    try {
      const o = JSON.parse(get(DRAFT_FMT_PREFS_KEY) || '{}')
      return { includeCardNote: !!o.includeCardNote, mdLinks: !!o.mdLinks }
    } catch { return { includeCardNote: false, mdLinks: false } }
  }
  function saveDraftFmtPrefs(patch) {
    const next = Object.assign(loadDraftFmtPrefs(), patch || {})
    set(DRAFT_FMT_PREFS_KEY, JSON.stringify(next))
    return next
  }

  function draftClear() {
    del(DRAFT_KEY)
    // 清空 = 结束本次草稿生命周期：换新 id，提醒去重与事件幂等的计数都从零开始
    const id = newDraftId()
    set(DRAFT_ID_KEY, id)
    return { text: '', src: [], updatedAt: 0, copiedAt: 0, draftId: id, libId: '', title: '' }
  }
  function draftHas(id) { return !!id && loadDraft().src.some((x) => x.id === id) }

  /* ── T1 云同步专用日志（hlb:cloud-logs，环形 50 条，绝不写 Token） ── */
  const CLOUD_LOG_KEY = 'hlb:cloud-logs'
  const CLOUD_LOG_CAP = 50
  function loadCloudLogs() {
    try {
      const arr = JSON.parse(get(CLOUD_LOG_KEY) || '[]')
      return Array.isArray(arr) ? arr.filter((x) => x && x.ts && x.op) : []
    } catch { return [] }
  }
  function recordCloudLog(entry) {
    const e = entry || {}
    const item = {
      ts: Number(e.ts) || Date.now(),
      op: String(e.op || 'push'),
      ok: !!e.ok,
      repoMasked: String(e.repoMasked || '').slice(0, 80),
      branch: String(e.branch || '').slice(0, 40),
      path: String(e.path || '').slice(0, 120),
      commitShort: String(e.commitShort || '').slice(0, 12),
      reasonCode: String(e.reasonCode || (e.ok ? 'ok' : 'other')).slice(0, 24),
      reasonLabel: String(e.reasonLabel || '').slice(0, 120),
      count: Number(e.count) || 0,
      text: String(e.text || '').slice(0, 200),
    }
    const next = [item].concat(loadCloudLogs()).slice(0, CLOUD_LOG_CAP)
    set(CLOUD_LOG_KEY, JSON.stringify(next))
    return next
  }
  function clearCloudLogs() { del(CLOUD_LOG_KEY) }

  /* ------------------------------------------------------ 每日回顾（hlb:review） */

  /**
   * 每天一条记录：{ d:'YYYY-MM-DD', ids:[挑中的 3 张], marks:{id:'keep'|'later'|'draft'}, salt, at }
   *
   * 为什么要落盘而不是每次现算：
   *   · 同一天刷新/切视图必须还是那 3 张（现算会因为「今天已看过」把候选池挪走，越刷越不一样）；
   *   · 「最近 14 天出现过哪些卡」本身就是跨天的状态，没记录就只能靠日期哈希碰运气；
   *   · 连续天数要有据可查。
   * salt 是「换一批」的计数：换过之后同一天也用新 salt 重新挑，刷新不会又变回去。
   */
  const REV_KEY = 'hlb:review'
  const REV_DAYS = 90
  const REV_N = 3

  /**
   * 读缓存：reviewPending() 每次 render 都要问一次「今天看完没」，
   * 直接 JSON.parse 会让「快照没变 → 跳过解析」那条路径凭空多两次 parse
   * （v5_check 的幂等断言靠数 JSON.parse 次数，一红就说明有隐藏工作量）。
   * 这里比对原始字符串：外部写 localStorage 后 raw 变了就自动失效，不需要手动清缓存。
   */
  let revRaw = null
  let revParsed = { days: [] }

  function loadReview() {
    const raw = get(REV_KEY)
    if (raw === revRaw) return revParsed
    let out = { days: [] }
    try {
      const o = JSON.parse(raw || 'null')
      out = {
        days: (Array.isArray(o && o.days) ? o.days : [])
          .filter((x) => x && typeof x.d === 'string')
          .map((x) => {
            const marks = {}
            if (x.marks && typeof x.marks === 'object') {
              for (const k of Object.keys(x.marks)) {
                const v = x.marks[k]
                if (v === 'keep' || v === 'later' || v === 'draft') marks[String(k)] = v
              }
            }
            return {
              d: x.d.slice(0, 10),
              ids: Array.isArray(x.ids) ? x.ids.map(String).slice(0, 12) : [],
              marks,
              salt: Number(x.salt) || 0,
              relaxed: typeof x.relaxed === 'string' ? x.relaxed.slice(0, 60) : '',
              at: Number(x.at) || 0,
            }
          })
          .sort((a, b) => (a.d < b.d ? 1 : -1))     // 新的在前
          .slice(0, REV_DAYS),
      }
    } catch { out = { days: [] } }
    revRaw = raw
    revParsed = out
    return out
  }

  function saveReview(o) {
    const out = { days: (o && Array.isArray(o.days) ? o.days : []).slice(0, REV_DAYS) }
    const raw = JSON.stringify(out)
    set(REV_KEY, raw)
    revRaw = raw
    revParsed = out
    return out
  }

  function reviewDay(d, now) {
    return loadReview().days.find((x) => x.d === d) || null
  }

  /** 建/改今天的记录。ids 传了才覆盖；不传就只保证记录存在 */
  function reviewPut(d, patch) {
    const cur = loadReview()
    const i = cur.days.findIndex((x) => x.d === d)
    const base = i >= 0 ? cur.days[i] : { d, ids: [], marks: {}, salt: 0, at: 0 }
    const next = Object.assign({}, base, patch || {}, { d, at: Date.now() })
    if (i >= 0) cur.days[i] = next
    else cur.days.unshift(next)
    cur.days.sort((a, b) => (a.d < b.d ? 1 : -1))
    saveReview(cur)
    return next
  }

  function reviewMark(d, id, how) {
    const rec = reviewDay(d) || reviewPut(d, {})
    const marks = Object.assign({}, rec.marks)
    if (!how) delete marks[String(id)]
    else marks[String(id)] = how
    return reviewPut(d, { marks })
  }

  function reviewClear() { del(REV_KEY); revRaw = null; revParsed = { days: [] } }

  /* -------------------------------------------------------- 其它 UI 状态 */

  const saveFlipPos = (i) => set(K.flip, String(i))
  const loadFlipPos = () => { const v = parseInt(get(K.flip) || '0', 10); return Number.isFinite(v) && v > 0 ? v : 0 }
  const saveFlipSize = (n) => set(K.flipSize, String(n))
  const loadFlipSize = () => { const v = parseInt(get(K.flipSize) || '10', 10); return [1, 5, 10, 20, 50].includes(v) ? v : 10 }
  const saveFlipPage = (p) => set(K.flipPage, String(p))
  const loadFlipPage = () => { const v = parseInt(get(K.flipPage) || '0', 10); return Number.isFinite(v) && v >= 0 ? v : 0 }
  const saveTab = (t) => set(K.tab, t)
  const loadTab = () => get(K.tab) || 'timeline'
  const saveFileSort = (s) => set(K.fileSort, s)
  const loadFileSort = () => get(K.fileSort) || 'blocks'
  // v3.0 文件流浏览方式：doc = 按文档 / incr = 按增量时间（持久化，下次打开保持上次选择）
  const saveFlowMode = (m) => set(K.flowMode, m === 'incr' ? 'incr' : 'doc')
  const loadFlowMode = () => (get(K.flowMode) === 'incr' ? 'incr' : 'doc')
  const saveScope = (s) => set(K.scope, s)
  const loadScope = () => get(K.scope) || 'block'

  return {
    K, READ_PREFIX, LIKE_PREFIX, hasLS,
    saveSnapshot, loadSnapshot, loadSnapshotAsync, clearAll, resetCaches,
    SNAP_IDB_FLAG, SNAP_BIG,
    saveMeta, loadMeta,
    markRead, isRead, toggleRead, readCount,
    likeLevel, setLike, cycleLike, allLiked, allLikedWithMeta, likeCount,
    likeMeta, orphanLiked, forgetOrphans, pruneLikes,
    exportLikes, importLikes, clearLikes, LIKE_META_PREFIX, ORPHAN_CAP,
    copyCount, bumpCopy, allCopyCounts, pruneCopyCounts,
    isArchived, archiveCount, archiveIds, archiveList, setArchive, unarchive,
    clearArchive, exportArchive, importArchive, ARCHIVE_KEY, ARCHIVE_CAP,
    loadSearchHist, pushSearchHist, delSearchHist, clearSearchHist, SEARCH_HIST_KEY, SEARCH_HIST_CAP,
    loadLog, pushLog, clearLog, unreadLog, markLogSeen, logCap, LOG_CAPS, LOG_KEY,
    loadReplies, addReply, delReply, clearReplies, citeStats, citeCount, topCited,
    exportReplies, REPLY_KEY, REPLY_CAP,
    loadCiteLog, pushCite, flushCiteLog, citeLogFor, citeLogTop, clearCiteLog,
    CITE_LOG_KEY, CITE_LOG_CAP,
    loadNotes, addNote, updNote, delNote, markNotesExported, clearNotes, noteCountFor, normTags,
    NOTE_KEY, NOTE_CAP, NOTE_THEME_DEF,
    loadDraft, saveDraft, draftAppend, draftRemove, draftClear, draftHas,
    draftInsertSnippet, draftInsertRef, draftRemoveOne, draftMergeSources, draftAddSrcEntries,
    loadDraftHistory, saveDraftHistory, archiveCurrentDraftNow, draftArchiveAndNew, restoreDraftHistory, deleteDraftHistory,
    loadDraftRecent, recordDraftRecent, loadDraftFmtPrefs, saveDraftFmtPrefs,
    loadDraftLib, draftLibSave, draftLibRename, draftLibDelete, draftLibOpen, draftLibUpsert,
    DRAFT_LIB_KEY, DRAFT_LIB_CAP,
    DRAFT_HIST_KEY, DRAFT_RECENT_KEY, DRAFT_FMT_PREFS_KEY,
    loadCloudLogs, recordCloudLog, clearCloudLogs, CLOUD_LOG_KEY, CLOUD_LOG_CAP,
    DRAFT_KEY, DRAFT_CAP, DRAFT_TEXT_MAX,
    loadDraftId, newDraftId, DRAFT_ID_KEY,
    loadUsageEvents, pushUsageEvent, clearUsageEvents, markUsageExported, loadUsageExportedAt,
    loadUsageDropped, clearUsageDropped,
    loadUsageBatches, recordUsageBatch, markBatchAcked, usageBatchSummary,
    USAGE_KEY, USAGE_EXPORT_KEY, USAGE_CAP, USAGE_DROP_KEY, USAGE_BATCH_KEY, USAGE_BATCH_CAP,
    loadReview, saveReview, reviewDay, reviewPut, reviewMark, reviewClear, REV_KEY, REV_DAYS, REV_N,
    loadSettings, saveSettings, SET_DEFAULTS, CARD_STYLES,
    loadUpdates, pushUpdate, clearUpdates, updateTotals, UPDATE_KEY, UPDATE_CAP,
    loadPet, savePet, petToday, petInteract, petTotal, savePetPos, PET_KEY,
    saveFlipPos, loadFlipPos,
    saveFlipSize, loadFlipSize, saveFlipPage, loadFlipPage,
    saveTab, loadTab, saveFileSort, loadFileSort, saveFlowMode, loadFlowMode, saveScope, loadScope,
  }
})
