export type OutlineRangeMode = 'subtree' | 'sectionOnly'

export interface OutlineHeading {
  /** 标题行（0-based） */
  line: number
  level: number
  text: string
  /** 从 H1 到当前标题的标题路径（不含当前行的重复层级残留） */
  headingPath: string[]
  /** 子树结束行（不含）：下一个 level ≤ 当前 level 的标题行，或正文末尾 */
  endLine: number
  /** 仅本节结束行（不含）：下一个任意层级标题行，或正文末尾 */
  sectionEndLine: number
  wordsSubtree: number
  wordsSection: number
  preview: string
  hashSubtree: string
  hashSection: string
  hasChildren: boolean
}

export interface OutlineDocData {
  path: string
  title: string
  mtime: number
  size: number
  lines: string[]
  headings: OutlineHeading[]
}

export interface OutlineSection {
  start: number
  end: number
  text: string
  words: number
  hash: string
  /** 去掉标题行后的正文（用于预览/阅读卡片） */
  body: string
}

export interface OutlineFilter {
  levels: number[]
  query: string
  includeBody: boolean
}

export interface BasketItem {
  id: string
  sourcePath: string
  /** 收集时的标题路径，用于定位 */
  headingPath: string[]
  level: number
  title: string
  rangeMode: OutlineRangeMode
  line: number
  endLine: number
  words: number
  textHash: string
  addedAt: number
}

export interface OutlineBasket {
  version: 1
  targetPath: string
  items: BasketItem[]
}

export interface BasketValidationEntry {
  status: 'ok' | 'stale' | 'loading'
  heading?: OutlineHeading
}

export interface CollectPlanItem {
  id: string
  sourcePath: string
  sourceTitle: string
  headingPath: string[]
  level: number
  title: string
  rangeMode: OutlineRangeMode
  start: number
  end: number
  words: number
  textHash: string
  text: string
  body: string
  duplicate?: boolean
}

export interface CollectPlanGroup {
  sourcePath: string
  sourceTitle: string
  items: CollectPlanItem[]
}

export interface CollectPlan {
  targetPath: string
  targetTitle: string
  groups: CollectPlanGroup[]
  totalSections: number
  totalWords: number
  duplicateIds: string[]
  staleIds: string[]
  hasTargetH1: boolean
}

export interface ReaderItem {
  /** 会话内唯一 id；从收集篮打开时 = basket item id，从列表打开时 = path#line */
  id: string
  sourcePath: string
  sourceTitle: string
  headingPath: string[]
  line: number
  level: number
  title: string
  rangeMode: OutlineRangeMode
  endLine: number
  words: number
  textHash: string
  text: string
  body: string
}

export interface CollectUndoFile {
  path: string
  before: string
  after: string
}

export interface CollectUndoRecord {
  id: string
  at: number
  label: string
  targetPath: string
  sections: number
  files: CollectUndoFile[]
}

export interface CollectExecuteResult {
  ok: boolean
  error?: string
  movedSections: number
  movedWords: number
  targetPath: string
  affectedPaths: string[]
}

export function emptyBasket(): OutlineBasket {
  return { version: 1, targetPath: '', items: [] }
}

export function selectionKey(path: string, line: number): string {
  return `${path}#${line}`
}