import type { App } from 'obsidian'
import type { Snapshot, SnapshotEntry, ZoneKey } from './types.ts'
import { buildSignature, hashText, normalizeBody, parseMeta } from './classify.ts'
import { countTextWords } from '../../../utils/wordCountCore'

export interface OrganizeRoot {
  zone: ZoneKey
  root: string
  label: string
  hint: string
}

export const ORGANIZE_ROOTS: OrganizeRoot[] = [
  { zone: 'A', root: 'A永久笔记', label: 'A 永久笔记', hint: '长期沉淀' },
  { zone: 'B', root: 'B日常笔记', label: 'B 日常笔记', hint: '一般笔记' },
  { zone: 'C', root: 'C未完成笔记', label: 'C 未完成笔记', hint: '待整理摘录' },
  { zone: 'D', root: 'D待审查中转', label: 'D 待审查中转', hint: '截留待分流' },
]

export function matchRoot(path: string): OrganizeRoot | null {
  const p = path.replace(/\\/g, '/')
  let best: OrganizeRoot | null = null
  for (const r of ORGANIZE_ROOTS) {
    if (p === r.root || p.startsWith(r.root + '/')) {
      if (!best || r.root.length > best.root.length) best = r
    }
  }
  return best
}

export function resolveZone(path: string): { zone: ZoneKey; root: string } | null {
  const r = matchRoot(path)
  return r ? { zone: r.zone, root: r.root } : null
}

export interface ScanProgress {
  done: number
  total: number
}

export interface ScanResult {
  snapshot: Snapshot
  outsideNames: Set<string>
}

/**
 * 扫描 A/B/C/D 四个监控根下的全部 Markdown。
 * 同路径且 mtime+size 未变时复用旧快照的 hash/words/sig（增量）；每 25 篇让出主线程。
 */
export async function scanOrganizeScope(
  app: App,
  prev: Snapshot,
  onProgress?: (p: ScanProgress) => void,
): Promise<ScanResult> {
  const all = app.vault.getMarkdownFiles()
  const targets = all.filter((f) => resolveZone(f.path) !== null)
  const outsideNames = new Set<string>()
  for (const f of all) {
    if (matchRoot(f.path)) continue
    outsideNames.add(f.basename)
    outsideNames.add(f.name)
  }
  const snapshot: Snapshot = {}
  const total = targets.length
  onProgress?.({ done: 0, total })
  for (let i = 0; i < targets.length; i++) {
    const file = targets[i]
    const loc = resolveZone(file.path)!
    const cached = prev[file.path]
    const stat = file.stat
    if (cached && cached.size === stat.size && cached.mtime === stat.mtime && cached.hash) {
      snapshot[file.path] = { ...cached, zone: loc.zone, root: loc.root }
    } else {
      const raw = await app.vault.cachedRead(file)
      const meta = parseMeta(raw)
      const body = normalizeBody(raw)
      const entry: SnapshotEntry = {
        path: file.path,
        zone: loc.zone,
        root: loc.root,
        size: stat.size,
        mtime: stat.mtime,
        hash: hashText(body),
        words: countTextWords(body),
        title: meta.title || file.basename,
        sourceFile: meta.sourceFile,
        sig: buildSignature(raw),
      }
      snapshot[file.path] = entry
    }
    if ((i + 1) % 25 === 0 || i === targets.length - 1) {
      onProgress?.({ done: i + 1, total })
      if (i < targets.length - 1) await new Promise<void>((resolve) => setTimeout(resolve, 0))
    }
  }
  return { snapshot, outsideNames }
}