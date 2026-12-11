/**
 * 镜像的「立刻写一次」入口（轨道 A-1 尾巴，2026-12-06）。
 *
 * 为什么单独一个文件：`mirrorExport.ts` 故意不依赖 storage，避免 storage → mirrorExport
 * 的反向依赖成环；需要读块数据时由这里出面拉一次 `loadBlockData`。
 */
import type { Plugin } from 'obsidian'
import { loadBlockData } from '../core/storage'
import { writeMirror, type MirrorWriteResult } from './mirrorExport'
import { swallow } from '../utils/swallow'

/**
 * 立即把当前块数据投影成镜像。开关没开、或拿不到 adapter 时返回 null（不报错）。
 * 用户点开镜像开关后调用，避免「开了开关却要等下一次编辑才出现 .hb-mirror」。
 */
export async function exportMirrorNow(plugin: Plugin): Promise<MirrorWriteResult | null> {
  if (!(plugin as any)?.settings?.mirrorExportEnabled) return null
  const sink = (plugin as any).app?.vault?.adapter
  if (!sink || typeof sink.write !== 'function') return null
  try {
    const data = await loadBlockData(plugin)
    return await writeMirror(plugin, sink, Object.values(data || {}), Date.now())
  } catch (e) {
    swallow('services/mirrorExportRunner:run', e)
    return null
  }
}
