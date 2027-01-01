// 整理台 · 可配置规则（纯逻辑，不 import obsidian，可单测）。
// 默认值按真实笔记库的长期习惯设置，同时允许在整理台「规则」里改目录、合集标记、阻断区与命名模板。

export interface OrganizeDeskConfig {
  version: 1
  /** A 区（长期笔记）根目录，相对 vault 根 */
  aRoot: string
  /** D 区（待审查中转）根目录，相对 vault 根 */
  dRoot: string
  /** 编号修正记录文件名，相对 vault 根（找不到时再查 aRoot 下同名文件） */
  correctionFile: string
  /** 是否解析合集文件（## 原文件：… 分段）为独立条目 */
  parseCollections: boolean
  /** 合集条目标题标记（默认「原文件」，匹配 ## 原文件：…） */
  collectionMarker: string
  /** 不自动送入 A 的目录 / 建议归属标记（匹配时忽略中英文括号） */
  blockedZones: string[]
  /** 建议新建目录未带编号、但父目录带编号时，按父级编号续号（10 → 10.5） */
  autoNumberNewFolders: boolean
  /** 草案文件名模板：可用 {number}、{title}；无编号目录 {number} 自动为空 */
  filenameTemplate: string
  /** 草案文件名最大长度（字符数，截断时保留编号） */
  maxFilenameLength: number
}

export const DEFAULT_BLOCKED_ZONES: readonly string[] = [
  '待人工判定',
  '架空创作（不进A）',
  '架空创作(不进A)',
  'AI生成文档',
]

export const DEFAULT_FILENAME_TEMPLATE = '{number}{title}'
export const DEFAULT_MAX_FILENAME_LENGTH = 80

export const DEFAULT_ORGANIZE_CONFIG: OrganizeDeskConfig = {
  version: 1,
  aRoot: 'A永久笔记',
  dRoot: 'D待审查中转',
  correctionFile: '编号修正记录.txt',
  parseCollections: true,
  collectionMarker: '原文件',
  blockedZones: [...DEFAULT_BLOCKED_ZONES],
  autoNumberNewFolders: true,
  filenameTemplate: DEFAULT_FILENAME_TEMPLATE,
  maxFilenameLength: DEFAULT_MAX_FILENAME_LENGTH,
}

function cleanPath(raw: unknown, fallback: string): string {
  const s = String(raw ?? '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '')
    .replace(/\/{2,}/g, '/')
  return s || fallback
}

function cleanMarker(raw: unknown): string {
  const s = String(raw ?? '')
    .trim()
    .replace(/^#+\s*/, '')
    .replace(/[：:]\s*$/, '')
    .trim()
  return s || DEFAULT_ORGANIZE_CONFIG.collectionMarker
}

/** 设置文本中的阻断区：支持换行 / 逗号 / 顿号分隔，去空去重。 */
export function parseBlockedZonesInput(raw: string): string[] {
  const parts = String(raw ?? '')
    .split(/[\r\n,，、;；]+/)
    .map((s) => s.trim())
    .filter(Boolean)
  const out: string[] = []
  const seen = new Set<string>()
  for (const p of parts) {
    const key = p.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(p)
  }
  return out
}

/** 把任意持久化值归一成可用配置；缺省/非法字段回落到默认值。 */
export function normalizeOrganizeConfig(raw: unknown): OrganizeDeskConfig {
  const obj = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {}
  const aRoot = cleanPath(obj.aRoot, DEFAULT_ORGANIZE_CONFIG.aRoot)
  const rawDRoot = cleanPath(obj.dRoot, DEFAULT_ORGANIZE_CONFIG.dRoot)
  const dRoot = rawDRoot === aRoot ? DEFAULT_ORGANIZE_CONFIG.dRoot : rawDRoot
  const correctionFile = cleanPath(obj.correctionFile, DEFAULT_ORGANIZE_CONFIG.correctionFile)
  const marker = cleanMarker(obj.collectionMarker)
  let blockedZones = DEFAULT_ORGANIZE_CONFIG.blockedZones
  if (Array.isArray(obj.blockedZones)) {
    const list = parseBlockedZonesInput(
      obj.blockedZones
        .filter((x): x is string => typeof x === 'string')
        .join('\n'),
    )
    // 用户明确清空阻断区是合法配置；只有非数组时才回落默认。
    blockedZones = list
  } else if (typeof obj.blockedZones === 'string') {
    blockedZones = parseBlockedZonesInput(obj.blockedZones)
  }
  const rawTpl = typeof obj.filenameTemplate === 'string' ? obj.filenameTemplate.trim() : ''
  const filenameTemplate = rawTpl || DEFAULT_ORGANIZE_CONFIG.filenameTemplate
  const rawMax = Number(obj.maxFilenameLength)
  const maxFilenameLength = Number.isFinite(rawMax)
    ? Math.max(20, Math.min(120, Math.round(rawMax)))
    : DEFAULT_ORGANIZE_CONFIG.maxFilenameLength
  return {
    version: 1,
    aRoot,
    dRoot,
    correctionFile,
    parseCollections: obj.parseCollections === undefined ? DEFAULT_ORGANIZE_CONFIG.parseCollections : obj.parseCollections === true,
    collectionMarker: marker,
    blockedZones,
    autoNumberNewFolders: obj.autoNumberNewFolders === undefined ? DEFAULT_ORGANIZE_CONFIG.autoNumberNewFolders : obj.autoNumberNewFolders === true,
    filenameTemplate,
    maxFilenameLength,
  }
}

/** 兼容旧调用：第三个参数可能直接传 D 根目录字符串，也可能传完整配置。 */
export function configFromInput(input?: OrganizeDeskConfig | string | null): OrganizeDeskConfig {
  if (typeof input === 'string') {
    return normalizeOrganizeConfig({ ...DEFAULT_ORGANIZE_CONFIG, dRoot: input || DEFAULT_ORGANIZE_CONFIG.dRoot })
  }
  if (input && typeof input === 'object') return normalizeOrganizeConfig(input)
  return { ...DEFAULT_ORGANIZE_CONFIG, blockedZones: [...DEFAULT_ORGANIZE_CONFIG.blockedZones] }
}

/** 归一化阻断区比较键：去掉中英文括号与空白，忽略大小写。 */
export function canonicalZone(raw: string): string {
  return String(raw ?? '')
    .replace(/[（）()「」『』【】\[\]\s]/g, '')
    .trim()
    .toLowerCase()
}
