// 豆包工作 · V5.0 写作台五层骨架纯逻辑（素材 / 问题 / 结构 / 写作 / 修订与交付）
// 零 Obsidian 依赖：引用解析与三态、素材建议、问题整理、交付体检，全部可单测。
import type { PlannedRefMeta } from './types.ts'

export type WritingStageId = 'material' | 'question' | 'structure' | 'write' | 'deliver'

export const WRITING_STAGES: ReadonlyArray<{ id: WritingStageId; label: string; icon: string }> = [
  { id: 'material', label: '素材', icon: 'archive' },
  { id: 'question', label: '问题', icon: 'help-circle' },
  { id: 'structure', label: '结构', icon: 'list' },
  { id: 'write', label: '写作', icon: 'pen-line' },
  { id: 'deliver', label: '修订与交付', icon: 'shield' },
]

export function stageLabel(id: WritingStageId): string {
  return WRITING_STAGES.find((s) => s.id === id)?.label ?? id
}

// ───────────────────────── 引用解析（[[源#^id|标题]]） ─────────────────────────

export interface ParsedRef {
  raw: string
  target: string
  display: string
  blockId?: string
  fileTarget: string
}

export function parseRefLink(raw: string): ParsedRef | null {
  const linkRaw = String(raw ?? '').trim()
  if (!linkRaw.startsWith('[[') || !linkRaw.endsWith(']]')) return null
  const inner = linkRaw.slice(2, -2)
  const pipe = inner.indexOf('|')
  const targetPart = (pipe >= 0 ? inner.slice(0, pipe) : inner).trim()
  if (!targetPart) return null
  const alias = pipe >= 0 ? inner.slice(pipe + 1).trim() : ''
  const base = targetPart.split('/').pop()?.replace(/\.md$/i, '') ?? targetPart
  const hash = targetPart.indexOf('#')
  const fileTarget = (hash >= 0 ? targetPart.slice(0, hash) : targetPart).trim()
  let blockId: string | undefined
  if (hash >= 0) {
    const anchor = targetPart.slice(hash + 1).trim()
    if (anchor.startsWith('^')) blockId = anchor.slice(1).trim() || undefined
  }
  return {
    raw: linkRaw,
    target: targetPart,
    display: alias || base,
    blockId,
    fileTarget: fileTarget || targetPart,
  }
}

function sanitizeLabel(text: string, max = 18): string {
  const clean = String(text ?? '').replace(/[\r\n]+/g, ' ').replace(/[\[\]|]/g, ' ').trim()
  return clean.length > max ? `${clean.slice(0, max)}…` : clean
}

export function basenameOf(path: string): string {
  return String(path ?? '').split('/').pop()?.replace(/\.md$/i, '') ?? ''
}

/** 高亮块 → 计划引用 wikilink：[[源笔记#^块id|短标题]] */
export function makeBlockRef(block: { id: string; filePath?: string; fileName?: string; title?: string; content?: string }): string {
  const src = basenameOf(block.filePath || '') || block.fileName?.replace(/\.md$/i, '') || '高亮块'
  const label = sanitizeLabel(block.title || block.content || '块') || '块'
  return `[[${src}#^${block.id}|${label}]]`
}

export function makeDocRef(title: string): string {
  const clean = String(title ?? '').trim().replace(/[\[\]]/g, '')
  return clean ? `[[${clean}]]` : ''
}

export function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** 正文里是否落了某个高亮块锚点（脚注或嵌入都算）。 */
export function chapterHasBlockAnchor(body: string, blockId: string): boolean {
  if (!body || !blockId) return false
  const re = new RegExp(`!?\\[\\[[^\\]]*#\\^${escapeRegExp(blockId)}(?:\\|[^\\]]*)?\\]\\]`)
  return re.test(body)
}

export interface ResolvedRef extends ParsedRef {
  kind: 'block' | 'doc'
  state: RefState
  reason?: string
}

export type RefState = 'planned' | 'landed' | 'invalid'

export interface RefLookup {
  blockExists(id: string): boolean
  fileExists(target: string): boolean
}

export function bodyLinkTargets(body: string): string[] {
  const out: string[] = []
  const re = /!?\[\[([^\]]+)\]\]/g
  let m: RegExpExecArray | null
  while ((m = re.exec(body))) {
    const inner = m[1]
    const pipe = inner.indexOf('|')
    const targetPart = (pipe >= 0 ? inner.slice(0, pipe) : inner).trim()
    const hash = targetPart.indexOf('#')
    const file = (hash >= 0 ? targetPart.slice(0, hash) : targetPart).trim()
    if (file) out.push(file)
  }
  return out
}

function bodyLinksToFile(body: string, fileTarget: string): boolean {
  const wantFull = fileTarget.replace(/\\/g, '/').replace(/\.md$/i, '').toLowerCase()
  const wantBase = basenameOf(wantFull).toLowerCase()
  return bodyLinkTargets(body).some((t) => {
    const full = t.replace(/\\/g, '/').replace(/\.md$/i, '').toLowerCase()
    return full === wantFull || basenameOf(full) === wantBase
  })
}

function toParsedRef(ref: PlannedRefMeta | ParsedRef): ParsedRef {
  if ('raw' in ref) return ref as ParsedRef
  return parseRefLink(ref.linkRaw) ?? {
    raw: ref.linkRaw,
    target: ref.target,
    display: ref.display,
    blockId: ref.blockId,
    fileTarget: ref.fileTarget,
  }
}

export function resolveRef(ref: PlannedRefMeta | ParsedRef, body: string, lookup: RefLookup): ResolvedRef {
  const parsed = toParsedRef(ref)
  if (parsed.blockId) {
    if (!lookup.blockExists(parsed.blockId)) return { ...parsed, kind: 'block', state: 'invalid', reason: '原块已不存在' }
    if (chapterHasBlockAnchor(body, parsed.blockId)) return { ...parsed, kind: 'block', state: 'landed' }
    return { ...parsed, kind: 'block', state: 'planned' }
  }
  if (!lookup.fileExists(parsed.fileTarget)) return { ...parsed, kind: 'doc', state: 'invalid', reason: '文件找不到' }
  if (bodyLinksToFile(body, parsed.fileTarget)) return { ...parsed, kind: 'doc', state: 'landed' }
  return { ...parsed, kind: 'doc', state: 'planned' }
}

// ───────────────────────── 素材层 ─────────────────────────

export interface BlockLite {
  id: string
  content?: string
  title?: string
  filePath?: string
  fileName?: string
  tags?: string[]
  theme?: string
  createdAt?: number
  updatedAt?: number
  isQuestion?: boolean
  solveState?: 'open' | 'answered' | 'dead'
  parentBlock?: string
  best?: boolean
  branchState?: 'main' | 'branch'
}

export function blockDisplayTitle(b: BlockLite): string {
  const t = sanitizeLabel(b.title || b.content || '未命名块', 34)
  return t || '未命名块'
}

function keywordTokens(text: string): string[] {
  const clean = String(text ?? '').trim().toLowerCase()
  if (!clean) return []
  const tokens = new Set<string>()
  tokens.add(clean)
  const cjkRuns = clean.match(/[\u4e00-\u9fff]{2,}/g) ?? []
  for (const run of cjkRuns) {
    for (let i = 0; i + 1 < run.length; i++) tokens.add(run.slice(i, i + 2))
  }
  for (const w of clean.match(/[a-z0-9]{2,}/g) ?? []) tokens.add(w)
  return Array.from(tokens).filter((t) => t.length >= 2)
}

export interface MaterialViewInput {
  chapterTitle: string
  purpose?: string
  points?: string[]
  plannedRefs: PlannedRefMeta[]
  chapterBody: string
  blocks: BlockLite[]
  lookup: RefLookup
  query?: string
  limit?: number
}

export interface MaterialView {
  planned: ResolvedRef[]
  counts: { planned: number; landed: number; invalid: number }
  suggestions: BlockLite[]
  suggestionTotal: number
}

export function buildMaterialView(input: MaterialViewInput): MaterialView {
  const planned = input.plannedRefs.map((r) => resolveRef(r, input.chapterBody, input.lookup))
  const counts = { planned: 0, landed: 0, invalid: 0 }
  for (const r of planned) counts[r.state] += 1

  const plannedIds = new Set(planned.map((r) => r.blockId).filter(Boolean) as string[])
  const query = (input.query ?? '').trim().toLowerCase()
  const kwSource = [input.chapterTitle, input.purpose ?? '', ...(input.points ?? [])].join(' ')
  const keywords = keywordTokens(kwSource)
  const scored: Array<{ b: BlockLite; score: number }> = []
  for (const b of input.blocks) {
    if (!b?.id || plannedIds.has(b.id)) continue
    if (chapterHasBlockAnchor(input.chapterBody, b.id)) continue
    const hay = `${b.title ?? ''} ${b.content ?? ''} ${(b.tags ?? []).join(' ')} ${b.theme ?? ''}`.toLowerCase()
    if (query && !hay.includes(query)) continue
    let score = 0
    if (query) score += 2
    for (const k of keywords) {
      if (k && hay.includes(k)) score += 1
    }
    scored.push({ b, score })
  }
  scored.sort((a, b) => b.score - a.score || Number(b.b.updatedAt ?? b.b.createdAt ?? 0) - Number(a.b.updatedAt ?? a.b.createdAt ?? 0))
  const limit = Math.max(1, input.limit ?? 10)
  return {
    planned,
    counts,
    suggestions: scored.slice(0, limit).map((s) => s.b),
    suggestionTotal: scored.length,
  }
}

// ───────────────────────── 问题层 ─────────────────────────

export type QuestionState = 'open' | 'answered' | 'dead'

export interface QuestionAnswerRow {
  id: string
  text: string
  best: boolean
  main: boolean
}

export interface QuestionRow {
  id: string
  title: string
  state: QuestionState
  answers: QuestionAnswerRow[]
  best?: QuestionAnswerRow
  filePath?: string
}

export function buildQuestionRows(blocks: BlockLite[]): QuestionRow[] {
  const byParent = new Map<string, QuestionAnswerRow[]>()
  for (const b of blocks) {
    if (!b?.id || !b.parentBlock) continue
    const list = byParent.get(b.parentBlock) ?? []
    list.push({
      id: b.id,
      text: sanitizeLabel(b.title || b.content || '未命名答案', 60),
      best: !!b.best,
      main: b.branchState !== 'branch',
    })
    byParent.set(b.parentBlock, list)
  }
  const rows: QuestionRow[] = []
  for (const b of blocks) {
    if (!b?.id || !b.isQuestion) continue
    const answers = (byParent.get(b.id) ?? []).slice().sort((a, c) => Number(c.best) - Number(a.best) || Number(c.main) - Number(a.main))
    const best = answers.find((a) => a.best)
    const state: QuestionState = b.solveState === 'dead' ? 'dead' : (b.solveState === 'answered' || best ? 'answered' : 'open')
    rows.push({
      id: b.id,
      title: sanitizeLabel(b.title || b.content || '未命名问题', 80),
      state,
      answers,
      best,
      filePath: b.filePath,
    })
  }
  rows.sort((a, b) => Number(a.state === 'dead') - Number(b.state === 'dead'))
  return rows
}

export type QuestionFilter = 'all' | 'open' | 'answered' | 'dead'

export function filterQuestionRows(rows: QuestionRow[], filter: QuestionFilter, query = ''): QuestionRow[] {
  const q = query.trim().toLowerCase()
  return rows.filter((r) => {
    if (filter !== 'all' && r.state !== filter) return false
    if (!q) return true
    const hay = `${r.title} ${r.answers.map((a) => a.text).join(' ')}`.toLowerCase()
    return hay.includes(q)
  })
}

/** 章节的 `- 问题：` 可以是块链接（含 #^id）、标题或一句话；能对上问题块就关联，对不上则由 UI 当自由文本展示。 */
export function matchQuestionsForChapter(question: string, rows: QuestionRow[]): QuestionRow[] {
  const raw = String(question ?? '').trim()
  if (!raw) return []
  const idMatch = raw.match(/#\^([\w-]+)/)
  if (idMatch) {
    const hit = rows.filter((r) => r.id === idMatch[1])
    if (hit.length > 0) return hit
  }
  const clean = raw.replace(/^\[\[|\]\]$/g, '').replace(/^.*\|/, '').replace(/^.*#\^?/, '').trim().toLowerCase()
  if (!clean) return []
  return rows.filter((r) => {
    const t = r.title.toLowerCase()
    return t.includes(clean) || clean.includes(t)
  })
}

// ───────────────────────── 修订与交付体检 ─────────────────────────

export interface WikilinkToken {
  raw: string
  target: string
  fileTarget: string
  blockId?: string
  embed: boolean
}

/** 去掉围栏代码块与行内代码，避免把示例里的 [[...]] 当成真链接。 */
export function stripCodeFromBody(body: string): string {
  let out = String(body ?? '').replace(/```[\s\S]*?```/g, '').replace(/~~~[\s\S]*?~~~/g, '')
  out = out.replace(/`[^`\n]*`/g, '')
  return out
}

export function extractWikilinks(body: string): WikilinkToken[] {
  const clean = stripCodeFromBody(body)
  const out: WikilinkToken[] = []
  const re = /(!?)\[\[([^\]]+)\]\]/g
  let m: RegExpExecArray | null
  while ((m = re.exec(clean))) {
    const embed = m[1] === '!'
    const raw = m[0]
    const inner = m[2]
    const pipe = inner.indexOf('|')
    const targetPart = (pipe >= 0 ? inner.slice(0, pipe) : inner).trim()
    if (!targetPart) continue
    const hash = targetPart.indexOf('#')
    const fileTarget = (hash >= 0 ? targetPart.slice(0, hash) : targetPart).trim()
    let blockId: string | undefined
    if (hash >= 0) {
      const anchor = targetPart.slice(hash + 1).trim()
      if (anchor.startsWith('^')) blockId = anchor.slice(1).trim() || undefined
    }
    out.push({ raw, target: targetPart, fileTarget, blockId, embed })
  }
  return out
}

export type BrokenReason = '文件缺失' | '嵌入块缺失'

export interface BrokenLink {
  raw: string
  target: string
  fileTarget: string
  blockId?: string
  embed: boolean
  reason: BrokenReason
}

export interface DeliverLookup extends RefLookup {
  /** 目标文件里是否有这个块锚点（metadataCache.blocks） */
  blockInFile?(fileTarget: string, blockId: string): boolean
  /** 高亮块数据是否已就绪；未就绪时不做块存在性判定，避免启动瞬间全红 */
  blockCheck: boolean
}

export function findBrokenLinks(body: string, lookup: DeliverLookup): BrokenLink[] {
  const out: BrokenLink[] = []
  for (const tok of extractWikilinks(body)) {
    if (!tok.fileTarget) continue // 同文档锚点 [[#标题]] 不查文件
    if (!lookup.fileExists(tok.fileTarget)) {
      out.push({ raw: tok.raw, target: tok.target, fileTarget: tok.fileTarget, blockId: tok.blockId, embed: tok.embed, reason: '文件缺失' })
      continue
    }
    if (tok.blockId && lookup.blockCheck) {
      const ok = lookup.blockExists(tok.blockId) || !!lookup.blockInFile?.(tok.fileTarget, tok.blockId)
      if (!ok) {
        out.push({ raw: tok.raw, target: tok.target, fileTarget: tok.fileTarget, blockId: tok.blockId, embed: tok.embed, reason: '嵌入块缺失' })
      }
    }
  }
  return out
}

export type DeliverIssueKind =
  | 'invalid-index'
  | 'missing-file'
  | 'empty-chapter'
  | 'unlanded-ref'
  | 'invalid-ref'
  | 'broken-link'
  | 'placeholder'
  | 'dup-heading'
  | 'footnote-seq'
  | 'word-deviation'

export interface DeliverIssue {
  kind: DeliverIssueKind
  chapterIndex: number
  chapterTitle: string
  detail: string
  ref?: string
}

export interface DeliverChapterInput {
  index: number
  title: string
  status: string
  valid: boolean
  fileExists: boolean
  words: number
  question: string
  plannedRefs: PlannedRefMeta[]
}

export interface DeliverReportInput {
  chapters: DeliverChapterInput[]
  /** 已读取的章节正文；缺失键表示尚未读到（按 words===0 兜底判断空章） */
  bodies: Record<number, string>
  lookup: DeliverLookup
}

export interface DeliverReport {
  issues: DeliverIssue[]
  summary: {
    chapters: number
    finished: number
    words: number
    planned: number
    landed: number
    invalidRefs: number
    brokenLinks: number
    emptyChapters: number
  }
}

const KIND_ORDER: Record<DeliverIssueKind, number> = {
  'invalid-index': 0,
  'missing-file': 1,
  'broken-link': 2,
  'invalid-ref': 3,
  'unlanded-ref': 4,
  'empty-chapter': 5,
  'placeholder': 6,
  'dup-heading': 7,
  'footnote-seq': 8,
  'word-deviation': 9,
}

export function buildDeliverReport(input: DeliverReportInput): DeliverReport {
  const issues: DeliverIssue[] = []
  const summary = {
    chapters: input.chapters.length,
    finished: 0,
    words: 0,
    planned: 0,
    landed: 0,
    invalidRefs: 0,
    brokenLinks: 0,
    emptyChapters: 0,
  }
  for (const ch of input.chapters) {
    if (ch.status === '定稿') summary.finished += 1
    summary.words += ch.words
    const body = input.bodies[ch.index]
    const base = { chapterIndex: ch.index, chapterTitle: ch.title || `第 ${ch.index + 1} 章` }
    if (!ch.valid) {
      issues.push({ ...base, kind: 'invalid-index', detail: '索引行结构不合法，无法写回' })
    } else if (!ch.fileExists) {
      issues.push({ ...base, kind: 'missing-file', detail: '章节正文文件缺失' })
    }
    for (const ref of ch.plannedRefs) {
      const r = resolveRef(ref, body ?? '', { blockExists: input.lookup.blockExists, fileExists: input.lookup.fileExists })
      if (r.state === 'landed') summary.landed += 1
      else if (r.state === 'planned') {
        summary.planned += 1
        issues.push({ ...base, kind: 'unlanded-ref', detail: `计划引用「${r.display}」还没落进正文`, ref: r.raw })
      } else {
        summary.invalidRefs += 1
        issues.push({ ...base, kind: 'invalid-ref', detail: `失效引用「${r.display}」：${r.reason ?? '来源不存在'}`, ref: r.raw })
      }
    }
    if (typeof body === 'string') {
      if (ch.valid && ch.fileExists && body.trim() === '') {
        summary.emptyChapters += 1
        issues.push({ ...base, kind: 'empty-chapter', detail: '正文还是空的' })
      }
      for (const b of findBrokenLinks(body, input.lookup)) {
        summary.brokenLinks += 1
        issues.push({ ...base, kind: 'broken-link', detail: `${b.reason}：${b.raw}`, ref: b.raw })
      }
    } else if (ch.valid && ch.fileExists && ch.words === 0) {
      summary.emptyChapters += 1
      issues.push({ ...base, kind: 'empty-chapter', detail: '正文还是空的' })
    }
  }
  issues.sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.chapterIndex - b.chapterIndex)
  return { issues, summary }
}

export const DELIVER_KIND_LABEL: Record<DeliverIssueKind, string> = {
  'invalid-index': '索引',
  'missing-file': '缺文件',
  'broken-link': '断链',
  'invalid-ref': '失效引用',
  'unlanded-ref': '待落地',
  'empty-chapter': '空章',
  'placeholder': '占位未填',
  'dup-heading': '标题重复',
  'footnote-seq': '脚注编号',
  'word-deviation': '字数偏离',
}