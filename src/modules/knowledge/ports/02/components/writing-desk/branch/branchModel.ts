/**
 * 写作台 · 稿件分支纯逻辑（零 Obsidian 依赖，可单测）
 * 豆包工作 · 2026-12-24
 */
import { countTextWords, stripFrontmatter } from '../../../../../../../core/util/word-count.ts'
import type {
  BranchDiffSummary,
  BranchRecord,
  BranchScope,
  BranchStatus,
  BranchVersion,
  DiffOp,
  FileDiff,
} from './types.ts'

export const BRANCH_DIR = '_分支'
/** 正稿保管文件（藏在 _分支 内，不出现在分支列表） */
export const MAIN_BACKUP_FILE = '_正稿.json'

export function branchDirOf(folderPath: string): string {
  return `${folderPath.replace(/\/+$/, '')}/${BRANCH_DIR}`
}

export function branchFileOf(folderPath: string, name: string): string {
  return `${branchDirOf(folderPath)}/${sanitizeBranchName(name)}.json`
}

export function sanitizeBranchName(raw: string): string {
  const cleaned = String(raw ?? '')
    .replace(/[\\/:*?"<>|#^[\]]/g, '_')
    .replace(/\s+/g, ' ')
    .replace(/^[_.\s]+/, '')
    .trim()
    .slice(0, 40)
  return cleaned || '未命名分支'
}

/** 在已有分支名里找不冲突的名字：重名自动加 -2 / -3 */
export function uniqueBranchName(desired: string, existing: string[]): string {
  const base = sanitizeBranchName(desired)
  const taken = new Set(existing.map((n) => sanitizeBranchName(n)))
  if (!taken.has(base)) return base
  for (let i = 2; i < 200; i++) {
    const cand = `${base}-${i}`
    if (!taken.has(cand)) return cand
  }
  return `${base}-${Date.now().toString(36)}`
}

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

/** 备份分支 / 版本点用的短时间戳：MMDD-HHmm-ss */
export function shortStamp(d = new Date()): string {
  return `${pad2(d.getMonth() + 1)}${pad2(d.getDate())}-${pad2(d.getHours())}${pad2(d.getMinutes())}${pad2(d.getSeconds())}`
}

export function backupBranchName(prefix: string, existing: string[], d = new Date()): string {
  return uniqueBranchName(`${prefix}-${shortStamp(d)}`, existing)
}

export function contentWords(text: string): number {
  try {
    return countTextWords(stripFrontmatter(text ?? ''))
  } catch {
    return (text ?? '').length
  }
}

export function filesWords(files: Record<string, string>): number {
  let total = 0
  for (const text of Object.values(files)) total += contentWords(text)
  return total
}

export interface MakeBranchInput {
  id: string
  scope: BranchScope
  name: string
  note: string
  files: Record<string, string>
  targetFile?: string
  baseBranch?: string
  now?: string
}

export function makeBranchRecord(input: MakeBranchInput): BranchRecord {
  const now = input.now ?? new Date().toISOString()
  return {
    version: 1,
    id: input.id,
    scope: input.scope,
    name: sanitizeBranchName(input.name),
    note: String(input.note ?? '').trim(),
    status: 'active',
    base: { branch: input.baseBranch ?? '正稿', milestone: null },
    createdAt: now,
    updatedAt: now,
    targetFile: input.scope === 'chapter' ? input.targetFile : undefined,
    files: { ...input.files },
    versions: [],
  }
}

export function makeVersion(input: { id: string; label: string; files: Record<string, string>; now?: string }): BranchVersion {
  return {
    id: input.id,
    label: String(input.label ?? '').trim() || '未命名版本',
    createdAt: input.now ?? new Date().toISOString(),
    files: { ...input.files },
    words: filesWords(input.files),
  }
}

export function appendVersion(record: BranchRecord, version: BranchVersion, now?: string): BranchRecord {
  return { ...record, versions: [...(record.versions ?? []), version], updatedAt: now ?? new Date().toISOString() }
}

export function setBranchStatus(
  record: BranchRecord,
  status: BranchStatus,
  opts?: { wasteReason?: string; now?: string },
): BranchRecord {
  const now = opts?.now ?? new Date().toISOString()
  const next: BranchRecord = { ...record, status, updatedAt: now }
  if (status === 'waste') next.wasteReason = String(opts?.wasteReason ?? '').trim()
  else delete next.wasteReason
  return next
}

export function renameBranchRecord(record: BranchRecord, name: string, now?: string): BranchRecord {
  return { ...record, name: sanitizeBranchName(name), updatedAt: now ?? new Date().toISOString() }
}

export function setBranchNote(record: BranchRecord, note: string, now?: string): BranchRecord {
  return { ...record, note: String(note ?? '').trim(), updatedAt: now ?? new Date().toISOString() }
}

/** 恢复某个版本点到分支工作态（只改分支记录；是否物化由调用方决定） */
export function restoreVersionInto(record: BranchRecord, versionId: string, now?: string): BranchRecord | null {
  const v = (record.versions ?? []).find((x) => x.id === versionId)
  if (!v) return null
  return { ...record, files: { ...v.files }, updatedAt: now ?? new Date().toISOString() }
}

export interface GroupedBranches {
  active: BranchRecord[]
  adopted: BranchRecord[]
  archived: BranchRecord[]
  waste: BranchRecord[]
}

function byRecent(a: BranchRecord, b: BranchRecord): number {
  return (b.lastUsedAt ?? b.updatedAt ?? '').localeCompare(a.lastUsedAt ?? a.updatedAt ?? '')
}

/** 按状态分组；组内按最近使用 / 更新时间倒序 */
export function groupBranches(records: BranchRecord[]): GroupedBranches {
  const out: GroupedBranches = { active: [], adopted: [], archived: [], waste: [] }
  for (const r of records) (out[r.status] ?? out.active).push(r)
  for (const k of Object.keys(out) as BranchStatus[]) out[k].sort(byRecent)
  return out
}

export function activeRecords(records: BranchRecord[]): BranchRecord[] {
  return records.filter((r) => r.status === 'active').sort(byRecent)
}

/** 解析分支 JSON；字段不合法返回 null（不抛） */
export function parseBranchRecord(raw: string): BranchRecord | null {
  let obj: any
  try { obj = JSON.parse(raw) } catch { return null }
  if (!obj || typeof obj !== 'object') return null
  if (obj.version !== 1) return null
  if (typeof obj.name !== 'string' || typeof obj.id !== 'string') return null
  if (obj.scope !== 'project' && obj.scope !== 'chapter') return null
  if (obj.scope === 'chapter' && typeof obj.targetFile !== 'string') return null
  if (!obj.files || typeof obj.files !== 'object') return null
  const files: Record<string, string> = {}
  for (const [k, v] of Object.entries(obj.files)) if (typeof v === 'string') files[k] = v
  const status: BranchStatus = ['active', 'adopted', 'archived', 'waste'].includes(obj.status) ? obj.status : 'active'
  const versions: BranchVersion[] = Array.isArray(obj.versions)
    ? obj.versions.filter((v: any) => v && typeof v.id === 'string' && v.files && typeof v.files === 'object').map((v: any) => ({
        id: v.id,
        label: typeof v.label === 'string' ? v.label : '',
        createdAt: typeof v.createdAt === 'string' ? v.createdAt : '',
        files: Object.fromEntries(Object.entries(v.files).filter(([, t]) => typeof t === 'string')) as Record<string, string>,
        words: typeof v.words === 'number' ? v.words : filesWords(v.files),
      }))
    : []
  return {
    version: 1,
    id: obj.id,
    scope: obj.scope,
    name: sanitizeBranchName(obj.name),
    note: typeof obj.note === 'string' ? obj.note : '',
    status,
    wasteReason: typeof obj.wasteReason === 'string' ? obj.wasteReason : undefined,
    base: obj.base && typeof obj.base === 'object' ? { branch: String(obj.base.branch ?? '正稿'), milestone: null } : { branch: '正稿', milestone: null },
    createdAt: typeof obj.createdAt === 'string' ? obj.createdAt : '',
    updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : '',
    lastUsedAt: typeof obj.lastUsedAt === 'string' ? obj.lastUsedAt : undefined,
    targetFile: typeof obj.targetFile === 'string' ? obj.targetFile : undefined,
    files,
    versions,
  }
}

export function serializeBranch(record: BranchRecord): string {
  return JSON.stringify(record, null, 2)
}

/** 按行 LCS 的极简 diff；超大文本退化为「去公共前后缀 + 中段整块删/加」 */
export function lineDiff(baseText: string, branchText: string, maxLines = 4000): DiffOp[] {
  const a = (baseText ?? '').replace(/\r\n/g, '\n').split('\n')
  const b = (branchText ?? '').replace(/\r\n/g, '\n').split('\n')
  let pre = 0
  while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre++
  let suf = 0
  while (suf < a.length - pre && suf < b.length - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf++
  const am = a.slice(pre, a.length - suf)
  const bm = b.slice(pre, b.length - suf)
  const head: DiffOp[] = a.slice(0, pre).map((text) => ({ type: 'same' as const, text }))
  const tail: DiffOp[] = a.slice(a.length - suf).map((text) => ({ type: 'same' as const, text }))
  const middle: DiffOp[] = []
  if (am.length * bm.length > maxLines * maxLines) {
    for (const text of am) middle.push({ type: 'del', text })
    for (const text of bm) middle.push({ type: 'add', text })
    return [...head, ...middle, ...tail]
  }
  const n = am.length
  const m = bm.length
  const dp: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1))
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = am[i] === bm[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1])
    }
  }
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (am[i] === bm[j]) { middle.push({ type: 'same', text: am[i] }); i++; j++ }
    else if (dp[i + 1][j] >= dp[i][j + 1]) { middle.push({ type: 'del', text: am[i] }); i++ }
    else { middle.push({ type: 'add', text: bm[j] }); j++ }
  }
  while (i < n) middle.push({ type: 'del', text: am[i++] })
  while (j < m) middle.push({ type: 'add', text: bm[j++] })
  return [...head, ...middle, ...tail]
}

export function countOpChanges(ops: DiffOp[]): { added: number; removed: number } {
  let added = 0
  let removed = 0
  for (const op of ops) {
    if (op.type === 'add') added++
    else if (op.type === 'del') removed++
  }
  return { added, removed }
}

/** 章节排序：_项目.md 在前，其余保持给定顺序（main 优先，再补 branch 独有） */
export function orderBodyFiles(mainFiles: Record<string, string>, branchFiles: Record<string, string>): string[] {
  const ordered: string[] = []
  const push = (f: string) => { if (!ordered.includes(f)) ordered.push(f) }
  if ('_项目.md' in mainFiles || '_项目.md' in branchFiles) push('_项目.md')
  for (const f of Object.keys(mainFiles)) if (f !== '_项目.md') push(f)
  for (const f of Object.keys(branchFiles)) if (f !== '_项目.md') push(f)
  return ordered
}

/** 对比分支与正稿：按文件汇总增删行 / 字数变化（_项目.md 也列出，但「逐章采用」不勾它） */
export function summarizeDiff(mainFiles: Record<string, string>, branchFiles: Record<string, string>): BranchDiffSummary {
  const files: FileDiff[] = []
  for (const file of orderBodyFiles(mainFiles, branchFiles)) {
    const inMain = file in mainFiles
    const inBranch = file in branchFiles
    const baseText = inMain ? mainFiles[file] : ''
    const branchText = inBranch ? branchFiles[file] : ''
    const baseWords = inMain ? contentWords(baseText) : 0
    const branchWords = inBranch ? contentWords(branchText) : 0
    if (inMain && inBranch && baseText === branchText) {
      files.push({ file, kind: 'same', addedLines: 0, removedLines: 0, baseWords, branchWords })
      continue
    }
    const ops = lineDiff(baseText, branchText)
    const { added, removed } = countOpChanges(ops)
    files.push({
      file,
      kind: inMain && inBranch ? 'changed' : inBranch ? 'added' : 'removed',
      addedLines: added,
      removedLines: removed,
      baseWords,
      branchWords,
    })
  }
  const changedFiles = files.filter((f) => f.kind !== 'same')
  return {
    files,
    changed: changedFiles.length,
    addedLines: changedFiles.reduce((s, f) => s + f.addedLines, 0),
    removedLines: changedFiles.reduce((s, f) => s + f.removedLines, 0),
    baseWords: files.reduce((s, f) => s + f.baseWords, 0),
    branchWords: files.reduce((s, f) => s + f.branchWords, 0),
    wordDelta: files.reduce((s, f) => s + (f.branchWords - f.baseWords), 0),
  }
}

export function formatShortTime(iso: string): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return `${d.getMonth() + 1}/${d.getDate()} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}