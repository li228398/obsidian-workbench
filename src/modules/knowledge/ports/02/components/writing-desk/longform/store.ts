import { loadDataCached, savePluginDataKey, type DataIO } from '../../../utils/dataLock'
import type { LongformState } from './types.ts'

export const LONGFORM_STATE_KEY = 'writingDeskLongform'

export async function loadLongformState(plugin: DataIO): Promise<LongformState> {
  try {
    const data = (await loadDataCached(plugin)) as Record<string, any> | null | undefined
    const raw = data?.[LONGFORM_STATE_KEY]
    return {
      lastProjectPath: typeof raw?.lastProjectPath === 'string' ? raw.lastProjectPath : '',
      lastChapterPath: typeof raw?.lastChapterPath === 'string' ? raw.lastChapterPath : '',
    }
  } catch (err) {
    console.warn('[writing-desk] 读取长文写作状态失败', err)
    return { lastProjectPath: '', lastChapterPath: '' }
  }
}

export async function saveLongformState(plugin: DataIO, state: LongformState): Promise<void> {
  await savePluginDataKey(plugin, LONGFORM_STATE_KEY, {
    lastProjectPath: state.lastProjectPath,
    lastChapterPath: state.lastChapterPath,
  })
}