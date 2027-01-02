/**
 * similar.js —— 回复 ↔ 卡片 相似度引擎（v23 · 2026-11-03）
 *
 * 要解决的问题（用户原话）：
 *   「我平时在论坛回复别人，会用收集到的知识卡片，但不是照搬，是加上自己的话。
 *     以往每次找我用了哪些卡很麻烦，也很难感知哪些卡经常被用。」
 *
 * 为什么不是「复制时记台账」：用户不会点"引用"按钮，他是先在论坛写完才回头找来源。
 * 所以必须自动识别。
 *
 * 为什么不是逐字 diff / 编辑距离：回复本来就是改写，不是复制粘贴，
 *   逐字比对会满屏红色、且对"换语序 + 换虚词"极度敏感。
 *
 * 用字符 3-gram（shingle）：
 *   · 中文没法可靠分词（要词典、要联网），三元组不需要任何语言资源；
 *   · 对改写鲁棒——局部替换只破坏局部，语序基本保留；
 *   · 两个比值就能回答两个不同问题：
 *       cover   = 命中 / 卡自身的 gram 数  → 这张卡被用掉了多少
 *       density = 命中 / 回复的 gram 数    → 这段回复有多少来自卡片（反过来就是原创占比）
 *
 * 全部本地计算，不联网、不引模型。索引只在内存，不落盘。
 */
;(function (root, factory) {
  const api = factory()
  if (typeof module === 'object' && module.exports) module.exports = api
  root.HL = Object.assign(root.HL || {}, { similar: api })
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict'

  const N = 3                 // 三元组长度
  const MIN_HIT = 4           // 少于 4 个 gram 同时命中，基本是巧合（"我们可以""这个"之类）
  const COVER_SRC = 0.35      // 卡被用掉 35% 以上 → 判为这篇回复的来源
  /**
   * 段落归属阈值：**按段落自身的 gram 数算**，不是按整张卡算。
   *
   * 一开始我拿整卡做分母，结果 1000 字的长卡里抄了 30 字的一段，cover 只有 0.03，
   * 段落被判成"原创"——这正好违背直觉（那一段明明一个字没改）。
   * 换成「这一段有多少落在该卡里」，语义才对：整段来自这张卡 ≈ 1.0。
   */
  const COVER_SEG = 0.5
  /**
   * 重复卡合并阈值：两张卡的 gram 交集 / 较小一方 ≥ 0.7 → 同一段话的高亮副本。
   *
   * 为什么必须有这一步：真实库（尤其做了重复检测的库）里同一段话被多篇文档高亮过，
   * 一个字不改地粘回去会同时命中 6 张卡，界面列出「借了 6 张」——数字没错，但读起来是废话：
   * 用户想知道的是"我借了哪几段东西"，不是"这段话在我的库里存了几个备份"。
   */
  const DUP_OVERLAP = 0.7

  /**
   * 归一化：全角转半角 → 小写 → 去空白 → 只留字母数字（含汉字）。
   *
   * 为什么去标点：改写时标点几乎一定会变（逗号变句号、加书名号），
   * 留着标点会让 gram 大面积错位，明明是同源却算不出相似。
   */
  function norm(s) {
    return String(s == null ? '' : s)
      .replace(/[\uFF01-\uFF5E]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0))
      .replace(/[\u3000\u00A0]/g, ' ')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, '')
  }

  /** 一篇文章 → gram 集合（不足 N 字时整串算一个 gram，避免空集） */
  function grams(s) {
    const t = norm(s)
    const out = new Set()
    if (!t) return out
    if (t.length <= N) { out.add(t); return out }
    for (let i = 0; i + N <= t.length; i++) out.add(t.slice(i, i + N))
    return out
  }

  /**
   * 建索引（每份快照建一次）
   *
   * hashes[i] 是第 i 块全部 gram 的 32 位指纹（排序后），只为"重复卡合并"服务：
   * 有它才能 O(n+m) 求两张卡的 gram 交集。333 块约 280KB，2000 块约 1.6MB，可以接受。
   * @param {Array} blocks
   * @returns {{ids:string[], sizes:Int32Array, post:Map<string, number[]>, pos:Map<string, number>, hashes:Int32Array[], ms:number}}
   */
  function buildIndex(blocks) {
    const t0 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now()
    const ids = []
    const sizes = []
    const hashes = []
    const pos = new Map()
    const post = new Map()
    const list = Array.isArray(blocks) ? blocks : []
    for (let i = 0; i < list.length; i++) {
      const b = list[i]
      if (!b || !b.id) continue
      const set = grams(`${b.title || ''}\n${b.content || ''}`)
      if (!set.size) continue
      const idx = ids.length
      ids.push(b.id)
      pos.set(b.id, idx)
      sizes.push(set.size)
      const hs = new Int32Array(set.size)
      let k = 0
      for (const g of set) {
        hs[k++] = hash32(g)
        let arr = post.get(g)
        if (!arr) { arr = []; post.set(g, arr) }
        arr.push(idx)
      }
      hs.sort()
      hashes.push(hs)
    }
    const t1 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now()
    return { ids, sizes: Int32Array.from(sizes), post, pos, hashes, ms: Math.round(t1 - t0) }
  }

  /** FNV-1a 32 位：gram → 指纹。碰撞概率对"去重"这种粗判足够低 */
  function hash32(s) {
    let h = 0x811c9dc5
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i)
      h = Math.imul(h, 0x01000193)
    }
    return h | 0
  }

  /** 两个已排序 Int32Array 的交集大小（线性归并） */
  function intersectCount(a, b) {
    let i = 0, j = 0, n = 0
    while (i < a.length && j < b.length) {
      const x = a[i], y = b[j]
      if (x === y) { n++; i++; j++ } else if (x < y) i++
      else j++
    }
    return n
  }

  /** 内部：给定文本，累计每个 block 的命中数 */
  function tally(index, text) {
    const g = grams(text)
    const counts = new Int32Array(index.ids.length)
    let total = 0
    for (const gram of g) {
      const arr = index.post.get(gram)
      if (!arr) continue
      total++
      for (let k = 0; k < arr.length; k++) counts[arr[k]]++
    }
    return { counts, nGrams: g.size, hitGrams: total }
  }

  /**
   * 分析一段文本：这段回复借了哪些卡
   * @param {object} index buildIndex 的产物
   * @param {string} text
   * @param {object} [opt] {minHit, srcCover}
   * @returns {{matches:Array, segments:Array, ownRatio:number, nGrams:number}}
   */
  function analyze(index, text, opt) {
    const o = opt || {}
    const minHit = o.minHit == null ? MIN_HIT : o.minHit
    const srcCover = o.srcCover == null ? COVER_SRC : o.srcCover
    const empty = { matches: [], segments: [], ownRatio: 1, nGrams: 0 }
    if (!index || !index.ids.length || !String(text || '').trim()) return empty

    const { counts, nGrams } = tally(index, text)
    const cand = []
    for (let i = 0; i < counts.length; i++) {
      const hit = counts[i]
      if (hit < minHit) continue
      const cover = hit / index.sizes[i]
      if (cover < srcCover) continue
      cand.push({ i, id: index.ids[i], hit, cover, size: index.sizes[i] })
    }
    cand.sort((a, b) => b.cover - a.cover || b.hit - a.hit)

    // 重复卡合并：同一段话在库里存了几份，只报一次（cover 最高的那份代表作）。
    // alias 记住"副本 → 代表"，段落归属也要跟着翻译，否则会出现
    // 「整体借自卡 A，逐段却说借自卡 A 的副本 A'」这种自相矛盾。
    const alias = new Map()
    const reps = []
    const DEDUPE_MAX = 12
    for (const m of cand) {
      if (reps.length >= DEDUPE_MAX) break
      let host = null
      for (const r of reps) {
        const inter = intersectCount(index.hashes[r.i], index.hashes[m.i])
        const minSize = Math.min(index.hashes[r.i].length, index.hashes[m.i].length)
        if (minSize && inter / minSize >= DUP_OVERLAP) { host = r; break }
      }
      if (host) { host.dups++; alias.set(m.id, host.id); continue }
      reps.push({ i: m.i, id: m.id, hit: m.hit, cover: m.cover, size: m.size, dups: 0 })
    }
    const matches = reps

    // 段落级归属：把回复切段，逐段判"这段像谁"
    // 倾向整体已判为来源的卡：否则同一段文字在几份近似重复的卡里会挑中"最短的那份"，
    // 界面上就变成「借自一张你没怎么用过的卡」——数值对，读起来错。
    const srcSet = new Set(matches.map((m) => m.id))
    const segs = splitSegments(text)
    const segments = segs.map((seg) => {
      const t = tally(index, seg)
      const segLen = Math.max(1, t.nGrams)
      // 两轮：先只在「整体已判为来源」的卡里找（读数连贯），
      // 找不到再放开（有些段单独来自一张整体 cover 不够的卡）。
      let best = null
      for (const pass of [true, false]) {
        for (let i = 0; i < t.counts.length; i++) {
          const hit = t.counts[i]
          if (hit < 3) continue
          if (pass && !srcSet.has(index.ids[i])) continue
          const segCover = hit / segLen
          if (!best || segCover > best.segCover) best = { id: index.ids[i], hit, segCover }
        }
        if (best && best.segCover >= COVER_SEG) break
      }
      const isSrc = !!(best && best.segCover >= COVER_SEG)
      const srcId = isSrc ? (alias.get(best.id) || best.id) : ''
      // 密度 = 这一段里有多少 gram 能在语料里找到。
      // 它不是"像不像"而是"改了多少"：1.0 = 一字未改，0.6 = 掺了自己的话。
      const density = t.nGrams ? Math.min(1, t.hitGrams / t.nGrams) : 0
      return {
        text: seg,
        src: srcId,
        cover: isSrc ? best.segCover : 0,
        density,
        // 三态：原样引用 / 改写 / 自己的话。用户原话是「不是完全照搬而是加上我自己的话」，
        // 所以中间那一档必须单独存在，不能粗暴二分。
        kind: !isSrc ? 'own' : density >= 0.85 ? 'quote' : 'edit',
      }
    })

    // 原创占比：按「这一段有多少不是抄的」加权求和，
    // 不是按段数数——否则一段 400 字里只改了 50 字也算 100% 原创。
    let ownChars = 0
    let allChars = 0
    for (const s of segments) {
      const len = s.text.replace(/\s/g, '').length
      allChars += len
      if (!s.src) ownChars += len
      else ownChars += len * (1 - Math.min(1, s.density))
    }
    const stat = { quote: 0, edit: 0, own: 0 }
    for (const s of segments) stat[s.kind]++
    return {
      matches: matches.slice(0, 8),
      segments,
      stat,
      ownRatio: allChars ? Math.min(1, ownChars / allChars) : 1,
      nGrams,
    }
  }

  /**
   * 反方向：拿一段草稿去找「可以用的卡」（写前取卡）
   *
   * 打分用 hit / sqrt(卡大小) 而不是 cover：
   * 草稿通常很短，短卡很容易 cover 虚高；开方相当于压一压「短卡优势」。
   * @returns {Array<{id, hit, score, cover}>}
   */
  function suggest(index, draft, k) {
    const top = k || 5
    if (!index || !index.ids.length || !String(draft || '').trim()) return []
    const { counts, nGrams } = tally(index, draft)
    // 草稿往往很短：11 个字的草稿只有 9 个 gram，还要求 4 个命中等于要求 44% 重合，
    // 于是永远返回空。命中门槛要跟着草稿长度走。
    const need = Math.max(2, Math.min(MIN_HIT, Math.ceil(nGrams * 0.2)))
    const out = []
    for (let i = 0; i < counts.length; i++) {
      const hit = counts[i]
      if (hit < need) continue
      out.push({
        id: index.ids[i],
        hit,
        cover: hit / index.sizes[i],
        // 检索用的分数：草稿里有多少比例落在这张卡里。
        // 早先按 hit/sqrt(卡大小) 排，结果全是长卡在打架、分数还都只有 0.05，毫无区分度。
        score: hit / Math.max(1, nGrams),
      })
    }
    out.sort((a, b) => b.score - a.score)
    return out.slice(0, top)
  }

  /**
   * 切段：按空行 / 句末标点切，太短的并到前一段（避免"对。"单独成段）。
   * 保留原文以便回显，所以不在这里做归一化。
   */
  function splitSegments(text) {
    const raw = String(text || '').replace(/\r\n?/g, '\n')
    const parts = raw.split(/\n{2,}|[。！？!?；;\n]+/).map((s) => s.trim()).filter(Boolean)
    const out = []
    for (const p of parts) {
      const len = p.replace(/\s/g, '').length
      if (len < 6 && out.length) out[out.length - 1] += '。' + p
      else out.push(p)
    }
    return out
  }

  return { N, MIN_HIT, COVER_SRC, COVER_SEG, DUP_OVERLAP, norm, grams, buildIndex, analyze, suggest, splitSegments }
})
