// 整理台 · D→A 落位执行器（vault 文件操作与快照/撤销；不 import obsidian 运行时，可单测）。
// ------------------------------------------------------------------
// 独立文件：vault.rename 从 D 移到 A。
// 合集条目：先把整份原合集写入插件目录快照，再为每条创建 A 单文件并从合集原文移除该条；
//           全部抽空则删除源合集；更新合集失败会回滚本次新建的 A 文件。
// 撤销：校验源合集与 A 文件在落位后未被改动，再恢复快照、删除新建的 A 文件 / 把独立文件移回 D。

import type { App } from 'obsidian'
import { hashText } from './classify.ts'
import {
  normalizeExtractedEntryContent,
  parseCollectionDocument,
  removeCollectionEntries,
  type ParsedCollectionEntry,
} from './collection.ts'
import type { OrganizeDeskConfig } from './organize-config.ts'
import type { PlacementMove } from './placement.ts'
import type {
  PlacementBackupRecord,
  PlacementMoveRecord,
  PlacementRecord,
} from './placement-store.ts'

function isFolderLike(f: any): boolean {
  return !!f && typeof f === 'object' && Array.isArray(f.children)
}

function errText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

function dirOf(path: string): string {
  return path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : ''
}

async function ensureFolder(app: App, folderPath: string): Promise<void> {
  const clean = String(folderPath || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
  if (!clean) return
  const segs = clean.split('/').filter(Boolean)
  let cur = ''
  for (const seg of segs) {
    cur = cur ? `${cur}/${seg}` : seg
    if (app.vault.getAbstractFileByPath(cur)) continue
    try {
      await app.vault.createFolder(cur)
    } catch (err) {
      if (!app.vault.getAbstractFileByPath(cur)) throw err
    }
  }
}

export function pluginDirOf(pluginLike: any): string {
  const dir = pluginLike?.manifest?.dir
  return String(dir || '.obsidian/plugins/obsidian-workbench')
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '')
}

async function ensureAdapterDir(app: App, folder: string): Promise<void> {
  const adapter = app.vault.adapter as any
  if (!adapter || typeof adapter.write !== 'function') {
    throw new Error('当前环境不支持写入快照备份')
  }
  const segs = folder.split('/').filter(Boolean)
  let cur = ''
  for (const seg of segs) {
    cur = cur ? `${cur}/${seg}` : seg
    try {
      const exists = typeof adapter.exists === 'function' ? await adapter.exists(cur) : false
      if (!exists) await adapter.mkdir(cur)
    } catch (err) {
      const exists = typeof adapter.exists === 'function' ? await adapter.exists(cur) : false
      if (!exists) throw err
    }
  }
}

async function removeBackupFile(app: App, key: string): Promise<void> {
  try {
    const adapter = app.vault.adapter as any
    if (!adapter || typeof adapter.remove !== 'function') return
    const exists = typeof adapter.exists === 'function' ? await adapter.exists(key) : false
    if (exists) await adapter.remove(key)
  } catch {
    /* 快照清理失败不影响主流程 */
  }
}

/** 清理指定快照文件（如日志裁剪后淘汰的旧批次快照）。 */
export async function cleanupBackupKeys(app: App, keys: Iterable<string>): Promise<void> {
  for (const key of keys) await removeBackupFile(app, key)
}

export interface ApplyPlacementResult {
  /** 成功落位的记录；一条都没成功时为 null */
  record: PlacementRecord | null
  errors: string[]
  /** 已创建后因本次批次未使用而清理掉的快照路径（供审计/测试） */
  cleanedBackups?: string[]
}

/**
 * 执行一批已确认的落位移动（不写日志；调用方负责保存 record 与日志裁剪）。
 * opts.onProgress 在每条落位尝试后回调（done/total），便于大量条目时显示进度。
 */
export async function applyPlacementMoves(
  app: App,
  pluginLike: any,
  config: OrganizeDeskConfig,
  moves: PlacementMove[],
  opts?: { onProgress?: (done: number, total: number) => void },
): Promise<ApplyPlacementResult> {
  const errors: string[] = []
  const total = moves.length
  let processed = 0
  const report = () => {
    try { opts?.onProgress?.(Math.min(processed, total), total) } catch { /* 进度回调失败不影响落位 */ }
  }
  report()
  const recordId = `pl-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
  const succeeded: PlacementMoveRecord[] = []
  const backups: PlacementBackupRecord[] = []
  const cleanedBackups: string[] = []

  interface PrepTask { mv: PlacementMove; entry: ParsedCollectionEntry; content: string; writtenHash: string }
  interface Prep { path: string; raw: string; tasks: PrepTask[]; backupKey: string }
  const groups = new Map<string, PlacementMove[]>()
  for (const mv of moves) {
    if (mv.kind !== 'collection') continue
    const arr = groups.get(mv.from) || []
    arr.push(mv)
    groups.set(mv.from, arr)
  }

  const preps: Prep[] = []
  let backupFailed = false
  for (const [sourcePath, gmoves] of groups) {
    const af = app.vault.getAbstractFileByPath(sourcePath)
    if (!af || isFolderLike(af)) {
      errors.push(`${sourcePath}：源合集不存在`)
      continue
    }
    let raw = ''
    try {
      raw = String(await app.vault.read(af as any))
    } catch (err) {
      errors.push(`${sourcePath}：${errText(err)}`)
      continue
    }
    const parsed = parseCollectionDocument(raw, config.collectionMarker)
    if (!parsed.isCollection) {
      errors.push(`${sourcePath}：已不再是合集结构（## ${config.collectionMarker}：）`)
      continue
    }
    const tasks: PrepTask[] = []
    for (const mv of gmoves) {
      if (!mv.entryIndex) {
        errors.push(`${mv.id}：缺少合集条目序号`)
        continue
      }
      const entry = parsed.entries.find((e) => e.index === mv.entryIndex)
      if (!entry) {
        errors.push(`${sourcePath} 第 ${mv.entryIndex} 条：源合集内容已变化，跳过`)
        continue
      }
      if (app.vault.getAbstractFileByPath(mv.to)) {
        errors.push(`${mv.to}：目标位置已存在，跳过`)
        continue
      }
      const content = normalizeExtractedEntryContent(entry.content)
      if (!content) {
        errors.push(`${sourcePath} 第 ${mv.entryIndex} 条：正文为空，跳过`)
        continue
      }
      tasks.push({ mv, entry, content, writtenHash: hashText(content) })
    }
    if (tasks.length === 0) continue
    const backupKey = `${pluginDirOf(pluginLike)}/backups/placements/${recordId}/source-${preps.length}.md`
    try {
      await ensureAdapterDir(app, dirOf(backupKey))
      await (app.vault.adapter as any).write(backupKey, raw)
    } catch (err) {
      backupFailed = true
      errors.push(`创建合集快照失败：${errText(err)}`)
      break
    }
    preps.push({ path: sourcePath, raw, tasks, backupKey })
  }
  if (backupFailed) {
    // 尚未改动任何合集或 A 文件；清理已写快照后中止
    for (const p of preps) {
      await removeBackupFile(app, p.backupKey)
      cleanedBackups.push(p.backupKey)
    }
    try { opts?.onProgress?.(total, total) } catch { /* ignore */ }
    return { record: null, errors, cleanedBackups }
  }

  for (const prep of preps) {
    const successes: PrepTask[] = []
    for (const task of prep.tasks) {
      processed += 1
      try {
        await ensureFolder(app, dirOf(task.mv.to))
        if (app.vault.getAbstractFileByPath(task.mv.to)) {
          errors.push(`${task.mv.to}：目标位置已存在，跳过`)
          continue
        }
        await app.vault.create(task.mv.to, task.content)
        successes.push(task)
      } catch (err) {
        errors.push(`${task.mv.id}：${errText(err)}`)
      } finally {
        report()
      }
    }
    if (successes.length === 0) {
      await removeBackupFile(app, prep.backupKey)
      cleanedBackups.push(prep.backupKey)
      continue
    }
    const removal = removeCollectionEntries(prep.raw, successes.map((s) => s.entry.index), config.collectionMarker)
    try {
      const af = app.vault.getAbstractFileByPath(prep.path)
      if (!af || isFolderLike(af)) throw new Error('源合集不存在')
      if (removal.allRemoved) {
        await app.vault.delete(af as any)
        backups.push({ sourcePath: prep.path, backupKey: prep.backupKey, afterHash: '', deletedSource: true })
      } else {
        await app.vault.modify(af as any, removal.content)
        backups.push({
          sourcePath: prep.path,
          backupKey: prep.backupKey,
          afterHash: hashText(removal.content),
          deletedSource: false,
        })
      }
      for (const s of successes) {
        succeeded.push({
          from: prep.path,
          to: s.mv.to,
          kind: 'collection',
          entryIndex: s.entry.index,
          originalFile: s.entry.originalFile,
          writtenHash: s.writtenHash,
        })
      }
    } catch (err) {
      for (const s of successes) {
        try {
          const created = app.vault.getAbstractFileByPath(s.mv.to)
          if (created && !isFolderLike(created)) await app.vault.delete(created as any)
        } catch {
          /* 回滚失败的残留文件在错误中体现 */
        }
      }
      errors.push(`${prep.path}：更新合集失败（已回滚新建文件）：${errText(err)}`)
      await removeBackupFile(app, prep.backupKey)
      cleanedBackups.push(prep.backupKey)
    }
  }

  for (const mv of moves) {
    if (mv.kind !== 'file') continue
    processed += 1
    try {
      const af = app.vault.getAbstractFileByPath(mv.from)
      if (!af || isFolderLike(af)) {
        errors.push(`${mv.from}：源文件不存在`)
        continue
      }
      if (app.vault.getAbstractFileByPath(mv.to)) {
        errors.push(`${mv.to}：目标位置已存在，跳过`)
        continue
      }
      await ensureFolder(app, dirOf(mv.to))
      await app.vault.rename(af as any, mv.to)
      succeeded.push({ from: mv.from, to: mv.to, kind: 'file' })
    } catch (err) {
      errors.push(`${mv.from}：${errText(err)}`)
    } finally {
      report()
    }
  }

  try { opts?.onProgress?.(total, total) } catch { /* ignore */ }
  const record: PlacementRecord | null = succeeded.length > 0
    ? { id: recordId, at: new Date().toISOString(), moves: succeeded, backups }
    : null
  return { record, errors, cleanedBackups }
}

export interface UndoPlacementResult {
  undone: number
  /** 撤销后仍有未撤销条目时返回更新后的记录；全部撤完为 null */
  remainingRecord: PlacementRecord | null
  errors: string[]
}

/**
 * 撤销一条落位记录（不写日志）：
 *   - 合集抽取按源合集整组校验并恢复；任一条 A 文件被编辑 / 合集被改动则整组跳过
 *   - 独立文件移回 D 原路径（不覆盖 D 已有同名文件）
 */
export async function undoPlacementRecord(app: App, rec: PlacementRecord): Promise<UndoPlacementResult> {
  const errors: string[] = []
  const undoneIdx = new Set<number>()
  let undone = 0
  const backups = rec.backups || []

  const bySource = new Map<string, number[]>()
  rec.moves.forEach((m, idx) => {
    if ((m.kind || 'file') !== 'collection') return
    const arr = bySource.get(m.from) || []
    arr.push(idx)
    bySource.set(m.from, arr)
  })

  for (const [sourcePath, idxs] of bySource) {
    const backup = backups.find((b) => b.sourcePath === sourcePath)
    if (!backup) {
      errors.push(`${sourcePath}：缺少落位前快照，未撤销该合集`)
      continue
    }
    try {
      const af = app.vault.getAbstractFileByPath(sourcePath)
      if (backup.deletedSource) {
        if (af) throw new Error('源合集在落位后已被重新创建，未撤销')
      } else {
        if (!af || isFolderLike(af)) throw new Error('源合集不存在，未撤销')
        const cur = String(await app.vault.read(af as any))
        if (hashText(cur) !== backup.afterHash) throw new Error('源合集在落位后已改动，未撤销')
      }
      for (const i of idxs) {
        const mv = rec.moves[i]
        const afTo = app.vault.getAbstractFileByPath(mv.to)
        if (afTo && !isFolderLike(afTo)) {
          const content = String(await app.vault.read(afTo as any))
          if (mv.writtenHash && hashText(content) !== mv.writtenHash) {
            throw new Error(`A 文件已编辑，未撤销：${mv.to}`)
          }
        }
      }
      const adapter = app.vault.adapter as any
      if (!adapter || typeof adapter.read !== 'function') throw new Error('当前环境不支持读取快照备份')
      const backupRaw = String(await adapter.read(backup.backupKey))
      if (backup.deletedSource || !af) {
        await ensureFolder(app, dirOf(sourcePath))
        await app.vault.create(sourcePath, backupRaw)
      } else {
        await app.vault.modify(af as any, backupRaw)
      }
      for (const i of idxs) {
        const mv = rec.moves[i]
        const afTo = app.vault.getAbstractFileByPath(mv.to)
        if (afTo && !isFolderLike(afTo)) await app.vault.delete(afTo as any)
        undoneIdx.add(i)
        undone += 1
      }
      await removeBackupFile(app, backup.backupKey)
    } catch (err) {
      errors.push(`${sourcePath}：${errText(err)}`)
    }
  }

  for (let idx = rec.moves.length - 1; idx >= 0; idx--) {
    const mv = rec.moves[idx]
    if ((mv.kind || 'file') !== 'file' || undoneIdx.has(idx)) continue
    try {
      if (app.vault.getAbstractFileByPath(mv.from)) {
        errors.push(`${mv.from}：D 区原路径已存在，保留不覆盖`)
        continue
      }
      const af = app.vault.getAbstractFileByPath(mv.to)
      if (!af || isFolderLike(af)) {
        errors.push(`${mv.to}：A 区文件不存在，无法撤销`)
        continue
      }
      await ensureFolder(app, dirOf(mv.from))
      await app.vault.rename(af as any, mv.from)
      undoneIdx.add(idx)
      undone += 1
    } catch (err) {
      errors.push(`${mv.to}：${errText(err)}`)
    }
  }

  const remainingMoves = rec.moves.filter((_, idx) => !undoneIdx.has(idx))
  const remainingBackups = backups.filter((b) =>
    remainingMoves.some((m) => (m.kind || 'file') === 'collection' && m.from === b.sourcePath),
  )
  for (const b of backups) {
    if (!remainingBackups.some((x) => x.backupKey === b.backupKey)) {
      await removeBackupFile(app, b.backupKey)
    }
  }
  const remainingRecord: PlacementRecord | null = remainingMoves.length > 0
    ? { ...rec, moves: remainingMoves, backups: remainingBackups }
    : null
  return { undone, remainingRecord, errors }
}
