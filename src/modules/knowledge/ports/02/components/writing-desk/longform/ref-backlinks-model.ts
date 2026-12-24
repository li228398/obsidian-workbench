// 豆包工作 · V5.1 引用反查纯逻辑：哪些写作章节引用了某个高亮块 / 文档
// 零 Obsidian 依赖，供引用管理详情面板与单测共用。

export interface WritingRefTarget {
  blockId?: string
  /** 文档名（不含路径与 .md），用于匹配 [[文档名]] / [[文档名#标题]] / ![[文档名]] */
  docTitle?: string
}

export interface WritingRefHit {
  projectName: string
  projectPath: string
  chapterIndex: number
  chapterTitle: string
  chapterPath: string
  reason: 'body' | 'planned' | 'both'
}

export function normalizeRefTitle(raw: string): string {
  const s = String(raw ?? '').split('|')[0].split('#')[0].trim()
  const base = s.split('/').pop() ?? s
  return base.replace(/\.md$/i, '').trim()
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** 正文里是否出现指向目标高亮块 / 文档的链接或块锚点。 */
export function matchesWritingTarget(text: string, target: WritingRefTarget): boolean {
  if (!text) return false
  if (target.blockId) {
    const id = String(target.blockId).trim().replace(/^\^/, '')
    if (id) {
      const re = new RegExp(`\\^${escapeRegExp(id)}(?![A-Za-z0-9-])`)
      if (re.test(text)) return true
    }
  }
  if (target.docTitle) {
    const want = normalizeRefTitle(target.docTitle).toLowerCase()
    if (want) {
      const re = /!?\[\[([^\]]+)\]\]/g
      let m: RegExpExecArray | null
      while ((m = re.exec(text)) !== null) {
        const link = m[1] ?? ''
        const title = normalizeRefTitle(link).toLowerCase()
        if (title && title === want) return true
      }
    }
  }
  return false
}

/** `_项目.md` 里「计划引用」是否指向目标。 */
export function matchesPlannedRef(
  ref: { fileTarget?: string; target?: string; blockId?: string },
  target: WritingRefTarget
): boolean {
  if (target.blockId) {
    const id = String(target.blockId).trim().replace(/^\^/, '')
    if (id && (ref.blockId === id || String(ref.target ?? '').includes(`#^${id}`))) return true
  }
  if (target.docTitle) {
    const want = normalizeRefTitle(target.docTitle).toLowerCase()
    if (want && normalizeRefTitle(ref.fileTarget ?? ref.target ?? '').toLowerCase() === want) return true
  }
  return false
}