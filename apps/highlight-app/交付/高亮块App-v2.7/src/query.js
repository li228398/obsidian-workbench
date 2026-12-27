/**
 * query.js —— 搜索语法解析与匹配（v24 · 2026-11-03）
 *
 * 为什么加这一层：手机上堆一排筛选控件，占地方还藏起来就忘；
 * 而重度用户其实会打字。所以让"打字"承担高级筛选：
 *
 *   tag:#灵感            标签（含子标签）
 *   tag:灵感             同上，井号可省
 *   file:仓库            文件名/路径包含
 *   is:liked             喜欢    is:archived 已归档    is:untagged 未打标签
 *   is:note              有备注  is:long 长文(>200字)  is:short 短文(<60字)
 *   after:2026-06-01     该日期之后（含）  before:2026-06 之前（不含）
 *   theme:共和           主题包含
 *   "整句短语"           保留空格的短语
 *   A AND B / A B        同时满足（默认就是 AND）
 *   A OR B               任一满足
 *   -词                  排除（可加在任何词前）
 *
 * 设计取舍：
 *   · 自己写 tokenizer（约 100 行），不引库 —— 零依赖是这个 App 的底线；
 *   · 解析结果里同时给出 `positiveTexts`，供高亮用：只高亮真正被搜的词，
 *     不把 `is:liked` 这种指令也标黄；
 *   · 匹配优先用调用方传进来的小写索引（views.snapIndex），避免每次按键重新小写全文。
 */
;(function (root, factory) {
  const api = factory()
  if (typeof module === 'object' && module.exports) module.exports = api
  root.HL = Object.assign(root.HL || {}, { query: api })
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict'

  const FIELDS = new Set(['tag', 'file', 'is', 'after', 'before', 'theme', 'note', 'title'])

  /** 把查询切成 token：引号内整体一个，其余按空白切 */
  function tokenize(q) {
    const s = String(q == null ? '' : q)
    const out = []
    let buf = ''
    let quote = false
    let quoted = false
    for (let i = 0; i < s.length; i++) {
      const ch = s[i]
      if (ch === '"') { quote = !quote; quoted = true; continue }
      if (!quote && /\s/.test(ch)) {
        if (buf) { out.push({ v: buf, q: quoted }); buf = ''; quoted = false }
        continue
      }
      buf += ch
    }
    if (buf) out.push({ v: buf, q: quoted })
    return out
  }

  const isOp = (t) => /^(and|or|cat|且|或)$/i.test(t)

  /** 日期归一：'2026' / '2026-06' / '2026-06-01' → {from,to} 毫秒边界（本地时区） */
  function dateRange(v) {
    const m = /^(\d{4})(?:-(\d{1,2}))?(?:-(\d{1,2}))?$/.exec(String(v || '').trim())
    if (!m) return null
    const y = Number(m[1])
    const mo = m[2] ? Number(m[2]) - 1 : 0
    const d = m[3] ? Number(m[3]) : 1
    const from = new Date(y, mo, d).getTime()
    const to = m[2]
      ? (m[3] ? new Date(y, mo, d + 1).getTime() : new Date(y, mo + 1, 1).getTime())
      : new Date(y + 1, 0, 1).getTime()
    return { from, to }
  }

  /**
   * 解析
   * @returns {{groups:Array<Array<object>>, advanced:boolean, positiveTexts:string[], error:string}}
   */
  function parse(q) {
    const raw = String(q == null ? '' : q).trim()
    const res = { groups: [], advanced: false, positiveTexts: [], error: '' }
    if (!raw) return res

    const tokens = tokenize(raw)
    let group = []
    let neg = false
    let sawOr = false
    let sawPhrase = false

    const push = (tok) => {
      if (neg) { tok.neg = true; neg = false }
      group.push(tok)
    }

    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i].v
      if (tokens[i].q) sawPhrase = true
      if (/^or$/i.test(t) || t === '或') {
        sawOr = true
        res.groups.push(group)
        group = []
        neg = false
        continue
      }
      if (/^and$/i.test(t) || t === '且') { continue }
      if (t === '-' || t === '!') { neg = !neg; continue }
      if (/^[-!]/.test(t) && t.length > 1) {
        // -词 / -tag:xx
        neg = !neg
        const body = t.slice(1)
        const tk = parseOne(body)
        if (tk) { tk.phrase = tokens[i].q; push(tk) }
        continue
      }
      const tk = parseOne(t)
      if (tk) { tk.phrase = tokens[i].q; push(tk) }
    }
    if (group.length) res.groups.push(group)
    if (!res.groups.length) return res

    // "高级"= 用了语法（字段 / 排除 / 引号短语 / OR），而不只是随手打几个字。
    // 只有高级查询才走 query.matches 逐块求值；纯关键词仍走原来的快速通路。
    res.advanced = sawOr || sawPhrase || res.groups.length > 1 ||
      res.groups.some((g2) => g2.some((x) => x.neg || x.field !== 'text'))
    for (const g of res.groups) {
      for (const tk of g) {
        if (!tk.neg && (tk.field === 'text' || tk.field === 'title' || tk.field === 'note' || tk.field === 'file')) {
          if (res.positiveTexts.indexOf(tk.value) < 0) res.positiveTexts.push(tk.value)
        }
      }
    }
    if (res.groups.some((g) => new Set(g.map((x) => x.key)).size !== g.length)) res.error = ''
    return res
  }

  /** 单个 token → 词条 */
  function parseOne(t) {
    if (!t) return null
    let m = /^(tag|file|is|after|before|theme|note|title):(.+)$/i.exec(t)
    if (m) {
      const field = m[1].toLowerCase()
      let value = m[2]
      if (field === 'tag') value = value.replace(/^#/, '')
      if (!FIELDS.has(field)) return null
      if ((field === 'after' || field === 'before') && !dateRange(value)) return null
      return { field, value, neg: false, key: field + ':' + value.toLowerCase() }
    }
    // is: 之外也允许裸 is 语法补，例如 #灵感 视作 tag
    if (/^#[^\s#]+$/.test(t)) {
      return { field: 'tag', value: t.slice(1), neg: false, key: 'tag:' + t.slice(1).toLowerCase() }
    }
    return { field: 'text', value: t, neg: false, key: 'text:' + t.toLowerCase() }
  }

  const low = (s) => String(s == null ? '' : s).toLowerCase()

  /**
   * 单块匹配
   * @param {object} b 块
   * @param {object} parsed parse() 的结果
   * @param {object} ctx { ix:{c,t,n,g}, liked:Set, isArchived:(id)=>boolean, isLong, now }
   */
  function matches(b, parsed, ctx) {
    if (!parsed || !parsed.groups.length) return true
    const c = ctx && ctx.ix ? ctx.ix : null
    const T = c ? c.t : low(b.title)
    const C = c ? c.c : low(b.content)
    const N = c ? c.n : low(b.note)
    const G = c ? c.g : (b.tags || []).map(low)

    const hitOne = (tk) => {
      const v = low(tk.value)
      switch (tk.field) {
        case 'tag':
          return tk.value === '__untagged__'
            ? G.length === 0
            : G.some((t) => t === v || t.indexOf(v + '/') === 0)
        case 'file': {
          const f = low(b.fileName || '') + '\n' + low(b.filePath || '')
          return f.indexOf(v) >= 0
        }
        case 'theme':
          return low(b.theme || '').indexOf(v) >= 0
        case 'title':
          return T.indexOf(v) >= 0
        case 'note':
          return N.indexOf(v) >= 0
        case 'after':
        case 'before': {
          const r = dateRange(tk.value)
          if (!r) return true
          const ms = ctx && ctx.createdMs ? ctx.createdMs(b) : 0
          if (!ms) return false
          return tk.field === 'after' ? ms >= r.from : ms < r.from
        }
        case 'is': {
          const st = v
          if (st === 'liked' || st === 'like' || st === 'star') {
            if (ctx && ctx.isLiked) return !!ctx.isLiked(b.id)
            return !!(ctx && ctx.liked && ctx.liked.has && ctx.liked.has(b.id))
          }
          if (st === 'archived' || st === 'archive') return !!(ctx && ctx.isArchived && ctx.isArchived(b.id))
          if (st === 'untagged') return G.length === 0
          if (st === 'tagged') return G.length > 0
          if (st === 'note') return String(b.note || '').trim().length > 0
          if (st === 'long') return String(b.content || '').replace(/\s/g, '').length > 200
          if (st === 'short') return String(b.content || '').replace(/\s/g, '').length < 60
          if (st === 'today') {
            const d = new Date(); const from = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
            const ms = ctx && ctx.createdMs ? ctx.createdMs(b) : 0
            return ms >= from
          }
          return false
        }
        default: {
          // 引号短语：把正文里的换行/多空格压成单空格再比。
          // 否则用户从卡片里复制一句跨行的话来搜，永远搜不到自己刚看过的块。
          if (tk.phrase) {
            const flat = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').toLowerCase()
            const ph = low(tk.value).replace(/\s+/g, ' ')
            return flat(b.content).indexOf(ph) >= 0 ||
              flat(b.title).indexOf(ph) >= 0 ||
              flat(b.note).indexOf(ph) >= 0 ||
              (b.tags || []).some((t) => low(t).indexOf(ph) >= 0)
          }
          return C.indexOf(v) >= 0 || T.indexOf(v) >= 0 || N.indexOf(v) >= 0 || G.some((g) => g.indexOf(v) >= 0)
        }
      }
    }

    for (const g of parsed.groups) {
      let ok = true
      for (const tk of g) {
        const h = hitOne(tk)
        if (tk.neg ? h : !h) { ok = false; break }
      }
      if (ok) return true
    }
    return false
  }

  /** 给人看的语法提示（搜索落地页用） */
  const CHEATS = [
    { k: 'tag:#灵感', d: '按标签（含子标签）' },
    { k: 'is:liked', d: '只看喜欢的' },
    { k: '"整句短语"', d: '保留空格' },
    { k: 'after:2026-06', d: '某日期之后' },
    { k: 'A -B', d: '排除 B' },
  ]

  return { parse, matches, tokenize, dateRange, CHEATS, FIELDS }
})
