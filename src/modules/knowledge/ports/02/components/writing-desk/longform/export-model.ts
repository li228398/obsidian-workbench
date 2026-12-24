// 豆包工作 · V5.2 编译导出成稿纯逻辑（零 Obsidian 依赖）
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

function embedsToPlain(text: string): string {
  return text.replace(/!\[\[([^\]\n]+)\]\]/g, (_all, inner: string) => {
    const parts = String(inner).split('|')
    const label = (parts[1] ?? parts[0]).trim()
    return `（引用：${label}）`
  })
}

function shiftHeadings(text: string, shift: number): string {
  if (shift === 0) return text
  return text.replace(/^(#{1,6})(\s+)/gm, (_all, hashes: string, space: string) => {
    const level = Math.min(6, Math.max(1, hashes.length + shift))
    return `${'#'.repeat(level)}${space}`
  })
}

export function cleanChapterBody(raw: string, opts: ExportOptions): string {
  let body = String(raw ?? '').replace(/\r\n/g, '\n')
  if (opts.stripFrontmatter) body = stripFrontmatterBlock(body)
  if (opts.stripCallouts) body = stripCalloutsAndHighlight(body)
  if (opts.embedsToText) body = embedsToPlain(body)
  if (opts.linksToText) body = linksToPlain(body)
  if (opts.chapterHeading > 0 && opts.chapterHeading !== 1) {
    body = shiftHeadings(body, opts.chapterHeading - 1)
  }
  return body.trim()
}

/** 把已选章节按顺序编译成一篇 Markdown 成稿。 */
export function compileManuscript(chapters: ExportChapter[], opts: ExportOptions, projectTitle?: string): string {
  const parts: string[] = []
  const head: string[] = []
  if (projectTitle && opts.chapterHeading > 1) {
    head.push(`${'#'.repeat(opts.chapterHeading - 1)} ${projectTitle}`)
  }
  for (const ch of chapters) {
    const body = cleanChapterBody(ch.body, opts)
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