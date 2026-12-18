import { TFile } from 'obsidian'
import type { IHighlightBlocksPlugin } from '../../../types'
import type {
  CollectExecuteResult,
  CollectPlanItem,
  CollectUndoRecord,
} from './types.ts'
import {
  getRangeForHeading,
  headingHash,
  parseOutlineDoc,
  stripLeadingHeading,
} from './outline-index.ts'
import {
  applyRemovalsWithTrace,
  shiftHeadings,
  stripFrontmatter,
} from '../../../../../../changelog/ports/01/core/outline-sections'
import { upsertFrontmatter } from '../../../../../../changelog/ports/01/commands/note-refactor'
import { loadCollectUndoStack, saveCollectUndoStack } from './store'
import { loadOrganizeLedger, saveOrganizeLedger } from '../organize/store'
import { scanOrganizeScope, resolveZone } from '../organize/scanner'
import { countZones } from '../organize/classify'
import { EMPTY_COUNTS, type OrganizeBatch, type OrganizeEvent } from '../organize/types'

export interface ExecuteCollectOptions {
  demote?: boolean
  keepTrace?: boolean
}

interface ResolvedItem {
  id: string
  title: string
  words: number
  start: number
  end: number
  text: string
}

interface ResolvedGroup {
  sourcePath: string
  sourceTitle: string
  items: ResolvedItem[]
}

function asTFile(app: IHighlightBlocksPlugin['app'], path: string): TFile | null {
  const f = app.vault.getAbstractFileByPath(path)
  return f instanceof TFile ? f : null
}

function samePathArr(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

function dedupeResolved(items: ResolvedItem[]): ResolvedItem[] {
  const sorted = [...items].sort((a, b) => a.start - b.start || b.end - a.end)
  const out: ResolvedItem[] = []
  for (const it of sorted) {
    const contained = out.some((o) => it.start >= o.start && it.end <= o.end && !(it.start === o.start && it.end === o.end))
    if (!contained) out.push(it)
  }
  return out.sort((a, b) => a.start - b.start)
}

/**
 * 整批把收集篮里的大纲送入目标文档。
 * - 目标只写一次、每篇源文只写一次；写入前按 路径+标题路径+内容指纹 重新定位，源文改过就整批中止
 * - 写入使用 vault.process 对比 before 快照，防止并发覆盖；中途失败自动回滚已写文件
 * - 成功后写撤销记录与整理台账「大纲归集」批次，并刷新快照
 */
export async function executeOutlineCollect(
  plugin: IHighlightBlocksPlugin,
  targetPath: string,
  groups: Array<{ sourcePath: string; items: CollectPlanItem[] }>,
  opts: ExecuteCollectOptions = {},
): Promise<CollectExecuteResult> {
  const app = plugin.app
  const vault = app.vault
  const fail = (error: string): CollectExecuteResult => ({
    ok: false, error, movedSections: 0, movedWords: 0, targetPath, affectedPaths: [],
  })

  const targetFile = asTFile(app, targetPath)
  if (!targetFile) return fail('目标文档不存在，请重新选择或新建收集册')
  if (groups.length === 0) return fail('没有可送入的大纲')

  let targetBefore = ''
  try { targetBefore = await vault.read(targetFile) } catch (e) { return fail('读取目标文档失败：' + String(e)) }
  const targetDoc = parseOutlineDoc(targetFile.path, targetFile.basename, targetBefore, targetFile.stat.mtime, targetFile.stat.size)

  const filesBefore = new Map<string, { file: TFile; before: string }>()
  const resolvedGroups: ResolvedGroup[] = []
  let totalSections = 0
  let totalWords = 0

  for (const group of groups) {
    if (group.sourcePath === targetPath) return fail('目标文档不能与源文档相同')
    const srcFile = asTFile(app, group.sourcePath)
    if (!srcFile) return fail(`源文档不存在：${group.sourcePath}`)
    let before = ''
    try { before = await vault.read(srcFile) } catch (e) { return fail(`读取源文档失败：${group.sourcePath}`) }
    const doc = parseOutlineDoc(srcFile.path, srcFile.basename, before, srcFile.stat.mtime, srcFile.stat.size)
    const items: ResolvedItem[] = []
    for (const it of group.items) {
      const match = doc.headings.find((h) =>
        h.level === it.level &&
        samePathArr(h.headingPath, it.headingPath) &&
        headingHash(h, it.rangeMode) === it.textHash)
      if (!match) {
        return fail(`《${doc.title}》里的「${it.title}」在确认后被修改或移动过，已中止；请关闭预览后重新收集`)
      }
      const sec = getRangeForHeading(doc, match, it.rangeMode)
      items.push({
        id: it.id,
        title: match.text,
        words: sec.words,
        start: sec.start,
        end: sec.end,
        text: sec.text,
      })
    }
    const deduped = dedupeResolved(items)
    if (deduped.length === 0) continue
    filesBefore.set(srcFile.path, { file: srcFile, before })
    resolvedGroups.push({ sourcePath: srcFile.path, sourceTitle: doc.title, items: deduped })
    totalSections += deduped.length
    totalWords += deduped.reduce((s, i) => s + i.words, 0)
  }
  if (resolvedGroups.length === 0) return fail('没有可送入的大纲')

  const targetHasH1 = targetDoc.headings.some((h) => h.level === 1)
  const demote = !!opts.demote && targetHasH1
  const blocks: string[] = []
  for (const g of resolvedGroups) {
    for (const it of g.items) {
      let text = stripFrontmatter(it.text).trim()
      if (demote) text = shiftHeadings(text, 1)
      blocks.push(text)
    }
  }
  const merged = targetBefore.replace(/\s*$/, '') + '\n\n' + blocks.join('\n\n')
  const newTarget = upsertFrontmatter(merged, '合并自', resolvedGroups.map((g) => g.sourcePath).join('; '), true)

  const writes: Array<{ file: TFile; before: string; after: string }> = [
    { file: targetFile, before: targetBefore, after: newTarget },
  ]
  for (const g of resolvedGroups) {
    const entry = filesBefore.get(g.sourcePath)!
    const doc = parseOutlineDoc(entry.file.path, entry.file.basename, entry.before)
    const removals = g.items.map((it) => ({
      start: it.start,
      end: it.end,
      trace: opts.keepTrace === false ? '' : `> 本段已移动至 [[${targetFile.basename}]]`,
    }))
    let newSource = applyRemovalsWithTrace(doc.lines, removals)
    newSource = upsertFrontmatter(newSource, '移动至', targetPath, true)
    writes.push({ file: entry.file, before: entry.before, after: newSource })
  }

  const written: Array<{ file: TFile; before: string; after: string }> = []
  try {
    for (const w of writes) {
      await vault.process(w.file, (current) => {
        if (current !== w.before) throw new Error('CONFLICT:' + w.file.path)
        return w.after
      })
      written.push(w)
    }
  } catch (e) {
    const msg = String(e)
    for (const w of written.reverse()) {
      try { await vault.modify(w.file, w.before) } catch (rollbackErr) {
        console.warn('[writing-desk] 回滚大纲归集失败', w.file.path, rollbackErr)
      }
    }
    const conflict = msg.includes('CONFLICT:')
    return fail(conflict
      ? '有文件在确认后被修改过（或正在编辑），已中止并回滚，没有写入任何改动'
      : '送入失败：' + msg)
  }

  // 撤销记录（最多 5 批）
  const record: CollectUndoRecord = {
    id: `cu-${Date.now()}`,
    at: Date.now(),
    label: `大纲归集 → ${targetFile.basename}`,
    targetPath,
    sections: totalSections,
    files: writes.map((w) => ({ path: w.file.path, before: w.before, after: w.after })),
  }
  try {
    const stack = await loadCollectUndoStack(plugin)
    await saveCollectUndoStack(plugin, [record, ...stack])
  } catch (e) {
    console.warn('[writing-desk] 保存大纲归集撤销记录失败', e)
  }

  // 整理台账：记一条「大纲归集」并刷新快照（避免被下一次快照误报为内容变动）
  try {
    const ledger = await loadOrganizeLedger(plugin)
    const scanned = await scanOrganizeScope(app, ledger.baseline ?? {})
    const now = Date.now()
    const batchId = `collect-${now}`
    const events: OrganizeEvent[] = resolvedGroups.map((g, idx) => {
      const targetZone = resolveZone(targetPath)?.zone
      const fromZone = resolveZone(g.sourcePath)?.zone
      const gWords = g.items.reduce((s, i) => s + i.words, 0)
      return {
        id: `${batchId}-e${idx + 1}`,
        kind: 'collect',
        title: targetDoc.headings[0]?.text || targetFile.basename,
        from: [g.sourcePath],
        to: [targetPath],
        fromZone,
        toZone: targetZone,
        netWords: 0,
        words: gWords,
        note: `大纲归集：从《${g.sourceTitle}》收集 ${g.items.length} 节，送入《${targetFile.basename}》`,
      }
    })
    const batch: OrganizeBatch = {
      id: batchId,
      at: new Date(now).toISOString(),
      durationMs: 0,
      counts: { ...EMPTY_COUNTS, reorg: events.length },
      events,
      zoneCounts: countZones(scanned.snapshot),
    }
    await saveOrganizeLedger(plugin, {
      version: 1,
      baseline: scanned.snapshot,
      baselineAt: batch.at,
      batches: [batch, ...ledger.batches].slice(0, 30),
    })
  } catch (e) {
    console.warn('[writing-desk] 大纲归集写整理台账失败', e)
  }

  return {
    ok: true,
    movedSections: totalSections,
    movedWords: totalWords,
    targetPath,
    affectedPaths: writes.map((w) => w.file.path),
  }
}

/** 撤销最近一批大纲归集。任何文件在之后被改过都会拦截，不静默覆盖。 */
export async function undoLastOutlineCollect(
  plugin: IHighlightBlocksPlugin,
): Promise<{ ok: boolean; error?: string; label?: string; affectedPaths?: string[] }> {
  const app = plugin.app
  const vault = app.vault
  const stack = await loadCollectUndoStack(plugin)
  if (stack.length === 0) return { ok: false, error: '没有可撤销的大纲归集记录' }
  const rec = stack[0]
  const targets: Array<{ file: TFile; before: string; after: string }> = []
  for (const f of rec.files) {
    const tf = asTFile(app, f.path)
    if (!tf) return { ok: false, error: `文件已不存在：${f.path}` }
    const current = await vault.read(tf)
    if (current !== f.after) {
      return { ok: false, error: `《${tf.basename}》在送入后又被修改过，撤销会覆盖新内容，已中止` }
    }
    targets.push({ file: tf, before: f.before, after: f.after })
  }
  const restored: typeof targets = []
  try {
    for (const t of targets) {
      await vault.process(t.file, (cur) => {
        if (cur !== t.after) throw new Error('CONFLICT:' + t.file.path)
        return t.before
      })
      restored.push(t)
    }
  } catch (e) {
    for (const t of restored) {
      try { await vault.modify(t.file, t.after) } catch (rollbackErr) {
        console.warn('[writing-desk] 撤销大纲归集失败后回滚出错', t.file.path, rollbackErr)
      }
    }
    return { ok: false, error: '撤销失败：文件在操作中被修改，已恢复原状' }
  }
  try { await saveCollectUndoStack(plugin, stack.slice(1)) } catch (e) {
    console.warn('[writing-desk] 更新撤销栈失败', e)
  }
  try {
    const ledger = await loadOrganizeLedger(plugin)
    const scanned = await scanOrganizeScope(app, ledger.baseline ?? {})
    await saveOrganizeLedger(plugin, {
      version: 1,
      baseline: scanned.snapshot,
      baselineAt: new Date().toISOString(),
      batches: ledger.batches,
    })
  } catch (e) {
    console.warn('[writing-desk] 撤销后刷新整理快照失败', e)
  }
  return { ok: true, label: rec.label, affectedPaths: rec.files.map((f) => f.path) }
}

/** 给预览用：估算降级后的正文（不写文件）。 */
export function previewSectionBody(item: CollectPlanItem, demote: boolean): string {
  const raw = stripFrontmatter(item.text).trim()
  const shifted = demote ? shiftHeadings(raw, 1) : raw
  return stripLeadingHeading(shifted)
}