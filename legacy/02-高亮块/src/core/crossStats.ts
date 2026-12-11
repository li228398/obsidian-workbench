/**
 * 跨插件只读门面（P0，2026-12-05）
 * ------------------------------------------------------------------
 * 背景：别的插件（如 01「更好的仓库」）要显示「待消化 / 今日复习 / 未解问题」，
 * 原先只能拿 `plugin.blocks` 自己再抄一遍规则、甚至直接读 analytics-data.json。
 * 抄的规则一旦和内部实现漂移，外面不会报错，只会静默算错。
 *
 * 这里把三件事一次说清：
 *  1. 待消化：走 `inboxService.resolveCardStatus`（含主题名兜底），不重复实现；
 *  2. 未解问题：走 `effectiveSolveState`（考虑答案数与 dead 标记）；
 *  3. 今日复习：走 `effectiveNextReview`，边界取「今天 24:00」，即今天到期与已逾期都算。
 *
 * 约定：**只读**。外部插件不得通过本模块写任何数据。
 */
import type { CardStatus } from '../types'
import { countBlocksByStatus, normalizeInboxTs, resolveCardStatus } from './inboxService'
import { effectiveNextReview } from '../components/MemoryEcoView/types'
import { effectiveSolveState } from '../components/field-manor/questions'
import { getAnalyticsData } from './memory/analyticsStorage'

export interface CrossStats {
  installed: true
  /** 内存里的块总数（扫描未完成时可能小于磁盘） */
  blocksTotal: number
  /** 待消化：cardStatus=inbox 或老库主题名兜底 */
  inbox: number
  /** 今日复习（今天到期 + 已逾期）；null = 复习数据尚未就绪，**不是 0** */
  dueReview: number | null
  /** 未解问题：isQuestion 且 effectiveSolveState === 'open' */
  openQuestions: number
  /** 四类卡片状态分布（inbox / digested / evergreen / archived） */
  byStatus: Record<CardStatus, number>
  /** 最近 7 天每天新增摘录数，旧→今天；用于 01 本周脉络的「高亮摘录」脚注 */
  excerpts7d: number[]
}

/** 今天 24:00 的时间戳（本地时区）。 */
function endOfToday(now: number): number {
  const d = new Date(now)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime()
}

/**
 * 计算跨插件读数。
 * 传 `unknown` 而非插件类，避免 core 反向依赖 main，也方便单测直接喂假对象。
 */
export function computeCrossStats(plugin: unknown, now: number = Date.now()): CrossStats {
  const p = plugin as { blocks?: unknown[] } | null
  const blocks: any[] = Array.isArray(p?.blocks) ? (p!.blocks as any[]) : []

  // ① 待消化 + 状态分布
  const inbox = blocks.filter((b) => resolveCardStatus(b) === 'inbox').length
  const byStatus = countBlocksByStatus(blocks)

  // ② 未解问题：答案数按 parentBlock 反查，避免把「标了 answered 但没答案」算成已解
  const answerCount = new Map<string, number>()
  for (const b of blocks) {
    const parent = b?.parentBlock
    if (typeof parent === 'string' && parent) answerCount.set(parent, (answerCount.get(parent) ?? 0) + 1)
  }
  let openQuestions = 0
  for (const b of blocks) {
    if (!b?.isQuestion) continue
    if (effectiveSolveState(b, answerCount.get(b.id) ?? 0) === 'open') openQuestions++
  }

  // ③ 今日复习：只有真正有复习记录的块才参与；一条 meta 都没有 = 数据未就绪 → null
  const meta = ((getAnalyticsData() as any)?.memoryMeta ?? {}) as Record<string, any>
  const metaIds = Object.keys(meta)
  let dueReview: number | null = null
  if (metaIds.length > 0) {
    const limit = endOfToday(now)
    let due = 0
    for (const b of blocks) {
      const m = meta[b?.id]
      if (!m || typeof m !== 'object') continue
      // 永冻层 / 困难卡暂缓：明确不参与今日复习
      if (m.frozenLevel === 'bottom' || m.frozenLevel === 'leech-suspended') continue
      const next = effectiveNextReview(m, typeof b?.createdAt === 'number' ? b.createdAt : 0)
      if (next > 0 && next <= limit) due++
    }
    dueReview = due
  }

  // ④ 近 7 天摘录：按块的 createdAt 落在哪一天；和「时光档案」同源，不需要另建存储
  const excerpts7d = new Array<number>(7).fill(0)
  const today0 = new Date(now)
  const startOfToday = new Date(today0.getFullYear(), today0.getMonth(), today0.getDate()).getTime()
  const DAY = 24 * 60 * 60 * 1000
  for (const b of blocks) {
    const ts = normalizeInboxTs(b?.createdAt)
    if (!ts) continue
    const idx = Math.floor((ts - (startOfToday - 6 * DAY)) / DAY)
    if (idx >= 0 && idx < 7) excerpts7d[idx]++
  }

  return { installed: true, blocksTotal: blocks.length, inbox, dueReview, openQuestions, byStatus, excerpts7d }
}

export type CrossViewKind = 'inbox' | 'review' | 'questions'
