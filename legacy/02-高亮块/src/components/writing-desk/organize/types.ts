export type ZoneKey = 'A' | 'B' | 'C' | 'D'

export interface SnapshotEntry {
  path: string
  zone: ZoneKey
  root: string
  size: number
  mtime: number
  /** 正文（去 frontmatter）双哈希，用于判断内容是否一致 */
  hash: string
  words: number
  title: string
  /** frontmatter 的「来源文件」，拆分/合并匹配的强锚点 */
  sourceFile?: string
  /** 正文分片 MinHash 采样，用于无来源字段时判断拆分/合并/复合 */
  sig?: number[]
}

export type Snapshot = Record<string, SnapshotEntry>

export type OrganizeEventKind =
  | 'content'
  | 'move'
  | 'split'
  | 'merge'
  | 'composite'
  | 'add'
  | 'delete'
  | 'out'
  | 'suspect'
  | 'collect'

export interface OrganizeEvent {
  id: string
  kind: OrganizeEventKind
  title: string
  from: string[]
  to: string[]
  fromZone?: ZoneKey
  toZone?: ZoneKey
  netWords?: number
  words?: number
  note?: string
  renamed?: boolean
}

export interface OrganizeCounts {
  /** 重组总数：move + split + merge + composite */
  reorg: number
  content: number
  add: number
  delete: number
  out: number
  suspect: number
}

export interface OrganizeBatch {
  id: string
  at: string
  durationMs: number
  counts: OrganizeCounts
  events: OrganizeEvent[]
  zoneCounts: Record<ZoneKey, number>
}

export interface OrganizeLedger {
  version: 1
  baseline: Snapshot | null
  baselineAt: string
  batches: OrganizeBatch[]
}

export interface OrganizeEventKindMeta {
  label: string
  icon: string
  tone: 'reorg' | 'change' | 'warn'
}

export const ORGANIZE_KIND_META: Record<OrganizeEventKind, OrganizeEventKindMeta> = {
  content: { label: '内容变动', icon: 'pen-line', tone: 'change' },
  move: { label: '移动/改名', icon: 'arrow-left-right', tone: 'reorg' },
  split: { label: '拆分', icon: 'scissors', tone: 'reorg' },
  merge: { label: '合并/去重', icon: 'copy', tone: 'reorg' },
  composite: { label: '重组并修改', icon: 'refresh-cw', tone: 'reorg' },
  add: { label: '新增', icon: 'plus', tone: 'change' },
  delete: { label: '删除', icon: 'trash-2', tone: 'change' },
  out: { label: '移出整理区', icon: 'folder', tone: 'warn' },
  suspect: { label: '疑似重组', icon: 'alert-triangle', tone: 'warn' },
  collect: { label: '大纲归集', icon: 'clipboard-list', tone: 'reorg' },
}

export const EMPTY_COUNTS: OrganizeCounts = {
  reorg: 0,
  content: 0,
  add: 0,
  delete: 0,
  out: 0,
  suspect: 0,
}

export function emptyLedger(): OrganizeLedger {
  return { version: 1, baseline: null, baselineAt: '', batches: [] }
}