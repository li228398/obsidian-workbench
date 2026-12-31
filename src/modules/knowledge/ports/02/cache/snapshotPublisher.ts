/**
 * 高亮块 · 快照发布器
 *
 * 职责：把插件内部状态（缓存 + 动态元数据 + 文档原文）合成一份对外快照，写到库根可见目录。
 *
 * 铁律：
 *  1. **只读**：不改 blocks-cache / dynamic-data / data.json，不写 markdown，不碰 blockToCallout。
 *  2. **不抛**：任何失败都被吞掉并记进 warnings —— 保存笔记永远优先于导出。
 *  3. **内容幂等**：块内容 sha256 未变则不重写（避免同步盘反复上传）。
 *  4. **原子写**：tmp → rename，并保留上一版供回滚。
 *  5. **块定位只认锚点** `^hl-xxx`，不用 lineNumber 猜（行号会漂移）。
 */

import { App, Plugin, TFile, normalizePath } from 'obsidian'
import { getCacheManager, loadScanRecords } from '../core/storage'
import {
  SNAPSHOT_DIR, SNAPSHOT_FILE, SNAPSHOT_PREV, SNAPSHOT_META,
  EXCERPT_MAX_CHARS, FULL_DOC_MAX_CHARS, MAX_TOTAL_DOC_CHARS,
  CONTEXT_LINES, CONTEXT_MAX_CHARS, MERGE_GAP_LINES,
  buildSnapshot, buildDocExcerpt, sha256Sync, validateSnapshot, sizeTierOf, computePublishFingerprint,
  draftsDigest, cardSetFingerprint, summarizeLibrary, normalizeReadingStatus, summarizeReverseCreation,
  summarizePluginUsage, summarizeVaultWords,
  type Snapshot, type SnapshotContext, type SnapshotDoc, type SnapshotTombstone, type BlockRange, type SnapshotStat,
  type SnapshotDraft, type SnapshotLibrary, type SnapshotLibraryDoc, type SnapshotFavoriteDoc,
  type SnapshotOutlineBookmark, type SnapshotLibraryBackup, type SnapshotReverseCreation, type SnapshotPluginUsage,
  type SnapshotVaultStats,
} from './snapshotContract'
import { readUsageOverview } from '../../../../../core/usage/usage-overview'
import { countTextWords, stripFrontmatter } from '../../../../../core/util/word-count'
import { loadUsageLedger, computeUsageStats } from '../services/replyUsageService'
import { listReplyDrafts } from '../services/replyDraftService'
import { swallow } from '../utils/swallow'

export interface PublishOptions {
  /** 是否导出文档全文，默认 true */
  includeDocs?: boolean
  now?: number
  reason?: string
}

export interface PublishResult {
  ok: boolean
  /** 内容未变，跳过写盘 */
  skipped: boolean
  /** 当前无任何可用高亮块（可能插件仍在扫描），已放弃发布并保留上一份快照 */
  noData: boolean
  blockCount: number
  fileCount: number
  docCount: number
  bytes: number
  ms: number
  warnings: string[]
  error?: string
}

/* ------------------------------ 小工具 ------------------------------ */

/** 让出主线程：大库读文件时避免长任务卡住 UI（每 20 个文件一次） */
function yieldToMain(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

function normalizeEol(raw: string): string {
  return raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
}

function truncateText(s: string, max: number): string {
  if (!s) return ''
  return s.length > max ? s.slice(0, max) + '…' : s
}

/** 喜欢文档的开头摘要：去 frontmatter / callout 标记 / Markdown 符号，压成一行 */
function makeFavoriteExcerpt(raw: string): string {
  if (!raw) return ''
  let s = raw.replace(/^---\n[\s\S]*?\n---\n?/, '')
  s = s.replace(/%%[\s\S]*?%%/g, ' ')
  s = s.replace(/^\s*>\s?\[![^\]]+\][^\n]*$/gm, ' ')
  s = s.replace(/^\s{0,3}#{1,6}\s+/gm, '')
  s = s.replace(/[`*_~>#|]/g, ' ')
  s = s.replace(/\s+/g, ' ').trim()
  return truncateText(s, 320)
}

/**
 * 估算 UTF-8 字节数。**不用 Buffer** —— 它是 Node 全局，Obsidian 移动端（Capacitor）没有。
 * 计数方式：ASCII 1 字节，其余按 3 字节（中文区间），够做"体积档位"展示。
 */
function utf8Len(s: string): number {
  let n = 0
  for (let i = 0; i < s.length; i++) n += s.charCodeAt(i) < 0x80 ? 1 : 3
  return n
}

/**
 * 找块的锚点行。口径与 services/locationService.ts 一致：`^\s*>?\s*\^hl-xxx\W*$`
 * 只认锚点，绝不按 lineNumber 猜 —— 行号在编辑后会漂移。
 */
export function findAnchorLine(lines: string[], blockId: string): number {
  const body = blockId.startsWith('hl-') ? blockId.slice(3) : blockId
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^\s*>?\s*\^hl-([a-z0-9\-]+)\W*$/)
    if (m && m[1] === body) return i
  }
  return -1
}

/** 从锚点行向上回溯 callout 起点 `> [!highlight…` */
export function findCalloutStart(lines: string[], anchor: number): number {
  for (let i = anchor; i >= 0; i--) {
    if (/^\s*>\s*\[!highlight/.test(lines[i])) return i
  }
  return anchor
}

/** 从锚点行向下合并仍属于 callout 的 `>` 行 */
export function findCalloutEnd(lines: string[], anchor: number): number {
  let end = anchor
  for (let i = anchor + 1; i < lines.length; i++) {
    if (/^\s*>/.test(lines[i])) end = i
    else break
  }
  return end
}

export function collectBefore(lines: string[], start: number): string {
  const picked: string[] = []
  for (let i = start - 1; i >= 0 && picked.length < CONTEXT_LINES; i--) {
    const t = lines[i].trim()
    if (t && !/^\s*\^hl-/.test(lines[i]) && !/^#{1,6}\s/.test(t)) picked.unshift(t)
  }
  return truncateText(picked.join('\n'), CONTEXT_MAX_CHARS)
}

export function collectAfter(lines: string[], end: number): string {
  const picked: string[] = []
  for (let i = end + 1; i < lines.length && picked.length < CONTEXT_LINES; i++) {
    const t = lines[i].trim()
    if (t && !/^\s*\^hl-/.test(lines[i]) && !/^#{1,6}\s/.test(t)) picked.push(t)
  }
  return truncateText(picked.join('\n'), CONTEXT_MAX_CHARS)
}

/** 向上扫标题，取最多 3 层，从外到内 */
export function sectionPathOf(lines: string[], start: number): string[] {
  const found: Array<{ level: number; text: string }> = []
  for (let i = start - 1; i >= 0; i--) {
    const m = lines[i].match(/^(#{1,6})\s+(.+?)\s*$/)
    if (!m) continue
    const level = m[1].length
    if (found.length === 0 || level < found[found.length - 1].level) found.push({ level, text: m[2] })
    if (found.length >= 3) break
  }
  return found.reverse().map((x) => x.text)
}

export function snapshotPath(): string {
  return normalizePath(`${SNAPSHOT_DIR}/${SNAPSHOT_FILE}`)
}

function prevPath(): string {
  return normalizePath(`${SNAPSHOT_DIR}/${SNAPSHOT_PREV}`)
}

function statPath(): string {
  return normalizePath(`${SNAPSHOT_DIR}/${SNAPSHOT_META}`)
}

/* ------------------------------ 写盘 ------------------------------ */

async function atomicWrite(app: App, target: string, content: string, keepPrev: boolean): Promise<void> {
  const adapter = app.vault.adapter
  const tmp = `${target}.tmp`
  await adapter.write(tmp, content)
  try {
    if (keepPrev && (await adapter.exists(target))) {
      const p = prevPath()
      if (await adapter.exists(p)) {
        try {
          await adapter.remove(p)
        } catch (e) {
          /* 删不掉不阻断 */
          swallow('cache/snapshotPublisher:silent', e)
        }
      }
      await adapter.rename(target, p)
    }
    await adapter.rename(tmp, target)
  } catch (e) {
    // 极少数 adapter 不支持 rename：退化为直接写，再删 tmp
    await adapter.write(target, content)
    try {
      await adapter.remove(tmp)
    } catch (e) {
      /* ignore */
      swallow('cache/snapshotPublisher:silent', e)
    }
  }
}

async function readExistingSha(app: App, path: string): Promise<string | null> {
  try {
    if (!(await app.vault.adapter.exists(path))) return null
    const raw = await app.vault.adapter.read(path)
    const parsed = JSON.parse(raw)
    return typeof parsed?.sha256 === 'string' ? parsed.sha256 : null
  } catch {
    return null
  }
}

/**
 * 读上一份的「发布指纹」（存在 meta 侧车里）。
 * 拿不到就返回 null → 调用方视为需要重写，顺带把缺失的 meta 补上。
 */
async function readExistingFingerprint(app: App): Promise<string | null> {
  try {
    const p = statPath()
    if (!(await app.vault.adapter.exists(p))) return null
    const parsed = JSON.parse(await app.vault.adapter.read(p))
    return typeof parsed?.fingerprint === 'string' ? parsed.fingerprint : null
  } catch {
    return null
  }
}

/* ------------------------------ 主流程 ------------------------------ */

function emptyResult(error: string, ms: number): PublishResult {
  return { ok: false, skipped: false, noData: false, blockCount: 0, fileCount: 0, docCount: 0, bytes: 0, ms, warnings: [], error }
}

export async function publishSnapshot(plugin: Plugin, options: PublishOptions = {}): Promise<PublishResult> {
  const t0 = Date.now()
  const warnings: string[] = []
  const app = plugin.app

  try {
    const cm = getCacheManager()
    if (!cm) return emptyResult('缓存管理器尚未初始化', 0)

    const merged = cm.getMergedBlocks() || []
    const includeDocs = options.includeDocs !== false

    // 防护：插件尚未扫描完（或确实没有任何块）时 merged 为空。若照常写盘，会拿一份空快照覆盖掉
    // 上一份好数据 —— 这是整个方案里唯一会造成数据损失的路径。因此空数据一律放弃发布，保留上一份。
    if (merged.length === 0) {
      return {
        ok: true,
        skipped: true,
        noData: true,
        blockCount: 0,
        fileCount: 0,
        docCount: 0,
        bytes: 0,
        ms: Date.now() - t0,
        warnings: ['当前没有可用的高亮块数据（插件可能仍在扫描中），已保留上一份快照'],
      }
    }

    // 扫描记录提供 ctime；文件 stat 提供 mtime（比缓存里的 mtime 更实时）
    let scanRecords: Record<string, { ctime?: number; lastModified?: number }> = {}
    try {
      scanRecords = (await loadScanRecords(plugin)) || {}
    } catch (e) {
      warnings.push('扫描记录读取失败，文件创建时间可能缺失')
    }

    // 1) 按文件分组（只处理有块的文件）
    const byPath = new Map<string, any[]>()
    for (const b of merged) {
      const fp = (b as any).filePath || ''
      if (!fp) continue
      const arr = byPath.get(fp) || []
      arr.push(b)
      byPath.set(fp, arr)
    }
    const paths = Array.from(byPath.keys())

    // 2) 每个文件只读一次，文本在同一次导出内缓存；每 20 个让出主线程
    const textByPath = new Map<string, string>()
    const mtimeByPath = new Map<string, number>()
    const ctimeByPath = new Map<string, number>()
    let failedFiles = 0
    for (let i = 0; i < paths.length; i++) {
      const fp = paths[i]
      let file: TFile | null = null
      const af = app.vault.getAbstractFileByPath(fp)
      if (af instanceof TFile) file = af
      if (!file) {
        failedFiles++
        continue
      }
      mtimeByPath.set(fp, file.stat?.mtime || 0)
      ctimeByPath.set(fp, scanRecords[fp]?.ctime ?? file.stat?.ctime ?? 0)
      try {
        textByPath.set(fp, normalizeEol(await app.vault.cachedRead(file)))
      } catch {
        failedFiles++
      }
      if (i % 20 === 19) await yieldToMain()
    }
    if (failedFiles > 0) warnings.push(`${failedFiles} 个文档读取失败（已跳过其上下文与全文）`)

    // 3) 逐块定位上下文（只认锚点）
    const contextById = new Map<string, SnapshotContext | null>()
    for (const [fp, blocks] of byPath) {
      const text = textByPath.get(fp)
      if (text == null) {
        for (const b of blocks) contextById.set(b.id, null)
        continue
      }
      const lines = text.split('\n')
      for (const b of blocks) {
        const anchor = findAnchorLine(lines, b.id)
        if (anchor < 0) {
          contextById.set(b.id, null)
          continue
        }
        const start = findCalloutStart(lines, anchor)
        const end = findCalloutEnd(lines, anchor)
        contextById.set(b.id, {
          sectionPath: sectionPathOf(lines, start),
          before: collectBefore(lines, start),
          after: collectAfter(lines, end),
          lineStart: start,
          lineEnd: end,
        })
      }
    }

    // 4) 精简文档（只含有块的文档）：围绕高亮块上下区域整合，单篇 ≤ EXCERPT_MAX_CHARS
    // 导出参数提到外层：它同时参与「发布指纹」，includeDocs=false 时也要取得到
    const settings = (plugin as any).settings || {}
    const contextLines = Number(settings.snapshotContextLines) > 0 ? Number(settings.snapshotContextLines) : CONTEXT_LINES
    let docs: SnapshotDoc[] = []
    let totalExcerptChars = 0
    const levelCounts: Record<string, number> = {}
    if (includeDocs) {
      for (const [fp] of byPath) {
        const raw = textByPath.get(fp)
        if (raw == null) continue
        const lines = raw.split('\n')
        const ranges: BlockRange[] = []
        const priorityIds = new Set<string>()
        for (const b of byPath.get(fp) || []) {
          const ctx = contextById.get(b.id)
          if (!ctx) continue
          ranges.push({ id: b.id, lineStart: ctx.lineStart, lineEnd: ctx.lineEnd })
          // 重点块：有备注 / 收藏 / 星标 / 评分 —— 降级时它们保留完整窗口
          if (b.note || (b as any).isFavorite || (b as any).isStar || (b as any).userRating) priorityIds.add(b.id)
        }
        const ex = buildDocExcerpt(lines, ranges, { contextLines, maxChars: EXCERPT_MAX_CHARS, priorityIds })
        totalExcerptChars += ex.excerptChars
        const lk = 'L' + ex.level
        levelCounts[lk] = (levelCounts[lk] || 0) + 1
        docs.push({
          path: fp,
          name: fp.split('/').pop() || fp,
          ctime: ctimeByPath.get(fp) || 0,
          mtime: mtimeByPath.get(fp) || 0,
          mode: 'excerpt',
          omittedLines: ex.omittedLines,
          segments: ex.segments,
          excerptChars: ex.excerptChars,
          textLength: raw.length,
          blockCount: (byPath.get(fp) || []).length,
          truncated: ex.truncated,
          text: ex.segments.map((s) => s.text).join('\n\n'),
        })
        if (ex.droppedBlockCount > 0) {
          warnings.push(`${fp}：摘录过密，${ex.droppedBlockCount} 个块未进入精简视图（正文仍在块列表中）`)
        }
      }
      if (totalExcerptChars > MAX_TOTAL_DOC_CHARS) {
        docs = []
        for (const k of Object.keys(levelCounts)) delete levelCounts[k]
        warnings.push(`精简正文总量超过上限（约 ${totalExcerptChars} 字），本次只导出块与上下文摘要，已跳过精简文档`)
      }
    } else {
      warnings.push('本次按设置未导出精简文档，只能在离线包里看块与上下文摘要')
    }

    // 5) 构建
    const metaById: Record<string, any> = {}
    for (const b of merged) {
      try {
        metaById[b.id] = cm.getBlockMeta(b.id) || {}
      } catch {
        metaById[b.id] = {}
      }
    }
    let tombstones: SnapshotTombstone[] = []
    try {
      tombstones = (cm.getDeletedBlocks() || []).map((r: any) => ({
        id: r?.id,
        deletedAt: r?.deletedAt || 0,
        title: r?.title,
      }))
    } catch {
      tombstones = []
    }

    // 4.5) v2.3 全库概况 / 阅读整理矩阵 / 喜欢文档 / 大纲收藏
    // 这些字段只增不改：旧版 App 忽略未知字段；导出失败只降级为空，不阻断快照发布。
    let library: SnapshotLibrary | undefined
    try {
      library = await buildLibrarySection()
    } catch (e) {
      warnings.push('全库概况与喜欢/大纲数据导出失败，本次仅导出高亮块')
      swallow('cache/snapshotPublisher:library', e)
    }

    async function buildLibrarySection(): Promise<SnapshotLibrary> {
      const MAX_LIBRARY_DOCS = 8000
      const MAX_FAVORITE_DOCS = 60
      const MAX_OUTLINE_BOOKMARKS = 3000
      const READ_STATE_KEY = '阅读状态'
      const mirrorSources = ((plugin as any).__mirrorSources || {}) as {
        favoriteDocPaths?: () => string[]
        outlineBookmarks?: () => SnapshotOutlineBookmark[]
        outlineBackup?: () => SnapshotLibraryBackup
      }
      const mdFiles: TFile[] = app.vault.getMarkdownFiles
        ? app.vault.getMarkdownFiles().filter((f: any) => f && f.extension === 'md')
        : []
      const fileByPath = new Map<string, TFile>()
      for (const f of mdFiles) fileByPath.set(normalizePath(f.path), f)

      const readStateOf = (file: TFile): SnapshotLibraryDoc['readState'] => {
        try {
          const fm = app.metadataCache?.getFileCache?.(file)?.frontmatter as Record<string, unknown> | undefined
          return normalizeReadingStatus(fm?.[READ_STATE_KEY])
        } catch {
          return '未读'
        }
      }
      const allDocs: SnapshotLibraryDoc[] = mdFiles.map((f) => {
        const path = normalizePath(f.path)
        const count = (byPath.get(path) || []).length
        return {
          path,
          name: f.name || path.split('/').pop() || path,
          ctime: f.stat?.ctime || 0,
          mtime: f.stat?.mtime || 0,
          blockCount: count,
          hasHighlights: count > 0,
          readState: readStateOf(f),
        }
      })
      allDocs.sort((a, b) => b.mtime - a.mtime || a.path.localeCompare(b.path))
      // 超大库只保留最近修改的 8000 篇，并在 library.truncated 如实标注
      const truncated = allDocs.length > MAX_LIBRARY_DOCS
      const docs = truncated ? allDocs.slice(0, MAX_LIBRARY_DOCS) : allDocs

      // 喜欢文档 = Obsidian 原生文件书签 ∪ 含收藏/星标高亮块的文档
      const nativeFav = new Set<string>()
      try {
        for (const p of mirrorSources.favoriteDocPaths?.() || []) {
          if (p && typeof p === 'string') nativeFav.add(normalizePath(p))
        }
      } catch (e) {
        swallow('cache/snapshotPublisher:favoriteBookmarks', e)
      }
      const starDocs = new Set<string>()
      for (const b of merged) {
        const fp = normalizePath((b as any).filePath || '')
        if (!fp) continue
        const m = metaById[b.id] || {}
        const direct = (b as any).isFavorite || (b as any).isStar
        if (direct || m.isFavorite || m.isStar) starDocs.add(fp)
      }
      const favoriteDocs: SnapshotFavoriteDoc[] = []
      const favPaths = Array.from(new Set([...nativeFav, ...starDocs]))
      for (const path of favPaths.slice(0, MAX_FAVORITE_DOCS)) {
        const file = fileByPath.get(path)
        if (!file) continue
        let raw = textByPath.get(path)
        if (raw == null) {
          try {
            raw = normalizeEol(await app.vault.cachedRead(file))
          } catch {
            raw = ''
          }
        }
        const doc = allDocs.find((d) => d.path === path)
        const source = nativeFav.has(path) && starDocs.has(path)
          ? 'both'
          : nativeFav.has(path)
            ? 'bookmark'
            : 'favorite-block'
        favoriteDocs.push({
          path,
          name: file.name || path.split('/').pop() || path,
          mtime: file.stat?.mtime || 0,
          blockCount: doc?.blockCount ?? (byPath.get(path) || []).length,
          hasHighlights: (doc?.blockCount ?? (byPath.get(path) || []).length) > 0,
          readState: doc?.readState ?? readStateOf(file),
          source,
          excerpt: makeFavoriteExcerpt(raw || ''),
        })
      }
      favoriteDocs.sort((a, b) => b.mtime - a.mtime || a.path.localeCompare(b.path))

      let outlineBookmarks: SnapshotOutlineBookmark[] = []
      try {
        outlineBookmarks = (mirrorSources.outlineBookmarks?.() || [])
          .filter((b) => b && b.id && b.filePath)
          .slice(0, MAX_OUTLINE_BOOKMARKS)
          .map((b) => ({
            ...b,
            fileName: b.fileName || (b.filePath.split('/').pop() || b.filePath).replace(/\.md$/i, ''),
            groupPath: Array.isArray(b.groupPath) ? b.groupPath : [],
            readState: b.readState === 'reading' || b.readState === 'done' ? b.readState : 'unread',
          }))
      } catch (e) {
        swallow('cache/snapshotPublisher:outlineBookmarks', e)
      }
      let outlineBackup: SnapshotLibraryBackup | undefined
      try {
        outlineBackup = mirrorSources.outlineBackup?.()
      } catch {
        outlineBackup = undefined
      }
      // v2.6：反向创作中心数据（插件目录 data/reverse-creation.json）只读投影；
      // 文件不存在 / 解析失败只省略字段，不阻断快照发布。
      let reverseCreation: SnapshotReverseCreation | undefined
      try {
        const pluginId = String((plugin as any)?.manifest?.id || '')
        const configDir = String((app.vault as any)?.configDir || '.obsidian')
        if (pluginId) {
          const rcPath = `${configDir}/plugins/${pluginId}/data/reverse-creation.json`
          if (await app.vault.adapter.exists(rcPath)) {
            reverseCreation = summarizeReverseCreation(await app.vault.adapter.read(rcPath))
          }
        }
      } catch (e) {
        swallow('cache/snapshotPublisher:reverseCreation', e)
      }
      // v0.9.4：插件「使用概况」（core/usage/usage-overview）只读摘要；只读 view-dwell / memory-logs，不写回。
      let pluginUsage: SnapshotPluginUsage | undefined
      try {
        const pluginId = String((plugin as any)?.manifest?.id || '')
        const configDir = String((app.vault as any)?.configDir || '.obsidian')
        if (pluginId && app.vault?.adapter) {
          const overview = await readUsageOverview(app.vault.adapter, `${configDir}/plugins/${pluginId}`)
          pluginUsage = summarizePluginUsage(overview)
        }
      } catch (e) {
        swallow('cache/snapshotPublisher:pluginUsage', e)
      }
      const overview = summarizeLibrary(allDocs)
      // v1.3：全库字数概况（总字数）——优先读插件 01 的字数扫描缓存（ExplorerWordScanner，与插件内字数同口径，零额外读盘）；
      // 缓存还没扫过时对 ≤2000 篇的库现场并发数一遍，超大库缺缓存则跳过（不编数字，App 如实显示待补齐）。
      let vaultStats: SnapshotVaultStats | undefined
      try {
        const scanner = (plugin as any).wordScanner
        const wordMap = scanner && typeof scanner.getMap === 'function' ? scanner.getMap() : null
        const paths = mdFiles.map((f) => normalizePath(f.path))
        vaultStats = summarizeVaultWords(wordMap, paths)
        if (!vaultStats && mdFiles.length > 0 && mdFiles.length <= 2000 && typeof app.vault.cachedRead === 'function') {
          const live = new Map<string, number>()
          let cursor = 0
          const worker = async (): Promise<void> => {
            for (;;) {
              const idx = cursor++
              if (idx >= mdFiles.length) return
              const f = mdFiles[idx]
              try {
                const raw = await app.vault.cachedRead(f)
                live.set(normalizePath(f.path), countTextWords(stripFrontmatter(normalizeEol(raw || ''))))
              } catch {
                /* 单篇读失败跳过，不写假 0 */
              }
            }
          }
          await Promise.all(Array.from({ length: 8 }, () => worker()))
          vaultStats = summarizeVaultWords(live, paths)
        }
      } catch (e) {
        swallow('cache/snapshotPublisher:vaultStats', e)
      }
      return {
        ...overview,
        docs,
        favoriteDocs,
        outlineBookmarks,
        ...(outlineBackup ? { outlineBackup } : {}),
        ...(reverseCreation ? { reverseCreation } : {}),
        ...(pluginUsage ? { pluginUsage } : {}),
        ...(vaultStats ? { vaultStats } : {}),
        ...(truncated ? { truncated: true } : {}),
      }
    }

    const vaultName = app.vault.getName ? app.vault.getName() : ''
    let vaultId = ''
    try {
      const base = (app.vault.adapter as any)?.basePath || ''
      vaultId = sha256Sync(`${vaultName}|${base}`).slice(0, 16)
    } catch {
      vaultId = sha256Sync(vaultName).slice(0, 16)
    }

    const snapshot: Snapshot = buildSnapshot({
      pluginVersion: (plugin as any).manifest?.version || '',
      vaultName,
      vaultId,
      mode: cm.useShardsEnabled ? 'shards' : 'monolith',
      blocks: merged.map((b: any) => ({
        id: b.id,
        content: b.content || '',
        title: b.title,
        note: b.note,
        tags: b.tags,
        theme: b.theme,
        filePath: b.filePath || '',
        fileName: b.fileName || '',
        lineNumber: b.lineNumber,
        createdAt: b.createdAt || 0,
        updatedAt: b.updatedAt || 0,
        fileModifiedAt: b.fileModifiedAt,
        context: contextById.get(b.id) ?? null,
      })),
      metaById,
      scanRecords,
      levelCounts,
      fileMtime: Object.fromEntries(mtimeByPath),
      docs,
      deletedBlocks: tombstones,
      warnings,
      now: options.now ?? Date.now(),
    })
    // ctime 以文件 stat 为准补充（buildSnapshot 只读 scanRecords）
    for (const f of snapshot.files) {
      if (!f.ctime) f.ctime = ctimeByPath.get(f.path) || 0
    }

    // P3（2026-11-05）：使用台账 + 回复草稿最小索引。
    // 两条硬口径：不进 sha256（只按 blocks id + 正文）、不升 schemaVersion；
    // 读失败一律降级为空，绝不因为副产品阻断发布（发布器「不抛」铁律）。
    let usageById: Record<string, { usageCount: number; lastUsedAt: number }> = {}
    let drafts: SnapshotDraft[] = []
    try {
      usageById = computeUsageStats((await loadUsageLedger(plugin)).events)
    } catch (e) {
      /* ignore */
      swallow('cache/snapshotPublisher:silent', e)
    }
    try {
      drafts = (await listReplyDrafts(app, plugin)).map((e) => ({
        draftId: e.meta.draftId,
        cardIds: e.meta.cardIds,
        createdAt: e.meta.createdAt,
        source: 'plugin' as const,
        status: e.meta.status,
        title: e.meta.title,
        cardSetFp: cardSetFingerprint(e.meta.cardIds),
      }))
    } catch (e) {
      /* ignore */
      swallow('cache/snapshotPublisher:silent', e)
    }
    const out = snapshot as any
    for (const b of snapshot.blocks) {
      const u = usageById[b.id]
      if (!u) continue
      const bm = b.meta as any
      bm.usageCount = u.usageCount
      bm.lastUsedAt = u.lastUsedAt
    }
    out.drafts = drafts
    out.draftsCount = drafts.length
    out.draftsHash = draftsDigest(drafts)
    if (library) out.library = library
    const libraryDigest = library ? sha256Sync(JSON.stringify(library)) : ''

    // 6) 自检：不通过就不写盘，避免产出一份坏文件
    const check = validateSnapshot(snapshot)
    if (!check.ok) {
      return {
        ok: false,
        skipped: false,
        noData: false,
        blockCount: snapshot.blockCount,
        fileCount: snapshot.fileCount,
        docCount: snapshot.docCount,
        bytes: 0,
        ms: Date.now() - t0,
        warnings: [...warnings, ...check.errors],
        error: '快照自检未通过，已放弃写盘',
      }
    }

    // 7) 内容幂等 + 原子写
    const target = snapshotPath()
    try {
      await app.vault.adapter.mkdir(normalizePath(SNAPSHOT_DIR))
    } catch (e) {
      /* 目录已存在 */
      swallow('cache/snapshotPublisher:silent', e)
    }
    const content = JSON.stringify(snapshot)
    const bytesWritten = utf8Len(content)
    // 发布指纹：口径比 snapshot.sha256（契约字段，只覆盖块正文）更全。
    // 备注 / 标签 / 主题 / 评分等动态元数据 / 导出参数 / 精简文档 任一变化都会改变它 → 触发重写，
    // 避免「明明改了东西，导出却被判为无变化」的陈旧问题。
    const fingerprint = computePublishFingerprint({
      blocks: snapshot.blocks,
      docs: snapshot.docs,
      includeDocs,
      contextLines,
      draftsHash: out.draftsHash,
      libraryDigest,
    })
    const prevSha = await readExistingSha(app, target)
    const prevFp = await readExistingFingerprint(app)
    if (prevSha && prevFp && prevFp === fingerprint) {
      return {
        ok: true,
        skipped: true,
        noData: false,
        blockCount: snapshot.blockCount,
        fileCount: snapshot.fileCount,
        docCount: snapshot.docCount,
        bytes: utf8Len(content),
        ms: Date.now() - t0,
        warnings: [...warnings, ...check.warnings],
      }
    }
    await atomicWrite(app, target, content, true)

    // 8) 轻量统计侧车：设置页只读它，避免为了显示几个数字而解析整份 snapshot.json
    try {
      const stat: SnapshotStat = {
        generatedAt: snapshot.generatedAt,
        blockCount: snapshot.blockCount,
        docCount: snapshot.docCount,
        fileCount: snapshot.fileCount,
        excerptChars: includeDocs ? totalExcerptChars : 0,
        bytes: bytesWritten,
        tier: sizeTierOf(snapshot),
        mode: snapshot.mode,
        includeDocs,
        fingerprint,
        pluginVersion: snapshot.pluginVersion || '',
        vaultName: snapshot.vaultName || '',
        libraryIncluded: !!library,
        libraryDocs: library?.docs?.length ?? 0,
        favoriteCount: library?.favoriteDocs?.length ?? 0,
        outlineCount: library?.outlineBookmarks?.length ?? 0,
        reverseCreationIncluded: !!library?.reverseCreation,
        pluginUsageIncluded: !!library?.pluginUsage,
        draftCount: drafts.length,
        warningCount: snapshot.warnings.length,
      }
      await atomicWrite(app, statPath(), JSON.stringify(stat), false)
    } catch (e) {
      /* 统计文件写入失败不影响快照本身 */
      swallow('cache/snapshotPublisher:silent', e)
    }

    return {
      ok: true,
      skipped: false,
      noData: false,
      blockCount: snapshot.blockCount,
      fileCount: snapshot.fileCount,
      docCount: snapshot.docCount,
      bytes: bytesWritten,
      ms: Date.now() - t0,
      warnings: [...warnings, ...check.warnings],
    }
  } catch (e: any) {
    return emptyResult(e?.message || String(e), Date.now() - t0)
  }
}

/* ------------------------------ 按需导出全文 ------------------------------ */

/**
 * 「导出这篇全文」：把当前活动文档的**原文**写到 `高亮块镜像/全文/<文件名>.md`。
 *
 * 为什么不进常规快照：常规快照只带精简文档（单篇 ≤1 万字），这是"想细读某篇"时的手动口子。
 * 只写这一个文件，绝不动缓存、绝不改正文。
 */
export async function exportCurrentDocFullText(
  plugin: Plugin,
): Promise<{ ok: boolean; error?: string; path?: string; chars?: number }> {
  try {
    const app = plugin.app
    const file = app.workspace.getActiveFile()
    if (!file) return { ok: false, error: '当前没有打开的文档' }
    if (file.extension !== 'md') return { ok: false, error: '当前文件不是 markdown' }
    const raw = normalizeEol(await app.vault.cachedRead(file))
    const truncated = raw.length > FULL_DOC_MAX_CHARS
    const text = truncated ? raw.slice(0, FULL_DOC_MAX_CHARS) : raw
    const dir = normalizePath(`${SNAPSHOT_DIR}/全文`)
    try {
      await app.vault.adapter.mkdir(dir)
    } catch (e) {
      /* 已存在 */
      swallow('cache/snapshotPublisher:silent', e)
    }
    const target = normalizePath(`${dir}/${file.name}`)
    await atomicWrite(app, target, text, false)
    return { ok: true, path: target, chars: text.length }
  } catch (e: any) {
    return { ok: false, error: e?.message || String(e) }
  }
}

/* ------------------------------ 延迟自动导出 ------------------------------ */

let idleTimer: ReturnType<typeof setTimeout> | null = null

/**
 * 编辑后延迟导出：默认 **10 分钟内没有新编辑**才导出一次。
 *
 * 为什么不做实时：外部 App 每次读到的都是一份完整快照（原子写保证），
 * 但连续编辑会反复触发导出，白耗 IO。延迟 + 内容幂等（sha256 未变不写盘）两者叠加，
 * 既能"过一会儿就自动最新"，又不会因为一直在打字而反复写 2MB。
 */
export function scheduleIdleExport(plugin: Plugin, minutes?: number): void {
  const raw = minutes ?? (plugin as any).settings?.snapshotIdleMinutes
  const mins = Number(raw)
  if (!(mins > 0)) return
  if (idleTimer) clearTimeout(idleTimer)
  idleTimer = setTimeout(() => {
    idleTimer = null
    void publishSnapshot(plugin).catch(() => {
      /* 静默：保存笔记优先于导出 */
    })
  }, mins * 60 * 1000)
}

export function cancelIdleExport(): void {
  if (idleTimer) {
    clearTimeout(idleTimer)
    idleTimer = null
  }
}

/* ------------------------------ App 镜像状态（设置页「查看状态」，只读） ------------------------------ */

export interface AppMirrorStatus {
  /** 高亮块镜像/snapshot.json 是否存在 */
  snapshotExists: boolean
  /** 高亮块镜像/snapshot.meta.json 是否存在 */
  metaExists: boolean
  generatedAt: number
  blockCount: number
  docCount: number
  fileCount: number
  bytes: number
  /** true = 含精简正文；false = 不含；null = 老统计文件没记 */
  includeDocs: boolean | null
  pluginVersion: string
  /** true = 镜像带 library；false = 旧版快照没有；null = 未知 */
  libraryIncluded: boolean | null
  libraryDocs: number
  favoriteCount: number
  outlineCount: number
  reverseCreation: boolean
  pluginUsage: boolean
  warningCount: number
}

/**
 * v0.9.1 · 给设置页「检查 App 镜像状态」用：只读不写，永不抛。
 *
 * 优先读轻量侧车 `snapshot.meta.json`；若侧车不存在，或还是老版本侧车（没记 libraryIncluded），
 * 才退回解析一次 `snapshot.json` 补齐真实模块信息 —— 用户主动点按钮才走，不在启动路径上。
 */
export async function readAppMirrorStatus(plugin: Plugin): Promise<AppMirrorStatus> {
  const out: AppMirrorStatus = {
    snapshotExists: false,
    metaExists: false,
    generatedAt: 0,
    blockCount: 0,
    docCount: 0,
    fileCount: 0,
    bytes: 0,
    includeDocs: null,
    pluginVersion: '',
    libraryIncluded: null,
    libraryDocs: 0,
    favoriteCount: 0,
    outlineCount: 0,
    reverseCreation: false,
    pluginUsage: false,
    warningCount: 0,
  }
  let adapter: any
  try {
    adapter = (plugin as any)?.app?.vault?.adapter
  } catch {
    adapter = null
  }
  if (!adapter || typeof adapter.exists !== 'function' || typeof adapter.read !== 'function') return out

  let meta: any = null
  try {
    if (await adapter.exists(statPath())) {
      out.metaExists = true
      const raw = JSON.parse(String(await adapter.read(statPath())))
      if (raw && typeof raw === 'object') meta = raw
    }
  } catch {
    meta = null
  }
  try {
    out.snapshotExists = !!(await adapter.exists(snapshotPath()))
  } catch {
    out.snapshotExists = false
  }

  let snap: any = null
  const needSnap = out.snapshotExists && (!meta || typeof meta.libraryIncluded !== 'boolean' || !meta.generatedAt)
  if (needSnap) {
    try {
      const raw = JSON.parse(String(await adapter.read(snapshotPath())))
      if (raw && typeof raw === 'object') snap = raw
    } catch {
      snap = null
    }
  }
  const lib = snap?.library
  const m = meta || {}
  out.generatedAt = Number(m.generatedAt || snap?.generatedAt || 0) || 0
  out.blockCount = Number(m.blockCount ?? snap?.blockCount ?? 0) || 0
  out.docCount = Number(m.docCount ?? snap?.docCount ?? 0) || 0
  out.fileCount = Number(m.fileCount ?? snap?.fileCount ?? 0) || 0
  out.bytes = Number(m.bytes || 0) || 0
  if (!out.bytes && out.snapshotExists) {
    try {
      const st = await adapter.stat?.(snapshotPath())
      out.bytes = Number(st?.size || 0) || 0
    } catch {
      out.bytes = 0
    }
  }
  out.includeDocs =
    typeof m.includeDocs === 'boolean'
      ? m.includeDocs
      : snap
        ? Array.isArray(snap.docs) && snap.docs.length > 0
        : null
  out.pluginVersion = String(m.pluginVersion || snap?.pluginVersion || '')
  out.libraryIncluded =
    typeof m.libraryIncluded === 'boolean' ? m.libraryIncluded : snap ? !!lib : null
  out.libraryDocs = Number(m.libraryDocs ?? lib?.totalDocs ?? (Array.isArray(lib?.docs) ? lib.docs.length : 0)) || 0
  out.favoriteCount =
    Number(m.favoriteCount ?? (Array.isArray(lib?.favoriteDocs) ? lib.favoriteDocs.length : 0)) || 0
  out.outlineCount =
    Number(m.outlineCount ?? (Array.isArray(lib?.outlineBookmarks) ? lib.outlineBookmarks.length : 0)) || 0
  out.reverseCreation =
    typeof m.reverseCreationIncluded === 'boolean' ? m.reverseCreationIncluded : !!lib?.reverseCreation
  out.pluginUsage =
    typeof m.pluginUsageIncluded === 'boolean' ? m.pluginUsageIncluded : !!lib?.pluginUsage
  out.warningCount = Number(m.warningCount ?? (Array.isArray(snap?.warnings) ? snap.warnings.length : 0)) || 0
  return out
}
