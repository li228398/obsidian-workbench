/**
 * 高亮块镜像 · 全库概况 / 阅读整理矩阵（v2.3 纯逻辑）
 *
 * 独立于 snapshotContract：不依赖 obsidian 与 helpers，可被 Node 单测直接导入。
 * 口径与 01 仓库统计一致：全库 Markdown 文档 = 已读（有块 / 无块） + 未读（有块 / 无块） + 在读；
 * 在读单独列，不计入已读率。
 */

export type ReadingStatus = '已读' | '在读' | '未读'

export interface SnapshotLibraryDoc {
  path: string
  name: string
  ctime: number
  mtime: number
  blockCount: number
  hasHighlights: boolean
  readState: ReadingStatus
}

export interface SnapshotFavoriteDoc {
  path: string
  name: string
  mtime: number
  blockCount: number
  hasHighlights: boolean
  readState: ReadingStatus
  source: 'bookmark' | 'favorite-block' | 'both'
  excerpt: string
}

export interface SnapshotOutlineBookmark {
  id: string
  filePath: string
  fileName: string
  title: string
  displayName?: string
  groupPath: string[]
  level: number
  /** 重复标题出现序号（可选；备份回导时用于精确匹配） */
  occurrence?: number
  /** 祖先标题链（可选；备份回导时用于标题迁移消歧） */
  ancestorTitles?: string[]
  readState: 'unread' | 'reading' | 'done'
  progress?: number
  note?: string
  status: string
  wordCount?: number
  updatedAt: number
}

export interface SnapshotLibraryBackup {
  enabled: boolean
  path: string
  exists: boolean
}

export interface SnapshotLibraryOverview {
  totalDocs: number
  withHighlights: number
  withoutHighlights: number
  readTotal: number
  readWithHighlights: number
  readNoHighlights: number
  reading: number
  unreadWithHighlights: number
  unreadNoHighlights: number
}

export interface SnapshotLibrary extends SnapshotLibraryOverview {
  docs: SnapshotLibraryDoc[]
  favoriteDocs: SnapshotFavoriteDoc[]
  outlineBookmarks: SnapshotOutlineBookmark[]
  outlineBackup?: SnapshotLibraryBackup
  /** 文档数超过上限时为 true（只保留最近修改的文档） */
  truncated?: boolean
}

/** 归一 frontmatter 的阅读状态；未知值按未读处理（与 01 仓库统计口径一致） */
export function normalizeReadingStatus(value: unknown): ReadingStatus {
  const s = String(value ?? '').trim().toLowerCase()
  if (s === '已读' || s === 'done' || s === 'read') return '已读'
  if (s === '在读' || s === 'reading') return '在读'
  return '未读'
}

/** 全库阅读 × 整理矩阵（纯函数） */
export function summarizeLibrary(docs: SnapshotLibraryDoc[]): SnapshotLibraryOverview {
  const list = Array.isArray(docs) ? docs : []
  let withHighlights = 0
  let readTotal = 0
  let readWithHighlights = 0
  let readNoHighlights = 0
  let reading = 0
  let unreadWithHighlights = 0
  let unreadNoHighlights = 0
  for (const d of list) {
    const has = !!d.hasHighlights
    if (has) withHighlights++
    if (d.readState === '已读') {
      readTotal++
      if (has) readWithHighlights++
      else readNoHighlights++
    } else if (d.readState === '在读') {
      reading++
    } else if (has) {
      unreadWithHighlights++
    } else {
      unreadNoHighlights++
    }
  }
  const totalDocs = list.length
  return {
    totalDocs,
    withHighlights,
    withoutHighlights: totalDocs - withHighlights,
    readTotal,
    readWithHighlights,
    readNoHighlights,
    reading,
    unreadWithHighlights,
    unreadNoHighlights,
  }
}