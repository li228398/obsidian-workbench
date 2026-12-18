/**
 * 长文写作 · 随时捕获想法（命令面板 / 编辑器右键）
 *
 * 为什么单独一个文件而不复用 service.ts：service 的入参是 obsidian `App`，
 * 而模块壳手里只有 `KnowledgeAppPort`（窄面门面，纪律不许把真 App 漏进模块）。
 * 这里只声明"够用的最小面"，让命令入口与工作台内的捕获写同一份 `_想法.md` 契约。
 */
import { appendIdeaLine, formatIdeaTimestamp } from './model.ts'
import { IDEAS_FILE } from './types.ts'

interface CaptureVault {
  getAbstractFileByPath(path: string): unknown
  read(file: never): Promise<string>
  create(path: string, data: string): Promise<unknown>
  process(file: never, fn: (data: string) => string): Promise<string>
}

export interface CapturePort {
  vault: CaptureVault
}

export interface CaptureResult {
  ok: boolean
  /** 成功时是 `_想法.md` 的路径 */
  path: string
  message: string
}

/** 作品名 = 作品文件夹名（与长文工作台顶部显示一致）。 */
export function projectNameOf(folderPath: string): string {
  const parts = folderPath.split('/').filter(Boolean)
  return parts.length > 0 ? parts[parts.length - 1] : folderPath
}

/**
 * 往指定作品的想法收件箱追加一条（`_想法.md` 不存在则新建）。
 * 与工作台内输入框走同一个 `appendIdeaLine`，格式完全一致。
 */
export async function appendIdeaWithPort(
  port: CapturePort,
  folderPath: string,
  text: string,
  source?: string,
): Promise<CaptureResult> {
  const clean = text.replace(/\s+/g, ' ').trim()
  if (!clean) return { ok: false, path: '', message: '想法是空的，没有写入' }
  if (!folderPath.trim()) return { ok: false, path: '', message: '还没有当前作品' }
  const path = `${folderPath.replace(/\/+$/, '')}/${IDEAS_FILE}`
  const timeText = formatIdeaTimestamp(new Date())
  const existing = port.vault.getAbstractFileByPath(path)
  if (!existing) {
    await port.vault.create(path, appendIdeaLine('', clean, timeText, source))
    return { ok: true, path, message: '已新建想法收件箱并记下这一条' }
  }
  await port.vault.process(existing as never, (raw) => appendIdeaLine(raw, clean, timeText, source))
  return { ok: true, path, message: '已记入想法收件箱' }
}