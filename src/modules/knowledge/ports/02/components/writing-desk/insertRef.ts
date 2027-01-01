import type { App } from 'obsidian'
import { buildNaturalCitation } from '../../services/citationService.ts'

/**
 * 写作台引用落位（2027-01-01 统一引用体系，豆包工作）
 *
 * 口径：
 *   · 新文档用 Obsidian 原生脚注 `[^n]` + 文末 `[^n]: 《源》 › 路径 · [[源#^块|标题]]`：
 *     阅读视图 / 实时预览自动渲染成可点击上标，点击跳到出处。
 *   · 旧文档若已有 `## 引用来源` 的手写 `[n]`，继续沿用旧格式，不破坏旧笔记。
 *   · 自然内联引用 `（参见 [[...]]）` 与脚注共用同一套编号：同一来源复用同一个号，
 *     自然引用后附角标（新文档 `[^n]`、旧文档 `[n]`），文末自动补出来源条目。
 *   · embed 模式 `![[...]]` 只存链接不复制原文；摘录直接引语请用 `>` 引用块（重复检测跳过引用块）。
 */

export type CitationStyle = 'native' | 'legacy'

export interface ParsedCitationEntry {
  n: number
  style: CitationStyle
  key: string
  line: number
  raw: string
}

export interface CitationState {
  entries: ParsedCitationEntry[]
  maxN: number
  style: CitationStyle
  legacySectionIndex: number
  legacyLastLine: number
}

export interface CitationPlan {
  n: number
  marker: string
  entryLine?: string
  style: CitationStyle
  state: CitationState
}

function normalizeFileTarget(raw: string): string {
  return String(raw || '')
    .split('#')[0]
    .replace(/\\/g, '/')
    .replace(/\.md$/i, '')
    .replace(/^\/+|\/+$/g, '')
    .trim()
    .toLowerCase()
}

function keyFromLinkTarget(target: string): string {
  const clean = String(target || '').trim()
  const block = /#\^([\w-]+)/.exec(clean)
  if (block) return `block:${block[1].replace(/^\^/, '')}`
  const file = normalizeFileTarget(clean)
  return file ? `doc:${file}` : ''
}

function keyFromEntryLine(raw: string): string {
  const m = /\[\[([^\]|]+)(?:\|[^\]]+)?\]\]/.exec(raw)
  return m ? keyFromLinkTarget(m[1]) : ''
}

/** 解析当前文档里的引用状态：同时认识原生 `[^n]:` 与旧式 `## 引用来源` 的 `[n]`。 */
export function parseCitationState(content: string): CitationState {
  const text = String(content ?? '').replace(/\r\n?/g, '\n')
  const lines = text.split('\n')
  const entries: ParsedCitationEntry[] = []
  let inFence = false
  let legacySectionIndex = -1
  let legacyLastLine = -1
  let inLegacySection = false
  let maxN = 0

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i]
    const t = rawLine.trim()
    if (!inFence && /^(```|~~~)/.test(t)) { inFence = true; continue }
    if (inFence) { if (/^(```|~~~)/.test(t)) inFence = false; continue }

    const native = /^\[\^(\d+)\]:\s*(.+)$/.exec(t)
    if (native) {
      const n = parseInt(native[1], 10)
      entries.push({ n, style: 'native', key: keyFromEntryLine(native[2]), line: i, raw: rawLine })
      if (n > maxN) maxN = n
      continue
    }

    if (inLegacySection) {
      if (/^#{1,6}\s/.test(t)) {
        inLegacySection = false
      } else {
        const legacy = /^[-*]?\s*\[(\d+)\]\s+(.+)$/.exec(t)
        if (legacy) {
          const n = parseInt(legacy[1], 10)
          entries.push({ n, style: 'legacy', key: keyFromEntryLine(legacy[2]), line: i, raw: rawLine })
          legacyLastLine = i
          if (n > maxN) maxN = n
        }
        continue
      }
    }

    if (legacySectionIndex < 0 && /^##\s+引用来源\s*$/.test(t)) {
      legacySectionIndex = i
      legacyLastLine = i
      inLegacySection = true
      continue
    }

    // 原生标记里的最大编号也纳入，防手写未定义脚注时撞号
    const markers = rawLine.match(/\[\^(\d+)\]/g)
    if (markers) {
      for (const mk of markers) {
        const n = parseInt(mk.slice(2, -1), 10)
        if (n > maxN) maxN = n
      }
    }
  }

  const hasLegacy = entries.some((e) => e.style === 'legacy')
  const hasNative = entries.some((e) => e.style === 'native')
  const style: CitationStyle = hasLegacy && !hasNative ? 'legacy' : 'native'
  return { entries, maxN, style, legacySectionIndex, legacyLastLine }
}

/** 兼容旧调用：返回旧式脚注区的定位信息（新增字段不影响原调用方）。 */
export function parseFootnotes(content: string) {
  const state = parseCitationState(content)
  const legacy = state.entries.filter((e) => e.style === 'legacy')
  return {
    sectionIndex: state.legacySectionIndex,
    entries: legacy.map((e) => ({ n: e.n, blockId: e.key.replace(/^block:/, '') })),
    lastEntryLine: state.legacyLastLine,
    maxN: state.maxN,
  }
}

/** 取高亮块在其源文档中的完整祖先标题链（大纲路径），如「一级 › 二级 › 三级」 */
export function resolveHeadingChain(app: App, b: any): string {
  try {
    if (!b.filePath) return ''
    const af: any = app.vault.getAbstractFileByPath(b.filePath)
    if (!af || typeof af.extension !== 'string') return ''
    const cache = app.metadataCache.getFileCache(af)
    const heads = cache?.headings || []
    const blkLine = typeof b.lineNumber === 'number' ? b.lineNumber : -1
    const byLevel: Record<number, string> = {}
    for (const h of heads) {
      if (h.position.start.line < blkLine) byLevel[h.level] = h.heading
    }
    const chain: string[] = []
    for (let l = 1; l <= 6; l++) if (byLevel[l]) chain.push(byLevel[l])
    return chain.join(' › ')
  } catch (e) { return '' }
}

function cleanBlockLabel(b: any): string {
  return String(b.title || (b.content || '').slice(0, 20) || '块').replace(/[\r\n|]+/g, ' ').replace(/[\[\]]/g, ' ').trim() || '块'
}

/** 块来源的来源条目正文（不含 `[^n]:` / `[n]` 前缀） */
export function buildBlockCitationBody(app: App, b: any): string | null {
  const id = String(b?.id || '').replace(/^\^/, '')
  if (!id) return null
  const src = (b.fileName || String(b.filePath || '').split('/').pop() || '').replace(/\.md$/i, '')
  if (!src) return null
  const outline = resolveHeadingChain(app, b)
  const label = cleanBlockLabel(b)
  return `《${src}》${outline ? ' › ' + outline : ''} · [[${src}#^${id}|${label}]]`
}

/** 旧格式单条脚注：`[n] 《源文档》 › 大纲路径 · [[源文档#^id|标题]]` */
export function buildFootnoteEntry(n: number, b: any, outline: string): string {
  const src = (b.fileName || String(b.filePath || '').split('/').pop() || '').replace(/\.md$/i, '')
  const label = cleanBlockLabel(b)
  return `[${n}] 《${src}》${outline ? ' › ' + outline : ''} · [[${src}#^${b.id}|${label}]]`
}

export interface CitationSource {
  key: string
  entryBody: string
}

/** 高亮块 → 统一来源（key 与 entryBody） */
export function citationSourceFromBlock(app: App, block: any): CitationSource | null {
  const id = String(block?.id || '').replace(/^\^/, '')
  const body = buildBlockCitationBody(app, block)
  if (!id || !body) return null
  return { key: `block:${id}`, entryBody: body }
}

/** 文档 / 原始 wikilink → 统一来源（key 与 entryBody） */
export function citationSourceFromLink(rawLink: string): { source: CitationSource; linkMarkup: string } | null {
  const clean = String(rawLink || '').trim().replace(/^!/, '')
  if (!clean.startsWith('[[') || !clean.endsWith(']]')) return null
  const inner = clean.slice(2, -2)
  const pipe = inner.indexOf('|')
  const targetPart = (pipe >= 0 ? inner.slice(0, pipe) : inner).trim()
  const alias = pipe >= 0 ? inner.slice(pipe + 1).trim() : ''
  if (!targetPart) return null
  const file = targetPart.split('#')[0].trim()
  const base = (file.split('/').pop() || file).replace(/\.md$/i, '')
  const display = alias || base || '来源'
  const key = keyFromLinkTarget(targetPart)
  if (!key) return null
  // 块链接：一律写成不带 `!`、不带别名的 `[[文件#^锚点]]`，让「更好的嵌入」把原文行内渲染出来；
  // 文档级链接没有块锚点可展开，保留 `（参见 [[文档]]）` 的普通链接形态。
  const blockMatch = /#\^([A-Za-z0-9_-]+)/.exec(targetPart)
  const linkMarkup = blockMatch
    ? (file ? `[[${file}#^${blockMatch[1]}]]` : `[[#^${blockMatch[1]}]]`)
    : `（参见 ${clean}）`
  return {
    source: { key, entryBody: `《${display}》 · ${clean}` },
    linkMarkup,
  }
}

/**
 * 为一条来源分配编号 / 角标：
 * 已有同源条目复用旧号；新来源取 maxN+1，默认跟随文档现有风格（新文档 = 原生上标）。
 */
export function planCitationForContent(content: string, source: CitationSource, opts?: { style?: CitationStyle }): CitationPlan {
  const state = parseCitationState(content)
  const existing = state.entries.find((e) => e.key && e.key === source.key)
  if (existing) {
    return {
      n: existing.n,
      marker: existing.style === 'native' ? `[^${existing.n}]` : `[${existing.n}]`,
      style: existing.style,
      state,
    }
  }
  const n = state.maxN + 1
  const style = opts?.style ?? state.style
  return {
    n,
    marker: style === 'native' ? `[^${n}]` : `[${n}]`,
    entryLine: style === 'native' ? `[^${n}]: ${source.entryBody}` : `[${n}] ${source.entryBody}`,
    style,
    state,
  }
}

/** 把来源条目写进正文末尾（原生）或旧式「## 引用来源」区（兼容旧文档）。 */
export function appendCitationEntriesToContent(content: string, lines: string[], style: CitationStyle, state?: CitationState): string {
  if (!lines.length) return content
  const normalized = String(content ?? '').replace(/\r\n?/g, '\n')
  if (style === 'native') {
    const base = normalized.replace(/\s*$/, '')
    return base ? `${base}\n\n${lines.join('\n')}\n` : `${lines.join('\n')}\n`
  }
  const st = state ?? parseCitationState(normalized)
  const out = normalized.split('\n')
  if (st.legacySectionIndex >= 0) {
    const at = (st.legacyLastLine >= 0 ? st.legacyLastLine : st.legacySectionIndex) + 1
    out.splice(at, 0, ...lines)
    return out.join('\n')
  }
  const base = normalized.replace(/\s*$/, '')
  return `${base ? base + '\n\n' : ''}## 引用来源\n${lines.join('\n')}\n`
}

/** 用编辑器 API 把条目追加到末尾或旧式来源区（保持光标与撤销栈）。 */
function appendEntryLinesThroughEditor(editor: any, lines: string[], style: CitationStyle): void {
  if (!lines.length) return
  if (typeof editor.getValue !== 'function' || typeof editor.replaceRange !== 'function' || typeof editor.getLine !== 'function' || typeof editor.lastLine !== 'function') return
  const fresh = parseCitationState(editor.getValue())
  if (style === 'legacy' && fresh.legacySectionIndex >= 0) {
    const atLine = fresh.legacyLastLine >= 0 ? fresh.legacyLastLine : fresh.legacySectionIndex
    const ch = editor.getLine(atLine).length
    editor.replaceRange('\n' + lines.join('\n'), { line: atLine, ch })
    return
  }
  if (style === 'legacy') {
    const content = String(editor.getValue())
    const lastLine = editor.lastLine()
    const endCh = editor.getLine(lastLine).length
    const prefix = content.length === 0 ? '' : content.endsWith('\n') ? '\n' : '\n\n'
    editor.replaceRange(prefix + '## 引用来源\n' + lines.join('\n') + '\n', { line: lastLine, ch: endCh })
    return
  }
  const content = String(editor.getValue())
  const lastLine = editor.lastLine()
  const endCh = editor.getLine(lastLine).length
  const prefix = content.length === 0 ? '' : content.endsWith('\n') ? '\n' : '\n\n'
  editor.replaceRange(prefix + lines.join('\n') + '\n', { line: lastLine, ch: endCh })
}

/**
 * 把一个或多个高亮块插入到 CodeMirror 编辑器光标处，并自动维护文末引用来源。
 * 同一源块在本文复用同一编号；新文档插原生可点击上标 `[^n]`，旧文档沿用 `[n]`。
 */
export function insertRefBlocksIntoEditor(app: App, editor: any, blocks: any[]): { marks: string[]; added: number } {
  if (!editor || typeof editor.getValue !== 'function') {
    return { marks: [], added: 0 }
  }
  const content = editor.getValue()
  const state = parseCitationState(content)
  const docStyle = state.style
  const known = new Map<string, { n: number; style: CitationStyle }>()
  for (const e of state.entries) if (e.key) known.set(e.key, { n: e.n, style: e.style })

  let nextN = state.maxN
  const marks: string[] = []
  const newLines: string[] = []
  for (const b of blocks) {
    const src = citationSourceFromBlock(app, b)
    if (!src) continue
    const ex = known.get(src.key)
    let n: number
    let style: CitationStyle
    if (ex) {
      n = ex.n
      style = ex.style
    } else {
      nextN += 1
      n = nextN
      style = docStyle
      newLines.push(style === 'native' ? `[^${n}]: ${src.entryBody}` : `[${n}] ${src.entryBody}`)
      known.set(src.key, { n, style })
    }
    marks.push(style === 'native' ? `[^${n}]` : `[${n}]`)
  }
  if (marks.length === 0) return { marks, added: 0 }
  editor.replaceSelection(marks.join(' ') + ' ')
  if (newLines.length) appendEntryLinesThroughEditor(editor, newLines, docStyle)
  return { marks, added: newLines.length }
}

export interface NaturalCitationResult {
  text: string
  cite: string
  marker: string
  n: number
  style: CitationStyle
  added: number
}

/**
 * 写入行内原文引用并挂上同一套角标编号：
 *   块引用 → `[[源文#^块id]][^n]`（不带 `!` / 别名，交给「更好的嵌入」在编辑与阅读时行内渲染原文，
 *   角标紧随原文之后）；文档级引用 → `（参见 [[文档]]）[^n]`。
 * 文末自动维护来源条目；同源复用编号。block 缺省时接受原始 wikilink（文档级 / 块级均可用）。
 */
export function insertNaturalCitationAtEditor(
  app: App,
  editor: any,
  block: any | null,
  rawLink?: string,
): NaturalCitationResult | null {
  if (!editor || typeof editor.getValue !== 'function' || typeof editor.replaceSelection !== 'function') return null
  let source: CitationSource | null = null
  let cite = ''
  if (block && block.id) {
    source = citationSourceFromBlock(app, block)
    cite = source ? buildNaturalCitation(block) : ''
  }
  if (!source || !cite) {
    const parsed = rawLink ? citationSourceFromLink(rawLink) : null
    if (!parsed) return null
    source = parsed.source
    cite = parsed.linkMarkup
  }
  if (!cite) return null
  const content = editor.getValue()
  const plan = planCitationForContent(content, source)
  const text = `${cite}${plan.marker}`
  editor.replaceSelection(text)
  if (plan.entryLine) appendEntryLinesThroughEditor(editor, [plan.entryLine], plan.style)
  return { text, cite, marker: plan.marker, n: plan.n, style: plan.style, added: plan.entryLine ? 1 : 0 }
}

/**
 * 批量落位计划引用（写回整篇正文场景）：在正文末尾补「## 计划引用落位」段落，
 * 每条自然引用同样挂角标并在文末补来源条目。纯内容变换，方便单测。
 */
export function appendNaturalCitationsToContent(
  app: App,
  content: string,
  refs: Array<{ block?: any | null; rawLink: string }>,
): { content: string; lines: string[]; added: number } {
  let planning = content
  const lines: string[] = []
  const pending: Array<{ line: string; style: CitationStyle }> = []
  let added = 0
  for (const ref of refs) {
    let source: CitationSource | null = null
    let cite = ''
    if (ref.block && ref.block.id) {
      source = citationSourceFromBlock(app, ref.block)
      cite = source ? buildNaturalCitation(ref.block) : ''
    }
    if (!source || !cite) {
      const parsed = citationSourceFromLink(ref.rawLink)
      if (!parsed) continue
      source = parsed.source
      cite = parsed.linkMarkup
    }
    const plan = planCitationForContent(planning, source)
    lines.push(`${cite}${plan.marker}`)
    if (plan.entryLine) {
      pending.push({ line: plan.entryLine, style: plan.style })
      planning = appendCitationEntriesToContent(planning, [plan.entryLine], plan.style, parseCitationState(planning))
      added += 1
    }
  }
  if (!lines.length) return { content, lines, added: 0 }
  const base = String(content ?? '').replace(/\r\n?/g, '\n').replace(/\s*$/, '')
  let next = `${base ? base + '\n\n' : ''}## 计划引用落位\n${lines.join('\n')}\n`
  const legacy = pending.filter((p) => p.style === 'legacy').map((p) => p.line)
  const native = pending.filter((p) => p.style === 'native').map((p) => p.line)
  if (legacy.length) next = appendCitationEntriesToContent(next, legacy, 'legacy', parseCitationState(next))
  if (native.length) next = appendCitationEntriesToContent(next, native, 'native', parseCitationState(next))
  return { content: next, lines, added }
}
