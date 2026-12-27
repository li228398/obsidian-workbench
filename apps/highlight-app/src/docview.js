/**
 * docview.js —— 文档详情的纯数据层（规格 §4.1）
 *
 * 硬要求：
 *   1. text.split('\n') 逐行 → <div data-line="i">，不引入 markdown 解析器
 *   2. 一次只渲染当前打开的这一篇
 * 块行区间来自 blocks[].context.lineStart/lineEnd（0-based）；
 * context 为 null（锚点漂移）的块【不进】高亮，也不报错。
 */
;(function (root, factory) {
  const api = factory()
  if (typeof module === 'object' && module.exports) module.exports = api
  root.HL = Object.assign(root.HL || {}, { docview: api })
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict'

  const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ESC[c])
  }

  /** 文档全文 → 行数组（只在这一篇上做，绝不一次性处理全部 docs） */
  function docLines(doc) {
    if (!doc || typeof doc.text !== 'string') return []
    return doc.text.split('\n')
  }

  /** 目录：按 # 提取，跳过 ``` 围栏内的伪标题 */
  function buildToc(lines) {
    const toc = []
    let inFence = false
    for (let i = 0; i < lines.length; i++) {
      const t = lines[i].trim()
      if (/^(```|~~~)/.test(t)) { inFence = !inFence; continue }
      if (inFence) continue
      const m = /^(#{1,6})\s+(.+?)\s*$/.exec(t)
      if (!m) continue
      const text = m[2].replace(/\s*#+\s*$/, '').trim()
      if (!text) continue
      toc.push({ level: m[1].length, text, line: i })
    }
    return toc
  }

  /**
   * 该文档内「可以高亮」的块区间
   * 过滤规则：context 存在 + lineStart/lineEnd 是数字 + 落在行数范围内 + start<=end
   * 其它情况一律静默跳过（规格 §7：锚点漂移的块不进高亮、不报错）
   */
  function blockRanges(doc, blocks) {
    const total = doc && typeof doc.text === 'string' ? doc.text.split('\n').length : 0
    const out = []
    if (!total) return out
    for (const b of blocks || []) {
      if (!b || !b.context) continue
      const s = b.context.lineStart
      const e = b.context.lineEnd
      if (!Number.isInteger(s) || !Number.isInteger(e)) continue
      if (s < 0 || e < s || e >= total) continue
      out.push({ id: b.id, start: s, end: e, block: b })
    }
    return out.sort((a, b) => a.start - b.start || a.end - b.end)
  }

  /**
   * 逐行渲染计划：把行区间摊平到每一行，避免渲染时反复查找
   * @returns {Array<{i:number, text:string, ids:string[]}>}
   */
  function planLines(lines, ranges) {
    const owner = new Map() // lineIndex -> ids[]
    for (const r of ranges || []) {
      for (let i = r.start; i <= r.end && i < lines.length; i++) {
        if (!owner.has(i)) owner.set(i, [])
        owner.get(i).push(r.id)
      }
    }
    const out = new Array(lines.length)
    for (let i = 0; i < lines.length; i++) {
      out[i] = { i, text: lines[i], ids: owner.get(i) || [] }
    }
    return out
  }

  /**
   * 命中高亮：在「已 escape 的文本」里把 q 的每次出现包进 <mark class="q">。
   * 输入输出都是字符串级 HTML 片段；调用方须保证「先 hlText 再 mdInline」。
   *
   * q 可以是字符串，也可以是字符串数组（v24：逻辑搜索时只高亮真正被搜的词，
   * 不把 `is:liked` 这类指令也标黄）。数组按长度降序拼成一条正则，
   * 保证「复利效应」优先于「复利」被匹配，不会切成两段。
   */
  function hlText(escapedText, q) {
    const list = (Array.isArray(q) ? q : [q])
      .map((x) => (typeof x === 'string' ? x.trim() : ''))
      .filter(Boolean)
    if (!list.length || !escapedText) return escapedText
    const terms = list.map((k) => escapeHtml(k)).filter(Boolean).sort((a, b) => b.length - a.length)
    if (!terms.length) return escapedText
    let re
    try {
      re = new RegExp(terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'gi')
    } catch (e) { return escapedText }
    return escapedText.replace(re, (m) => '<mark class="q">' + m + '</mark>')
  }

  /** 行内 markdown → HTML。
   * 硬约束：输入必须是「已 escapeHtml 的文本」——先逃逸再转换，任何情况下
   * 不把用户原文当 HTML 解析；不引入外部 markdown 库（规格 §4.1）。
   * 覆盖 Obsidian 常用行内语法：`code` **粗** *斜* ==高亮== ~~删~~ [链接](url) [[双链]]
   */
  const CODE_TOK = '\u0001'
  function mdInline(escaped) {
    if (!escaped) return escaped
    const codes = []
    // 1. 行内代码先摘出占位，避免其中的 * # [ 等被后续规则误伤
    let s = String(escaped).replace(/`([^`\n]+)`/g, (_, c) => {
      codes.push('<code>' + c + '</code>')
      return CODE_TOK + (codes.length - 1) + CODE_TOK
    })
    // 2. 链接类：拒绝危险协议（此时文本已 escape，协议名不会被编码掉）；
    //    URL 里残留的 <mark> 高亮标签先剥掉，避免拼出坏 href
    const stripMark = (u) => String(u).replace(/<\/?mark[^>]*>/g, '')
    const safeUrl = (u) => (/^\s*(?:javascript|vbscript|data|file)\s*:/i.test(stripMark(u)) ? '#' : stripMark(u))
    s = s.replace(/!\[([^\]\n]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g,
      (_, alt, url) => `<a class="md-img" href="${safeUrl(url)}" target="_blank" rel="noopener">图片 · ${alt || '未命名'}</a>`)
    s = s.replace(/\[([^\]\n]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g,
      (_, txt, url) => `<a href="${safeUrl(url)}" target="_blank" rel="noopener">${txt || url}</a>`)
    s = s.replace(/\[\[([^\]\n]+)\]\]/g, (_, t) => {
      const parts = t.split('|')
      return '<span class="md-wl">' + (parts[1] || parts[0]) + '</span>'
    })
    // 3. 强调类（内容首尾都不允许是空白，降低误伤）
    s = s.replace(/==(?!\s)([^=\n]*[^\s=])==/g, (_, t) => '<mark>' + t + '</mark>')
    s = s.replace(/~~(?!\s)([^~\n]*[^\s~])~~/g, (_, t) => '<del>' + t + '</del>')
    s = s.replace(/\*\*(?!\s)([^*\n]*[^\s*])\*\*/g, (_, t) => '<strong>' + t + '</strong>')
    s = s.replace(/__(?!\s)([^_\n]*[^\s_])__/g, (_, t) => '<strong>' + t + '</strong>')
    s = s.replace(/\*(?!\s)([^*\n]*[^\s*])\*/g, (_, t) => '<em>' + t + '</em>')
    s = s.replace(/(^|[\s(])_(?!\s)([^_\n]*[^\s_])_(?=$|[\s).,;:!?])/g, (_, pre, t) => pre + '<em>' + t + '</em>')
    // 4. 还原行内代码
    s = s.replace(/\u0001(\d+)\u0001/g, (_, i) => codes[+i])
    return s
  }

  /** 行计划 → HTML 片段（调用方负责一次性塞进容器）；默认渲染 markdown；
   *  opts.hl = 搜索关键词：把每次出现包进 <mark class="q">（先高亮后渲染） */
  function renderLinesHtml(plan, opts) {
    const o = opts || {}
    const md = o.md !== false
    const hl = o.hl || ''
    const absOf = typeof o.absOf === 'function' ? o.absOf : null
    const maxLines = o.maxLines || plan.length
    const buf = []
    let inFence = false
    // 顺序很重要：先 escape → 再 hlText 高亮 → 最后 mdInline 渲染
    const rend = (text) => mdInline(hlText(escapeHtml(text), hl))
    for (let k = 0; k < plan.length && k < maxLines; k++) {
      const p = plan[k]
      const raw = p.text == null ? '' : String(p.text)
      let cls = p.ids.length ? 'dl dl-hl' : 'dl'
      const attr = p.ids.length ? ` data-block="${escapeHtml(p.ids[0])}"` : ''
      let inner

      if (!md) {
        inner = raw ? escapeHtml(raw) : '&nbsp;'
      } else {
        const t = raw.trim()
        if (/^(```|~~~)/.test(t)) {
          // 围栏行本身只显示语言名，不显示 ```
          inFence = !inFence
          cls += ' dl-fence'
          inner = '<span class="md-lang">' + escapeHtml(t.replace(/^(?:```|~~~)/, '').trim()) + '</span>'
        } else if (inFence) {
          cls += ' dl-code'
          inner = raw ? hlText(escapeHtml(raw), hl) : '&nbsp;'
        } else if (!t) {
          inner = '&nbsp;'
        } else {
          const h = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(t)
          const q = /^>{1,3}\s?(.*)$/.exec(t)
          const li = /^\s*([-*+]|\d+[.)])\s+(.*)$/.exec(raw)
          if (h) {
            cls += ' dl-h' + Math.min(h[1].length, 6)
            inner = rend(h[2])
          } else if (q) {
            cls += ' dl-q'
            inner = rend(q[1])
          } else if (li) {
            cls += ' dl-li'
            inner = '<span class="md-m">' + escapeHtml(li[1]) + '</span>' + rend(li[2])
          } else if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(t)) {
            cls += ' dl-hr'
            inner = ''
          } else {
            inner = rend(raw)
          }
        }
      }
      const ln = absOf ? absOf(p.i) : p.i
      buf.push(`<div class="${cls}" data-line="${ln}"${attr}><span class="ln">${ln + 1}</span><span class="lt">${inner}</span></div>`)
    }
    return buf.join('')
  }

  /** 取一段纯文本，用于块列表里显示块在文档中的片段 */
  function excerpt(lines, start, end, limit) {
    const n = limit || 60
    let s = ''
    for (let i = start; i <= end && i < lines.length; i++) s += (s ? ' ' : '') + lines[i].replace(/^>+\s?/, '').trim()
    s = s.replace(/\s+/g, ' ').trim()
    return s.length > n ? s.slice(0, n) + '…' : s
  }

  /* ------------------------------------------------------------------ *
   * v4 精简文档（docs[].mode === 'excerpt' + docs[].segments）
   *
   * 契约（数据交付 §7.2）：
   *   segments: [{ lineStart, lineEnd, text }]   // 0-based 原文行号；段内 text 行数 === lineEnd-lineStart+1
   *   doc.text === segments.map(s => s.text).join('\n\n')   // 段间恰好 1 个空行
   *   omittedLines = 原文行数 - 保留行数
   * 渲染：段与段之间显示「⋯⋯ 省略 N 行 ⋯⋯」；行号一律显示【原文绝对行号】，
   *       这样 blocks[].context.lineStart/lineEnd 才对得上（跳转 / 目录 / 搜索都靠它）。
   * 兼容：mode === 'full' 或 segments 缺失 / 全非法 → 退化成整篇全文（abs === 索引）。
   * ------------------------------------------------------------------ */

  /** 取出合法且有序的段；不可用返回 null */
  function segsOf(doc) {
    if (!doc || doc.mode === 'full') return null
    const raw = Array.isArray(doc.segments) ? doc.segments : null
    if (!raw || !raw.length) return null
    const out = []
    for (const s of raw) {
      if (!s || typeof s.text !== 'string') continue
      const a = s.lineStart
      const b = s.lineEnd
      if (!Number.isInteger(a) || !Number.isInteger(b) || a < 0 || b < a) continue
      out.push({ lineStart: a, lineEnd: b, text: s.text })
    }
    if (!out.length) return null
    out.sort((x, y) => x.lineStart - y.lineStart || x.lineEnd - y.lineEnd)
    return out
  }

  /**
   * 文档 → 统一视图（段 / 全文两种模式对外结构一致）
   * @returns {{mode:string, lines:string[], abs:number[], segs:Array,
   *            gaps:Array<{segIndex:number,count:number,head:boolean}>, tailGap:object|null,
   *            segRange:Array<{i0:number,i1:number}>, keptLines:number, totalLines:number}}
   */
  function buildView(doc) {
    const segs = segsOf(doc)
    const lines = []
    const abs = []
    const gaps = []
    const segRange = []

    if (!segs) {
      const t = doc && typeof doc.text === 'string' ? doc.text.split('\n') : []
      for (let i = 0; i < t.length; i++) { lines.push(t[i]); abs.push(i) }
      return {
        mode: 'full', lines, abs,
        segs: t.length ? [{ lineStart: 0, lineEnd: t.length - 1, text: doc.text }] : [],
        gaps: [], tailGap: null, segRange: t.length ? [{ i0: 0, i1: t.length - 1 }] : [],
        keptLines: t.length, totalLines: t.length,
      }
    }

    for (let k = 0; k < segs.length; k++) {
      const s = segs[k]
      const prevEnd = k === 0 ? -1 : segs[k - 1].lineEnd
      const count = k === 0 ? s.lineStart : s.lineStart - prevEnd - 1
      gaps.push({ segIndex: k, count: count > 0 ? count : 0, head: k === 0 })
      const sl = s.text.split('\n')
      const i0 = lines.length
      for (let j = 0; j < sl.length; j++) { lines.push(sl[j]); abs.push(s.lineStart + j) }
      segRange.push({ i0, i1: lines.length - 1 })
    }

    const kept = lines.length
    const omitted = Number.isInteger(doc.omittedLines) ? doc.omittedLines : 0
    const last = segs[segs.length - 1]
    const tailLines = omitted + kept - (last.lineEnd + 1)

    return {
      mode: 'segments', lines, abs, segs, gaps, segRange,
      tailGap: tailLines > 0 ? { count: tailLines, tail: true } : null,
      keptLines: kept,
      totalLines: omitted + kept,
    }
  }

  /**
   * 块高亮区间（v4：按原文绝对行号判定落在哪个 segment 里）
   * 块区间被段边界截断时**按段拆开**，绝不会把省略掉的行也算进高亮。
   * 完全不落在任何段里的块 → missed（块列表里仍然完整可见）。
   * @returns {{ranges:Array, missed:string[]}} ranges 的 start/end 是 view.lines 的可见索引
   */
  function blockRangesView(view, blocks) {
    const ranges = []
    const missed = []
    if (!view || !view.lines.length) return { ranges, missed: (blocks || []).map((b) => b && b.id).filter(Boolean) }
    const idxOfAbs = new Map()
    for (let i = 0; i < view.abs.length; i++) if (!idxOfAbs.has(view.abs[i])) idxOfAbs.set(view.abs[i], i)

    for (const b of blocks || []) {
      if (!b || !b.context) { if (b) missed.push(b.id); continue }
      const s = b.context.lineStart
      const e = b.context.lineEnd
      if (!Number.isInteger(s) || !Number.isInteger(e) || e < s) { missed.push(b.id); continue }
      let hit = false
      for (const seg of view.segs) {
        const a0 = Math.max(s, seg.lineStart)
        const a1 = Math.min(e, seg.lineEnd)
        if (a0 > a1) continue
        const i0 = idxOfAbs.get(a0)
        const i1 = idxOfAbs.get(a1)
        if (i0 == null || i1 == null) continue
        ranges.push({
          id: b.id, start: i0, end: i1,
          absStart: a0, absEnd: a1, block: b,
          clipped: a0 !== s || a1 !== e,
        })
        hit = true
      }
      if (!hit) missed.push(b.id)
    }
    ranges.sort((x, y) => x.start - y.start || x.end - y.end)
    return { ranges, missed }
  }

  /** 段间分隔条：让「这是节选、不是全文」在视觉上一眼可见 */
  function gapHtml(g) {
    const n = g.count
    const where = g.tail ? '文末' : (g.head ? '开头' : '')
    const tip = g.tail ? '后面还有 ' + n + ' 行没进离线包'
      : (g.head ? '前面 ' + n + ' 行没进离线包' : '')
    return `<div class="dl-gap" data-gap="${n}"><span>⋯⋯ ${where}省略 ${n} 行 ⋯⋯</span>${tip ? `<i>${tip}</i>` : ''}</div>`
  }

  /** 视图 → HTML（段间插「省略 N 行」分隔条，行号一律为原文绝对行号） */
  function renderViewHtml(view, ranges, opts) {
    const o = opts || {}
    const buf = []
    for (let k = 0; k < view.segs.length; k++) {
      for (const g of view.gaps) if (g.segIndex === k && g.count > 0) buf.push(gapHtml(g))
      const seg = view.segRange[k]
      if (!seg) continue
      const segLines = view.lines.slice(seg.i0, seg.i1 + 1)
      const segRanges = []
      for (const r of ranges || []) {
        if (r.start >= seg.i0 && r.end <= seg.i1) segRanges.push({ id: r.id, start: r.start - seg.i0, end: r.end - seg.i0 })
      }
      const plan = planLines(segLines, segRanges)
      buf.push(renderLinesHtml(plan, Object.assign({}, o, { absOf: (i) => view.abs[seg.i0 + i] })))
    }
    if (view.tailGap && view.tailGap.count > 0) buf.push(gapHtml(view.tailGap))
    return buf.join('')
  }

  /** doc.text 内的相对行号 → 原文绝对行号（搜索命中行是按 text 偏移算的，要映射回原文） */
  function relToAbs(doc, rel) {
    const r = Number(rel)
    if (!Number.isFinite(r) || r < 0) return null
    const segs = segsOf(doc)
    if (!segs) return r
    let cursor = 0
    for (const s of segs) {
      const n = s.text.split('\n').length
      if (r < cursor + n) return s.lineStart + (r - cursor)
      cursor += n + 1            // 段间 1 个空行（join('\n\n')）
    }
    return null
  }

  /** 可见行索引 → 原文绝对行号 */
  const absAt = (view, i) => (view && view.abs ? view.abs[i] : i)

  return { escapeHtml, docLines, buildToc, blockRanges, planLines, renderLinesHtml, mdInline, hlText, excerpt,
    segsOf, buildView, blockRangesView, renderViewHtml, relToAbs, absAt, gapHtml }
})
