/**
 * 写作台 · 稿件分支存储 IO（_分支/<分支名>.json + _正稿.json）
 * 豆包工作 · 2026-12-24
 *
 * 纪律：分支 JSON 不是笔记（.json 不进 Obsidian 索引）；写正文一律走 vault.modify / vault.create，
 * 写完在调用侧 reload，保证编辑器与缓存同步。
 */
import type { App } from 'obsidian'
import { withFileWriteLock } from '../../../core/fileLock'
import {
  branchDirOf,
  branchFileOf,
  MAIN_BACKUP_FILE,
  parseBranchRecord,
  serializeBranch,
  sanitizeBranchName,
} from './branchModel.ts'
import type { BranchRecord } from './types.ts'

type AppLike = App

function normFolder(folderPath: string): string {
  return folderPath.replace(/\\/g, '/').replace(/\/+$/, '')
}

async function ensureDir(app: AppLike, dir: string): Promise<void> {
  const adapter = app.vault.adapter as any
  if (await adapter.exists(dir)) return
  try { await adapter.mkdir(dir) } catch { /* 并发已创建 */ }
}

/** 原子写：先写临时文件再改名；失败退化为直写（不丢内容优先） */
async function writeText(app: AppLike, path: string, text: string): Promise<void> {
  const adapter = app.vault.adapter as any
  const parent = path.replace(/\/[^/]+$/, '')
  if (parent) await ensureDir(app, parent)
  const tmp = `${path}.tmp`
  try {
    await adapter.write(tmp, text)
    try {
      await adapter.rename(tmp, path)
      return
    } catch {
      try { await adapter.remove(tmp) } catch { /* 忽略 */ }
    }
  } catch { /* 退化为直写 */ }
  await adapter.write(path, text)
}

async function readText(app: AppLike, path: string): Promise<string | null> {
  const adapter = app.vault.adapter as any
  try {
    if (!(await adapter.exists(path))) return null
    return String(await adapter.read(path))
  } catch {
    return null
  }
}

export function newBranchId(): string {
  return `br_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`
}

export function newVersionId(): string {
  return `v_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`
}

/** 读取全部分支记录（自动跳过 _正稿.json 与损坏 JSON） */
export async function loadBranchRecords(app: AppLike, folderPath: string): Promise<BranchRecord[]> {
  const folder = normFolder(folderPath)
  const dir = branchDirOf(folder)
  const adapter = app.vault.adapter as any
  if (!(await adapter.exists(dir))) return []
  let listing: { files?: string[] } = {}
  try { listing = await adapter.list(dir) } catch { return [] }
  const out: BranchRecord[] = []
  for (const rel of listing.files ?? []) {
    const name = rel.split('/').pop() ?? rel
    if (!name.endsWith('.json') || name === MAIN_BACKUP_FILE || name.endsWith('.tmp')) continue
    const raw = await readText(app, rel)
    if (raw == null) continue
    const rec = parseBranchRecord(raw)
    if (rec) out.push({ ...rec, files: rec.files })
  }
  return out
}

export async function writeBranchRecord(app: AppLike, folderPath: string, record: BranchRecord): Promise<void> {
  const folder = normFolder(folderPath)
  const safe: BranchRecord = { ...record, name: sanitizeBranchName(record.name) }
  await withFileWriteLock(branchFileOf(folder, safe.name), () => writeText(app, branchFileOf(folder, safe.name), serializeBranch(safe)))
}

export async function deleteBranchFile(app: AppLike, folderPath: string, name: string): Promise<void> {
  const adapter = app.vault.adapter as any
  const path = branchFileOf(normFolder(folderPath), name)
  try { if (await adapter.exists(path)) await adapter.remove(path) } catch { /* 删除失败不致命 */ }
}

export async function renameBranchFile(app: AppLike, folderPath: string, oldName: string, newName: string): Promise<void> {
  const adapter = app.vault.adapter as any
  const folder = normFolder(folderPath)
  const from = branchFileOf(folder, oldName)
  const to = branchFileOf(folder, newName)
  if (from === to) return
  try { await adapter.rename(from, to); return } catch { /* 退化为读-写-删 */ }
  const raw = await readText(app, from)
  if (raw == null) return
  await writeText(app, to, raw)
  try { await adapter.remove(from) } catch { /* ignore */ }
}

export async function readMainBackup(app: AppLike, folderPath: string): Promise<Record<string, string> | null> {
  const raw = await readText(app, `${branchDirOf(normFolder(folderPath))}/${MAIN_BACKUP_FILE}`)
  if (raw == null) return null
  try {
    const obj = JSON.parse(raw)
    if (!obj || typeof obj !== 'object') return null
    const files: Record<string, string> = {}
    for (const [k, v] of Object.entries(obj)) if (typeof v === 'string') files[k] = v
    return files
  } catch {
    return null
  }
}

export async function saveMainBackup(app: AppLike, folderPath: string, files: Record<string, string>): Promise<void> {
  const path = `${branchDirOf(normFolder(folderPath))}/${MAIN_BACKUP_FILE}`
  await withFileWriteLock(path, () => writeText(app, path, JSON.stringify(files, null, 2)))
}

/** 读作品顶层正文：_项目.md + 其余 .md（不含 _想法.md，不含子文件夹与 _分支） */
export async function readProjectBody(app: AppLike, folderPath: string): Promise<Record<string, string>> {
  const folder = normFolder(folderPath)
  const adapter = app.vault.adapter as any
  const files: Record<string, string> = {}
  let listing: { files?: string[] } = {}
  try { listing = await adapter.list(folder) } catch { return files }
  for (const full of listing.files ?? []) {
    const base = full.split('/').pop() ?? full
    if (!base.toLowerCase().endsWith('.md')) continue
    if (base === '_想法.md') continue
    const raw = await readText(app, full)
    if (raw != null) files[base] = raw
  }
  return files
}

export async function readOneWorkFile(app: AppLike, folderPath: string, rel: string): Promise<string | null> {
  return readText(app, `${normFolder(folderPath)}/${rel}`)
}

/** 把编辑器里未保存的改动落盘，再切换分支 */
export async function flushEditors(app: AppLike): Promise<void> {
  try {
    const leaves = (app.workspace as any)?.getLeavesOfType?.('markdown') ?? []
    for (const leaf of leaves) {
      const view: any = leaf?.view
      if (view && typeof view.save === 'function') {
        try { await view.save() } catch { /* 单个编辑器保存失败不阻断 */ }
      }
    }
  } catch { /* 无工作区时忽略 */ }
}

/** 写正文工作文件：已存在走 vault.modify，不存在走 vault.create */
export async function writeBodyFiles(app: AppLike, folderPath: string, files: Record<string, string>): Promise<void> {
  const folder = normFolder(folderPath)
  for (const [rel, content] of Object.entries(files)) {
    const path = `${folder}/${rel}`
    await withFileWriteLock(path, async () => {
      try {
        const existing: any = app.vault.getAbstractFileByPath(path)
        if (existing && typeof existing.basename === 'string') {
          await app.vault.modify(existing, content)
        } else {
          await app.vault.create(path, content)
        }
      } catch {
        // vault 索引滞后时兜底走 adapter
        await writeText(app, path, content)
      }
    })
  }
}