import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { App, TFile } from 'obsidian'
import type { IHighlightBlocksPlugin } from '../../../types'
import { UiIcon } from '../../Icons'
import { fmtWordCount } from '../../../../../../../core/util/word-count'
import {
  LONGFORM_ROOT,
  PROJECT_FILE,
  type ChapterMeta,
  type ChapterPatch,
  type ChapterStatus,
  type IdeaItem,
  type LoadedProject,
  type ProjectSummary,
  type ResolvedChapter,
} from './types'
import { GalleyView, type GalleyHandle } from './GalleyView'
import { TimelinePanel } from './TimelinePanel'
import { ExportPanel } from './ExportPanel'
import { ResearchBoard } from './ResearchBoard'
import { SettingPanel } from './SettingPanel'
import type { SettingTemplateKind } from './setting-model'
import { buildDeliverExtras } from './deliver-plus'
import {
  appendIdea,
  commitIdeaToChapter,
  createChapter,
  createProject,
  initializeFolderAsProject,
  insertSupportIntoChapter,
  listProjects,
  loadIdeasSnapshot,
  loadProjectWorkspace,
  readDiskChapter,
  resolveChapterFile,
  saveChapterText,
  saveProjectSetting,
  removeIdea,
  moveProjectChapterNode,
  changeProjectChapterDepth,
  scanProjectDuplicates,
  searchVaultNotes,
  suggestLegacyFolders,
  updateChapterMeta,
  updateOutlineField,
  updateProjectGoal,
  updateProjectStatusField,
} from './service'
import { loadLongformState, saveLongformState } from './store'
import type { DupReport } from './dup-check'
import { daysSinceStamp } from './model'
import { useBranches } from '../branch/useBranches'
import { BranchPanel } from '../branch/BranchPanel'
import { appendNaturalCitationsToContent, insertNaturalCitationAtEditor, insertRefBlocksIntoEditor } from '../insertRef'
import {
  buildDeliverReport,
  buildMaterialView,
  buildQuestionRows,
  filterQuestionRows,
  makeBlockRef,
  matchQuestionsForChapter,
  parseRefLink,
  resolveRef,
  type BlockLite,
  type DeliverIssue,
  type QuestionFilter,
  type QuestionRow,
  type WritingStageId,
} from './stages-model'
import {
  DeliverStage,
  MaterialStage,
  QuestionStage,
  WritingStageBar,
  type HistoryVersionLite,
} from './StageViews'

const PROJECT_STATUSES = ['起草', '修订', '搁置', '完成']
const CHAPTER_STATUS_LIST: ChapterStatus[] = ['待写', '草稿', '修订', '定稿']
const OUTLINE_KEYS = ['核心问题', '目标读者', '中心主张', '完成标准', '不写清单'] as const

interface LongformModeProps {
  app: App
  plugin: IHighlightBlocksPlugin
  surface: 'main' | 'rail'
  onOpenMain: () => void
  onOpenFile: (path: string, line?: number) => void
}

interface ChapterDraft {
  purpose: string
  pointsText: string
  blocker: string
  nextStep: string
  targetText: string
  question: string
}

interface OutlineDraft {
  key: string
  value: string
}

const EMPTY_DRAFT: ChapterDraft = { purpose: '', pointsText: '', blocker: '', nextStep: '', targetText: '', question: '' }

function draftKeyOf(folder: string, index: number, ch?: ChapterMeta): string {
  return `${folder}#${index}#${ch?.linkRaw ?? ''}`
}

function draftFromChapter(ch?: ChapterMeta): ChapterDraft {
  if (!ch) return { ...EMPTY_DRAFT }
  return {
    purpose: ch.purpose,
    pointsText: ch.points.join('\n'),
    blocker: ch.blocker,
    nextStep: ch.nextStep,
    targetText: ch.targetWords != null ? String(ch.targetWords) : '',
    question: ch.question ?? '',
  }
}

/** 取当前激活的 Markdown 编辑器（不引用 MarkdownView 值，避免冒烟桩缺类）。 */
function getActiveMarkdownEditor(app: App): any | null {
  try {
    const ws: any = app.workspace
    const active = ws?.activeEditor?.editor
    if (active && typeof active.replaceSelection === 'function') return active
    const leaf = ws?.activeLeaf
    const ed = leaf?.view?.editor
    if (ed && typeof ed.replaceSelection === 'function') return ed
  } catch { /* 忽略 */ }
  return null
}

function resolveLongformRoot(plugin: IHighlightBlocksPlugin): string {
  const raw = String((plugin as unknown as { settings?: { longformRoot?: unknown } })?.settings?.longformRoot ?? '')
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '')
    .trim()
  return raw || LONGFORM_ROOT
}

function parseGoal(raw: string): number | null {
  const t = raw.trim()
  if (!t) return null
  if (!/^\d+$/.test(t)) return null
  const n = Number(t)
  return n > 0 ? n : null
}

export function LongformMode({ app, plugin, surface, onOpenFile }: LongformModeProps) {
  const longformRoot = resolveLongformRoot(plugin)
  const currentLongformRoot = () => resolveLongformRoot(plugin)
  const [initialized, setInitialized] = useState(false)
  const [projects, setProjects] = useState<ProjectSummary[]>([])
  const [unrecognized, setUnrecognized] = useState<Array<{ folderPath: string; name: string }>>([])
  const [activeFolder, setActiveFolder] = useState('')
  const [project, setProject] = useState<LoadedProject | null>(null)
  const [selectedIndex, setSelectedIndex] = useState(0)
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  const [drafts, setDrafts] = useState<ChapterDraft>({ ...EMPTY_DRAFT })
  const draftKeyRef = useRef('')
  const [outlineDraft, setOutlineDraft] = useState<OutlineDraft | null>(null)
  const [outlineOpen, setOutlineOpen] = useState(false)
  const [showDoneIdeas, setShowDoneIdeas] = useState(false)
  // 章节卡的「作用」默认收起（渐进披露）：章节名 / 状态 / 字数已经够选章，
  // 作用是"为什么写这一章"，需要时再展开看，别让每张卡都顶着一段小字。
  const [purposeOpen, setPurposeOpen] = useState<Record<number, boolean>>({})
  const [draftIdea, setDraftIdea] = useState('')
  const ideaInputRef = useRef<HTMLInputElement>(null)

  const [layout, setLayout] = useState<'wide' | 'mid' | 'narrow'>('wide')
  const [midTab, setMidTab] = useState<'sheet' | 'side'>('sheet')
  const rootRef = useRef<HTMLDivElement>(null)
  const dragIndexRef = useRef<number | null>(null)
  const [draggingIdx, setDraggingIdx] = useState<number | null>(null)

  const [newProjectOpen, setNewProjectOpen] = useState(false)
  const [npName, setNpName] = useState('')
  const [npQuestion, setNpQuestion] = useState('')
  const [npGoal, setNpGoal] = useState('')
  const [npKind, setNpKind] = useState<SettingTemplateKind>('fiction')
  const [newChapterOpen, setNewChapterOpen] = useState(false)
  const [ncTitle, setNcTitle] = useState('')
  const [ncPurpose, setNcPurpose] = useState('')
  const [ncGoal, setNcGoal] = useState('')
  // 2026-12-31：空态「一步开写」——只填一个标题就建作品 + 第一篇并打开正文
  const [qsTitle, setQsTitle] = useState('')
  const [qsKind, setQsKind] = useState<SettingTemplateKind>('fiction')
  const [pendingIdea, setPendingIdea] = useState<IdeaItem | null>(null)
  const [commitIndex, setCommitIndex] = useState(0)

  // 跨章重复体检（2026-12-18）：只在用户点开时扫，不驻留后台。
  const [dupOpen, setDupOpen] = useState(false)
  const [dupBusy, setDupBusy] = useState(false)
  const [dupReport, setDupReport] = useState<DupReport | null>(null)

  // 搁置复活卡：只在本会话收起，不落盘 —— 用户下次进来还想再被问一次。
  const [reviveDismissed, setReviveDismissed] = useState(false)

  // 从全库找资料（只读引用，不复制内容）
  const [refOpen, setRefOpen] = useState(false)
  const [refQuery, setRefQuery] = useState('')

  // 旧文章库收编建议：只在空态出现，扫一次缓存在 state，不随每次渲染重扫
  const [legacySuggestions, setLegacySuggestions] = useState<Array<{ folderPath: string; name: string; notes: number }>>([])
  const [branchPanelOpen, setBranchPanelOpen] = useState(false)
  const [branchShowWaste, setBranchShowWaste] = useState(false)
  const [timelineOpen, setTimelineOpen] = useState(false)
  const [exportOpen, setExportOpen] = useState(false)
  const [sealing, setSealing] = useState(false)

  // V5.0 五层骨架：素材 / 问题 / 结构 / 写作 / 修订与交付
  const [activeStage, setActiveStage] = useState<WritingStageId>('structure')
  // 2026-12-25 批次 C：写作流程 / 专题看板两种工作面，看板不改写原有五层流程。
  const [deskView, setDeskView] = useState<'flow' | 'board'>(() => {
    try { return window.localStorage.getItem('wb:ui:writing-desk-view') === 'board' ? 'board' : 'flow' } catch { return 'flow' }
  })
  const toggleDeskView = useCallback((next: 'flow' | 'board') => {
    setDeskView(next)
    try { window.localStorage.setItem('wb:ui:writing-desk-view', next) } catch { /* 储值不可用不影响交互 */ }
  }, [])
  const galleyRef = useRef<GalleyHandle | null>(null)
  const switchStage = useCallback(async (next: WritingStageId) => {
    if (next === activeStage) return
    if (activeStage === 'write' && galleyRef.current) {
      const ok = await galleyRef.current.flush()
      if (!ok) return
    }
    setActiveStage(next)
    setError('')
    setMessage('')
  }, [activeStage])
  const handleGalleySaved = useCallback((info: { index: number; path: string; words: number; delta: number }) => {
    setProject((prev) => {
      if (!prev) return prev
      const chapters = prev.chapters.map((c, i) => (i === info.index ? { ...c, words: info.words } : c))
      return { ...prev, chapters, totalWords: chapters.reduce((s, c) => s + (c.fileExists ? c.words : 0), 0) }
    })
  }, [])
  const [materialQuery, setMaterialQuery] = useState('')
  const [questionFilter, setQuestionFilter] = useState<QuestionFilter>('all')
  const [questionQuery, setQuestionQuery] = useState('')
  const [chapterBodies, setChapterBodies] = useState<Record<number, string>>({})
  const [qaTick, setQaTick] = useState(0)
  const [versions, setVersions] = useState<HistoryVersionLite[]>([])
  const [historyLoading, setHistoryLoading] = useState(false)
  const [milestoneLabel, setMilestoneLabel] = useState('')
  // V5.0-B 手稿树：章节菜单 + 拖拽落点（before/after/child）
  const [chapterMenuIndex, setChapterMenuIndex] = useState<number | null>(null)
  const [dragOver, setDragOver] = useState<{ idx: number; pos: 'before' | 'after' | 'child' } | null>(null)

  const savedRef = useRef({ lastProjectPath: '', lastChapterPath: '' })
  const activeFolderRef = useRef('')
  const selectedIndexRef = useRef(0)
  activeFolderRef.current = activeFolder
  // 换作品时复活卡重新出现：上一部作品的「继续搁置」不该顺延到下一部。
  useEffect(() => { setReviveDismissed(false) }, [activeFolder])

  // 2026-12-18 走查补：四个弹层（新建作品 / 新建章节 / 归位想法 / 跨章重复体检）此前只能用按钮关，
  // Esc 与点遮罩都关不掉。捕获阶段拦 Esc，避免同时被 Obsidian 全局快捷键吃掉；提交中（busy）不关。
  useEffect(() => {
    const anyOpen = newProjectOpen || newChapterOpen || !!pendingIdea || dupOpen || branchPanelOpen
    if (!anyOpen) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      if (dupOpen) { setDupOpen(false); return }
      if (busy) return
      if (branchPanelOpen) setBranchPanelOpen(false)
      else if (newProjectOpen) setNewProjectOpen(false)
      else if (newChapterOpen) setNewChapterOpen(false)
      else if (pendingIdea) setPendingIdea(null)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [newProjectOpen, newChapterOpen, pendingIdea, dupOpen, branchPanelOpen, busy])

  // 旧文章库收编：只在"没有打开任何作品"时扫一次，用来在空态给建议
  useEffect(() => {
    if (!initialized || activeFolder) { setLegacySuggestions([]); return }
    try { setLegacySuggestions(suggestLegacyFolders(app, { root: currentLongformRoot() })) } catch { setLegacySuggestions([]) }
  }, [initialized, activeFolder, app, projects.length])
  selectedIndexRef.current = selectedIndex

  // 容器宽度分档
  useEffect(() => {
    const el = rootRef.current
    if (!el) return
    const apply = (w: number) => setLayout(w < 600 ? 'narrow' : w < 900 ? 'mid' : 'wide')
    apply(el.clientWidth || el.getBoundingClientRect().width || 0)
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect
      if (rect) apply(rect.width)
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const clampIndex = (p: LoadedProject | null, idx: number): number => {
    if (!p || p.chapters.length === 0) return 0
    return Math.max(0, Math.min(idx, p.chapters.length - 1))
  }

  const applyProject = useCallback((p: LoadedProject | null, targetIndex?: number) => {
    setProject(p)
    if (p && targetIndex !== undefined) setSelectedIndex(clampIndex(p, targetIndex))
    else setSelectedIndex((prev) => clampIndex(p, prev))
  }, [])

  const refreshProjects = useCallback(async (preferredFolder?: string) => {
    const res = await listProjects(app, currentLongformRoot())
    setProjects(res.projects)
    setUnrecognized(res.unrecognized)
    setActiveFolder((prev) => {
      const want = preferredFolder ?? prev
      if (want && res.projects.some((p) => p.folderPath === want)) return want
      return res.projects[0]?.folderPath ?? ''
    })
    return res
  }, [app])

  const reloadProject = useCallback(async (folder: string, targetIndex?: number): Promise<LoadedProject | null> => {
    if (!folder) { applyProject(null); return null }
    const p = await loadProjectWorkspace(app, folder)
    applyProject(p, targetIndex)
    return p
  }, [app, applyProject])

  useEffect(() => {
    let alive = true
    void (async () => {
      try {
        savedRef.current = await loadLongformState(plugin)
        const res = await listProjects(app, currentLongformRoot())
        if (!alive) return
        setProjects(res.projects)
        setUnrecognized(res.unrecognized)
        const savedFolder = savedRef.current.lastProjectPath
        const pick = res.projects.find((p) => p.folderPath === savedFolder)?.folderPath ?? res.projects[0]?.folderPath ?? ''
        setActiveFolder(pick)
      } catch (e) {
        if (alive) setError('读取长文作品失败：' + (e instanceof Error ? e.message : String(e)))
      } finally {
        if (alive) setInitialized(true)
      }
    })()
    return () => { alive = false }
  }, [app, plugin])

  // 切换作品：加载作品与想法，尽量恢复上次章节
  useEffect(() => {
    if (!initialized) return
    let alive = true
    if (!activeFolder) {
      applyProject(null)
      return
    }
    setLoading(true)
    setError('')
    void loadProjectWorkspace(app, activeFolder).then((p) => {
      if (!alive) return
      let idx = 0
      if (p && savedRef.current.lastProjectPath === activeFolder) {
        const savedIdx = p.chapters.findIndex((c) => c.filePath === savedRef.current.lastChapterPath)
        if (savedIdx >= 0) idx = savedIdx
      }
      applyProject(p, idx)
    }).catch((e) => {
      if (alive) setError('读取作品失败：' + (e instanceof Error ? e.message : String(e)))
    }).finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [activeFolder, initialized, app, applyProject])

  // 选中项/章节键变化时，把工作单草稿同步到当前章节
  const selectedChapter: ResolvedChapter | undefined = project?.chapters[selectedIndex]

  // V6.C 稿件分支：当前选中章节相对作品目录的路径（单章分支「另写一版」用）
  const selectedFileRel = useMemo(() => {
    const fp = selectedChapter?.filePath ?? ''
    if (!fp || !project) return ''
    const prefix = project.folderPath.replace(/\/+$/, '') + '/'
    return fp.startsWith(prefix) ? fp.slice(prefix.length) : fp.split('/').pop() ?? ''
  }, [selectedChapter, project])

  const branches = useBranches({
    app,
    folder: project?.folderPath ?? activeFolder,
    selectedFileRel: selectedChapter?.fileExists ? selectedFileRel : '',
    onReload: async () => {
      const folder = activeFolderRef.current
      if (folder) await loadProjectWorkspace(app, folder).then((p) => applyProject(p, selectedIndexRef.current)).catch(() => { /* 失败不打断 */ })
    },
    onNotify: (msg, tone) => {
      if (tone === 'error') { setError(msg); setMessage('') }
      else { setMessage(msg); setError('') }
    },
  })

  useEffect(() => { setBranchPanelOpen(false) }, [activeFolder])
  useEffect(() => {
    if (!project) { draftKeyRef.current = ''; return }
    const key = draftKeyOf(project.folderPath, selectedIndex, selectedChapter)
    if (key !== draftKeyRef.current) {
      draftKeyRef.current = key
      setDrafts(draftFromChapter(selectedChapter))
    }
  }, [project, selectedIndex, selectedChapter])

  // 记住最近作品/章节（供「继续写」与重开恢复）
  useEffect(() => {
    if (!initialized || !activeFolder) return
    const ch = project?.folderPath === activeFolder ? project.chapters[selectedIndex] : undefined
    const next = { lastProjectPath: activeFolder, lastChapterPath: ch?.filePath ?? '' }
    if (next.lastProjectPath === savedRef.current.lastProjectPath && next.lastChapterPath === savedRef.current.lastChapterPath) return
    savedRef.current = next
    void saveLongformState(plugin, next).catch(() => { /* 记忆失败不打断写作 */ })
  }, [activeFolder, project, selectedIndex, initialized, plugin])

  // 监听作品目录变化（包括外部编辑器 / Obsidian 编辑器保存）→ 防抖重载
  useEffect(() => {
    if (!activeFolder) return
    let timer: ReturnType<typeof setTimeout> | null = null
    const schedule = () => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => {
        void loadProjectWorkspace(app, activeFolderRef.current).then((p) => {
          applyProject(p, selectedIndexRef.current)
        }).catch(() => { /* 静默重试下一次事件 */ })
      }, 420)
    }
    const relevant = (path: string) => path.startsWith(activeFolder + '/')
    const refs = [
      app.vault.on('modify', (file) => { if (relevant(file.path)) schedule() }),
      app.vault.on('create', (file) => { if (relevant(file.path)) schedule() }),
      app.vault.on('delete', (file) => { if (relevant(file.path)) schedule() }),
      app.vault.on('rename', (file, oldPath) => { if (relevant(file.path) || relevant(oldPath)) schedule() }),
    ]
    return () => {
      for (const r of refs) app.vault.offref(r)
      if (timer) clearTimeout(timer)
    }
  }, [activeFolder, app, applyProject])

  const run = useCallback(async (fn: () => Promise<void>) => {
    setBusy(true)
    setError('')
    try { await fn() } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally { setBusy(false) }
  }, [])

  const selectChapter = useCallback((idx: number) => {
    if (!project) return
    setSelectedIndex(clampIndex(project, idx))
  }, [project])

  const openChapterFile = useCallback((ch?: ResolvedChapter) => {
    if (!ch) return
    if (!ch.fileExists || !ch.filePath) { setError(`找不到章节正文：${ch.linkTarget}.md`); return }
    onOpenFile(ch.filePath, 1)
  }, [onOpenFile])

  const continueWriting = useCallback(() => {
    if (!project) return
    if (surface === 'rail') {
      const current = project.chapters[selectedIndex]
      if (current?.filePath && current.fileExists) { onOpenFile(current.filePath, 1); return }
    }
    if (project.chapters.some((c) => c.fileExists)) {
      setActiveStage('write')
      setError(''); setMessage('')
      return
    }
    setNcTitle(''); setNcPurpose(''); setNcGoal('')
    setNewChapterOpen(true)
  }, [project, selectedIndex, onOpenFile, surface])

  const openProjectIndex = useCallback(() => {
    if (!activeFolder) return
    onOpenFile(`${activeFolder}/${PROJECT_FILE}`, 1)
  }, [activeFolder, onOpenFile])

  const saveChapterPatch = useCallback(async (patch: ChapterPatch, okMsg = '已保存') => {
    if (!activeFolder || !selectedChapter) return
    if (!selectedChapter.valid || !selectedChapter.fileExists) return
    await run(async () => {
      await updateChapterMeta(app, activeFolder, selectedIndex, patch)
      await reloadProject(activeFolder, selectedIndex)
      setMessage(okMsg)
    })
  }, [activeFolder, selectedChapter, selectedIndex, app, run, reloadProject])

  const commitDraftOnBlur = useCallback(() => {
    const ch = selectedChapter
    if (!ch || !activeFolder || !ch.valid || !ch.fileExists) return
    const patch: ChapterPatch = {}
    const purpose = drafts.purpose.trim()
    if (purpose !== ch.purpose) patch.purpose = purpose
    const points = drafts.pointsText.split('\n').map((p) => p.trim()).filter(Boolean)
    if (points.join('\u0001') !== ch.points.join('\u0001')) patch.points = points
    const blocker = drafts.blocker.trim()
    if (blocker !== ch.blocker) patch.blocker = blocker
    const nextStep = drafts.nextStep.trim()
    if (nextStep !== ch.nextStep) patch.nextStep = nextStep
    const question = drafts.question.trim()
    if (question !== (ch.question ?? '')) patch.question = question
    const targetRaw = drafts.targetText.trim()
    let targetWords = ch.targetWords
    if (targetRaw === '') targetWords = null
    else {
      const parsed = parseGoal(targetRaw)
      if (parsed == null) { setError('目标字数请填正整数，或留空'); return }
      targetWords = parsed
    }
    if (targetWords !== ch.targetWords) patch.targetWords = targetWords
    if (Object.keys(patch).length === 0) return
    void saveChapterPatch(patch)
  }, [selectedChapter, activeFolder, drafts, saveChapterPatch])

  const changeChapterStatus = useCallback((status: ChapterStatus) => {
    if (!selectedChapter || status === selectedChapter.status) return
    void saveChapterPatch({ status }, `状态已改为「${status}」`)
  }, [selectedChapter, saveChapterPatch])

  const moveChapter = useCallback(async (
    from: number,
    insertIndexAfterRemoval: number,
    newDepth: number | null = null,
    okMsg = '章节顺序已更新',
  ) => {
    if (!project || !activeFolder) return
    const fromIdx = from
    if (fromIdx < 0 || fromIdx >= project.chapters.length) return
    const selectedLinkRaw = project.chapters[selectedIndex]?.linkRaw ?? ''
    await run(async () => {
      await moveProjectChapterNode(app, activeFolder, fromIdx, insertIndexAfterRemoval, newDepth)
      const p = await loadProjectWorkspace(app, activeFolder)
      const found = selectedLinkRaw ? (p?.chapters.findIndex((c) => c.linkRaw === selectedLinkRaw) ?? -1) : -1
      await reloadProject(activeFolder, found >= 0 ? found : Math.min(selectedIndex, Math.max(0, (p?.chapters.length ?? 1) - 1)))
      setMessage(okMsg)
    })
  }, [project, selectedIndex, activeFolder, app, run, reloadProject])

  /** 章节子树结束下标（不含）：后续连续更深的章都算这一章的后代。 */
  const chapterSubtreeEnd = useCallback((idx: number): number => {
    const arr = project?.chapters ?? []
    const d = arr[idx]?.depth ?? 0
    let e = idx + 1
    while (e < arr.length && arr[e].depth > d) e++
    return e
  }, [project])

  /** 同级兄弟定位：前一个 / 后一个同层章（中间只隔更深的后代）。 */
  const chapterSiblings = useCallback((idx: number): { prev: number | null; next: number | null } => {
    const arr = project?.chapters ?? []
    const d = arr[idx]?.depth ?? 0
    let prev: number | null = null
    for (let i = idx - 1; i >= 0; i--) {
      if (arr[i].depth < d) break
      if (arr[i].depth === d) { prev = i; break }
    }
    const end = chapterSubtreeEnd(idx)
    const next = end < arr.length && arr[end].depth === d ? end : null
    return { prev, next }
  }, [project, chapterSubtreeEnd])

  const changeChapterDepth = useCallback(async (idx: number, targetDepth: number) => {
    if (!project || !activeFolder) return
    const ch = project.chapters[idx]
    if (!ch || targetDepth < 0 || targetDepth > 2) return
    const selectedLinkRaw = project.chapters[selectedIndex]?.linkRaw ?? ''
    await run(async () => {
      await changeProjectChapterDepth(app, activeFolder, idx, targetDepth)
      const p = await loadProjectWorkspace(app, activeFolder)
      const found = selectedLinkRaw ? (p?.chapters.findIndex((c) => c.linkRaw === selectedLinkRaw) ?? -1) : -1
      await reloadProject(activeFolder, found >= 0 ? found : selectedIndex)
      if ((p?.chapters[idx]?.depth ?? ch.depth) === targetDepth) {
        setMessage(targetDepth < ch.depth ? '已升级一级' : '已降级为子章')
      } else {
        setError('这个位置无法调整层级（子章需要上级章，最多 3 层）')
      }
    })
  }, [project, selectedIndex, activeFolder, app, run, reloadProject])

  /** 拖拽落点 → 新下标与新层级（移除源子树后换算）。 */
  const handleChapterDrop = useCallback((from: number, idx: number, pos: 'before' | 'after' | 'child') => {
    const arr = project?.chapters ?? []
    if (!arr[from] || !arr[idx] || from === idx) return
    const sourceEnd = chapterSubtreeEnd(from)
    if (idx >= from && idx < sourceEnd) return // 不能拖进自己的子树
    const sourceSize = sourceEnd - from
    const targetEnd = chapterSubtreeEnd(idx)
    const toAfterRemoval = (orig: number) => (orig > from ? orig - sourceSize : orig)
    if (pos === 'before') {
      void moveChapter(from, toAfterRemoval(idx), arr[idx].depth)
      return
    }
    if (pos === 'after') {
      void moveChapter(from, toAfterRemoval(targetEnd), arr[idx].depth)
      return
    }
    // 拖到节点上 = 成为其子级（它已是孙章则落到其后当同级）
    void moveChapter(from, toAfterRemoval(targetEnd), Math.min(2, arr[idx].depth + 1), '已改为子章')
  }, [project, chapterSubtreeEnd, moveChapter])

  const changeProjectStatus = useCallback(async (status: string) => {
    if (!activeFolder) return
    await run(async () => {
      await updateProjectStatusField(app, activeFolder, status)
      await reloadProject(activeFolder, selectedIndex)
      const res = await listProjects(app, currentLongformRoot())
      setProjects(res.projects)
      setMessage(`作品状态已改为「${status}」`)
    })
  }, [activeFolder, selectedIndex, app, run, reloadProject])

  /** 复活：把状态拨回「起草」并直接打开上次停的地方，一步都不多问。 */
  const reviveProject = useCallback(async () => {
    if (!project) return
    setReviveDismissed(true)
    await changeProjectStatus('起草')
    continueWriting()
  }, [project, changeProjectStatus, continueWriting])

  const saveProjectGoal = useCallback(async (value: string) => {
    if (!activeFolder || !project) return
    const raw = value.trim()
    let goal: number | null = null
    if (raw !== '') {
      goal = parseGoal(raw)
      if (goal == null) { setError('目标字数请填正整数，或留空'); return }
    }
    if (goal === project.parsed.frontmatter.targetWords) return
    await run(async () => {
      await updateProjectGoal(app, activeFolder, goal)
      await reloadProject(activeFolder, selectedIndex)
      const res = await listProjects(app, currentLongformRoot())
      setProjects(res.projects)
      setMessage(goal ? `目标字数已设为 ${fmtWordCount(goal)} 字` : '已清空目标字数')
    })
  }, [activeFolder, project, selectedIndex, app, run, reloadProject])

  const saveOutlineField = useCallback(async (key: string, value: string) => {
    if (!activeFolder || !outlineDraft) return
    if (outlineDraft.value.trim() === (project?.parsed.outlineFields[key] ?? '')) { setOutlineDraft(null); return }
    const val = outlineDraft.value.trim()
    setOutlineDraft(null)
    await run(async () => {
      await updateOutlineField(app, activeFolder, key, val)
      await reloadProject(activeFolder, selectedIndex)
      setMessage('写作纲领已保存')
    })
  }, [activeFolder, outlineDraft, project, selectedIndex, app, run, reloadProject])

  /** 保存核心设定 `_设定.md`：成功返回 true 让侧栏退出编辑，失败保留草稿并显示错误。 */
  const saveSetting = useCallback(async (raw: string): Promise<boolean> => {
    if (!activeFolder || !project) return false
    const next = String(raw ?? '').replace(/\r\n?/g, '\n')
    if (project.settingExists && next === project.settingRaw) return true
    setBusy(true)
    setError('')
    setMessage('')
    try {
      await saveProjectSetting(app, activeFolder, next)
      setProject((prev) => prev ? { ...prev, settingRaw: next, settingExists: true } : prev)
      setMessage('核心设定已保存')
      return true
    } catch (e) {
      setError('保存核心设定失败：' + (e instanceof Error ? e.message : String(e)))
      return false
    } finally {
      setBusy(false)
    }
  }, [activeFolder, project, app])

  const submitIdea = useCallback(async () => {
    const text = draftIdea.trim()
    if (!text || !activeFolder) return
    setDraftIdea('')
    setError('')
    try {
      await appendIdea(app, activeFolder, text)
      const snap = await loadIdeasSnapshot(app, activeFolder)
      setProject((prev) => prev ? { ...prev, ideasRaw: snap.raw, ideas: snap.ideas } : prev)
      ideaInputRef.current?.focus()
    } catch (e) {
      setDraftIdea(text)
      setError('记想法失败：' + (e instanceof Error ? e.message : String(e)))
    }
  }, [draftIdea, activeFolder, app])

  const deleteIdea = useCallback(async (idea: IdeaItem) => {
    if (!activeFolder) return
    if (typeof window !== 'undefined' && typeof window.confirm === 'function' && !window.confirm('删除这条想法？只删这一行。')) return
    await run(async () => {
      await removeIdea(app, activeFolder, idea.lineIndex)
      const snap = await loadIdeasSnapshot(app, activeFolder)
      setProject((prev) => prev ? { ...prev, ideasRaw: snap.raw, ideas: snap.ideas } : prev)
      setMessage('已删除这条想法')
    })
  }, [activeFolder, app, run])

  const openCommitIdea = useCallback((idea: IdeaItem) => {
    setPendingIdea(idea)
    setCommitIndex(project?.chapters.length ? selectedIndex : 0)
  }, [project, selectedIndex])

  const confirmCommitIdea = useCallback(async () => {
    if (!pendingIdea || !activeFolder || !project) return
    const idea = pendingIdea
    await run(async () => {
      const res = await commitIdeaToChapter(app, activeFolder, idea.lineIndex, idea.text, commitIndex)
      setPendingIdea(null)
      await reloadProject(activeFolder, selectedIndex)
      setMessage(`已归位到《${res.chapterTitle}》的「灵感与待写」`)
    })
  }, [pendingIdea, activeFolder, project, commitIndex, selectedIndex, app, run, reloadProject])

  const insertSupport = useCallback(async (title: string) => {
    if (!selectedChapter || !selectedChapter.valid || !selectedChapter.fileExists) {
      setError('先选一章有效章节，再把资料引用进「灵感与待写」')
      return
    }
    await run(async () => {
      await insertSupportIntoChapter(app, activeFolder, selectedIndex, title)
      await reloadProject(activeFolder, selectedIndex)
      setMessage(`已把《${title}》引用到当前章「灵感与待写」`)
    })
  }, [selectedChapter, activeFolder, selectedIndex, app, run, reloadProject])

  /** 跨章重复体检：每次打开重扫（读盘走 cachedRead，命中缓存很快），不缓存结果避免看旧账。 */
  const openDupCheck = useCallback(async () => {
    if (!project) return
    setDupOpen(true)
    setDupBusy(true)
    setDupReport(null)
    try {
      const report = await scanProjectDuplicates(app, project.chapters)
      setDupReport(report)
    } catch (e) {
      setError('查重失败：' + (e instanceof Error ? e.message : String(e)))
      setDupOpen(false)
    } finally {
      setDupBusy(false)
    }
  }, [project, app])

  const submitNewProject = useCallback(async () => {
    const name = npName.trim()
    if (!name) { setError('请填写专题名'); return }
    let goal: number | null = null
    if (npGoal.trim() !== '') {
      goal = parseGoal(npGoal)
      if (goal == null) { setError('目标字数请填正整数，或留空'); return }
    }
    await run(async () => {
      const res = await createProject(app, { name, coreQuestion: npQuestion.trim(), targetWords: goal, settingKind: npKind }, currentLongformRoot())
      setNewProjectOpen(false)
      setNpName(''); setNpQuestion(''); setNpGoal(''); setNpKind('fiction')
      await refreshProjects(res.folderPath)
      setActiveFolder(res.folderPath)
      setMessage(`已新建作品《${res.name}》，先建第一章吧`)
    })
  }, [npName, npQuestion, npGoal, npKind, app, run, refreshProjects])

  const submitNewChapter = useCallback(async () => {
    const title = ncTitle.trim()
    if (!title) { setError('请填写章节标题'); return }
    let goal: number | null = null
    if (ncGoal.trim() !== '') {
      goal = parseGoal(ncGoal)
      if (goal == null) { setError('目标字数请填正整数，或留空'); return }
    }
    if (!activeFolder) { setError('请先选择或新建一部作品'); return }
    await run(async () => {
      const res = await createChapter(app, activeFolder, { title, purpose: ncPurpose.trim(), targetWords: goal })
      setNewChapterOpen(false)
      setNcTitle(''); setNcPurpose(''); setNcGoal('')
      const p = await loadProjectWorkspace(app, activeFolder)
      const newIdx = Math.max(0, (p?.chapters.length ?? 1) - 1)
      draftKeyRef.current = ''
      applyProject(p, newIdx)
      setMessage(`已新建章节《${res.title}》并打开正文`)
      onOpenFile(res.filePath, 1)
    })
  }, [ncTitle, ncPurpose, ncGoal, activeFolder, app, run, applyProject, onOpenFile])

  /**
   * 2026-12-31 首屏 P1：空态一步开写。输入一个标题 → 建作品（同名专题）+ 建第一篇 →
   * 立刻打开正文；核心问题 / 目标字数等配置仍可在「新建专题」弹窗或写起来后再补。
   */
  const submitQuickStart = useCallback(async () => {
    const title = qsTitle.trim()
    if (!title) { setError('先写个标题就能开写，比如「联邦制怎么分权」'); return }
    await run(async () => {
      const proj = await createProject(app, { name: title, coreQuestion: '', targetWords: null, settingKind: qsKind }, currentLongformRoot())
      const res = await createChapter(app, proj.folderPath, { title, purpose: '', targetWords: null })
      setQsTitle('')
      await refreshProjects(proj.folderPath)
      setActiveFolder(proj.folderPath)
      const p = await loadProjectWorkspace(app, proj.folderPath)
      draftKeyRef.current = ''
      applyProject(p, 0)
      setMessage(`已建好《${proj.name}》和第一篇《${res.title}》`)
      onOpenFile(res.filePath, 1)
    })
  }, [qsTitle, qsKind, app, run, refreshProjects, applyProject, onOpenFile])

  const initFolder = useCallback(async (folderPath: string) => {
    await run(async () => {
      await initializeFolderAsProject(app, folderPath)
      await refreshProjects(folderPath)
      setActiveFolder(folderPath)
      setMessage('已初始化为长文作品，原有文件未移动')
    })
  }, [app, run, refreshProjects])

  const progress = useMemo(() => {
    if (!project) return { total: 0, target: null as number | null, pct: 0, text: '' }
    const total = project.totalWords
    const target = project.parsed.frontmatter.targetWords
    if (target && target > 0) {
      const pct = Math.min(100, Math.round((total / target) * 100))
      return { total, target, pct, text: `${fmtWordCount(total)} / ${fmtWordCount(target)} 字` }
    }
    return { total, target: null, pct: 0, text: `总字数 ${fmtWordCount(total)} 字` }
  }, [project])

  const nextStepSummary = useMemo(() => {
    if (!project) return ''
    const cur = project.chapters[selectedIndex]
    if (cur?.nextStep) return cur.nextStep
    const any = project.chapters.find((c) => c.nextStep)
    return any?.nextStep ?? ''
  }, [project, selectedIndex])

  // 2026-12-18 收尾：写前「写作纲领」提醒（核心问题 / 中心主张 / 不写清单 / 完成标准）。
  // 放在当前章节工作单最前，只读；改要到上方「写作纲领」。目的是写久了不忘记设定、不跑偏。
  const guideItems = useMemo(() => {
    const f = project?.parsed.outlineFields ?? {}
    return ['核心问题', '中心主张', '不写清单', '完成标准']
      .map((k) => ({ key: k, value: (f[k] ?? '').trim() }))
      .filter((it) => it.value.length > 0)
  }, [project])

  const ideasUndone = useMemo(() => (project?.ideas ?? []).filter((i) => !i.done), [project])
  const ideasDone = useMemo(() => (project?.ideas ?? []).filter((i) => i.done), [project])
  const chapterOptions = project?.chapters ?? []

  /**
   * 搁置了几天。用 frontmatter 的「更新」当锚点：改状态为搁置时会 touch 一次，
   * 所以这个戳就是"最后一次动它"的日子，不需要另建"搁置时间"字段（少一处会写坏的数据）。
   */
  const shelvedDays = useMemo(() => {
    if (!project || project.parsed.frontmatter.status !== '搁置') return null
    return daysSinceStamp(project.parsed.frontmatter.updated)
  }, [project])

  /** 全库找资料：只在面板打开且有关键词时算，关掉就零开销。 */
  const refHits = useMemo(() => {
    if (!refOpen || refQuery.trim().length === 0) return []
    return searchVaultNotes(app, refQuery, { limit: 20, excludeUnder: project?.folderPath })
  }, [refOpen, refQuery, app, project])

  // ── V5.0 五层：章节正文缓存（供素材三态、问题关联、交付体检共用） ──
  useEffect(() => {
    let alive = true
    if (!project) { setChapterBodies({}); return }
    const chapters = project.chapters
    void (async () => {
      const entries = await Promise.all(chapters.map(async (ch) => {
        if (!ch.fileExists || !ch.filePath) return [ch.index, ''] as const
        try {
          const f = app.vault.getAbstractFileByPath(ch.filePath)
          if (!f) return [ch.index, ''] as const
          return [ch.index, await app.vault.cachedRead(f as TFile)] as const
        } catch { return [ch.index, ''] as const }
      }))
      if (alive) setChapterBodies(Object.fromEntries(entries))
    })()
    return () => { alive = false }
  }, [project, app])

  const blockList = useMemo(
    () => [
      ...(Array.isArray(plugin.blocks) ? plugin.blocks : []),
      ...(Array.isArray((plugin as any).paragraphMarks) ? (plugin as any).paragraphMarks : []),
    ] as unknown as BlockLite[],
    [plugin.blocks, (plugin as any).paragraphMarks, plugin.dataVersion, qaTick],
  )
  const blockById = useMemo(() => {
    const m = new Map<string, BlockLite>()
    for (const b of blockList) if (b?.id) m.set(b.id, b)
    return m
  }, [blockList])

  const fileLookup = useMemo(() => {
    const mc: any = app.metadataCache
    const canResolve = typeof mc?.getFirstLinkpathDest === 'function'
    return {
      blockExists: (id: string) => blockById.has(id),
      fileExists: (target: string) => {
        if (!canResolve) return true
        try { return !!mc.getFirstLinkpathDest(target, '') } catch { return true }
      },
      blockInFile: (target: string, id: string) => {
        if (!canResolve || typeof mc?.getFileCache !== 'function') return false
        try {
          const f = mc.getFirstLinkpathDest(target, '')
          if (!f) return false
          const cache: any = mc.getFileCache(f)
          return !!cache?.blocks && Object.prototype.hasOwnProperty.call(cache.blocks, id)
        } catch { return false }
      },
    }
  }, [blockById, app])

  const selectedChapterBody = selectedChapter ? (chapterBodies[selectedIndex] ?? '') : ''
  const materialView = useMemo(() => buildMaterialView({
    chapterTitle: selectedChapter?.displayTitle ?? '',
    purpose: selectedChapter?.purpose ?? '',
    points: selectedChapter?.points ?? [],
    plannedRefs: selectedChapter?.plannedRefs ?? [],
    chapterBody: selectedChapterBody,
    blocks: blockList,
    lookup: { blockExists: fileLookup.blockExists, fileExists: fileLookup.fileExists },
    query: materialQuery,
  }), [selectedChapter, selectedChapterBody, blockList, fileLookup, materialQuery])

  const questionRows = useMemo(() => buildQuestionRows(blockList), [blockList])
  const filteredQuestions = useMemo(
    () => filterQuestionRows(questionRows, questionFilter, questionQuery),
    [questionRows, questionFilter, questionQuery],
  )
  const chapterQuestions = useMemo(
    () => matchQuestionsForChapter(selectedChapter?.question ?? '', questionRows),
    [selectedChapter, questionRows],
  )

  // V5.0-B 手稿树：每章引用缺口（计划 N · 待落 M）与关联问题标记
  const chapterRefGaps = useMemo(() => {
    const map = new Map<number, { planned: number; unlanded: number }>()
    for (const ch of project?.chapters ?? []) {
      const refs = ch.plannedRefs ?? []
      if (refs.length === 0) continue
      const body = chapterBodies[ch.index] ?? ''
      let unlanded = 0
      for (const r of refs) {
        if (resolveRef(r, body, { blockExists: fileLookup.blockExists, fileExists: fileLookup.fileExists }).state === 'planned') unlanded++
      }
      map.set(ch.index, { planned: refs.length, unlanded })
    }
    return map
  }, [project, chapterBodies, fileLookup])

  const chapterQuestionMarks = useMemo(() => {
    const map = new Map<number, string>()
    for (const ch of project?.chapters ?? []) {
      const q = (ch.question ?? '').trim()
      if (!q) continue
      const hit = matchQuestionsForChapter(q, questionRows)
      map.set(ch.index, hit[0]?.title ?? q)
    }
    return map
  }, [project, questionRows])

  const deliverLookup = useMemo(() => ({
    blockExists: fileLookup.blockExists,
    fileExists: fileLookup.fileExists,
    blockInFile: fileLookup.blockInFile,
    blockCheck: blockList.length > 0,
  }), [fileLookup, blockList.length])

  const deliverReport = useMemo(() => {
    const base = buildDeliverReport({
      chapters: (project?.chapters ?? []).map((ch) => ({
        index: ch.index,
        title: ch.displayTitle || ch.linkTarget,
        status: ch.status,
        valid: ch.valid,
        fileExists: ch.fileExists,
        words: ch.words,
        question: ch.question ?? '',
        plannedRefs: ch.plannedRefs ?? [],
      })),
      bodies: chapterBodies,
      lookup: deliverLookup,
    })
    // V5.2 交付体检增强：占位符 / 重复标题 / 脚注编号连续性 / 字数偏离目标
    const extras = buildDeliverExtras((project?.chapters ?? []).map((ch) => ({
      index: ch.index,
      title: ch.displayTitle || ch.linkTarget,
      status: ch.status,
      body: chapterBodies[ch.index] ?? '',
      targetWords: ch.targetWords ?? null,
      words: ch.words,
    })))
    if (extras.length === 0) return base
    return { ...base, issues: [...base.issues, ...extras] }
  }, [project, chapterBodies, deliverLookup])

  const stageCounts = useMemo(() => ({
    material: materialView.counts.planned,
    question: questionRows.filter((r) => r.state === 'open').length,
    deliver: deliverReport.issues.length,
  }), [materialView.counts.planned, questionRows, deliverReport.issues.length])

  const writingHistory = plugin.writingHistory
  const historyAvailable = !!writingHistory && (() => { try { return writingHistory.isAvailable() } catch { return false } })()
  const historyPath = selectedChapter?.fileExists ? (selectedChapter.filePath ?? '') : ''

  const loadVersions = useCallback(async () => {
    if (!writingHistory || !historyPath) { setVersions([]); return }
    setHistoryLoading(true)
    try {
      const list = await writingHistory.listFileHistory(historyPath)
      setVersions(list)
    } catch {
      setVersions([])
    } finally {
      setHistoryLoading(false)
    }
  }, [writingHistory, historyPath])

  useEffect(() => {
    void loadVersions()
  }, [loadVersions, activeStage])

  const addPlanned = useCallback(async (raw: string) => {
    if (!activeFolder || !selectedChapter) { setError('先选一章再配素材'); return }
    const clean = raw.trim()
    if (!clean) return
    const prev = selectedChapter.plannedRefs ?? []
    if (prev.some((r) => r.linkRaw === clean)) { setMessage('已经在这章的计划引用里了'); return }
    if (!selectedChapter.valid) { setError('这一章索引行不合法，已禁止写回'); return }
    await run(async () => {
      await updateChapterMeta(app, activeFolder, selectedIndex, { plannedRefs: [...prev.map((r) => r.linkRaw), clean] })
      await reloadProject(activeFolder, selectedIndex)
      setMessage('已加入本章计划引用')
    })
  }, [activeFolder, selectedChapter, selectedIndex, app, run, reloadProject])

  const removePlanned = useCallback(async (raw: string) => {
    if (!activeFolder || !selectedChapter) return
    const prev = selectedChapter.plannedRefs ?? []
    const next = prev.map((r) => r.linkRaw).filter((r) => r !== raw)
    if (next.length === prev.length) return
    await run(async () => {
      await updateChapterMeta(app, activeFolder, selectedIndex, { plannedRefs: next })
      await reloadProject(activeFolder, selectedIndex)
      setMessage('已从计划引用移除')
    })
  }, [activeFolder, selectedChapter, selectedIndex, app, run, reloadProject])

  const insertRefRaw = useCallback(async (raw: string, mode: 'footnote' | 'embed' | 'cite') => {
    if (!selectedChapter) { setError('先选一章再插引用'); return }
    const parsed = parseRefLink(raw)
    if (!parsed) { setError('引用格式无法解析'); return }
    const ed = getActiveMarkdownEditor(app)
    if (!ed) {
      await addPlanned(raw)
      setMessage('没有打开的编辑器：已先加入本章计划引用，打开正文后可在光标处插入')
      return
    }
    if (mode === 'footnote') {
      if (!parsed.blockId) { setError('脚注只支持高亮块引用；文档请用嵌入或纯链接'); return }
      const block = blockById.get(parsed.blockId)
      if (!block) { setError('原高亮块已不存在，无法插入脚注'); return }
      await run(async () => {
        const res = insertRefBlocksIntoEditor(app, ed, [block])
        if (!res.marks.length) { setError('插入脚注失败：编辑器不可写'); return }
        const isNative = res.marks[0].startsWith('[^')
        setMessage(res.added > 0
          ? `已插入${isNative ? '可点击上标' : '脚注'} ${res.marks[0]}，文末已补来源条目`
          : `已插入${isNative ? '可点击上标' : '脚注'} ${res.marks[0]}（本文已有同源编号）`)
      })
      return
    }
    if (mode === 'cite') {
      const block = parsed.blockId ? blockById.get(parsed.blockId) : undefined
      await run(async () => {
        const res = insertNaturalCitationAtEditor(app, ed, block ?? null, parsed.raw)
        if (!res) { setError('插入自然引用失败：链接格式无法解析或编辑器不可写'); return }
        setMessage(res.added > 0
          ? `已插入行内原文引用并挂角标 ${res.marker}，文末已补来源条目`
          : `已插入行内原文引用并复用同源角标 ${res.marker}`)
      })
      return
    }
    await run(async () => {
      ed.replaceSelection(`!${parsed.raw}`)
      setMessage(`已插入原文嵌入 ${parsed.raw}（实时预览/阅读直接显示原文，源稿只存链接）`)
    })
  }, [selectedChapter, app, blockById, run, addPlanned])

  const landPlannedRefs = useCallback(async () => {
    if (!activeFolder || !selectedChapter) { setError('先选一章再落位引用'); return }
    if (!selectedChapter.valid) { setError('这一章索引行不合法，已禁止写回'); return }
    const refs = selectedChapter.plannedRefs ?? []
    if (refs.length === 0) { setMessage('这一章还没有计划引用'); return }
    const file = resolveChapterFile(app, activeFolder, selectedChapter.linkTarget)
    if (!file) { setError('找不到本章文件，无法落位'); return }
    await run(async () => {
      const disk = await readDiskChapter(app, file.path)
      if (disk.status !== 'ok') { setError(disk.status === 'missing' ? '本章文件不存在' : `读取失败：${disk.message}`); return }
      const lookup = { blockExists: fileLookup.blockExists, fileExists: fileLookup.fileExists }
      const unlanded = refs.filter((r) => resolveRef(r, disk.text, lookup).state === 'planned')
      if (unlanded.length === 0) { setMessage('计划引用都已在正文里落位'); return }
      const plan = appendNaturalCitationsToContent(app, disk.text, unlanded.map((r) => ({
        block: r.blockId ? blockById.get(r.blockId) ?? null : null,
        rawLink: r.linkRaw.trim().replace(/^!/, ''),
      })))
      if (plan.lines.length === 0) { setMessage('计划引用无法解析，未写入'); return }
      const res = await saveChapterText(app, file.path, plan.content, disk.hash)
      if (res.status === 'saved') {
        await reloadProject(activeFolder, selectedIndex)
        setMessage(`已把 ${plan.lines.length} 条计划引用落位到本章正文${plan.added > 0 ? `，文末补 ${plan.added} 条来源` : ''}`)
      } else if (res.status === 'conflict') {
        setError('本章磁盘版本已变化，未写入；请重试落位')
      } else if (res.status === 'missing') {
        setError('本章文件已不存在')
      } else {
        setError(`落位失败：${res.message}`)
      }
    })
  }, [activeFolder, selectedChapter, selectedIndex, app, fileLookup, run, reloadProject, blockById])

  const sendBestAnswer = useCallback(async (row: QuestionRow) => {
    if (!row.best) return
    const block = blockById.get(row.best.id)
    if (!block) { setError('最佳答案块已不存在'); return }
    await insertRefRaw(makeBlockRef(block), 'footnote')
  }, [blockById, insertRefRaw])

  const markBlockAsQuestion = useCallback(async (blockId: string) => {
    await run(async () => {
      const api: any = plugin as any
      if (typeof api.setBlockQA !== 'function') throw new Error('当前环境不支持问答字段写入')
      await api.setBlockQA(blockId, { isQuestion: true, solveState: 'open' })
      setQaTick((t) => t + 1)
      setMessage('已记为问题，可在问题清单里查看')
    })
  }, [plugin, run])

  const sendIdeaToEditor = useCallback(async (idea: IdeaItem) => {
    if (!activeFolder || !selectedChapter) { setError('先选一章再送想法'); return }
    const ed = getActiveMarkdownEditor(app)
    if (ed) {
      await run(async () => {
        ed.replaceSelection(idea.text)
        setMessage('已把想法送进正文光标处')
      })
      return
    }
    await run(async () => {
      await commitIdeaToChapter(app, activeFolder, idea.lineIndex, idea.text, selectedIndex)
      await reloadProject(activeFolder, selectedIndex)
      setMessage(`没有打开的编辑器：已把想法归位到《${selectedChapter.displayTitle}》的「灵感与待写」`)
    })
  }, [activeFolder, selectedChapter, selectedIndex, app, run, reloadProject])

  const recordMilestone = useCallback(async () => {
    if (!writingHistory || !historyPath) { setError('先选中一章，且版本历史后端已就绪'); return }
    const label = milestoneLabel.trim() || '里程碑'
    await run(async () => {
      const res = await writingHistory.captureSnapshot(historyPath, label)
      if (!res.ok) throw new Error(res.detail || '记里程碑失败')
      await loadVersions()
      setMilestoneLabel('')
      setMessage(`已记里程碑「${label}」`)
    })
  }, [writingHistory, historyPath, milestoneLabel, run, loadVersions])

  const sealProject = useCallback(async () => {
    if (!project || !activeFolder) return
    if (!writingHistory || !historyAvailable) { setError('版本历史后端尚未就绪，无法定稿封存'); return }
    const label = milestoneLabel.trim() || '定稿封存'
    if (project.parsed.frontmatter.status === '完成' && !window.confirm('这部作品已标为「完成」，还要再封存一次里程碑吗？')) return
    setSealing(true); setError(''); setMessage('')
    try {
      await run(async () => {
        let saved = 0
        for (const ch of project.chapters) {
          if (!ch.fileExists || !ch.filePath) continue
          const res = await writingHistory.captureSnapshot(ch.filePath, `${label} · ${ch.displayTitle || ch.linkTarget}`)
          if (res.ok) saved += 1
        }
        await updateProjectStatusField(app, activeFolder, '完成')
        await reloadProject(activeFolder, selectedIndex)
        setMilestoneLabel('')
        await loadVersions()
        setMessage(`已定稿封存：作品状态标为「完成」，${saved} 章各记一条「${label}」里程碑`)
      })
    } finally { setSealing(false) }
  }, [project, activeFolder, writingHistory, historyAvailable, milestoneLabel, app, selectedIndex, run, reloadProject, loadVersions])

  const locateIssue = useCallback((issue: DeliverIssue) => {
    const ch = project?.chapters[issue.chapterIndex]
    if (!ch) return
    setSelectedIndex(issue.chapterIndex)
    if (issue.kind === 'missing-file' || issue.kind === 'invalid-index') { openProjectIndex(); return }
    if ((issue.kind === 'broken-link' || issue.kind === 'invalid-ref') && ch.fileExists && ch.filePath) { onOpenFile(ch.filePath, 1); return }
    setActiveStage(issue.kind === 'unlanded-ref' ? 'material' : 'write')
    if (layout === 'mid') setMidTab('sheet')
  }, [project, openProjectIndex, onOpenFile, layout])

  const editable = !!selectedChapter && selectedChapter.valid && selectedChapter.fileExists
  const selectedTarget = selectedChapter?.targetWords ?? null
  const progressGoalValue = project?.parsed.frontmatter.targetWords != null ? String(project.parsed.frontmatter.targetWords) : ''

  const renderKindPicker = (value: SettingTemplateKind, onChange: (kind: SettingTemplateKind) => void) => (
    <div className="wb-wd-lf-kind-picker" role="group" aria-label="写作类型，决定核心设定默认骨架">
      <button
        type="button"
        data-on={value === 'fiction'}
        aria-pressed={value === 'fiction'}
        onClick={() => onChange('fiction')}
        title="创作：世界规则、人物关系、时间线与禁忌"
      >
        <UiIcon name="book-open" size={12} />
        <span>创作</span>
      </button>
      <button
        type="button"
        data-on={value === 'review'}
        aria-pressed={value === 'review'}
        onClick={() => onChange('review')}
        title="综述：主题范围、核心论点、证据来源与口径"
      >
        <UiIcon name="clipboard-list" size={12} />
        <span>综述</span>
      </button>
    </div>
  )

  // ── 无作品：空态（2026-12-31 首屏 P1 三件套：总数 + 为什么是 0 + 一键直接开写） ──
  const renderEmptyWorkspace = () => (
    <div className="wb-wd-lf-empty">
      <div className="wb-wd-lf-empty-card">
        <div className="wb-wd-lf-empty-icon"><UiIcon name="pen-line" size={22} /></div>
        <div className="wb-wd-lf-empty-title">还没有长文作品 · 0 部</div>
        <div className="wb-wd-lf-empty-desc">
          这里列的是「{longformRoot}」下的专题文件夹：篇目正文、资料与引用都放在同一个文件夹里。目前还没有这样的文件夹，所以列表是空的——起个标题就能直接开写，专题和第一篇会自动建好。
        </div>
        <div className="wb-wd-lf-kind-row">
          <span>核心设定骨架</span>
          {renderKindPicker(qsKind, setQsKind)}
        </div>
        <div className="wb-wd-lf-qs">
          <input
            className="wb-wd-lf-qs-input"
            value={qsTitle}
            onChange={(e) => setQsTitle(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !(e.nativeEvent as any).isComposing) { e.preventDefault(); void submitQuickStart() } }}
            placeholder="想写什么？先起个标题"
            aria-label="作品标题，回车直接开写"
            disabled={busy}
          />
          <button type="button" className="wb-wd-btn wb-wd-btn--primary wb-wd-lf-qs-go" onClick={() => void submitQuickStart()} disabled={busy || !qsTitle.trim()}>
            <UiIcon name="pen-line" size={14} />
            <span>开始写</span>
          </button>
        </div>
        <button type="button" className="wb-wd-btn wb-wd-btn--ghost" onClick={() => { setNpName(''); setNpQuestion(''); setNpGoal(''); setNpKind('fiction'); setNewProjectOpen(true) }}>
          <UiIcon name="plus" size={14} />
          <span>新建专题（可填核心问题与目标字数）</span>
        </button>
        {error && <div className="wb-wd-lf-error"><UiIcon name="alert-triangle" size={14} /><span>{error}</span></div>}
        {unrecognized.length > 0 && (
          <div className="wb-wd-lf-unrecognized">
            <span>已有文件夹还没识别为作品</span>
            {unrecognized.map((u) => (
              <button key={u.folderPath} type="button" className="wb-wd-btn" onClick={() => void initFolder(u.folderPath)} disabled={busy}>
                <UiIcon name="folder-open" size={14} />
                <span>初始化「{u.name}」</span>
              </button>
            ))}
          </div>
        )}
        {legacySuggestions.length > 0 && (
          <div className="wb-wd-lf-legacy">
            <div className="wb-wd-lf-legacy-head">
              <span>库里这些文件夹也像长文</span>
              <span className="wb-wd-lf-legacy-hint">只加作品索引，笔记原样当资料</span>
            </div>
            {legacySuggestions.map((s) => (
              <button key={s.folderPath} type="button" className="wb-wd-btn wb-wd-btn--ghost wb-wd-lf-legacy-item" onClick={() => void initFolder(s.folderPath)} disabled={busy} title={s.folderPath}>
                <UiIcon name="folder-open" size={14} />
                <span className="wb-wd-lf-legacy-name">{s.name}</span>
                <span className="wb-wd-lf-legacy-count"><span className="wb-num">{s.notes}</span> 篇</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  )

  // ── 侧栏精简版 ─────────────────────────────────────────────
  if (surface === 'rail') {
    return (
      <div ref={rootRef} className="wb-wd-lf" data-surface="rail" data-layout="narrow">
        {!initialized ? (
          <div className="wb-wd-lf-rail-empty"><UiIcon name="refresh-cw" size={16} /><span>正在读取作品…</span></div>
        ) : projects.length === 0 && !activeFolder ? (
          <div className="wb-wd-lf-rail-emptystate">
            <div className="wb-wd-lf-rail-emptycard">
              <span className="wb-wd-lf-rail-emptyico" aria-hidden="true"><UiIcon name="pen-line" size={22} /></span>
              <strong className="wb-wd-lf-rail-emptytitle">还没有长文作品 · 0 部</strong>
              <p className="wb-wd-lf-rail-emptydesc">「{longformRoot}」下还没有专题文件夹，所以是空的。起个标题直接开写，专题和第一篇会自动建好。</p>
              <div className="wb-wd-lf-kind-row">
                <span>核心设定骨架</span>
                {renderKindPicker(qsKind, setQsKind)}
              </div>
              <div className="wb-wd-lf-qs wb-wd-lf-qs--rail">
                <input
                  className="wb-wd-lf-qs-input"
                  value={qsTitle}
                  onChange={(e) => setQsTitle(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter' && !(e.nativeEvent as any).isComposing) { e.preventDefault(); void submitQuickStart() } }}
                  placeholder="起个标题，直接开写"
                  aria-label="作品标题，回车直接开写"
                  disabled={busy}
                />
                <button type="button" className="wb-wd-btn wb-wd-btn--primary wb-wd-lf-qs-go" onClick={() => void submitQuickStart()} disabled={busy || !qsTitle.trim()}>
                  <UiIcon name="pen-line" size={14} /><span>开始写</span>
                </button>
              </div>
              <button type="button" className="wb-wd-btn wb-wd-btn--ghost wb-wd-lf-rail-emptybtn" onClick={() => { setNpName(''); setNpQuestion(''); setNpGoal(''); setNpKind('fiction'); setNewProjectOpen(true) }}>
                <UiIcon name="plus" size={14} /><span>新建专题</span>
              </button>
              {error && <div className="wb-wd-lf-rail-msg"><UiIcon name="alert-triangle" size={13} /><span>{error}</span></div>}
            </div>
          </div>
        ) : (
          <div className="wb-wd-lf-rail">
            <div className="wb-wd-lf-rail-top">
              <select
                className="wb-wd-lf-project-select"
                value={activeFolder}
                onChange={(e) => setActiveFolder(e.target.value)}
                aria-label="切换作品"
              >
                {projects.map((p) => <option key={p.folderPath} value={p.folderPath}>{p.name}</option>)}
              </select>
              <span className="wb-wd-lf-statuspill" data-status={project?.parsed.frontmatter.status ?? ''}>{project?.parsed.frontmatter.status ?? '—'}</span>
            </div>
            <div className="wb-wd-lf-rail-card">
              <div className="wb-wd-lf-rail-progress">
                {progress.target ? (
                  <div className="wb-wd-lf-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress.pct}>
                    <div className="wb-wd-lf-bar-fill" style={{ width: `${progress.pct}%` }} />
                  </div>
                ) : null}
                <span>{progress.text}</span>
              </div>
              <button type="button" className="wb-wd-btn wb-wd-btn--primary wb-wd-lf-continue" onClick={continueWriting} disabled={!project}>
                <span>继续写</span>
                <UiIcon name="arrow-up-right" size={14} />
              </button>
              {selectedChapter ? (
                <div className="wb-wd-lf-rail-chapter">
                  <div className="wb-wd-lf-rail-chapter-title">
                    <span>{selectedChapter.displayTitle}</span>
                    <span className="wb-wd-lf-statuspill" data-status={selectedChapter.status}>{selectedChapter.status}</span>
                  </div>
                  <div className="wb-wd-lf-rail-next">
                    <UiIcon name="target" size={14} />
                    <span>{selectedChapter.nextStep || '下一步还没写'}</span>
                  </div>
                  {(selectedChapter.plannedRefs?.length ?? 0) > 0 ? (
                    <button
                      type="button"
                      className="wb-wd-btn wb-wd-btn--ghost wb-wd-lf-rail-insert"
                      onClick={() => void landPlannedRefs()}
                      disabled={busy || (chapterRefGaps.get(selectedChapter.index)?.unlanded ?? 0) === 0}
                      title="把本章计划引用中还没落进正文的条目写进本章文末「计划引用落位」"
                    >
                      <UiIcon name="layers" size={13} />
                      <span>落位计划引用{chapterRefGaps.get(selectedChapter.index)?.unlanded ? `（${chapterRefGaps.get(selectedChapter.index)?.unlanded}）` : ''}</span>
                    </button>
                  ) : null}
                </div>
              ) : (
                <div className="wb-wd-lf-rail-empty-small">还没有章节</div>
              )}
            </div>
            {project && (
              <SettingPanel
                key={project.folderPath}
                app={app}
                project={project}
                busy={busy}
                onSave={saveSetting}
                onOpenFile={(path, line) => onOpenFile(path, line ?? 1)}
              />
            )}
            <div className="wb-wd-lf-rail-idea">
              <UiIcon name="lightbulb" size={14} />
              <input
                value={draftIdea}
                onChange={(e) => setDraftIdea(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && !(e.nativeEvent as any).isComposing) { e.preventDefault(); void submitIdea() } }}
                placeholder="记一条想法，Enter 保存"
                aria-label="记一条想法"
                ref={ideaInputRef}
              />
            </div>
            <div className="wb-wd-lf-rail-foot">
              <span>未归位 {ideasUndone.length} 条想法</span>
            </div>
            {message && <div className="wb-wd-lf-rail-msg">{message}</div>}
            {error && <div className="wb-wd-lf-error"><UiIcon name="alert-triangle" size={14} /><span>{error}</span></div>}
          </div>
        )}
        {newProjectOpen && renderNewProjectModal()}
        {newChapterOpen && renderNewChapterModal()}
      </div>
    )
  }

  // ── 主区 ────────────────────────────────────────────────
  function renderNewProjectModal() {
    return (
      <div className="wb-wd-lf-overlay" role="dialog" aria-modal="true" aria-label="新建专题" onClick={(e) => { if (e.target === e.currentTarget && !busy) setNewProjectOpen(false) }}>
        <div className="wb-wd-lf-modal">
          <div className="wb-wd-lf-modal-head">
            <strong>新建专题</strong>
            <button type="button" className="wb-wd-btn wb-wd-btn--icon" onClick={() => setNewProjectOpen(false)} aria-label="关闭"><UiIcon name="x" size={14} /></button>
          </div>
          <div className="wb-wd-lf-modal-body">
            <label className="wb-wd-lf-field">
              <span>专题名</span>
              <input
                value={npName}
                onChange={(e) => setNpName(e.target.value)}
                placeholder="如：联邦制比较研究"
                autoFocus
                onKeyDown={(e) => { if (e.key === 'Enter' && !(e.nativeEvent as any).isComposing) { e.preventDefault(); void submitNewProject() } }}
              />
            </label>
            <div className="wb-wd-lf-field">
              <span>写作类型</span>
              {renderKindPicker(npKind, setNpKind)}
            </div>
            <label className="wb-wd-lf-field">
              <span>核心问题（可选）</span>
              <input value={npQuestion} onChange={(e) => setNpQuestion(e.target.value)} placeholder="这个专题要回答什么问题？" />
            </label>
            <label className="wb-wd-lf-field">
              <span>目标字数（可选）</span>
              <input value={npGoal} onChange={(e) => setNpGoal(e.target.value)} placeholder="如 12000" inputMode="numeric" />
            </label>
          </div>
          <div className="wb-wd-lf-modal-foot">
            <button type="button" className="wb-wd-btn" onClick={() => setNewProjectOpen(false)} disabled={busy}>取消</button>
            <button type="button" className="wb-wd-btn wb-wd-btn--primary" onClick={() => void submitNewProject()} disabled={busy || !npName.trim()}>
              <span>创建专题</span>
            </button>
          </div>
        </div>
      </div>
    )
  }

  function renderNewChapterModal() {
    return (
      <div className="wb-wd-lf-overlay" role="dialog" aria-modal="true" aria-label="新建一篇" onClick={(e) => { if (e.target === e.currentTarget && !busy) setNewChapterOpen(false) }}>
        <div className="wb-wd-lf-modal">
          <div className="wb-wd-lf-modal-head">
            <strong>新建一篇</strong>
            <button type="button" className="wb-wd-btn wb-wd-btn--icon" onClick={() => setNewChapterOpen(false)} aria-label="关闭"><UiIcon name="x" size={14} /></button>
          </div>
          <div className="wb-wd-lf-modal-body">
            <label className="wb-wd-lf-field">
              <span>标题</span>
              <input
                value={ncTitle}
                onChange={(e) => setNcTitle(e.target.value)}
                placeholder="如：联邦制历史概况"
                autoFocus
                onKeyDown={(e) => { if (e.key === 'Enter' && !(e.nativeEvent as any).isComposing) { e.preventDefault(); void submitNewChapter() } }}
              />
            </label>
            <label className="wb-wd-lf-field">
              <span>作用（可选）</span>
              <input value={ncPurpose} onChange={(e) => setNcPurpose(e.target.value)} placeholder="这一篇在专题里承担什么？" />
            </label>
            <label className="wb-wd-lf-field">
              <span>目标字数（可选）</span>
              <input value={ncGoal} onChange={(e) => setNcGoal(e.target.value)} placeholder="如 3000" inputMode="numeric" />
            </label>
          </div>
          <div className="wb-wd-lf-modal-foot">
            <button type="button" className="wb-wd-btn" onClick={() => setNewChapterOpen(false)} disabled={busy}>取消</button>
            <button type="button" className="wb-wd-btn wb-wd-btn--primary" onClick={() => void submitNewChapter()} disabled={busy || !ncTitle.trim()}>
              <span>创建并打开</span>
            </button>
          </div>
        </div>
      </div>
    )
  }

  function renderCommitIdeaModal() {
    if (!pendingIdea || !project) return null
    const target = project.chapters[commitIndex]
    return (
      <div className="wb-wd-lf-overlay" role="dialog" aria-modal="true" aria-label="把想法归位到章节" onClick={(e) => { if (e.target === e.currentTarget && !busy) setPendingIdea(null) }}>
        <div className="wb-wd-lf-modal">
          <div className="wb-wd-lf-modal-head">
            <strong>归位想法</strong>
            <button type="button" className="wb-wd-btn wb-wd-btn--icon" onClick={() => setPendingIdea(null)} disabled={busy} aria-label="关闭"><UiIcon name="x" size={14} /></button>
          </div>
          <div className="wb-wd-lf-modal-body">
            <div className="wb-wd-lf-commit-idea">
              <span className="wb-wd-lf-commit-time">{pendingIdea.timeText}</span>
              <span>{pendingIdea.text}</span>
              {pendingIdea.sourceText && <span className="wb-wd-lf-commit-source">来源：{pendingIdea.sourceText}</span>}
            </div>
            <label className="wb-wd-lf-field">
              <span>归位到章节</span>
              <select value={commitIndex} onChange={(e) => setCommitIndex(Number(e.target.value))}>
                {chapterOptions.map((ch, idx) => (
                  <option key={`${ch.linkRaw}-${idx}`} value={idx} disabled={!ch.valid || !ch.fileExists}>
                    {ch.displayTitle}{ch.valid ? (ch.fileExists ? '' : '（正文缺失）') : '（无法解析）'}
                  </option>
                ))}
              </select>
            </label>
            {target && (
              <div className="wb-wd-lf-commit-preview">
                <div className="wb-wd-lf-commit-preview-label">将追加到《{target.displayTitle}》的「灵感与待写」</div>
                <pre>{`## 灵感与待写\n- ${pendingIdea.text}${pendingIdea.sourceText ? `（来源：${pendingIdea.sourceText}）` : ''}`}</pre>
              </div>
            )}
          </div>
          <div className="wb-wd-lf-modal-foot">
            <button type="button" className="wb-wd-btn" onClick={() => setPendingIdea(null)} disabled={busy}>取消</button>
            <button
              type="button"
              className="wb-wd-btn wb-wd-btn--primary"
              onClick={() => void confirmCommitIdea()}
              disabled={busy || !target || !target.valid || !target.fileExists}
            >
              <UiIcon name="check" size={14} />
              <span>确认归位</span>
            </button>
          </div>
        </div>
      </div>
    )
  }

  function renderDupModal() {
    if (!dupOpen) return null
    const report = dupReport
    const preview = (text: string): string => {
      const flat = text.replace(/\s+/g, ' ').trim()
      return flat.length > 96 ? flat.slice(0, 96) + '…' : flat
    }
    const jump = (path: string, line: number): void => {
      setDupOpen(false)
      onOpenFile(path, line)
    }
    return (
      <div className="wb-wd-lf-overlay" role="dialog" aria-modal="true" aria-label="跨章重复体检" onClick={(e) => { if (e.target === e.currentTarget) setDupOpen(false) }}>
        <div className="wb-wd-lf-modal wb-wd-lf-modal--wide">
          <div className="wb-wd-lf-modal-head">
            <strong>跨章重复体检</strong>
            <span className="wb-wd-lf-dup-scope">
              {dupBusy
                ? '正在扫描…'
                : report
                  ? <>扫了 <span className="wb-num">{report.chapters}</span> 章 · <span className="wb-num">{report.paragraphs}</span> 段</>
                  : ''}
            </span>
            <button type="button" className="wb-wd-btn wb-wd-btn--icon" onClick={() => setDupOpen(false)} aria-label="关闭"><UiIcon name="x" size={14} /></button>
          </div>
          <div className="wb-wd-lf-modal-body wb-wd-lf-dup-body">
            {dupBusy && (
              <div className="wb-wd-lf-dup-empty"><UiIcon name="refresh-cw" size={16} /><span>正在读取章节正文并比对…</span></div>
            )}
            {!dupBusy && report && report.pairs.length === 0 && (
              <div className="wb-wd-lf-dup-empty">
                <UiIcon name="check-circle-2" size={18} />
                <strong>没有发现跨章重复段落</strong>
                <span>只比 40 字以上的正文段落，比对前会自动剥掉 [[链接]]、嵌入、脚注与角标；列表、引用块、摘录与资料不计入，避免把「引用同一段资料」误报成重复。</span>
              </div>
            )}
            {!dupBusy && report && report.pairs.length > 0 && (
              <ul className="wb-wd-lf-dup-list">
                {report.pairs.map((p, i) => (
                  <li key={`${p.a.path}:${p.a.line}:${p.b.path}:${p.b.line}:${i}`} className="wb-wd-lf-dup-item">
                    <div className="wb-wd-lf-dup-item-head">
                      <span className="wb-wd-lf-dup-kind" data-kind={p.kind}>
                        {p.kind === 'exact' ? '完全相同' : `相似 ${Math.round(p.score * 100)}%`}
                      </span>
                      <button type="button" className="wb-wd-lf-dup-where" onClick={() => jump(p.a.path, p.a.line)} title={p.a.text}>
                        <UiIcon name="file-text" size={12} />
                        <span>{p.a.chapter} · 第 {p.a.line} 行</span>
                      </button>
                      <span className="wb-wd-lf-dup-vs">↔</span>
                      <button type="button" className="wb-wd-lf-dup-where" onClick={() => jump(p.b.path, p.b.line)} title={p.b.text}>
                        <UiIcon name="file-text" size={12} />
                        <span>{p.b.chapter} · 第 {p.b.line} 行</span>
                      </button>
                    </div>
                    <div className="wb-wd-lf-dup-preview">{preview(p.a.text)}</div>
                  </li>
                ))}
              </ul>
            )}
            {!dupBusy && report && report.pairs.length > 0 && (
              <div className="wb-wd-lf-dup-more">同一段资料不必在两章各抄一遍：保留一处原文，另一处用自己的话概述，并用「脚注引用 / 自然引用 / 嵌入引用」挂到句尾，正文就不会被查重命中。</div>
            )}
            {!dupBusy && report && report.pairs.length >= 40 && (
              <div className="wb-wd-lf-dup-more">只列相似度最高的 40 处；先改前面的，往下重扫会自然变少。</div>
            )}
          </div>
          <div className="wb-wd-lf-modal-foot">
            <button type="button" className="wb-wd-btn" onClick={() => setDupOpen(false)}>关闭</button>
            <button type="button" className="wb-wd-btn wb-wd-btn--primary" onClick={() => void openDupCheck()} disabled={dupBusy}>
              <UiIcon name="refresh-cw" size={14} /><span>重新扫描</span>
            </button>
          </div>
        </div>
      </div>
    )
  }

  const hasProject = !!project

  return (
    <div ref={rootRef} className="wb-wd-lf" data-surface={surface} data-layout={layout} data-mid-tab={midTab}>
      {!initialized ? (
        <div className="wb-wd-lf-empty"><div className="wb-wd-lf-empty-card"><UiIcon name="refresh-cw" size={18} /><span>正在读取长文作品…</span></div></div>
      ) : !hasProject ? (
        renderEmptyWorkspace()
      ) : (
        <>
          <header className="wb-wd-lf-head">
            <div className="wb-wd-lf-head-row">
              <div className="wb-wd-lf-project-block">
                <UiIcon name="book-open" size={16} />
                <select
                  className="wb-wd-lf-project-select"
                  value={activeFolder}
                  onChange={(e) => setActiveFolder(e.target.value)}
                  aria-label="切换作品"
                >
                  {projects.map((p) => <option key={p.folderPath} value={p.folderPath}>{p.name}</option>)}
                </select>
                <select
                  className="wb-wd-lf-status-select"
                  data-status={project.parsed.frontmatter.status}
                  value={project.parsed.frontmatter.status}
                  onChange={(e) => void changeProjectStatus(e.target.value)}
                  aria-label="作品状态"
                >
                  {(PROJECT_STATUSES.includes(project.parsed.frontmatter.status) ? PROJECT_STATUSES : [project.parsed.frontmatter.status, ...PROJECT_STATUSES]).map((s) => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </select>
              </div>
              <div className="wb-wd-lf-head-actions">
                <button type="button" className="wb-wd-btn" onClick={() => { setNpName(''); setNpQuestion(''); setNpGoal(''); setNpKind('fiction'); setNewProjectOpen(true) }}>
                  <UiIcon name="plus" size={14} /><span>新建作品</span>
                </button>
                <button type="button" className="wb-wd-btn" onClick={() => { setNcTitle(''); setNcPurpose(''); setNcGoal(''); setNewChapterOpen(true) }}>
                  <UiIcon name="plus" size={14} /><span>新建章节</span>
                </button>
                <button type="button" className="wb-wd-btn wb-wd-btn--ghost" onClick={() => void openDupCheck()} title="扫描这部作品里是否有两章说了同一段话">
                  <UiIcon name="copy" size={14} /><span>查重</span>
                </button>
                <button type="button" className="wb-wd-btn wb-wd-btn--primary" onClick={continueWriting}>
                  <span>继续写</span>
                  <UiIcon name="arrow-up-right" size={14} />
                </button>
              </div>
            </div>
            <div className="wb-wd-lf-progress-row">
              <div className="wb-wd-lf-progress-block">
                {progress.target ? (
                  <div className="wb-wd-lf-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress.pct} aria-label="作品字数进度">
                    <div className="wb-wd-lf-bar-fill" style={{ width: `${progress.pct}%` }} />
                  </div>
                ) : null}
                <span className="wb-wd-lf-progress-text">{progress.text}{progress.target ? ` · ${progress.pct}%` : ''}</span>
              </div>
              <div className="wb-wd-lf-nextstep" title={nextStepSummary || '还没有下一步'}>
                <UiIcon name="target" size={14} />
                <span className="wb-wd-lf-nextstep-label">下一步</span>
                <span className="wb-wd-lf-nextstep-text">{nextStepSummary || '还没有，先在章节工作单里写一条'}</span>
              </div>
              <div className="wb-wd-lf-branch" data-active={branches.activeId ? 'true' : 'false'}>
                <UiIcon name="layers" size={14} />
                <select
                  className="wb-wd-lf-branch-select"
                  value={branches.activeId ?? ''}
                  disabled={branches.busy}
                  onChange={(e) => {
                    const v = e.target.value
                    void (async () => {
                      if (galleyRef.current) {
                        const ok = await galleyRef.current.flush()
                        if (!ok) return
                      }
                      await branches.switchTo(v || null)
                    })()
                  }}
                  aria-label="切换工作分支"
                  title="切换工作分支：正稿始终安全，切走前自动保存当前工作态"
                >
                  <option value="">正稿</option>
                  {branches.grouped.active.length > 0 && (
                    <optgroup label="进行中">
                      {branches.grouped.active.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                    </optgroup>
                  )}
                  {branches.grouped.adopted.length > 0 && (
                    <optgroup label="已采用">
                      {branches.grouped.adopted.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                    </optgroup>
                  )}
                  {branches.grouped.archived.length > 0 && (
                    <optgroup label="已归档">
                      {branches.grouped.archived.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                    </optgroup>
                  )}
                  {branchShowWaste && branches.grouped.waste.length > 0 && (
                    <optgroup label="废案">
                      {branches.grouped.waste.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                    </optgroup>
                  )}
                </select>
                {branches.grouped.waste.length > 0 && (
                  <button type="button" className="wb-wd-btn wb-wd-btn--ghost" onClick={() => setBranchShowWaste((v) => !v)} aria-expanded={branchShowWaste} title="选择器里是否显示废案">
                    {branchShowWaste ? '收起废案' : `废案 ${branches.grouped.waste.length}`}
                  </button>
                )}
                <button type="button" className="wb-wd-btn wb-wd-btn--ghost" onClick={() => setBranchPanelOpen(true)}>
                  <span>分支管理</span>{branches.records.length > 0 ? <span className="wb-num">{branches.records.length}</span> : null}
                </button>
              </div>
              <button
                type="button"
                className="wb-wd-btn wb-wd-btn--ghost wb-wd-lf-viewtoggle"
                data-active={deskView === 'board'}
                onClick={() => toggleDeskView(deskView === 'board' ? 'flow' : 'board')}
                title={deskView === 'board' ? '回到五层写作流程' : '打开专题看板：篇目 / 线索 / 任务与目标'}
              >
                <UiIcon name={deskView === 'board' ? 'pen-line' : 'book-open'} size={14} />
                <span>{deskView === 'board' ? '写作流程' : '专题看板'}</span>
              </button>
              <button
                type="button"
                className="wb-wd-btn wb-wd-btn--ghost"
                onClick={() => setOutlineOpen((v) => !v)}
                aria-expanded={outlineOpen}
              >
                <UiIcon name="list" size={14} />
                <span>写作纲领</span>
              </button>
            </div>
          </header>

          {shelvedDays != null && !reviveDismissed && (
            <div className="wb-wd-lf-revive" data-stale={shelvedDays >= 14 ? 'long' : 'short'}>
              <UiIcon name="sprout" size={16} />
              <div className="wb-wd-lf-revive-main">
                <div className="wb-wd-lf-revive-title">
                  《{project.name}》已搁置 <span className="wb-num">{shelvedDays}</span> 天
                </div>
                <div className="wb-wd-lf-revive-sub">
                  {selectedChapter ? `上次停在《${selectedChapter.displayTitle}》` : '还没选章节'}
                  {nextStepSummary ? ` · ${nextStepSummary}` : ''}
                </div>
              </div>
              <button type="button" className="wb-wd-btn wb-wd-btn--primary" onClick={() => void reviveProject()}>
                <span>复活，接着写</span>
                <UiIcon name="arrow-up-right" size={14} />
              </button>
              <button type="button" className="wb-wd-btn wb-wd-btn--ghost" onClick={() => setReviveDismissed(true)}>
                继续搁置
              </button>
            </div>
          )}

          {message && (
            <div className="wb-wd-lf-banner" data-tone="ok">
              <UiIcon name="check-circle-2" size={14} />
              <span>{message}</span>
              <button type="button" className="wb-wd-btn wb-wd-btn--icon" onClick={() => setMessage('')} aria-label="关闭提示"><UiIcon name="x" size={12} /></button>
            </div>
          )}
          {error && (
            <div className="wb-wd-lf-banner" data-tone="error">
              <UiIcon name="alert-triangle" size={14} />
              <span>{error}</span>
              <button type="button" className="wb-wd-btn wb-wd-btn--icon" onClick={() => setError('')} aria-label="关闭错误提示"><UiIcon name="x" size={12} /></button>
            </div>
          )}

          {outlineOpen && (
            <section className="wb-wd-lf-outline">
              <div className="wb-wd-lf-outline-head">
                <span><UiIcon name="list" size={14} /> 写作纲领</span>
                <span className="wb-wd-lf-outline-hint">失焦即存</span>
              </div>
              <div className="wb-wd-lf-outline-grid">
                {OUTLINE_KEYS.map((key) => {
                  const value = project.parsed.outlineFields[key] ?? ''
                  const editing = outlineDraft?.key === key
                  return (
                    <label key={key} className="wb-wd-lf-field">
                      <span>{key}</span>
                      <input
                        value={editing ? outlineDraft.value : value}
                        onFocus={() => setOutlineDraft({ key, value })}
                        onChange={(e) => setOutlineDraft({ key, value: e.target.value })}
                        onBlur={() => { void saveOutlineField(key, outlineDraft?.value ?? '') }}
                        onKeyDown={(e) => { if (e.key === 'Enter' && !(e.nativeEvent as any).isComposing) (e.target as HTMLInputElement).blur() }}
                        placeholder={key === '核心问题' ? '这部作品要回答的核心问题' : ''}
                      />
                    </label>
                  )
                })}
              </div>
            </section>
          )}

          {deskView === 'board' ? (
            <ResearchBoard
              project={project}
              selectedIndex={selectedIndex}
              chapterBodies={chapterBodies}
              onOpenChapter={(idx, target) => {
                selectChapter(idx)
                toggleDeskView('flow')
                setActiveStage(target === 'write' ? 'write' : 'structure')
                if (target === 'sheet' && layout === 'mid') setMidTab('sheet')
              }}
              onNewChapter={() => { setNcTitle(''); setNcPurpose(''); setNcGoal(''); setNewChapterOpen(true) }}
              onOpenFile={(path) => onOpenFile(path, 1)}
            />
          ) : (
          <>
          <WritingStageBar
            stage={activeStage}
            onChange={(next) => { void switchStage(next) }}
            counts={stageCounts}
          />

          {activeStage === 'write' ? (
            <GalleyView
              key={project.folderPath}
              ref={galleyRef}
              app={app}
              plugin={plugin}
              project={project}
              selectedIndex={selectedIndex}
              layout={layout}
              history={writingHistory}
              onSelectChapter={(idx) => selectChapter(idx)}
              onOpenFile={onOpenFile}
              onExit={() => { setActiveStage('structure') }}
              onSaved={handleGalleySaved}
            />
          ) : activeStage === 'material' ? (
            <MaterialStage
              chapter={selectedChapter}
              view={materialView}
              supportDocs={project.supportDocs}
              ideas={project.ideas}
              query={materialQuery}
              onQueryChange={setMaterialQuery}
              busy={busy}
              onInsertRef={(raw, mode) => void insertRefRaw(raw, mode)}
              onAddPlanned={(raw) => void addPlanned(raw)}
              onRemovePlanned={(raw) => void removePlanned(raw)}
              onInsertSupport={(title) => void insertSupport(title)}
              onSendIdea={(idea) => void sendIdeaToEditor(idea)}
              onGoStructure={() => setActiveStage('structure')}
            />
          ) : activeStage === 'question' ? (
            <QuestionStage
              chapter={selectedChapter}
              chapterTitle={selectedChapter?.displayTitle ?? ''}
              chapterQuestion={selectedChapter?.question ?? ''}
              rows={questionRows}
              filtered={filteredQuestions}
              chapterQuestions={chapterQuestions}
              filter={questionFilter}
              onFilterChange={setQuestionFilter}
              query={questionQuery}
              onQueryChange={setQuestionQuery}
              candidateBlocks={blockList}
              busy={busy}
              onMarkQuestion={(id) => void markBlockAsQuestion(id)}
              onSendBest={(row) => void sendBestAnswer(row)}
              onGoWrite={() => { setActiveStage('write'); if (layout === 'mid') setMidTab('sheet') }}
              onEditInSheet={() => { setActiveStage('structure'); if (layout === 'mid') setMidTab('sheet') }}
            />
          ) : activeStage === 'deliver' ? (
            <>
            <DeliverStage
              report={deliverReport}
              chapter={selectedChapter}
              chapterTitle={selectedChapter?.displayTitle ?? ''}
              branchLabel={branches.activeId ? (branches.records.find((r) => r.id === branches.activeId)?.name || '分支') : '正稿'}
              historyAvailable={historyAvailable}
              versions={versions}
              historyLoading={historyLoading}
              milestoneLabel={milestoneLabel}
              onMilestoneLabel={setMilestoneLabel}
              onMilestone={() => void recordMilestone()}
              onOpenHistory={() => { if (writingHistory && historyPath) writingHistory.openHistoryModal(historyPath) }}
              onRefreshHistory={() => void loadVersions()}
              onLocateIssue={locateIssue}
              onManageBranches={() => setBranchPanelOpen(true)}
              onOpenTimeline={() => setTimelineOpen(true)}
              onOpenExport={() => setExportOpen(true)}
              onSealProject={() => void sealProject()}
              sealing={sealing}
              busy={busy}
            />
            {timelineOpen && (
              <TimelinePanel
                app={app}
                writingHistory={writingHistory}
                chapters={(project?.chapters ?? []).map((ch) => ({
                  index: ch.index,
                  title: ch.displayTitle || ch.linkTarget,
                  path: ch.filePath ?? '',
                  exists: ch.fileExists,
                }))}
                onClose={() => setTimelineOpen(false)}
                onRestored={(idx) => { void reloadProject(activeFolder, idx); void loadVersions() }}
              />
            )}
            {exportOpen && (
              <ExportPanel
                app={app}
                projectFolder={activeFolder}
                projectName={project?.name || (activeFolder.split('/').pop() ?? '未命名作品')}
                chapters={(project?.chapters ?? []).map((ch) => ({
                  index: ch.index,
                  title: ch.displayTitle || ch.linkTarget,
                  path: ch.filePath ?? '',
                  exists: ch.fileExists,
                }))}
                currentIndex={selectedIndex}
                warnings={deliverReport.issues}
                onClose={() => setExportOpen(false)}
                onOpenFile={(path) => onOpenFile(path, 1)}
                resolveCitation={(id) => {
                  const b = blockById.get(id)
                  return b ? { content: b.content, title: b.title, fileName: b.fileName, filePath: b.filePath } : null
                }}
              />
            )}
            </>
          ) : (
          <>
          {layout === 'mid' && (
            <div className="wb-wd-lf-subtabs" role="tablist" aria-label="右区视图">
              <button type="button" role="tab" aria-selected={midTab === 'sheet'} data-active={midTab === 'sheet'} onClick={() => setMidTab('sheet')}>当前章节</button>
              <button type="button" role="tab" aria-selected={midTab === 'side'} data-active={midTab === 'side'} onClick={() => setMidTab('side')}>想法与资料</button>
            </div>
          )}

          <div className="wb-wd-lf-body">
            <aside className="wb-wd-lf-chapters" aria-label="章节列表">
              <div className="wb-wd-lf-pane-head">
                <span>章节</span>
                <span className="wb-wd-lf-pane-meta"><span className="wb-count">{project.chapters.length}</span> 章</span>
                <button type="button" className="wb-wd-btn wb-wd-btn--icon" onClick={() => { setNcTitle(''); setNcPurpose(''); setNcGoal(''); setNewChapterOpen(true) }} title="新建章节" aria-label="新建章节">
                  <UiIcon name="plus" size={14} />
                </button>
              </div>
              <div className="wb-wd-lf-chapter-list">
                {project.chapters.length === 0 && (
                  <div className="wb-wd-lf-chapter-empty">
                    <span>还没有章节</span>
                    <button type="button" className="wb-wd-btn wb-wd-btn--primary" onClick={() => { setNcTitle(''); setNcPurpose(''); setNcGoal(''); setNewChapterOpen(true) }}>
                      <UiIcon name="plus" size={14} /><span>新建第一章</span>
                    </button>
                  </div>
                )}
                {project.chapters.map((ch, idx) => {
                  const sib = chapterSiblings(idx)
                  const gap = chapterRefGaps.get(idx)
                  const qMark = chapterQuestionMarks.get(idx)
                  const dropPos = dragOver?.idx === idx ? dragOver.pos : undefined
                  const subEnd = chapterSubtreeEnd(idx)
                  const height = Math.max(0, ...project.chapters.slice(idx, subEnd).map((c) => c.depth)) - ch.depth
                  const canDowngrade = ch.depth < 2 && sib.prev !== null && ch.depth + 1 + height <= 2
                  const openHistoryFor = (): void => {
                    const path = ch.filePath || ''
                    if (ch.fileExists && path && writingHistory && historyAvailable) {
                      writingHistory.openHistoryModal(path)
                    } else {
                      setError('这一章还没有正文文件，或版本历史后端尚未就绪')
                    }
                  }
                  return (
                  <div
                    key={`${ch.linkRaw}-${idx}`}
                    className="wb-wd-lf-chapter"
                    data-active={idx === selectedIndex}
                    data-depth={ch.depth}
                    data-dragging={draggingIdx === idx}
                    data-drop={dropPos}
                    draggable={ch.valid}
                    role="button"
                    tabIndex={0}
                    onClick={() => { setChapterMenuIndex(null); selectChapter(idx) }}
                    onDoubleClick={() => openChapterFile(ch)}
                    onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); selectChapter(idx) } }}
                    onDragStart={(e) => {
                      dragIndexRef.current = idx
                      setDraggingIdx(idx)
                      setChapterMenuIndex(null)
                      try { e.dataTransfer.setData('text/plain', String(idx)); e.dataTransfer.effectAllowed = 'move' } catch { /* 忽略 */ }
                    }}
                    onDragEnd={() => { dragIndexRef.current = null; setDraggingIdx(null); setDragOver(null) }}
                    onDragOver={(e) => {
                      if (dragIndexRef.current === null) return
                      e.preventDefault()
                      const rect = e.currentTarget.getBoundingClientRect()
                      const y = e.clientY - rect.top
                      const pos: 'before' | 'after' | 'child' = y < rect.height * 0.28 ? 'before' : y > rect.height * 0.72 ? 'after' : 'child'
                      if (dragOver?.idx !== idx || dragOver?.pos !== pos) setDragOver({ idx, pos })
                    }}
                    onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragOver((prev) => (prev?.idx === idx ? null : prev)) }}
                    onDrop={(e) => {
                      e.preventDefault()
                      const from = dragIndexRef.current ?? Number(e.dataTransfer.getData('text/plain'))
                      const pos: 'before' | 'after' | 'child' = dragOver?.idx === idx ? dragOver.pos : 'after'
                      dragIndexRef.current = null
                      setDraggingIdx(null)
                      setDragOver(null)
                      if (Number.isInteger(from) && from !== idx) handleChapterDrop(from, idx, pos)
                    }}
                  >
                    <div className="wb-wd-lf-chapter-head">
                      <span className="wb-wd-lf-chapter-title" title={ch.displayTitle}>{ch.displayTitle || '未命名章节'}</span>
                      <span className="wb-wd-lf-statuspill" data-status={ch.valid ? ch.status : 'invalid'}>{ch.valid ? ch.status : '无法解析'}</span>
                    </div>
                    <div className="wb-wd-lf-chapter-meta">
                      {!ch.valid ? '索引行结构不合法' : !ch.fileExists ? '正文文件缺失' : (
                        <>
                          <span className="wb-words">{fmtWordCount(ch.words)} 字</span>
                          {ch.targetWords ? <span className="wb-wd-lf-meta-sep"> / {fmtWordCount(ch.targetWords)}</span> : null}
                        </>
                      )}
                      {gap ? (
                        <button
                          type="button"
                          className="wb-wd-lf-chapter-gap"
                          title={`计划 ${gap.planned} 条引用，其中 ${gap.unlanded} 条还没落进正文；点击去素材层看缺口`}
                          onClick={(e) => { e.stopPropagation(); setChapterMenuIndex(null); selectChapter(idx); setActiveStage('material'); setError(''); setMessage('') }}
                        >
                          计划 {gap.planned} · 待落 {gap.unlanded}
                        </button>
                      ) : null}
                      {qMark ? (
                        <span className="wb-wd-lf-chapter-q" title={`本章问题：${qMark}`} aria-label={`本章问题：${qMark}`}>
                          <UiIcon name="help-circle" size={12} />
                        </span>
                      ) : null}
                    </div>
                    {ch.purpose && purposeOpen[idx] && <div className="wb-wd-lf-chapter-purpose">{ch.purpose}</div>}
                    <div className="wb-wd-lf-chapter-actions">
                      {ch.purpose && (
                        <button
                          type="button"
                          className="wb-wd-btn wb-wd-btn--icon"
                          title={purposeOpen[idx] ? '收起这一章的作用' : '这一章的作用'}
                          aria-label={purposeOpen[idx] ? '收起这一章的作用' : '这一章的作用'}
                          aria-expanded={!!purposeOpen[idx]}
                          data-open={!!purposeOpen[idx]}
                          onClick={(e) => { e.stopPropagation(); setPurposeOpen((p) => ({ ...p, [idx]: !p[idx] })) }}
                        >
                          <UiIcon name="eye" size={14} />
                        </button>
                      )}
                      <button
                        type="button"
                        className="wb-wd-btn wb-wd-btn--icon"
                        title="更多操作：上移 / 下移 / 升级 / 降级 / 看历史 / 另写一版"
                        aria-label="章节更多操作"
                        aria-haspopup="menu"
                        aria-expanded={chapterMenuIndex === idx}
                        onClick={(e) => { e.stopPropagation(); setChapterMenuIndex((cur) => (cur === idx ? null : idx)) }}
                      >
                        <UiIcon name="more-horizontal" size={14} />
                      </button>
                      <button type="button" className="wb-wd-btn wb-wd-btn--ghost wb-wd-lf-chapter-open" onClick={(e) => { e.stopPropagation(); openChapterFile(ch) }} disabled={!ch.fileExists}>
                        <UiIcon name="arrow-up-right" size={14} />
                        <span>正文</span>
                      </button>
                    </div>
                    {chapterMenuIndex === idx && (
                      <>
                        <div className="wb-wd-lf-menu-mask" onClick={(e) => { e.stopPropagation(); setChapterMenuIndex(null) }} />
                        <div className="wb-wd-lf-chapter-menu" role="menu" aria-label="章节移动与版本" onClick={(e) => e.stopPropagation()}>
                          <button type="button" role="menuitem" className="wb-wd-lf-menuitem" disabled={sib.prev === null || busy} onClick={() => { setChapterMenuIndex(null); if (sib.prev !== null) void moveChapter(idx, sib.prev, ch.depth, '已上移') }}>
                            <UiIcon name="chevron-up" size={13} /><span>上移</span>
                          </button>
                          <button type="button" role="menuitem" className="wb-wd-lf-menuitem" disabled={sib.next === null || busy} onClick={() => {
                            setChapterMenuIndex(null)
                            if (sib.next === null) return
                            const sourceSize = chapterSubtreeEnd(idx) - idx
                            const insert = chapterSubtreeEnd(sib.next) - sourceSize
                            void moveChapter(idx, insert, ch.depth, '已下移')
                          }}>
                            <UiIcon name="chevron-down" size={13} /><span>下移</span>
                          </button>
                          <div className="wb-wd-lf-menusep" />
                          <button type="button" role="menuitem" className="wb-wd-lf-menuitem" disabled={ch.depth === 0 || busy} onClick={() => { setChapterMenuIndex(null); void changeChapterDepth(idx, ch.depth - 1) }}>
                            <UiIcon name="arrow-up" size={13} /><span>升级</span>
                          </button>
                          <button type="button" role="menuitem" className="wb-wd-lf-menuitem" disabled={!canDowngrade || busy} onClick={() => { setChapterMenuIndex(null); void changeChapterDepth(idx, ch.depth + 1) }}>
                            <UiIcon name="arrow-down" size={13} /><span>降级为子章</span>
                          </button>
                          <div className="wb-wd-lf-menusep" />
                          <button type="button" role="menuitem" className="wb-wd-lf-menuitem" onClick={() => { setChapterMenuIndex(null); openHistoryFor() }}>
                            <UiIcon name="history" size={13} /><span>看历史</span>
                          </button>
                          <button type="button" role="menuitem" className="wb-wd-lf-menuitem" disabled={!ch.valid} onClick={() => { setChapterMenuIndex(null); selectChapter(idx); setBranchPanelOpen(true) }}>
                            <UiIcon name="file-pen" size={13} /><span>另写一版</span>
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                  )
                })}
                {project.chapters.length > 0 && (
                  <div
                    className="wb-wd-lf-chapters-end"
                    data-active={dragOver?.idx === -1}
                    onDragOver={(e) => {
                      if (dragIndexRef.current === null) return
                      e.preventDefault()
                      if (dragOver?.idx !== -1) setDragOver({ idx: -1, pos: 'after' })
                    }}
                    onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragOver((prev) => (prev?.idx === -1 ? null : prev)) }}
                    onDrop={(e) => {
                      e.preventDefault()
                      const from = dragIndexRef.current ?? Number(e.dataTransfer.getData('text/plain'))
                      dragIndexRef.current = null
                      setDraggingIdx(null)
                      setDragOver(null)
                      if (!Number.isInteger(from)) return
                      const arr = project.chapters
                      const srcEnd = chapterSubtreeEnd(from)
                      const rest = arr.length - (srcEnd - from)
                      void moveChapter(from, rest, 0, '已移到顶层末尾')
                    }}
                  >
                    {draggingIdx !== null ? '拖到这里：移到顶层末尾' : ''}
                  </div>
                )}
              </div>
            </aside>

            <main className="wb-wd-lf-sheet" aria-label="当前章节工作单">
              {!selectedChapter ? (
                <div className="wb-wd-lf-sheet-empty">
                  <div className="wb-wd-lf-empty-icon"><UiIcon name="file-text" size={22} /></div>
                  <div className="wb-wd-lf-empty-title">这一部作品还没有章节</div>
                  <div className="wb-wd-lf-empty-desc">章节是独立文件，正文保持纯内容；作用、要点、卡点与下一步记在作品索引里。</div>
                  <button type="button" className="wb-wd-btn wb-wd-btn--primary" onClick={() => { setNcTitle(''); setNcPurpose(''); setNcGoal(''); setNewChapterOpen(true) }}>
                    <UiIcon name="plus" size={14} /><span>新建第一章</span>
                  </button>
                </div>
              ) : (
                <>
                  <div className="wb-wd-lf-sheet-head">
                    <div className="wb-wd-lf-sheet-title-block">
                      <h3>{selectedChapter.displayTitle || '未命名章节'}</h3>
                      <div className="wb-wd-lf-sheet-meta">
                        <span>第 {selectedIndex + 1} / {project.chapters.length} 章</span>
                        <span>·</span>
                        <span>{fmtWordCount(selectedChapter.words)} 字{selectedTarget ? ` / ${fmtWordCount(selectedTarget)}` : ''}</span>
                      </div>
                    </div>
                    <div className="wb-wd-lf-sheet-actions">
                      <div className="wb-wd-lf-statusgroup" role="group" aria-label="章节状态">
                        {CHAPTER_STATUS_LIST.map((s) => (
                          <button
                            key={s}
                            type="button"
                            data-active={selectedChapter.valid && selectedChapter.status === s}
                            disabled={!editable || busy}
                            onClick={() => changeChapterStatus(s)}
                          >{s}</button>
                        ))}
                      </div>
                      <button
                        type="button"
                        className="wb-wd-btn wb-wd-btn--primary"
                        onClick={() => { setActiveStage('write'); setError(''); setMessage('') }}
                        disabled={!project.chapters.some((c) => c.fileExists)}
                        title="进入连续写（Galley）：当前章及其子节排成一条文档流"
                      >
                        <UiIcon name="pen-line" size={14} />
                        <span>{selectedChapter.words > 0 ? '继续写' : '开始写'}</span>
                      </button>
                    </div>
                  </div>

                  {!selectedChapter.valid && (
                    <div className="wb-wd-lf-warn">
                      <UiIcon name="alert-triangle" size={14} />
                      <span>这一章的索引行无法解析（头行需是「- [[章节名]]｜状态｜目标字数｜作用：…」），已禁止写回，避免破坏索引。</span>
                      <button type="button" className="wb-wd-btn wb-wd-btn--ghost" onClick={openProjectIndex}>打开索引</button>
                    </div>
                  )}
                  {selectedChapter.valid && !selectedChapter.fileExists && (
                    <div className="wb-wd-lf-warn">
                      <UiIcon name="alert-triangle" size={14} />
                      <span>找不到章节正文「{selectedChapter.linkTarget}.md」，这一章不可写回；可在作品文件夹里补回文件，或打开索引修正链接。</span>
                      <button type="button" className="wb-wd-btn wb-wd-btn--ghost" onClick={openProjectIndex}>打开索引</button>
                    </div>
                  )}

                  {guideItems.length > 0 ? (
                    <section className="wb-wd-lf-guide" aria-label="写作纲领提醒">
                      <div className="wb-wd-lf-guide-head">
                        <UiIcon name="target" size={13} />
                        <span>写前提醒</span>
                        <button type="button" className="wb-wd-btn wb-wd-btn--ghost" onClick={() => setOutlineOpen(true)}>改纲领</button>
                      </div>
                      <dl className="wb-wd-lf-guide-list">
                        {guideItems.map((it) => (
                          <div key={it.key} className="wb-wd-lf-guide-item">
                            <dt>{it.key}</dt>
                            <dd>{it.value}</dd>
                          </div>
                        ))}
                      </dl>
                    </section>
                  ) : (
                    <button type="button" className="wb-wd-lf-guide-empty" onClick={() => setOutlineOpen(true)}>
                      <UiIcon name="target" size={13} />
                      <span>写作纲领还没填核心问题与中心主张——先写下这两条，写的时候会一直放在这里提醒你</span>
                    </button>
                  )}

                  <div className="wb-wd-lf-fields" data-disabled={!editable}>
                    <label className="wb-wd-lf-field wb-wd-lf-field--wide">
                      <span>作用</span>
                      <input
                        value={drafts.purpose}
                        disabled={!editable}
                        onChange={(e) => setDrafts((d) => ({ ...d, purpose: e.target.value }))}
                        onBlur={commitDraftOnBlur}
                        onKeyDown={(e) => { if (e.key === 'Enter' && !(e.nativeEvent as any).isComposing) (e.target as HTMLInputElement).blur() }}
                        placeholder="这一章在整部作品里承担什么？"
                      />
                    </label>
                    <label className="wb-wd-lf-field wb-wd-lf-field--wide">
                      <span>本章问题</span>
                      <input
                        value={drafts.question}
                        disabled={!editable}
                        onChange={(e) => setDrafts((d) => ({ ...d, question: e.target.value }))}
                        onBlur={commitDraftOnBlur}
                        onKeyDown={(e) => { if (e.key === 'Enter' && !(e.nativeEvent as any).isComposing) (e.target as HTMLInputElement).blur() }}
                        placeholder="这一章要回答的问题，或问题块链接 [[笔记#^id]]"
                      />
                    </label>
                    <label className="wb-wd-lf-field wb-wd-lf-field--wide">
                      <span>要点（每行一条，最多 3 条）</span>
                      <textarea
                        value={drafts.pointsText}
                        disabled={!editable}
                        rows={3}
                        onChange={(e) => setDrafts((d) => ({ ...d, pointsText: e.target.value }))}
                        onBlur={commitDraftOnBlur}
                        placeholder={'起源与类型学\n关键转折\n比较维度'}
                      />
                    </label>
                    <div className="wb-wd-lf-field-row">
                      <label className="wb-wd-lf-field">
                        <span>目标字数</span>
                        <input
                          value={drafts.targetText}
                          disabled={!editable}
                          onChange={(e) => setDrafts((d) => ({ ...d, targetText: e.target.value }))}
                          onBlur={commitDraftOnBlur}
                          onKeyDown={(e) => { if (e.key === 'Enter' && !(e.nativeEvent as any).isComposing) (e.target as HTMLInputElement).blur() }}
                          placeholder="如 3000"
                          inputMode="numeric"
                        />
                      </label>
                      <label className="wb-wd-lf-field">
                        <span>卡点</span>
                        <input
                          value={drafts.blocker}
                          disabled={!editable}
                          onChange={(e) => setDrafts((d) => ({ ...d, blocker: e.target.value }))}
                          onBlur={commitDraftOnBlur}
                          onKeyDown={(e) => { if (e.key === 'Enter' && !(e.nativeEvent as any).isComposing) (e.target as HTMLInputElement).blur() }}
                          placeholder="现在卡在哪里？"
                        />
                      </label>
                    </div>
                    <label className="wb-wd-lf-field wb-wd-lf-field--wide">
                      <span>下一步</span>
                      <input
                        value={drafts.nextStep}
                        disabled={!editable}
                        onChange={(e) => setDrafts((d) => ({ ...d, nextStep: e.target.value }))}
                        onBlur={commitDraftOnBlur}
                        onKeyDown={(e) => { if (e.key === 'Enter' && !(e.nativeEvent as any).isComposing) (e.target as HTMLInputElement).blur() }}
                        placeholder="下一步写什么？越具体越好"
                      />
                    </label>
                  </div>

                  {chapterQuestions.length > 0 && (
                    <div className="wb-wd-lf-q-sheet">
                      <UiIcon name="help-circle" size={13} />
                      <div className="wb-wd-lf-q-sheet-list">
                        {chapterQuestions.slice(0, 2).map((r) => (
                          <div key={r.id} className="wb-wd-lf-q-sheet-row">
                            <span className="wb-wd-lf-q-sheet-title">{r.title}</span>
                            {r.best ? <span className="wb-wd-lf-q-sheet-best">最佳：{r.best.text}</span> : null}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  <section className="wb-wd-lf-sheet-refs">
                    <div className="wb-wd-lf-sheet-refs-head">
                      <span><UiIcon name="archive" size={13} /> 本章素材</span>
                      <span className="wb-wd-lf-pane-meta">
                        计划 {materialView.counts.planned} · 已落地 {materialView.counts.landed} · 已失效 {materialView.counts.invalid}
                      </span>
                      <button type="button" className="wb-wd-btn wb-wd-btn--ghost" onClick={() => setActiveStage('material')}>
                        <UiIcon name="arrow-up-right" size={12} /><span>配素材</span>
                      </button>
                    </div>
                    {materialView.counts.planned > 0 && (
                      <div className="wb-wd-lf-sheet-refs-gap">
                        {materialView.planned.filter((r) => r.state === 'planned').slice(0, 4).map((r) => r.display).join('、')}
                        {materialView.counts.planned > 4 ? ` 等 ${materialView.counts.planned} 条` : ''} 还没落进正文
                      </div>
                    )}
                  </section>

                  <section className="wb-wd-lf-excerpt">
                    <div className="wb-wd-lf-excerpt-head">
                      <span>正文摘要</span>
                      <span className="wb-wd-lf-pane-meta">{fmtWordCount(selectedChapter.words)} 字 · 只读</span>
                    </div>
                    <div className="wb-wd-lf-excerpt-body">
                      {selectedChapter.excerpt || '（正文还没有内容，点「打开正文」开始写）'}
                    </div>
                  </section>
                </>
              )}
            </main>

            <aside className="wb-wd-lf-side" aria-label="核心设定、想法与支撑文档">
              <SettingPanel
                key={project.folderPath}
                app={app}
                project={project}
                busy={busy}
                onSave={saveSetting}
                onOpenFile={(path, line) => onOpenFile(path, line ?? 1)}
              />
              <section className="wb-wd-lf-ideas">
                <div className="wb-wd-lf-pane-head">
                  <span><UiIcon name="lightbulb" size={14} /> 想法</span>
                  <span className="wb-wd-lf-pane-meta">未归位 {ideasUndone.length}</span>
                </div>
                <div className="wb-wd-lf-idea-input">
                  <input
                    ref={ideaInputRef}
                    value={draftIdea}
                    onChange={(e) => setDraftIdea(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter' && !(e.nativeEvent as any).isComposing) { e.preventDefault(); void submitIdea() } }}
                    placeholder="记一条想法，Enter 保存"
                    aria-label="记一条想法"
                  />
                  <button type="button" className="wb-wd-btn wb-wd-btn--icon" onClick={() => void submitIdea()} disabled={!draftIdea.trim()} title="记下这条想法" aria-label="记下这条想法">
                    <UiIcon name="plus" size={14} />
                  </button>
                </div>
                <div className="wb-wd-lf-idea-list">
                  {ideasUndone.length === 0 && <div className="wb-wd-lf-side-empty">想到什么先记在这里，写不动时再决定归位到哪一章。</div>}
                  {ideasUndone.map((idea) => (
                    <div key={`${idea.lineIndex}-${idea.timeText}`} className="wb-wd-lf-idea">
                      <div className="wb-wd-lf-idea-text">{idea.text}</div>
                      <div className="wb-wd-lf-idea-meta">
                        <span>{idea.timeText}{idea.sourceText ? ` · 来源：${idea.sourceText}` : ''}</span>
                        <span className="wb-wd-lf-idea-actions">
                          <button type="button" className="wb-wd-btn wb-wd-btn--ghost" onClick={() => openCommitIdea(idea)} disabled={busy || chapterOptions.length === 0} title="归位到某一章的「灵感与待写」">
                            <span>归位</span>
                          </button>
                          <button type="button" className="wb-wd-btn wb-wd-btn--icon" onClick={() => void deleteIdea(idea)} disabled={busy} title="删除这条想法" aria-label="删除这条想法">
                            <UiIcon name="x" size={12} />
                          </button>
                        </span>
                      </div>
                    </div>
                  ))}
                  {ideasDone.length > 0 && (
                    <div className="wb-wd-lf-idea-done">
                      <button type="button" className="wb-wd-lf-disclosure" onClick={() => setShowDoneIdeas((v) => !v)} aria-expanded={showDoneIdeas}>
                        <UiIcon name={showDoneIdeas ? 'chevron-down' : 'chevron-right'} size={14} />
                        <span>已归位 {ideasDone.length}</span>
                      </button>
                      {showDoneIdeas && ideasDone.map((idea) => (
                        <div key={`${idea.lineIndex}-${idea.timeText}`} className="wb-wd-lf-idea" data-done="true">
                          <div className="wb-wd-lf-idea-text">{idea.text}</div>
                          <div className="wb-wd-lf-idea-meta">
                            <span>{idea.timeText}{idea.sourceText ? ` → ${idea.sourceText}` : ''}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </section>

              <section className="wb-wd-lf-support">
                <div className="wb-wd-lf-pane-head">
                  <span><UiIcon name="folder-open" size={14} /> 支撑文档</span>
                  <span className="wb-wd-lf-pane-meta">{project.supportDocs.length}</span>
                  <button
                    type="button"
                    className="wb-wd-btn wb-wd-btn--icon"
                    onClick={() => { setRefOpen((v) => !v); if (refOpen) setRefQuery('') }}
                    aria-expanded={refOpen}
                    title="从全库找资料（只读引用，不复制内容）"
                    aria-label="从全库找资料"
                  >
                    <UiIcon name={refOpen ? 'x' : 'search'} size={14} />
                  </button>
                </div>
                {refOpen && (
                  <div className="wb-wd-lf-ref">
                    <input
                      className="wb-wd-lf-ref-input"
                      value={refQuery}
                      onChange={(e) => setRefQuery(e.target.value)}
                      placeholder="搜笔记名或标题，回车不跳转"
                      aria-label="搜索全库笔记"
                      autoFocus
                    />
                    {refQuery.trim() && (
                      refHits.length === 0 ? (
                        <div className="wb-wd-lf-ref-empty">没有匹配的笔记名或标题</div>
                      ) : (
                        <ul className="wb-wd-lf-ref-list">
                          {refHits.map((hit) => (
                            <li key={`${hit.path}#${hit.heading ?? ''}`} className="wb-wd-lf-ref-item">
                              <button type="button" className="wb-wd-lf-ref-main" onClick={() => onOpenFile(hit.path, 1)} title={`打开 ${hit.path}`}>
                                <UiIcon name={hit.reason === 'file' ? 'file-text' : 'list'} size={13} />
                                <span className="wb-wd-lf-ref-title">{hit.title}</span>
                                <span className="wb-wd-lf-ref-sub">{hit.heading ?? hit.folder}</span>
                              </button>
                              <button
                                type="button"
                                className="wb-wd-btn wb-wd-btn--icon"
                                title={hit.heading ? `引用《${hit.title}》的「${hit.heading}」到当前章` : `引用《${hit.title}》到当前章`}
                                aria-label="引用到当前章"
                                disabled={!editable || busy}
                                onClick={() => void insertSupport(hit.heading ? `${hit.title}#${hit.heading}` : hit.title)}
                              >
                                <UiIcon name="plus" size={14} />
                              </button>
                            </li>
                          ))}
                        </ul>
                      )
                    )}
                  </div>
                )}
                <div className="wb-wd-lf-support-list">
                  {project.supportDocs.length === 0 && <div className="wb-wd-lf-side-empty">作品文件夹里非章节、非下划线的笔记会自动列在这里。</div>}
                  {project.supportDocs.map((doc) => (
                    <div key={doc.path} className="wb-wd-lf-support-item">
                      <button type="button" className="wb-wd-lf-support-open" onClick={() => onOpenFile(doc.path, 1)} title={`打开 ${doc.path}`}>
                        <UiIcon name="file-text" size={14} />
                        <span>{doc.title}</span>
                      </button>
                      <button type="button" className="wb-wd-btn wb-wd-btn--icon" title="引用到当前章「灵感与待写」" aria-label="引用到当前章" onClick={() => void insertSupport(doc.title)} disabled={!editable || busy}>
                        <UiIcon name="plus" size={14} />
                      </button>
                    </div>
                  ))}
                </div>
              </section>
            </aside>
          </div>
          </>
          )}
          </>
          )}

          {newProjectOpen && renderNewProjectModal()}
          {newChapterOpen && renderNewChapterModal()}
          {pendingIdea && renderCommitIdeaModal()}
          {dupOpen && renderDupModal()}
          {branchPanelOpen && (
            <BranchPanel
              api={branches}
              surface={surface}
              projectName={project.name}
              selectedChapterTitle={selectedChapter?.displayTitle || selectedChapter?.linkTarget || ''}
              canChapterBranch={!!selectedChapter?.fileExists && !!selectedFileRel}
              onClose={() => setBranchPanelOpen(false)}
            />
          )}
        </>
      )}
      {!hasProject && newProjectOpen && renderNewProjectModal()}
    </div>
  )
}