// 整理台 · D→A 落位草案（纯逻辑，不 import obsidian，可单测）。
// ------------------------------------------------------------------
// 输入：A 区分类参考 + D待审查中转 的待审条目（frontmatter 已有 建议归属 / 判定依据 /
// 来源文件 / 审查状态 / 标题）。输出：每条的目标文件夹、编号文件名草案、冲突/阻断原因。
// 不写盘：真正移动由组件层在用户二次确认后调用 vault.rename，并记录可撤销日志。

import {
  CLASSIFICATION_A_ROOT,
  parseNumberPrefix,
  resolveSuggestion,
  stripNumberPrefix,
  type ClassificationReference,
  type SuggestionStatus,
} from './classification.ts'

export const DEFAULT_A_ROOT = CLASSIFICATION_A_ROOT
export const DEFAULT_D_ROOT = 'D待审查中转'

/** 不自动送入 A 的 D 区子目录（来自 D 区说明与长期工作流约定）。 */
export const PLACEMENT_BLOCKED_ZONES = [
  '待人工判定',
  '架空创作（不进A）',
  '架空创作(不进A)',
  'AI生成文档',
]

export interface PlacementSource {
  /** 当前完整路径（D 区内） */
  path: string
  basename: string
  title?: string
  suggested?: string
  rationale?: string
  sourceFile?: string
  review?: string
  words?: number
}

export interface PlacementItem {
  path: string
  basename: string
  title: string
  suggested: string
  rationale: string
  sourceFile: string
  review: string
  words: number
  /** 建议归属解析状态：existing / new / empty */
  status: SuggestionStatus
  resolutionMessage: string
  /** 相对 A 根的目标文件夹 */
  targetRel: string
  /** 相对 vault 的目标文件夹全路径 */
  targetFolder: string
  /** 草案文件名（含 .md） */
  draftName: string
  /** 相对 A 根的草案文件路径 */
  draftRel: string
  /** 相对 vault 的完整草案路径 */
  draftPath: string
  /** 是否需要新建文件夹（status=new） */
  createsFolder: boolean
  /** 是否处于不自动落位的禁区/说明文件 */
  blocked: boolean
  blockedReason: string
  /** 冲突原因（目标已存在 / 同批次重名） */
  conflict: string
  /** 是否可勾选落位 */
  selectable: boolean
  /** 使用的编号（若目标文件夹带编号） */
  number?: string
}

function norm(raw: string): string {
  return String(raw ?? '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '')
    .replace(/\/{2,}/g, '/')
}

export function isExcludedPlacementPath(path: string, dRoot = DEFAULT_D_ROOT): { blocked: boolean; reason: string } {
  const root = norm(dRoot) || DEFAULT_D_ROOT
  const rel = norm(path).startsWith(root + '/') ? norm(path).slice(root.length + 1) : norm(path)
  const segs = rel.split('/').filter(Boolean)
  const base = segs[segs.length - 1] || ''
  for (const zone of PLACEMENT_BLOCKED_ZONES) {
    if (segs.includes(zone)) return { blocked: true, reason: `「${zone}」不自动送入 A 区` }
  }
  if (base.startsWith('_')) {
    return { blocked: true, reason: '下划线开头的说明 / 清单文件不落位' }
  }
  return { blocked: false, reason: '' }
}

function directChildrenOf(ref: Pick<ClassificationReference, 'folderPaths' | 'filePaths'>, folderRel: string): string[] {
  const prefix = folderRel ? folderRel + '/' : ''
  const out: string[] = []
  for (const p of [...ref.folderPaths, ...ref.filePaths]) {
    if (!p.startsWith(prefix)) continue
    const rest = p.slice(prefix.length)
    if (rest && !rest.includes('/')) out.push(rest)
  }
  return out
}

/** 目标文件夹带编号时，找下一个可用二级号；不带编号返回 undefined。 */
function nextNumberFor(
  ref: Pick<ClassificationReference, 'folderPaths' | 'filePaths'>,
  targetRel: string,
): { folderNumber?: string; nextNumber?: string } {
  const folderName = targetRel.split('/').pop() || ''
  const folderNumber = parseNumberPrefix(folderName)
  if (!folderNumber) return {}
  const siblings = directChildrenOf(ref, targetRel)
  let max = 0
  for (const name of siblings) {
    const n = parseNumberPrefix(name)
    if (!n || !n.startsWith(folderNumber + '.')) continue
    const tail = n.slice(folderNumber.length + 1)
    if (/^\d+$/.test(tail)) max = Math.max(max, Number(tail))
  }
  return { folderNumber, nextNumber: `${folderNumber}.${max + 1}` }
}

function makeDraftName(
  basename: string,
  title: string,
  folderNumber: string | undefined,
  nextNumber: string | undefined,
): string {
  const base = basename.replace(/\.md$/i, '').trim()
  const cleanTitle = stripNumberPrefix(title || base)
  if (!folderNumber || !nextNumber) {
    return `${cleanTitle || base}.md`
  }
  const existingPrefix = parseNumberPrefix(base)
  if (existingPrefix && (existingPrefix === folderNumber || existingPrefix.startsWith(folderNumber + '.'))) {
    return `${base}.md`
  }
  // 沿用原有末尾的等级/字数/状态等括号后缀，不伪造不存在的习惯后缀
  return `${nextNumber}${cleanTitle || base}.md`
}

export function buildPlacementItem(
  ref: ClassificationReference,
  src: PlacementSource,
  dRoot = DEFAULT_D_ROOT,
): PlacementItem {
  const resolution = resolveSuggestion(ref, src.suggested)
  const zone = isExcludedPlacementPath(src.path, dRoot)
  const words = Math.max(0, Number(src.words) || 0)
  const title = String(src.title || src.basename || '').trim()
  const base = src.basename.replace(/\.md$/i, '')
  const targetRel = resolution.targetRel
  const { folderNumber, nextNumber } = nextNumberFor(ref, targetRel)
  const draftName = targetRel || resolution.status !== 'empty'
    ? makeDraftName(src.basename, title || base, folderNumber, nextNumber)
    : ''
  const draftRel = targetRel ? `${targetRel}/${draftName}` : draftName
  const draftPath = draftRel ? `${ref.root}/${draftRel}` : ''

  let conflict = ''
  if (resolution.status !== 'empty' && draftRel) {
    if (ref.filePaths.includes(draftRel)) {
      conflict = `目标已存在同名文件：${draftPath}`
    } else if (ref.folderPaths.includes(draftRel)) {
      conflict = `目标路径与已有文件夹同名：${draftPath}`
    }
  }
  let blockedReason = ''
  if (zone.blocked) blockedReason = zone.reason
  else if (resolution.status === 'empty') blockedReason = resolution.message
  const blocked = !!blockedReason
  const selectable = !blocked && !conflict && resolution.status !== 'empty'

  return {
    path: src.path,
    basename: base,
    title: title || base,
    suggested: String(src.suggested || '').trim(),
    rationale: String(src.rationale || '').trim(),
    sourceFile: String(src.sourceFile || '').trim(),
    review: String(src.review || '').trim() || '待审查',
    words,
    status: resolution.status,
    resolutionMessage: resolution.message,
    targetRel,
    targetFolder: resolution.targetFolder,
    draftName,
    draftRel,
    draftPath,
    createsFolder: resolution.status === 'new',
    blocked,
    blockedReason,
    conflict,
    selectable,
    number: nextNumber || folderNumber,
  }
}

/** 批量构建，并拦截「同批次多条草案撞到同一路径」的重名/重号冲突。 */
export function buildPlacementItems(
  ref: ClassificationReference,
  sources: PlacementSource[],
  dRoot = DEFAULT_D_ROOT,
): PlacementItem[] {
  const items = sources.map((s) => buildPlacementItem(ref, s, dRoot))
  const byDraft = new Map<string, PlacementItem[]>()
  for (const it of items) {
    if (it.blocked || it.conflict || !it.draftPath) continue
    const arr = byDraft.get(it.draftPath) || []
    arr.push(it)
    byDraft.set(it.draftPath, arr)
  }
  for (const [draftPath, arr] of byDraft) {
    if (arr.length <= 1) continue
    for (const it of arr) {
      it.conflict = `同批次有 ${arr.length} 条落到同一路径（${draftPath}），先处理重名 / 重号`
      it.selectable = false
    }
  }
  return items
}

export interface PlacementSummary {
  total: number
  existing: number
  neu: number
  empty: number
  blocked: number
  conflict: number
  selectable: number
}

export function summarizePlacement(items: PlacementItem[]): PlacementSummary {
  const s: PlacementSummary = { total: items.length, existing: 0, neu: 0, empty: 0, blocked: 0, conflict: 0, selectable: 0 }
  for (const it of items) {
    if (it.status === 'existing') s.existing += 1
    else if (it.status === 'new') s.neu += 1
    else s.empty += 1
    if (it.blocked) s.blocked += 1
    if (it.conflict) s.conflict += 1
    if (it.selectable) s.selectable += 1
  }
  return s
}

export interface PlacementMove {
  from: string
  to: string
  item: PlacementItem
}

export function buildMovePlan(items: PlacementItem[], selectedPaths: Iterable<string>): PlacementMove[] {
  const selected = new Set(selectedPaths)
  const out: PlacementMove[] = []
  for (const it of items) {
    if (!selected.has(it.path)) continue
    if (!it.selectable || !it.draftPath) continue
    out.push({ from: it.path, to: it.draftPath, item: it })
  }
  return out
}
