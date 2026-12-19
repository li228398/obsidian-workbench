import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { TFile } from 'obsidian'
import type { IHighlightBlocksPlugin } from '../../../types'
import { UiIcon } from '../../Icons'
import { fmtWordCount } from '../../../../../../../core/util/word-count'
import { resolveZone } from '../organize/scanner'
import { BatchOutlineReader } from './BatchOutlineReader'
import {
  basketAdd,
  basketHasHeading,
  basketItemToReaderItem,
  basketRemove,
  buildBasketValidation,
  buildCollectPlan,
  coveredByAncestor,
  effectiveSelectedHeadings,
  filterHeadings,
  getRangeForHeading,
  headingHash,
  headingToReaderItem,
  isHeadingChecked,
  makeBasketItemFromHeading,
  parseOutlineDoc,
  selectAllVisible,
  toggleHeadingSelection,
  topLevelHeadings,
  validateBasketItem,
} from './outline-index'
import {
  selectionKey,
  emptyBasket,
  type BasketItem,
  type CollectPlan,
  type CollectUndoRecord,
  type OutlineBasket,
  type OutlineDocData,
  type OutlineHeading,
  type OutlineRangeMode,
  type ReaderItem,
} from './types'
import {
  loadCollectUndoStack,
  loadOutlineBasket,
  saveOutlineBasket,
} from './store'
import { executeOutlineCollect, undoLastOutlineCollect } from './executor'

interface OutlineCollectWorkbenchProps {
  app: IHighlightBlocksPlugin['app']
  plugin: IHighlightBlocksPlugin
  onBack: () => void
  onLedgerChanged?: () => void
}

interface DocMeta {
  path: string
  title: string
  headingCount: number
  mtime: number
  size: number
}

interface TargetDocMeta {
  path: string
  title: string
}

interface ReaderState {
  deck: ReaderItem[]
  initialKeptIds: string[]
}

interface PreviewState {
  plan: CollectPlan
  excluded: Set<string>
  demote: boolean
  keepTrace: boolean
  targetTitle: string
}

interface BasketGroup {
  sourcePath: string
  sourceTitle: string
  items: BasketItem[]
}

function samePathKey(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

function findHeadingForReaderItem(doc: OutlineDocData, item: ReaderItem): OutlineHeading | undefined {
  return doc.headings.find((h) =>
    h.level === item.level &&
    samePathKey(h.headingPath, item.headingPath) &&
    headingHash(h, item.rangeMode) === item.textHash)
}

function basketMatchesReaderItem(x: BasketItem, item: ReaderItem): boolean {
  return x.sourcePath === item.sourcePath &&
    x.rangeMode === item.rangeMode &&
    x.textHash === item.textHash &&
    samePathKey(x.headingPath, item.headingPath)
}

const LEVELS = [1, 2, 3, 4, 5, 6]
const TARGET_FOLDER = 'D待审查中转'

export function OutlineCollectWorkbench({ app, plugin, onBack, onLedgerChanged }: OutlineCollectWorkbenchProps) {
  const [docMetas, setDocMetas] = useState<DocMeta[]>([])
  const [targets, setTargets] = useState<TargetDocMeta[]>([])
  const [activePath, setActivePath] = useState<string | null>(null)
  // 跟踪当前打开的 C 区文档；手动选文档后暂停跟随，点「跟随当前」恢复
  const [followActive, setFollowActive] = useState(true)
  const followActiveRef = useRef(true)
  const [docs, setDocs] = useState<Record<string, OutlineDocData>>({})
  const docsRef = useRef<Record<string, OutlineDocData>>({})
  const loadPromisesRef = useRef<Map<string, Promise<OutlineDocData | null>>>(new Map())
  const [loadingPath, setLoadingPath] = useState<string | null>(null)
  const [failedDocs, setFailedDocs] = useState<Set<string>>(new Set())

  const [docQuery, setDocQuery] = useState('')
  const [query, setQuery] = useState('')
  const [searchBody, setSearchBody] = useState(false)
  const [levels, setLevels] = useState<number[]>([1, 2, 3, 4, 5, 6])
  const [rangeMode, setRangeMode] = useState<OutlineRangeMode>('subtree')
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set())
  const [expandedKey, setExpandedKey] = useState<string | null>(null)

  const [basket, setBasketState] = useState<OutlineBasket>(() => emptyBasket())
  const basketRef = useRef<OutlineBasket>(basket)
  const [basketLoaded, setBasketLoaded] = useState(false)
  const [undoStack, setUndoStack] = useState<CollectUndoRecord[]>([])

  const [newTargetOpen, setNewTargetOpen] = useState(false)
  const [newTargetTitle, setNewTargetTitle] = useState('')

  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [reader, setReader] = useState<ReaderState | null>(null)
  const [preview, setPreview] = useState<PreviewState | null>(null)

  // 2026-12-18 走查补：送入预览弹层支持 Esc 关闭（批量翻阅弹层在同目录 BatchOutlineReader 里已处理）；执行中（busy）不关。
  useEffect(() => {
    if (!preview) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || busy) return
      e.preventDefault()
      e.stopPropagation()
      setPreview(null)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [preview, busy])
  const rootRef = useRef<HTMLDivElement>(null)
  const [layout, setLayout] = useState<'wide' | 'mid' | 'narrow'>('wide')

  useEffect(() => {
    const el = rootRef.current
    if (!el) return
    const apply = (w: number) => setLayout(w < 640 ? 'narrow' : w < 980 ? 'mid' : 'wide')
    apply(el.clientWidth || el.getBoundingClientRect().width || 0)
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect
      if (rect) apply(rect.width)
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const setBasketBoth = useCallback((updater: (b: OutlineBasket) => OutlineBasket) => {
    const next = updater(basketRef.current)
    basketRef.current = next
    setBasketState(next)
  }, [])

  const loadDoc = useCallback(async (path: string, force = false): Promise<OutlineDocData | null> => {
    const inflight = loadPromisesRef.current.get(path)
    if (inflight && !force) return inflight
    if (inflight && force) { try { await inflight } catch { /* 旧请求失败也继续强制重读 */ } }
    const work = (async (): Promise<OutlineDocData | null> => {
      const f = app.vault.getAbstractFileByPath(path)
      if (!(f instanceof TFile)) return null
      const cached = docsRef.current[path]
      if (!force && cached && cached.mtime === f.stat.mtime && cached.size === f.stat.size) return cached
      setLoadingPath((p) => p ?? path)
      try {
        const raw = await app.vault.cachedRead(f)
        const doc = parseOutlineDoc(path, f.basename, raw, f.stat.mtime, f.stat.size)
        docsRef.current = { ...docsRef.current, [path]: doc }
        setDocs(docsRef.current)
        setFailedDocs((prev) => { if (!prev.has(path)) return prev; const n = new Set(prev); n.delete(path); return n })
        setDocMetas((prev) => prev.map((m) => (m.path === path ? { ...m, headingCount: doc.headings.length, mtime: doc.mtime, size: doc.size } : m)))
        return doc
      } catch (e) {
        console.warn('[writing-desk] 读取大纲失败', path, e)
        setFailedDocs((prev) => new Set(prev).add(path))
        return null
      } finally {
        setLoadingPath((p) => (p === path ? null : p))
      }
    })()
    loadPromisesRef.current.set(path, work)
    try { return await work } finally { loadPromisesRef.current.delete(path) }
  }, [app])

  const loadSources = useCallback(async () => {
    const files = app.vault.getMarkdownFiles().filter((f) => resolveZone(f.path)?.zone === 'C')
    const metas: DocMeta[] = files.map((f) => {
      const cache = app.metadataCache.getFileCache(f)
      const cachedDoc = docsRef.current[f.path]
      return {
        path: f.path,
        title: f.basename,
        headingCount: cachedDoc?.headings.length ?? cache?.headings?.length ?? 0,
        mtime: f.stat.mtime,
        size: f.stat.size,
      }
    }).sort((a, b) => a.path.localeCompare(b.path))
    setDocMetas(metas)
    const activeFile = app.workspace.getActiveFile()
    const activeC = activeFile && activeFile.extension === 'md' && resolveZone(activeFile.path)?.zone === 'C'
      ? activeFile.path
      : null
    setActivePath((prev) => {
      if (followActiveRef.current && activeC && metas.some((m) => m.path === activeC)) return activeC
      if (prev && metas.some((m) => m.path === prev)) return prev
      return metas.find((m) => m.headingCount > 0)?.path ?? metas[0]?.path ?? null
    })
  }, [app])

  const selectDoc = useCallback((path: string) => {
    followActiveRef.current = false
    setFollowActive(false)
    setActivePath(path)
  }, [])

  const toggleFollow = useCallback(() => {
    const next = !followActiveRef.current
    followActiveRef.current = next
    setFollowActive(next)
    if (!next) return
    const f = app.workspace.getActiveFile()
    if (f && f.extension === 'md' && resolveZone(f.path)?.zone === 'C') setActivePath(f.path)
  }, [app])

  useEffect(() => {
    const onChange = (): void => {
      if (!followActiveRef.current) return
      const f = app.workspace.getActiveFile()
      if (!f || f.extension !== 'md') return
      if (resolveZone(f.path)?.zone !== 'C') return
      setActivePath((prev) => (prev === f.path ? prev : f.path))
    }
    const ev = app.workspace.on('active-leaf-change', onChange)
    return () => { try { app.workspace.offref(ev) } catch { /* 视图销毁时监听已卸载 */ } }
  }, [app])

  const loadTargets = useCallback(async () => {
    const files = app.vault.getMarkdownFiles().filter((f) => resolveZone(f.path)?.zone === 'D' && f.basename !== '_说明')
    const list = files.map((f) => ({ path: f.path, title: f.basename })).sort((a, b) => a.path.localeCompare(b.path))
    setTargets(list)
  }, [app])

  useEffect(() => {
    let cancelled = false
    void loadSources()
    void loadTargets()
    void loadOutlineBasket(plugin).then((b) => {
      if (cancelled) return
      basketRef.current = b
      setBasketState(b)
      setBasketLoaded(true)
    })
    void loadCollectUndoStack(plugin).then((s) => { if (!cancelled) setUndoStack(s) })
    return () => { cancelled = true }
  }, [plugin, loadSources, loadTargets])

  // 收集篮变化 → 防抖持久化
  useEffect(() => {
    if (!basketLoaded) return
    const t = setTimeout(() => {
      void saveOutlineBasket(plugin, basket).catch((e) => console.warn('[writing-desk] 保存收集篮失败', e))
    }, 180)
    return () => clearTimeout(t)
  }, [basket, basketLoaded, plugin])

  // 切文档/切范围模式：重新加载并清空当前勾选（收集篮不受影响）
  useEffect(() => {
    setExpandedKey(null)
    setSelectedKeys(new Set())
    if (activePath) void loadDoc(activePath)
  }, [activePath, loadDoc])

  const changeRangeMode = useCallback((mode: OutlineRangeMode) => {
    setRangeMode(mode)
    setSelectedKeys(new Set())
  }, [])

  // 收集篮里的条目：缺文档就后台加载（用于失效校验/翻阅/预览）
  useEffect(() => {
    if (!basketLoaded) return
    for (const it of basket.items) {
      if (!docsRef.current[it.sourcePath] && !failedDocs.has(it.sourcePath)) void loadDoc(it.sourcePath)
    }
  }, [basket.items, basketLoaded, failedDocs, loadDoc])

  const activeDoc = activePath ? docs[activePath] : undefined
  const filteredMetas = useMemo(() => {
    const q = docQuery.trim().toLowerCase()
    if (!q) return docMetas
    return docMetas.filter((m) => m.title.toLowerCase().includes(q) || m.path.toLowerCase().includes(q))
  }, [docMetas, docQuery])
  const basketCountByDoc = useMemo(() => {
    const map = new Map<string, number>()
    for (const it of basket.items) map.set(it.sourcePath, (map.get(it.sourcePath) ?? 0) + 1)
    return map
  }, [basket.items])

  // 2026-12-18：「含正文」检索降级为可延迟更新——输入框立刻回显，过滤结果稍后跟上，
  // 大文档里打字不再一顿一顿（标题筛选本身很轻，照旧同步）。
  const deferredQuery = useDeferredValue(query)
  const visible = useMemo(() => {
    if (!activeDoc) return []
    return filterHeadings(activeDoc, { levels, query: searchBody ? deferredQuery : query, includeBody: searchBody })
  }, [activeDoc, levels, query, deferredQuery, searchBody])
  const filteredWords = useMemo(() => {
    if (!activeDoc) return 0
    return visible.reduce((s, h) => s + (rangeMode === 'subtree' ? h.wordsSubtree : h.wordsSection), 0)
  }, [activeDoc, visible, rangeMode])
  const effectiveSelected = useMemo(() => {
    if (!activeDoc) return []
    return effectiveSelectedHeadings(selectedKeys, activeDoc, rangeMode)
  }, [activeDoc, selectedKeys, rangeMode])
  const selectedWords = useMemo(() => {
    if (!activeDoc) return 0
    return effectiveSelected.reduce((s, h) => s + getRangeForHeading(activeDoc, h, rangeMode).words, 0)
  }, [activeDoc, effectiveSelected, rangeMode])
  const allVisibleChecked = visible.length > 0 && !!activeDoc && visible.every((h) => isHeadingChecked(selectedKeys, activeDoc, h, rangeMode))

  const validation = useMemo(
    () => buildBasketValidation(basket.items, docs, failedDocs),
    [basket.items, docs, failedDocs],
  )
  const basketGroups = useMemo<BasketGroup[]>(() => {
    const map = new Map<string, BasketGroup>()
    for (const it of basket.items) {
      const title = docs[it.sourcePath]?.title ?? it.sourcePath.split('/').pop()?.replace(/\.md$/i, '') ?? it.sourcePath
      const g = map.get(it.sourcePath) ?? { sourcePath: it.sourcePath, sourceTitle: title, items: [] }
      g.items.push(it)
      map.set(it.sourcePath, g)
    }
    return [...map.values()]
  }, [basket.items, docs])
  const basketWords = useMemo(() => basket.items.reduce((s, it) => s + it.words, 0), [basket.items])
  const staleBasketCount = useMemo(
    () => basket.items.filter((it) => validation[it.id]?.status === 'stale').length,
    [basket.items, validation],
  )

  const toggleLevel = useCallback((lv: number) => {
    setLevels((prev) => {
      if (prev.includes(lv)) {
        const next = prev.filter((x) => x !== lv)
        return next.length === 0 ? prev : next
      }
      return [...prev, lv].sort((a, b) => a - b)
    })
  }, [])

  const toggleHeading = useCallback((h: OutlineHeading, checked: boolean) => {
    if (!activeDoc) return
    setSelectedKeys((prev) => toggleHeadingSelection(prev, activeDoc, h, checked, rangeMode))
  }, [activeDoc, rangeMode])

  const addSelectedToBasket = useCallback(() => {
    if (!activeDoc || effectiveSelected.length === 0) return
    const items = effectiveSelected.map((h) => makeBasketItemFromHeading(activeDoc, h, rangeMode))
    const beforeLen = basketRef.current.items.length
    const nextItems = basketAdd(basketRef.current.items, items)
    const added = nextItems.length - beforeLen
    setBasketBoth((b) => ({ ...b, items: nextItems }))
    setSelectedKeys(new Set())
    const skipped = items.length - added
    setMessage(skipped > 0 ? `已加入 ${added} 段到收集篮（${skipped} 段重复或已被父节覆盖，已跳过）` : `已加入 ${added} 段到收集篮`)
  }, [activeDoc, effectiveSelected, rangeMode, setBasketBoth])

  const removeBasketItem = useCallback((id: string) => {
    setBasketBoth((b) => ({ ...b, items: basketRemove(b.items, new Set([id])) }))
  }, [setBasketBoth])

  const clearBasket = useCallback(() => {
    if (basketRef.current.items.length === 0) return
    setBasketBoth((b) => ({ ...b, items: [] }))
    setMessage('收集篮已清空')
  }, [setBasketBoth])

  const createTarget = useCallback(async () => {
    const title = newTargetTitle.trim()
    if (!title) return
    setBusy(true)
    setError('')
    try {
      const folder = TARGET_FOLDER
      if (!(await app.vault.adapter.exists(folder))) {
        try { await app.vault.createFolder(folder) } catch { /* 并发已创建 */ }
      }
      const base = title.replace(/[\\/:*?"<>|#^[\]]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 60) || '收集册'
      let path = `${folder}/${base}.md`
      let n = 2
      while (app.vault.getAbstractFileByPath(path)) { path = `${folder}/${base}-${n}.md`; n++ }
      await app.vault.create(path, `# ${title}\n`)
      setTargets((prev) => [...prev, { path, title: base }].sort((a, b) => a.path.localeCompare(b.path)))
      setBasketBoth((b) => ({ ...b, targetPath: path }))
      setNewTargetOpen(false)
      setNewTargetTitle('')
      setMessage(`已创建收集册《${base}》`)
    } catch (e) {
      setError('创建收集册失败：' + (e instanceof Error ? e.message : String(e)))
    } finally {
      setBusy(false)
    }
  }, [app, newTargetTitle, setBasketBoth])

  const openVisibleReader = useCallback(() => {
    if (!activeDoc || visible.length === 0) return
    const top = topLevelHeadings(activeDoc, visible, rangeMode)
    const deck = top.map((h) => headingToReaderItem(activeDoc, h, rangeMode))
    const initialKept = deck
      .filter((r) => basketRef.current.items.some((x) => x.sourcePath === r.sourcePath && x.rangeMode === r.rangeMode && x.textHash === r.textHash))
      .map((r) => r.id)
    setReader({ deck, initialKeptIds: initialKept })
  }, [activeDoc, visible, rangeMode])

  const openBasketReader = useCallback(() => {
    const b = basketRef.current
    if (b.items.length === 0) return
    const deck: ReaderItem[] = []
    for (const it of b.items) {
      const doc = docsRef.current[it.sourcePath]
      if (!doc) continue
      const v = validateBasketItem(it, doc)
      if (v.status !== 'ok' || !v.heading) continue
      deck.push(basketItemToReaderItem(it, doc, v.heading))
    }
    if (deck.length === 0) {
      setError('收集篮里没有可翻阅的有效大纲，请先移除已失效的条目')
      return
    }
    setReader({ deck, initialKeptIds: deck.map((d) => d.id) })
  }, [])

  const handleReaderKeep = useCallback((item: ReaderItem) => {
    const doc = docsRef.current[item.sourcePath]
    let bItem: BasketItem | null = null
    if (doc) {
      const h = findHeadingForReaderItem(doc, item)
      if (h) bItem = makeBasketItemFromHeading(doc, h, item.rangeMode, Date.now(), item.id.startsWith('bi-') ? item.id : undefined)
    }
    if (!bItem) {
      bItem = {
        id: item.id.startsWith('bi-') ? item.id : `bi-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        sourcePath: item.sourcePath,
        headingPath: item.headingPath,
        level: item.level,
        title: item.title,
        rangeMode: item.rangeMode,
        line: item.line,
        endLine: item.endLine,
        words: item.words,
        textHash: item.textHash,
        addedAt: Date.now(),
      }
    }
    setBasketBoth((b) => ({ ...b, items: basketAdd(b.items, [bItem!]) }))
  }, [setBasketBoth])

  const handleReaderSkip = useCallback((item: ReaderItem) => {
    setBasketBoth((b) => ({ ...b, items: b.items.filter((x) => !basketMatchesReaderItem(x, item)) }))
  }, [setBasketBoth])

  const openSourceAtHeading = useCallback((path: string, line: number) => {
    void plugin.openFileAtLine(path, line + 1)
  }, [plugin])

  const openPreview = useCallback(async () => {
    const b = basketRef.current
    if (b.items.length === 0) { setError('收集篮还是空的，先从 C 笔记里加几段大纲'); return }
    if (!b.targetPath) { setError('请先选择或新建一篇 D 收集册作为送入目标'); return }
    setBusy(true)
    setError('')
    try {
      // 预览前强制重读所有来源文档，确保展示与待送入内容是最新原文（避免外部编辑后预览失真）
      const sourcePaths = Array.from(new Set(b.items.map((i) => i.sourcePath)))
      for (const p of sourcePaths) {
        const d = await loadDoc(p, true)
        if (!d) throw new Error(`读取源文档失败：${p}`)
      }
      const tf = app.vault.getAbstractFileByPath(b.targetPath)
      if (!(tf instanceof TFile)) throw new Error('目标文档不存在，请重新选择或新建收集册')
      const targetRaw = await app.vault.cachedRead(tf)
      const targetDoc = parseOutlineDoc(tf.path, tf.basename, targetRaw, tf.stat.mtime, tf.stat.size)
      const plan = buildCollectPlan(b.items, docsRef.current, targetDoc)
      if (plan.totalSections === 0) {
        throw new Error(plan.staleIds.length > 0
          ? '收集篮里的大纲原文都已改动，请先移除失效条目后重新收集'
          : '没有可送入的大纲')
      }
      setPreview({
        plan,
        excluded: new Set(plan.duplicateIds),
        demote: false,
        keepTrace: true,
        targetTitle: tf.basename,
      })
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }, [app, loadDoc])

  const togglePreviewItem = useCallback((id: string) => {
    setPreview((p) => {
      if (!p) return p
      const next = new Set(p.excluded)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return { ...p, excluded: next }
    })
  }, [])

  const executePreview = useCallback(async () => {
    if (!preview) return
    const selectedGroups = preview.plan.groups
      .map((g) => ({ sourcePath: g.sourcePath, items: g.items.filter((it) => !preview.excluded.has(it.id)) }))
      .filter((g) => g.items.length > 0)
    if (selectedGroups.length === 0) {
      setError('预览里所有段都被排除了，至少勾选一段再送入')
      return
    }
    setBusy(true)
    setError('')
    try {
      const res = await executeOutlineCollect(plugin, preview.plan.targetPath, selectedGroups, {
        demote: preview.demote,
        keepTrace: preview.keepTrace,
      })
      if (!res.ok) {
        setError(res.error ?? '送入失败')
        return
      }
      const movedIds = new Set(selectedGroups.flatMap((g) => g.items.map((i) => i.id)))
      setBasketBoth((b) => ({ ...b, items: b.items.filter((it) => !movedIds.has(it.id)) }))
      for (const p of res.affectedPaths) {
        if (docsRef.current[p] || resolveZone(p)?.zone === 'C') await loadDoc(p, true)
      }
      const stack = await loadCollectUndoStack(plugin)
      setUndoStack(stack)
      setPreview(null)
      setSelectedKeys(new Set())
      setMessage(`已送入 ${res.movedSections} 段（约 ${fmtWordCount(res.movedWords)} 字）到《${preview.targetTitle}》，可点右上角撤销上一批`)
      onLedgerChanged?.()
    } catch (e) {
      setError('送入失败：' + (e instanceof Error ? e.message : String(e)))
    } finally {
      setBusy(false)
    }
  }, [preview, plugin, loadDoc, setBasketBoth, onLedgerChanged])

  const handleUndo = useCallback(async () => {
    if (undoStack.length === 0 || busy) return
    setBusy(true)
    setError('')
    try {
      const res = await undoLastOutlineCollect(plugin)
      if (!res.ok) {
        setError(res.error ?? '撤销失败')
        return
      }
      for (const p of res.affectedPaths ?? []) {
        if (docsRef.current[p] || resolveZone(p)?.zone === 'C') await loadDoc(p, true)
      }
      const stack = await loadCollectUndoStack(plugin)
      setUndoStack(stack)
      setMessage(`已撤销上一批大纲归集：${res.label ?? ''}`)
      onLedgerChanged?.()
    } catch (e) {
      setError('撤销失败：' + (e instanceof Error ? e.message : String(e)))
    } finally {
      setBusy(false)
    }
  }, [undoStack.length, busy, plugin, loadDoc, onLedgerChanged])

  const refreshAll = useCallback(async () => {
    setBusy(true)
    setError('')
    try {
      await loadSources()
      await loadTargets()
      if (activePath) await loadDoc(activePath, true)
      for (const p of new Set(basketRef.current.items.map((it) => it.sourcePath))) {
        await loadDoc(p, true)
      }
      setMessage('已刷新文档与大纲')
    } finally {
      setBusy(false)
    }
  }, [loadSources, loadTargets, activePath, loadDoc])

  // 预览选中统计
  let previewSelected = 0
  let previewWords = 0
  let previewSources = 0
  if (preview) {
    for (const g of preview.plan.groups) {
      let any = false
      for (const it of g.items) {
        if (!preview.excluded.has(it.id)) { previewSelected++; previewWords += it.words; any = true }
      }
      if (any) previewSources++
    }
  }
  const demoteApplies = !!preview && preview.demote && preview.plan.hasTargetH1
  const targetMissing = !!basket.targetPath && !targets.some((t) => t.path === basket.targetPath)

  return (
    <div ref={rootRef} className="wb-wd-oc" data-layout={layout}>
      <div className="wb-wd-oc-topbar">
        <button type="button" className="wb-wd-btn wb-wd-btn--ghost" onClick={onBack}>
          <UiIcon name="chevron-left" size={14} />
          <span>整理记录</span>
        </button>
        <div className="wb-wd-oc-topbar-title">
          <UiIcon name="clipboard-list" size={16} />
          <span>大纲收集</span>
          <span className="wb-wd-oc-topbar-sub">把 C 里的大纲归集到 D 收集册</span>
        </div>
        <div className="wb-wd-oc-topbar-actions">
          {undoStack.length > 0 && (
            <button type="button" className="wb-wd-btn" onClick={() => void handleUndo()} disabled={busy} title={undoStack[0]?.label ?? '撤销上一批'}>
              <UiIcon name="undo-2" size={14} />
              <span>撤销上一批（{undoStack.length}）</span>
            </button>
          )}
          <button type="button" className="wb-wd-btn wb-wd-btn--icon" onClick={() => void refreshAll()} disabled={busy} title="刷新文档与大纲" aria-label="刷新文档与大纲">
            <UiIcon name="refresh-cw" size={14} />
          </button>
        </div>
      </div>

      {message && (
        <div className="wb-wd-oc-banner" data-tone="ok">
          <UiIcon name="check-circle-2" size={14} />
          <span>{message}</span>
          <button type="button" className="wb-wd-oc-banner-action" onClick={onBack}>查看整理记录</button>
          <button type="button" className="wb-wd-btn wb-wd-btn--icon" onClick={() => setMessage('')} aria-label="关闭提示"><UiIcon name="x" size={12} /></button>
        </div>
      )}
      {error && (
        <div className="wb-wd-oc-banner" data-tone="error">
          <UiIcon name="alert-triangle" size={14} />
          <span>{error}</span>
          <button type="button" className="wb-wd-btn wb-wd-btn--icon" onClick={() => setError('')} aria-label="关闭错误提示"><UiIcon name="x" size={12} /></button>
        </div>
      )}

      <div className="wb-wd-oc-layout">
        <aside className="wb-wd-oc-sources" aria-label="源文档列表">
          <div className="wb-wd-oc-pane-head">
            <span>源文档 · C</span>
            <span className="wb-wd-oc-pane-meta">{docMetas.length} 篇</span>
          </div>
          <div className="wb-wd-oc-search">
            <UiIcon name="search" size={14} />
            <input value={docQuery} onChange={(e) => setDocQuery(e.target.value)} placeholder="筛选文档名" aria-label="筛选文档名" />
            {docQuery && <button type="button" className="wb-wd-oc-search-clear" onClick={() => setDocQuery('')} aria-label="清空文档筛选"><UiIcon name="x" size={12} /></button>}
          </div>
          <div className="wb-wd-oc-doclist">
            {docMetas.length === 0 && <div className="wb-wd-oc-empty-small">没有找到 C 未完成笔记里的文档</div>}
            {filteredMetas.map((m) => {
              const cnt = basketCountByDoc.get(m.path) ?? 0
              return (
                <button
                  key={m.path}
                  type="button"
                  className="wb-wd-oc-doc"
                  data-active={m.path === activePath}
                  onClick={() => selectDoc(m.path)}
                  title={m.path}
                >
                  <span className="wb-wd-oc-doc-title"><UiIcon name="file-text" size={14} /><span>{m.title}</span></span>
                  <span className="wb-wd-oc-doc-meta">
                    {m.headingCount > 0 ? `${m.headingCount} 个标题` : '无标题'}
                    {cnt > 0 && <span className="wb-wd-oc-doc-badge">篮 {cnt}</span>}
                  </span>
                </button>
              )
            })}
          </div>
        </aside>

        <main className="wb-wd-oc-main" aria-label="大纲列表">
          <div className="wb-wd-oc-docbar">
            <div className="wb-wd-oc-docbar-head">
              <span className="wb-wd-oc-docbar-label"><UiIcon name="file-text" size={14} /><span>当前文档</span></span>
              <button
                type="button"
                className="wb-wd-oc-follow"
                data-active={followActive}
                aria-pressed={followActive}
                onClick={toggleFollow}
                title="开启后跟随当前打开的 C 区文档；手动选择文档后自动暂停"
              >
                <UiIcon name="target" size={13} />
                <span>{followActive ? '跟随中' : '跟随当前'}</span>
              </button>
            </div>
            <select
              className="wb-wd-oc-select wb-wd-oc-docselect"
              value={activePath ?? ''}
              onChange={(e) => { if (e.target.value) selectDoc(e.target.value) }}
              aria-label="选择要收集的 C 文档"
            >
              {docMetas.length === 0 && <option value="">没有 C 区未完成笔记</option>}
              {docMetas.length > 0 && !activePath && <option value="">选择一篇 C 文档…</option>}
              {docMetas.map((m) => (
                <option key={m.path} value={m.path}>
                  {m.title}{m.headingCount > 0 ? ` · ${m.headingCount} 个标题` : ' · 无标题'}
                </option>
              ))}
            </select>
          </div>

          <div className="wb-wd-oc-filters">
            <div className="wb-wd-oc-searchrow">
              <div className="wb-wd-oc-search wb-wd-oc-search--wide">
                <UiIcon name="search" size={14} />
                <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜索大纲标题" aria-label="搜索大纲标题" />
                {query && <button type="button" className="wb-wd-oc-search-clear" onClick={() => setQuery('')} aria-label="清空搜索"><UiIcon name="x" size={12} /></button>}
              </div>
              <label className="wb-wd-oc-check-label" title="开启后会搜索每节正文（文档已载入时即时；大文件首次可能稍慢）">
                <input type="checkbox" checked={searchBody} onChange={(e) => setSearchBody(e.target.checked)} />
                <span>含正文</span>
              </label>
            </div>
            <div className="wb-wd-oc-filterrow">
              <div className="wb-wd-oc-filtergroup">
                <span className="wb-wd-oc-filter-label">层级</span>
                <div className="wb-wd-oc-lvchips" role="group" aria-label="标题层级筛选">
                  {LEVELS.map((L) => (
                    <button
                      key={L}
                      type="button"
                      className="wb-wd-oc-lvchip"
                      data-active={levels.includes(L)}
                      onClick={() => toggleLevel(L)}
                      aria-pressed={levels.includes(L)}
                    >H{L}</button>
                  ))}
                </div>
              </div>
              <div className="wb-wd-oc-filtergroup">
                <span className="wb-wd-oc-filter-label">范围</span>
                <div className="wb-wd-oc-seg" role="group" aria-label="收集范围">
                  <button type="button" data-active={rangeMode === 'subtree'} onClick={() => changeRangeMode('subtree')} title="包含该标题下所有子标题与正文">含子章节</button>
                  <button type="button" data-active={rangeMode === 'sectionOnly'} onClick={() => changeRangeMode('sectionOnly')} title="只取这一节正文，不含子标题">仅本节</button>
                </div>
              </div>
              <span className="wb-wd-oc-filter-count">命中 {visible.length} 段 · 约 {fmtWordCount(filteredWords)} 字</span>
            </div>
          </div>

          <div className="wb-wd-oc-listbar">
            <div className="wb-wd-oc-listbar-left">
              <label className="wb-wd-oc-check-label">
                <input
                  type="checkbox"
                  checked={allVisibleChecked}
                  disabled={!activeDoc || visible.length === 0}
                  onChange={(e) => {
                    if (!activeDoc) return
                    if (e.target.checked) setSelectedKeys((prev) => selectAllVisible(prev, activeDoc, visible, rangeMode))
                    else setSelectedKeys(new Set())
                  }}
                />
                <span>全选当前结果</span>
              </label>
              <span className="wb-wd-oc-selected-count" data-active={effectiveSelected.length > 0}>本组已选 {effectiveSelected.length} 段 · 约 {fmtWordCount(selectedWords)} 字</span>
            </div>
            <div className="wb-wd-oc-listbar-actions">
              <button type="button" className="wb-wd-btn" onClick={openVisibleReader} disabled={!activeDoc || visible.length === 0}>
                <UiIcon name="book-open" size={14} />
                <span>批量翻阅</span>
              </button>
              <button type="button" className="wb-wd-btn wb-wd-btn--primary" onClick={addSelectedToBasket} disabled={effectiveSelected.length === 0}>
                <UiIcon name="plus" size={14} />
                <span>加入收集篮（{effectiveSelected.length}）</span>
              </button>
            </div>
          </div>

          <div className="wb-wd-oc-outline">
            {!activeDoc && loadingPath && (
              <div className="wb-wd-oc-empty"><UiIcon name="refresh-cw" size={18} /><span>正在读取大纲…</span></div>
            )}
            {!activeDoc && !loadingPath && (
              <div className="wb-wd-oc-empty"><UiIcon name="file-text" size={18} /><span>从上方「当前文档」或左侧选一篇 C 文档，按它的标题开始收集</span></div>
            )}
            {activeDoc && activeDoc.headings.length === 0 && (
              <div className="wb-wd-oc-empty"><UiIcon name="file-text" size={18} /><span>这篇文档没有标题，无法按大纲收集；可以先去原文补标题</span></div>
            )}
            {activeDoc && activeDoc.headings.length > 0 && visible.length === 0 && (
              <div className="wb-wd-oc-empty"><UiIcon name="search" size={18} /><span>当前筛选没有命中的大纲，换个关键词或层级试试</span></div>
            )}
            {activeDoc && visible.length > 0 && visible.map((h) => {
              const key = selectionKey(activeDoc.path, h.line)
              const checked = isHeadingChecked(selectedKeys, activeDoc, h, rangeMode)
              const covered = coveredByAncestor(selectedKeys, activeDoc, h, rangeMode)
              const words = rangeMode === 'subtree' ? h.wordsSubtree : h.wordsSection
              const expanded = expandedKey === key
              const inBasket = basketHasHeading(basket.items, activeDoc, h, rangeMode)
              return (
                <div key={key} className="wb-wd-oc-row" data-level={h.level} data-checked={checked} data-expanded={expanded}>
                  <div className="wb-wd-oc-row-head">
                    <label className="wb-wd-oc-check" onClick={(e) => e.stopPropagation()} title={covered ? '已包含在上级所选章节中，取消上级即可单独选择' : ''}>
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={covered}
                        onChange={(e) => toggleHeading(h, e.target.checked)}
                        aria-label={`选择 ${h.text}`}
                      />
                    </label>
                    <button
                      type="button"
                      className="wb-wd-oc-row-main"
                      onClick={() => setExpandedKey((cur) => (cur === key ? null : key))}
                      aria-expanded={expanded}
                      title={expanded ? '收起预览' : '展开预览本节内容'}
                    >
                      <span className="wb-wd-oc-lv" data-level={h.level}>H{h.level}</span>
                      <span className="wb-wd-oc-row-title">{h.text}</span>
                      {inBasket && <span className="wb-wd-oc-inbasket"><UiIcon name="check" size={12} /><span>已在篮中</span></span>}
                      <span className="wb-wd-oc-row-words">{fmtWordCount(words)} 字</span>
                      <UiIcon name={expanded ? 'chevron-down' : 'chevron-right'} size={14} />
                    </button>
                    <button
                      type="button"
                      className="wb-wd-btn wb-wd-btn--icon wb-wd-oc-row-open"
                      onClick={() => openSourceAtHeading(activeDoc.path, h.line)}
                      title="打开原文对应位置"
                      aria-label="打开原文对应位置"
                    >
                      <UiIcon name="arrow-up-right" size={14} />
                    </button>
                  </div>
                  {!expanded && h.preview && (
                    <button type="button" className="wb-wd-oc-row-preview" onClick={() => setExpandedKey(key)}>
                      {h.preview}
                    </button>
                  )}
                  {expanded && (
                    <div className="wb-wd-oc-row-expanded">
                      <div className="wb-wd-oc-row-content">
                        {getRangeForHeading(activeDoc, h, rangeMode).body || '（这一节只有标题，没有正文）'}
                      </div>
                      <div className="wb-wd-oc-row-expanded-foot">
                        <span>{rangeMode === 'subtree' ? '含子章节' : '仅本节'} · 行 {h.line + 1} 起</span>
                        <button type="button" className="wb-wd-btn wb-wd-btn--ghost" onClick={() => openSourceAtHeading(activeDoc.path, h.line)}>
                          <UiIcon name="arrow-up-right" size={14} />
                          <span>打开原文</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </main>

        <aside className="wb-wd-oc-basket" aria-label="收集篮">
          <div className="wb-wd-oc-pane-head">
            <span><UiIcon name="clipboard-list" size={14} /> 收集篮</span>
            <span className="wb-wd-oc-pane-meta">{basket.items.length} 段</span>
          </div>

          <div className="wb-wd-oc-target">
            <label className="wb-wd-oc-target-label" htmlFor="wb-wd-oc-target-select">送入目标（D 收集册）</label>
            <div className="wb-wd-oc-target-row">
              <select
                id="wb-wd-oc-target-select"
                className="wb-wd-oc-select"
                value={basket.targetPath}
                onChange={(e) => setBasketBoth((b) => ({ ...b, targetPath: e.target.value }))}
              >
                <option value="">选择 D 收集文档…</option>
                {targets.map((t) => <option key={t.path} value={t.path}>{t.title}</option>)}
                {targetMissing && <option value={basket.targetPath}>{basket.targetPath.split('/').pop()?.replace(/\.md$/i, '')}（可能已不存在）</option>}
              </select>
              <button
                type="button"
                className="wb-wd-btn wb-wd-btn--icon"
                onClick={() => { if (basket.targetPath) void plugin.openFileAtLine(basket.targetPath, 1) }}
                disabled={!basket.targetPath}
                title="打开目标文档"
                aria-label="打开目标文档"
              >
                <UiIcon name="arrow-up-right" size={14} />
              </button>
            </div>
            {targetMissing && <div className="wb-wd-oc-target-warn">目标文档可能已被移动或删除，请重新选择或新建</div>}
            <div className="wb-wd-oc-target-actions">
              <button type="button" className="wb-wd-btn" onClick={() => setNewTargetOpen((v) => !v)} aria-expanded={newTargetOpen}>
                <UiIcon name="plus" size={14} />
                <span>新建收集册</span>
              </button>
            </div>
            {newTargetOpen && (
              <div className="wb-wd-oc-newtarget">
                <input
                  value={newTargetTitle}
                  onChange={(e) => setNewTargetTitle(e.target.value)}
                  placeholder="收集册标题，如：联邦制比较研究"
                  aria-label="新收集册标题"
                  onKeyDown={(e) => { if (e.key === 'Enter' && !(e.nativeEvent as any).isComposing) { e.preventDefault(); void createTarget() } }}
                />
                <button type="button" className="wb-wd-btn wb-wd-btn--primary" onClick={() => void createTarget()} disabled={!newTargetTitle.trim() || busy}>
                  <span>创建</span>
                </button>
              </div>
            )}
          </div>

          <div className="wb-wd-oc-basket-summary">
            <span>已选 {basket.items.length} 段 · 约 {fmtWordCount(basketWords)} 字</span>
            {basket.items.length > 0 && (
              <button type="button" className="wb-wd-oc-linkbtn" onClick={clearBasket}>清空</button>
            )}
          </div>
          {staleBasketCount > 0 && (
            <div className="wb-wd-oc-basket-warn">
              <UiIcon name="alert-triangle" size={14} />
              <span>{staleBasketCount} 段原文已改动或找不到，已标失效；送入前请移除或重新收集</span>
            </div>
          )}

          <div className="wb-wd-oc-basket-list">
            {basket.items.length === 0 && (
              <div className="wb-wd-oc-basket-empty">
                从中间大纲勾选后加入收集篮，或点「批量翻阅」一张张挑。收集篮会自动保存，切走再回来还在。
              </div>
            )}
            {basketGroups.map((g) => (
              <div key={g.sourcePath} className="wb-wd-oc-basket-group">
                <div className="wb-wd-oc-basket-grouphead">
                  <UiIcon name="file-text" size={14} />
                  <span title={g.sourcePath}>{g.sourceTitle}</span>
                  <span className="wb-wd-oc-basket-groupcount">{g.items.length}</span>
                </div>
                {g.items.map((it) => {
                  const v = validation[it.id]
                  const status = v?.status ?? 'loading'
                  const doc = docs[it.sourcePath]
                  const heading = v?.heading
                  return (
                    <div key={it.id} className="wb-wd-oc-basket-item" data-stale={status === 'stale'}>
                      <button
                        type="button"
                        className="wb-wd-oc-basket-item-main"
                        onClick={() => {
                          if (status === 'ok' && heading && doc) openSourceAtHeading(it.sourcePath, heading.line)
                          else if (doc) openSourceAtHeading(it.sourcePath, it.line)
                        }}
                        title="打开原文对应位置"
                      >
                        <span className="wb-wd-oc-lv" data-level={it.level}>H{it.level}</span>
                        <span className="wb-wd-oc-basket-item-title">{it.title}</span>
                        {status === 'stale' && <span className="wb-wd-oc-stale">原文已改动</span>}
                        {status === 'loading' && <span className="wb-wd-oc-stale">校验中…</span>}
                      </button>
                      <span className="wb-wd-oc-basket-item-words">{fmtWordCount(it.words)} 字</span>
                      <button type="button" className="wb-wd-btn wb-wd-btn--icon wb-wd-oc-basket-remove" onClick={() => removeBasketItem(it.id)} title="移出收集篮" aria-label={`移出 ${it.title}`}>
                        <UiIcon name="x" size={12} />
                      </button>
                    </div>
                  )
                })}
              </div>
            ))}
          </div>

          <div className="wb-wd-oc-basket-footer">
            <button type="button" className="wb-wd-btn" onClick={openBasketReader} disabled={basket.items.length === 0 || busy}>
              <UiIcon name="book-open" size={14} />
              <span>翻阅已选（{basket.items.length}）</span>
            </button>
            <button type="button" className="wb-wd-btn wb-wd-btn--primary" onClick={() => void openPreview()} disabled={basket.items.length === 0 || !basket.targetPath || busy}>
              <UiIcon name="clipboard-list" size={14} />
              <span>{busy ? '处理中…' : '送入目标文档'}</span>
            </button>
          </div>
        </aside>
      </div>

      {reader && (
        <BatchOutlineReader
          deck={reader.deck}
          initialKeptIds={reader.initialKeptIds}
          onKeep={handleReaderKeep}
          onSkip={handleReaderSkip}
          onOpenSource={openSourceAtHeading}
          onClose={() => setReader(null)}
          onRequestCommit={() => { void openPreview() }}
        />
      )}

      {preview && (
        <div className="wb-wd-oc-overlay" role="dialog" aria-modal="true" aria-label="送入预览" onClick={(e) => { if (e.target === e.currentTarget && !busy) setPreview(null) }}>
          <div className="wb-wd-oc-preview">
            <div className="wb-wd-oc-preview-head">
              <div>
                <h3>送入预览</h3>
                <div className="wb-wd-oc-preview-target">
                  <span>目标：</span>
                  <b>{preview.targetTitle}</b>
                  <span className="wb-wd-oc-preview-path">{preview.plan.targetPath}</span>
                </div>
              </div>
              <button type="button" className="wb-wd-btn wb-wd-btn--icon" onClick={() => setPreview(null)} disabled={busy} aria-label="关闭预览" title="关闭"><UiIcon name="x" size={14} /></button>
            </div>

            {preview.plan.staleIds.length > 0 && (
              <div className="wb-wd-oc-preview-warn">
                <UiIcon name="alert-triangle" size={14} />
                <span>{preview.plan.staleIds.length} 段原文已改动，已从本次送入中排除；关闭预览后请在收集篮移除失效条目。</span>
              </div>
            )}

            <div className="wb-wd-oc-preview-opts">
              <label className="wb-wd-oc-check-label" title="目标已有 H1 标题时，把移入章节整体降一级，避免出现多个 H1">
                <input
                  type="checkbox"
                  checked={preview.demote}
                  disabled={!preview.plan.hasTargetH1}
                  onChange={(e) => setPreview((p) => p ? { ...p, demote: e.target.checked } : p)}
                />
                <span>自动降一级（目标已有 H1 时把移入章节降为 H2/H3…）</span>
              </label>
              <label className="wb-wd-oc-check-label">
                <input
                  type="checkbox"
                  checked={preview.keepTrace}
                  onChange={(e) => setPreview((p) => p ? { ...p, keepTrace: e.target.checked } : p)}
                />
                <span>在源文保留去向痕迹「本段已移动至 [[目标]]」</span>
              </label>
            </div>

            <div className="wb-wd-oc-preview-list">
              {preview.plan.groups.map((g) => (
                <div key={g.sourcePath} className="wb-wd-oc-preview-group">
                  <div className="wb-wd-oc-preview-grouphead">
                    <UiIcon name="file-text" size={14} />
                    <span>{g.sourceTitle}</span>
                    <span className="wb-wd-oc-preview-groupcount">{g.items.length} 段</span>
                  </div>
                  {g.items.map((it) => {
                    const excluded = preview.excluded.has(it.id)
                    const dup = !!it.duplicate
                    return (
                      <label key={it.id} className="wb-wd-oc-preview-item" data-excluded={excluded}>
                        <input type="checkbox" checked={!excluded} onChange={() => togglePreviewItem(it.id)} disabled={busy} />
                        <span className="wb-wd-oc-lv" data-level={it.level}>H{it.level}</span>
                        <span className="wb-wd-oc-preview-item-title">{it.title}</span>
                        {dup && <span className="wb-wd-oc-preview-badge">目标中已存在</span>}
                        {demoteApplies && it.level === 1 && <span className="wb-wd-oc-preview-badge" data-tone="muted">H1 → H2</span>}
                        <span className="wb-wd-oc-preview-item-words">{fmtWordCount(it.words)} 字</span>
                      </label>
                    )
                  })}
                </div>
              ))}
            </div>

            <div className="wb-wd-oc-preview-foot">
              <div className="wb-wd-oc-preview-summary">
                <span>将送入 <b>{previewSelected}</b> 段 · 约 <b>{fmtWordCount(previewWords)}</b> 字 · 来自 <b>{previewSources}</b> 篇文档</span>
                {preview.plan.duplicateIds.length > 0 && (
                  <span className="wb-wd-oc-preview-dupnote">{preview.plan.duplicateIds.length} 段与目标已有内容重复，默认不勾选</span>
                )}
              </div>
              <div className="wb-wd-oc-preview-actions">
                <button type="button" className="wb-wd-btn" onClick={() => setPreview(null)} disabled={busy}>取消</button>
                <button
                  type="button"
                  className="wb-wd-btn wb-wd-btn--primary"
                  onClick={() => void executePreview()}
                  disabled={busy || previewSelected === 0}
                >
                  <UiIcon name="check" size={14} />
                  <span>{busy ? '正在送入…' : `确认送入 ${previewSelected} 段`}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}