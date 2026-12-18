import { loadDataCached, savePluginDataKey, type DataIO } from '../../../utils/dataLock'
import type { CollectUndoRecord, OutlineBasket } from './types.ts'
import { emptyBasket } from './types.ts'
import { emptyBasketGuard } from './outline-index.ts'

export const OUTLINE_BASKET_KEY = 'writingDeskOutlineBasket'
export const OUTLINE_UNDO_KEY = 'writingDeskOutlineCollectUndo'
export const OUTLINE_UNDO_MAX = 5

export async function loadOutlineBasket(plugin: DataIO): Promise<OutlineBasket> {
  try {
    const data = (await loadDataCached(plugin)) as Record<string, any> | null | undefined
    return emptyBasketGuard(data?.[OUTLINE_BASKET_KEY] ?? emptyBasket())
  } catch (err) {
    console.warn('[writing-desk] 读取大纲收集篮失败', err)
    return emptyBasket()
  }
}

export async function saveOutlineBasket(plugin: DataIO, basket: OutlineBasket): Promise<void> {
  await savePluginDataKey(plugin, OUTLINE_BASKET_KEY, {
    version: 1,
    targetPath: basket.targetPath,
    items: basket.items,
  })
}

export async function loadCollectUndoStack(plugin: DataIO): Promise<CollectUndoRecord[]> {
  try {
    const data = (await loadDataCached(plugin)) as Record<string, any> | null | undefined
    const raw = data?.[OUTLINE_UNDO_KEY]
    if (!Array.isArray(raw)) return []
    return raw.filter((r: any) => r && typeof r === 'object' && Array.isArray(r.files)).slice(0, OUTLINE_UNDO_MAX)
  } catch (err) {
    console.warn('[writing-desk] 读取大纲归集撤销栈失败', err)
    return []
  }
}

export async function saveCollectUndoStack(plugin: DataIO, stack: CollectUndoRecord[]): Promise<void> {
  await savePluginDataKey(plugin, OUTLINE_UNDO_KEY, stack.slice(0, OUTLINE_UNDO_MAX))
}