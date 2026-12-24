// 豆包工作 · V5.2 项目修订时间线纯逻辑（按作品聚合各章版本与里程碑，零 Obsidian 依赖）
export interface TimelineVersionLite {
  ref: string
  timestamp: string
  message?: string
  words: number
  hasContent: boolean
  versionNo?: number
}

export interface TimelineChapterLite {
  index: number
  title: string
  path: string
  exists: boolean
}

export interface TimelineNode {
  key: string
  chapterIndex: number
  chapterTitle: string
  path: string
  ref: string
  timestamp: string
  date: string
  time: string
  message: string
  milestone: boolean
  words: number
  delta: number
  hasContent: boolean
  versionNo?: number
}

export interface TimelineDay {
  date: string
  touchChapters: number
  totalDelta: number
  nodes: TimelineNode[]
}

function dateOf(ts: string): string {
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(String(ts ?? ''))
  return m ? m[1] : '未知日期'
}

function timeOf(ts: string): string {
  const m = /T(\d{2}:\d{2})/.exec(String(ts ?? ''))
  if (m) return m[1]
  return String(ts ?? '').slice(11, 16) || ''
}

/**
 * 聚合时间线：同章版本升序计算相邻字数差（delta），里程碑=有手写标签；
 * 输出按日期倒序、同日内按时间倒序。
 */
export function buildTimeline(
  chapters: TimelineChapterLite[],
  histories: Record<number, TimelineVersionLite[]>
): TimelineDay[] {
  const nodes: TimelineNode[] = []
  for (const ch of chapters) {
    const list = [...(histories[ch.index] ?? [])].sort((a, b) => String(a.timestamp).localeCompare(String(b.timestamp)))
    let prevWords: number | null = null
    for (const v of list) {
      const w = Number.isFinite(v.words) ? Number(v.words) : 0
      const delta = prevWords === null ? w : w - prevWords
      prevWords = w
      const label = String(v.message ?? '').trim()
      nodes.push({
        key: `${ch.index}:${v.ref}`,
        chapterIndex: ch.index,
        chapterTitle: ch.title || `第 ${ch.index + 1} 章`,
        path: ch.path,
        ref: v.ref,
        timestamp: String(v.timestamp ?? ''),
        date: dateOf(v.timestamp),
        time: timeOf(v.timestamp),
        message: label,
        milestone: label.length > 0,
        words: w,
        delta,
        hasContent: v.hasContent,
        versionNo: typeof v.versionNo === 'number' ? v.versionNo : undefined,
      })
    }
  }
  const byDate = new Map<string, TimelineNode[]>()
  for (const n of nodes) {
    const arr = byDate.get(n.date) ?? []
    arr.push(n)
    byDate.set(n.date, arr)
  }
  const days: TimelineDay[] = []
  for (const [date, list] of byDate) {
    list.sort((a, b) => b.timestamp.localeCompare(a.timestamp) || a.chapterIndex - b.chapterIndex)
    const chaptersTouched = new Set(list.map((n) => n.chapterIndex))
    const totalDelta = list.reduce((s, n) => s + n.delta, 0)
    days.push({ date, touchChapters: chaptersTouched.size, totalDelta, nodes: list })
  }
  days.sort((a, b) => b.date.localeCompare(a.date))
  return days
}

/** 整作品回退计划：每章取该日期结束前（含当日）的最后一版。 */
export function buildDayRollbackPlan(
  chapters: TimelineChapterLite[],
  histories: Record<number, TimelineVersionLite[]>,
  date: string
): Array<{ chapterIndex: number; chapterTitle: string; path: string; ref: string; words: number; timestamp: string }> {
  const plan: Array<{ chapterIndex: number; chapterTitle: string; path: string; ref: string; words: number; timestamp: string }> = []
  for (const ch of chapters) {
    const list = [...(histories[ch.index] ?? [])]
      .filter((v) => dateOf(v.timestamp) <= date)
      .sort((a, b) => String(a.timestamp).localeCompare(String(b.timestamp)))
    const last = list[list.length - 1]
    if (!last) continue
    plan.push({
      chapterIndex: ch.index,
      chapterTitle: ch.title || `第 ${ch.index + 1} 章`,
      path: ch.path,
      ref: last.ref,
      words: last.words,
      timestamp: last.timestamp,
    })
  }
  return plan
}

export function formatDelta(delta: number): string {
  if (delta > 0) return `+${delta}`
  if (delta < 0) return String(delta)
  return '±0'
}

/** 导出文件名用的日期键（本地时间）。 */
export function exportDateKey(d = new Date()): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}${m}${day}`
}