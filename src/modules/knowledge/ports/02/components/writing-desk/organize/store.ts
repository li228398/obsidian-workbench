import { loadDataCached, savePluginDataKey, type DataIO } from '../../../utils/dataLock'
import type { OrganizeLedger } from './types.ts'
import { emptyLedger } from './types.ts'

export const ORGANIZE_DATA_KEY = 'writingDeskOrganize'

function isLedger(v: any): v is OrganizeLedger {
  return !!v && typeof v === 'object' && v.version === 1 && Array.isArray(v.batches)
}

export async function loadOrganizeLedger(plugin: DataIO): Promise<OrganizeLedger> {
  try {
    const data = (await loadDataCached(plugin)) as Record<string, any> | null | undefined
    const raw = data?.[ORGANIZE_DATA_KEY]
    if (isLedger(raw)) {
      raw.baseline = raw.baseline && typeof raw.baseline === 'object' ? raw.baseline : null
      raw.baselineAt = typeof raw.baselineAt === 'string' ? raw.baselineAt : ''
      return raw
    }
  } catch (err) {
    console.warn('[writing-desk] 读取整理台账失败', err)
  }
  return emptyLedger()
}

export async function saveOrganizeLedger(plugin: DataIO, ledger: OrganizeLedger): Promise<void> {
  const trimmed: OrganizeLedger = {
    version: 1,
    baseline: ledger.baseline,
    baselineAt: ledger.baselineAt,
    batches: ledger.batches.slice(0, 30),
  }
  await savePluginDataKey(plugin, ORGANIZE_DATA_KEY, trimmed)
}