import type { App } from 'obsidian'
import { normalizeBody } from './classify.ts'
import {
  buildClassificationReference,
  type ClassificationReference,
} from './classification.ts'
import {
  parseCollectionDocument,
  splitFrontmatter,
} from './collection.ts'
import {
  configFromInput,
  type OrganizeDeskConfig,
} from './organize-config.ts'
import type { PlacementSource } from './placement.ts'

function isFolderLike(f: any): boolean {
  return !!f && typeof f === 'object' && Array.isArray(f.children)
}

async function readTextFile(app: App, path: string): Promise<string> {
  try {
    const af = app.vault.getAbstractFileByPath(path)
    if (af && !isFolderLike(af)) {
      const text = await app.vault.cachedRead(af as any)
      if (text) return text
    }
  } catch {
    /* 索引不可读时尝试 adapter 直读 */
  }
  try {
    const adapter = (app.vault as any).adapter
    if (adapter && typeof adapter.read === 'function') {
      const text = await adapter.read(path)
      if (typeof text === 'string') return text
    }
  } catch {
    /* 文件不存在或不可读 */
  }
  return ''
}

function cleanRel(raw: string): string {
  return String(raw || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').replace(/\/{2,}/g, '/')
}

function pickField(fields: Record<string, string>, aliases: string[]): string | undefined {
  for (const key of aliases) {
    const v = fields[key]
    if (v !== undefined && String(v).trim() !== '') return String(v).trim()
  }
  return undefined
}

/** 只读扫描 A 区（可配置根目录）+ 编号修正记录，生成分类参考。 */
export async function scanClassificationReference(
  app: App,
  configOrRoot?: OrganizeDeskConfig | string,
): Promise<ClassificationReference> {
  const cfg = configFromInput(typeof configOrRoot === 'string' ? { ...configFromInput(), aRoot: configOrRoot } : configOrRoot)
  const allFiles = app.vault.getMarkdownFiles().map((f) => f.path)
  const allFolders: string[] = []
  try {
    const loaded = typeof (app.vault as any).getAllLoadedFiles === 'function'
      ? (app.vault as any).getAllLoadedFiles()
      : []
    for (const f of loaded) {
      if (isFolderLike(f) && typeof f.path === 'string') allFolders.push(f.path)
    }
  } catch {
    /* 旧测试桩没有 getAllLoadedFiles 时退化为从文件路径推导 */
  }
  let correctionsText = ''
  const relCorrection = cleanRel(cfg.correctionFile) || '编号修正记录.txt'
  const candidates = [relCorrection]
  if (!relCorrection.includes('/')) candidates.push(`${cleanRel(cfg.aRoot)}/${relCorrection}`)
  for (const path of candidates) {
    correctionsText = await readTextFile(app, path)
    if (correctionsText) break
  }
  return buildClassificationReference(cfg.aRoot, allFiles, allFolders, correctionsText, Date.now())
}

/**
 * 只读扫描 D 区待审条目：
 *   - 合集文件（默认含「## 原文件：」分段）：按段拆成独立条目，保留所属合集路径 / 序号 / 跳转行号
 *   - 普通 md：按整文件一条处理（顶层 frontmatter）
 *   - 下划线开头的说明 / 索引文件不进入条目列表
 */
export async function scanPlacementSources(
  app: App,
  configOrDRoot?: OrganizeDeskConfig | string,
): Promise<PlacementSource[]> {
  const rawCfg = configFromInput(typeof configOrDRoot === 'string' ? { ...configFromInput(), dRoot: configOrDRoot } : configOrDRoot)
  const cfg = rawCfg
  const root = cleanRel(cfg.dRoot) || rawCfg.dRoot
  const files = app.vault.getMarkdownFiles().filter((f) => f.path.startsWith(root + '/'))
  const out: PlacementSource[] = []
  for (const f of files) {
    if (String(f.basename || '').startsWith('_')) continue
    let raw = ''
    try {
      raw = await app.vault.cachedRead(f)
    } catch {
      continue
    }
    if (cfg.parseCollections) {
      const parsed = parseCollectionDocument(raw, cfg.collectionMarker)
      if (parsed.isCollection) {
        // 合集外壳不作为可落位单条，只展开内部条目
        for (const e of parsed.entries) {
          out.push({
            id: `${f.path}::${e.index}`,
            sourceKind: 'collection',
            path: f.path,
            line: e.line,
            entryIndex: e.index,
            originalFile: e.originalFile,
            basename: f.basename,
            title: e.title || e.originalFile || `${f.basename} 第 ${e.index} 条`,
            originalTitle: e.originalTitle,
            shortExcerpt: e.shortExcerpt,
            suggested: e.suggested,
            rationale: e.rationale,
            sourceFile: e.sourceFile,
            review: e.review,
            words: e.words,
          })
        }
        continue
      }
    }
    const split = splitFrontmatter(raw)
    const safeFields = split.fields
    const body = normalizeBody(raw)
    const wordsRaw = pickField(safeFields, ['字数', 'wordcount', 'words'])
    const wordsNum = wordsRaw !== undefined ? Number(String(wordsRaw).replace(/[^\d.]/g, '')) : NaN
    const words = Number.isFinite(wordsNum) && wordsNum > 0 ? Math.round(wordsNum) : body.replace(/\s/g, '').length
    out.push({
      id: f.path,
      sourceKind: 'file',
      path: f.path,
      line: 1,
      basename: f.basename,
      title: pickField(safeFields, ['标题', 'title']) || f.basename,
      originalTitle: pickField(safeFields, ['原条目标题', 'originalTitle']),
      shortExcerpt: pickField(safeFields, ['短摘录', 'shortExcerpt']),
      suggested: pickField(safeFields, ['建议归属', '归属', '分类', 'suggested']),
      rationale: pickField(safeFields, ['判定依据', '依据', 'rationale']),
      sourceFile: pickField(safeFields, ['来源文件', '来源', '来源路径', 'sourceFile']),
      review: pickField(safeFields, ['审查状态', '审查', '状态', 'review']),
      words,
    })
  }
  out.sort((a, b) => {
    const byPath = a.path.localeCompare(b.path, 'zh-CN', { numeric: true })
    if (byPath !== 0) return byPath
    return (a.entryIndex || 0) - (b.entryIndex || 0)
  })
  return out
}
