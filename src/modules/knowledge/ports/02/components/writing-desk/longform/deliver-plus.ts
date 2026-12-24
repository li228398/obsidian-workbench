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
  const re = /\[(\d+)\]/g
  let m: RegExpExecArray | null
  while ((m = re.exec(text)) !== null) out.push(Number(m[1]))
  return out
}

/**
 * 脚注编号连续性：正文 [n] 标记与文末「## 引用来源」里 - [n] 条目。
 * 返回问题说明；连续且一致返回 null。
 */
export function checkFootnoteContinuity(body: string): string | null {
  const text = String(body ?? '').replace(/\r\n/g, '\n')
  const secIdx = text.search(/^##\s+引用来源\s*$/m)
  const main = secIdx >= 0 ? text.slice(0, secIdx) : text
  const tail = secIdx >= 0 ? text.slice(secIdx) : ''
  const marks = collectNumbers(main.replace(/^\s*```[\s\S]*?```\s*$/gm, ''))
  const entries = collectNumbers(tail.split('\n').filter((l) => /^\s*[-*]\s*\[/.test(l)).join('\n'))
  const uniqMarks = [...new Set(marks)].sort((a, b) => a - b)
  if (uniqMarks.length === 0 && entries.length === 0) return null
  const gaps: number[] = []
  for (let i = 0; i < uniqMarks.length; i++) {
    if (uniqMarks[i] !== i + 1) { gaps.push(i + 1); break }
  }
  if (gaps.length) return `正文脚注编号不连续（缺少 [${gaps[0]}]）`
  const missing = uniqMarks.filter((n) => !entries.includes(n))
  if (entries.length > 0 && missing.length) return `正文有 ${missing.length} 个脚注标记（如 [${missing[0]}]）在「引用来源」里没有条目`
  if (entries.length > 0) {
    const extra = entries.filter((n) => !uniqMarks.includes(n))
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