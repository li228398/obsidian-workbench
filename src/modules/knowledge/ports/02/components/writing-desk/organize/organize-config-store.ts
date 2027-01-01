// 整理台 · 规则配置持久化（独立键，避免改动大设置桶结构）。
import { loadDataCached, savePluginDataKey, type DataIO } from '../../../utils/dataLock'
import { DEFAULT_ORGANIZE_CONFIG, normalizeOrganizeConfig, type OrganizeDeskConfig } from './organize-config.ts'

export const ORGANIZE_CONFIG_DATA_KEY = 'writingDeskOrganizeConfig'

function cloneDefault(): OrganizeDeskConfig {
  return { ...DEFAULT_ORGANIZE_CONFIG, blockedZones: [...DEFAULT_ORGANIZE_CONFIG.blockedZones] }
}

export async function loadOrganizeConfig(plugin: DataIO): Promise<OrganizeDeskConfig> {
  try {
    const data = (await loadDataCached(plugin)) as Record<string, any> | null | undefined
    const raw = data?.[ORGANIZE_CONFIG_DATA_KEY]
    if (raw && typeof raw === 'object') return normalizeOrganizeConfig(raw)
  } catch (err) {
    console.warn('[writing-desk] 读取整理台规则失败，使用默认规则', err)
  }
  return cloneDefault()
}

export async function saveOrganizeConfig(plugin: DataIO, config: OrganizeDeskConfig): Promise<OrganizeDeskConfig> {
  const normalized = normalizeOrganizeConfig(config)
  await savePluginDataKey(plugin, ORGANIZE_CONFIG_DATA_KEY, normalized)
  return normalized
}
