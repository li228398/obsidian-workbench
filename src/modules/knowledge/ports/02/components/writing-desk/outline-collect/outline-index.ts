import type {
  BasketItem,
  BasketValidationEntry,
  CollectPlan,
  CollectPlanGroup,
  CollectPlanItem,
  OutlineBasket,
  OutlineDocData,
  OutlineFilter,
  OutlineHeading,
  OutlineRangeMode,
  OutlineSection,
  ReaderItem,
} from './types.ts'
import { selectionKey } from './types.ts'
import { hashText } from '../organize/classify.ts'
import { countTextWords } from '../../../utils/wordCountCore.ts'

const ATX_RE = /^ {0,3}(#{1,6})[ \t]+(.*?)[ \t]*#*[ \t]*$/
const FENCE_RE = /^\s*(```|~~~)/

export function stripLeadingHeading(text: string): string {
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  const idx = lines.findIndex((l) => ATX_RE.test(l))
  if (idx < 0) return text.trim()
  return [...lines.slice(0, idx), ...lines.slice(idx + 1)].join('\n').replace(/^\n+|\n+$/g, '')
}

export function stripMarkdownPreview(text: string): string {
  return text
    .replace(/^\s*>\s?/gm, '')
    .replace(/[#*_`~>|=[\]()]/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
}

export function normalizeComparable(text: string): string {
  return stripLeadingHeading(text)
    .replace(/^\s*>\s?/gm, '')
    .replace(/[#*_`~>|=[\]()!-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
}

function normalizeForHash(text: string): string {
  return text.replace(/\r\n/g, '\n').replace(/\s+/g, ' ').trim()
}

function samePath(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

function findFrontmatterEnd(lines: string[]): number {
  if (lines.length === 0) return 0
  const first = lines[0].replace(/^\uFEFF/, '').trim()
  if (first !== '---') return 0
  for (let i = 1; i < lines.length; i++) {
    const t = lines[i].trim()
    if (t === '---' || t === '...') return i + 1
  }
  return 0
}

/** 解析一篇笔记的大纲树：跳过 frontmatter 与代码块里的伪标题。纯函数。 */
export function parseOutlineDoc(path: string, title: string, raw: string, mtime = 0, size = 0): OutlineDocData {
  const lines = raw.replace(/\r\n/g, '\n').split('\n')
  const fmEnd = findFrontmatterEnd(lines)
  type Raw = { line: number; level: number; text: string }
  const raws: Raw[] = []
  let inFence = false
  let fenceChar = ''
  for (let i = fmEnd; i < lines.length; i++) {
    const line = lines[i]
    const fm = line.match(FENCE_RE)
    if (fm) {
      if (!inFence) { inFence = true; fenceChar = fm[1] }
      else if (fm[1] === fenceChar) { inFence = false; fenceChar = '' }
      continue
    }
    if (inFence) continue
    const m = line.match(ATX_RE)
    if (!m) continue
    const text = m[2].trim()
    if (!text) continue
    raws.push({ line: i, level: m[1].length, text })
  }

  // 每节仅本节的正文区间（不含子标题）
  const sectionTexts: string[] = []
  const sectionBodies: string[] = []
  for (let i = 0; i < raws.length; i++) {
    const start = raws[i].line
    const end = i + 1 < raws.length ? raws[i + 1].line : lines.length
    const secLines = lines.slice(start, end)
    sectionTexts.push(secLines.join('\n'))
    sectionBodies.push(secLines.slice(1).join('\n').replace(/^\n+|\n+$/g, ''))
  }
  const sectionWords = sectionBodies.map((b) => countTextWords(b))
  const sectionHashes = sectionTexts.map((t) => hashText(normalizeForHash(t)))
  const prefix = [0]
  for (const w of sectionWords) prefix.push(prefix[prefix.length - 1] + w)

  const headings: OutlineHeading[] = []
  const stack: string[] = []
  for (let i = 0; i < raws.length; i++) {
    const r = raws[i]
    // 子树结束：下一个 level ≤ 当前 level 的标题
    let endIdx = raws.length
    for (let j = i + 1; j < raws.length; j++) {
      if (raws[j].level <= r.level) { endIdx = j; break }
    }
    const endLine = endIdx < raws.length ? raws[endIdx].line : lines.length
    const sectionEndLine = i + 1 < raws.length ? raws[i + 1].line : lines.length
    stack.length = Math.max(0, r.level - 1)
    stack[r.level - 1] = r.text
    const headingPath: string[] = []
    for (let k = 0; k < r.level; k++) if (stack[k]) headingPath.push(stack[k])
    const subtreeHashes = sectionHashes.slice(i, Math.max(i + 1, endIdx))
    headings.push({
      line: r.line,
      level: r.level,
      text: r.text,
      headingPath,
      endLine,
      sectionEndLine,
      wordsSubtree: Math.max(0, prefix[Math.max(i + 1, endIdx)] - prefix[i]),
      wordsSection: sectionWords[i],
      preview: stripMarkdownPreview(sectionBodies[i]).slice(0, 120),
      hashSubtree: hashText(subtreeHashes.join('|')),
      hashSection: sectionHashes[i],
      hasChildren: endIdx > i + 1,
    })
  }
  return { path, title, mtime, size, lines, headings }
}

export function getRangeForHeading(doc: OutlineDocData, h: OutlineHeading, mode: OutlineRangeMode): OutlineSection {
  const end = mode === 'subtree' ? h.endLine : h.sectionEndLine
  const text = doc.lines.slice(h.line, end).join('\n')
  const body = stripLeadingHeading(text)
  return {
    start: h.line,
    end,
    text,
    body,
    words: mode === 'subtree' ? h.wordsSubtree : h.wordsSection,
    hash: mode === 'subtree' ? h.hashSubtree : h.hashSection,
  }
}

export function headingHash(h: OutlineHeading, mode: OutlineRangeMode): string {
  return mode === 'subtree' ? h.hashSubtree : h.hashSection
}

/**
 * 文档正文的小写全文索引（按文档对象缓存，WeakMap 不阻止回收）。
 * 2026-12-18：原来「含正文」在每个标题上各自 `lines.slice(...).join('\n').toLowerCase()`，
 * 深层嵌套时同一批正文被反复拼接、转小写，等于 O(章节数 × 文档长度)；
 * 现在一篇文档只拼一次，每节查正文只做一次 substring。
 */
interface BodyIndex {
  core: string
  starts: number[]
  total: number
}
const bodyIndexCache = new WeakMap<OutlineDocData, BodyIndex>()

function getBodyIndex(doc: OutlineDocData): BodyIndex {
  const hit = bodyIndexCache.get(doc)
  if (hit) return hit
  const lines = doc.lines
  // 偏移必须按「小写后的行」累计：个别字符（如 İ）转小写后长度会变，
  // 用原行长算偏移会让 substring 落点漂移。
  const low = lines.map((l) => l.toLowerCase())
  const starts = new Array<number>(low.length + 1)
  let pos = 0
  for (let i = 0; i < low.length; i++) {
    starts[i] = pos
    pos += low[i].length + 1 // 换行符也占位，保证 substring 落点与 join('\n') 一致
  }
  starts[low.length] = pos
  const core = low.join('\n')
  const idx: BodyIndex = { core, starts, total: core.length }
  bodyIndexCache.set(doc, idx)
  return idx
}

/** 某标题覆盖的正文（小写）。endLine 为独占行号（与 slice 口径一致）。 */
function bodyOfHeading(doc: OutlineDocData, h: OutlineHeading): string {
  const idx = getBodyIndex(doc)
  const n = doc.lines.length
  const from = idx.starts[Math.min(Math.max(h.line, 0), n)]
  const toLine = Math.min(Math.max(h.endLine, 0), n)
  // slice(h.line, endLine) 以换行连接：结尾少一个分隔换行（非末行时）
  const to = toLine >= n ? idx.total : Math.max(from, idx.starts[toLine] - 1)
  return idx.core.substring(from, to)
}

export function filterHeadings(doc: OutlineDocData, filter: OutlineFilter): OutlineHeading[] {
  const q = filter.query.trim().toLowerCase()
  const levels = filter.levels.length > 0 ? new Set(filter.levels) : null
  const out: OutlineHeading[] = []
  for (const h of doc.headings) {
    if (levels && !levels.has(h.level)) continue
    if (q) {
      const hitTitle = h.text.toLowerCase().includes(q)
      let hit = hitTitle
      if (!hit && filter.includeBody) {
        hit = bodyOfHeading(doc, h).includes(q)
      }
      if (!hit) continue
    }
    out.push(h)
  }
  return out
}

/** 在子树模式下，heading 是否被某个已勾选的祖先章节覆盖。 */
export function coveredByAncestor(selectedKeys: Set<string>, doc: OutlineDocData, h: OutlineHeading, mode: OutlineRangeMode): boolean {
  if (mode !== 'subtree') return false
  for (const other of doc.headings) {
    if (other.line >= h.line) continue
    if (other.endLine <= h.line) continue
    if (selectedKeys.has(selectionKey(doc.path, other.line))) return true
  }
  return false
}

export function isHeadingChecked(selectedKeys: Set<string>, doc: OutlineDocData, h: OutlineHeading, mode: OutlineRangeMode): boolean {
  return selectedKeys.has(selectionKey(doc.path, h.line)) || coveredByAncestor(selectedKeys, doc, h, mode)
}

export function toggleHeadingSelection(
  selectedKeys: Set<string>,
  doc: OutlineDocData,
  h: OutlineHeading,
  checked: boolean,
  mode: OutlineRangeMode,
): Set<string> {
  const next = new Set(selectedKeys)
  const key = selectionKey(doc.path, h.line)
  if (mode === 'sectionOnly') {
    if (checked) next.add(key)
    else next.delete(key)
    return next
  }
  if (checked) {
    if (coveredByAncestor(next, doc, h, mode)) return next
    for (const other of doc.headings) {
      if (other.line > h.line && other.line < h.endLine) next.delete(selectionKey(doc.path, other.line))
    }
    next.add(key)
  } else {
    next.delete(key)
    for (const other of doc.headings) {
      if (other.line > h.line && other.line < h.endLine) next.delete(selectionKey(doc.path, other.line))
    }
  }
  return next
}

/** 顶层已选大纲（去掉被已选祖先章节覆盖的子条，避免父子重复搬）。 */
export function effectiveSelectedHeadings(
  selectedKeys: Set<string>,
  doc: OutlineDocData,
  mode: OutlineRangeMode,
): OutlineHeading[] {
  return doc.headings.filter((h) => {
    if (!selectedKeys.has(selectionKey(doc.path, h.line))) return false
    if (mode === 'subtree') return !coveredByAncestor(selectedKeys, doc, h, mode)
    return true
  })
}

export function selectAllVisible(
  selectedKeys: Set<string>,
  doc: OutlineDocData,
  visible: OutlineHeading[],
  mode: OutlineRangeMode,
): Set<string> {
  let next = new Set(selectedKeys)
  const sorted = [...visible].sort((a, b) => a.line - b.line)
  for (const h of sorted) {
    if (mode === 'subtree' && (next.has(selectionKey(doc.path, h.line)) || coveredByAncestor(next, doc, h, mode))) continue
    next = toggleHeadingSelection(next, doc, h, true, mode)
  }
  return next
}

export function makeBasketItemFromHeading(
  doc: OutlineDocData,
  h: OutlineHeading,
  mode: OutlineRangeMode,
  now = Date.now(),
  id?: string,
): BasketItem {
  const sec = getRangeForHeading(doc, h, mode)
  return {
    id: id ?? `bi-${now}-${Math.random().toString(36).slice(2, 8)}`,
    sourcePath: doc.path,
    headingPath: h.headingPath,
    level: h.level,
    title: h.text,
    rangeMode: mode,
    line: h.line,
    endLine: sec.end,
    words: sec.words,
    textHash: sec.hash,
    addedAt: now,
  }
}

/** 往收集篮加入条目：同范围跳过；子树模式下父节覆盖子节时以父节为准。 */
export function basketAdd(items: BasketItem[], incoming: BasketItem[]): BasketItem[] {
  let next = [...items]
  for (const item of incoming) {
    const same = next.find((x) =>
      x.sourcePath === item.sourcePath &&
      x.rangeMode === item.rangeMode &&
      x.line === item.line &&
      x.endLine === item.endLine &&
      x.textHash === item.textHash)
    if (same) continue
    if (item.rangeMode === 'subtree') {
      const coveredByExisting = next.some((x) =>
        x.sourcePath === item.sourcePath && x.rangeMode === 'subtree' &&
        x.line <= item.line && item.line < x.endLine && (x.line < item.line || x.endLine > item.endLine))
      if (coveredByExisting) continue
      next = next.filter((x) => !(
        x.sourcePath === item.sourcePath && x.rangeMode === 'subtree' &&
        item.line <= x.line && x.line < item.endLine && (item.line < x.line || item.endLine > x.endLine)))
    }
    next.push(item)
  }
  return next
}

export function basketRemove(items: BasketItem[], ids: Set<string>): BasketItem[] {
  return items.filter((x) => !ids.has(x.id))
}

export function basketHasHeading(items: BasketItem[], doc: OutlineDocData, h: OutlineHeading, mode: OutlineRangeMode): boolean {
  const hash = headingHash(h, mode)
  return items.some((x) =>
    x.sourcePath === doc.path && x.rangeMode === mode && x.textHash === hash && samePath(x.headingPath, h.headingPath))
}

export function validateBasketItem(item: BasketItem, doc: OutlineDocData): BasketValidationEntry {
  const candidates = doc.headings.filter((h) => h.level === item.level && samePath(h.headingPath, item.headingPath))
  if (candidates.length === 0) return { status: 'stale' }
  const match = candidates.find((h) => headingHash(h, item.rangeMode) === item.textHash)
  if (match) return { status: 'ok', heading: match }
  return { status: 'stale' }
}

export function buildBasketValidation(
  items: BasketItem[],
  docs: Record<string, OutlineDocData | undefined>,
  failedPaths?: Set<string>,
): Record<string, BasketValidationEntry> {
  const out: Record<string, BasketValidationEntry> = {}
  for (const item of items) {
    if (failedPaths?.has(item.sourcePath)) { out[item.id] = { status: 'stale' }; continue }
    const doc = docs[item.sourcePath]
    if (!doc) { out[item.id] = { status: 'loading' }; continue }
    out[item.id] = validateBasketItem(item, doc)
  }
  return out
}

/** 模糊判重参数：归一化后段落不足 24 字不参与（短句撞车是噪音）；每段只比前 600 字。 */
const NEAR_DUP_MIN = 24
const NEAR_DUP_CAP = 600
const NEAR_DUP_THRESHOLD = 0.62

/** 模糊判重用归一化：去掉标题行与全部空白/标点/符号，只留文字与数字（与长文「跨章重复」体检同口径）。 */
function normForNear(text: string): string {
  return text
    .split('\n')
    .filter((l) => !/^\s*#{1,6}\s/.test(l))
    .join('')
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]/gu, '')
}

interface ParaGramIndex {
  /** 目标段落（归一化，截断后）的 3-gram 集合列表 */
  grams: Set<string>[]
  /** 3-gram → 段落下标（倒排，候选先用它初筛） */
  inverted: Map<string, number[]>
}

function normGrams(norm: string): Set<string> {
  const chars = Array.from(norm)
  const out = new Set<string>()
  for (let i = 0; i + 2 < chars.length; i++) out.add(chars[i] + chars[i + 1] + chars[i + 2])
  return out
}

function splitComparableParagraphs(text: string): string[] {
  return text
    .split(/\n\s*\n/)
    .map((p) => normForNear(p))
    .filter((p) => p.length >= NEAR_DUP_MIN)
    .map((p) => (p.length > NEAR_DUP_CAP ? p.slice(0, NEAR_DUP_CAP) : p))
}

function buildParaGramIndex(targetText: string): ParaGramIndex {
  const grams: Set<string>[] = []
  const inverted = new Map<string, number[]>()
  for (const p of splitComparableParagraphs(targetText)) {
    const g = normGrams(p)
    if (g.size === 0) continue
    const idx = grams.length
    grams.push(g)
    for (const gram of g) {
      const list = inverted.get(gram)
      if (list) list.push(idx)
      else inverted.set(gram, [idx])
    }
  }
  return { grams, inverted }
}

function hasNearDuplicate(text: string, index: ParaGramIndex): boolean {
  if (index.grams.length === 0) return false
  for (const p of splitComparableParagraphs(text)) {
    const g = normGrams(p)
    if (g.size === 0) continue
    // 数重叠：候选 gram 在哪些目标段落里出现
    const overlap = new Map<number, number>()
    for (const gram of g) {
      const list = index.inverted.get(gram)
      if (!list) continue
      for (const j of list) overlap.set(j, (overlap.get(j) ?? 0) + 1)
    }
    for (const [j, common] of overlap) {
      const other = index.grams[j].size
      const jaccard = common / (g.size + other - common)
      if (jaccard >= NEAR_DUP_THRESHOLD) return true
    }
  }
  return false
}

/** 送入前计划：按来源文档分组、去重嵌套区间、识别目标文档里已存在的重复内容。 */
export function buildCollectPlan(
  items: BasketItem[],
  docs: Record<string, OutlineDocData | undefined>,
  targetDoc: OutlineDocData,
): CollectPlan {
  const staleIds: string[] = []
  const valid: CollectPlanItem[] = []
  for (const item of items) {
    const doc = docs[item.sourcePath]
    if (!doc) { staleIds.push(item.id); continue }
    const v = validateBasketItem(item, doc)
    if (v.status !== 'ok' || !v.heading) { staleIds.push(item.id); continue }
    const sec = getRangeForHeading(doc, v.heading, item.rangeMode)
    valid.push({
      id: item.id,
      sourcePath: item.sourcePath,
      sourceTitle: doc.title,
      headingPath: v.heading.headingPath,
      level: v.heading.level,
      title: v.heading.text,
      rangeMode: item.rangeMode,
      start: v.heading.line,
      end: sec.end,
      words: sec.words,
      textHash: sec.hash,
      text: sec.text,
      body: sec.body,
    })
  }

  // 同文档嵌套去重：宽区间吞掉被包含的窄区间
  const byPath = new Map<string, CollectPlanItem[]>()
  for (const it of valid) {
    const arr = byPath.get(it.sourcePath) ?? []
    arr.push(it)
    byPath.set(it.sourcePath, arr)
  }
  const groups: CollectPlanGroup[] = []
  const deduped: CollectPlanItem[] = []
  for (const [sourcePath, arr] of byPath) {
    const sorted = [...arr].sort((a, b) => a.start - b.start || b.end - a.end)
    const kept: CollectPlanItem[] = []
    for (const it of sorted) {
      const contained = kept.some((o) => it.start >= o.start && it.end <= o.end && !(it.start === o.start && it.end === o.end))
      if (!contained) kept.push(it)
    }
    kept.sort((a, b) => a.start - b.start)
    groups.push({ sourcePath, sourceTitle: kept[0]?.sourceTitle ?? sourcePath, items: kept })
    deduped.push(...kept)
  }
  groups.sort((a, b) => a.sourcePath.localeCompare(b.sourcePath))

  const targetComparable = normalizeComparable(targetDoc.lines.join('\n'))
  const targetBodySet = new Set<string>()
  for (const h of targetDoc.headings) {
    const body = getRangeForHeading(targetDoc, h, 'sectionOnly').body
    const n = normalizeComparable(body)
    if (n) targetBodySet.add(n)
  }
  // 2026-12-18：相似片段模糊判重——精确包含之外，改写/增删几个字（如「德国强调共同决策」→「德国联邦制强调州的共同决策」）
  // 在原文里找不到连续子串，但仍值得提示。按空白行切成段落，取归一化后的 3-gram Jaccard ≥ 0.72。
  const targetParaIndex = buildParaGramIndex(targetDoc.lines.join('\n'))
  const duplicateIds: string[] = []
  for (const it of deduped) {
    const fp = normalizeComparable(it.body || it.text)
    const dup = (fp.length >= 24 && targetComparable.includes(fp)) || (fp.length > 0 && targetBodySet.has(fp))
    if (dup || hasNearDuplicate(it.body || it.text, targetParaIndex)) { it.duplicate = true; duplicateIds.push(it.id) }
  }

  return {
    targetPath: targetDoc.path,
    targetTitle: targetDoc.title,
    groups,
    totalSections: deduped.length,
    totalWords: deduped.reduce((s, it) => s + it.words, 0),
    duplicateIds,
    staleIds,
    hasTargetH1: targetDoc.headings.some((h) => h.level === 1),
  }
}

/** 批量翻阅用：子树模式下若同时命中父节与子节，只留父节，避免重复阅读同一段内容。 */
export function topLevelHeadings(doc: OutlineDocData, headings: OutlineHeading[], mode: OutlineRangeMode): OutlineHeading[] {
  if (mode !== 'subtree') return [...headings].sort((a, b) => a.line - b.line)
  const sorted = [...headings].sort((a, b) => a.line - b.line)
  const out: OutlineHeading[] = []
  for (const h of sorted) {
    if (out.some((o) => h.line > o.line && h.line < o.endLine)) continue
    out.push(h)
  }
  return out
}

export function headingToReaderItem(doc: OutlineDocData, h: OutlineHeading, mode: OutlineRangeMode): ReaderItem {
  const sec = getRangeForHeading(doc, h, mode)
  return {
    id: selectionKey(doc.path, h.line),
    sourcePath: doc.path,
    sourceTitle: doc.title,
    headingPath: h.headingPath,
    line: h.line,
    level: h.level,
    title: h.text,
    rangeMode: mode,
    endLine: sec.end,
    words: sec.words,
    textHash: sec.hash,
    text: sec.text,
    body: sec.body,
  }
}

export function basketItemToReaderItem(item: BasketItem, doc: OutlineDocData, h: OutlineHeading): ReaderItem {
  const sec = getRangeForHeading(doc, h, item.rangeMode)
  return {
    id: item.id,
    sourcePath: item.sourcePath,
    sourceTitle: doc.title,
    headingPath: h.headingPath,
    line: h.line,
    level: h.level,
    title: h.text,
    rangeMode: item.rangeMode,
    endLine: sec.end,
    words: sec.words,
    textHash: sec.hash,
    text: sec.text,
    body: sec.body,
  }
}

export function readerItemToBasketItem(r: ReaderItem): BasketItem {
  return {
    id: r.id.startsWith('bi-') ? r.id : `bi-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    sourcePath: r.sourcePath,
    headingPath: r.headingPath,
    level: r.level,
    title: r.title,
    rangeMode: r.rangeMode,
    line: r.line,
    endLine: r.endLine,
    words: r.words,
    textHash: r.textHash,
    addedAt: Date.now(),
  }
}

export function emptyBasketGuard(v: any): OutlineBasket {
  if (v && typeof v === 'object' && v.version === 1 && Array.isArray(v.items)) {
    return { version: 1, targetPath: typeof v.targetPath === 'string' ? v.targetPath : '', items: v.items }
  }
  return { version: 1, targetPath: '', items: [] }
}