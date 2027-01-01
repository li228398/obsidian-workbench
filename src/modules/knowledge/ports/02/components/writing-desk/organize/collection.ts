// 整理台 · D 区「合集」文档解析（纯逻辑，不 import obsidian，可单测）。
// ------------------------------------------------------------------
// 真实库的 D 区把大量拆分条目聚合进 `合集NN.md`：
//   # 分类 合集 01
//   ...引用列表...
//   ## 原文件：<原始文件名>
//
//   ---
//   标题: ...
//   建议归属: A永久笔记/...
//   ...
//   ---
//
//   # 标题
//   正文
//   ---
// 这里按「## 原文件：」分段，抽出每条的内嵌 frontmatter 与正文，并支持从合集原文中精确移除已落位条目。

export interface ParsedCollectionEntry {
  /** 合集内序号（1 起） */
  index: number
  /** 段落标题「## 原文件：」后的原始文件名 */
  originalFile: string
  /** 段落标题所在行号（1 起），用于在 Obsidian 中跳转定位 */
  line: number
  /** 条目正文（保留内嵌 frontmatter，去掉段落标题与聚合分隔符） */
  content: string
  /** 内嵌 frontmatter 字段（原始键值） */
  fields: Record<string, string>
  title?: string
  suggested?: string
  rationale?: string
  sourceFile?: string
  review?: string
  originalTitle?: string
  shortExcerpt?: string
  /** 优先取 frontmatter 的字数；缺失时用正文非空白字符数 */
  words: number
  /** 正文非空白字符数 */
  bodyChars: number
  hasFrontmatter: boolean
  /** 该条目在合集原文中的完整块（含标题行、前后分隔符，直到下一条标题前） */
  blockStart: number
  blockEnd: number
}

export interface CollectionParseResult {
  isCollection: boolean
  marker: string
  entries: ParsedCollectionEntry[]
  /** 第一条标题之前的包装内容（大标题、引用列表等） */
  prefix: string
}

export interface ParsedFrontmatter {
  hasFrontmatter: boolean
  fields: Record<string, string>
  body: string
}

const FIELD_ALIASES: Record<string, string[]> = {
  title: ['标题', 'title'],
  suggested: ['建议归属', '归属', '分类', 'suggested'],
  rationale: ['判定依据', '依据', 'rationale'],
  sourceFile: ['来源文件', '来源', '来源路径', 'sourceFile'],
  review: ['审查状态', '审查', '状态', 'review'],
  originalTitle: ['原条目标题', '原题', 'originalTitle'],
  shortExcerpt: ['短摘录', '短摘', 'shortExcerpt'],
  words: ['字数', 'wordcount', 'words'],
}

function unquote(val: string): string {
  const s = val.trim()
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return s.slice(1, -1)
  }
  return s
}

/** 解析简单的 key: value frontmatter（支持全角冒号与引号包裹）。 */
export function parseFrontmatterFields(fmText: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const line of String(fmText ?? '').split(/\r?\n/)) {
    const m = line.match(/^([^:#][^:：]*)[:：]\s*(.*)$/)
    if (!m) continue
    const key = m[1].trim()
    const val = unquote(m[2])
    if (!key || !val) continue
    out[key] = val
  }
  return out
}

/** 拆出开头的 YAML frontmatter 与正文；没有 frontmatter 时 body 原样返回。 */
export function splitFrontmatter(text: string): ParsedFrontmatter {
  const raw = String(text ?? '')
  const m = raw.match(/^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/)
  if (!m) return { hasFrontmatter: false, fields: {}, body: raw }
  return {
    hasFrontmatter: true,
    fields: parseFrontmatterFields(m[1]),
    body: raw.slice(m[0].length),
  }
}

function pick(fields: Record<string, string>, key: keyof typeof FIELD_ALIASES): string | undefined {
  for (const alias of FIELD_ALIASES[key]) {
    const v = fields[alias]
    if (v !== undefined && String(v).trim() !== '') return String(v).trim()
  }
  return undefined
}

function firstHeading(body: string): string | undefined {
  const m = String(body ?? '').match(/^#{1,3}[ \t]+(.+?)[ \t]*$/m)
  return m ? m[1].trim() : undefined
}

function buildMarkerRegex(marker: string): RegExp {
  const clean = String(marker || '原文件')
    .trim()
    .replace(/^#+\s*/, '')
    .replace(/[：:]\s*$/, '')
    .trim() || '原文件'
  const escaped = clean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`^##[ \\t]*${escaped}[ \\t]*[：:][ \\t]*(.*)$`, 'gm')
}

function lineNumberAt(raw: string, index: number): number {
  let line = 1
  for (let i = 0; i < index && i < raw.length; i++) {
    if (raw.charCodeAt(i) === 10) line++
  }
  return line
}

function countNonWhitespace(s: string): number {
  return String(s ?? '').replace(/\s/g, '').length
}

/** 只判断是否含合集条目标题。 */
export function hasCollectionHeading(raw: string, marker = '原文件'): boolean {
  const re = buildMarkerRegex(marker)
  return re.exec(String(raw ?? '')) !== null
}

/**
 * 解析合集文档。非合集返回 isCollection=false 且 entries=[]。
 * 每个条目的 block 从标题行开始，到下一条标题前结束（最后一条到文末）。
 */
export function parseCollectionDocument(rawInput: string, marker = '原文件'): CollectionParseResult {
  const raw = String(rawInput ?? '')
  const re = buildMarkerRegex(marker)
  const matches: Array<{ start: number; lineEnd: number; originalFile: string }> = []
  let m: RegExpExecArray | null
  while ((m = re.exec(raw)) !== null) {
    let lineEnd = m.index + m[0].length
    // 吃掉标题行行尾换行符
    if (raw[lineEnd] === '\r' && raw[lineEnd + 1] === '\n') lineEnd += 2
    else if (raw[lineEnd] === '\n') lineEnd += 1
    matches.push({ start: m.index, lineEnd, originalFile: (m[1] || '').trim() })
  }
  if (matches.length === 0) {
    return { isCollection: false, marker, entries: [], prefix: raw }
  }
  const prefix = raw.slice(0, matches[0].start)
  const entries: ParsedCollectionEntry[] = []
  for (let i = 0; i < matches.length; i++) {
    const cur = matches[i]
    const blockEnd = i + 1 < matches.length ? matches[i + 1].start : raw.length
    let section = raw.slice(cur.lineEnd, blockEnd)
    // 去掉标题行后的前导空白行（保留正文内缩进前先只剥前导空行）
    section = section.replace(/^(?:[ \t]*\r?\n)+/, '')
    // 去掉聚合脚本追加在条目末尾的 `\n---\n` 分隔符（只去最后一个）
    section = section.replace(/\r?\n---[ \t]*(?:\r?\n[ \t]*)*$/, '')
    const content = section.replace(/\s+$/, '') + (section.trim() ? '\n' : '')
    const parsed = splitFrontmatter(content)
    const fields = parsed.fields
    const body = parsed.body
    const title = pick(fields, 'title')
    const originalFile = cur.originalFile
    const bodyChars = countNonWhitespace(body)
    const metaWordsRaw = pick(fields, 'words')
    const metaWords = metaWordsRaw !== undefined ? Number(String(metaWordsRaw).replace(/[^\d.]/g, '')) : NaN
    const words = Number.isFinite(metaWords) && metaWords > 0 ? Math.round(metaWords) : bodyChars
    entries.push({
      index: i + 1,
      originalFile,
      line: lineNumberAt(raw, cur.start),
      content,
      fields,
      title: title || originalFile.replace(/\.md$/i, '') || firstHeading(body),
      suggested: pick(fields, 'suggested'),
      rationale: pick(fields, 'rationale'),
      sourceFile: pick(fields, 'sourceFile'),
      review: pick(fields, 'review'),
      originalTitle: pick(fields, 'originalTitle'),
      shortExcerpt: pick(fields, 'shortExcerpt'),
      words,
      bodyChars,
      hasFrontmatter: parsed.hasFrontmatter,
      blockStart: cur.start,
      blockEnd,
    })
  }
  return { isCollection: true, marker, entries, prefix }
}

/** 抽取写入 A 区单文件时的内容：保留原 frontmatter 与正文，仅保证末尾换行。 */
export function normalizeExtractedEntryContent(content: string): string {
  const raw = String(content ?? '').replace(/\r\n/g, '\n')
  const trimmed = raw.replace(/^\n+/, '').replace(/\s+$/, '')
  return trimmed ? `${trimmed}\n` : ''
}

export interface RemoveCollectionResult {
  /** 移除后的合集内容；全部移除时为空串（调用方应删除或归档源合集） */
  content: string
  removed: number
  remaining: number
  allRemoved: boolean
}

/**
 * 从合集原文中精确移除指定序号的条目，保留其他条目的原始文本与顺序。
 * indices 为 1 起的 parseCollectionDocument().entries[].index。
 */
export function removeCollectionEntries(
  rawInput: string,
  indices: Iterable<number>,
  marker = '原文件',
): RemoveCollectionResult {
  const raw = String(rawInput ?? '')
  const parsed = parseCollectionDocument(raw, marker)
  if (!parsed.isCollection) {
    return { content: raw, removed: 0, remaining: 0, allRemoved: false }
  }
  const removeSet = new Set<number>()
  for (const n of indices) {
    const num = Number(n)
    if (Number.isInteger(num)) removeSet.add(num)
  }
  const kept = parsed.entries.filter((e) => !removeSet.has(e.index))
  const removed = parsed.entries.length - kept.length
  if (removed === 0) {
    return { content: raw, removed: 0, remaining: parsed.entries.length, allRemoved: false }
  }
  if (kept.length === 0) {
    return { content: '', removed, remaining: 0, allRemoved: true }
  }
  const content = parsed.prefix + kept.map((e) => raw.slice(e.blockStart, e.blockEnd)).join('')
  return { content, removed, remaining: kept.length, allRemoved: false }
}
