// 豆包工作 · V5.2 编译导出成稿纯逻辑（零 Obsidian 依赖）
import { citationPlainText, parseBlockCitationRef } from '../../../services/citationService.ts'

/** 导出时把块引用解析成真实原文（源稿只存链接，导出成稿才展开成可读内容） */
export type ExportCitationResolver = (blockId: string) => any | null

export interface ExportOptions {
  /** 是否去 frontmatter */
  stripFrontmatter: boolean
  /** 去 callout 标记与 ==高亮== */
  stripCallouts: boolean
  /** wikilink 转文字 */
  linksToText: boolean
  /** 嵌入引用转文字 */
  embedsToText: boolean
  /** 章标题级别：0 不加章标题；1..3 用对应 # 级别写章名 */
  chapterHeading: 0 | 1 | 2 | 3
  /** 章节间分隔符 */
  separator: string
}

export const DEFAULT_EXPORT_OPTIONS: ExportOptions = {
  stripFrontmatter: true,
  stripCallouts: true,
  linksToText: true,
  embedsToText: true,
  chapterHeading: 1,
  separator: '\n\n---\n\n',
}

export interface ExportChapter {
  title: string
  body: string
}

function stripFrontmatterBlock(text: string): string {
  return text.replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---\s*(?:\r?\n|$)/, '')
}

function stripCalloutsAndHighlight(text: string): string {
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  const out: string[] = []
  for (const line of lines) {
    const m = /^(\s*>\s*)\[![^\]]+\][+-]?\s*(.*)$/.exec(line)
    if (m) {
      const rest = m[2].trim()
      if (rest) out.push(`${m[1]}${rest}`)
      continue
    }
    out.push(line.replace(/==([^=\n]+)==/g, '$1'))
  }
  return out.join('\n')
}

function linksToPlain(text: string): string {
  return text.replace(/!?\[\[([^\]\n]+)\]\]/g, (_all, inner: string) => {
    const parts = String(inner).split('|')
    if (parts[1]) return parts[1].trim()
    const target = parts[0].split('#')[0].trim()
    const base = target.split('/').pop() ?? target
    return base.replace(/\.md$/i, '')
  })
}

function embedsToPlain(text: string, resolve?: ExportCitationResolver): string {
  return text.replace(/!\[\[([^\]\n]+)\]\]/g, (_all, inner: string) => {
    const parts = String(inner).split('|')
    const label = (parts[1] ?? parts[0]).trim()
    if (resolve) {
      const ref = parseBlockCitationRef(String(inner))
      const hit = ref ? resolve(ref.blockId) : null
      const excerpt = citationPlainText(hit, 160)
      if (excerpt) return excerpt
    }
    return `（引用：${label}）`
  })
}

const BLOCK_LINK_IN_LINE_RE = /!?\[\[([^\]\n]+)\]\]/g

/**
 * 导出时把「引用链接」展开成正文里的真实原文（2027-01-01 第二版口径）：
 *   · 行内原文引用 `[[源#^块]][^n]` → `原文内容[^n]`（原文直接接角标，不加「参见」/引号外壳）
 *   · 旧版 `（参见 [[源#^块|标题]]）[^n]` → `原文内容[^n]`
 *   · 脚注式引用（正文只有 `[^n]`、没有行内块链接紧跟）→ 在 `[^n]: …` / 旧式 `## 引用来源` 条目行尾补 `· “原文摘录”`
 *   · 行内引用对应的来源条目不重复补摘录（正文已经展示原文）；无解析器 / 源块缺失保持旧行为；代码块不处理。
 */
export function expandCitationQuotes(text: string, resolve?: ExportCitationResolver, maxLen = 160): string {
  if (!resolve) return text
  const lines = text.split('\n')
  // 先找出「行内块链接后紧跟 [^n]」的脚注号：这些号的文末来源条目不需要再重复摘录
  const inlineCitedNums = new Set<string>()
  {
    let fenced = false
    for (const l of lines) {
      if (/^(```|~~~)/.test(l.trim())) { fenced = !fenced; continue }
      if (fenced) continue
      for (const m of l.matchAll(/!?\[\[[^\]\n]*#\^[A-Za-z0-9_-]+\]\]\[\^(\d+)\]/g)) inlineCitedNums.add(m[1])
    }
  }
  const out: string[] = []
  let inFence = false
  let inLegacySources = false
  for (const line of lines) {
    const t = line.trim()
    if (/^(```|~~~)/.test(t)) { inFence = !inFence; out.push(line); continue }
    if (inFence) { out.push(line); continue }
    if (/^##\s+引用来源\s*$/.test(t)) { inLegacySources = true; out.push(line); continue }
    if (inLegacySources && /^#{1,6}\s/.test(t)) inLegacySources = false

    const nativeDef = /^\[\^(\d+)\]:/.exec(t)
    const legacyDef = inLegacySources ? /^[-*]?\s*\[(\d+)\]\s+/.exec(t) : null
    if (nativeDef || legacyDef) {
      const n = (nativeDef || legacyDef)![1]
      if (inlineCitedNums.has(n)) { out.push(line); continue }
      let next = line
      const link = BLOCK_LINK_IN_LINE_RE.exec(next)
      BLOCK_LINK_IN_LINE_RE.lastIndex = 0
      if (link) {
        const ref = parseBlockCitationRef(link[1])
        const hit = ref ? resolve(ref.blockId) : null
        const excerpt = citationPlainText(hit, maxLen)
        if (excerpt && !next.includes(`“${excerpt}”`)) next = `${next.replace(/\s+$/, '')} · “${excerpt}”`
      }
      out.push(next)
      continue
    }

    // 旧版自然引用外壳：直接脱壳成原文，保留后面的角标
    let next = line.replace(/[（(]\s*参见\s*!?\[\[([^\]\n]+)\]\]\s*[）)]/g, (all: string, inner: string) => {
      const ref = parseBlockCitationRef(inner)
      const hit = ref ? resolve(ref.blockId) : null
      const excerpt = citationPlainText(hit, maxLen)
      return excerpt || all
    })
    // 行内块引用（不带 `!` 的 `[[源#^块]]` 与 `![[源#^块]]`）直接展开成原文，后面的 `[^n]` 原样保留
    next = next.replace(BLOCK_LINK_IN_LINE_RE, (all: string, inner: string) => {
      const ref = parseBlockCitationRef(inner)
      const hit = ref ? resolve(ref.blockId) : null
      const excerpt = citationPlainText(hit, maxLen)
      return excerpt || all
    })
    out.push(next)
  }
  return out.join('\n')
}

function shiftHeadings(text: string, shift: number): string {
  if (shift === 0) return text
  return text.replace(/^(#{1,6})(\s+)/gm, (_all, hashes: string, space: string) => {
    const level = Math.min(6, Math.max(1, hashes.length + shift))
    return `${'#'.repeat(level)}${space}`
  })
}

export function cleanChapterBody(raw: string, opts: ExportOptions, resolve?: ExportCitationResolver): string {
  let body = String(raw ?? '').replace(/\r\n/g, '\n')
  if (opts.stripFrontmatter) body = stripFrontmatterBlock(body)
  if (opts.stripCallouts) body = stripCalloutsAndHighlight(body)
  if (resolve) body = expandCitationQuotes(body, resolve)
  if (opts.embedsToText) body = embedsToPlain(body, resolve)
  if (opts.linksToText) body = linksToPlain(body)
  if (opts.chapterHeading > 0 && opts.chapterHeading !== 1) {
    body = shiftHeadings(body, opts.chapterHeading - 1)
  }
  return body.trim()
}

/** 把已选章节按顺序编译成一篇 Markdown 成稿。 */
export function compileManuscript(chapters: ExportChapter[], opts: ExportOptions, projectTitle?: string, resolve?: ExportCitationResolver): string {
  const parts: string[] = []
  const head: string[] = []
  if (projectTitle && opts.chapterHeading > 1) {
    head.push(`${'#'.repeat(opts.chapterHeading - 1)} ${projectTitle}`)
  }
  for (const ch of chapters) {
    const body = cleanChapterBody(ch.body, opts, resolve)
    const title = (ch.title ?? '').trim() || '未命名章节'
    const block = opts.chapterHeading > 0 ? `${'#'.repeat(opts.chapterHeading)} ${title}\n\n${body}` : body
    if (block.trim()) parts.push(block)
  }
  const prefix = head.length ? `${head.join('\n')}\n\n` : ''
  return `${prefix}${parts.join(opts.separator)}`.replace(/\n{3,}/g, '\n\n').trimEnd() + '\n'
}

/** 输出路径：`<作品目录>/_成稿/<作品名>-YYYYMMDD.md`，同名自动加 `-2/-3…`。 */
export function buildExportPath(projectFolder: string, projectName: string, dateKey: string, taken: (path: string) => boolean): string {
  const safeName = (projectName || '未命名作品').replace(/[\\/:*?"<>|]/g, '_').trim() || '未命名作品'
  const dir = `${projectFolder.replace(/\/+$/, '')}/_成稿`
  const base = `${dir}/${safeName}-${dateKey}`
  let candidate = `${base}.md`
  let n = 2
  while (taken(candidate)) {
    candidate = `${base}-${n}.md`
    n += 1
  }
  return candidate
}