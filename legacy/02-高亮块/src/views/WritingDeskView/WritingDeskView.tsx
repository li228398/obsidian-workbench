import { UiIcon } from '../../components/Icons'
/**
 * 写作台（左侧边栏） · 写作辅助与管理
 * 灵感来自 Obsidian BookSmith 插件。三段式：
 *   顶部：统计卡片（文档数 / 总字数 / 今日字数 / 目标完成度）
 *   中部：田野牧场「加工区」对应文件夹（田野牧场/合成产物）的全部文档
 *   底部：写作统计（实时字数、写作进度、每日写作量、目标完成度、
 *         中断统计、写作天数、日均字数）
 */
import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { App, TFile, Notice, MarkdownView, Menu } from 'obsidian'
import type { IHighlightBlocksPlugin } from '../../views/index'
import { loadPasture, savePasture } from '../../components/field-manor/io'
import type { WritingStats } from '../../components/field-manor/model'
import { RefDiffCard } from '../../components/writing-desk/RefDiffCard'
import { dragState } from '../../components/writing-desk/dragState'
import { parseFootnotes, resolveHeadingChain, buildFootnoteEntry } from '../../components/writing-desk/insertRef'
import { extractBlockIdFromLink, displayBlockName } from '../../utils/helpers'
import { withFileWriteLock } from '../../core/fileLock'
import { scanBacklinks } from '../../components/field-manor/panelsShared'
import { CollapsibleChips } from '../../components/CollapsibleChips'
import { promptTextModal } from '../../utils/promptModal'
import { copyText } from '../../utils/clipboard'
import { swallow } from '../../utils/swallow'
import { countTextWords } from '../../utils/wordCountCore'
import { fmtWordCount } from '../../../../../../core/util/word-count'

import { injectWritingDeskStyles } from './writingDeskStyles'
import { WORKSHOP_FOLDER, DOC_SORTS, DRAFT_HEADING, readDraft, appendDraft, removeDraftLine, todayStr, countDocWords, extractRefIds, snippet, relTime, previewPopStyle, defaultWS, analyzeStreaks, type WritingDeskViewProps, type DocInfo } from './writingDeskUtils'
export { DRAFT_HEADING, readDraft, appendDraft, removeDraftLine } from './writingDeskUtils'

export function WritingDeskView({ app, plugin, onNavigate, isMobile }: WritingDeskViewProps & { isMobile?: boolean }) {
  const [docs, setDocs] = useState<DocInfo[]>([])
  const [stats, setStats] = useState<WritingStats>(defaultWS())
  const [loading, setLoading] = useState(true)
  const [selectedDoc, setSelectedDoc] = useState<string | null>(null)
  const [docFilter, setDocFilter] = useState('')
  const [docGoalInput, setDocGoalInput] = useState('')
  const debRef = useRef<number | null>(null)
  const pdRef = useRef<any>(null)
  const [docSort, setDocSort] = useState('mtime')
  const [folderGroups, setFolderGroups] = useState<string[]>([])
  const [folders, setFolders] = useState<string[]>([])
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set(['（未分组）']))
  const [pantry, setPantry] = useState<{ blockId: string; directions: string[]; docPath?: string }[]>([])
  const [pantryDir, setPantryDir] = useState('all')
  const [deskTab, setDeskTab] = useState<'docs' | 'pantry'>('docs')
  const [pantryGroupBy, setPantryGroupBy] = useState<'dir' | 'doc'>('dir')
  const [pantryDoc, setPantryDoc] = useState('all')
  // 批次③：多选批量插入 / 已插入标记 / 插入前预览
  const [selectMode, setSelectMode] = useState(false)
  const [selIds, setSelIds] = useState<Set<string>>(new Set())
  const [insertedIds, setInsertedIds] = useState<Set<string>>(new Set())
  /** 批量插入快照：仅当文档内容仍等于插入后快照才允许一键还原，避免覆盖后续编辑 */
  const [lastBatchUndo, setLastBatchUndo] = useState<{ path: string; before: string; after: string; count: number } | null>(null)
  const [preview, setPreview] = useState<{ b: any; x: number; y: number } | null>(null)
  const previewRef = useRef<HTMLDivElement | null>(null)
  const movePreview = useCallback((x: number, y: number) => {
    const el = previewRef.current
    if (!el) return
    const s = previewPopStyle({ x, y })
    el.style.left = s.left + 'px'
    el.style.top = s.top + 'px'
  }, [])
  // HZ-15：预览浮层是 position:fixed —— 页面一滚动它就停在原地挡住正文；
  // 触摸端还会「点按触发 mouseenter、却永远没有 mouseleave」导致浮层赖着不走。
  // 兜底：滚动 / 点浮层外 / Esc / 视口变化 一律关掉。
  const previewOpen = preview !== null
  useEffect(() => {
    if (!previewOpen) return
    const close = () => setPreview(null)
    const onDown = (e: PointerEvent) => {
      const el = previewRef.current
      if (el && e.target instanceof Node && el.contains(e.target)) return
      close()
    }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close() }
    window.addEventListener('scroll', close, true)
    window.addEventListener('pointerdown', onDown, true)
    window.addEventListener('resize', close)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('resize', close)
      window.removeEventListener('keydown', onKey)
    }
  }, [previewOpen])
  // HZ-15：触摸设备没有真正的 hover —— 点按会触发 mouseenter 却没有 mouseleave。
  // 所以只在「鼠标 + 精确指针」设备上挂预览浮层；手机端点到卡片就直接跳转（原有主操作）。
  const hoverPreviewOK = typeof window !== 'undefined' && !!window.matchMedia
    && window.matchMedia('(hover: hover) and (pointer: fine)').matches
  // 阶段 3.2：优先用外部注入的 isMobile（与全插件统一），未注入时回退本地媒体查询
  const isMobileView = isMobile ?? (typeof window !== 'undefined' && !!(window.matchMedia && window.matchMedia('(max-width: 480px)').matches))
  // 概览默认收成一行摘要，把首屏留给文档列表
  const [cardsOpen, setCardsOpen] = useState(false)
  const [statsOpen, setStatsOpen] = useState(!isMobileView)
  const refTotal = useMemo(() => docs.reduce((sum, d) => sum + d.refs, 0), [docs])
  const workshopFolder = (plugin as any).settings?.workshopFolder || WORKSHOP_FOLDER

  const shownDocs = useMemo(() => {
    const q = docFilter.trim().toLowerCase()
    let result = q ? docs.filter(d => d.name.toLowerCase().includes(q)) : [...docs]
    if (docSort === 'words') result.sort((a, b) => b.words - a.words)
    else if (docSort === 'refs') result.sort((a, b) => b.refs - a.refs)
    else if (docSort === 'name') result.sort((a, b) => a.name.localeCompare(b.name))
    return result
  }, [docs, docFilter, docSort])

  // 按「加工区根目录下的第一级子文件夹」分组（空分组也显示）
  const docGroups = useMemo(() => {
    const wf = workshopFolder
    const map = new Map<string, DocInfo[]>()
    for (const name of folders) map.set(name, [])
    map.set('（未分组）', [])
    for (const d of shownDocs) {
      const rel = d.path.startsWith(wf + '/') ? d.path.slice(wf.length + 1) : d.path
      const seg = rel.includes('/') ? rel.slice(0, rel.indexOf('/')) : '（未分组）'
      if (!map.has(seg)) map.set(seg, [])
      map.get(seg)!.push(d)
    }
    const arr = [...map.entries()].map(([name, items]) => ({
      name,
      items,
      words: items.reduce((sum, x) => sum + x.words, 0),
    }))
    arr.sort((a, b) => b.words - a.words || a.name.localeCompare(b.name))
    return arr
  }, [shownDocs, workshopFolder, folders])

  const toggleGroup = (name: string) => {
    setExpandedGroups(prev => { const nxt = new Set(prev); if (nxt.has(name)) nxt.delete(name); else nxt.add(name); return nxt })
  }
  const patchPasture = useCallback(async (patch: (pd: any) => any) => {
    const pd = await loadPasture(plugin)
    pdRef.current = pd
    const next = patch(pd)
    pdRef.current = next
    await savePasture(plugin, next)
    return next
  }, [plugin])

  const refresh = useCallback(async () => {
    const pd = await loadPasture(plugin)
    setFolderGroups((pd as any).folderGroups || [])
    // 扫描加工区子文件夹，空分组也显示以便后续归类
    const subFolders = new Set<string>()
    for (const f of app.vault.getAllLoadedFiles()) {
      if (!f.path.startsWith(workshopFolder + '/')) continue
      const rel = f.path.slice(workshopFolder.length + 1)
      if (rel.includes('/')) subFolders.add(rel.slice(0, rel.indexOf('/')))
    }
    setFolders([...subFolders].sort((a, b) => a.localeCompare(b)))
    setPantry(((pd as any).plannedRefs || []) as { blockId: string; directions: string[]; docPath?: string }[])
    const ws = pd.writingStats ?? defaultWS()
    const docStats = { ...(pd.docWritingStats || {}) }
    const today = todayStr()
    // 1. 扫描加工区文档（含今日字数 / 引用数量）
    const files = app.vault.getMarkdownFiles().filter(f => f.path.startsWith(workshopFolder + '/'))
    const list: DocInfo[] = []
    let total = 0
    for (const f of files) {
      let words = 0
      let content = ''
      try { content = await app.vault.cachedRead(f); words = countDocWords(content) } catch { words = 0; content = '' }
      const refIds = extractRefIds(content)
      const prev = docStats[f.path]
      let todayWords = 0
      if (!prev || prev.date !== today) {
        docStats[f.path] = { date: today, baseline: words, today: 0 }
      } else {
        const delta = words - prev.baseline
        if (delta < 0) docStats[f.path] = { date: today, baseline: words, today: 0 }
        else if (delta > prev.today) docStats[f.path] = { ...prev, today: delta }
        todayWords = docStats[f.path].today
      }
      total += words
      list.push({ path: f.path, name: f.basename, words, mtime: f.stat.mtime, today: todayWords, refs: refIds.length, refIds })
    }
    list.sort((a, b) => b.mtime - a.mtime)
    setDocs(list)

    // 2. 全局写作统计（快照法）
    const next: WritingStats = { ...ws, history: [...(ws.history || [])] }
    if (next.todayDate !== today) {
      if (next.todayDate && next.todayWritten > 0) {
        next.history = next.history.filter(x => x.date !== next.todayDate)
        next.history.push({ date: next.todayDate, written: next.todayWritten })
      }
      next.todayDate = today
      next.todayBaseline = total
      next.todayWritten = 0
    } else {
      const delta = total - next.todayBaseline
      if (delta < 0) next.todayBaseline = total
      else if (delta > next.todayWritten) next.todayWritten = delta
    }
    next.lastTotal = total
    setStats(next)
    setLoading(false)

    // 仅在发生变化时落盘，减少写盘频率
    if (JSON.stringify(next) !== JSON.stringify(ws) || JSON.stringify(docStats) !== JSON.stringify(pd.docWritingStats || {})) {
      await patchPasture(pd2 => ({ ...pd2, writingStats: next, docWritingStats: docStats }))
    }
  }, [app, plugin, workshopFolder])

  const createFolderGroup = useCallback(async () => {
    // window.prompt 在 Obsidian(Electron) 下被禁用（返回 null），改用模态输入
    const name = (await promptTextModal(app, {
      title: '新建文章分组',
      hint: '新分组将建在「' + workshopFolder + '/」下。',
      placeholder: '输入分组名…',
      okLabel: '新建分组',
    }) || '').trim()
    if (!name) return
    const safe = name.replace(/[\\/:*?"<>|#^%]/g, '_').trim()
    if (!safe) return
    try {
      await app.vault.createFolder(workshopFolder + '/' + safe)
    } catch (_) {
      /* 已存在 */
      swallow('views/WritingDeskView/WritingDeskView:silent', _)
    }
    const pd = await loadPasture(plugin)
    const next = [...new Set([...(pd as any).folderGroups || [], safe])]
    await patchPasture(pd => ({ ...pd, folderGroups: next }))
    setFolderGroups(next)
    setExpandedGroups(prev => new Set(prev).add(safe))
    new Notice('已新建分组：' + safe)
    await refresh()
  }, [app, plugin, workshopFolder, refresh])

  useEffect(() => { injectWritingDeskStyles() }, [])

  useEffect(() => {
    refresh()
    const timer = window.setInterval(refresh, 60000)
    const schedule = () => {
      if (debRef.current) window.clearTimeout(debRef.current)
      debRef.current = window.setTimeout(refresh, 1500)
    }
    const onModify = (f: any) => { if (f instanceof TFile && f.path.startsWith(workshopFolder + '/')) schedule() }
    const evM = app.vault.on('modify', onModify)
    const evC = app.vault.on('create', onModify)
    const evD = app.vault.on('delete', onModify)
    return () => {
      window.clearInterval(timer)
      if (debRef.current) window.clearTimeout(debRef.current)
      app.vault.offref(evM); app.vault.offref(evC); app.vault.offref(evD)
    }
  }, [refresh, app])


  const saveDocGoal = useCallback(async () => {
    if (!selectedDoc) return
    const g = parseInt(docGoalInput, 10)
    if (isNaN(g) || g < 0) return
    const pd = await loadPasture(plugin)
    const ws = pd.writingStats ?? defaultWS()
    const docGoals = { ...(ws.docGoals || {}), [selectedDoc]: g }
    const nextWs = { ...ws, docGoals }
    await patchPasture(pd => ({ ...pd, writingStats: nextWs }))
    setStats(nextWs)
    setDocGoalInput('')
    new Notice('已设定本文档目标字数')
  }, [docGoalInput, selectedDoc, plugin])

  const openDoc = (path: string) => onNavigate(path)

  // 选中文档详情
  const selected = useMemo(() => docs.find(d => d.path === selectedDoc) || null, [docs, selectedDoc])
  const [draftLines, setDraftLines] = useState<string[]>([])
  const [draftInput, setDraftInput] = useState('')
  const [draftSaving, setDraftSaving] = useState(false)
  const draftSavingRef = useRef(false)
  /** 最近一次追加的草稿行（仅对当前文档显示撤销；切文档自然隐藏） */
  const [lastDraftUndo, setLastDraftUndo] = useState<{ path: string; line: string } | null>(null)
  const selectedDocRef = useRef<string | null>(selectedDoc)
  useEffect(() => { selectedDocRef.current = selectedDoc }, [selectedDoc])
  useEffect(() => { setLastDraftUndo(prev => (prev && prev.path === selectedDoc ? prev : null)) }, [selectedDoc])
  useEffect(() => {
    let alive = true
    if (selected) {
      const f = app.vault.getAbstractFileByPath(selected.path)
      if (f instanceof TFile) {
        readDraft(app, f).then(lines => { if (alive) setDraftLines(lines) })
      } else { setDraftLines([]) }
    } else { setDraftLines([]) }
    return () => { alive = false }
  }, [selected, app])
  const appendDraftIdea = useCallback(async (text: string) => {
    const submitted = text.trim()
    if (!selected || !submitted || draftSavingRef.current) return
    const f = app.vault.getAbstractFileByPath(selected.path)
    if (!(f instanceof TFile)) {
      new Notice('当前选中的文档已不存在，草稿未保存')
      return
    }
    const targetPath = selected.path
    draftSavingRef.current = true
    setDraftSaving(true)
    try {
      const writtenLine = await appendDraft(app, f, submitted)
      // 保存期间可能切了文档：只更新仍停留在原文档的草稿列表，避免把 A 的草稿贴到 B。
      if (selectedDocRef.current === targetPath) {
        const lines = await readDraft(app, f)
        if (selectedDocRef.current === targetPath) setDraftLines(lines)
        setLastDraftUndo({ path: targetPath, line: writtenLine })
      }
      setDraftInput(prev => prev.trim() === submitted ? '' : prev)
      plugin.updateViews()
    } catch (e) {
      // 失败保留输入，用户可直接重试，不丢想法
      new Notice('草稿保存失败：' + (e instanceof Error ? e.message : String(e)))
    } finally {
      draftSavingRef.current = false
      setDraftSaving(false)
    }
  }, [selected, app, plugin])
  /** 撤销刚追加的那条草稿：只删除同文档、同整行文本，找不到则明确提示不误删。 */
  const undoLastDraft = useCallback(async () => {
    const snap = lastDraftUndo
    if (!snap || selectedDocRef.current !== snap.path) return
    const f = app.vault.getAbstractFileByPath(snap.path)
    if (!(f instanceof TFile)) {
      new Notice('原文档已不存在，无法撤销草稿')
      setLastDraftUndo(null)
      return
    }
    try {
      const ok = await removeDraftLine(app, f, snap.line)
      if (!ok) {
        new Notice('草稿内容已变化，未找到刚追加的那条，未做删除')
        setLastDraftUndo(null)
        return
      }
      if (selectedDocRef.current === snap.path) {
        const lines = await readDraft(app, f)
        if (selectedDocRef.current === snap.path) setDraftLines(lines)
      }
      setLastDraftUndo(null)
      new Notice('已撤销刚追加的草稿')
      plugin.updateViews()
    } catch (e) {
      new Notice('撤销草稿失败：' + (e instanceof Error ? e.message : String(e)))
    }
  }, [lastDraftUndo, app, plugin])
  // 本文档目标进度
  const docGoal = selected ? (stats.docGoals?.[selected.path] ?? null) : null
  const docPct = docGoal && selected ? Math.min(100, Math.round((selected.words / docGoal) * 100)) : 0
  const detailIndex = useMemo(() => shownDocs.findIndex(d => d.path === selectedDoc), [shownDocs, selectedDoc])
  // 引用管理：选中文档引用的高亮块
  const refBlocks = useMemo(() => {
    if (!selected) return []
    const all = (plugin as any).blocks || []
    return selected.refIds
      .map((id: string) => all.find((b: any) => b.id === id))
      .filter(Boolean)
  }, [selected, (plugin as any).blocks])

  // 本文档「决定引用」素材：plannedRefs 中 docPath === 当前文档
  const decidedBlocks = useMemo(() => {
    if (!selected) return []
    const all = (plugin as any).blocks || []
    return pantry
      .filter(p => p.docPath === selected.path)
      .map(p => all.find((b: any) => b.id === p.blockId))
      .filter(Boolean)
  }, [selected, pantry, (plugin as any).blocks])

  // 本文档大纲（用于「大纲 / 已引清单」面板）
  const outline = useMemo(() => {
    if (!selected) return []
    const f = app.vault.getAbstractFileByPath(selected.path)
    if (!(f instanceof TFile)) return []
    const heads = app.metadataCache.getFileCache(f as TFile)?.headings || []
    return heads.map(h => ({ level: h.level, heading: h.heading, line: h.position.start.line }))
  }, [selected, app])

  // 全库块 id → block 索引：素材库 / 引用差异按 id 关联时避免 O(n×m) 反复 find
  const blocksById = useMemo(() => {
    const map = new Map<string, any>()
    for (const b of ((plugin as any).blocks || [])) map.set(b.id, b)
    return map
  }, [(plugin as any).blocks])

  // 素材库：已计划引用的高亮块（plannedRefs）
  const pantryDirs = useMemo(() => [...new Set(pantry.flatMap(p => p.directions || []))], [pantry])
  const pantryDocs = useMemo(() => [...new Set(pantry.map(p => p.docPath).filter(Boolean) as string[])], [pantry])
  const [pantryQuery, setPantryQuery] = useState('')
  const pantryBlocks = useMemo(() => {
    const q = pantryQuery.trim().toLowerCase()
    return pantry
      .filter(p => {
        if (pantryGroupBy === 'doc') { if (pantryDoc !== 'all' && p.docPath !== pantryDoc) return false }
        else { if (pantryDir !== 'all' && !(p.directions || []).includes(pantryDir)) return false }
        if (!q) return true
        const b: any = blocksById.get(p.blockId)
        const hay = ((b?.title || '') + ' ' + (b?.content || '') + ' ' + (p.directions || []).join(' ') + ' ' + (p.docPath || '')).toLowerCase()
        return hay.includes(q)
      })
      .map(p => ({ directions: p.directions || [], docPath: p.docPath, block: blocksById.get(p.blockId) }))
      .filter(x => x.block)
  }, [pantry, pantryDir, pantryGroupBy, pantryDoc, pantryQuery, blocksById])

  // 本文档「决定引用」素材（牧场计划引用）→ 引用差异面板 reqRefs
  const reqRefs = useMemo(() => {
    if (!selected) return []
    return pantry
      .filter((p: any) => p.docPath === selected.path)
      .map((p: any) => ({ directions: p.directions || [], docPath: p.docPath, block: blocksById.get(p.blockId) }))
      .filter((x: any) => x.block)
  }, [selected, pantry, blocksById])
  // 写作台 ↔ 集市双向可见：卡片「被引 N 处」。此前只有集市看得到，写作台这边完全看不到，
  // 于是「这张卡到底被用了几次」只能在另一个视图里查，来回切。
  const [citeBackMap, setCiteBackMap] = useState<Record<string, string[]>>({})
  const citeWatchKey = useMemo(
    () => Array.from(new Set([...refBlocks.map((b: any) => b?.id), ...reqRefs.map((r: any) => r?.block?.id)].filter(Boolean))).join(','),
    [refBlocks, reqRefs],
  )
  useEffect(() => {
    let alive = true
    const ids = citeWatchKey ? citeWatchKey.split(',') : []
    if (ids.length === 0) return
    void (async () => {
      try {
        const m: any = await scanBacklinks(app, ids)
        if (!alive) return
        const out: Record<string, string[]> = {}
        for (const k of Object.keys(m || {})) out[k] = m[k]?.back ?? []
        setCiteBackMap(out)
      } catch (e) {
        /* 扫描失败就保持空，不打扰使用 */
        swallow('views/WritingDeskView/WritingDeskView:silent', e)
      }
    })()
    return () => { alive = false }
  }, [app, citeWatchKey])
  const pendingCount = useMemo(() => {
    if (!selected) return 0
    const ids = new Set(selected.refIds || [])
    return reqRefs.filter((x: any) => x.block && !ids.has(x.block.id)).length
  }, [selected, reqRefs])
  const copyEmbed = useCallback((b: any) => {
    const base = String(b.filePath || '').split('/').pop()?.replace(/\.md$/, '') || ''
    // 走 copyText：裸 writeText 失败会变成「未处理的 Promise 拒绝」，且照样提示「已复制」
    void copyText('![[' + base + '#^' + b.id + ']]', { ok: '已复制嵌入引用，粘贴到文档即可', label: '写作台·复制嵌入引用' })
  }, [])

  // 已插入标记：同步「当前活跃编辑器文档」里已引用的高亮块 id 集合
  const syncInserted = useCallback(() => {
    try {
      const ws: any = app.workspace
      if (!ws || typeof ws.getActiveViewOfType !== 'function') { setInsertedIds(new Set()); return }
      const view = ws.getActiveViewOfType(MarkdownView)
      const ed = (view as any)?.editor
      if (ed && typeof ed.getValue === 'function') {
        setInsertedIds(new Set(extractRefIds(ed.getValue())))
      } else if (selected) {
        setInsertedIds(new Set(selected.refIds))
      } else {
        setInsertedIds(new Set())
      }
    } catch {
      setInsertedIds(new Set())
    }
  }, [app, selected])

  useEffect(() => {
    syncInserted()
    const ws: any = app.workspace
    if (!ws || typeof ws.on !== 'function') return
    const onLeafOrEdit = () => syncInserted()
    const evL = ws.on('active-leaf-change', onLeafOrEdit as any)
    const evE = ws.on('editor-change', onLeafOrEdit as any)
    return () => { try { ws.offref(evL); ws.offref(evE) } catch (e) {
      swallow('views/WritingDeskView/WritingDeskView:silent', e)
    } }
  }, [syncInserted, app])

  const toggleSel = useCallback((id: string) => {
    setSelIds(prev => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n })
  }, [])

  // X4：把高亮块一键插入到当前活跃文档光标处，并自动维护文末「## 引用来源」脚注
  // 光标处插 [n] 角标；同一源块在本文复用同一 [n]；文末追加含大纲路径 + 块链接的来源清单
  const insertBlockToActiveEditor = useCallback((b: any, opts?: { silent?: boolean }) => {
    const view = app.workspace.getActiveViewOfType(MarkdownView)
    if (!view || !(view as any).editor) {
      void copyText('[1] ', {
        ok: '当前没有打开的文档，已复制 [1] 标记，请在文档中粘贴并维护「## 引用来源」',
        label: '写作台·复制[1]标记',
      })
      return
    }
    const editor = (view as any).editor
    const file = (view as any).file
    const content = editor.getValue()
    const parsed = parseFootnotes(content)
    const existing = parsed.entries.find((e) => e.blockId === b.id)
    const n = existing ? existing.n : parsed.maxN + 1
    const outline = resolveHeadingChain(app, b)
    const entry = buildFootnoteEntry(n, b, outline)
    // 1) 光标处插入 [n] 角标
    editor.replaceSelection('[' + n + '] ')
    // 2) 仅当本文尚未引用该块时，维护文末「## 引用来源」
    if (!existing) {
      if (parsed.sectionIndex >= 0) {
        const atLine = parsed.lastEntryLine >= 0 ? parsed.lastEntryLine : parsed.sectionIndex
        const ch = editor.getLine(atLine).length
        editor.replaceRange('\n' + entry, { line: atLine, ch })
      } else {
        const lastLine = editor.lastLine()
        const endCh = editor.getLine(lastLine).length
        const prefix = editor.getLine(lastLine).trim() !== '' ? '\n\n' : (content.endsWith('\n') ? '' : '\n')
        editor.replaceRange(prefix + '## 引用来源\n' + entry + '\n', { line: lastLine, ch: endCh })
      }
    }
    const fileName = String(file?.path || '当前文档').split('/').pop()
    if (!opts?.silent) new Notice('已插入引用 [' + n + '] 到「' + fileName + '」并维护引用来源')
  }, [app])

  // 批量插入：把多个高亮块一次性插入活跃文档光标处（复用单条插入逻辑）
  // 顺序按全库/素材顺序稳定排列，不再按点击先后；失败保留选区并汇报已成功条数。
  const batchInsert = useCallback(() => {
    const blocks = ((plugin as any).blocks || []).filter((b: any) => selIds.has(b.id))
    if (blocks.length === 0) return
    const view = app.workspace.getActiveViewOfType(MarkdownView)
    if (!view || !(view as any).editor) {
      new Notice('当前没有打开的文档，无法批量插入，请先打开一个文档')
      return
    }
    const editor = (view as any).editor
    const filePath = String((view as any).file?.path || '')
    const before = typeof editor.getValue === 'function' ? String(editor.getValue() ?? '') : ''
    let done = 0
    try {
      for (const b of blocks) {
        insertBlockToActiveEditor(b, { silent: true })
        done += 1
      }
      const after = typeof editor.getValue === 'function' ? String(editor.getValue() ?? '') : before
      if (filePath && after !== before) setLastBatchUndo({ path: filePath, before, after, count: done })
      new Notice('已批量插入 ' + blocks.length + ' 条引用到「' + String((view as any).file?.path || '当前文档').split('/').pop() + '」')
      setSelIds(new Set()); setSelectMode(false)
    } catch (e) {
      new Notice(`批量插入中断：已插入 ${done}/${blocks.length} 条，${e instanceof Error ? e.message : String(e)}`)
    } finally {
      syncInserted()
    }
  }, [app, plugin, selIds, insertBlockToActiveEditor, syncInserted])

  /** 撤销最近一次批量插入：仅在同一文档且内容未被后续改动时还原快照，否则明示拒绝。 */
  const undoBatchInsert = useCallback(() => {
    const snap = lastBatchUndo
    if (!snap) return
    const view = app.workspace.getActiveViewOfType(MarkdownView)
    if (!view || String((view as any).file?.path || '') !== snap.path) {
      new Notice('请先回到刚才批量插入的文档，再点撤销')
      return
    }
    const ed = (view as any).editor
    if (!ed || typeof ed.getValue !== 'function' || typeof ed.setValue !== 'function') {
      new Notice('当前编辑器不支持撤销批量插入')
      return
    }
    if (String(ed.getValue() ?? '') !== snap.after) {
      new Notice('文档在插入后又有改动，为避免覆盖你的编辑，未自动撤销')
      setLastBatchUndo(null)
      return
    }
    try {
      ed.setValue(snap.before)
      setLastBatchUndo(null)
      syncInserted()
      new Notice(`已撤销批量插入（${snap.count} 条）`)
    } catch (e) {
      new Notice('撤销批量插入失败：' + (e instanceof Error ? e.message : String(e)))
    }
  }, [app, lastBatchUndo, syncInserted])

  // ---------- 派生指标 ----------
  const m = useMemo(() => {
    const totalWords = docs.reduce((s, d) => s + d.words, 0)
    const activeDays = [...(stats.history || [])]
    if (stats.todayDate && stats.todayWritten > 0) activeDays.push({ date: stats.todayDate, written: stats.todayWritten })
    const written = activeDays.filter(x => x.written > 0)
    const writingDays = written.length
    const totalWritten = written.reduce((s, x) => s + x.written, 0)
    const avgDaily = writingDays ? Math.round(totalWritten / writingDays) : 0
    const { streak, interruptions, maxGap } = analyzeStreaks(written.map(x => x.date))
    return { totalWords, writingDays, avgDaily, streak, interruptions, maxGap, totalWritten }
  }, [docs, stats])

  // ---------- 批次②：写作台 → 计划引用（决定引用）反向写回 ----------

  /** 把某高亮块「决定引用」到目标文档（回写 plannedRefs.docPath）。
   * 目标优先级：显式传入 > 编辑区当前打开的 Markdown 文档 > 选中文档；都没有则提示。
   * 写入后刷新写作台并广播，田野侧按计划引用 + 实际回链自动感知去向。 */
  const decideRefToDoc = useCallback(async (blockId: string, targetDoc?: string) => {
    let target = targetDoc
    if (!target) {
      const view = app.workspace.getActiveViewOfType(MarkdownView)
      const f = (view as any)?.file
      if (f instanceof TFile) target = f.path
    }
    if (!target) target = selected?.path
    if (!target) { new Notice('请先在编辑区打开或选中一个文档，再绑文章'); return }
    const pd0: any = await loadPasture(plugin)
    const refs: any[] = pd0.plannedRefs || []
    const ex = refs.find((r: any) => r.blockId === blockId)
    const nextRefs = ex
      ? refs.map((r: any) => r.blockId === blockId ? { ...r, docPath: target } : r)
      : [...refs, { blockId, directions: ex?.directions || [], docPath: target }]
    await patchPasture(pd => ({ ...pd, plannedRefs: nextRefs }))
    await refresh()
    plugin.updateViews()
    const b: any = (plugin as any).blocks?.find((x: any) => x.id === blockId)
    new Notice('已绑文章到「' + String(target).split('/').pop() + '」：' + (b?.title || b?.content?.slice(0, 12) || '卡片'))
  }, [app, plugin, selected, refresh])

  /** 解除某块的决定引用（从 plannedRefs 移除） */
  const clearRef = useCallback(async (blockId: string) => {
    const pd0: any = await loadPasture(plugin)
    const nextRefs: any[] = (pd0.plannedRefs || []).filter((r: any) => r.blockId !== blockId)
    await patchPasture(pd => ({ ...pd, plannedRefs: nextRefs }))
    await refresh()
    plugin.updateViews()
    new Notice('已解除该块的绑文章')
  }, [plugin, refresh])

  /** 当前排序方式的中文标签（工具栏单一排序按钮显示用） */
  const docSortLabel = DOC_SORTS.find(o => o.key === docSort)?.label ?? '时间'

  /** 排序下拉：一个按钮 + 单选菜单，取代原来的三个并列 chip */
  const openSortMenu = useCallback((e: React.MouseEvent) => {
    const menu = new Menu()
    DOC_SORTS.forEach(o => {
      menu.addItem(item => item
        .setTitle(o.label)
        .setChecked(docSort === o.key)
        .onClick(() => setDocSort(o.key)))
    })
    menu.showAtMouseEvent((e as any).nativeEvent)
  }, [docSort])

  /** 清空素材库的全部筛选条件（搜索词 + 方向/产出文档过滤） */
  const clearPantryFilters = useCallback(() => {
    setPantryQuery(''); setPantryDir('all'); setPantryDoc('all')
  }, [])

  return (
    <div
      className="writing-desk-view-container"
      onKeyDown={(e) => {
        if (!selected) return;
        const t = e.target as HTMLElement | null
        if (t && t.closest('input, textarea, select, [contenteditable="true"]')) return
        if (e.ctrlKey || e.metaKey || e.altKey) return
        if (e.key === '[' && detailIndex > 0) {
          e.preventDefault()
          setSelectedDoc(shownDocs[detailIndex - 1].path)
        } else if (e.key === ']' && detailIndex < shownDocs.length - 1) {
          e.preventDefault()
          setSelectedDoc(shownDocs[detailIndex + 1].path)
        } else if (e.key === 'Escape') {
          e.preventDefault()
          setSelectedDoc(null)
        }
      }}
    >
      {selected ? (
        <div className="wd-detail-view">
          <div className="wd-detail-bar">
            <button className="wd-back" onClick={() => setSelectedDoc(null)} title="返回文档列表（Esc）"><UiIcon name="chevron-left" size={13} /> 返回</button>
            <button className="wd-nav-arrow" disabled={detailIndex <= 0} onClick={(e) => { if (detailIndex > 0) setSelectedDoc(shownDocs[detailIndex - 1].path) }} title="上一个文档（[）" style={{border:'none', background:'var(--wb-c-surface)', color:'var(--text-normal)', borderRadius:7, padding:'5px 9px', cursor:'pointer', fontSize:12, fontWeight:700, display:"inline-flex", alignItems:"center", justifyContent:"center"}}><UiIcon name="chevron-left" size={13} /></button>
            <button className="wd-nav-arrow" disabled={detailIndex >= shownDocs.length - 1} onClick={(e) => { if (detailIndex < shownDocs.length - 1) setSelectedDoc(shownDocs[detailIndex + 1].path) }} title="下一个文档（]）" style={{border:'none', background:'var(--wb-c-surface)', color:'var(--text-normal)', borderRadius:7, padding:'5px 9px', cursor:'pointer', fontSize:12, fontWeight:700, display:"inline-flex", alignItems:"center", justifyContent:"center"}}><UiIcon name="chevron-right" size={13} /></button>
            <div className="wd-detail-title" title={selected.path}><UiIcon name="file-text" size={13} /> {selected.name}</div>
            <button className="wd-mini-btn" onClick={() => openDoc(selected.path)} title="在库中打开该文档"><UiIcon name="arrow-up-right" size={13} /> 打开</button>
          </div>
          <div className="wd-detail-body">
            <div className="wd-cards3">
              <div className="wd-card"><div className="wd-card-num">{fmtWordCount(selected.words)}</div><div className="wd-card-label">总字数</div></div>
              <div className="wd-card"><div className="wd-card-num">{fmtWordCount(selected.today)}</div><div className="wd-card-label">今日字数</div></div>
              <div className="wd-card"><div className="wd-card-num">{selected.refs}</div><div className="wd-card-label">引用数</div></div>
            </div>
            <div className="wd-draft-panel">
              <div className="wd-draft-title"><UiIcon name="file-pen" size={13} /> 写作草稿（持续记录）
                {lastDraftUndo && lastDraftUndo.path === selectedDoc && (
                  <button className="wd-mini-btn" style={{ marginLeft: 6 }} onClick={() => void undoLastDraft()} title="只撤销刚追加的那一条草稿">撤销刚追加</button>
                )}
              </div>
              <div className="wd-draft-list">
                {draftLines.length === 0
                  ? <div className="wd-draft-empty">暂无草稿，写一条初始构思吧</div>
                  : draftLines.map((l, i) => <div className="wd-draft-item" key={i}>{l}</div>)}
              </div>
              <textarea className="wd-draft-input" placeholder="写一条想法，自动带时间戳追加到文档草稿区…" value={draftInput} onChange={(e) => setDraftInput(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.nativeEvent.isComposing) { e.preventDefault(); if (!draftSaving) void appendDraftIdea(draftInput); } }} />
              <div className="wd-draft-hint">提示：Ctrl / ⌘ + Enter 快速追加到文档草稿区</div>
              <button className="hb-btn-action" disabled={draftSaving || !draftInput.trim()} onClick={() => void appendDraftIdea(draftInput)}><UiIcon name="plus" size={13} /> {draftSaving ? '保存中…' : '追加想法'}</button>
            </div>
            <div className="wd-progress-box">
              <div className="wd-cards3">
                <div className="wd-card"><div className="wd-card-num">{docGoal ? docPct + '%' : '—'}</div><div className="wd-card-label">本文档进度</div></div>
                <div className="wd-card"><div className="wd-card-num">{pendingCount}</div><div className="wd-card-label">待嵌入</div></div>
                <div className="wd-card"><div className="wd-card-num">{refBlocks.length}</div><div className="wd-card-label">已引用</div></div>
              </div>
              <div className="wd-progress"><div className="wd-progress-fill" style={{ width: (docGoal ? docPct : 0) + '%' }} /></div>
              <div className="wd-progress-sub">总 {fmtWordCount(selected.words)} / 目标 {docGoal ? docGoal.toLocaleString() : '未设'} 字</div>
              <div className="wd-goal-edit">
                <input type="number" className="wd-goal-input" placeholder={docGoal ? ('本文档目标 ' + docGoal.toLocaleString() + ' 字') : '设定本文档目标字数'} value={docGoalInput} onChange={(e) => setDocGoalInput(e.target.value)} />
                <button className="wd-mini-btn" onClick={saveDocGoal} disabled={!selectedDoc}>设定</button>
              </div>
            </div>
            <div className="wd-head" style={{ marginTop: '14px' }}>
              <span className="wd-head-title"><UiIcon name="list" size={13} /> 本文档大纲（{outline.length}）</span>
              <span className="wd-head-hint">点击跳转标题</span>
            </div>
            <div className="wd-outline">
              {outline.length === 0 && <div className="wd-empty">该文档暂无标题</div>}
              {outline.map((h, i) => (
                <div key={i} className={'wd-outline-item lv' + h.level} onClick={() => onNavigate(selected.path, h.line)} title={'跳转到：' + h.heading}>
                  <span className="wd-outline-hash">{'#'.repeat(h.level)}</span> {h.heading}
                </div>
              ))}
            </div>
            <div className="wd-head" style={{ marginTop: '14px' }}>
              <span className="wd-head-title"><UiIcon name="link" size={13} /> 已引清单（{selected.refIds.length}）</span>
              <span className="wd-head-hint">插入时自动补文末来源脚注；卡片底部标明来源文件</span>
            </div>
            <div className="wd-ref-list">
              {refBlocks.length === 0 && (
                <div className="wd-empty">该文档暂无引用高亮块<br />正文中用 <code>![[笔记#^hl-xxx]]</code> 引用即可出现在此</div>
              )}
              {refBlocks.map(b => (
                <div key={b.id} className="wd-ref-item" role="button" tabIndex={0}
                  draggable
                  onDragStart={(e) => { dragState.blockId = b.id; try { (e as any).dataTransfer.setData('text/plain', '[1]'); (e as any).dataTransfer.effectAllowed = 'copy' } catch (e) {
                    swallow('views/WritingDeskView/WritingDeskView:silent', e)
                  } }}
                  onDragEnd={() => { dragState.blockId = null }}
                  onClick={() => onNavigate(b.filePath, b.lineNumber, b.id)}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onNavigate(b.filePath, b.lineNumber, b.id) } }}
                  onMouseEnter={hoverPreviewOK ? (e) => setPreview({ b, x: e.clientX, y: e.clientY }) : undefined}
                  onMouseMove={hoverPreviewOK ? (e) => movePreview(e.clientX, e.clientY) : undefined}
                  onMouseLeave={hoverPreviewOK ? () => setPreview(null) : undefined}
                  title="跳转到该高亮块（可拖入编辑器）">
                  <div className="wd-ref-top">
                    <div className="wd-ref-title">{displayBlockName(b)}</div>
                    <div className="wd-ref-actions">
                      <button className="wd-mini-btn" onClick={(e) => { e.stopPropagation(); copyEmbed(b) }} title="复制嵌入引用" aria-label="复制嵌入引用">复制</button>
                      <button className="wd-mini-btn" onClick={(e) => { e.stopPropagation(); insertBlockToActiveEditor(b) }} title="插入引用 [n] 到光标，并自动维护文末「## 引用来源」脚注" aria-label="插入引用到光标">插入</button>
                      <button className="wd-mini-btn" onClick={(e) => { e.stopPropagation(); decideRefToDoc(b.id, selected?.path) }} title="绑文章到本文档（回写计划引用，让大河田野感知）" aria-label="绑文章到本文档">绑文章</button>
                    </div>
                  </div>
                  <div className="wd-ref-content">{snippet(b.content)}</div>
                  <div className="wd-ref-source" title={b.filePath}>来源：{b.filePath}{b.lineNumber ? ` · L${b.lineNumber}` : ''}</div>
                </div>
              ))}
            </div>
            <div className="wd-head" style={{ marginTop: '14px' }}>
              <span className="wd-head-title"><UiIcon name="package" size={13} /> 本文档已绑文章素材（{decidedBlocks.length}）</span>
              <span className="wd-head-hint">集市「绑文章」绑到本文档的块</span>
            </div>
            <div className="wd-ref-list">
              {decidedBlocks.length === 0 && (
                <div className="wd-empty">本文档暂无「已绑文章」素材<br />在大河田野把高亮块「绑文章」到本文档，即可在此一键复制嵌入</div>
              )}
              {decidedBlocks.map(b => (
                <div key={b.id}
                  className={'wd-ref-item' + (insertedIds.has(b.id) ? ' wd-ref-item--inserted' : '')}
                  role="button" tabIndex={0}
                  draggable
                  onDragStart={(e) => { dragState.blockId = b.id; try { (e as any).dataTransfer.setData('text/plain', '[1]'); (e as any).dataTransfer.effectAllowed = 'copy' } catch (e) {
                    swallow('views/WritingDeskView/WritingDeskView:silent', e)
                  } }}
                  onDragEnd={() => { dragState.blockId = null }}
                  onClick={() => onNavigate(b.filePath, b.lineNumber, b.id)}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onNavigate(b.filePath, b.lineNumber, b.id) } }}
                  onMouseEnter={hoverPreviewOK ? (e) => setPreview({ b, x: e.clientX, y: e.clientY }) : undefined}
                  onMouseMove={hoverPreviewOK ? (e) => movePreview(e.clientX, e.clientY) : undefined}
                  onMouseLeave={hoverPreviewOK ? () => setPreview(null) : undefined}
                  title="跳转到该高亮块（可拖入编辑器）">
                  <div className="wd-ref-top">
                    <div className="wd-ref-title">{displayBlockName(b)}</div>
                    <div className="wd-ref-actions">
                      <button className="wd-mini-btn" onClick={(e) => { e.stopPropagation(); copyEmbed(b) }} title="复制嵌入引用，粘贴到文档即可引用" aria-label="复制嵌入引用">复制</button>
                      <button className="wd-mini-btn" onClick={(e) => { e.stopPropagation(); insertBlockToActiveEditor(b) }} title="插入引用 [n] 到光标，并自动维护文末「## 引用来源」脚注" aria-label="插入引用到光标">插入</button>
                      <button className="wd-mini-btn" onClick={(e) => { e.stopPropagation(); clearRef(b.id) }} title="解除该块的绑文章" aria-label="解除绑文章">解除</button>
                    </div>
                  </div>
                  {insertedIds.has(b.id)
                    ? <div className="wd-dir-badge wd-inserted-badge"><UiIcon name="check" size={12} /> 已写进正文</div>
                    : <div className="wd-dir-badge wd-wait-badge"><UiIcon name="hourglass" size={12} /> 待嵌入</div>}
                  <div className="wd-ref-content">{snippet(b.content)}</div>
                  <div className="wd-ref-source" title={b.filePath}>来源：{b.filePath}{b.lineNumber ? ` · L${b.lineNumber}` : ''}</div>
                </div>
              ))}
            </div>
            {/* 引用差异卡（待嵌入对比）：放在详情态，选中文档且本文明文有「牧场已绑文章」块时显示。
                RefDiffCard 自带「🔗 引用差异 N」标题与「待嵌入/已落地/计划外」小结，故此不再重复标题。 */}
            {reqRefs.length > 0 && (
              <RefDiffCard
                reqRefs={reqRefs}
                actualIds={new Set(selected.refIds ?? [])}
                onNavigate={onNavigate}
                copyEmbed={copyEmbed}
                insertBlockToActiveEditor={insertBlockToActiveEditor}
              />
            )}
          </div>
        </div>
      ) : (
        <div className="wd-list-view">
          <div className="wd-tabbar" role="tablist">
            <button className={'wd-tab' + (deskTab === 'docs' ? ' wd-tab--on' : '')} role="tab" aria-selected={deskTab === 'docs'} onClick={() => setDeskTab('docs')}><UiIcon name="folder" size={13} /> 文档</button>
            <button className={'wd-tab' + (deskTab === 'pantry' ? ' wd-tab--on' : '')} role="tab" aria-selected={deskTab === 'pantry'} onClick={() => setDeskTab('pantry')}><UiIcon name="package" size={13} /> 素材库{pantryBlocks.length ? <span className="wd-tab-count">{pantryBlocks.length}</span> : null}</button>
          </div>
          {deskTab === 'docs' && (
          <div className="wd-cards-wrap">
            {cardsOpen ? (
              <>
                <div className="wd-cards-head" onClick={() => setCardsOpen(false)} role="button" tabIndex={0}
                     onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setCardsOpen(false) } }}>
                  <span><UiIcon name="bar-chart-3" size={13} /> 概览</span>
                  <span className="wd-cards-toggle"><UiIcon name="chevron-up" size={12} /> 收起</span>
                </div>
                <div className="wd-cards">
                  <div className="wd-card"><div className="wd-card-num">{docs.length}</div><div className="wd-card-label">文档数</div></div>
                  <div className="wd-card"><div className="wd-card-num">{fmtWordCount(m.totalWords)}</div><div className="wd-card-label">总字数</div></div>
                  <div className="wd-card"><div className="wd-card-num">{fmtWordCount(stats.todayWritten)}</div><div className="wd-card-label">今日字数</div></div>
                  <div className="wd-card"><div className="wd-card-num">{refTotal}</div><div className="wd-card-label">引用总数</div></div>
                </div>
              </>
            ) : (
              <div className="wd-summary" onClick={() => setCardsOpen(true)} role="button" tabIndex={0}
                   onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setCardsOpen(true) } }}
                   title="展开完整概览">
                <span className="wd-summary-item"><b>{docs.length}</b> 文档</span>
                <span className="wd-summary-item"><b>{fmtWordCount(m.totalWords)}</b> 总字数</span>
                <span className="wd-summary-item"><b>{fmtWordCount(stats.todayWritten)}</b> 今日</span>
                <span className="wd-summary-item"><b>{refTotal}</b> 引用</span>
                <span className="wd-cards-toggle"><UiIcon name="chevron-down" size={12} /></span>
              </div>
            )}
          </div>
          )}
          {deskTab === 'docs' && (
          <div className="wd-docs">
            <div className="wd-head">
              <span className="wd-head-title"><UiIcon name="folder" size={13} /> 加工区文档 <span className="wd-count">{shownDocs.length}</span></span>
              <div className="wd-head-actions">
                <button className="wd-mini-btn wd-refresh-btn" onClick={refresh} title="刷新列表与统计" aria-label="刷新"><span className="wd-refresh-icon"><UiIcon name="refresh-cw" size={13} /></span><span className="wd-refresh-text">刷新</span></button>
              </div>
            </div>
            <div className="wd-toolbar">
              <input type="text" placeholder="筛选文档名…" value={docFilter}
                onChange={e => setDocFilter(e.target.value)}
                onKeyDown={e => { if (e.key === 'Escape' && docFilter) { e.stopPropagation(); setDocFilter('') } }}
                className="wd-filter-input"
                aria-label="筛选文档名" />
              <button className="wd-mini-btn wd-sort-btn" onClick={openSortMenu} title="切换排序方式"
                      aria-label={'排序方式：' + docSortLabel} aria-haspopup="menu">排序：{docSortLabel} <UiIcon name="chevron-down" size={12} /></button>
              <button className="wd-mini-btn wd-newgroup-btn" onClick={createFolderGroup} title="在加工区下新建一个文章分组文件夹"><UiIcon name="plus" size={13} /> 分组</button>
              <button className="wd-mini-btn wd-today-btn" onClick={async () => {
                const path = `${workshopFolder}/今日写作-${todayStr()}.md`;
                if (!app.vault.getAbstractFileByPath(path)) {
                  try {
                    await app.vault.create(path, `# 今日写作 ${todayStr()}\n\n`);
                  } catch (e) {
                    new Notice(`创建今日草稿失败：${e instanceof Error ? e.message : String(e)}`);
                    return;
                  }
                }
                setSelectedDoc(path);
              }} title="新建或打开今天的写作草稿" aria-label="新建或打开今日写作草稿"><UiIcon name="pen-line" size={13} /> 今日草稿</button>
              <span className="wd-group-count">共 {docGroups.length} 组 · {shownDocs.length} 篇</span>
            </div>
            <div className="wd-doc-list">
              {loading && <div className="wd-empty">加载中…</div>}
              {!loading && shownDocs.length === 0 && (
                <div className="wd-empty">{docs.length === 0 ? (
                  <>「{workshopFolder}」暂无文档<br />在大河田野·工坊写作即可产出<br /><span style={{ fontSize: 10, color: 'var(--text-faint)' }}>（若文件夹名已改，请在设置 → 加工区/写作台文档文件夹 检查路径）</span></>
                ) : '没有匹配的文档'}</div>
              )}
              {docGroups.map(g => (
                <div key={g.name} className="wd-group">
                  <div className="wd-group-head" onClick={() => toggleGroup(g.name)} title={g.name}>
                    <span className="wd-group-caret"><UiIcon name={expandedGroups.has(g.name) ? 'chevron-down' : 'chevron-right'} size={12} /></span>
                    <span className="wd-group-name"><UiIcon name="folder" size={12} /> {g.name}</span>
                    <span className="wd-group-meta">{g.items.length} 篇 · {fmtWordCount(g.words)} 字</span>
                  </div>
                  {expandedGroups.has(g.name) && g.items.length === 0 && (
                    <div className="wd-group-empty">该分组暂无文档，可在文档列表中拖拽或移动文件至此</div>
                  )}
                  {expandedGroups.has(g.name) && g.items.map(d => (
                    <div key={d.path} className={'wd-doc-row' + (selectedDoc === d.path ? ' wd-doc-row--active' : '')}
                         role="button" tabIndex={0}
                         onClick={() => setSelectedDoc(d.path)}
                         onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSelectedDoc(d.path) } }}
                         title={d.path}>
                      <div className="wd-doc-main">
                        <div className="wd-doc-name">{d.name}</div>
                        <div className="wd-doc-data">
                          <span><i>总</i>{fmtWordCount(d.words)}</span>
                          <span><i>今</i>{fmtWordCount(d.today)}</span>
                          <span><i>引</i>{d.refs}</span>
                        </div>
                      </div>
                      <div className="wd-doc-go"><UiIcon name="chevron-right" size={13} /></div>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </div>
          )}
          {deskTab === 'pantry' && (
          <div className="wd-pantry-page">
          <div className="wd-pantry">
            <div className="wd-head">
              <span className="wd-head-title"><UiIcon name="package" size={13} /> 素材库 <span className="wd-count">{pantryBlocks.length}</span>{(pantryQuery.trim() !== '' || pantryDir !== 'all' || pantryDoc !== 'all') && <span className="wd-head-hint"> / 共 {pantry.length}</span>}</span>
              <button className={'wd-mini-btn' + (selectMode ? ' wd-mini-btn--on' : '')} onClick={() => { setSelectMode(o => !o); if (selectMode) setSelIds(new Set()) }} title="多选模式：勾选多个块后批量插入">多选</button>
            </div>
            <div className="wd-search-wrap">
              <input
                className="wd-filter-input wd-pantry-search"
                placeholder="搜索素材：标题 / 内容 / 方向 / 文档…"
                value={pantryQuery}
                onChange={(e) => setPantryQuery(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Escape' && pantryQuery) { e.stopPropagation(); setPantryQuery('') } }}
              />
              {pantryQuery.trim() !== '' && (
                <button className="wd-search-clear" onClick={() => setPantryQuery('')} title="清除搜索" aria-label="清除搜索"><UiIcon name="x" size={15} /></button>
              )}
            </div>
            {lastBatchUndo && (
              <div className="wd-multisel-bar" role="status" aria-live="polite">
                <span className="wd-multisel-count">已批量插入 {lastBatchUndo.count} 条</span>
                <button className="wd-mini-btn" onClick={undoBatchInsert} title="仅当文档内容未再改动时还原到插入前">撤销插入</button>
              </div>
            )}
            {selIds.size > 0 && (
              <div className="wd-multisel-bar">
                <span className="wd-multisel-count">已选 {selIds.size}</span>
                <button className="wd-mini-btn wd-mini-btn--accent" onClick={batchInsert} title="批量插入到当前/活跃文档光标处">批量插入</button>
                <button className="wd-mini-btn" onClick={() => { setSelIds(new Set()); setSelectMode(false) }}>取消</button>
              </div>
            )}
            {/* 默认只占一行（放不下的裁掉），「展开」后换行显示全部筛选方向 / 文档 */}
            <CollapsibleChips className="wd-chips">
              <button className={'wd-chip' + (pantryGroupBy === 'dir' ? ' wd-chip--on' : '')} onClick={() => { setPantryGroupBy('dir'); setPantryDir('all') }}>按方向</button>
              <button className={'wd-chip' + (pantryGroupBy === 'doc' ? ' wd-chip--on' : '')} onClick={() => { setPantryGroupBy('doc'); setPantryDoc('all') }}>按产出文档</button>
              <span className="wd-chip-sep" />
              <button
                className={'wd-chip' + ((pantryGroupBy === 'doc' ? pantryDoc === 'all' : pantryDir === 'all') ? ' wd-chip--on' : '')}
                onClick={() => { if (pantryGroupBy === 'doc') setPantryDoc('all'); else setPantryDir('all') }}
              >全部</button>
              {pantryGroupBy === 'doc'
                ? pantryDocs.map(d => (
                  <button key={d} className={'wd-chip' + (pantryDoc === d ? ' wd-chip--on' : '')} onClick={() => setPantryDoc(d)} title={d}>{String(d || '').split('/').pop()}</button>
                ))
                : pantryDirs.map(d => (
                  <button key={d} className={'wd-chip' + (pantryDir === d ? ' wd-chip--on' : '')} onClick={() => setPantryDir(d)} title={d}>{(d || '').slice(0, 12)}</button>
                ))}
            </CollapsibleChips>
            {(pantryQuery.trim() !== '' || pantryDir !== 'all' || pantryDoc !== 'all') && (
              <div className="wd-filter-bar">
                <span className="wd-filter-count">命中 {pantryBlocks.length} / {pantry.length}</span>
                <button className="wd-mini-btn" onClick={clearPantryFilters} title="清除搜索与方向 / 文档筛选">清除筛选</button>
              </div>
            )}
            <div className="wd-ref-list wd-pantry-list">
              {pantry.length === 0 && (
                <div className="wd-empty">暂无素材<br />在大河田野把高亮块「定方向」或「绑文章」到文档，即可进入素材库</div>
              )}
              {pantry.length > 0 && pantryBlocks.length === 0 && (
                <div className="wd-empty">没有匹配的素材<br />
                  <button className="wd-mini-btn" onClick={clearPantryFilters} style={{ marginTop: 6 }}>清除筛选条件</button>
                </div>
              )}
              {pantryBlocks.map(({ block: b, directions, docPath }) => (
                <div key={b.id}
                  className={'wd-ref-item' + (selectMode && selIds.has(b.id) ? ' wd-ref-item--sel' : '') + (insertedIds.has(b.id) ? ' wd-ref-item--inserted' : '')}
                  role="button" tabIndex={0}
                  draggable={!selectMode}
                  onDragStart={(e) => { dragState.blockId = b.id; try { (e as any).dataTransfer.setData('text/plain', '[1]'); (e as any).dataTransfer.effectAllowed = 'copy' } catch (e) {
                    swallow('views/WritingDeskView/WritingDeskView:silent', e)
                  } }}
                  onDragEnd={() => { dragState.blockId = null }}
                  onClick={() => selectMode ? toggleSel(b.id) : onNavigate(b.filePath, b.lineNumber, b.id)}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); selectMode ? toggleSel(b.id) : onNavigate(b.filePath, b.lineNumber, b.id) } }}
                  onMouseEnter={hoverPreviewOK ? (e) => setPreview({ b, x: e.clientX, y: e.clientY }) : undefined}
                  onMouseMove={hoverPreviewOK ? (e) => movePreview(e.clientX, e.clientY) : undefined}
                  onMouseLeave={hoverPreviewOK ? () => setPreview(null) : undefined}
                  title={selectMode ? '点击勾选 / 取消' : '跳转到该高亮块（可拖入编辑器）'}>
                  {selectMode && (
                    <label className="wd-sel-check" onClick={(e) => e.stopPropagation()}>
                      <input type="checkbox" checked={selIds.has(b.id)} onChange={() => toggleSel(b.id)} />
                    </label>
                  )}
                  <div className="wd-ref-top">
                    <div className="wd-ref-title">{displayBlockName(b)}</div>
                    {!selectMode && (
                      <div className="wd-ref-actions">
                        <button className="wd-mini-btn" onClick={(e) => { e.stopPropagation(); copyEmbed(b) }} title="复制嵌入引用，粘贴到文档即可引用" aria-label="复制嵌入引用">复制</button>
                        <button className="wd-mini-btn" onClick={(e) => { e.stopPropagation(); insertBlockToActiveEditor(b) }} title="插入引用 [n] 到光标，并自动维护文末「## 引用来源」脚注" aria-label="插入引用到光标">插入</button>
                        {citeBackMap[b.id]?.length ? <span className="wd-mini-btn" style={{ cursor: 'default' }} title={'已被引用于：' + citeBackMap[b.id].join('、')}><UiIcon name="link" size={12} /> 被引 {citeBackMap[b.id].length}</span> : null}
                        <button className="wd-mini-btn" onClick={(e) => { e.stopPropagation(); decideRefToDoc(b.id) }} title="绑文章到当前/活跃文档（回写计划引用）" aria-label="绑文章到文档">绑文章</button>
                      </div>
                    )}
                  </div>
                  {(directions || []).length > 0 && <div className="wd-dir-badge"><UiIcon name="compass" size={12} /> {(directions || []).join(' · ') || '未定'}</div>}
                  {docPath && <div className="wd-dir-badge wd-doc-badge"><UiIcon name="file-text" size={12} /> {String(docPath).split('/').pop()}</div>}
                  {insertedIds.has(b.id) && <div className="wd-dir-badge wd-inserted-badge"><UiIcon name="check" size={12} /> 已插入</div>}
                  <div className="wd-ref-content">{snippet(b.content)}</div>
                </div>
              ))}
            </div>
          </div>
          </div>
          )}
          {deskTab === 'docs' && (
          <div className="wd-stats">
            <div className="wd-head wd-stats-head" onClick={() => setStatsOpen(o => !o)} style={{ cursor: 'pointer', userSelect: 'none' }}>
              <span className="wd-head-title"><UiIcon name="bar-chart-3" size={13} /> 写作统计</span>
              <span className="wd-cards-toggle" style={{ fontSize: 11, display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                <UiIcon name={statsOpen ? 'chevron-up' : 'chevron-down'} size={12} />
                {statsOpen ? '收起' : '展开'}
              </span>
            </div>
            {statsOpen && (
            <div className="wd-metrics">
              <div className="wd-metric"><div className="wd-metric-num">{m.writingDays}</div><div className="wd-metric-label">写作天数</div></div>
              <div className="wd-metric"><div className="wd-metric-num">{m.avgDaily}</div><div className="wd-metric-label">日均字数</div></div>
              <div className="wd-metric"><div className="wd-metric-num">{m.totalWords}</div><div className="wd-metric-label">累计写作</div></div>
              <div className="wd-metric"><div className="wd-metric-num">{m.streak}</div><div className="wd-metric-label">连续天数</div></div>
              <div className="wd-metric"><div className="wd-metric-num">{m.interruptions}</div><div className="wd-metric-label">中断次数</div></div>
              <div className="wd-metric"><div className="wd-metric-num">{m.maxGap}</div><div className="wd-metric-label">最长中断</div></div>
            </div>
            )}
          </div>
          )}
        </div>
      )}
      {preview && (
        <div className="wd-preview-pop" ref={previewRef} style={previewPopStyle(preview)}>
          <div className="wd-preview-title">{displayBlockName(preview.b)}</div>
          <div className="wd-preview-meta"><UiIcon name="file-text" size={12} /> {String(preview.b.fileName || preview.b.filePath || '').split('/').pop()}</div>
          <div className="wd-preview-content">{preview.b.content || '(空内容)'}</div>
        </div>
      )}
    </div>
  )
}

/** 注入写作台样式（作用域 .writing-desk-view-container，不污染全局） */

