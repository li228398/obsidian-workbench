#!/usr/bin/env node
/**
 * 样例快照生成器（只读原型）
 *
 * 用途：插件侧还没产出 snapshot.json（规格 §9.1 的 D1）之前，
 *       用这份脚本从测试库生成一份符合 v2 契约的样例，供 App 独立开发/验收。
 *
 * 安全：只读取库内文件与插件缓存，**不写入库目录、不写入插件目录**。
 *       产物只写到自己的工程目录 app/sample/snapshot.json。
 *
 * 用法：
 *   node tools/build-snapshot.mjs "<vault 根目录>" [--out <路径>] [--max-total-mb 20]
 */

import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'

/* ------------------------------------------------------------------ 常量 */

const PLUGIN_ID = 'obsidian-highlight-blocks'
const SHARD_PREFIX = 'f_'
const SCHEMA_VERSION = 1

// 体积三档（规格 §3.4）
const TIER_NORMAL_MB = 5
const TIER_DROP_DOCS_MB = 20
// 单篇正文上限，超过则 truncated=true 并记 warning（契约值：插件 snapshotContract.ts 的 MAX_DOC_TEXT_CHARS，规格 §3.2）
const MAX_DOC_CHARS = 200_000
// context.before / after 上限（规格 §3.2）
const MAX_CONTEXT_CHARS = 300

/* ------------------------------------------------------------------ 工具 */

const sha256 = (t) => crypto.createHash('sha256').update(t, 'utf8').digest('hex')
const exists = (p) => { try { fs.statSync(p); return true } catch { return false } }
const isDir = (p) => { try { return fs.statSync(p).isDirectory() } catch { return false } }
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''))
const mb = (bytes) => (bytes / 1024 / 1024)

const pad = (n) => String(n).padStart(2, '0')
const dayKey = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` }

/**
 * 字数口径：逐字照抄 utils/helpers.ts:186-211（规格 §2.3）
 * 注意：02-snapshot.contract.ts:125-137 那版是「非空白字符数」，是错的，不要用。
 */
const CJK_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af]/g
const WORD_RE = /[A-Za-z]+/g
const NUM_RE = /[0-9]+/g

function countCharacters(str) {
  if (!str || typeof str !== 'string') return 0
  const cleaned = str
    .replace(/^>\s?/gm, '')
    .replace(/^#+\s?/gm, '')
    .replace(/^[-*+]\s/gm, '')
    .replace(/^\d+\.\s/gm, '')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/\*(.+?)\*/g, '$1')
    .replace(/~~(.+?)~~/g, '$1')
    .replace(/`{1,3}[^`]*`{1,3}/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/!\[.*?\]\([^)]+\)/g, '')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/\{\{[^}]+\}\}/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!cleaned) return 0
  const cjk = (cleaned.match(CJK_RE) || []).length
  const words = (cleaned.match(WORD_RE) || []).length
  const nums = (cleaned.match(NUM_RE) || []).length
  return cjk + words + nums
}

/** 增量时间轴口径（规格 §2.3）：createdAt > 0 ? createdAt : parseInt(id.split('-')[1]) * 1000 */
function getBlockCreatedAt(b) {
  if (b.createdAt && b.createdAt > 0) return b.createdAt
  if (b.id && b.id.startsWith('hl-')) {
    const ts = parseInt(b.id.split('-')[1], 10)
    if (!Number.isNaN(ts) && ts > 0) return ts * 1000
  }
  return 0
}

/* --------------------------------------------------- 定位插件目录（按 id） */

function findPluginDir(vault) {
  const pluginsDir = path.join(vault, '.obsidian', 'plugins')
  if (!isDir(pluginsDir)) throw new Error('找不到 .obsidian/plugins，路径可能不是库根目录')
  for (const name of fs.readdirSync(pluginsDir)) {
    const mf = path.join(pluginsDir, name, 'manifest.json')
    if (!exists(mf)) continue
    try {
      const m = readJson(mf)
      if (m.id === PLUGIN_ID) return { dir: path.join(pluginsDir, name), version: m.version, folder: name }
    } catch { /* 坏 manifest 跳过 */ }
  }
  throw new Error(`未找到 id=${PLUGIN_ID} 的插件（目录名不固定，已按 id 反查仍失败）`)
}

/* ------------------------------------------------------------- 读插件缓存 */

function loadStatic(pluginDir, log) {
  const shardDir = path.join(pluginDir, 'block-store')
  if (isDir(shardDir)) {
    const files = fs.readdirSync(shardDir).filter((f) => f.startsWith(SHARD_PREFIX) && f.endsWith('.json'))
    const merged = { version: 2, lastUpdated: 0, files: {}, blocks: {} }
    let ok = 0, bad = 0
    for (const f of files) {
      try {
        const s = readJson(path.join(shardDir, f))
        Object.assign(merged.files, s.files || {})
        Object.assign(merged.blocks, s.blocks || {})
        merged.lastUpdated = Math.max(merged.lastUpdated, s.lastUpdated || 0)
        ok++
      } catch { bad++ }
    }
    log.push(`模式：分片（block-store/）共 ${files.length} 片，成功 ${ok}，损坏 ${bad}`)
    return { data: merged, mode: 'shards' }
  }
  log.push('模式：单体（blocks-cache.json）')
  return { data: readJson(path.join(pluginDir, 'blocks-cache.json')), mode: 'monolith' }
}

function loadDynamic(pluginDir, log) {
  const f = path.join(pluginDir, 'dynamic-data.json')
  if (!exists(f)) { log.push('dynamic-data.json 缺失 → meta 为空'); return { version: null, blocks: {}, deletedBlocks: [] } }
  const d = readJson(f)
  log.push(`动态元数据：${Object.keys(d.blocks || {}).length} 条，version=${d.version}`)
  return d
}

function loadSettingsData(pluginDir, log) {
  const f = path.join(pluginDir, 'data.json')
  if (!exists(f)) { log.push('data.json 缺失 → 无 ctime'); return { scan: {}, legacy: {} } }
  const raw = readJson(f)
  const scan = raw['highlight-blocks-scan-records'] || {}
  const legacy = raw['highlight-blocks-data'] || {}
  log.push(`scan-records：${Object.keys(scan).length} 条`)
  return { scan, legacy }
}

/* ---------------------------------------------------------------- 合并块 */

function mergeBlocks(staticData, dynamic, settings, log) {
  const blocks = []
  for (const [id, c] of Object.entries(staticData.blocks || {})) {
    const meta = { ...(dynamic.blocks?.[id] || {}) }
    const old = settings.legacy[id]
    if (old && typeof old === 'object') {
      for (const k of Object.keys(old)) if (meta[k] === undefined) meta[k] = old[k]
    }
    blocks.push({
      id,
      content: c.content || '',
      title: c.title,
      note: c.note,
      tags: Array.isArray(c.tags) ? c.tags : [],
      theme: c.theme,
      filePath: c.filePath || '',
      fileName: c.fileName || '',
      lineNumber: c.lineNumber,
      createdAt: c.createdAt || 0,
      updatedAt: c.updatedAt || 0,
      fileModifiedAt: c.fileModifiedAt,
      contentHash: sha256(c.content || ''),
      meta,
    })
  }
  blocks.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  log.push(`合并块：${blocks.length}`)
  return blocks
}

function buildFiles(blocks, staticData, scan) {
  const map = new Map()
  for (const b of blocks) {
    let f = map.get(b.filePath)
    if (!f) {
      f = {
        path: b.filePath,
        name: b.fileName || b.filePath.split('/').pop() || b.filePath,
        ctime: scan[b.filePath]?.ctime ?? 0,
        mtime: staticData.files?.[b.filePath]?.mtime ?? scan[b.filePath]?.lastModified ?? 0,
        blockCount: 0,
        wordCount: 0,
      }
      map.set(b.filePath, f)
    }
    f.blockCount++
    f.wordCount += countCharacters(b.content)
  }
  return Array.from(map.values()).sort((a, b) => (a.path < b.path ? -1 : 1))
}

/* ------------------------------------------- 文档全文 + 块上下文（本次新增） */

/** 找锚点行：callout 末行的 ^hl-<id> */
function findAnchorLine(lines, id) {
  const token = '^' + id
  for (let i = 0; i < lines.length; i++) {
    const core = lines[i].replace(/^>+\s*/, '').trim()
    if (core === token) return i
  }
  // 兜底：行内包含（例如被包在粗体里）
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].includes(token)) return i
  }
  return -1
}

const isCalloutLine = (line) => /^\s*>/.test(line)

/** 向上取一整段（跳过空行；遇到标题或引用行停），返回裁剪后的文本 */
function grabParagraph(lines, fromIdx, dir) {
  const buf = []
  let j = fromIdx
  while (j >= 0 && j < lines.length && lines[j].trim() === '') j += dir
  while (j >= 0 && j < lines.length) {
    const t = lines[j].trim()
    if (t === '') break
    if (/^#{1,6}\s/.test(t)) break
    if (t.startsWith('>')) break
    buf.push(t)
    j += dir
  }
  if (dir === -1) buf.reverse()
  let s = buf.join('\n')
  if (s.length > MAX_CONTEXT_CHARS) s = s.slice(0, MAX_CONTEXT_CHARS)
  return s
}

/** 向上收集标题层级：sectionPath = ["第二章 地方分权", "2.1 欧洲现代地方分权"] */
function collectSectionPath(lines, fromIdx) {
  const stack = []
  let best = 99
  for (let j = fromIdx; j >= 0; j--) {
    const m = /^(#{1,6})\s+(.*)$/.exec(lines[j])
    if (!m) continue
    const level = m[1].length
    const text = m[2].replace(/\s*#+\s*$/, '').trim()
    if (level < best) { stack.push({ level, text }); best = level }
    if (level === 1) break
  }
  return stack.reverse().map((x) => x.text)
}

/**
 * 为一个块算 context（规格 §3.2）
 * 找不到锚点 → 返回 null（锚点漂移），App 侧隐藏上下文区、不进文档高亮、不报错
 */
function buildContext(lines, block) {
  const idx = findAnchorLine(lines, block.id)
  if (idx < 0) return null

  let start = idx
  while (start > 0 && isCalloutLine(lines[start - 1])) start--
  let end = idx
  while (end < lines.length - 1 && isCalloutLine(lines[end + 1])) end++

  return {
    sectionPath: collectSectionPath(lines, start - 1),
    before: grabParagraph(lines, start - 1, -1),
    after: grabParagraph(lines, end + 1, 1),
    lineStart: start,
    lineEnd: end,
  }
}

/** 读文档全文（只读），换行归一为 \n */
function readDocText(vault, filePath) {
  const abs = path.join(vault, filePath)
  if (!exists(abs) || isDir(abs)) return null
  const stat = fs.statSync(abs)
  const raw = fs.readFileSync(abs, 'utf8').replace(/^\uFEFF/, '')
  return { text: raw.replace(/\r\n?/g, '\n'), stat }
}

function buildDocsAndContexts(vault, blocks, files, warnings, log) {
  // 只含有高亮块的文档（规格 §2.2）
  const byPath = new Map()
  for (const b of blocks) {
    if (!byPath.has(b.filePath)) byPath.set(b.filePath, [])
    byPath.get(b.filePath).push(b)
  }

  const docs = []
  const contexts = new Map() // blockId -> context | null
  let readFail = 0
  let truncatedCount = 0

  for (const f of files) {
    const abs = path.join(vault, f.path)
    if (!exists(abs) || isDir(abs)) {
      readFail++
      warnings.push(`文档读取失败：${f.path}`)
      for (const b of byPath.get(f.path) || []) contexts.set(b.id, null)
      continue
    }
    let text, ctime, mtime
    try {
      const r = readDocText(vault, f.path)
      text = r.text
      ctime = f.ctime || Math.round(r.stat.birthtimeMs || r.stat.ctimeMs || 0)
      mtime = f.mtime || Math.round(r.stat.mtimeMs || 0)
    } catch (e) {
      readFail++
      warnings.push(`文档读取失败：${f.path}（${e.message}）`)
      for (const b of byPath.get(f.path) || []) contexts.set(b.id, null)
      continue
    }

    let truncated = false
    if (text.length > MAX_DOC_CHARS) {
      text = text.slice(0, MAX_DOC_CHARS)
      truncated = true
      truncatedCount++
      warnings.push(`文档正文超限已截断：${f.path}（>${MAX_DOC_CHARS} 字）`)
    }

    const lines = text.split('\n')
    for (const b of byPath.get(f.path) || []) contexts.set(b.id, buildContext(lines, b))

    docs.push({
      path: f.path,
      name: f.name,
      ctime,
      mtime,
      textLength: text.length,
      blockCount: f.blockCount,
      truncated,
      text,
    })
  }

  log.push(`文档全文：${docs.length} 篇（读取失败 ${readFail}，截断 ${truncatedCount}）`)
  return { docs, contexts, readFail, truncatedCount }
}

/* ------------------------------------------------------------------ 主流程 */

async function main() {
  const args = process.argv.slice(2)
  const vault = args[0]
  const here = path.dirname(fileURLToPath(import.meta.url))
  const outIdx = args.indexOf('--out')
  const out = outIdx >= 0 ? args[outIdx + 1] : path.join(here, '..', 'sample', 'snapshot.json')
  const mtIdx = args.indexOf('--max-total-mb')
  const dropDocsMB = mtIdx >= 0 ? Number(args[mtIdx + 1]) : TIER_DROP_DOCS_MB

  if (!vault) {
    console.error('用法: node tools/build-snapshot.mjs "<vault 根目录>" [--out 路径] [--max-total-mb 20]')
    process.exit(1)
  }
  if (!isDir(vault)) throw new Error(`库目录不存在：${vault}`)

  const log = []
  const warnings = []

  const plugin = findPluginDir(vault)
  log.push(`按 manifest.id 定位插件目录：${plugin.folder}（v${plugin.version}）`)

  const { data: staticData, mode } = loadStatic(plugin.dir, log)
  const dynamic = loadDynamic(plugin.dir, log)
  const settings = loadSettingsData(plugin.dir, log)

  const blocks = mergeBlocks(staticData, dynamic, settings, log)
  const files = buildFiles(blocks, staticData, settings.scan)

  // 完整性校验（与 03 原型一致）
  const declared = Object.values(staticData.files || {}).reduce((n, f) => n + (f.blockIds?.length || 0), 0)
  if (declared !== blocks.length) {
    warnings.push(`完整性提示：files[].blockIds 合计 ${declared} ≠ blocks ${blocks.length}`)
  }

  const { docs, contexts } = buildDocsAndContexts(vault, blocks, files, warnings, log)
  const drifted = blocks.filter((b) => contexts.get(b.id) == null).length
  log.push(`锚点漂移（context=null）：${drifted} / ${blocks.length}`)

  // 块上挂 context
  const blocksOut = blocks.map((b) => ({ ...b, context: contexts.get(b.id) ?? null }))

  // 体积分档（规格 §3.4）：超过上限就丢 docs
  const textBytes = docs.reduce((n, d) => n + Buffer.byteLength(d.text, 'utf8'), 0)
  let droppedDocs = false
  if (textBytes > dropDocsMB * 1024 * 1024) {
    droppedDocs = true
    warnings.push(`文档正文合计 ${mb(textBytes).toFixed(1)}MB 超过 ${dropDocsMB}MB，本次快照未包含 docs（全文入口已隐藏）`)
  }
  log.push(`正文合计 ${mb(textBytes).toFixed(2)}MB（阈值 ${dropDocsMB}MB）→ ${droppedDocs ? '丢弃 docs' : '包含 docs'}`)

  const deletedBlocks = (dynamic.deletedBlocks || []).map((d) => ({
    id: d.id, deletedAt: d.deletedAt || 0, title: d.title,
  }))

  const snapshot = {
    schemaVersion: SCHEMA_VERSION,
    pluginVersion: plugin.version,
    vaultName: path.basename(vault),
    vaultId: '',
    generatedAt: Date.now(),
    blockCount: blocksOut.length,
    fileCount: files.length,
    docCount: droppedDocs ? 0 : docs.length,
    sha256: sha256(blocksOut.map((b) => b.id + ':' + b.contentHash).join('|')),
    mode,
    files,
    blocks: blocksOut,
    docs: droppedDocs ? undefined : docs,
    deletedBlocks,
    warnings,
  }
  // docs 缺失时直接不给这个键（App 侧按 §3.4「超大档」处理）
  if (droppedDocs) delete snapshot.docs

  fs.mkdirSync(path.dirname(out), { recursive: true })
  fs.writeFileSync(out, JSON.stringify(snapshot), 'utf8')

  const bytes = Buffer.byteLength(JSON.stringify(snapshot), 'utf8')
  const tier = bytes <= TIER_NORMAL_MB * 1024 * 1024 ? '正常(≤5MB)'
    : snapshot.docs ? '偏大(5–20MB，按需渲染)' : '超大(docs 缺失)'

  // 三视图统计（供验收基线比对）
  const days = new Set(blocksOut.map((b) => dayKey(getBlockCreatedAt(b))))
  const years = new Set([...days].map((d) => d.slice(0, 4)))
  const fp = new Map()
  for (const b of blocksOut) fp.set(b.filePath, (fp.get(b.filePath) || 0) + 1)

  console.log('✅ 样例快照已生成')
  console.log(`   文件：${out}`)
  console.log(`   体积：${mb(bytes).toFixed(2)} MB → 档位：${tier}`)
  console.log(`   块 ${blocksOut.length} / 文件 ${files.length} / docs ${snapshot.docCount}`)
  console.log(`   时间流日桶 ${days.size}；增量年桶 ${years.size}（${[...years].sort().join(', ')}）`)
  console.log(`   文件流条数 ${fp.size}；Σ 文件块数 ${[...fp.values()].reduce((a, b) => a + b, 0)}`)
  console.log(`   锚点漂移 ${drifted}；warnings ${warnings.length}`)
  if (warnings.length) warnings.slice(0, 8).forEach((w) => console.log(`   ⚠ ${w}`))
  console.log('   --- 读取日志 ---')
  log.forEach((l) => console.log(`   · ${l}`))
}

main().catch((e) => { console.error('❌ ' + e.message); process.exit(1) })
