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

/** v2.6：反向创作中心只读投影（素材块 / 作品 / 草稿 / 模板 / 复用 / 按日活跃） */
export interface SnapshotReverseItem {
  id: string
  kind: 'clip' | 'artifact'
  title?: string
  text: string
  tags: string[]
  source?: string
  url?: string
  useCount: number
  templateUseCount?: number
  isDraft?: boolean
  isTemplate?: boolean
  createdAt?: number
  lastUsedAt?: number
  renderPath?: string
}

export interface SnapshotReverseDaily {
  /** 本地日期 YYYY-MM-DD */
  date: string
  /** 当天新入库的素材块 */
  clips: number
  /** 当天新产出的作品 */
  artifacts: number
  /** 当天有复用/更新记录（lastUsedAt）的块数 */
  used: number
}

export interface SnapshotReverseCreation {
  available: true
  clips: number
  artifacts: number
  drafts: number
  templates: number
  totalUses: number
  templateUses: number
  updatedAt: number
  daily: SnapshotReverseDaily[]
  items: SnapshotReverseItem[]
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
  /** v2.6：反向创作中心摘要；插件数据文件不存在时省略（旧 App 忽略未知字段） */
  reverseCreation?: SnapshotReverseCreation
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

const RC_ITEM_LIMIT = 120
const RC_TEXT_MAX = 280
const RC_TAGS_MAX = 6

function rcMs(v: unknown): number {
  if (typeof v === 'number' && Number.isFinite(v) && v > 0) return v
  if (typeof v === 'string' && v.trim()) {
    const t = Date.parse(v)
    if (Number.isFinite(t) && t > 0) return t
  }
  return 0
}

function rcDayKey(ms: number): string {
  const d = new Date(ms)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/**
 * v2.6 反向创作中心 → 镜像 library.reverseCreation（只读摘要）
 * 输入兼容 `{ version, blocks }` 或裸数组；无效输入返回 undefined（App 显示未同步提示）。
 * 只做派生统计与裁剪，不写回插件 JSON。
 */
export function summarizeReverseCreation(raw: unknown): SnapshotReverseCreation | undefined {
  let input: unknown = raw
  if (typeof input === 'string') {
    try { input = JSON.parse(input) } catch { return undefined }
  }
  if (!input || typeof input !== 'object') return undefined
  const holder = input as { blocks?: unknown }
  const list = Array.isArray(input) ? input : Array.isArray(holder.blocks) ? holder.blocks : null
  if (!list) return undefined

  const blocks: SnapshotReverseItem[] = []
  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue
    const e = entry as Record<string, unknown>
    const kind = e.kind === 'artifact' ? 'artifact' : 'clip'
    const rawText = String(e.text ?? '').trim()
    const rawTitle = e.title === undefined || e.title === null ? '' : String(e.title).trim()
    if (!rawText && !rawTitle) continue
    const id = String(e.id ?? '').trim() || `${kind}-${blocks.length + 1}`
    const tags = Array.isArray(e.tags)
      ? Array.from(new Set(e.tags.map((t) => String(t ?? '').trim()).filter(Boolean))).slice(0, RC_TAGS_MAX)
      : []
    const item: SnapshotReverseItem = {
      id,
      kind,
      text: rawText.slice(0, RC_TEXT_MAX),
      tags,
      useCount: Math.max(0, Math.floor(Number(e.useCount) || 0)),
    }
    if (rawTitle) item.title = rawTitle.slice(0, 120)
    if (typeof e.source === 'string' && e.source.trim()) item.source = e.source.trim()
    if (typeof e.url === 'string' && e.url.trim()) item.url = e.url.trim().slice(0, 500)
    if (typeof e.renderPath === 'string' && e.renderPath.trim()) item.renderPath = e.renderPath.trim()
    const tplUse = Math.max(0, Math.floor(Number(e.templateUseCount) || 0))
    if (tplUse) item.templateUseCount = tplUse
    if (e.isDraft === true) item.isDraft = true
    if (e.isTemplate === true) item.isTemplate = true
    const created = rcMs(e.createdAt)
    if (created) item.createdAt = created
    const used = rcMs(e.lastUsedAt)
    if (used) item.lastUsedAt = used
    blocks.push(item)
  }

  let clips = 0, artifacts = 0, drafts = 0, templates = 0, totalUses = 0, templateUses = 0, updatedAt = 0
  const dayMap = new Map<string, SnapshotReverseDaily>()
  const dayOf = (key: string) => {
    let d = dayMap.get(key)
    if (!d) { d = { date: key, clips: 0, artifacts: 0, used: 0 }; dayMap.set(key, d) }
    return d
  }
  for (const b of blocks) {
    if (b.kind === 'artifact') artifacts++
    else clips++
    if (b.isDraft) drafts++
    if (b.isTemplate) templates++
    totalUses += b.useCount || 0
    templateUses += b.templateUseCount || 0
    if (b.createdAt) {
      const d = dayOf(rcDayKey(b.createdAt))
      if (b.kind === 'artifact') d.artifacts++
      else d.clips++
      if (b.createdAt > updatedAt) updatedAt = b.createdAt
    }
    if (b.lastUsedAt) {
      if (b.useCount > 0) dayOf(rcDayKey(b.lastUsedAt)).used++
      if (b.lastUsedAt > updatedAt) updatedAt = b.lastUsedAt
    }
  }

  // 精选列表：高复用素材 + 最近作品 + 草稿/模板；总量 ≤120，避免把大素材库整包塞进镜像
  const byUpdated = (a: SnapshotReverseItem, b: SnapshotReverseItem) =>
    Math.max(b.lastUsedAt || 0, b.createdAt || 0) - Math.max(a.lastUsedAt || 0, a.createdAt || 0)
  const rankedClips = blocks.filter((b) => b.kind === 'clip')
    .sort((a, b) => (b.useCount - a.useCount) || byUpdated(a, b))
  const rankedArts = blocks.filter((b) => b.kind === 'artifact').sort(byUpdated)
  const draftsList = blocks.filter((b) => b.isDraft).sort(byUpdated)
  const templatesList = blocks.filter((b) => b.isTemplate)
    .sort((a, b) => ((b.templateUseCount || 0) - (a.templateUseCount || 0)) || (b.useCount - a.useCount) || byUpdated(a, b))
  const chosen: SnapshotReverseItem[] = []
  const seen = new Set<string>()
  const take = (arr: SnapshotReverseItem[], n: number) => {
    let added = 0
    for (const it of arr) {
      if (added >= n || chosen.length >= RC_ITEM_LIMIT) break
      if (seen.has(it.id)) continue
      seen.add(it.id); chosen.push(it); added++
    }
  }
  take(rankedClips, 55)
  take(rankedArts, 45)
  take(templatesList, 15)
  take(draftsList, 15)

  const daily = Array.from(dayMap.values()).sort((a, b) => a.date.localeCompare(b.date))
  return {
    available: true,
    clips, artifacts, drafts, templates, totalUses, templateUses, updatedAt,
    daily, items: chosen,
  }
}