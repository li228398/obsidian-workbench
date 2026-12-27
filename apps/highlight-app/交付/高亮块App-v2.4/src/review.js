/* 每日回顾 · 选卡算法（纯函数，不碰 DOM / localStorage）
   ─────────────────────────────────────────────────────────────
   为什么要「每天固定 3 张、同一天稳定」：
     · 同一天刷新几次都是同样 3 张 —— 否则一刷新就换，等于随机推荐，攒不出「今天我看完了」的感觉；
     · 第二天必然换 —— 靠「最近 14 天出现过的 id 都不再选」保证，而不是靠日期哈希碰运气。
   为什么避开最近 7 天新建的卡：
     刚写完的块还在你脑子里，回顾它没有价值；回顾的意义是把「早就忘了的东西」捞回来。
   为什么用 FNV-1a 而不是 Math.random：
     Math.random 不可复现，回归没法断言；哈希能让「同一天 + 同一个 salt」稳定复现同一批。
     不要求密码学质量，只要分布够散。
*/
(function () {
  const HL = (window.HL = window.HL || {})
  const DAY = 86400000

  const pad = (n) => (n < 10 ? '0' + n : '' + n)

  /** 本地日 key。不能用 toISOString().slice(0,10)：东八区 08:00 前会算成前一天 */
  function dayKey(ts) {
    const d = new Date(ts)
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate())
  }

  function dayStart(ts) {
    const d = new Date(ts)
    d.setHours(0, 0, 0, 0)
    return d.getTime()
  }

  function hash32(s) {
    let h = 0x811c9dc5
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i)
      h = Math.imul(h, 0x01000193) >>> 0
    }
    return h >>> 0
  }

  /** 正文字数：去掉引用符号与空白后再数，避免「> [!highlight-x]」这种壳子被当成有内容 */
  function bodyLen(b) {
    return String((b && b.content) || '')
      .replace(/^\s*>\s*\[![^\]]*\]\s*$/gm, '')
      .replace(/[\s>#*`~\-[\]()!]/g, '').length
  }

  const isArchived = (b) => !!(b && b.meta && b.meta.cardStatus === 'archived')

  /**
   * 挑 n 张旧卡。
   * @param {Array} blocks 全库块
   * @param {Object} o { now, n, minAgeDays, avoidDays, history, seed, salt, tsOf }
   *   history: 之前每天的记录 [{ d:'YYYY-MM-DD', ids:[...] }]
   *   salt: 同一天「换一批」时递增，换出来的结果仍然稳定（刷新不会变）
   * @returns {{ ids:string[], relaxed:string|null, pool:number }}
   */
  function pick(blocks, o) {
    const opt = o || {}
    const now = opt.now || Date.now()
    const n = opt.n || 3
    const tsOf = opt.tsOf || ((b) => Number(b && b.createdAt) || 0)
    const history = Array.isArray(opt.history) ? opt.history : []
    const today = dayKey(now)
    const seed = (opt.seed || today) + '|' + (opt.salt || 0)

    const list = (Array.isArray(blocks) ? blocks : []).filter((b) => b && b.id && bodyLen(b) >= 24 && !isArchived(b))

    // 「最近出现过的」：按天粒度，字符串同格式定长，直接比大小即可
    const avoid = (days) => {
      const from = dayKey(dayStart(now) - days * DAY)
      const seen = new Set()
      for (const h of history) {
        if (!h || !h.d || !Array.isArray(h.ids)) continue
        if (h.d >= from || h.d === today) for (const id of h.ids) seen.add(String(id))
      }
      return seen
    }

    // 三档收紧→放宽：① 7 天内新建的不要 + 14 天没出现过  ② 放宽到 3 天新建  ③ 只保证不重复今天
    const tiers = [
      { minAge: opt.minAgeDays != null ? opt.minAgeDays : 7, avoid: opt.avoidDays != null ? opt.avoidDays : 14, tag: null },
      { minAge: 3, avoid: 14, tag: '池子不够，已放宽到「3 天前写过」' },
      { minAge: 0, avoid: 0, tag: '库太小，只能从全部块里挑' },
    ]

    for (const t of tiers) {
      const seen = t.avoid ? avoid(t.avoid) : new Set()
      const before = dayStart(now) - t.minAge * DAY
      const pool = list.filter((b) => {
        if (seen.has(String(b.id))) return false
        const ts = tsOf(b)
        return !ts || ts <= before     // 没有时间戳的块不排除：宁可回顾它，也别让池子空着
      })
      if (pool.length >= n) {
        const ranked = pool
          .map((b) => ({ id: String(b.id), k: hash32(seed + '|' + b.id) }))
          .sort((a, b) => a.k - b.k || (a.id < b.id ? -1 : 1))
        return { ids: ranked.slice(0, n).map((x) => x.id), relaxed: t.tag, pool: pool.length }
      }
    }
    // 极端：全库不到 n 张
    const all = list.slice().sort((a, b) => hash32(seed + a.id) - hash32(seed + b.id))
    return { ids: all.slice(0, n).map((b) => String(b.id)), relaxed: '库里的块比要回顾的还少', pool: all.length }
  }

  /** 连续回顾天数：今天还没看就从昨天往前数（不把「今天还没开始」算成断签） */
  function streak(history, now) {
    const done = new Set()
    for (const h of history || []) {
      if (h && h.d && h.marks && Object.keys(h.marks).length) done.add(h.d)
    }
    let t = dayStart(now || Date.now())
    if (!done.has(dayKey(t))) t -= DAY
    let n = 0
    while (done.has(dayKey(t))) { n++; t -= DAY }
    return n
  }

  /** 一张卡被「处理」过就算看过：keep（记住了）/ later（再想想）/ draft（写进写作区） */
  const MARKS = { keep: '记住了', later: '再想想', draft: '写进写作区' }

  HL.review = { dayKey, dayStart, hash32, pick, streak, bodyLen, MARKS }
})()
