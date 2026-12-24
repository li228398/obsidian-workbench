/**
 * 写作台 · 稿件分支（V6.C / WP-8 底座）
 * 豆包工作 · 2026-12-24
 *
 * 分支只在作品内：整稿分支（project，含 _项目.md + 全部章节）与单章分支（chapter，「另写一版」）。
 * 分支内容存 <作品>/_分支/<分支名>.json（不是 .md，不参与链接与搜索），
 * 正稿由同目录 _正稿.json 保管「上一次在正稿里」的正文，切换时只物化工作文件。
 */

export type BranchScope = 'project' | 'chapter'

/** 进行中 / 已采用 / 已归档 / 废案（V6.C 增加废案） */
export type BranchStatus = 'active' | 'adopted' | 'archived' | 'waste'

export const BRANCH_STATUSES: BranchStatus[] = ['active', 'adopted', 'archived', 'waste']

export const BRANCH_STATUS_LABEL: Record<BranchStatus, string> = {
  active: '进行中',
  adopted: '已采用',
  archived: '已归档',
  waste: '废案',
}

export const BRANCH_SCOPE_LABEL: Record<BranchScope, string> = {
  project: '整稿',
  chapter: '单章',
}

/** 手动「存一版」产生的只读版本点（线性检查点，不做分支嵌套） */
export interface BranchVersion {
  id: string
  /** 一句话注释 / 标签，例如「改成第二人称试读」 */
  label: string
  createdAt: string
  /** 相对作品目录的文件路径 → 完整正文 */
  files: Record<string, string>
  words: number
}

export interface BranchRecord {
  version: 1
  id: string
  scope: BranchScope
  name: string
  /** 分支备注（可随时改） */
  note: string
  status: BranchStatus
  /** 标废案时写的原因 */
  wasteReason?: string
  base: { branch: string; milestone: null }
  createdAt: string
  updatedAt: string
  lastUsedAt?: string
  /** 单章分支：目标章节相对作品目录的路径（如「第一章.md」） */
  targetFile?: string
  /** 当前工作态正文（分支的「未存版本」内容） */
  files: Record<string, string>
  /** 手动版本点，按时间升序 */
  versions: BranchVersion[]
}

export interface FileDiff {
  file: string
  kind: 'same' | 'changed' | 'added' | 'removed'
  addedLines: number
  removedLines: number
  baseWords: number
  branchWords: number
}

export interface BranchDiffSummary {
  files: FileDiff[]
  changed: number
  addedLines: number
  removedLines: number
  baseWords: number
  branchWords: number
  wordDelta: number
}

export interface DiffOp {
  type: 'same' | 'add' | 'del'
  text: string
}