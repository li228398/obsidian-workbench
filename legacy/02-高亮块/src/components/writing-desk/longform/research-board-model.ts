// 2026-12-25 · 长篇合集写作工作台（专题看板）纯逻辑：
// 证据使用矩阵、篇目依赖、任务摘要统一在这里算，组件只负责展示，方便单测守门。

export interface BoardChapterLike {
  index: number
  displayTitle: string
  linkTarget?: string
  status: string
  words: number
  /** 手稿树层级（0=顶层）；用于时间轴缩进展示。 */
  depth?: number
  plannedRefs: Array<{
    linkRaw: string
    target: string
    display: string
    fileTarget: string
  }>
}

export interface EvidenceRow {
  linkRaw: string
  display: string
  /** 证据源文件目标（用于在概念关系里点开原笔记） */
  target: string
  /** 计划使用这条证据的篇目标题 */
  planning: string[]
  /** 正文里已经落下的篇目标题 */
  landed: string[]
}

function basename(path: string): string {
  const clean = String(path ?? '').replace(/\\/g, '/').replace(/\.md$/i, '').trim()
  return clean.split('/').pop() ?? clean
}

/** 从正文里抽 [[目标#^id|别名]] 的链接目标（去掉 # 锚点）。 */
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

export function bodyLinksToTarget(body: string, target: string): boolean {
  const wantFull = String(target ?? '').replace(/\\/g, '/').replace(/\.md$/i, '').toLowerCase()
  if (!wantFull) return false
  const wantBase = basename(wantFull).toLowerCase()
  return bodyLinkTargets(body).some((t) => {
    const full = t.replace(/\\/g, '/').replace(/\.md$/i, '').toLowerCase()
    return full === wantFull || basename(full) === wantBase
  })
}

/** 汇总全专题的计划引用：被哪些篇目计划、是否已落进正文。 */
export function collectEvidence(chapters: BoardChapterLike[], bodies: Record<number, string>): EvidenceRow[] {
  const map = new Map<string, EvidenceRow>()
  for (const ch of chapters) {
    const body = bodies[ch.index] ?? ''
    const title = ch.displayTitle || ch.linkTarget || `第 ${ch.index + 1} 篇`
    for (const ref of ch.plannedRefs) {
      const key = ref.linkRaw
      let item = map.get(key)
      if (!item) {
        item = {
          linkRaw: key,
          display: ref.display || ref.fileTarget || ref.target,
          target: ref.fileTarget || ref.target || '',
          planning: [],
          landed: [],
        }
        map.set(key, item)
      }
      if (!item.planning.includes(title)) item.planning.push(title)
      const hit = bodyLinksToTarget(body, ref.fileTarget || ref.target)
      if (hit && !item.landed.includes(title)) item.landed.push(title)
    }
  }
  return [...map.values()].sort((a, b) => b.planning.length - a.planning.length)
}

export interface EvidenceMapStats {
  total: number
  landedAll: number
  pending: number
}

/** 概念关系精简版统计：只数「概念总数 / 全部落地 / 仍有待落」。 */
export function evidenceMapStats(rows: EvidenceRow[]): EvidenceMapStats {
  let landedAll = 0
  let pending = 0
  for (const r of rows) {
    if (r.planning.length > 0 && r.landed.length >= r.planning.length) landedAll += 1
    else pending += 1
  }
  return { total: rows.length, landedAll, pending }
}

/** 关系精简：把一条证据的计划/落地篇目合成可直接渲染的 chips（最多 limit 个，其余折叠计数）。 */
export function evidenceRelationChips(
  row: EvidenceRow,
  limit = 6,
): { chips: Array<{ title: string; landed: boolean }>; rest: number } {
  const landedSet = new Set(row.landed)
  const all = row.planning.map((title) => ({ title, landed: landedSet.has(title) }))
  if (limit <= 0 || all.length <= limit) return { chips: all, rest: 0 }
  return { chips: all.slice(0, limit), rest: all.length - limit }
}

export interface ChapterDepRow {
  ch: BoardChapterLike
  related: string[]
  bodyLen: number
}

/** 篇目依赖：正文里提到哪些其他篇目（按 wikilink 目标匹配，不误伤普通文字）。 */
export function buildChapterDeps(chapters: BoardChapterLike[], bodies: Record<number, string>): ChapterDepRow[] {
  return chapters.map((ch) => {
    const body = bodies[ch.index] ?? ''
    const related: string[] = []
    for (const other of chapters) {
      if (other.index === ch.index) continue
      const titles = [other.displayTitle, other.linkTarget || ''].filter(Boolean)
      if (!titles.length) continue
      const hit = titles.some((t) => bodyLinksToTarget(body, t))
      if (hit) related.push(other.displayTitle || other.linkTarget || `第 ${other.index + 1} 篇`)
    }
    return { ch, related, bodyLen: body.trim().length }
  })
}

/** 四个状态计数（待写 / 草稿 / 修订 / 定稿），未知状态归到草稿以外不丢。 */
export function countChapterStatuses(chapters: Array<{ status: string }>): Record<string, number> {
  const m: Record<string, number> = { 待写: 0, 草稿: 0, 修订: 0, 定稿: 0 }
  for (const ch of chapters) m[ch.status] = (m[ch.status] ?? 0) + 1
  return m
}