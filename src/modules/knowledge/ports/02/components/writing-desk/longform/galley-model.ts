// 豆包工作 · V5.1 写作台 Galley 连续写纯逻辑（范围计算 / 字数基线 / 会话记忆 / 哈希）
// 零 Obsidian 依赖，供 GalleyView 与单测共用。
import type { WritingStats } from '../../../types'
import type { ResolvedChapter } from './types.ts'
import { countTextWords } from '../../../utils/wordCountCore.ts'

export const GALLEY_MAX_SECTIONS = 20
export const GALLEY_MAX_CHARS = 100000
export const GALLEY_DEBOUNCE_MS = 700
export const GALLEY_MAX_WAIT_MS = 4000

export interface GalleyRange {
  /** 本次实际纳入连续流的章节下标（升序、去重、跳过非法/缺文件） */
  indices: number[]
  /** 被跳过的非法或缺失章节数 */
  skipped: number
  /** 超出 20 节或 10 万字符被截断的节数 */
  omitted: number
  /** 提示文案，空串表示无截断 */
  notice: string
}

/** 某章及其全部子孙节的扁平下标（手稿树子树）。 */
export function subtreeChapterIndices(chapters: ResolvedChapter[], index: number): number[] {
  if (index < 0 || index >= chapters.length) return []
  const rootDepth = chapters[index].depth
  const out: number[] = [index]
  for (let i = index + 1; i < chapters.length; i++) {
    if (chapters[i].depth <= rootDepth) break
    out.push(i)
  }
  return out
}

/**
 * 把用户选中的章节收拢成合法连续写范围：
 * - 只保留存在且可写回的章节；
 * - 一次最多 20 节、约 10 万字符（按传入字数表估算），超出即截断并给提示。
 */
export function resolveGalleyRange(
  chapters: ResolvedChapter[],
  wanted: number[],
  wordsByIndex: Record<number, number> = {}
): GalleyRange {
  const sorted = Array.from(new Set(wanted)).filter((i) => Number.isInteger(i)).sort((a, b) => a - b)
  const usable: number[] = []
  let skipped = 0
  for (const i of sorted) {
    const ch = chapters[i]
    if (!ch || !ch.valid || !ch.fileExists) { skipped++; continue }
    usable.push(i)
  }
  const indices: number[] = []
  let chars = 0
  let omitted = 0
  for (const i of usable) {
    const w = Math.max(0, wordsByIndex[i] ?? chapters[i].words ?? 0)
    if (indices.length >= GALLEY_MAX_SECTIONS || (indices.length > 0 && chars + w > GALLEY_MAX_CHARS)) {
      omitted++
      continue
    }
    indices.push(i)
    chars += w
  }
  const notice = omitted > 0
    ? `范围较大：本次只排入前 ${indices.length} 节（上限 ${GALLEY_MAX_SECTIONS} 节 / 约 ${Math.round(GALLEY_MAX_CHARS / 10000)} 万字），可缩小范围`
    : ''
  return { indices, skipped, omitted, notice }
}

export function wordsOfText(text: string): number {
  try { return countTextWords(text) } catch { return 0 }
}

/** 稳定内容哈希（FNV-1a 32 位，十六进制）；只用于判断磁盘内容是否被外部改动。 */
export function hashText(text: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(16).padStart(8, '0')
}

/** 本地时间 HH:mm，用于「已保存 HH:mm」。 */
export function formatClock(ts: number): string {
  const d = new Date(ts)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function localDateKey(ts: number): string {
  const d = new Date(ts)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

export type WritingStatsShape = Pick<WritingStats, 'goalDaily' | 'todayDate' | 'todayBaseline' | 'todayWritten' | 'history' | 'lastTotal'> & Partial<WritingStats>

function defaultWritingStats(): WritingStatsShape {
  return { goalDaily: 500, todayDate: '', todayBaseline: 0, todayWritten: 0, history: [], lastTotal: 0 }
}

/**
 * 按「本次净增字数」推进已有 writingStats（沿用 02 现有快照字段，不新建统计库）。
 * 跨日时把前一天 todayWritten 收进 history，并以「写前总字数」为今日基线。
 */
export function nextWritingStats(
  prev: WritingStatsShape | undefined,
  delta: number,
  totalWords: number,
  today: string
): WritingStatsShape {
  const base = { ...defaultWritingStats(), ...(prev ?? {}) }
  const history = [...(base.history ?? [])]
  const gained = Math.max(0, delta)
  if (base.todayDate !== today) {
    if (base.todayDate && base.todayWritten > 0) {
      const idx = history.findIndex((x) => x.date === base.todayDate)
      if (idx >= 0) history[idx] = { date: base.todayDate, written: base.todayWritten }
      else history.push({ date: base.todayDate, written: base.todayWritten })
    }
    return {
      ...base,
      history,
      todayDate: today,
      todayBaseline: Math.max(0, totalWords - gained),
      todayWritten: gained,
      lastTotal: totalWords,
    }
  }
  return {
    ...base,
    history,
    todayBaseline: base.todayWritten === 0 && gained > 0 ? Math.max(0, totalWords - gained) : base.todayBaseline,
    todayWritten: base.todayWritten + gained,
    lastTotal: totalWords,
  }
}

export function nextDocWritingStat(
  prev: { date: string; baseline: number; today: number } | undefined,
  newWords: number,
  delta: number,
  today: string
): { date: string; baseline: number; today: number } {
  const gained = Math.max(0, delta)
  if (!prev || prev.date !== today) {
    return { date: today, baseline: Math.max(0, newWords - gained), today: gained }
  }
  return { date: today, baseline: prev.baseline, today: prev.today + gained }
}

// ───────────────────────── 会话内记忆（不落盘） ─────────────────────────

export interface GalleySession {
  rangeIndices: number[] | null
  activeIndex: number
  scrollTop: number
  editIndex: number | null
}

const galleySessions = new Map<string, GalleySession>()

export function getGalleySession(folderPath: string): GalleySession | undefined {
  const hit = galleySessions.get(folderPath)
  return hit ? { ...hit, rangeIndices: hit.rangeIndices ? [...hit.rangeIndices] : null } : undefined
}

export function setGalleySession(folderPath: string, patch: Partial<GalleySession>): void {
  const prev = galleySessions.get(folderPath) ?? { rangeIndices: null, activeIndex: 0, scrollTop: 0, editIndex: null }
  galleySessions.set(folderPath, { ...prev, ...patch })
}