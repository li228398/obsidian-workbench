import {
  CHAPTER_STATUSES,
  type ChapterMeta,
  type ChapterPatch,
  type ChapterStatus,
  type IdeaItem,
  type NewProjectInput,
  type ParsedProject,
  type PlannedRefMeta,
  type ProjectFrontmatter,
  type SupportDocRef,
} from './types.ts'

const HEAD_RE = /^\s*-\s*(\[\[[^\]]+\]\])(.*)$/
/** 手稿树最多 3 层：depth 0 / 1 / 2 */
export const MAX_CHAPTER_DEPTH = 2
const DETAIL_PREFIX_RE = /^\s*[-*]\s*([^：:]+?)[：:]\s*(.*)$/
const SECTION_HEAD_RE = /^##\s+(.+?)\s*$/

function stripQuotes(v: string): string {
  const t = v.trim()
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) return t.slice(1, -1)
  return t
}

function parseWikilink(raw: string): { target: string; display: string } | null {
  const m = raw.trim().match(/^\[\[([^\]]+)\]\]$/)
  if (!m) return null
  const inner = m[1]
  const pipe = inner.indexOf('|')
  const targetPart = (pipe >= 0 ? inner.slice(0, pipe) : inner).trim()
  const alias = pipe >= 0 ? inner.slice(pipe + 1).trim() : ''
  if (!targetPart) return null
  const base = targetPart.split('/').pop()?.replace(/\.md$/i, '') ?? targetPart
  return { target: targetPart, display: alias || base }
}

function splitRefLink(raw: string): PlannedRefMeta | null {
  const linkRaw = raw.trim()
  if (!linkRaw.startsWith('[[') || !linkRaw.endsWith(']]')) return null
  const info = parseWikilink(linkRaw)
  if (!info) return null
  const inner = linkRaw.slice(2, -2)
  const pipe = inner.indexOf('|')
  const targetPart = (pipe >= 0 ? inner.slice(0, pipe) : inner).trim()
  const hash = targetPart.indexOf('#')
  const fileTarget = (hash >= 0 ? targetPart.slice(0, hash) : targetPart).trim()
  let blockId: string | undefined
  if (hash >= 0) {
    const anchor = targetPart.slice(hash + 1).trim()
    if (anchor.startsWith('^')) blockId = anchor.slice(1).trim()
  }
  return {
    linkRaw,
    target: info.target,
    display: info.display,
    blockId: blockId || undefined,
    fileTarget: fileTarget || info.target,
  }
}

function splitLines(raw: string): { lines: string[]; frontmatterEnd: number } {
  const lines = raw.replace(/\r\n/g, '\n').split('\n')
  let frontmatterEnd = 0
  if (lines.length > 0 && lines[0].replace(/^\uFEFF/, '').trim() === '---') {
    for (let i = 1; i < lines.length; i++) {
      const t = lines[i].trim()
      if (t === '---' || t === '...') { frontmatterEnd = i + 1; break }
    }
  }
  return { lines, frontmatterEnd }
}

function parseFrontmatter(lines: string[], end: number): ProjectFrontmatter {
  const map: Record<string, string> = {}
  for (let i = 1; i < end - 1; i++) {
    const m = lines[i].match(/^\s*([^:#][^:]*?)\s*:\s*(.*)$/)
    if (!m) continue
    map[m[1].trim()] = stripQuotes(m[2])
  }
  const twRaw = (map['目标字数'] ?? '').trim()
  const twNum = /^\d+$/.test(twRaw) ? Number(twRaw) : null
  return {
    type: map['类型'] ?? '',
    status: map['状态'] || '起草',
    targetWords: twNum && twNum > 0 ? twNum : null,
    created: map['创建'] ?? '',
    updated: map['更新'] ?? '',
  }
}

interface SectionRange { heading: number; start: number; end: number }

function findSections(lines: string[], from: number): Map<string, SectionRange> {
  const map = new Map<string, SectionRange>()
  const heads: Array<{ line: number; name: string }> = []
  let inFence = false
  let fenceChar = ''
  for (let i = from; i < lines.length; i++) {
    const line = lines[i]
    const fm = line.match(/^\s*(```|~~~)/)
    if (fm) {
      if (!inFence) { inFence = true; fenceChar = fm[1] } else if (fm[1] === fenceChar) { inFence = false; fenceChar = '' }
      continue
    }
    if (inFence) continue
    const m = line.match(SECTION_HEAD_RE)
    if (m) heads.push({ line: i, name: m[1].trim() })
  }
  for (let i = 0; i < heads.length; i++) {
    const h = heads[i]
    const end = i + 1 < heads.length ? heads[i + 1].line : lines.length
    if (!map.has(h.name)) map.set(h.name, { heading: h.line, start: h.line + 1, end })
  }
  return map
}

function parseChapterBlock(
  lines: string[],
  lineIndex: number,
  blockEnd: number,
  index: number,
  depth = 0,
  parentIndex: number | null = null,
): { meta?: ChapterMeta; paraIndex?: number } {
  const head = lines[lineIndex]
  const m = head.match(HEAD_RE)
  if (!m) return {}
  const linkRaw = m[1]
  const linkInfo = parseWikilink(linkRaw)
  if (!linkInfo) return {}
  const rest = m[2] ?? ''
  const restTrim = rest.trim()
  const hasSep = restTrim.startsWith('｜') || restTrim.startsWith('|')
  const rawParts = hasSep ? restTrim.split(/[｜|]/) : []
  if (rawParts.length > 0 && rawParts[0].trim() === '') rawParts.shift()
  const parts = rawParts.map((p) => p.trim())
  const statusRaw = parts[0] ?? ''
  const statusOk = (CHAPTER_STATUSES as readonly string[]).includes(statusRaw)
  const targetRaw = parts[1] ?? ''
  const targetOk = targetRaw === '' || /^\d+$/.test(targetRaw)
  const purposeRaw = parts.length >= 3 ? parts.slice(2).join('｜') : ''
  const purposeOk = /^作用[：:]/.test(purposeRaw)
  const valid = hasSep && parts.length >= 3 && statusOk && targetOk && purposeOk
  const status: ChapterStatus = statusOk ? (statusRaw as ChapterStatus) : '待写'
  const targetWords = targetRaw !== '' && /^\d+$/.test(targetRaw) ? Number(targetRaw) : null
  const purpose = purposeRaw.replace(/^作用[：:]\s*/, '').trim()

  const detailLines = lines.slice(lineIndex + 1, blockEnd)
  const points: string[] = []
  let blocker = ''
  let nextStep = ''
  let question = ''
  const plannedRefs: PlannedRefMeta[] = []
  const extraDetailLines: string[] = []
  for (const dl of detailLines) {
    const dm = dl.match(DETAIL_PREFIX_RE)
    if (!dm) { if (dl.trim()) extraDetailLines.push(dl); continue }
    const key = dm[1].trim()
    const val = dm[2].trim()
    if (key === '要点') {
      for (const p of val.split(/[;；]/)) { const t = p.trim(); if (t && !points.includes(t)) points.push(t) }
    } else if (key === '卡点') blocker = val
    else if (key === '下一步') nextStep = val
    else if (key === '问题') question = val
    else if (key === '计划引用') {
      const ref = splitRefLink(val)
      if (ref && !plannedRefs.some((r) => r.linkRaw === ref.linkRaw)) plannedRefs.push(ref)
      else if (!ref) extraDetailLines.push(dl)
    }
    else if (key !== '作用') extraDetailLines.push(dl)
  }
  return {
    meta: {
      index,
      lineIndex,
      depth,
      parentIndex,
      detailEnd: blockEnd,
      blockEnd,
      linkRaw,
      linkTarget: linkInfo.target,
      displayTitle: linkInfo.display,
      status,
      targetWords,
      purpose,
      points,
      blocker,
      nextStep,
      question,
      plannedRefs,
      extraDetailLines,
      valid,
    },
  }
}

/** 解析 _项目.md：宽容解析，未知行/注释保留在原文里，写回只动目标块。 */
export function parseProjectDoc(raw: string): ParsedProject {
  const { lines, frontmatterEnd } = splitLines(raw)
  const frontmatter = parseFrontmatter(lines, frontmatterEnd)
  const sections = findSections(lines, frontmatterEnd)

  const outlineFields: Record<string, string> = {}
  const outlineExtraLines: string[] = []
  const outlineSec = sections.get('写作纲领')
  if (outlineSec) {
    for (let i = outlineSec.start; i < outlineSec.end; i++) {
      const line = lines[i]
      if (!line.trim()) continue
      const m = line.match(/^\s*[-*]\s*([^：:]+?)[：:]\s*(.*)$/)
      if (m) outlineFields[m[1].trim()] = m[2].trim()
      else outlineExtraLines.push(line)
    }
  }

  const chapters: ChapterMeta[] = []
  const chaptersSec = sections.get('章节')
  if (chaptersSec) {
    const lastAtDepth: Array<number | undefined> = [undefined, undefined, undefined]
    let i = chaptersSec.start
    while (i < chaptersSec.end) {
      const line = lines[i]
      if (HEAD_RE.test(line)) {
        // 手稿树：紧跟在头行后的同/更深缩进wikilink头算下一章；本层细节遇到空行、下一章头或顶格行即止。
        let j = i + 1
        while (j < chaptersSec.end) {
          const l = lines[j]
          if (l.trim() === '') break
          if (HEAD_RE.test(l)) break
          if (!/^\s/.test(l)) break
          j++
        }
        const indentStr = (line.match(/^\s*/) ?? [''])[0].replace(/\t/g, '  ')
        const rawDepth = Math.floor(indentStr.length / 2)
        let depth = Math.min(rawDepth, MAX_CHAPTER_DEPTH)
        while (depth > 0 && lastAtDepth[depth - 1] === undefined) depth--
        const parentIndex = depth > 0 ? (lastAtDepth[depth - 1] ?? null) : null
        const parsed = parseChapterBlock(lines, i, j, chapters.length, depth, parentIndex)
        if (parsed.meta) {
          const idx = chapters.length
          chapters.push(parsed.meta)
          lastAtDepth[depth] = idx
          for (let d = depth + 1; d <= MAX_CHAPTER_DEPTH; d++) lastAtDepth[d] = undefined
        }
        i = Math.max(j, i + 1)
      } else i++
    }
    // 子树结束位置：后续所有更深的章都归入上一章子树（含同父的后续兄弟）
    for (let k = chapters.length - 1; k >= 0; k--) {
      let last = k
      while (last + 1 < chapters.length && chapters[last + 1].depth > chapters[k].depth) last++
      chapters[k].blockEnd = chapters[last].detailEnd
    }
  }

  const support: SupportDocRef[] = []
  const supportSec = sections.get('支撑文档')
  if (supportSec) {
    for (let i = supportSec.start; i < supportSec.end; i++) {
      const m = lines[i].match(/^\s*[-*]\s*(\[\[[^\]]+\]\])/)
      if (!m) continue
      const info = parseWikilink(m[1])
      if (!info) continue
      support.push({ linkRaw: m[1], target: info.target, display: info.display })
    }
  }

  const cs = sections.get('章节')
  return {
    lines,
    frontmatter,
    hasType: frontmatter.type === '长文作品',
    outlineFields,
    outlineExtraLines,
    chapters,
    support,
    chaptersSection: cs ? { heading: cs.heading, start: cs.start, end: cs.end } : null,
  }
}

/** 只改 frontmatter 某字段，其余行原样保留；缺字段时补在 --- 前。 */
export function setFrontmatterField(raw: string, key: string, value: string): string {
  const { lines, frontmatterEnd } = splitLines(raw)
  const line = `${key}: ${value}`
  if (frontmatterEnd === 0) return `---\n${line}\n---\n\n${lines.join('\n')}`
  for (let i = 1; i < frontmatterEnd - 1; i++) {
    const m = lines[i].match(/^(\s*)([^:#][^:]*?)\s*:/)
    if (m && m[2].trim() === key) {
      lines[i] = `${m[1]}${key}: ${value}`
      return lines.join('\n')
    }
  }
  lines.splice(frontmatterEnd - 1, 0, line)
  return lines.join('\n')
}

export function touchProjectUpdated(raw: string, date: string): string {
  return setFrontmatterField(raw, '更新', date)
}

export function setProjectStatus(raw: string, status: string): string {
  return setFrontmatterField(raw, '状态', status)
}

export function setProjectTargetWords(raw: string, targetWords: number | null): string {
  return setFrontmatterField(raw, '目标字数', targetWords && targetWords > 0 ? String(targetWords) : '')
}

/** 更新 ## 写作纲领 里某个字段（只替换该行；缺则补在区块末尾；缺区块则文末补）。 */
export function updateOutlineField(raw: string, key: string, value: string): string {
  const { lines, frontmatterEnd } = splitLines(raw)
  const sections = findSections(lines, frontmatterEnd)
  const sec = sections.get('写作纲领')
  if (!sec) {
    while (lines.length > 0 && lines[lines.length - 1].trim() === '') lines.pop()
    lines.push('', '## 写作纲领', `- ${key}：${value}`, '')
    return lines.join('\n')
  }
  const re = new RegExp(`^(\\s*[-*]\\s*)${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[：:]`)
  for (let i = sec.start; i < sec.end; i++) {
    const m = lines[i].match(re)
    if (m) {
      lines[i] = `${m[1]}${key}：${value}`
      return lines.join('\n')
    }
  }
  let insertPos = sec.end
  while (insertPos > sec.start && lines[insertPos - 1].trim() === '') insertPos--
  lines.splice(insertPos, 0, `- ${key}：${value}`)
  return lines.join('\n')
}

function setDetailLine(detailLines: string[], field: '要点' | '卡点' | '下一步' | '问题', content: string): void {
  const re = new RegExp(`^\\s*[-*]\\s*${field}[：:]`)
  const idx = detailLines.findIndex((l) => re.test(l))
  if (content.trim() === '') {
    if (idx >= 0) detailLines.splice(idx, 1)
    return
  }
  const line = `  - ${field}：${content.trim()}`
  if (idx >= 0) detailLines[idx] = line
  else detailLines.push(line)
}

/** 多行细节（计划引用）：删掉旧的所有同名字段行，再在末尾按顺序追加。 */
function setMultiDetailLines(detailLines: string[], field: '计划引用', values: string[]): void {
  const re = new RegExp(`^\\s*[-*]\\s*${field}[：:]`)
  for (let i = detailLines.length - 1; i >= 0; i--) {
    if (re.test(detailLines[i])) detailLines.splice(i, 1)
  }
  const clean = values.map((v) => v.trim()).filter((v) => v && !/[\r\n]/.test(v))
  for (const v of clean) detailLines.push(`  - ${field}：${v}`)
}

/** 更新某一章（只替换该章头行与指定细节行，未知行保留）。解析失败/不存在时原样返回。 */
export function updateChapterInDoc(raw: string, chapterIndex: number, patch: ChapterPatch): string {
  const doc = parseProjectDoc(raw)
  const ch = doc.chapters[chapterIndex]
  if (!ch || !ch.valid) return raw
  const lines = [...doc.lines]
  const status = patch.status ?? ch.status
  const targetWords = patch.targetWords !== undefined ? patch.targetWords : ch.targetWords
  const purpose = patch.purpose !== undefined ? patch.purpose : ch.purpose
  const newHead = `${'  '.repeat(ch.depth)}- ${ch.linkRaw}｜${status}｜${targetWords ?? ''}｜作用：${purpose}`
  const details = lines.slice(ch.lineIndex + 1, ch.detailEnd)
  if (patch.points !== undefined) setDetailLine(details, '要点', patch.points.map((p) => p.trim()).filter(Boolean).join('；'))
  if (patch.blocker !== undefined) setDetailLine(details, '卡点', patch.blocker)
  if (patch.nextStep !== undefined) setDetailLine(details, '下一步', patch.nextStep)
  if (patch.question !== undefined) setDetailLine(details, '问题', patch.question)
  if (patch.plannedRefs !== undefined) setMultiDetailLines(details, '计划引用', patch.plannedRefs)
  // 只替换本层头行与细节，子章原样留在后面
  lines.splice(ch.lineIndex, ch.detailEnd - ch.lineIndex, newHead, ...details)
  return lines.join('\n')
}

// ───────────────────────── V5.0 手稿树：缩进嵌套（最多 3 层）与升降级 / 移动 ─────────────────────────

interface FlatChapterNode {
  head: string
  details: string[]
  depth: number
}

function extractFlatNodes(doc: ParsedProject): FlatChapterNode[] {
  return doc.chapters.map((ch) => ({
    head: (doc.lines[ch.lineIndex] ?? '').replace(/^\s+/, ''),
    details: doc.lines.slice(ch.lineIndex + 1, ch.detailEnd),
    depth: ch.depth,
  }))
}

/** 规范层级：首章只能顶层；每章至多比前一章深一层；最深 MAX_CHAPTER_DEPTH。 */
function normalizeFlatDepths(nodes: FlatChapterNode[]): FlatChapterNode[] {
  let prev = -1
  return nodes.map((n) => {
    const depth = Math.max(0, Math.min(n.depth, MAX_CHAPTER_DEPTH, prev + 1))
    prev = depth
    return { ...n, depth }
  })
}

function renderFlatNodes(nodes: FlatChapterNode[]): string[] {
  const out: string[] = []
  for (const n of nodes) {
    // 顶层章之间空一行；子章紧跟在父章细节之后（不再插空行）
    if (n.depth === 0 && out.length > 0) out.push('')
    out.push(`${'  '.repeat(n.depth)}${n.head}`)
    out.push(...n.details)
  }
  return out
}

/** 用新的扁平节点序列重建 ## 章节：保留前缀、后缀与散落在章节之间的非空未知行。 */
function rebuildChaptersSection(raw: string, doc: ParsedProject, nodes: FlatChapterNode[]): string {
  const sec = doc.chaptersSection
  if (!sec || doc.chapters.length === 0) return raw
  const lines = [...doc.lines]
  const content = lines.slice(sec.start, sec.end)
  const firstRel = doc.chapters[0].lineIndex - sec.start
  const lastRel = doc.chapters[doc.chapters.length - 1].blockEnd - sec.start
  const prefix = content.slice(0, firstRel)
  const suffix = content.slice(lastRel)
  const ownLine = new Set<number>()
  for (const ch of doc.chapters) for (let k = ch.lineIndex; k < ch.detailEnd; k++) ownLine.add(k)
  const orphans: string[] = []
  const tailAbs = doc.chapters[doc.chapters.length - 1].blockEnd
  for (let abs = doc.chapters[0].lineIndex; abs < tailAbs; abs++) {
    if (ownLine.has(abs)) continue
    const l = lines[abs]
    if (l.trim() !== '') orphans.push(l)
  }
  const rebuilt = [...prefix, ...renderFlatNodes(normalizeFlatDepths(nodes))]
  if (orphans.length > 0) rebuilt.push('', ...orphans)
  rebuilt.push(...suffix)
  lines.splice(sec.start, sec.end - sec.start, ...rebuilt)
  return lines.join('\n')
}

function subtreeRange(nodes: FlatChapterNode[], index: number): { start: number; end: number } {
  const d = nodes[index].depth
  let end = index + 1
  while (end < nodes.length && nodes[end].depth > d) end++
  return { start: index, end }
}

/**
 * 拖动重排（手稿树）：把 fromIndex 连同子树摘下，插入到「移除后」扁平列表的 insertIndexAfterRemoval 位置，
 * 目标层级 newDepth 会按上下文自动钳制到合法范围（顶层 0 / 子章 1 / 孙章 2）；
 * 任何章节行结构非法时整体原样返回（禁止写回）。
 */
export function moveChapterNode(raw: string, fromIndex: number, insertIndexAfterRemoval: number, newDepth: number | null = null): string {
  const doc = parseProjectDoc(raw)
  if (!doc.chaptersSection) return raw
  const chapters = doc.chapters
  if (chapters.length < 2 || chapters.some((c) => !c.valid)) return raw
  if (!Number.isInteger(fromIndex) || fromIndex < 0 || fromIndex >= chapters.length) return raw
  if (!Number.isInteger(insertIndexAfterRemoval)) return raw
  const nodes = extractFlatNodes(doc)
  const { start, end } = subtreeRange(nodes, fromIndex)
  const moved = nodes.slice(start, end)
  const rest = [...nodes.slice(0, start), ...nodes.slice(end)]
  const idx = Math.max(0, Math.min(insertIndexAfterRemoval, rest.length))
  const oldDepth = moved[0].depth
  const height = Math.max(...moved.map((n) => n.depth)) - oldDepth
  const prevDepth = idx > 0 ? rest[idx - 1].depth : -1
  const allowedMax = Math.max(0, Math.min(MAX_CHAPTER_DEPTH - height, prevDepth + 1))
  let target = newDepth == null ? oldDepth : newDepth
  if (!Number.isFinite(target)) target = oldDepth
  target = Math.max(0, Math.min(Math.round(target), allowedMax))
  const delta = target - oldDepth
  const shifted = moved.map((n) => ({ ...n, depth: n.depth + delta }))
  const nextNodes = [...rest.slice(0, idx), ...shifted, ...rest.slice(idx)]
  const out = rebuildChaptersSection(raw, doc, nextNodes)
  return out === raw ? raw : out
}

/** 上移/下移：只在同级兄弟间交换子树；没有前/后兄弟时原样返回。 */
export function reorderChapters(raw: string, fromIndex: number, toIndex: number): string {
  const doc = parseProjectDoc(raw)
  if (!doc.chaptersSection) return raw
  const chapters = doc.chapters
  if (chapters.length < 2 || chapters.some((c) => !c.valid)) return raw
  if (fromIndex < 0 || fromIndex >= chapters.length || toIndex < 0 || toIndex >= chapters.length || fromIndex === toIndex) return raw
  // 扁平项目沿用旧语义（目标 index 即移除后的插入下标，层级不变）；
  // 嵌套项目按「携带子树移到目标扁平位置、层级保持（不合法时自动钳制）」兼容旧调用。
  const nodes = extractFlatNodes(doc)
  return moveChapterNode(raw, fromIndex, toIndex, nodes[fromIndex].depth)
}

/** 升级 / 降级（改变层级，携带子树一起缩进）：非法层级或超 3 层时原样返回。 */
export function setChapterDepth(raw: string, chapterIndex: number, targetDepth: number): string {
  const doc = parseProjectDoc(raw)
  if (!doc.chaptersSection) return raw
  const chapters = doc.chapters
  if (chapters.length === 0 || chapters.some((c) => !c.valid)) return raw
  if (!Number.isInteger(targetDepth) || targetDepth < 0 || targetDepth > MAX_CHAPTER_DEPTH) return raw
  if (chapterIndex < 0 || chapterIndex >= chapters.length) return raw
  const ch = chapters[chapterIndex]
  const current = ch.depth
  if (current === targetDepth) return raw
  const nodes = extractFlatNodes(doc)
  const { start, end } = subtreeRange(nodes, chapterIndex)
  const moved = nodes.slice(start, end)
  const height = Math.max(...moved.map((n) => n.depth)) - current
  if (height + targetDepth > MAX_CHAPTER_DEPTH) return raw
  const rest = [...nodes.slice(0, start), ...nodes.slice(end)]
  if (targetDepth < current) {
    // 升级：只能升一级；整棵子树挪到原父章子树之后，保留后续兄弟仍归原父章
    if (targetDepth !== current - 1) return raw
    const ancestorIdx = ch.parentIndex
    if (targetDepth > 0 && ancestorIdx === null) return raw
    let insertAt = 0
    if (targetDepth === 0) {
      // 放到原顶层父章整棵子树之后
      let topIdx = chapterIndex
      let curParent = ch.parentIndex
      while (curParent !== null) { topIdx = curParent; curParent = chapters[topIdx].parentIndex }
      const topEnd = subtreeRange(nodes, topIdx).end
      insertAt = topEnd - (end - start)
    } else {
      const ancestorEnd = subtreeRange(nodes, ancestorIdx!).end
      insertAt = ancestorEnd - (end - start)
    }
    const shifted = moved.map((n) => ({ ...n, depth: n.depth - 1 }))
    const next = [...rest.slice(0, insertAt), ...shifted, ...rest.slice(insertAt)]
    const out = rebuildChaptersSection(raw, doc, next)
    return out === raw ? raw : out
  }
  // 降级：只能降一级；必须紧跟在前一个同级兄弟（或其后代）之后，成为它最后一个子章
  if (targetDepth !== current + 1) return raw
  if (start === 0) return raw
  const prevDepth = nodes[start - 1].depth
  const prevSibling = chapters[chapterIndex - 1]?.depth === current || prevDepth >= current
  if (!prevSibling) return raw
  if (targetDepth > prevDepth + 1) return raw
  const shifted = moved.map((n) => ({ ...n, depth: n.depth + 1 }))
  const next = [...nodes.slice(0, start), ...shifted, ...nodes.slice(end)]
  const out = rebuildChaptersSection(raw, doc, next)
  return out === raw ? raw : out
}

/** 向 ## 章节 末尾追加一章（不重排、不改其他区块）。 */
export function appendChapterToDoc(raw: string, headLine: string, detailLines: string[] = []): string {
  const { lines, frontmatterEnd } = splitLines(raw)
  const sections = findSections(lines, frontmatterEnd)
  const sec = sections.get('章节')
  const block = [headLine, ...detailLines]
  if (!sec) {
    while (lines.length > 0 && lines[lines.length - 1].trim() === '') lines.pop()
    lines.push('', '## 章节', '', ...block, '')
    return lines.join('\n')
  }
  let insertPos = sec.end
  while (insertPos > sec.start && lines[insertPos - 1].trim() === '') insertPos--
  const additions: string[] = []
  const prevNonBlank = insertPos > sec.start ? lines[insertPos - 1].trim() !== '' : false
  if (prevNonBlank) additions.push('')
  additions.push(...block)
  if (insertPos < lines.length && lines[insertPos].trim() !== '') additions.push('')
  lines.splice(insertPos, 0, ...additions)
  return lines.join('\n')
}

export function removeChapterFromDoc(raw: string, chapterIndex: number): string {
  const doc = parseProjectDoc(raw)
  const chapters = doc.chapters
  const ch = chapters[chapterIndex]
  if (!ch || !doc.chaptersSection) return raw
  if (chapters.some((c) => !c.valid)) return raw
  const nodes = extractFlatNodes(doc)
  const { start, end } = subtreeRange(nodes, chapterIndex)
  // 删除父章连同其子章一起移除，避免留下无主子章
  const next = [...nodes.slice(0, start), ...nodes.slice(end)]
  if (next.length === 0) {
    const lines = [...doc.lines]
    const sec = doc.chaptersSection
    const content = lines.slice(sec.start, sec.end)
    const firstRel = chapters[0].lineIndex - sec.start
    const lastRel = chapters[chapters.length - 1].blockEnd - sec.start
    lines.splice(sec.start, sec.end - sec.start, ...content.slice(0, firstRel), ...content.slice(lastRel))
    return lines.join('\n')
  }
  return rebuildChaptersSection(raw, doc, next)
}

export function addSupportLinkToDoc(raw: string, target: string, display?: string): string {
  const exists = parseProjectDoc(raw).support.some((s) => s.target === target)
  if (exists) return raw
  const { lines, frontmatterEnd } = splitLines(raw)
  const sections = findSections(lines, frontmatterEnd)
  const link = `- [[${target}${display && display !== target ? `|${display}` : ''}]]`
  const sec = sections.get('支撑文档')
  if (!sec) {
    while (lines.length > 0 && lines[lines.length - 1].trim() === '') lines.pop()
    lines.push('', '## 支撑文档', link, '')
    return lines.join('\n')
  }
  let insertPos = sec.end
  while (insertPos > sec.start && lines[insertPos - 1].trim() === '') insertPos--
  lines.splice(insertPos, 0, link)
  return lines.join('\n')
}

export function parseIdeas(raw: string): IdeaItem[] {
  const lines = raw.replace(/\r\n/g, '\n').split('\n')
  const out: IdeaItem[] = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const m = line.match(/^\s*-\s*\[([ xX])\]\s*(.+)$/)
    if (!m) continue
    const done = m[1].toLowerCase() === 'x'
    const rest = m[2]
    const tm = rest.match(/^(\d{4}-\d{2}-\d{2}(?:\s+\d{2}:\d{2})?)\s*[｜|]\s*(.*)$/)
    if (!tm) continue
    const timeText = tm[1].trim()
    let body = tm[2].trim()
    let text = body
    let sourceText = ''
    if (done) {
      const am = body.match(/^(.*?)\s*→\s*(\[\[[^\]]+\]\])\s*$/)
      if (am) { text = am[1].trim(); sourceText = am[2] }
    } else {
      const sm = body.match(/^(.*?)\s*[｜|]\s*来源[：:]\s*(.*)$/)
      if (sm) { text = sm[1].trim(); sourceText = sm[2].trim() }
    }
    out.push({ lineIndex: i, done, timeText, text, sourceText, raw: line })
  }
  return out
}

export function formatIdeaTimestamp(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function appendIdeaLine(raw: string, text: string, timeText: string, source?: string): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  if (!clean) return raw
  const src = source?.trim()
  const line = `- [ ] ${timeText} ｜ ${clean}${src ? ` ｜ 来源：${src}` : ''}`
  const base = raw.replace(/\r\n/g, '\n').trimEnd()
  if (!base) return `# 想法\n\n${line}\n`
  return `${base}\n${line}\n`
}

export function completeIdeaLine(raw: string, lineIndex: number, targetLink: string): string {
  const ideas = parseIdeas(raw)
  const idea = ideas.find((it) => it.lineIndex === lineIndex)
  if (!idea || idea.done) return raw
  const lines = raw.replace(/\r\n/g, '\n').split('\n')
  const link = targetLink.startsWith('[[') ? targetLink : `[[${targetLink}]]`
  lines[lineIndex] = `- [x] ${idea.timeText} ｜ ${idea.text} → ${link}`
  return lines.join('\n')
}

export function removeIdeaLine(raw: string, lineIndex: number): string {
  const lines = raw.replace(/\r\n/g, '\n').split('\n')
  const idea = parseIdeas(raw).find((it) => it.lineIndex === lineIndex)
  if (!idea) return raw
  lines.splice(lineIndex, 1)
  return lines.join('\n')
}

export function defaultProjectContent(input: NewProjectInput): string {
  const target = input.targetWords && input.targetWords > 0 ? String(input.targetWords) : ''
  const question = (input.coreQuestion ?? '').trim()
  return [
    '---',
    '类型: 长文作品',
    '状态: 起草',
    `目标字数: ${target}`,
    `创建: ${input.date}`,
    `更新: ${input.date}`,
    '---',
    '',
    '## 写作纲领',
    `- 核心问题：${question}`,
    '- 目标读者：',
    '- 中心主张：',
    '- 完成标准：',
    '- 不写清单：',
    '',
    '## 章节',
    '',
    '## 支撑文档',
    '',
  ].join('\n')
}

export function defaultIdeasContent(): string {
  return '# 想法\n\n'
}

export function newChapterContent(): string {
  // 2026-12-25：正文留空——Obsidian 的内联标题会显示文件名，
  // 再写一行同名 H1 会在编辑器里出现上下两遍重复标题。
  return ''
}

export function makeChapterHeadLine(linkTarget: string, status: ChapterStatus, targetWords: number | null, purpose: string): string {
  return `- [[${linkTarget}]]｜${status}｜${targetWords ?? ''}｜作用：${purpose.trim()}`
}

export function makeChapterDetailLines(
  points: string[],
  blocker: string,
  nextStep: string,
  extra?: { question?: string; plannedRefs?: string[] },
): string[] {
  const out: string[] = []
  const cleanPoints = points.map((p) => p.trim()).filter(Boolean)
  if (cleanPoints.length > 0) out.push(`  - 要点：${cleanPoints.join('；')}`)
  if (blocker.trim()) out.push(`  - 卡点：${blocker.trim()}`)
  if (nextStep.trim()) out.push(`  - 下一步：${nextStep.trim()}`)
  if (extra?.question?.trim()) out.push(`  - 问题：${extra.question.trim()}`)
  for (const ref of extra?.plannedRefs ?? []) {
    const clean = ref.trim()
    if (clean && !/[\r\n]/.test(clean)) out.push(`  - 计划引用：${clean}`)
  }
  return out
}

/** 插入想法到章节的「## 灵感与待写」区块（没有则在文末创建）。纯函数便于单测。 */
export function insertIntoChapterPending(raw: string, text: string): string {
  const clean = text.replace(/\r\n/g, '\n').trim()
  if (!clean) return raw
  const lines = raw.replace(/\r\n/g, '\n').split('\n')
  let start = -1
  let inFence = false
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]
    if (/^\s*(```|~~~)/.test(l)) { inFence = !inFence; continue }
    if (inFence) continue
    if (/^##\s+灵感与待写\s*$/.test(l.trim())) { start = i; break }
  }
  const block = clean.startsWith('- ') ? clean : `- ${clean}`
  if (start < 0) {
    while (lines.length > 0 && lines[lines.length - 1].trim() === '') lines.pop()
    lines.push('', '## 灵感与待写', block, '')
    return lines.join('\n')
  }
  let end = lines.length
  for (let i = start + 1; i < lines.length; i++) {
    if (/^##\s+/.test(lines[i])) { end = i; break }
  }
  let insertPos = end
  while (insertPos > start + 1 && lines[insertPos - 1].trim() === '') insertPos--
  lines.splice(insertPos, 0, block)
  return lines.join('\n')
}

/**
 * 「最后一次动过」距今多少个日历日（2026-12-18，搁置复活卡用）。
 *
 * 口径：按本地日历日算，不按 24 小时 —— 昨天深夜改的、今早看是"1 天"，
 * 比"0.3 天"更符合人的直觉。戳不合法或指向未来一律返回 null / 0，不抛。
 */
export function daysSinceStamp(stamp: string, today = new Date()): number | null {
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec((stamp ?? '').trim())
  if (!m) return null
  const then = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
  if (Number.isNaN(then.getTime())) return null
  const now = new Date(today.getFullYear(), today.getMonth(), today.getDate())
  const diff = Math.round((now.getTime() - then.getTime()) / 86400000)
  return diff < 0 ? 0 : diff
}