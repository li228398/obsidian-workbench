export const CHAPTER_STATUSES = ['待写', '草稿', '修订', '定稿'] as const
export type ChapterStatus = typeof CHAPTER_STATUSES[number]

export const OUTLINE_FIELD_KEYS = ['核心问题', '目标读者', '中心主张', '完成标准', '不写清单'] as const
export type OutlineFieldKey = typeof OUTLINE_FIELD_KEYS[number]

export const LONGFORM_ROOT = 'E长文写作'
export const PROJECT_FILE = '_项目.md'
export const IDEAS_FILE = '_想法.md'
/** 每部作品一份核心设定，和 _项目.md / _想法.md 同级放在作品文件夹里 */
export const SETTING_FILE = '_设定.md'

/** 计划引用：存 _项目.md 章节细节行 `- 计划引用：[[...]]`，一行一条 */
export interface PlannedRefMeta {
  linkRaw: string
  target: string
  display: string
  /** 目标含 `#^id` 时的高亮块 id */
  blockId?: string
  /** 去掉 `#...` 后的文件链接目标 */
  fileTarget: string
}

export interface ProjectFrontmatter {
  type: string
  status: string
  targetWords: number | null
  created: string
  updated: string
}

export interface ChapterMeta {
  /** 在 ## 章节 里的顺序索引（0-based，含解析失败行） */
  index: number
  /** 头行 0-based */
  lineIndex: number
  /** V5.0 手稿树：缩进层级 0=顶层 1=子章 2=孙章（由头行缩进派生，不单独存字段） */
  depth: number
  /** 最近的前置上级章 index（depth > 0 时有值），由解析派生 */
  parentIndex: number | null
  /** 本层头行 + 细节行结束下标（不含子章） */
  detailEnd: number
  /** 子树结束行（不含），含自身细节与所有子孙章；扁平项目等同 detailEnd */
  blockEnd: number
  linkRaw: string
  linkTarget: string
  displayTitle: string
  status: ChapterStatus
  targetWords: number | null
  purpose: string
  points: string[]
  blocker: string
  nextStep: string
  /** V5.0 问题层：可选 `- 问题：…`（链接/块 id 或一句话） */
  question: string
  /** V5.0 素材层：可选 `- 计划引用：[[…]]`，一个一行（按出现顺序） */
  plannedRefs: PlannedRefMeta[]
  extraDetailLines: string[]
  /** 是否可写回（头行结构合法） */
  valid: boolean
}

export interface SupportDocRef {
  linkRaw: string
  target: string
  display: string
}

export interface ParsedProject {
  lines: string[]
  frontmatter: ProjectFrontmatter
  hasType: boolean
  outlineFields: Record<string, string>
  outlineExtraLines: string[]
  chapters: ChapterMeta[]
  support: SupportDocRef[]
  chaptersSection: { heading: number; start: number; end: number } | null
}

export interface IdeaItem {
  lineIndex: number
  done: boolean
  timeText: string
  text: string
  sourceText: string
  raw: string
}

export interface ChapterPatch {
  status?: ChapterStatus
  targetWords?: number | null
  purpose?: string
  points?: string[]
  blocker?: string
  nextStep?: string
  /** V5.0：问题层一行文字 / 计划引用原始 wikilink 列表 */
  question?: string
  plannedRefs?: string[]
}

export interface NewProjectInput {
  name: string
  coreQuestion?: string
  targetWords?: number | null
  date: string
}

export interface ResolvedChapter extends ChapterMeta {
  filePath: string | null
  fileExists: boolean
  words: number
  excerpt: string
}

export interface ResolvedSupport {
  title: string
  path: string
  linked: boolean
}

export interface LoadedProject {
  folderPath: string
  name: string
  raw: string
  parsed: ParsedProject
  chapters: ResolvedChapter[]
  supportDocs: ResolvedSupport[]
  totalWords: number
  ideasRaw: string
  ideas: IdeaItem[]
  /** 核心设定 `_设定.md` 原文与是否已建立 */
  settingRaw: string
  settingExists: boolean
}

export interface ProjectSummary {
  folderPath: string
  name: string
  status: string
  targetWords: number | null
  created: string
  updated: string
  mtime: number
}

export interface LongformState {
  lastProjectPath: string
  lastChapterPath: string
}