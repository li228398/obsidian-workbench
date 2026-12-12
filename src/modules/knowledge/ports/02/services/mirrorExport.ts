/**
 * 外部 App 只读镜像（轨道 A，2026-12-06）。
 *
 * 目的：手机端 / 外部工具要读高亮块数据时，不去碰 `.obsidian` 里的插件数据，
 * 而是读 vault 根目录下这份**投影过**的镜像。
 *
 * 三条硬约束：
 *   1. 只投白名单字段。`content`（笔记原文）与 `note`（私房批注）**绝不进镜像**——
 *      插件自己的 block-store 里它们与块同层落盘，照搬等于把正文发给外部 App。
 *   2. 只读镜像：本模块只写 `.hb-mirror/`，不读回、不写回任何笔记或插件数据。
 *   3. 内容不变就不写盘：整库投影先算一次 sourceHash，没变直接返回；
 *      变了下也只重写「内容真的变了」的分片，避免每次编辑都全量重写。
 *
 * 分片：按 filePath 哈希分成 SHARD_COUNT 个 `shards/f00.json … f15.json`，
 * 这样改一个文件只影响一个分片（实测单块约 180B，1000 块 ≈ 180KB，16 片各 ≈ 11KB）。
 */

import { swallow } from '../utils/swallow'
import type { HighlightBlock } from '../types'

export const MIRROR_SCHEMA_VERSION = 2
export const MIRROR_DIR = '.hb-mirror'
export const MIRROR_INDEX_FILE = 'index.json'
export const MIRROR_SHARD_DIR = 'shards'
export const MIRROR_SHARD_COUNT = 16

/** 写进镜像的块：只有这些字段可以被外部 App 看到 */
export interface MirrorBlock {
  id: string
  title?: string
  tags: string[]
  theme?: string
  filePath: string
  fileName: string
  lineNumber: number
  createdAt: number
  updatedAt: number
  fileModifiedAt?: number
}

export interface MirrorFileEntry {
  path: string
  name: string
  blockCount: number
  shard: string
}

export interface MirrorIndex {
  schemaVersion: number
  generatedAt: number
  sourceHash: string
  blockCount: number
  fileCount: number
  /** 镜像里没有正文：显式声明，消费方据此决定要不要另想办法拿原文 */
  excludes: string[]
  /**
   * 每个分片的校验和（分片文件名的 JSON 字符串的 FNV-1a 32 位）。
   * 只是「完整性」不是「安全性」：能发现被同步工具截断/手工改过，
   * 不能防伪造（没有密钥）。消费方读完一片算一遍对比即可。
   */
  checksums: Record<string, string>
  checksumAlgorithm: 'fnv1a32'
  files: MirrorFileEntry[]
}

export interface MirrorSnapshot {
  index: Omit<MirrorIndex, 'generatedAt'>
  shards: Record<string, MirrorBlock[]>
}

/** 白名单投影。`content` / `note` 在这里被丢掉，不是「后续再过滤」。 */
export function projectBlock(block: Partial<HighlightBlock>): MirrorBlock | null {
  const id = typeof block.id === 'string' ? block.id : ''
  if (!id) return null
  const filePath = typeof block.filePath === 'string' ? block.filePath : ''
  return {
    id,
    title: typeof block.title === 'string' && block.title ? block.title : undefined,
    tags: Array.isArray(block.tags) ? block.tags.filter((t): t is string => typeof t === 'string') : [],
    theme: typeof block.theme === 'string' && block.theme ? block.theme : undefined,
    filePath,
    fileName: typeof block.fileName === 'string' && block.fileName ? block.fileName : (filePath.split('/').pop() || ''),
    lineNumber: typeof block.lineNumber === 'number' ? block.lineNumber : 0,
    createdAt: typeof block.createdAt === 'number' ? block.createdAt : 0,
    updatedAt: typeof block.updatedAt === 'number' ? block.updatedAt : (typeof block.createdAt === 'number' ? block.createdAt : 0),
    fileModifiedAt: typeof block.fileModifiedAt === 'number' ? block.fileModifiedAt : undefined,
  }
}

/** 分片键：同一个文件（或同一路径）永远落在同一个分片，改文件只重写这一片 */
export function shardNameOf(filePath: string, count = MIRROR_SHARD_COUNT): string {
  let h = 2166136261
  const s = filePath || ''
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  const idx = Math.abs(h) % count
  return `f${String(idx).padStart(2, '0')}.json`
}

/** FNV-1a 32 位，仅用于「内容有没有变」的快速指纹，不做安全用途 */
export function fingerprint(text: string): string {
  let h = 2166136261
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return (h >>> 0).toString(16).padStart(8, '0')
}

/**
 * 把块表投影成「索引 + 16 个分片」。
 * 顺序稳定（块按 id、文件按 path 排序），保证同样的输入产出同样的 JSON —— 指纹才有意义。
 */
export function buildMirror(blocks: Array<Partial<HighlightBlock>>): MirrorSnapshot {
  const projected: MirrorBlock[] = []
  for (const b of blocks) {
    const p = projectBlock(b)
    if (p) projected.push(p)
  }
  projected.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))

  const shardMap = new Map<string, MirrorBlock[]>()
  const fileMap = new Map<string, MirrorFileEntry>()
  for (const blk of projected) {
    const shard = shardNameOf(blk.filePath)
    const arr = shardMap.get(shard)
    if (arr) arr.push(blk)
    else shardMap.set(shard, [blk])

    const f = fileMap.get(blk.filePath)
    if (f) f.blockCount++
    else fileMap.set(blk.filePath, { path: blk.filePath, name: blk.fileName, blockCount: 1, shard })
  }

  const shards: Record<string, MirrorBlock[]> = {}
  for (const [name, arr] of shardMap) shards[name] = arr

  const files = [...fileMap.values()].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))

  // 校验和与写盘时用同一份 JSON 字符串算：分片在盘上长什么样，指纹就是什么样。
  // 空分片不出现（shards 只含真实有块的分片），index 里也就不会列出空片。
  const checksums: Record<string, string> = {}
  for (const [name, arr] of Object.entries(shards)) checksums[name] = fingerprint(JSON.stringify(arr))

  const sourceHash = fingerprint(JSON.stringify(shards))
  return {
    index: {
      schemaVersion: MIRROR_SCHEMA_VERSION,
      sourceHash,
      blockCount: projected.length,
      fileCount: files.length,
      excludes: ['content', 'note'],
      checksums,
      checksumAlgorithm: 'fnv1a32',
      files,
    },
    shards,
  }
}

/** 最小写入接口，便于测试；真实实现是 `App['vault']['adapter']` 的那几个方法 */
export interface MirrorSink {
  exists(path: string): Promise<boolean>
  mkdir(path: string): Promise<void>
  write(path: string, data: string): Promise<void>
  /** 可选：删文件。只用于清掉「这次快照里已经没有」的旧分片；缺省则跳过清理。 */
  remove?(path: string): Promise<void>
  /** 可选：列目录。Obsidian 的 DataAdapter.list 返回 { files, folders }，files 是完整路径。 */
  list?(path: string): Promise<{ files: string[]; folders?: string[] }>
}

export interface MirrorWriteResult {
  skipped: boolean
  reason?: 'disabled' | 'empty' | 'unchanged'
  writtenShards: number
  bytes: number
  /** 本次删掉的过期分片数（块整体消失 / 某文件被删空时 > 0） */
  removedShards?: number
}

/** 每个插件实例记住上次写过的分片指纹，用来只重写变了的那几片 */
const lastShardHash = new WeakMap<object, { sourceHash: string; shards: Record<string, string> }>()

/**
 * 写镜像。返回写了几片、多少字节；`unchanged` 表示这次什么都没写。
 * 任何异常都被吞掉（镜像坏了不能影响插件本身），用 `swallow` 记一笔。
 */
const SHARD_FILE_RE = /^f\d+\.json$/

/**
 * 删掉「这次快照里已经没有」的旧分片。
 * 旧实现块数归零就整段跳过，index 与分片全留在盘上；某个文件被删空时同理，
 * 留下一个幽灵分片，按目录遍历的消费方会读到已经不存在的块。
 * sink 没提供 list/remove（比如测试桩或别的宿主）时跳过，不报错。
 */
async function pruneStaleShards(sink: MirrorSink, keep: Set<string>): Promise<number> {
  if (typeof sink.list !== 'function' || typeof sink.remove !== 'function') return 0
  let listed: { files: string[] } | null = null
  try {
    listed = await sink.list(`${MIRROR_DIR}/${MIRROR_SHARD_DIR}`)
  } catch (e) {
    swallow('services/mirrorExport:list', e)
    return 0
  }
  let removed = 0
  for (const full of listed?.files || []) {
    const name = String(full).split('/').pop() || ''
    if (!SHARD_FILE_RE.test(name) || keep.has(name)) continue
    try {
      await sink.remove(full)
      removed++
    } catch (e) {
      swallow('services/mirrorExport:remove', e)
    }
  }
  return removed
}

export async function writeMirror(
  pluginKey: object,
  sink: MirrorSink,
  blocks: Array<Partial<HighlightBlock>>,
  now: number = Date.now()
): Promise<MirrorWriteResult> {
  const snapshot = buildMirror(blocks)
  const isEmpty = snapshot.index.blockCount === 0

  // 空库且盘上还没有镜像：一个文件都不建（别在纯空库的 vault 根部造出 .hb-mirror）。
  // 盘上已经有镜像时不走这条——那说明块是被删光的，得把旧内容清干净。
  let mirrorExists = false
  try {
    mirrorExists = await sink.exists(MIRROR_DIR)
  } catch (e) {
    swallow('services/mirrorExport:exists', e)
  }
  if (isEmpty && !mirrorExists) {
    return { skipped: true, reason: 'empty', writtenShards: 0, bytes: 0 }
  }

  const prev = lastShardHash.get(pluginKey)
  if (prev && prev.sourceHash === snapshot.index.sourceHash) {
    return { skipped: true, reason: 'unchanged', writtenShards: 0, bytes: 0 }
  }

  let writtenShards = 0
  let removedShards = 0
  let bytes = 0
  const shardHashes: Record<string, string> = {}

  try {
    if (!mirrorExists) await sink.mkdir(MIRROR_DIR)
    const shardDir = `${MIRROR_DIR}/${MIRROR_SHARD_DIR}`
    if (!(await sink.exists(shardDir))) await sink.mkdir(shardDir)

    for (const [name, arr] of Object.entries(snapshot.shards)) {
      const json = JSON.stringify(arr)
      shardHashes[name] = fingerprint(json)
      if (prev && prev.shards[name] === shardHashes[name]) continue
      await sink.write(`${shardDir}/${name}`, json)
      writtenShards++
      bytes += json.length
    }

    removedShards = await pruneStaleShards(sink, new Set(Object.keys(snapshot.shards)))

    // 空态也写 index（blockCount 0 / files [] / checksums {}）：消费方读 index 就知道
    // 「现在是空的」，而不是读到上一次的旧清单。
    const index: MirrorIndex = { ...snapshot.index, generatedAt: now }
    const indexJson = JSON.stringify(index, null, 2)
    await sink.write(`${MIRROR_DIR}/${MIRROR_INDEX_FILE}`, indexJson)
    bytes += indexJson.length
  } catch (e) {
    swallow('services/mirrorExport:write', e)
    return { skipped: false, reason: undefined, writtenShards, bytes, removedShards }
  }

  lastShardHash.set(pluginKey, { sourceHash: snapshot.index.sourceHash, shards: shardHashes })
  return { skipped: false, writtenShards, bytes, removedShards }
}

/** 测试/切换 vault 用：清掉「上次写过什么」的记忆，下次必写 */
export function forgetMirrorState(pluginKey: object): void {
  lastShardHash.delete(pluginKey)
}

/** 去抖句柄：同一插件 2s 内的多次保存合并成一次写镜像 */
const pendingTimers = new WeakMap<object, number>()

interface MirrorHost {
  settings?: { mirrorExportEnabled?: boolean }
  app?: { vault?: { adapter?: MirrorSink } }
}

/**
 * 块数据保存后的入口：开关关着就什么都不做；开着则 2s 去抖后写一次镜像。
 * 不 await、不阻塞保存链路；写失败只记日志（镜像坏了不能影响插件本身）。
 */
export function scheduleMirrorExport(host: MirrorHost, blocks: Array<Partial<HighlightBlock>>, delay = 2000): void {
  if (!host?.settings?.mirrorExportEnabled) return
  const sink = host.app?.vault?.adapter
  if (!sink || typeof sink.write !== 'function') return

  const old = pendingTimers.get(host)
  if (old) window.clearTimeout(old)
  const timer = window.setTimeout(() => {
    pendingTimers.delete(host)
    void writeMirror(host, sink, blocks)
  }, delay)
  pendingTimers.set(host, timer)
}

/** 卸载时清掉还没触发的去抖，避免插件禁用后还写盘 */
export function cancelScheduledMirror(host: object): void {
  const old = pendingTimers.get(host)
  if (old) {
    window.clearTimeout(old)
    pendingTimers.delete(host)
  }
}
