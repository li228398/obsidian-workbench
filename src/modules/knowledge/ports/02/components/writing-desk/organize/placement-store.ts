// 整理台 · D→A 落位日志与快照索引（插件 data.json 只存轻量索引，原文快照写入插件目录文件）。
import { loadDataCached, savePluginDataKey, type DataIO } from '../../../utils/dataLock'

export const PLACEMENT_DATA_KEY = 'writingDeskPlacements'
export const MAX_PLACEMENT_RECORDS = 20

export interface PlacementMoveRecord {
  /** D 源路径（合集抽取时为合集文件路径） */
  from: string
  /** A 目标文件路径 */
  to: string
  /** 来源类型；旧版记录缺省按 file 处理 */
  kind?: 'file' | 'collection'
  /** 合集条目在源合集内的序号（1 起） */
  entryIndex?: number
  originalFile?: string
  /** 写入 A 文件内容的 hash，撤销时用于确认文件未被编辑 */
  writtenHash?: string
}

export interface PlacementBackupRecord {
  /** 被抽取的源合集路径 */
  sourcePath: string
  /** 快照文件路径（相对 vault 根，位于插件目录 backups/placements 下） */
  backupKey: string
  /** 落位后合集内容的 hash（空串代表文件已因全部抽空而删除），撤销时确认合集未被改动 */
  afterHash: string
  deletedSource: boolean
}

export interface PlacementRecord {
  id: string
  at: string
  moves: PlacementMoveRecord[]
  /** 合集抽取前的整文件快照索引 */
  backups?: PlacementBackupRecord[]
}

export interface PlacementLog {
  version: 2
  records: PlacementRecord[]
}

export function emptyPlacementLog(): PlacementLog {
  return { version: 2, records: [] }
}

function normalizeMove(m: any): PlacementMoveRecord | null {
  if (!m || typeof m !== 'object') return null
  if (typeof m.from !== 'string' || typeof m.to !== 'string') return null
  const kind: 'file' | 'collection' = m.kind === 'collection' ? 'collection' : 'file'
  const out: PlacementMoveRecord = { from: m.from, to: m.to, kind }
  if (Number.isInteger(m.entryIndex)) out.entryIndex = m.entryIndex
  if (typeof m.originalFile === 'string' && m.originalFile) out.originalFile = m.originalFile
  if (typeof m.writtenHash === 'string' && m.writtenHash) out.writtenHash = m.writtenHash
  return out
}

function normalizeRecord(r: any): PlacementRecord | null {
  if (!r || typeof r !== 'object' || !Array.isArray(r.moves)) return null
  const moves = r.moves.map(normalizeMove).filter((m: PlacementMoveRecord | null): m is PlacementMoveRecord => !!m)
  if (moves.length === 0) return null
  const backups: PlacementBackupRecord[] = []
  if (Array.isArray(r.backups)) {
    for (const b of r.backups) {
      if (!b || typeof b !== 'object') continue
      if (typeof b.sourcePath !== 'string' || typeof b.backupKey !== 'string') continue
      backups.push({
        sourcePath: b.sourcePath,
        backupKey: b.backupKey,
        afterHash: typeof b.afterHash === 'string' ? b.afterHash : '',
        deletedSource: b.deletedSource === true,
      })
    }
  }
  return {
    id: String(r.id || ''),
    at: String(r.at || ''),
    moves,
    backups,
  }
}

export async function loadPlacementLog(plugin: DataIO): Promise<PlacementLog> {
  try {
    const data = (await loadDataCached(plugin)) as Record<string, any> | null | undefined
    const raw = data?.[PLACEMENT_DATA_KEY]
    if (raw && typeof raw === 'object' && Array.isArray(raw.records) && (raw.version === 1 || raw.version === 2)) {
      const records = raw.records
        .map(normalizeRecord)
        .filter((r: PlacementRecord | null): r is PlacementRecord => !!r)
      return { version: 2, records }
    }
  } catch (err) {
    console.warn('[writing-desk] 读取落位日志失败', err)
  }
  return emptyPlacementLog()
}

export async function savePlacementLog(plugin: DataIO, log: PlacementLog): Promise<void> {
  const trimmed: PlacementLog = {
    version: 2,
    records: log.records.slice(0, MAX_PLACEMENT_RECORDS),
  }
  await savePluginDataKey(plugin, PLACEMENT_DATA_KEY, trimmed)
}

/** 收集某条记录用到的快照文件路径，用于日志裁剪 / 撤销完成后的清理。 */
export function collectBackupKeys(record: PlacementRecord | undefined | null): string[] {
  if (!record?.backups?.length) return []
  return record.backups.map((b) => b.backupKey).filter(Boolean)
}
