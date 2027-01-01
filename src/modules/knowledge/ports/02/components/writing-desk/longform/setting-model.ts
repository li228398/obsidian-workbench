import { countTextWords } from '../../../utils/wordCountCore.ts'

export type SettingPreviewKind = 'h1' | 'h2' | 'h3' | 'li' | 'quote' | 'p'

export type SettingTemplateKind = 'fiction' | 'review'

export interface SettingPreviewBlock {
  kind: SettingPreviewKind
  text: string
}

/** 综述设定里选中的一篇仓库笔记（target 与 Obsidian wikilink 一致，不带 .md）。 */
export interface IncludedSettingNote {
  target: string
  title: string
}

/** 供侧栏笔记选择器使用的候选笔记。 */
export interface SettingNoteCandidate {
  path: string
  title: string
  mtime: number
}

/** 创作骨架：世界规则、人物关系、时间线与禁忌 */
export function fictionSettingContent(): string {
  return [
    '# 核心设定',
    '',
    '> 写正文前先在这里定住世界规则、人物与关键事实；写每一章时回来对一下，避免前后矛盾。',
    '',
    '## 一句话核心',
    '- ',
    '',
    '## 世界与规则',
    '- ',
    '',
    '## 人物与关系',
    '- ',
    '',
    '## 地点 / 组织 / 关键物件',
    '- ',
    '',
    '## 术语与称谓',
    '- ',
    '',
    '## 时间线与已定事实',
    '- ',
    '',
    '## 禁忌与待确认',
    '- ',
    '',
  ].join('\n')
}

/** 综述骨架：汇总仓库笔记时先定主题、边界、论点、证据与口径 */
export function reviewSettingContent(): string {
  return [
    '# 核心设定',
    '',
    '> 写正文前先在这里定住综述的主题、范围、论点与来源口径；每写一章回来对一下，避免跑题或口径打架。',
    '',
    '## 主题与核心问题',
    '- 这篇综述想回答什么？读完最该带走的一句话是：',
    '',
    '## 范围与边界',
    '- 纳入哪些笔记 / 时间 / 主题：',
    '- 先不展开的相邻话题：',
    '',
    '## 核心论点',
    '- ',
    '',
    '## 结构与论证顺序',
    '- 每一章回答哪个小问题、用哪些材料支撑：',
    '',
    '## 证据与资料来源',
    '- 主要笔记 / 高亮块入口：',
    '- 一手材料、二手观点与待核实项：',
    '',
    '## 关键概念与口径',
    '- 术语定义、统计口径、时间范围、译名统一：',
    '',
    '## 争议、反例与空白',
    '- 不同观点 / 反例 / 还没答案的问题：',
    '',
    '## 引用与更新约定',
    '- 引用方式（自然引用 / 摘录）与推翻旧结论时要同步改的地方：',
    '',
  ].join('\n')
}

/** 新作品 / 首次写设定的骨架：只给结构提示，不塞假内容 */
export function defaultSettingContent(kind: SettingTemplateKind = 'fiction'): string {
  return kind === 'review' ? reviewSettingContent() : fictionSettingContent()
}

export function settingWordCount(raw: string): number {
  try { return countTextWords(String(raw || '')) } catch { return 0 }
}

/**
 * 把设定 Markdown 变成侧栏可读的轻量结构：
 * 只认标题 / 列表 / 引用 / 普通段落，不执行 HTML，不改原文。
 * 首个 `# 核心设定` 标题与侧栏标题重复，直接略过。
 */
export function parseSettingPreview(raw: string): SettingPreviewBlock[] {
  const lines = String(raw || '').replace(/\r\n?/g, '\n').split('\n')
  const out: SettingPreviewBlock[] = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].replace(/\s+$/, '')
    const trimmed = line.trim()
    if (!trimmed) continue
    const heading = /^(#{1,3})\s+(.+)$/.exec(trimmed)
    if (heading) {
      const level = heading[1].length
      const text = heading[2].trim()
      if (level === 1 && i === 0 && /^核心设定$/.test(text)) continue
      out.push({ kind: level === 1 ? 'h1' : level === 2 ? 'h2' : 'h3', text })
      continue
    }
    if (/^[-*+]$/.test(trimmed)) continue
    const bullet = /^[-*+]\s+(.*)$/.exec(trimmed)
    if (bullet) {
      const text = bullet[1].trim()
      if (text) out.push({ kind: 'li', text })
      continue
    }
    const quote = /^>\s*(.*)$/.exec(trimmed)
    if (quote) {
      const text = quote[1].trim()
      if (text) out.push({ kind: 'quote', text })
      continue
    }
    out.push({ kind: 'p', text: trimmed })
  }
  return out
}

// ── 综述设定的「纳入哪些笔记」：从仓库里选笔记，写进骨架的嵌套列表 ──────────────
// 数据仍是普通 Markdown：选中一篇笔记就在「纳入哪些笔记」这一条下面追加一行
// `  - [[目标路径|标题]]`，保存后直接可读、可在编辑器里点开，不引入私有格式。

const REVIEW_NOTE_ANCHOR_RE = /^(\s*)[-*+]\s*纳入哪些笔记/
const REVIEW_NOTE_LINK_RE = /\[\[([^\]|#^]+)(?:#[^\]|]*)?(?:\|([^\]]+))?\]\]/g

function normalizeNoteTarget(target: string): string {
  return String(target || '').trim().replace(/\\/g, '/').replace(/\.md$/i, '').replace(/^\/+|\/+$/g, '')
}

function noteTitleFromTarget(target: string): string {
  const clean = normalizeNoteTarget(target)
  return clean.split('/').pop() || clean
}

/** 当前草稿是否是综述设定（有「范围与边界」小节或「纳入哪些笔记」占位行）。 */
export function isReviewSettingDraft(raw: string): boolean {
  const text = String(raw || '')
  return /^##\s*范围与边界\s*$/m.test(text) || /^\s*[-*+]\s*纳入哪些笔记/m.test(text)
}

/** 读草稿里已经纳入的笔记（只认「纳入哪些笔记」下面缩进列表里的 wikilink）。 */
export function includedNotesInSetting(raw: string): IncludedSettingNote[] {
  const lines = String(raw || '').replace(/\r\n?/g, '\n').split('\n')
  const out: IncludedSettingNote[] = []
  const seen = new Set<string>()
  let anchorIndent = -1
  const collect = (line: string) => {
    let m: RegExpExecArray | null
    REVIEW_NOTE_LINK_RE.lastIndex = 0
    while ((m = REVIEW_NOTE_LINK_RE.exec(line))) {
      const target = normalizeNoteTarget(m[1])
      if (!target || seen.has(target)) continue
      seen.add(target)
      out.push({ target, title: (m[2] || '').trim() || noteTitleFromTarget(target) })
    }
  }
  for (const line of lines) {
    if (anchorIndent < 0) {
      const anchor = REVIEW_NOTE_ANCHOR_RE.exec(line)
      if (anchor) anchorIndent = anchor[1].length
      continue
    }
    if (!line.trim()) continue
    const indent = line.length - line.trimStart().length
    if (indent <= anchorIndent) break
    if (/^\s*[-*+]\s+/.test(line)) collect(line)
  }
  return out
}

function ensureWindowsFree(raw: string): string {
  return String(raw || '').replace(/\r\n?/g, '\n')
}

/**
 * 把选中的笔记写入综述设定的「纳入哪些笔记」下面：
 * - 已有占位行 → 追加到它已选条目的末尾；
 * - 没占位行但有「范围与边界」小节 → 在该小节下补一条占位行再写；
 * - 都没有 → 在文末补一个小节。
 * 已存在的笔记会跳过；不改写其他内容。
 */
export function insertNotesIntoReviewSetting(raw: string, notes: ReadonlyArray<{ path?: string; target?: string; title?: string }>): string {
  const source = ensureWindowsFree(raw)
  const existing = new Set(includedNotesInSetting(source).map((n) => n.target))
  const lines: string[] = []
  const seen = new Set<string>()
  for (const note of notes) {
    const target = normalizeNoteTarget(note.target || note.path || '')
    if (!target || existing.has(target) || seen.has(target)) continue
    seen.add(target)
    const title = (note.title || '').trim() || noteTitleFromTarget(target)
    lines.push(`- [[${target}|${title}]]`)
  }
  if (lines.length === 0) return source
  const out = source.split('\n')

  const anchorIndex = out.findIndex((line) => REVIEW_NOTE_ANCHOR_RE.test(line))
  if (anchorIndex >= 0) {
    const anchorIndent = (REVIEW_NOTE_ANCHOR_RE.exec(out[anchorIndex])?.[1] ?? '').length
    const pad = ' '.repeat(anchorIndent + 2)
    let insertAt = anchorIndex + 1
    while (insertAt < out.length) {
      const line = out[insertAt]
      if (!line.trim()) break
      const indent = line.length - line.trimStart().length
      if (indent <= anchorIndent) break
      if (!/^\s*[-*+]\s+/.test(line)) break
      insertAt += 1
    }
    out.splice(insertAt, 0, ...lines.map((line) => `${pad}${line}`))
    return out.join('\n')
  }

  const scopeIndex = out.findIndex((line) => /^##\s*范围与边界\s*$/.test(line.trim()))
  if (scopeIndex >= 0) {
    const block = ['- 纳入哪些笔记 / 时间 / 主题：', ...lines.map((line) => `  ${line}`), '']
    out.splice(scopeIndex + 1, 0, '', ...block)
    return out.join('\n')
  }
  const tail = out.length && out[out.length - 1] === '' ? '' : '\n'
  return `${out.join('\n')}${tail}\n## 范围与边界\n- 纳入哪些笔记 / 时间 / 主题：\n${lines.map((line) => `  ${line}`).join('\n')}\n`
}

/** 从草稿里移除一篇已纳入的笔记（只摘链接行；同一行还有别的文字时只去掉链接）。 */
export function removeNoteFromSetting(raw: string, targetOrPath: string): string {
  const source = ensureWindowsFree(raw)
  const target = normalizeNoteTarget(targetOrPath)
  if (!target) return source
  const lines = source.split('\n')
  const anchorIndex = lines.findIndex((line) => REVIEW_NOTE_ANCHOR_RE.test(line))
  if (anchorIndex < 0) return source
  const anchorIndent = (REVIEW_NOTE_ANCHOR_RE.exec(lines[anchorIndex])?.[1] ?? '').length
  for (let i = anchorIndex + 1; i < lines.length; i += 1) {
    const line = lines[i]
    if (!line.trim()) break
    const indent = line.length - line.trimStart().length
    if (indent <= anchorIndent) break
    let hit = false
    const replaced = line.replace(REVIEW_NOTE_LINK_RE, (whole, rawTarget: string) => {
      if (normalizeNoteTarget(rawTarget) !== target) return whole
      hit = true
      return ''
    })
    if (!hit) continue
    const rest = replaced.replace(/^\s*[-*+]\s*/, '').trim()
    if (!rest) lines.splice(i, 1)
    else lines[i] = replaced.replace(/\s+$/, '')
    return lines.join('\n')
  }
  return source
}

/**
 * 过滤笔记选择器候选：跳过内部文件（_开头）、当前作品文件夹里的文件与已纳入的笔记；
 * 有关键词时按「标题前缀 → 标题包含 → 路径包含」排，再按修改时间倒序。
 */
export function filterSettingNoteCandidates(
  files: ReadonlyArray<{ path: string; basename?: string; title?: string; mtime?: number }>,
  query: string,
  opts: { excludeUnder?: string; included?: ReadonlyArray<string>; limit?: number } = {},
): SettingNoteCandidate[] {
  const q = String(query || '').trim().toLowerCase()
  const exclude = normalizeNoteTarget(opts.excludeUnder || '')
  const included = new Set((opts.included ?? []).map(normalizeNoteTarget))
  const limit = opts.limit ?? 60
  const scored: Array<{ item: SettingNoteCandidate; score: number }> = []
  for (const file of files) {
    const path = String(file.path || '').replace(/\\/g, '/')
    if (!path) continue
    const title = String(file.title || file.basename || path.split('/').pop() || '').replace(/\.md$/i, '')
    if (!title || title.startsWith('_')) continue
    if (path.split('/').some((seg) => seg.startsWith('.'))) continue
    if (exclude && (path === `${exclude}.md` || path.startsWith(`${exclude}/`))) continue
    const target = normalizeNoteTarget(path)
    if (included.has(target)) continue
    let score = 0
    if (q) {
      const t = title.toLowerCase()
      const p = path.toLowerCase()
      if (t.startsWith(q)) score = 0
      else if (t.includes(q)) score = 1
      else if (p.includes(q)) score = 2
      else continue
    }
    scored.push({ item: { path, title, mtime: Number(file.mtime) || 0 }, score })
  }
  scored.sort((a, b) => a.score - b.score || b.item.mtime - a.item.mtime || a.item.path.localeCompare(b.item.path))
  return scored.slice(0, limit).map((s) => s.item)
}
