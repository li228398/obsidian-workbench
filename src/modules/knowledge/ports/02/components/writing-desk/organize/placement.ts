// 整理台 · D→A 落位草案（纯逻辑，不 import obsidian，可单测）。
// ------------------------------------------------------------------
// 输入：A 区分类参考 + D待审查中转 的待审条目（独立文件，或合集内按「## 原文件：」拆出的条目）。
// 输出：每条的 id、目标文件夹、编号文件名草案、冲突/阻断原因。
// 关键规则：
//   - 同一目标分类下批量落位时按 A 区现有最大号连续续号（不会全部撞到同一个号）
//   - 带显式兼容编号的独立文件保留原文件名（重号仍走冲突拦截）
//   - 文件名清洗非法字符与超长标题；无编号目录不伪造编号
//   - 阻断区匹配忽略中英文括号，同时检查 D 来源路径与「建议归属」目标（避免在 A 新建禁区）
// 不写盘：真正移动 / 合集抽取由组件层在用户二次确认后执行，并写快照备份与可撤销日志。

import {
  CLASSIFICATION_A_ROOT,
  parseNumberPrefix,
  resolveSuggestion,
  stripNumberPrefix,
  type ClassificationReference,
  type SuggestionStatus,
} from './classification.ts'
import {
  configFromInput,
  canonicalZone,
  DEFAULT_BLOCKED_ZONES,
  DEFAULT_FILENAME_TEMPLATE,
  DEFAULT_MAX_FILENAME_LENGTH,
  DEFAULT_ORGANIZE_CONFIG,
  type OrganizeDeskConfig,
} from './organize-config.ts'

export const DEFAULT_A_ROOT = CLASSIFICATION_A_ROOT
export const DEFAULT_D_ROOT = DEFAULT_ORGANIZE_CONFIG.dRoot
/** 不自动送入 A 的 D 区子目录（来自 D 区说明与长期工作流约定）。 */
export const PLACEMENT_BLOCKED_ZONES: string[] = [...DEFAULT_BLOCKED_ZONES]

export interface PlacementSource {
  /** 唯一键：独立文件为 path；合集条目为 `${path}::${entryIndex}`。缺省回落 path */
  id?: string
  /** 来源类型：file（独立文件） / collection（合集内条目） */
  sourceKind?: 'file' | 'collection'
  /** D 区内文件完整路径；合集条目为合集文件路径 */
  path: string
  /** 合集条目所在行号（1 起） */
  line?: number
  /** 合集条目在合集内的序号（1 起） */
  entryIndex?: number
  /** 合集条目标题里的「原文件：」名 */
  originalFile?: string
  basename: string
  title?: string
  originalTitle?: string
  shortExcerpt?: string
  suggested?: string
  rationale?: string
  sourceFile?: string
  review?: string
  words?: number
}

export interface PlacementItem {
  /** 唯一键（勾选 / 移动计划用） */
  id: string
  sourceKind: 'file' | 'collection'
  path: string
  line?: number
  entryIndex?: number
  originalFile?: string
  basename: string
  title: string
  originalTitle?: string
  shortExcerpt?: string
  suggested: string
  rationale: string
  sourceFile: string
  review: string
  words: number
  /** 建议归属解析状态：existing / new / empty */
  status: SuggestionStatus
  resolutionMessage: string
  /** 相对 A 根的目标文件夹（new 时可能已按父级自动补编号） */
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
  /** 是否处于不自动落位的禁区/说明文件 / 建议归属指向禁区 */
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

function hasBlockedZone(path: string, zones: string[]): string | undefined {
  const segs = norm(path).split('/').filter(Boolean)
  for (const seg of segs) {
    const cs = canonicalZone(seg)
    if (!cs) continue
    for (const z of zones) {
      if (cs === canonicalZone(z)) return z
    }
  }
  return undefined
}

export function isExcludedPlacementPath(
  path: string,
  dRootOrConfig: OrganizeDeskConfig | string = DEFAULT_ORGANIZE_CONFIG,
  zonesOverride?: string[],
): { blocked: boolean; reason: string } {
  const cfg = configFromInput(dRootOrConfig as any)
  const zones = zonesOverride ?? cfg.blockedZones
  const root = norm(cfg.dRoot) || DEFAULT_D_ROOT
  const p = norm(path)
  const rel = p.startsWith(root + '/') ? p.slice(root.length + 1) : p
  const segs = rel.split('/').filter(Boolean)
  const base = segs[segs.length - 1] || ''
  const hit = hasBlockedZone(segs.join('/'), zones)
  if (hit) return { blocked: true, reason: `「${hit}」不自动送入 A 区` }
  if (base.startsWith('_')) {
    return { blocked: true, reason: '下划线开头的说明 / 清单文件不落位' }
  }
  return { blocked: false, reason: '' }
}

/** 建议归属指向禁区（含「（待人工判定）」「（架空创作（不进A））」等括号别名）。 */
export function blockedSuggestionZone(suggestion: string, zones: string[]): string | undefined {
  if (!suggestion) return undefined
  return hasBlockedZone(suggestion, zones)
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

function nextNumberFor(
  ref: Pick<ClassificationReference, 'folderPaths' | 'filePaths'>,
  targetRel: string,
): { folderNumber?: string; nextNumber?: string; maxSerial: number } {
  const folderName = targetRel.split('/').pop() || ''
  const folderNumber = parseNumberPrefix(folderName)
  if (!folderNumber) return { maxSerial: 0 }
  const siblings = directChildrenOf(ref, targetRel)
  let max = 0
  for (const name of siblings) {
    const n = parseNumberPrefix(name)
    if (!n || !n.startsWith(folderNumber + '.')) continue
    const tail = n.slice(folderNumber.length + 1)
    if (/^\d+$/.test(tail)) max = Math.max(max, Number(tail))
  }
  return { folderNumber, nextNumber: `${folderNumber}.${max + 1}`, maxSerial: max }
}

const FILENAME_ILLEGAL_MAP: Record<string, string> = {
  '\\': '＼', '/': '／', ':': '：', '*': '＊', '?': '？', '"': '＂', '<': '《', '>': '》', '|': '｜',
}

/** 清洗成可用的笔记文件名基名：替换 Windows/Obsidian 非法字符、合并空白、限长。 */
export function sanitizeFilenameBase(raw: string, maxLength = DEFAULT_MAX_FILENAME_LENGTH): string {
  let s = String(raw ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[\\/:*?"<>|]/g, (ch) => FILENAME_ILLEGAL_MAP[ch] || ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/g, '')
    .trim()
  if (!s) s = '未命名'
  const max = Math.max(20, Math.min(120, Math.round(Number(maxLength) || DEFAULT_MAX_FILENAME_LENGTH)))
  const chars = Array.from(s)
  if (chars.length > max) {
    s = chars.slice(0, max).join('').replace(/[. ]+$/g, '').trim() || '未命名'
  }
  return s
}

/** 按模板拼草案基名；{number} 在无编号目录为空；{title} 已去掉开头编号。 */
export function formatDraftBase(
  template: string,
  number: string | undefined,
  title: string,
  maxLength = DEFAULT_MAX_FILENAME_LENGTH,
): string {
  const tpl = String(template || DEFAULT_FILENAME_TEMPLATE)
  const raw = tpl
    .replace(/\{number\}/g, number || '')
    .replace(/\{title\}/g, title || '')
  const base = sanitizeFilenameBase(raw || title || '未命名', maxLength)
  return `${base}.md`
}

export function buildPlacementItem(
  ref: ClassificationReference,
  src: PlacementSource,
  configOrDRoot?: OrganizeDeskConfig | string,
): PlacementItem {
  const cfg = configFromInput(configOrDRoot as any)
  return buildPlacementItems(ref, [src], cfg)[0]
}

/**
 * 批量构建落位草案：
 *   1. 解析建议归属（含自动按父级补编号）
 *   2. 检查来源路径与建议归属是否落在阻断区
 *   3. 同一目标分类下批量连续续号（已有显式编号的独立文件保留原名）
 *   4. 统一清洗文件名，检查目标已存在与批内同路径冲突
 */
export function buildPlacementItems(
  ref: ClassificationReference,
  sources: PlacementSource[],
  configOrDRoot?: OrganizeDeskConfig | string,
): PlacementItem[] {
  const cfg = configFromInput(configOrDRoot as any)
  const zones = cfg.blockedZones
  const allocators = new Map<string, { folderNumber: string; nextSerial: number }>()

  const getSerial = (targetRel: string): { folderNumber?: string; take: () => string } => {
    const existing = nextNumberFor(ref, targetRel)
    const folderNumber = existing.folderNumber
    if (!folderNumber) return { take: () => '' }
    let state = allocators.get(targetRel)
    if (!state) {
      state = { folderNumber, nextSerial: existing.maxSerial + 1 }
      allocators.set(targetRel, state)
    }
    const st = state
    return {
      folderNumber,
      take: () => {
        const n = `${st.folderNumber}.${st.nextSerial}`
        st.nextSerial += 1
        return n
      },
    }
  }

  const items: PlacementItem[] = sources.map((src) => {
    const sourceKind: 'file' | 'collection' = src.sourceKind === 'collection' ? 'collection' : 'file'
    const id = src.id || src.path
    const base = String(src.basename || '').replace(/\.md$/i, '').trim()
    const title = String(src.title || '').trim() || base || (src.originalFile || '').replace(/\.md$/i, '')
    const resolution = resolveSuggestion(ref, src.suggested, {
      autoNumberNewFolders: cfg.autoNumberNewFolders,
    })
    const zonePath = isExcludedPlacementPath(src.path, cfg, zones)
    const zoneSuggestion = resolution.suggested ? blockedSuggestionZone(resolution.suggested, zones) : undefined

    let blockedReason = ''
    if (zonePath.blocked) blockedReason = zonePath.reason
    else if (zoneSuggestion) blockedReason = `建议归属指向禁区「${zoneSuggestion}」，不自动送入 A 区`
    else if (resolution.status === 'empty') blockedReason = resolution.message
    const blocked = !!blockedReason

    let draftName = ''
    let draftRel = ''
    let draftPath = ''
    let assignedNumber: string | undefined

    if (!blocked && resolution.status !== 'empty') {
      const targetRel = resolution.targetRel
      const { folderNumber, take } = getSerial(targetRel)
      const explicitPrefix = parseNumberPrefix(base)
      const explicitCompatible = sourceKind === 'file'
        && !!folderNumber
        && !!explicitPrefix
        && (explicitPrefix === folderNumber || explicitPrefix.startsWith(folderNumber + '.'))
      if (explicitCompatible && folderNumber) {
        // 独立文件已带兼容编号：保留原文件名；若其序号大于当前最大号，同步抬高后续续号起点
        draftName = `${sanitizeFilenameBase(base, cfg.maxFilenameLength)}.md`
        assignedNumber = explicitPrefix
        const tail = explicitPrefix.slice(folderNumber.length + 1)
        if (/^\d+$/.test(tail)) {
          const st = allocators.get(targetRel)
          const maxExisting = nextNumberFor(ref, targetRel).maxSerial
          if (st) st.nextSerial = Math.max(st.nextSerial, Number(tail) + 1)
          else allocators.set(targetRel, { folderNumber, nextSerial: Math.max(maxExisting, Number(tail)) + 1 })
        }
      } else {
        const number = folderNumber ? take() : undefined
        assignedNumber = number
        const cleanTitle = stripNumberPrefix(title || base) || title || base || '未命名'
        const tpl = cfg.filenameTemplate || DEFAULT_FILENAME_TEMPLATE
        // 标题以数字开头时与编号之间留一个空格，避免 12.1.51980… 被误读成更深的编号
        const titleForName = number && /^\d/.test(cleanTitle) ? ` ${cleanTitle}` : cleanTitle
        draftName = formatDraftBase(tpl, number, titleForName, cfg.maxFilenameLength)
      }
      draftRel = targetRel ? `${targetRel}/${draftName}` : draftName
      draftPath = draftRel ? `${ref.root}/${draftRel}` : ''
    }

    let conflict = ''
    if (!blocked && resolution.status !== 'empty' && draftRel) {
      if (ref.filePaths.includes(draftRel)) {
        conflict = `目标已存在同名文件：${draftPath}`
      } else if (ref.folderPaths.includes(draftRel)) {
        conflict = `目标路径与已有文件夹同名：${draftPath}`
      }
    }
    const words = Math.max(0, Number(src.words) || 0)
    const item: PlacementItem = {
      id,
      sourceKind,
      path: src.path,
      line: src.line,
      entryIndex: src.entryIndex,
      originalFile: src.originalFile,
      basename: base,
      title: title || base,
      originalTitle: src.originalTitle,
      shortExcerpt: src.shortExcerpt,
      suggested: String(src.suggested || '').trim(),
      rationale: String(src.rationale || '').trim(),
      sourceFile: String(src.sourceFile || '').trim(),
      review: String(src.review || '').trim() || '待审查',
      words,
      status: resolution.status,
      resolutionMessage: resolution.message,
      targetRel: resolution.targetRel,
      targetFolder: resolution.targetFolder,
      draftName,
      draftRel,
      draftPath,
      createsFolder: resolution.status === 'new',
      blocked,
      blockedReason,
      conflict,
      selectable: !blocked && !conflict && resolution.status !== 'empty',
      number: assignedNumber,
    }
    return item
  })

  // 批内同路径冲突：例如多条独立文件显式声明同一个已有编号，或未编号目录下同名标题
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
  /** 可落位的「建议新建」条数（不含被阻断的禁区建议） */
  newSelectable: number
  /** 来自合集抽取的条目数 */
  collectionEntries: number
  /** 独立文件条目数 */
  fileEntries: number
}

export function summarizePlacement(items: PlacementItem[]): PlacementSummary {
  const s: PlacementSummary = {
    total: items.length,
    existing: 0,
    neu: 0,
    empty: 0,
    blocked: 0,
    conflict: 0,
    selectable: 0,
    newSelectable: 0,
    collectionEntries: 0,
    fileEntries: 0,
  }
  for (const it of items) {
    if (it.status === 'existing') s.existing += 1
    else if (it.status === 'new') s.neu += 1
    else s.empty += 1
    if (it.blocked) s.blocked += 1
    if (it.conflict) s.conflict += 1
    if (it.selectable) s.selectable += 1
    if (it.selectable && it.status === 'new') s.newSelectable += 1
    if (it.sourceKind === 'collection') s.collectionEntries += 1
    else s.fileEntries += 1
  }
  return s
}

export interface PlacementMove {
  id: string
  kind: 'file' | 'collection'
  from: string
  to: string
  /** 合集条目在源合集内的序号（1 起） */
  entryIndex?: number
  originalFile?: string
  line?: number
  item: PlacementItem
}

export function buildMovePlan(items: PlacementItem[], selectedIds: Iterable<string>): PlacementMove[] {
  const selected = new Set(selectedIds)
  const out: PlacementMove[] = []
  for (const it of items) {
    if (!selected.has(it.id)) continue
    if (!it.selectable || !it.draftPath) continue
    out.push({
      id: it.id,
      kind: it.sourceKind,
      from: it.path,
      to: it.draftPath,
      entryIndex: it.entryIndex,
      originalFile: it.originalFile,
      line: it.line,
      item: it,
    })
  }
  return out
}
