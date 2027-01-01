import { loadDataCached, savePluginDataKey, type DataIO } from '../../../utils/dataLock'

export const PLACEMENT_DATA_KEY = 'writingDeskPlacements'

export interface PlacementMoveRecord {
  from: string
  to: string
}

export interface PlacementRecord {
  id: string
  at: string
  moves: PlacementMoveRecord[]
}

export interface PlacementLog {
  version: 1
  records: PlacementRecord[]
}

export function emptyPlacementLog(): PlacementLog {
  return { version: 1, records: [] }
}

export async function loadPlacementLog(plugin: DataIO): Promise<PlacementLog> {
  try {
    const data = (await loadDataCached(plugin)) as Record<string, any> | null | undefined
    const raw = data?.[PLACEMENT_DATA_KEY]
    if (raw && typeof raw === 'object' && raw.version === 1 && Array.isArray(raw.records)) {
      const records = raw.records
        .filter((r: any) => r && typeof r === 'object' && Array.isArray(r.moves))
        .map((r: any) => ({
          id: String(r.id || ''),
          at: String(r.at || ''),
          moves: r.moves
            .filter((m: any) => m && typeof m.from === 'string' && typeof m.to === 'string')
            .map((m: any) => ({ from: m.from, to: m.to })),
        }))
        .filter((r: PlacementRecord) => r.moves.length > 0)
      return { version: 1, records }
    }
  } catch (err) {
    console.warn('[writing-desk] 读取落位日志失败', err)
  }
  return emptyPlacementLog()
}

export async function savePlacementLog(plugin: DataIO, log: PlacementLog): Promise<void> {
  const trimmed: PlacementLog = {
    version: 1,
    records: log.records.slice(0, 20),
  }
  await savePluginDataKey(plugin, PLACEMENT_DATA_KEY, trimmed)
}
