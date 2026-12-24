// 豆包工作 · V5.0 写作台「修订与交付」历史桥（knowledge 模块读 01 快照后端，只做胶水）
// 不直接 import 01 内部 store：通过 changelog 模块暴露的宿主取 changeSource（快照后端），
// 记里程碑走 SnapshotBackend.snapshotMilestone（强制留版 + 标签），看历史打开 01 既有 FileHistoryModal。
import type { ModuleContext } from "../../core/modules/contract.ts";
import type { WritingHistoryBridgeLike } from "./ports/02/types.ts";
import { getLegacyChangelogHost } from "../changelog/index.ts";

interface SnapshotSourceLike {
  getFileHistory?: (path: string) => Promise<{
    versions?: Array<{ ref: string; timestamp: string; message?: string; words?: number; hasContent?: boolean; versionNo?: number }>
  }>
  snapshotCurrent?: (path: string) => Promise<void>
  snapshotMilestone?: (path: string, label: string) => Promise<boolean>
  getFileContent?: (ref: string, path: string) => Promise<string>
  restoreVersion?: (ref: string, path: string) => Promise<void>
}

interface ChangelogHostLike {
  changeSource?: SnapshotSourceLike | null
  store?: unknown
}

function resolveSource(): { host: ChangelogHostLike | null; src: SnapshotSourceLike | null } {
  try {
    const host = getLegacyChangelogHost() as unknown as ChangelogHostLike | null
    const src = (host?.changeSource ?? null) as SnapshotSourceLike | null
    const ok = !!src && typeof src.getFileHistory === "function"
    return { host: host ?? null, src: ok ? src : null }
  } catch {
    return { host: null, src: null }
  }
}

export function createWritingHistoryBridge(ctx: ModuleContext, app: any): WritingHistoryBridgeLike {
  return {
    isAvailable(): boolean {
      return !!resolveSource().src
    },

    async captureSnapshot(path: string, label?: string): Promise<{ ok: boolean; detail?: string }> {
      const { src } = resolveSource()
      if (!src) return { ok: false, detail: "版本历史后端尚未就绪" }
      const clean = String(label ?? "").trim().slice(0, 120) || "里程碑"
      try {
        if (typeof src.snapshotMilestone === "function") {
          const ok = await src.snapshotMilestone(path, clean)
          return ok ? { ok: true, detail: clean } : { ok: false, detail: "章节文件不存在，未记录里程碑" }
        }
        if (typeof src.snapshotCurrent === "function") {
          await src.snapshotCurrent(path)
          return { ok: true, detail: clean }
        }
        return { ok: false, detail: "当前历史后端不支持手动快照" }
      } catch (err) {
        ctx.log(`[writing-history] 记里程碑失败：${String(err)}`)
        return { ok: false, detail: `记里程碑失败：${String(err)}` }
      }
    },

    async listFileHistory(path: string) {
      const { src } = resolveSource()
      if (!src || typeof src.getFileHistory !== "function") return []
      try {
        const h = await src.getFileHistory(path)
        return (h?.versions ?? []).map((v) => ({
          ref: String(v.ref ?? ""),
          timestamp: String(v.timestamp ?? ""),
          message: typeof v.message === "string" ? v.message : undefined,
          words: Number(v.words ?? 0),
          hasContent: v.hasContent !== false,
          versionNo: typeof v.versionNo === "number" ? v.versionNo : undefined,
        }))
      } catch (err) {
        ctx.log(`[writing-history] 读取版本历史失败：${String(err)}`)
        return []
      }
    },

    openHistoryModal(path: string): void {
      const { host, src } = resolveSource()
      if (!host || !src) return
      void import("../changelog/ports/01/ui/file-history-modal.ts")
        .then((m) => {
          const ModalCtor = m.FileHistoryModal as unknown as new (...args: unknown[]) => { open(): void }
          const modal = new ModalCtor(app, src, path, host.store, undefined, host)
          modal.open()
        })
        .catch((err) => {
          ctx.log(`[writing-history] 打开版本历史失败：${String(err)}`)
        })
    },

    async getVersionContent(path: string, ref: string): Promise<string | null> {
      const { src } = resolveSource()
      if (!src || typeof src.getFileContent !== "function") return null
      try {
        const text = await src.getFileContent(ref, path)
        return typeof text === "string" ? text : null
      } catch (err) {
        ctx.log(`[writing-history] 读取版本内容失败：${String(err)}`)
        return null
      }
    },

    async restoreVersion(path: string, ref: string): Promise<{ ok: boolean; detail?: string }> {
      const { src } = resolveSource()
      if (!src || typeof src.restoreVersion !== "function") {
        return { ok: false, detail: "版本历史后端尚未就绪" }
      }
      try {
        // 恢复链：先固化当前内容成一条新快照（自动备份），再写入旧版；不满意可再从历史恢复回来。
        if (typeof src.snapshotCurrent === "function") await src.snapshotCurrent(path)
        await src.restoreVersion(ref, path)
        return { ok: true }
      } catch (err) {
        ctx.log(`[writing-history] 恢复版本失败：${String(err)}`)
        return { ok: false, detail: `恢复版本失败：${String(err)}` }
      }
    },
  }
}