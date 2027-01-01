// 豆包工作 · V5.2 交付体检增强（零 Obsidian 依赖）：占位符 / 重复标题 / 脚注编号连续性 / 字数偏离目标
import type { DeliverIssue } from './stages-model'

export interface DeliverPlusChapter {
  index: number
  title: string
  status: string
  body: string
  targetWords?: number | null
  words: number
}

const PLACEHOLDER_RE = /(?:TODO|FIXME|待补|待写|待填|占位|此处展开)/i

export function findPlaceholders(body: string): Array<{ line: number; text: string }> {
  const out: Array<{ line: number; text: string }> = []
  const lines = String(body ?? '').replace(/\r\n/g, '\n').split('\n')
  lines.forEach((line, i) => {
    if (PLACEHOLDER_RE.test(line)) out.push({ line: i + 1, text: line.trim().slice(0, 60) })
  })
  return out
}

export function findDuplicateHeadings(body: string): string[] {
  const seen = new Map<string, number>()
  const lines = String(body ?? '').replace(/\r\n/g, '\n').split('\n')
  let inCode = false
  for (const line of lines) {
    if (/^```/.test(line.trim())) { inCode = !inCode; continue }
    if (inCode) continue
    const m = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line)
    if (!m) continue
    const title = m[2].trim()
    if (!title) continue
    seen.set(title, (seen.get(title) ?? 0) + 1)
  }
  return [...seen.entries()].filter(([, n]) => n > 1).map(([t]) => t)
}

function collectNumbers(text: string): number[] {
  const out: number[] = []
  const re = /\[\^?(\d+)\](?!\()/g
  let m: RegExpExecArray | null
  while ((m = re.exec(text)) !== null) out.push(Number(m[1]))
  return out
}

/**
 * 脚注编号连续性（2027-01-01 统一引用口径，豆包工作）：
 *   · 新文档：原生脚注 `[^n]` 上标 + 文末 `[^n]: …` 定义，角标必须都有定义、定义必须都在正文出现；
 *   · 旧文档：`[n]` 标记 + `## 引用来源` 的 `[n]` / `- [n]` 条目，沿用旧校验；
 *   · 编号连续（从 1 起、不跳号），自然引用挂的同号角标一并计入。
 * 返回问题说明；连续且一致返回 null。
 */
export function checkFootnoteContinuity(body: string): string | null {
  const text = String(body ?? '').replace(/\r\n?/g, '\n')
  const lines = text.split('\n')
  let inCode = false
  const nativeDefs: number[] = []
  const legacyEntries: number[] = []
  const nativeMarks: number[] = []
  const legacyMarks: number[] = []
  let inLegacy = false
  for (const rawLine of lines) {
    const t = rawLine.trim()
    if (/^(```|~~~)/.test(t)) { inCode = !inCode; continue }
    if (inCode) continue
    const nd = /^\[\^(\d+)\]:\s*(.+)$/.exec(t)
    if (nd) { nativeDefs.push(Number(nd[1])); continue }
    if (/^##\s+引用来源\s*$/.test(t)) { inLegacy = true; continue }
    if (inLegacy) {
      if (/^#{1,6}\s/.test(t)) { inLegacy = false; continue }
      const le = /^[-*]?\s*\[(\d+)\]\s+(.+)$/.exec(t)
      if (le) legacyEntries.push(Number(le[1]))
      continue
    }
    for (const mk of rawLine.matchAll(/\[\^(\d+)\](?!:)/g)) nativeMarks.push(Number(mk[1]))
    for (const mk of rawLine.matchAll(/\[(\d{1,3})\](?!\()/g)) legacyMarks.push(Number(mk[1]))
  }

  const allEntries = [...nativeDefs, ...legacyEntries]
  const allMarks = [...nativeMarks, ...legacyMarks]
  const uniqMarks = [...new Set(allMarks)].sort((a, b) => a - b)
  const uniqNative = [...new Set(nativeMarks)].sort((a, b) => a - b)
  const uniqLegacy = [...new Set(legacyMarks)].sort((a, b) => a - b)
  if (uniqMarks.length === 0 && allEntries.length === 0) return null

  const maxMark = uniqMarks.length ? uniqMarks[uniqMarks.length - 1] : 0
  for (let n = 1; n <= maxMark; n++) {
    if (!uniqMarks.includes(n)) {
      const label = nativeMarks.length && !legacyMarks.length ? `[^${n}]` : `[${n}]`
      return `正文脚注编号不连续（缺少 ${label}）`
    }
  }

  const missingNative = uniqNative.filter((n) => !nativeDefs.includes(n))
  if (missingNative.length) return `正文有 ${missingNative.length} 个上标角标（如 [^${missingNative[0]}]）在文末没有来源条目`
  if (uniqLegacy.length) {
    const missingLegacy = uniqLegacy.filter((n) => !legacyEntries.includes(n))
    if (legacyEntries.length > 0 && missingLegacy.length) return `正文有 ${missingLegacy.length} 个脚注标记（如 [${missingLegacy[0]}]）在「引用来源」里没有条目`
  }
  const extraDefs = nativeDefs.filter((n) => !nativeMarks.includes(n))
  if (extraDefs.length) return `文末有 ${extraDefs.length} 条原生脚注定义没在正文出现（如 [^${extraDefs[0]}]）`
  if (legacyEntries.length > 0) {
    const extra = legacyEntries.filter((n) => !legacyMarks.includes(n))
    if (extra.length) return `「引用来源」里有 ${extra.length} 条脚注没在正文出现（如 [${extra[0]}]）`
  }
  return null
}

export function buildDeliverExtras(chapters: DeliverPlusChapter[]): DeliverIssue[] {
  const issues: DeliverIssue[] = []
  for (const ch of chapters) {
    if (!ch.body || !ch.body.trim()) continue
    const base = { chapterIndex: ch.index, chapterTitle: ch.title || `第 ${ch.index + 1} 章` }
    const seenTitles = new Set<string>()
    for (const ph of findPlaceholders(ch.body)) {
      if (seenTitles.has(`ph:${ph.text}`)) continue
      seenTitles.add(`ph:${ph.text}`)
      issues.push({ ...base, kind: 'placeholder', detail: `未处理占位（第 ${ph.line} 行）：${ph.text}` })
    }
    for (const h of findDuplicateHeadings(ch.body)) {
      issues.push({ ...base, kind: 'dup-heading', detail: `章节内重复标题「${h}」` })
    }
    const fn = checkFootnoteContinuity(ch.body)
    if (fn) issues.push({ ...base, kind: 'footnote-seq', detail: fn })
    const target = ch.targetWords
    if (target && target > 0 && ch.status !== '定稿') {
      const ratio = ch.words / target
      if (ch.words > 0 && (ratio < 0.6 || ratio > 1.5)) {
        issues.push({
          ...base,
          kind: 'word-deviation',
          detail: `字数 ${ch.words} 严重偏离目标 ${target}（${Math.round(ratio * 100)}%）`,
        })
      }
    }
  }
  return issues
}