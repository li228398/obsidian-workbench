// 豆包工作 · V5.1 写作台 Galley 连续编辑区
// 连续文档流 + 单节就地编辑（纯 Markdown 文本框）+ 防抖 / 离开 flush 写回 + 外部改动冲突条 + 单章专注
import React, { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'
import { TFile, type App } from 'obsidian'
import type { IHighlightBlocksPlugin } from '../../../types'
import { UiIcon } from '../../Icons'
import { fmtWordCount } from '../../../../../../../core/util/word-count'
import type { LoadedProject, ResolvedChapter } from './types'
import { GalleyMarkdown, GalleyRangePanel } from './GalleyParts'
import { GalleyEditor, type EditStatus, type GalleyErrorKind } from './GalleyEditor'
import { startSingleChapterFocus, type SingleChapterFocusHandle } from './galley-focus'
import {
  GALLEY_DEBOUNCE_MS,
  GALLEY_MAX_WAIT_MS,
  formatClock,
  getGalleySession,
  hashText,
  localDateKey,
  nextDocWritingStat,
  nextWritingStats,
  resolveGalleyRange,
  setGalleySession,
  subtreeChapterIndices,
  wordsOfText,
} from './galley-model'
import { loadPasture } from '../../field-manor/io'
import {
  recreateChapterFile,
  readDiskChapter,
  saveChapterText,
} from './service'
import { saveAnalyticsData, setPastureRaw } from '../../../core/memory/analyticsStorage'

export interface GalleyHistoryLike {
  isAvailable?: () => boolean
  captureSnapshot?: (path: string) => unknown
}

export interface GalleyViewProps {
  app: App
  plugin: IHighlightBlocksPlugin
  project: LoadedProject
  selectedIndex: number
  layout: 'wide' | 'mid' | 'narrow'
  history?: GalleyHistoryLike
  onSelectChapter: (idx: number) => void
  onOpenFile: (path: string, line?: number) => void
  onExit: () => void
  onSaved?: (info: { index: number; path: string; words: number; delta: number }) => void
}

export interface GalleyHandle {
  /** flush 当前节并退出编辑态；冲突 / 失败返回 false（由父级拦住切阶段） */
  flush: () => Promise<boolean>
  isEditing: () => boolean
}

type ErrorKind = GalleyErrorKind
interface SectionDoc { text: string; hash: string; words: number }

export const GalleyView = forwardRef<GalleyHandle, GalleyViewProps>(function GalleyView(props, ref) {
  const { app, plugin, project, selectedIndex, layout, history, onSelectChapter, onOpenFile, onExit, onSaved } = props
  const folder = project.folderPath
  const chapters = project.chapters

  const projectRef = useRef(project); projectRef.current = project
  const onSelectRef = useRef(onSelectChapter); onSelectRef.current = onSelectChapter
  const onSavedRef = useRef(onSaved); onSavedRef.current = onSaved
  const historyRef = useRef(history); historyRef.current = history
  const mountedRef = useRef(true)
  const sessionInitRef = useRef(false)
  const initialSession = useMemo(() => getGalleySession(folder), [folder])
  // 从结构页选中别的章节再进连续写：尊重当前选中章；同一章节返回则恢复上次范围 / 活动节 / 滚动位置
  const restoreSession = !!(initialSession?.rangeIndices && initialSession.rangeIndices.includes(selectedIndex))

  // ───────── 范围与正文加载 ─────────
  const [rangeWanted, setRangeWanted] = useState<number[]>(() => {
    if (restoreSession && initialSession?.rangeIndices && initialSession.rangeIndices.length > 0) return initialSession.rangeIndices
    return subtreeChapterIndices(chapters, selectedIndex)
  })
  const [docs, setDocs] = useState<Record<number, SectionDoc>>({})
  const docsRef = useRef(docs); docsRef.current = docs
  const [docsKey, setDocsKey] = useState('')
  const loadGenRef = useRef(0)

  const wordsByIndex = useMemo(() => {
    const map: Record<number, number> = {}
    for (const [k, v] of Object.entries(docs)) map[Number(k)] = v.words
    return map
  }, [docs])
  const resolvedRange = useMemo(() => resolveGalleyRange(chapters, rangeWanted, wordsByIndex), [chapters, rangeWanted, wordsByIndex])
  const sectionIndices = resolvedRange.indices
  const sectionKey = sectionIndices.join(',')
  const rangeRef = useRef(sectionIndices); rangeRef.current = sectionIndices

  const [activeIndex, setActiveIndex] = useState<number>(() => {
    const init = restoreSession && initialSession?.rangeIndices && initialSession.rangeIndices.length > 0
      ? initialSession.rangeIndices
      : subtreeChapterIndices(chapters, selectedIndex)
    const usable = init.filter((i) => chapters[i]?.valid && chapters[i]?.fileExists)
    if (restoreSession && initialSession && usable.includes(initialSession.activeIndex)) return initialSession.activeIndex
    if (usable.includes(selectedIndex)) return selectedIndex
    return usable[0] ?? chapters[selectedIndex]?.index ?? 0
  })
  const activeRef = useRef(activeIndex); activeRef.current = activeIndex

  useEffect(() => {
    if (sectionIndices.length === 0) return
    if (!sectionIndices.includes(activeIndex)) {
      setActiveIndex(sectionIndices[0])
      activeRef.current = sectionIndices[0]
    }
  }, [sectionIndices, activeIndex])

  useEffect(() => {
    const gen = ++loadGenRef.current
    setDocsKey('')
    void (async () => {
      const entries: Array<[number, SectionDoc | null]> = await Promise.all(sectionIndices.map(async (idx): Promise<[number, SectionDoc | null]> => {
        const ch = chapters[idx]
        if (!ch?.filePath) return [idx, null]
        const file = app.vault.getAbstractFileByPath(ch.filePath)
        if (!(file instanceof TFile)) return [idx, null]
        try {
          const text = await app.vault.read(file)
          return [idx, { text, hash: hashText(text), words: wordsOfText(text) }]
        } catch { return [idx, null] }
      }))
      if (gen !== loadGenRef.current || !mountedRef.current) return
      const next: Record<number, SectionDoc> = {}
      for (const [idx, doc] of entries) if (doc) next[idx] = doc
      docsRef.current = next
      setDocs(next)
      setDocsKey(sectionKey)
    })()
    // 只在范围 / 作品变化时整批读盘；project.chapters 的字数刷新不在这里重读
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [app, folder, sectionKey])

  const docsLoaded = docsKey !== '' || sectionIndices.length === 0

  // ───────── 懒渲染（首屏只渲染活动节与相邻几节） ─────────
  const [awake, setAwake] = useState<Set<number>>(() => new Set())
  const lazyObserverRef = useRef<IntersectionObserver | null>(null)
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return
    const ob = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue
        const raw = (e.target as HTMLElement).dataset.galleyIdx
        if (raw == null) continue
        const idx = Number(raw)
        ob.unobserve(e.target)
        setAwake((prev) => {
          if (prev.has(idx)) return prev
          const next = new Set(prev); next.add(idx); return next
        })
      }
    }, { rootMargin: '400px 0px' })
    lazyObserverRef.current = ob
    return () => { ob.disconnect(); lazyObserverRef.current = null }
  }, [])
  useEffect(() => {
    const pos = sectionIndices.indexOf(activeIndex)
    if (pos < 0) return
    setAwake((prev) => {
      const next = new Set(prev)
      let changed = false
      for (let k = pos - 2; k <= pos + 2; k++) {
        const idx = sectionIndices[k]
        if (idx !== undefined && !next.has(idx)) { next.add(idx); changed = true }
      }
      return changed ? next : prev
    })
  }, [activeIndex, sectionIndices])

  // ───────── 会话内统计（复用 writingStats / docWritingStats） ─────────
  const [statsState, setStatsState] = useState<{ todayWritten: number; goalDaily: number }>({ todayWritten: 0, goalDaily: 500 })
  const statsRef = useRef(statsState); statsRef.current = statsState
  const [sessionDelta, setSessionDelta] = useState(0)

  useEffect(() => {
    let alive = true
    void loadPasture(plugin).then((pd) => {
      if (!alive || !mountedRef.current) return
      const today = localDateKey(Date.now())
      const ws = pd.writingStats as { todayDate?: string; todayWritten?: number; goalDaily?: number } | undefined
      setStatsState({
        todayWritten: ws?.todayDate === today ? Math.max(0, Number(ws.todayWritten) || 0) : 0,
        goalDaily: Math.max(1, Number(ws?.goalDaily) || 500),
      })
    }).catch(() => { /* 统计读不到不影响写作 */ })
    return () => { alive = false }
  }, [plugin, folder])

  const recordStats = useCallback(async (path: string, newWords: number, delta: number, baseTotal: number) => {
    try {
      const today = localDateKey(Date.now())
      const pd = await loadPasture(plugin)
      const total = Math.max(0, baseTotal + delta)
      const nextWS = nextWritingStats(pd.writingStats as any, delta, total, today)
      const docStats: Record<string, { date: string; baseline: number; today: number }> = { ...(pd.docWritingStats ?? {}) }
      docStats[path] = nextDocWritingStat(docStats[path], newWords, delta, today)
      setPastureRaw(JSON.stringify({ ...pd, writingStats: nextWS, docWritingStats: docStats }))
      await saveAnalyticsData(app)
      if (mountedRef.current) setStatsState({ todayWritten: nextWS.todayWritten, goalDaily: nextWS.goalDaily })
    } catch (e) {
      console.warn('[galley] 更新写作统计失败（不影响正文保存）', e)
    }
  }, [app, plugin])

  // ───────── 就地编辑状态机 ─────────
  const [editingIndex, setEditingIndex] = useState<number | null>(null)
  const editingIndexRef = useRef<number | null>(null)
  const [editText, setEditText] = useState('')
  const editTextRef = useRef('')
  const [status, setStatus] = useState<EditStatus>('reading')
  const statusRef = useRef<EditStatus>('reading')
  const setStatusSafe = useCallback((s: EditStatus) => { statusRef.current = s; if (mountedRef.current) setStatus(s) }, [])
  const [savedAt, setSavedAt] = useState(0)
  const [saveError, setSaveError] = useState('')
  const [errorKind, setErrorKind] = useState<ErrorKind>('error')
  const errorKindRef = useRef<ErrorKind>('error')
  const [conflictDisk, setConflictDisk] = useState('')
  const [conflictHash, setConflictHash] = useState('')
  const conflictHashRef = useRef('')
  const [blockMsg, setBlockMsg] = useState('')
  const [otherLeafOpen, setOtherLeafOpen] = useState(false)
  const [confirmRecreate, setConfirmRecreate] = useState(false)

  const baseHashRef = useRef('')
  const dirtySinceRef = useRef<number | null>(null)
  const composingRef = useRef(false)
  const savePromiseRef = useRef<Promise<boolean> | null>(null)
  const debounceRef = useRef<number | null>(null)
  const maxTimerRef = useRef<number | null>(null)
  const doFlushRef = useRef<(opts?: { force?: boolean; snapshotFirst?: boolean }) => Promise<boolean>>(async () => true)
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const secElsRef = useRef<Record<number, HTMLElement | null>>({})
  const scrollTopRef = useRef(0)

  const clearTimers = useCallback(() => {
    if (debounceRef.current) { window.clearTimeout(debounceRef.current); debounceRef.current = null }
    if (maxTimerRef.current) { window.clearTimeout(maxTimerRef.current); maxTimerRef.current = null }
  }, [])

  const persistSession = useCallback((patch: Partial<{ rangeIndices: number[] | null; activeIndex: number; scrollTop: number; editIndex: number | null }>) => {
    const folderNow = projectRef.current?.folderPath
    if (folderNow) setGalleySession(folderNow, patch)
  }, [])

  const finishEditState = useCallback(() => {
    clearTimers()
    editingIndexRef.current = null
    editTextRef.current = ''
    dirtySinceRef.current = null
    composingRef.current = false
    setEditingIndex(null)
    setStatusSafe('reading')
    setConfirmRecreate(false)
    setBlockMsg('')
    setOtherLeafOpen(false)
    persistSession({ editIndex: null })
  }, [clearTimers, persistSession, setStatusSafe])

  const scheduleFromNow = useCallback((delay: number) => {
    if (debounceRef.current) window.clearTimeout(debounceRef.current)
    debounceRef.current = window.setTimeout(() => {
      debounceRef.current = null
      if (!composingRef.current) void doFlushRef.current()
    }, delay)
  }, [])

  const doFlush = useCallback(async (opts: { force?: boolean; snapshotFirst?: boolean } = {}): Promise<boolean> => {
    clearTimers()
    const idx = editingIndexRef.current
    if (idx === null) return true
    if (savePromiseRef.current) {
      const ok = await savePromiseRef.current
      if (!ok) return false
      const cur = editingIndexRef.current
      if (cur === null) return true
      if (editTextRef.current === (docsRef.current[cur]?.text ?? '')) return true
    }
    const curIdx = editingIndexRef.current
    if (curIdx === null) return true
    const doc = docsRef.current[curIdx]
    const textNow = editTextRef.current
    if (!doc) { setErrorKind('error'); errorKindRef.current = 'error'; setSaveError('这一节的正文还没有载入'); setStatusSafe('error'); return false }
    if (textNow === doc.text && !opts.force) {
      if (statusRef.current === 'dirty') setStatusSafe('editing')
      return true
    }
    const path = projectRef.current?.chapters[curIdx]?.filePath
    if (!path) { setErrorKind('error'); errorKindRef.current = 'error'; setSaveError('章节文件路径不存在'); setStatusSafe('error'); return false }
    const baseTotal = projectRef.current?.totalWords ?? 0
    setStatusSafe('saving')
    const run = (async (): Promise<boolean> => {
      if (opts.snapshotFirst) {
        try {
          const h = historyRef.current
          if (h?.isAvailable?.() && h.captureSnapshot) await h.captureSnapshot(path)
        } catch { /* 快照失败不阻断显式覆盖，但不会写入磁盘前内容 */ }
      }
      const res = await saveChapterText(app, path, textNow, baseHashRef.current, { force: !!opts.force })
      if (!mountedRef.current) return res.status === 'saved'
      if (res.status === 'saved') {
        const oldWords = doc.words
        const newWords = wordsOfText(textNow)
        const delta = newWords - oldWords
        baseHashRef.current = res.hash
        const nextDoc: SectionDoc = { text: textNow, hash: res.hash, words: newWords }
        docsRef.current = { ...docsRef.current, [curIdx]: nextDoc }
        setDocs(docsRef.current)
        setSavedAt(Date.now())
        setSaveError('')
        setConfirmRecreate(false)
        if (editingIndexRef.current === curIdx && editTextRef.current !== textNow) {
          dirtySinceRef.current = Date.now()
          setStatusSafe('dirty')
        } else if (editingIndexRef.current === curIdx) {
          setStatusSafe('saved')
        }
        if (delta !== 0) setSessionDelta((d) => d + delta)
        onSavedRef.current?.({ index: curIdx, path, words: newWords, delta })
        void recordStats(path, newWords, delta, baseTotal)
        return true
      }
      if (res.status === 'conflict') {
        conflictHashRef.current = res.diskHash
        setConflictDisk(res.disk)
        setConflictHash(res.diskHash)
        setStatusSafe('conflict')
        return false
      }
      if (res.status === 'missing') {
        errorKindRef.current = 'missing'
        setErrorKind('missing')
        setSaveError('章节文件已不存在，可能是被移动或删除了')
        setStatusSafe('error')
        return false
      }
      errorKindRef.current = 'error'
      setErrorKind('error')
      setSaveError(res.message || '写入失败')
      setStatusSafe('error')
      return false
    })()
    savePromiseRef.current = run.catch(() => false)
    const ok = await savePromiseRef.current
    savePromiseRef.current = null
    if (!mountedRef.current) return ok
    if (ok) {
      const still = editingIndexRef.current
      if (still !== null) {
        const latest = docsRef.current[still]
        if (latest && editTextRef.current !== latest.text) {
          dirtySinceRef.current = Date.now()
          setStatusSafe('dirty')
          scheduleFromNow(0)
        }
      }
    }
    return ok
  }, [app, clearTimers, recordStats, scheduleFromNow, setStatusSafe])
  doFlushRef.current = doFlush

  const handleEditChange = useCallback((value: string) => {
    editTextRef.current = value
    setEditText(value)
    setBlockMsg('')
    const idx = editingIndexRef.current
    if (idx === null) return
    const doc = docsRef.current[idx]
    const dirty = !!doc && value !== doc.text
    if (!dirty) {
      if (statusRef.current !== 'saving') setStatusSafe('editing')
      return
    }
    if (statusRef.current !== 'saving' && statusRef.current !== 'conflict' && statusRef.current !== 'error') setStatusSafe('dirty')
    if (composingRef.current) return
    if (dirtySinceRef.current === null) {
      dirtySinceRef.current = Date.now()
      if (maxTimerRef.current) window.clearTimeout(maxTimerRef.current)
      maxTimerRef.current = window.setTimeout(() => {
        maxTimerRef.current = null
        if (!composingRef.current) void doFlushRef.current()
      }, GALLEY_MAX_WAIT_MS)
    }
    scheduleFromNow(GALLEY_DEBOUNCE_MS)
  }, [scheduleFromNow, setStatusSafe])

  /** flush 并退出编辑态；冲突 / 失败时留在节内并给提示 */
  const requestLeave = useCallback(async (): Promise<boolean> => {
    if (editingIndexRef.current === null) return true
    if (statusRef.current === 'conflict') {
      setBlockMsg('这一节和磁盘版本冲突了：先选「重新载入磁盘版本」或「保留我的并覆盖」，再离开。')
      return false
    }
    if (statusRef.current === 'error') {
      setBlockMsg('这一节还没保存成功：先重试保存或打开单篇处理，再离开。')
      return false
    }
    const ok = await doFlushRef.current()
    if (!ok) {
      setBlockMsg('保存还没完成，请先处理上面的提示。')
      return false
    }
    finishEditState()
    return true
  }, [finishEditState])

  const syncFromDisk = useCallback(async (idx: number) => {
    const ch = projectRef.current?.chapters[idx]
    const path = ch?.filePath
    if (!path) return
    const res = await readDiskChapter(app, path)
    if (!mountedRef.current || res.status !== 'ok') return
    const nextDoc: SectionDoc = { text: res.text, hash: res.hash, words: wordsOfText(res.text) }
    docsRef.current = { ...docsRef.current, [idx]: nextDoc }
    setDocs(docsRef.current)
    if (editingIndexRef.current === idx) {
      baseHashRef.current = res.hash
      editTextRef.current = res.text
      setEditText(res.text)
      setConflictDisk(''); setConflictHash(''); conflictHashRef.current = ''
      setStatusSafe('editing')
    }
  }, [app, setStatusSafe])

  const startEdit = useCallback(async (idx: number) => {
    if (editingIndexRef.current === idx) return
    if (editingIndexRef.current !== null) {
      const ok = await requestLeave()
      if (!ok) return
    }
    const doc = docsRef.current[idx]
    const ch = projectRef.current?.chapters[idx]
    if (!doc || !ch?.filePath) return
    clearTimers()
    baseHashRef.current = doc.hash
    editTextRef.current = doc.text
    setEditText(doc.text)
    dirtySinceRef.current = null
    composingRef.current = false
    savePromiseRef.current = null
    editingIndexRef.current = idx
    setEditingIndex(idx)
    setActiveIndex(idx); activeRef.current = idx
    setBlockMsg('')
    setSaveError(''); setConfirmRecreate(false); setConflictDisk(''); setConflictHash(''); conflictHashRef.current = ''
    setStatusSafe('editing')
    persistSession({ activeIndex: idx, editIndex: idx })
    onSelectRef.current(idx)
    try {
      const busy = app.workspace.getLeavesOfType('markdown').some((l: any) => l?.view?.file?.path === ch.filePath)
      setOtherLeafOpen(busy)
    } catch { setOtherLeafOpen(false) }
    window.requestAnimationFrame(() => {
      const ta = textareaRef.current
      if (ta) { ta.focus(); try { const n = ta.value.length; ta.setSelectionRange(n, n) } catch { /* 忽略 */ } }
    })
  }, [clearTimers, persistSession, requestLeave, setStatusSafe])

  const reloadDiskVersion = useCallback(async () => {
    const idx = editingIndexRef.current
    if (idx === null) return
    const path = projectRef.current?.chapters[idx]?.filePath
    if (!path) return
    clearTimers()
    const res = await readDiskChapter(app, path)
    if (!mountedRef.current || idx !== editingIndexRef.current) return
    if (res.status === 'ok') {
      const doc: SectionDoc = { text: res.text, hash: res.hash, words: wordsOfText(res.text) }
      docsRef.current = { ...docsRef.current, [idx]: doc }
      setDocs(docsRef.current)
      baseHashRef.current = res.hash
      editTextRef.current = res.text
      setEditText(res.text)
      dirtySinceRef.current = null
      setConflictDisk(''); setConflictHash(''); conflictHashRef.current = ''
      setBlockMsg('')
      setStatusSafe('editing')
    } else if (res.status === 'missing') {
      errorKindRef.current = 'missing'; setErrorKind('missing')
      setSaveError('磁盘上已经找不到这个章节文件')
      setStatusSafe('error')
    } else {
      errorKindRef.current = 'error'; setErrorKind('error')
      setSaveError(res.message)
      setStatusSafe('error')
    }
  }, [app, clearTimers, setStatusSafe])

  const overwriteConflict = useCallback(async () => {
    if (!conflictHashRef.current) return
    setBlockMsg('')
    const ok = await doFlushRef.current({ force: true, snapshotFirst: true })
    if (ok) {
      setConflictDisk(''); setConflictHash(''); conflictHashRef.current = ''
    }
  }, [])

  const doRecreate = useCallback(async () => {
    const idx = editingIndexRef.current
    if (idx === null || !confirmRecreate) return
    const path = projectRef.current?.chapters[idx]?.filePath
    if (!path) return
    const textNow = editTextRef.current
    const baseTotal = projectRef.current?.totalWords ?? 0
    setStatusSafe('saving')
    const res = await recreateChapterFile(app, path, textNow)
    if (!mountedRef.current) return
    if (res.status === 'saved') {
      const oldWords = docsRef.current[idx]?.words ?? 0
      const newWords = wordsOfText(textNow)
      const delta = newWords - oldWords
      baseHashRef.current = res.hash
      docsRef.current = { ...docsRef.current, [idx]: { text: textNow, hash: res.hash, words: newWords } }
      setDocs(docsRef.current)
      setSavedAt(Date.now())
      setSaveError(''); setConfirmRecreate(false)
      setStatusSafe('saved')
      setSessionDelta((d) => d + delta)
      onSavedRef.current?.({ index: idx, path, words: newWords, delta })
      void recordStats(path, newWords, delta, baseTotal)
    } else {
      errorKindRef.current = res.status === 'missing' ? 'missing' : 'error'
      setErrorKind(errorKindRef.current)
      setSaveError(res.status === 'error' ? res.message : '重新创建失败')
      setStatusSafe('error')
    }
  }, [app, confirmRecreate, recordStats, setStatusSafe])

  const exitEdit = useCallback(async () => {
    const ok = await doFlushRef.current()
    if (ok) finishEditState()
  }, [finishEditState])

  // ───────── 单章专注（原生笔记叶 + 工作区级类 + 迷你条） ─────────
  const cleanupFocusRef = useRef<(() => void) | null>(null)

  const enterFocus = useCallback(async (idx: number) => {
    if (!(await requestLeave())) return
    cleanupFocusRef.current?.()
    const handle = startSingleChapterFocus({
      app,
      getChapters: () => projectRef.current?.chapters ?? [],
      getSections: () => rangeRef.current,
      getTodayWritten: () => statsRef.current.todayWritten,
      onExit: (cur) => {
        cleanupFocusRef.current = null
        setActiveIndex(cur); activeRef.current = cur
        persistSession({ activeIndex: cur })
        onSelectRef.current(cur)
        void syncFromDisk(cur)
      },
      onFail: (msg) => setBlockMsg(msg),
    }, idx)
    if (handle) cleanupFocusRef.current = () => { handle.dispose(); cleanupFocusRef.current = null }
  }, [app, persistSession, requestLeave, syncFromDisk])
  // ───────── 离开 / 范围 / 切换 / 专注 ─────────
  const activateSection = useCallback(async (idx: number) => {
    if (idx === activeRef.current && editingIndexRef.current !== idx) return
    if (editingIndexRef.current !== null && editingIndexRef.current !== idx) {
      const ok = await requestLeave()
      if (!ok) return
    }
    setActiveIndex(idx); activeRef.current = idx
    persistSession({ activeIndex: idx })
    onSelectRef.current(idx)
  }, [persistSession, requestLeave])

  const navSection = useCallback(async (step: number) => {
    const list = rangeRef.current
    const pos = list.indexOf(activeRef.current)
    if (pos < 0) return
    const target = list[pos + step]
    if (target === undefined) return
    await activateSection(target)
    const el = secElsRef.current[target]
    if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [activateSection])

  const [rangeOpen, setRangeOpen] = useState(false)
  const [rangeDraft, setRangeDraft] = useState<number[]>([])
  const openRangePanel = useCallback(() => {
    setRangeDraft([...rangeRef.current])
    setRangeOpen(true)
  }, [])
  const applyRange = useCallback(async (next: number[]) => {
    if (next.length === 0) return
    if (!(await requestLeave())) return
    setRangeWanted(next)
    persistSession({ rangeIndices: next })
    setAwake(new Set())
    setRangeOpen(false)
    setDocsKey('')
  }, [persistSession, requestLeave])
  const useSubtreeRange = useCallback(() => {
    const list = subtreeChapterIndices(projectRef.current?.chapters ?? [], activeRef.current)
    setRangeDraft(list)
  }, [])

  const handleExit = useCallback(async () => {
    if (!(await requestLeave())) return
    persistSession({ activeIndex: activeRef.current })
    onExit()
  }, [onExit, persistSession, requestLeave])
  const handleFocus = useCallback(async () => {
    await enterFocus(activeRef.current)
  }, [enterFocus])

  useImperativeHandle(ref, () => ({
    flush: requestLeave,
    isEditing: () => editingIndexRef.current !== null,
  }), [requestLeave])

  // 滚动位置记忆
  const onFlowScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
    const top = e.currentTarget.scrollTop
    scrollTopRef.current = top
    persistSession({ scrollTop: top })
  }, [persistSession])

  // 初始恢复滚动位置（只在第一次正文载入后）
  useEffect(() => {
    if (!docsLoaded || sessionInitRef.current) return
    sessionInitRef.current = true
    const top = restoreSession ? (initialSession?.scrollTop ?? 0) : 0
    if (top <= 0) return
    window.requestAnimationFrame(() => {
      if (scrollRef.current) scrollRef.current.scrollTop = top
    })
  }, [docsLoaded, initialSession])

  // 卸载：清计时器 / 退出专注 / 尽力落盘 / 记会话
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      clearTimers()
      cleanupFocusRef.current?.()
      const idx = editingIndexRef.current
      if (idx !== null) {
        const doc = docsRef.current[idx]
        const textNow = editTextRef.current
        const path = projectRef.current?.chapters[idx]?.filePath
        if (path && doc && textNow !== doc.text) {
          void saveChapterText(app, path, textNow, baseHashRef.current).catch(() => { /* 卸载时尽力而为 */ })
        }
      }
      const folderNow = projectRef.current?.folderPath
      if (folderNow) {
        setGalleySession(folderNow, {
          activeIndex: activeRef.current,
          scrollTop: scrollTopRef.current,
          editIndex: editingIndexRef.current,
        })
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 文本框自动增高
  useEffect(() => {
    const ta = textareaRef.current
    if (!ta) return
    ta.style.height = 'auto'
    const next = Math.max(220, Math.min(1200, ta.scrollHeight + 4))
    ta.style.height = `${next}px`
  }, [editText, editingIndex])

  // ───────── 展示数据 ─────────
  const totalWords = project.totalWords
  const targetWords = project.parsed.frontmatter.targetWords
  const progressPct = targetWords && targetWords > 0 ? Math.min(100, Math.round((totalWords / targetWords) * 100)) : 0
  const draftRangeIndices = rangeDraft
  const sectionCount = sectionIndices.length

  const statusText = (() => {
    if (status === 'dirty') return '未保存'
    if (status === 'saving') return '保存中…'
    if (status === 'saved') return savedAt ? `已保存 ${formatClock(savedAt)}` : '已保存'
    if (status === 'conflict') return '保存冲突'
    if (status === 'error') return '保存失败'
    return editingIndex !== null ? '编辑中' : '只读'
  })()

  const renderSection = (idx: number, pos: number) => {
    const ch: ResolvedChapter | undefined = chapters[idx]
    if (!ch) return null
    const doc = docs[idx]
    const isActive = idx === activeIndex
    const isEditing = idx === editingIndex
    const words = doc?.words ?? ch.words
    const isAwake = awake.has(idx)
    return (
      <section
        key={`${ch.linkTarget}-${idx}`}
        ref={(el) => { secElsRef.current[idx] = el }}
        className="wb-wd-galley-sec"
        data-active={isActive}
        data-editing={isEditing}
        aria-label={`第 ${pos + 1} 节 ${ch.displayTitle || '未命名章节'}`}
        onMouseDown={() => { if (!isEditing && idx !== activeIndex) void activateSection(idx) }}
      >
        <div className="wb-wd-galley-sechead">
          <span className="wb-wd-galley-secno">第 {pos + 1} 节</span>
          <button
            type="button"
            className="wb-wd-galley-sectitle"
            onClick={(e) => { e.stopPropagation(); if (ch.filePath) onOpenFile(ch.filePath, 1) }}
            title="打开单篇原生笔记"
          >
            {ch.displayTitle || '未命名章节'}
          </button>
          <span className="wb-wd-lf-statuspill" data-status={ch.status}>{ch.status}</span>
          <span className="wb-wd-galley-secwords">
            {fmtWordCount(words)} 字{ch.targetWords ? ` / ${fmtWordCount(ch.targetWords)}` : ''}
          </span>
          <span className="wb-wd-galley-secstatus" data-state={isEditing ? status : 'reading'}>
            {isEditing ? statusText : isActive ? '当前节' : ''}
          </span>
          <span className="wb-wd-galley-secactions">
            {isEditing ? (
              <button type="button" className="wb-wd-btn wb-wd-btn--primary" onClick={(e) => { e.stopPropagation(); void exitEdit() }} disabled={status === 'saving'}>
                <UiIcon name="check-circle-2" size={13} /><span>完成</span>
              </button>
            ) : (
              <button
                type="button"
                className="wb-wd-btn wb-wd-btn--ghost"
                onClick={(e) => { e.stopPropagation(); void startEdit(idx) }}
                disabled={!doc || status === 'saving'}
              >
                <UiIcon name="pencil" size={13} /><span>编辑本节</span>
              </button>
            )}
            <button
              type="button"
              className="wb-wd-btn wb-wd-btn--icon"
              title="单章专注：在原生笔记里专心写这一节"
              aria-label="单章专注"
              onClick={(e) => { e.stopPropagation(); void enterFocus(idx) }}
            >
              <UiIcon name="maximize" size={13} />
            </button>
            <button
              type="button"
              className="wb-wd-btn wb-wd-btn--icon"
              title="打开单篇原生笔记"
              aria-label="打开单篇"
              disabled={!ch.filePath}
              onClick={(e) => { e.stopPropagation(); if (ch.filePath) onOpenFile(ch.filePath, 1) }}
            >
              <UiIcon name="arrow-up-right" size={13} />
            </button>
          </span>
        </div>

        {isEditing ? (
          <GalleyEditor
            chapter={ch}
            editText={editText}
            status={status}
            statusText={statusText}
            otherLeafOpen={otherLeafOpen}
            saveError={saveError}
            errorKind={errorKind}
            conflictDisk={conflictDisk}
            blockMsg={blockMsg}
            confirmRecreate={confirmRecreate}
            historyAvailable={!!historyRef.current?.isAvailable?.()}
            textareaRef={textareaRef as React.RefObject<HTMLTextAreaElement>}
            onChange={handleEditChange}
            onBlur={() => { if (!composingRef.current) void doFlushRef.current() }}
            onCompositionStart={() => { composingRef.current = true; clearTimers() }}
            onCompositionEnd={() => {
              composingRef.current = false
              handleEditChange(textareaRef.current?.value ?? editTextRef.current)
            }}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); void doFlushRef.current() }
              else if (e.key === 'Escape') { e.preventDefault(); void exitEdit() }
            }}
            onDone={() => void exitEdit()}
            onFlush={() => void doFlushRef.current()}
            onReloadDisk={() => void reloadDiskVersion()}
            onOverwrite={() => void overwriteConflict()}
            onRecreateClick={() => { if (confirmRecreate) void doRecreate(); else setConfirmRecreate(true) }}
            onOpenFile={() => { if (ch.filePath) onOpenFile(ch.filePath, 1) }}
          />
        ) : !isAwake || !doc ? (
          <div
            className="wb-wd-galley-lazy"
            data-galley-idx={idx}
            ref={(el) => { if (el && lazyObserverRef.current) lazyObserverRef.current.observe(el) }}
          >
            {docsLoaded ? '继续向下滚动时载入这一节正文…' : '正在读取这一节正文…'}
          </div>
        ) : doc.text.trim() ? (
          <GalleyMarkdown app={app} text={doc.text} sourcePath={ch.filePath ?? ''} />
        ) : (
          <div className="wb-wd-galley-emptysec">
            <span>这一节还没有正文。</span>
            <button type="button" className="wb-wd-btn wb-wd-btn--ghost" onClick={(e) => { e.stopPropagation(); void startEdit(idx) }}>
              <UiIcon name="pencil" size={13} /><span>写这一节</span>
            </button>
          </div>
        )}
      </section>
    )
  }

  return (
    <div className="wb-wd-galley" data-layout={layout}>
      <div className="wb-wd-galley-bar">
        <div className="wb-wd-galley-scope">
          <UiIcon name="pen-line" size={14} />
          <strong>连续写</strong>
          <span className="wb-wd-galley-scope-name" title={project.name}>{project.name}</span>
          <span className="wb-wd-galley-scope-meta">{sectionCount} 节{resolvedRange.skipped > 0 ? ` · 跳过 ${resolvedRange.skipped} 节` : ''}</span>
        </div>
        <div className="wb-wd-galley-stats" aria-label="字数统计">
          <span title="作品总字数 / 作品目标字数">
            {fmtWordCount(totalWords)}{targetWords ? ` / ${fmtWordCount(targetWords)}` : ''} 字{targetWords ? ` · ${progressPct}%` : ''}
          </span>
          <span title="今天全库写作净增字数（复用 writingStats）">今日 {fmtWordCount(statsState.todayWritten)}</span>
          <span title="本次打开连续写后新增字数（只存内存）">本次 {sessionDelta >= 0 ? '+' : '−'}{fmtWordCount(Math.abs(sessionDelta))}</span>
        </div>
        <div className="wb-wd-galley-baracts">
          <button type="button" className="wb-wd-btn wb-wd-btn--ghost" onClick={openRangePanel} aria-expanded={rangeOpen}>
            <UiIcon name="layers" size={13} /><span>调整范围</span>
          </button>
          <button type="button" className="wb-wd-btn wb-wd-btn--ghost" onClick={() => void handleFocus()} disabled={sectionCount === 0}>
            <UiIcon name="maximize" size={13} /><span>单章专注</span>
          </button>
          <button type="button" className="wb-wd-btn wb-wd-btn--ghost" onClick={() => void handleExit()}>
            <UiIcon name="x" size={13} /><span>退出</span>
          </button>
        </div>
      </div>

      {resolvedRange.notice && (
        <div className="wb-wd-galley-rangehint" role="status">
          <UiIcon name="alert-triangle" size={13} /><span>{resolvedRange.notice}</span>
        </div>
      )}

      {rangeOpen && (
        <GalleyRangePanel
          chapters={chapters}
          draft={draftRangeIndices}
          onDraftChange={setRangeDraft}
          onUseSubtree={useSubtreeRange}
          onCancel={() => setRangeOpen(false)}
          onApply={() => void applyRange(draftRangeIndices)}
        />
      )}
      <div className="wb-wd-galley-flow" ref={scrollRef} onScroll={onFlowScroll} aria-label="连续文档流">
        {sectionCount === 0 ? (
          <div className="wb-wd-galley-empty">
            <div className="wb-wd-galley-empty-title">这个范围里还没有可写的章节</div>
            <div className="wb-wd-galley-empty-desc">先在结构里建章并写好正文文件，或调整范围选入已有章节。</div>
            <div className="wb-wd-galley-empty-acts">
              <button type="button" className="wb-wd-btn wb-wd-btn--primary" onClick={openRangePanel}><UiIcon name="layers" size={13} /><span>调整范围</span></button>
              <button type="button" className="wb-wd-btn wb-wd-btn--ghost" onClick={() => void handleExit()}><span>回到结构</span></button>
            </div>
          </div>
        ) : (
          sectionIndices.map((idx, pos) => renderSection(idx, pos))
        )}
        {sectionCount > 0 && (
          <div className="wb-wd-galley-foot">
            <button type="button" className="wb-wd-btn wb-wd-btn--ghost" onClick={() => void navSection(-1)}><UiIcon name="chevron-up" size={13} /><span>上一节</span></button>
            <span className="wb-wd-galley-foot-meta">已到范围末尾 · 共 {sectionCount} 节</span>
            <button type="button" className="wb-wd-btn wb-wd-btn--ghost" onClick={() => void navSection(1)}><UiIcon name="chevron-down" size={13} /><span>下一节</span></button>
          </div>
        )}
      </div>
    </div>
  )
})

