/**
 * draft-tools.js —— 写作区引用与草稿保险箱纯函数库（C1–C4 / T1 纯逻辑）
 * 设计红线：
 *   - 只做纯计算，不碰 DOM、不碰 localStorage、不联网，便于 Node 直接 require 单测。
 *   - 保留原生单 textarea + setRangeText 编辑底座；不实现块流模型 / contenteditable。
 *   - 导出文本绝不带内部 occ / draftId / 编号前缀；链接仅在显式传入 links=true 时输出。
 */
(function (root, factory) {
  const api = factory()
  if (typeof module === 'object' && module.exports) module.exports = api
  if (root && typeof root === 'object') {
    root.HL = root.HL || {}
    root.HL.draftTools = api
  }
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : this), function () {
  'use strict'

  const DRAFT_HISTORY_CAP = 10
  const DRAFT_RECENT_CAP = 30

  function clampInt(v, lo, hi, dflt) {
    const n = Number(v)
    if (!Number.isFinite(n)) return dflt
    return Math.max(lo, Math.min(hi, Math.floor(n)))
  }

  function buildDraftTitle(text) {
    const line = String(text || '').split(/\n/).map((s) => s.replace(/^#+\s*/, '').trim()).find(Boolean) || ''
    const clean = line.replace(/\s+/g, ' ')
    return clean ? clean.slice(0, 24) + (clean.length > 24 ? '…' : '') : '未命名草稿'
  }

  /**
   * 计算在 [start, end) 插入 snippet 的结果（纯字符串运算，供与 setRangeText 对齐）。
   * mode='block'：整段插入，按需补 \n 或 \n\n（不产生三连换行，不全局 replace 以免偏移错位）。
   * mode='inline'：句中插入，按前后字符自动补一个空格。
   * 返回 { text, caret, rawInserted }：rawInserted 可直接传给 ta.setRangeText，caret 为插入后绝对偏移。
   */
  function computeInsert(text, snippet, start, end, opts) {
    const o = opts || {}
    const src = String(text == null ? '' : text)
    const s = String(snippet == null ? '' : snippet).replace(/\r\n?/g, '\n').trim()
    let a = clampInt(start, 0, src.length, src.length)
    let b = clampInt(end, 0, src.length, a)
    if (a > b) { const tmp = a; a = b; b = tmp }
    const left = src.slice(0, a)
    const right = src.slice(b)
    if (!s) return { text: left + right, caret: a, rawInserted: '' }

    if (o.mode === 'inline') {
      const lastCh = left.slice(-1)
      const nextCh = right.charAt(0)
      const noPreSpace = !lastCh || /\s/.test(lastCh) || /[([{<「『“‘—…·]/.test(lastCh)
      const noPostSpace = !nextCh || /\s/.test(nextCh) || /[.,!?;:，。！？；：、)\]}>」』”’]/.test(nextCh)
      const pre = noPreSpace ? '' : ' '
      const post = noPostSpace ? '' : ' '
      const piece = pre + s + post
      return { text: left + piece + right, caret: a + pre.length + s.length, rawInserted: piece }
    }

    let preSep = ''
    if (left) preSep = /\n\n$/.test(left) ? '' : (/\n$/.test(left) ? '\n' : '\n\n')
    let postSep = ''
    if (right) postSep = /^\n\n/.test(right) ? '' : (/^\n/.test(right) ? '\n' : '\n\n')
    const piece = preSep + s + postSep
    return { text: left + piece + right, caret: a + preSep.length + s.length, rawInserted: piece }
  }

  /** 合并多个片段为一次原子插入（多选一次插入 = 一次撤销） */
  function computeInsertMany(text, snippets, start, end, opts) {
    const list = (Array.isArray(snippets) ? snippets : []).map((s) => String(s || '').replace(/\r\n?/g, '\n').trim()).filter(Boolean)
    if (!list.length) {
      const c = computeInsert(text, '', start, end, opts)
      return { text: c.text, caret: c.caret, rawInserted: '' }
    }
    const sep = (opts && opts.mode === 'inline') ? ' ' : '\n\n'
    const joined = list.join(sep)
    const r = computeInsert(text, joined, start, end, opts)
    return r
  }

  /** 提取查询词 tokens（小写、按空白切分） */
  function queryTokens(q) {
    return String(q || '').toLowerCase().split(/\s+/).map((s) => s.trim()).filter(Boolean).slice(0, 8)
  }

  /**
   * 在文本里找第一个命中区间（不区分大小写），返回 {start, end} 或 null。
   */
  function findHitRange(text, tokens) {
    const lower = String(text || '').toLowerCase()
    for (const t of (tokens || [])) {
      const idx = lower.indexOf(t)
      if (idx >= 0) return { start: idx, end: idx + t.length, token: t }
    }
    return null
  }

  /** 命中上下文片段：供 DOM 用 textContent 拼 <mark>，天然防 XSS */
  function contextSnippet(text, tokens, radius) {
    const s = String(text || '').replace(/\s+/g, ' ').trim()
    const r = radius || 26
    if (!s) return { before: '', hit: '', after: '', matched: false }
    const lower = s.toLowerCase()
    let idx = -1, tok = ''
    for (const t of (tokens || [])) {
      const p = lower.indexOf(t)
      if (p >= 0 && (idx < 0 || p < idx)) { idx = p; tok = t }
    }
    if (idx < 0) return { before: '', hit: '', after: s.slice(0, r * 2), matched: false }
    const st = Math.max(0, idx - r)
    const en = Math.min(s.length, idx + tok.length + r)
    return {
      before: (st > 0 ? '…' : '') + s.slice(st, idx),
      hit: s.slice(idx, idx + tok.length),
      after: s.slice(idx + tok.length, en) + (en < s.length ? '…' : ''),
      matched: true,
    }
  }

  /**
   * 素材搜索与过滤（纯函数）。
   * opts: { q, sort:'rel'|'recent'|'liked', likedSet:Set<string>|string[], recentList:[{id,at}], tag, initialsOf:(s)=>string }
   * 返回 Array<{ b, score, noteOnly }>，字段权重：正文/标题 > 标签 > 原卡批注 note。
   */
  function searchBlocks(blocks, opts) {
    const o = opts || {}
    const tokens = queryTokens(o.q)
    const liked = o.likedSet instanceof Set ? o.likedSet : new Set(Array.isArray(o.likedSet) ? o.likedSet : Array.from(o.likedSet || []))
    const recentMap = new Map()
    ;(Array.isArray(o.recentList) ? o.recentList : []).forEach((x, i) => { if (x && x.id) recentMap.set(String(x.id), Number(x.at) || (1000000 - i)) })
    const tag = String(o.tag || '').trim()
    const initialsOf = typeof o.initialsOf === 'function' ? o.initialsOf : null
    const sort = o.sort || 'rel'

    const out = []
    for (const b of (Array.isArray(blocks) ? blocks : [])) {
      if (!b || !b.id) continue
      if (tag) {
        const tags = Array.isArray(b.tags) ? b.tags.map(String) : []
        if (tags.indexOf(tag) < 0 && String(b.theme || '') !== tag) continue
      }
      const isLiked = liked.has(String(b.id))
      if (sort === 'liked' && !isLiked) continue

      const content = String(b.content || '')
      const title = String(b.title || '')
      const note = String(b.note || '')
      const tagsText = (Array.isArray(b.tags) ? b.tags.join(' ') : '') + ' ' + String(b.theme || '')
      const pyTitle = initialsOf ? String(initialsOf(title || content.slice(0, 30)) || '').toLowerCase() : ''
      let score = 0
      let noteHit = false
      let matchedAll = true

      if (tokens.length) {
        const cLow = content.toLowerCase(), tLow = title.toLowerCase(), nLow = note.toLowerCase(), gLow = tagsText.toLowerCase()
        for (const tk of tokens) {
          const inC = cLow.includes(tk), inT = tLow.includes(tk), inN = nLow.includes(tk), inG = gLow.includes(tk)
          const inPy = /^[a-z]+$/.test(tk) && pyTitle.includes(tk)
          if (!inC && !inT && !inN && !inG && !inPy) { matchedAll = false; break }
          if (inC) score += 6 + Math.min(4, cLow.split(tk).length - 1)
          if (inT) score += 9
          if (inG) score += 4
          if (inPy && !inC && !inT) score += 3
          if (inN) { score += 2; noteHit = true }
        }
        if (!matchedAll) continue
      }

      out.push({ b, score, noteOnly: noteHit && !(tokens.some((tk) => content.toLowerCase().includes(tk) || title.toLowerCase().includes(tk))) })
    }

    const tsOf = (b) => Number(b.updatedAt || b.createdAt || b.addedAt || 0)
    out.sort((x, y) => {
      if (sort === 'recent') {
        const ra = recentMap.get(String(x.b.id)) || 0
        const rb = recentMap.get(String(y.b.id)) || 0
        if (rb !== ra) return rb - ra
        return tsOf(y.b) - tsOf(x.b)
      }
      if (sort === 'liked') return tsOf(y.b) - tsOf(x.b)
      if (tokens.length) {
        if (y.score !== x.score) return y.score - x.score
        // 带批注命中的相关性略高，其余同分按最近
        if (x.noteOnly !== y.noteOnly) return x.noteOnly ? 1 : -1
      }
      return tsOf(y.b) - tsOf(x.b)
    })
    return out
  }

  /** 最近使用列表纯函数：返回新的 [{id, at}]，上限 cap（默认 30） */
  function pushRecent(recentList, id, now, cap) {
    const key = String(id || '')
    const base = (Array.isArray(recentList) ? recentList : []).filter((x) => x && x.id && String(x.id) !== key)
    if (!key) return base.slice(0, cap || DRAFT_RECENT_CAP)
    return [{ id: key, at: Number(now) || Date.now() }].concat(base).slice(0, cap || DRAFT_RECENT_CAP)
  }

  /**
   * 历史草稿保险箱纯函数：把当前草稿归档进 history，上限 10 篇。
   * 空稿不归档；若最新一条 text 与当前一致则置顶刷新 archivedAt 而不新增条目。
   */
  function archiveCurrentDraft(draft, history, now) {
    const ts = Number(now) || Date.now()
    const list = Array.isArray(history) ? history.filter((x) => x && typeof x.text === 'string') : []
    const text = String((draft && draft.text) || '')
    if (!text.trim()) return list.slice(0, DRAFT_HISTORY_CAP)
    if (list[0] && list[0].text === text) {
      const head = Object.assign({}, list[0], { archivedAt: ts, src: JSON.parse(JSON.stringify((draft && draft.src) || [])) })
      return [head].concat(list.slice(1, DRAFT_HISTORY_CAP))
    }
    const item = {
      hid: 'h' + ts.toString(36) + Math.random().toString(36).slice(2, 6),
      title: buildDraftTitle(text),
      text: text.slice(0, 200000),
      src: JSON.parse(JSON.stringify((draft && draft.src) || [])).slice(0, 60),
      updatedAt: Number((draft && draft.updatedAt) || ts),
      archivedAt: ts,
    }
    return [item].concat(list).slice(0, DRAFT_HISTORY_CAP)
  }

  function deleteHistoryItem(history, hid) {
    return (Array.isArray(history) ? history : []).filter((x) => x && x.hid !== hid)
  }

  /**
   * 三档导出（纯文本，绝不输出 occ / draftId / 内部键名）：
   *  - plain：只输出 draft.text.trim()
   *  - sources：正文 + \n\n---\n参考来源：\n + 编号清单（同卡多次引用合并一行并标「引用 N 处」）
   *  - review：sources 基础上每条来源下附「我的批注：…」（s.note）与可选「原卡批注：…」（opts.includeCardNote && b.note）
   * opts.links === true 且 opts.linkOf(b) 返回非空链接时，在来源标题后附 Markdown 链接（仅 .md 导出传 true）。
   */
  /** 块引用 token：只存块号+短标题，不复制原文（节省本机存储；导出/复制时再按块号展开全文） */
  const BLOCK_REF_RE = /〔引:([A-Za-z0-9_-]+)(?:\|[^〕\n]*)?〕/g
  function makeBlockRefToken(block) {
    const b = block || {}
    const id = String(b.id || '').trim()
    if (!id) return ''
    const label = String(b.title || b.content || '').replace(/\s+/g, ' ').replace(/[〕|]/g, '').trim().slice(0, 20) || '引用'
    return `〔引:${id}|${label}〕`
  }
  function isBlockRefToken(s) { return /^〔引:[A-Za-z0-9_-]+(?:\|[^〕\n]*)?〕$/.test(String(s || '').trim()) }
  function listBlockRefs(text) {
    const out = []
    const seen = new Set()
    const raw = String(text || '')
    BLOCK_REF_RE.lastIndex = 0
    let m
    while ((m = BLOCK_REF_RE.exec(raw))) {
      const id = m[1]
      if (!seen.has(id)) { seen.add(id); out.push(id) }
    }
    return out
  }
  function expandBlockRefs(text, blocksById) {
    const byId = blocksById instanceof Map ? blocksById : new Map()
    return String(text || '').replace(BLOCK_REF_RE, (_all, id) => {
      const b = byId.get(String(id))
      const body = b ? String(b.content || '').replace(/\r\n?/g, '\n').trim() : ''
      return body || `〔引用缺失:${id}〕`
    })
  }
  /** 把草稿正文切成可读预览片段：普通文字 / 可解析引用 / 缺失引用（只读，不改草稿文本） */
  function blockRefPreviewParts(text, blocksById) {
    const raw = String(text || '')
    const byId = blocksById instanceof Map ? blocksById : new Map()
    const out = []
    let last = 0
    let m
    BLOCK_REF_RE.lastIndex = 0
    while ((m = BLOCK_REF_RE.exec(raw))) {
      if (m.index > last) out.push({ type: 'text', text: raw.slice(last, m.index) })
      const id = String(m[1])
      const b = byId.get(id)
      if (b) {
        const title = String(b.title || b.content || '引用').replace(/\s+/g, ' ').replace(/[〕|]/g, '').trim().slice(0, 40) || '引用'
        out.push({ type: 'ref', id, title, content: String(b.content || '').replace(/\r\n?/g, '\n').trim(), theme: String(b.theme || '') })
      } else {
        out.push({ type: 'gone', id })
      }
      last = m.index + m[0].length
    }
    if (last < raw.length) out.push({ type: 'text', text: raw.slice(last) })
    return out
  }

  function buildDraftExport(draft, blocksById, fmt, opts) {
    const d = draft || {}
    const o = opts || {}
    const byId = blocksById instanceof Map ? blocksById : new Map()
    const body = expandBlockRefs(String(d.text || '').replace(/\r\n?/g, '\n').trim(), byId)
    const mode = fmt || 'plain'
    if (mode === 'plain') return body
    const src = Array.isArray(d.src) ? d.src : []
    if (!src.length) return body

    const order = []
    const groups = new Map()
    for (const s of src) {
      if (!s || !s.id) continue
      const id = String(s.id)
      if (!groups.has(id)) {
        groups.set(id, { id, count: 0, note: '', theme: String(s.theme || '') })
        order.push(id)
      }
      const g = groups.get(id)
      g.count++
      if (!g.note && s.note) g.note = String(s.note).trim()
    }

    const lines = []
    order.forEach((id, i) => {
      const g = groups.get(id)
      const b = byId.get(id)
      let title = ''
      if (b) title = String(b.title || '').trim() || String(b.content || '').replace(/\s+/g, ' ').trim().slice(0, 28)
      if (!title) title = g.theme || '来源卡片'
      const cntTxt = g.count > 1 ? `（引用 ${g.count} 处）` : ''
      let linkTxt = ''
      if (o.links === true && b && typeof o.linkOf === 'function') {
        const u = o.linkOf(b)
        if (u) linkTxt = `（${u}）`
      }
      lines.push(`${i + 1}. 《${title}》${cntTxt}${linkTxt}`)
      if (mode === 'review') {
        if (g.note) lines.push(`   我的批注：${g.note}`)
        if (o.includeCardNote && b && b.note) lines.push(`   原卡批注：${String(b.note).trim()}`)
      }
    })
    if (!lines.length) return body
    return body ? body + '\n\n---\n参考来源：\n' + lines.join('\n') : lines.join('\n')
  }

  /** 云同步错误中文归类（绝不存原始请求头或 Token） */
  function classifyCloudError(errMsg, cfg) {
    const m = String(errMsg || '')
    if (cfg && typeof cfg === 'object' && !String(cfg.token || '').trim()) {
      return { code: 'no-token', label: '未填写访问令牌 Token' }
    }
    if (/\b401\b|bad credentials|requires authentication/i.test(m)) return { code: 'auth-401', label: '令牌无效或已过期（401）' }
    if (/\b403\b|forbidden|resource not accessible|permission/i.test(m) && !/\b404\b/.test(m)) return { code: 'perm-403', label: '令牌权限不足或触发限流（403）' }
    if (/\b404\b/.test(m)) return { code: 'notfound-404', label: '仓库或备份文件不存在，或私有仓库未授权（404）' }
    if (/\b409\b|\b422\b|conflict|does not match|sha/i.test(m) && /冲突|sha|does not match|409|422|conflict/i.test(m)) return { code: 'conflict', label: '远端版本冲突或内容校验未过（409/422）' }
    if (/网络|network|failed to fetch|timeout|econn|超时|无法访问/i.test(m)) return { code: 'network', label: '网络连接失败或访问 GitHub 超时' }
    const clean = m.replace(/(github_pat_[A-Za-z0-9_]+|gh[pousr]_[A-Za-z0-9_]+)/g, '***').slice(0, 120)
    return { code: m ? 'other' : 'unknown', label: clean || '未知原因' }
  }

  /** 仓库名脱敏显示（保留仓库名方便辨认，owner 中段打码；Token 永不写入） */
  function maskRepoName(repoFull) {
    const raw = String(repoFull || '').trim()
    if (!raw) return '未绑定仓库'
    const parts = raw.split('/')
    if (parts.length < 2) return raw.slice(0, 20)
    const owner = parts[0]
    const maskedOwner = owner.length <= 2 ? owner.charAt(0) + '***' : owner.slice(0, 2) + '***' + owner.slice(-1)
    return maskedOwner + '/' + parts.slice(1).join('/')
  }

  const CLOUD_AUTO_FAIL_WINDOW = 30 * 60 * 1000

  /** 兜底抹掉 Token 明文（仓库名已在外层脱敏） */
  function redactTokens(text) {
    return String(text || '').replace(/(github_pat_[A-Za-z0-9_]+|gh[pousr]_[A-Za-z0-9_]+)/g, '***')
  }

  /**
   * 决定一条云同步记录是否写进 App 顶部铃铛日志（方案 A 收尾）：
   * - 手动测试 / 上传 / 拉取：成功与失败都写，方便回看仓库与 commit；
   * - 静默自动备份：成功不写铃铛（避免每次备份都亮未读红点）；失败写铃铛提醒，
   *   但 30 分钟内同一失败原因只写第一条（防断网时日志轰炸）。
   * prevLogs 为「本条写入前」的云同步日志（新在前）。
   */
  function planCloudBellLog(item, prevLogs, now) {
    const it = item || {}
    const nowMs = Number(now) || Date.now()
    const isAuto = it.op === 'auto-push' || it.op === 'auto'
    if (isAuto && it.ok) return null
    if (isAuto && !it.ok) {
      const code = it.reasonCode || 'unknown'
      const dup = (Array.isArray(prevLogs) ? prevLogs : []).some((p) => p && !p.ok && (p.reasonCode || 'unknown') === code && nowMs - Number(p.ts || 0) < CLOUD_AUTO_FAIL_WINDOW)
      if (dup) return null
    }
    const opTxt = { test: '测试连接', push: '手动上传', pull: '手动拉取', auto: '自动备份', 'auto-push': '自动备份' }[it.op] || '云同步'
    const repo = redactTokens(it.repoMasked || '未绑定仓库')
    const branch = String(it.branch || 'main').slice(0, 40)
    const rpath = String(it.path || '').slice(0, 60)
    const where = [branch !== 'main' ? '分支 ' + branch : '', rpath ? '路径 ' + rpath : '', it.commitShort ? 'commit ' + String(it.commitShort).slice(0, 12) : ''].filter(Boolean).join(' · ')
    const text = it.ok
      ? `${opTxt}成功 · 仓库 ${repo}${where ? ' · ' + where : ''}`
      : `${opTxt}失败（${repo}）· ${redactTokens(it.reasonLabel || '未完成')}`
    return {
      level: it.ok ? 'ok' : 'warn',
      text: text.slice(0, 280),
      act: 'cloud-logs',
      actLabel: '去云同步卡',
    }
  }

  /** 生成可粘贴进 Obsidian 日记的 Markdown 同步记录（最近 30 条，脱敏且不含 Token） */
  function buildCloudLogMarkdown(list, opts) {
    const arr = (Array.isArray(list) ? list : []).slice(0, 30)
    if (!arr.length) return ''
    const cell = (v) => redactTokens(v == null ? '' : String(v)).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ')
    const opMap = { push: '手动上传', pull: '手动拉取', test: '测试连接', 'auto-push': '自动备份' }
    const fmtTs = (ts) => {
      const d = new Date(Number(ts) || Date.now())
      const p = (n) => String(n).padStart(2, '0')
      return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
    }
    const lines = [
      '## 工作台 App · GitHub 云同步记录',
      '',
      `导出时间：${fmtTs((opts && opts.now) || Date.now())}（最近 ${arr.length} 条，仓库名已脱敏，不含 Token）`,
      '',
      '| 时间 | 操作 | 结果 | 仓库 | 分支 | Commit | 说明 |',
      '| --- | --- | --- | --- | --- | --- | --- |',
    ]
    for (const r of arr) {
      lines.push(`| ${fmtTs(r.ts)} | ${cell(opMap[r.op] || r.op)} | ${r.ok ? '成功' : '失败'} | ${cell(r.repoMasked || '未绑定仓库')} | ${cell(r.branch || 'main')} | ${cell(r.commitShort || '—')} | ${cell(r.reasonLabel || '')} |`)
    }
    return lines.join('\n')
  }

  /** 云同步日志一行可读文本 */
  function formatCloudLogText(rec) {
    const r = rec || {}
    const opTxt = { test: '测试连接', push: '上传备份', pull: '拉取备份', auto: '自动备份', 'auto-push': '自动备份' }[r.op] || String(r.op || '同步')
    if (r.ok) {
      const extra = r.commitShort ? ` · commit ${r.commitShort}` : (r.count ? ` · ${r.count} 项` : '')
      return `${opTxt}成功${extra}`
    }
    return `${opTxt}失败 · ${r.reasonLabel || '未完成'}`
  }

  return {
    DRAFT_HISTORY_CAP, DRAFT_RECENT_CAP,
    clampInt, buildDraftTitle, computeInsert, computeInsertMany,
    queryTokens, findHitRange, contextSnippet, searchBlocks, pushRecent,
    archiveCurrentDraft, deleteHistoryItem, buildDraftExport,
    makeBlockRefToken, isBlockRefToken, listBlockRefs, expandBlockRefs, blockRefPreviewParts,
    classifyCloudError, maskRepoName, formatCloudLogText,
    planCloudBellLog, buildCloudLogMarkdown,
  }
})
