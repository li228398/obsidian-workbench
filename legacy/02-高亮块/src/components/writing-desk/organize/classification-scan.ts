import type { App } from 'obsidian'
import { normalizeBody, parseMeta } from './classify.ts'
import {
  CLASSIFICATION_A_ROOT,
  CLASSIFICATION_CORRECTION_FILE,
  buildClassificationReference,
  type ClassificationReference,
} from './classification.ts'
import { DEFAULT_D_ROOT, type PlacementSource } from './placement.ts'

function isFolderLike(f: any): boolean {
  return !!f && typeof f === 'object' && Array.isArray(f.children)
}

async function readTextFile(app: App, path: string): Promise<string> {
  try {
    const af = app.vault.getAbstractFileByPath(path)
    if (!af || isFolderLike(af)) return ''
    return await app.vault.cachedRead(af as any)
  } catch {
    return ''
  }
}

/** 只读扫描 A永久笔记 + 根目录编号修正记录，生成分类参考。 */
export async function scanClassificationReference(app: App): Promise<ClassificationReference> {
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
  const rootFile = app.vault.getAbstractFileByPath(CLASSIFICATION_CORRECTION_FILE)
  if (rootFile && !isFolderLike(rootFile)) {
    correctionsText = await readTextFile(app, CLASSIFICATION_CORRECTION_FILE)
  } else {
    const inA = `${CLASSIFICATION_A_ROOT}/${CLASSIFICATION_CORRECTION_FILE}`
    const af = app.vault.getAbstractFileByPath(inA)
    if (af && !isFolderLike(af)) correctionsText = await readTextFile(app, inA)
  }
  return buildClassificationReference(CLASSIFICATION_A_ROOT, allFiles, allFolders, correctionsText, Date.now())
}

/** 只读扫描 D待审查中转 的 md 条目并解析 frontmatter。 */
export async function scanPlacementSources(app: App, dRoot = DEFAULT_D_ROOT): Promise<PlacementSource[]> {
  const root = String(dRoot || DEFAULT_D_ROOT).replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
  const files = app.vault.getMarkdownFiles().filter((f) => f.path.startsWith(root + '/'))
  const out: PlacementSource[] = []
  for (const f of files) {
    let raw = ''
    try {
      raw = await app.vault.cachedRead(f)
    } catch {
      continue
    }
    const meta = parseMeta(raw)
    const body = normalizeBody(raw)
    const words = body.replace(/\s/g, '').length
    out.push({
      path: f.path,
      basename: f.basename,
      title: meta.title,
      suggested: meta.suggested,
      rationale: meta.rationale,
      sourceFile: meta.sourceFile,
      review: meta.review,
      words,
    })
  }
  out.sort((a, b) => a.path.localeCompare(b.path, 'zh-CN', { numeric: true }))
  return out
}
