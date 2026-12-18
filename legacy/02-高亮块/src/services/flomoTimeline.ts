// Flomo × 闪念统一时间线读模型（Phase 1）
// 只读适配：不迁移、不改写 HighlightBlock 或 Memoria Markdown；按来源分发渲染。
import type { HighlightBlock } from '../types'
import type { MemoriaNote } from './memoriaStore'

export type FlomoSourceFilter = 'all' | 'memoria' | 'highlight'

export interface FlomoTimelineItem {
  key: string
  source: 'highlight' | 'memoria'
  timestamp: number
  createdAt: number
  updatedAt: number
  title: string
  content: string
  tags: string[]
  theme?: string
  isFavorite: boolean
  copiedCount: number
  wordCount: number
  block?: HighlightBlock
  note?: MemoriaNote
}

export interface MemoriaFilterState {
  selectedTag?: string | null
  selectedTheme?: string | null
  selectedRetrieval?: string
  selectedTimeFilter?: string
  selectedDate?: string
  searchText?: string
  options?: {
    hasNoTheme?: boolean
    hasNoTitle?: boolean
    hasNoTags?: boolean
    minWordCount?: number
    maxWordCount?: number | null
    recentlyEdited?: boolean
  }
  now?: number
}

/** 中文/英文混合字数（与 Memoria / 卡片统计保持轻量一致：CJK 逐字 + 拉丁词块）。 */
export function countTimelineWords(text: string): number {
  if (!text) return 0
  const plain = text.replace(/!\[\[([^\]]+)\]\]|!\[([^\]]*)\]\(([^)]+)\)/g, '$1$2$3').replace(/[#>*_`~\-[\]()]/g, '')
  const cjk = (plain.match(/[\u3400-\u9fff\uf900-\ufaff]/g) || []).length
  const latin = (plain.replace(/[\u3400-\u9fff\uf900-\ufaff]/g, ' ').match(/[A-Za-z0-9]+/g) || []).length
  return cjk + latin
}

function validTimestamp(ms: number): number {
  return Number.isFinite(ms) && ms > 0 ? ms : 0
}

/** Memoria 只有本地 date + HH:MM，无时区偏移；按本地时间解析，避免 new Date('YYYY-MM-DD') 被当 UTC。 */
export function parseMemoriaTimestamp(date: string, time: string): number {
  const dm = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(date || '')
  if (!dm) return 0
  const tm = /^(\d{1,2}):(\d{2})/.exec(time || '')
  const d = new Date(Number(dm[1]), Number(dm[2]) - 1, Number(dm[3]), tm ? Number(tm[1]) : 0, tm ? Number(tm[2]) : 0, 0, 0)
  return validTimestamp(d.getTime())
}

export function toHighlightTimelineItem(block: HighlightBlock): FlomoTimelineItem {
  const created = validTimestamp(block.createdAt)
  const updated = validTimestamp(block.updatedAt) || created
  return {
    key: `highlight:${block.id}`,
    source: 'highlight',
    timestamp: created || updated,
    createdAt: created || updated,
    updatedAt: updated,
    title: block.title || '',
    content: block.content || '',
    tags: Array.isArray(block.tags) ? block.tags : [],
    theme: block.theme || undefined,
    isFavorite: !!block.isFavorite,
    copiedCount: typeof block.copiedCount === 'number' ? block.copiedCount : 0,
    wordCount: countTimelineWords(block.content || ''),
    block,
  }
}

export function toMemoriaTimelineItem(note: MemoriaNote): FlomoTimelineItem {
  const ts = parseMemoriaTimestamp(note.date, note.time)
  return {
    key: `memoria:${note.path}:${note.startLine}`,
    source: 'memoria',
    timestamp: ts,
    createdAt: ts,
    updatedAt: ts,
    title: '',
    content: note.content || '',
    tags: Array.isArray(note.tags) ? note.tags : [],
    theme: undefined,
    isFavorite: false,
    copiedCount: 0,
    wordCount: countTimelineWords(note.content || ''),
    note,
  }
}

export function buildFlomoTimeline(blocks: HighlightBlock[], notes: MemoriaNote[]): FlomoTimelineItem[] {
  return [
    ...blocks.map(toHighlightTimelineItem),
    ...notes.map(toMemoriaTimelineItem),
  ]
}

/** 来源筛选在数据层显式表达：all=混排，memoria=仅原闪念，highlight=仅高亮块。 */
export function filterBySource<T extends { source: 'highlight' | 'memoria' }>(items: T[], source: FlomoSourceFilter): T[] {
  if (source === 'all') return items
  return items.filter((item) => item.source === source)
}

function matchesTag(noteTag: string, selectedTag: string): boolean {
  if (selectedTag.endsWith(':direct')) {
    const actual = selectedTag.slice(0, -7)
    return noteTag === actual
  }
  return noteTag === selectedTag || noteTag.startsWith(selectedTag + '/')
}

/** 对 Memoria 条目应用与 FlomoView 对齐的筛选（标签/主题/搜索/时间/日期/检索式/词数）。 */
export function filterMemoriaTimeline(items: FlomoTimelineItem[], filter: MemoriaFilterState): FlomoTimelineItem[] {
  let result = items.filter((item) => item.source === 'memoria')
  const options = filter.options || {}

  if (filter.selectedTag) {
    result = result.filter((item) => item.tags.some((t) => matchesTag(t, filter.selectedTag as string)))
  }
  // Memoria 没有 theme 字段：选了主题时没有匹配项，避免把无主题闪念错算进主题筛选。
  if (filter.selectedTheme) return []

  if (filter.selectedRetrieval === 'noTags' && itemTagsNonEmpty(result)) {
    result = result.filter((item) => item.tags.length === 0)
  } else if (filter.selectedRetrieval === 'noTheme') {
    // 闪念天然无主题，全部保留
  } else if (filter.selectedRetrieval === 'noTitle') {
    // 闪念没有独立标题栏，视为无标题，保留
  }

  if (filter.searchText && filter.searchText.trim()) {
    const q = filter.searchText.trim().toLowerCase()
    result = result.filter((item) =>
      item.content.toLowerCase().includes(q)
      || item.tags.some((t) => t.toLowerCase().includes(q)),
    )
  }

  if (options.hasNoTheme) {
    // 全部 Memoria 都没有主题，保留
  }
  if (options.hasNoTitle) {
    // 保留
  }
  if (options.hasNoTags) {
    result = result.filter((item) => item.tags.length === 0)
  }
  const minWords = options.minWordCount ?? 0
  if (minWords > 0) result = result.filter((item) => item.wordCount >= minWords)
  const maxWords = options.maxWordCount
  if (maxWords !== null && maxWords !== undefined && maxWords > 0) {
    result = result.filter((item) => item.wordCount <= maxWords)
  }
  if (options.recentlyEdited) {
    const now = filter.now ?? Date.now()
    const sevenDaysAgo = now - 7 * 24 * 60 * 60 * 1000
    result = result.filter((item) => item.updatedAt >= sevenDaysAgo)
  }

  if (filter.selectedDate) {
    result = result.filter((item) => item.note?.date === filter.selectedDate)
  } else if (filter.selectedTimeFilter && filter.selectedTimeFilter !== 'all') {
    const now = new Date(filter.now ?? Date.now())
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
    const day = now.getDay() === 0 ? 7 : now.getDay()
    const weekStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (day - 1)).getTime()
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).getTime()
    const yearStart = new Date(now.getFullYear(), 0, 1).getTime()
    switch (filter.selectedTimeFilter) {
      case 'today': result = result.filter((item) => item.timestamp >= today); break
      case 'week': result = result.filter((item) => item.timestamp >= weekStart); break
      case 'month': result = result.filter((item) => item.timestamp >= monthStart); break
      case 'year': result = result.filter((item) => item.timestamp >= yearStart); break
      case 'favorites': return [] // Memoria 暂无收藏字段：仅高亮块筛选
    }
  }
  return result
}

function itemTagsNonEmpty(items: FlomoTimelineItem[]): boolean {
  return items.length > 0
}

export type TimelineSortBy = 'createdAt' | 'updatedAt' | 'copiedCount' | 'wordCount' | 'themeGroup'

export function sortTimelineItems(items: FlomoTimelineItem[], sortBy: TimelineSortBy, order: 'asc' | 'desc' = 'desc'): FlomoTimelineItem[] {
  const dir = order === 'asc' ? 1 : -1
  return [...items].sort((a, b) => {
    let cmp = 0
    if (sortBy === 'updatedAt') cmp = a.updatedAt - b.updatedAt
    else if (sortBy === 'copiedCount') cmp = a.copiedCount - b.copiedCount || a.timestamp - b.timestamp
    else if (sortBy === 'wordCount') cmp = a.wordCount - b.wordCount || a.timestamp - b.timestamp
    else if (sortBy === 'themeGroup') cmp = (a.theme || '闪念').localeCompare(b.theme || '闪念') || a.timestamp - b.timestamp
    else cmp = a.createdAt - b.createdAt
    if (cmp !== 0) return cmp * dir
    // 同时间稳定排序：高亮块在前、Memoria 在后，再按 key 兜底。
    if (a.source !== b.source) return a.source === 'highlight' ? -1 : 1
    return a.key.localeCompare(b.key) * dir
  })
}

/** 动态流：保持高亮块重排顺序，Memoria 按时间插入到合适位置（不伪造行为数据）。 */
export function interleaveMemoriaByTime(blockItems: FlomoTimelineItem[], memoriaItems: FlomoTimelineItem[]): FlomoTimelineItem[] {
  if (memoriaItems.length === 0) return blockItems
  if (blockItems.length === 0) return sortTimelineItems(memoriaItems, 'createdAt', 'desc')
  const out = [...blockItems]
  for (const note of sortTimelineItems(memoriaItems, 'createdAt', 'desc')) {
    const idx = out.findIndex((item) => item.timestamp < note.timestamp)
    if (idx === -1) out.push(note)
    else out.splice(idx, 0, note)
  }
  return out
}

/** 按 createdAt/updatedAt 分组，保留 items 当前顺序；标签文案沿用 FlomoView 原分组口径。 */
export function groupTimelineItems(items: FlomoTimelineItem[], field: 'createdAt' | 'updatedAt', nowMs = Date.now()): Record<string, FlomoTimelineItem[]> {
  const now = new Date(nowMs)
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const yesterday = today - 86400000
  const day = now.getDay() === 0 ? 7 : now.getDay()
  const weekStart = today - (day - 1) * 86400000
  const lastWeekStart = weekStart - 7 * 86400000
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).getTime()
  const lastMonthStart = new Date(now.getFullYear(), now.getMonth() - 1, 1).getTime()
  const yearStart = new Date(now.getFullYear(), 0, 1).getTime()
  const groups: Record<string, FlomoTimelineItem[]> = {}
  for (const item of items) {
    const ts = field === 'updatedAt' ? item.updatedAt : item.createdAt
    let key: string
    if (ts >= today) key = '今天'
    else if (ts >= yesterday) key = '昨天'
    else if (ts >= weekStart) key = '本周'
    else if (ts >= lastWeekStart) key = '上周'
    else if (ts >= monthStart) key = '本月'
    else if (ts >= lastMonthStart) key = '上个月'
    else if (ts >= yearStart) key = '今年'
    else key = '更早'
    if (!groups[key]) groups[key] = []
    groups[key].push(item)
  }
  return groups
}