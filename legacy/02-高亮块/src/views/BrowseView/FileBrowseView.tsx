/**
 * 融合浏览视图 — 全部文档 / 按高亮块增量
 *
 * 三栏布局（桌面端）：左侧日期条 → 中间文件列表 → 右侧块详情
 * 移动端：单面板切换 + 底部导航
 *
 * 两种模式：
 *  「全部文档」— 所有文件列表，点击文件查看内部全部块
 *  「按高亮块」— 按块 createdAt 日期条（增量）→ 当日有新增块的文档 → 该文档当日新增的块
 *
 * 注：「按文档创建时间（byDocDate）」模式为已废弃方案，相关分支已移除。
 */
import React, { useState, useMemo, useCallback, useRef, useEffect, memo } from 'react'
import { App, Notice } from 'obsidian'
import { HighlightBlock } from '../types'
import { BatchActionBar } from '../../components/BatchActionBar'
import { ComposeArticleModal } from '../../components/ComposeArticleModal'
import { ComposeBookModal } from '../../components/ComposeBookModal'
import { batchAddTags, batchDelete, batchSetCardStatus, batchSetFavorite, batchSetRating, batchSetTheme, BatchCtx, BatchResult } from '../../services/batchOrganizeService'
import { formatDateString } from '../../utils/date'
import { getThemeColor, countCharacters } from '../../utils/helpers'
import { HighlightBlockCard } from '../../components/HighlightBlockCard'
import { StatCard } from '../../components/StatCard'
import { UiIcon } from '../../components/Icons'
import { MobileTopBar } from '../../components/MobileTopBar'
import { ViewLeftStatus } from '../../components/ViewLeftStatus'
import { adviseBrowse } from '../../components/viewAdvisor'
import { injectEcoStyles } from '../../components/MemoryEcoView/injectEcoStyles'
import { MobileDrawer } from '../../components/MobileDrawer'
import { useSearchFilter } from '../../hooks/useSearchFilter'
import { SearchBar } from '../../components/SearchBar'
import { safeTheme } from '../../core/schemaGuards'
import type { CardStatus } from '../../types'
import { CARD_STATUS_META } from '../../types'
import { HighlightedText } from '../../components/HighlightedText'
import { FilterPanel } from '../../components/FilterPanel'
import { TagFilter, TagFilterTag, buildTagTree } from '../../components/TagFilter'
import { hasUserTitle } from '../../core/blockTitle'
import { openCardMenu } from '../../components/CardMoreMenu'

// ============ Types ============

type BrowseMode = 'allDocs' | 'byBlockDate'

interface Props {
  app: App
  /** 插件实例：批量组织（换主题/加标签/改评分/收藏/删除）走其权威写回方法 */
  plugin?: any
  blocks: HighlightBlock[]
  tagColors: Record<string, string>
  themes?: { name: string; color: string }[]
  isMobile?: boolean
  onCopy: (blockId: string) => void
  onNavigate: (filePath: string, lineNumber: number, blockId?: string) => void
  onToggleFavorite?: (blockId: string) => void
  onEdit?: (block: HighlightBlock) => void
  onRate?: (blockId: string, rating: number) => void
  /** 设置卡片状态（C2） */
  onSetStatus?: (blockId: string, status: CardStatus | undefined) => void
  showRelativeTime?: boolean
  /** 扫描记录（含 ctime），用于按文档创建日期浏览 */
  scanRecords?: Record<string, { ctime?: number; lastModified?: number }>
}

// ============ Helpers ============

const MONTH_NAMES = ['1月','2月','3月','4月','5月','6月','7月','8月','9月','10月','11月','12月']
const WEEKDAY_NAMES = ['日','一','二','三','四','五','六']

/**
 * 单个高亮块是否命中当前的「主题 / 标签」筛选。
 * 口径必须与右侧 rightBlocks 的过滤完全一致（含 `:direct` 精确语义与层级前缀匹配），
 * 否则「列表显示的数量」与「点进去看到的块数」会对不上。
 */
export function blockMatchesFilter(
  b: HighlightBlock,
  themeFilter: string | null,
  selectedTag: string | null,
): boolean {
  if (themeFilter && (b.theme || '未分类') !== themeFilter) return false
  if (selectedTag) {
    const isDirect = selectedTag.endsWith(':direct')
    const tagPath = isDirect ? selectedTag.slice(0, selectedTag.length - ':direct'.length) : selectedTag
    const tags = b.tags || []
    const hit = isDirect
      ? tags.includes(tagPath)
      : tags.some(t => t === tagPath || t.startsWith(tagPath + '/'))
    if (!hit) return false
  }
  return true
}

/**
 * 把「主题 / 标签」筛选下钻到**块级**：只保留至少有一个匹配块的文档，
 * 并把每个文档的 blockCount / wordCount 换成**匹配块**的口径。
 *
 * 为什么必须这样：早前实现只筛「哪些文档留下」，却沿用文档预先算好的
 * blockCount / wordCount（= 该文档**全部**块数与字数）。于是选中标签「不漫游」（5 个块）后，
 * 列表里每个文档仍显示它的整体块数（7/5/4/1/1），看起来像「整个文档都算命中」，
 * 顶部「命中 N 条」与中间栏字数也全是全量数字。（用户两次反馈此问题。）
 *
 * 抽成纯函数便于单测，见 build-config/test/browseFilter.test.ts。
 */
export function applyBlockFilterToFiles<
  T extends { filePath: string; blockCount: number; wordCount: number }
>(
  files: T[],
  blocksByFile: Map<string, HighlightBlock[]>,
  themeFilter: string | null,
  selectedTag: string | null,
): T[] {
  if (!themeFilter && !selectedTag) return files
  const out: T[] = []
  for (const f of files) {
    const fileBlocks = blocksByFile.get(f.filePath) || []
    const matched = fileBlocks.filter(b => blockMatchesFilter(b, themeFilter, selectedTag))
    if (matched.length === 0) continue
    out.push({
      ...f,
      blockCount: matched.length,
      wordCount: matched.reduce((s, b) => s + countCharacters(b.content || ''), 0),
    })
  }
  // 上游文件列表是按「全部块数」排的，换成匹配数后需重排，否则顺序与显示的数字自相矛盾
  out.sort((a, b) => b.blockCount - a.blockCount)
  return out
}

/**
 * 健壮地获取块的创建时间（毫秒）
 * 优先使用 block.createdAt，若无效则从 block.id 中提取时间戳
 * block.id 格式: hl-{timestamp_seconds}-{random}
 */
function getBlockCreatedAt(block: HighlightBlock): number {
  // 优先使用已有的 createdAt 字段
  if (block.createdAt && block.createdAt > 0) {
    return block.createdAt;
  }
  // 备用方案：从 block.id 中提取时间戳
  if (block.id && block.id.startsWith('hl-')) {
    const parts = block.id.split('-');
    if (parts.length >= 2) {
      const ts = parseInt(parts[1], 10);
      if (!isNaN(ts) && ts > 0) {
        return ts * 1000; // 秒转毫秒
      }
    }
  }
  // 最终备用：当前时间
  return Date.now();
}

function getDaysInMonth(year: number, monthIndex: number): number {
  return new Date(year, monthIndex + 1, 0).getDate()
}

// ============ Sub-components ============



// ============ Main Component ============

export const FileBrowseView = memo(function FileBrowseView({
  app, plugin, blocks, tagColors, themes = [], isMobile = false,
  onCopy, onNavigate, onToggleFavorite, onEdit, onRate, onSetStatus,
  showRelativeTime = false, scanRecords = {}
}: Props) {
  const [mode, setMode] = useState<BrowseMode>('allDocs')
  // 阶段 2.1：多选模式与批量组织
  const [selectMode, setSelectMode] = useState(false)
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [batchBusy, setBatchBusy] = useState(false)
  const [composeOpen, setComposeOpen] = useState(false)
  const [bookOpen, setBookOpen] = useState(false)
  const [selectedDate, setSelectedDate] = useState<string | null>(null)
  const [selectedFile, setSelectedFile] = useState<string | null>(null)
  const [activePanel, setActivePanel] = useState<'left' | 'middle' | 'right'>('left')
  const [expandedYears, setExpandedYears] = useState<Set<string>>(new Set())
  const [expandedMonths, setExpandedMonths] = useState<Set<string>>(new Set())
  const [blockLimit, setBlockLimit] = useState(50)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [viewStack, setViewStack] = useState<string[]>(['list'])
  const [selectedTag, setSelectedTag] = useState<string | null>(null)
  // 主题/标签筛选 state。必须声明在 rightBlocks / stats / displayFiles 等所有 useMemo 之前，
  // 否则这些 useMemo 的依赖数组在首次渲染时引用 themeFilter 会触发 TDZ（Cannot access before initialization）。
  const [themeFilter, setThemeFilter] = useState<string | null>(null)
  // 「全部文档」列表排序：创建时间 / 修改时间 / 文档内高亮块数量（默认按块数，与旧行为一致）
  const [docSort, setDocSort] = useState<'ctime' | 'mtime' | 'blockCount'>('blockCount')
  const {
    options,
    updateOption,
    search,
    searchText,
    setSearchText,
    searchHistory,
    clearHistory,
    showFilterPanel,
    setShowFilterPanel,
    isFilterActive,
    availableThemes,
    availableTags
  } = useSearchFilter(blocks)

  // 右侧块面板滚动容器引用：搜索后用于自动定位到首个命中
  const rightPanelRef = useRef<HTMLDivElement>(null)

  // ===== 阶段 2.1：批量组织 =====
  const toggleSelect = useCallback((id: string) => {
    setSelectedIds(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]))
  }, [])

  /** 统一执行批量操作：集中处理忙碌态、成功/失败提示与清空选择 */
  const runBatch = useCallback(async (label: string, fn: (ctx: BatchCtx, ids: string[]) => Promise<BatchResult>) => {
    if (!plugin || selectedIds.length === 0) return
    setBatchBusy(true)
    try {
      const ctx: BatchCtx = { plugin, getBlocks: () => (plugin.blocks || []) as HighlightBlock[] }
      const res = await fn(ctx, selectedIds)
      if (res.failed.length > 0) {
        new Notice(`${label}：成功 ${res.ok} 个，失败 ${res.failed.length} 个`)
      } else {
        new Notice(`${label}：已完成 ${res.ok} 个`)
      }
      setSelectedIds([])
    } catch (e) {
      new Notice(`${label}失败：${String((e as Error)?.message || e)}`)
    } finally {
      setBatchBusy(false)
    }
  }, [plugin, selectedIds])

  // 搜索定位：选中文件且存在搜索词时，自动滚动右侧面板到正文中第一个高亮命中
  // （highlight 由 MarkdownContent 异步渲染后 applyHighlight 包 <mark>，需延迟等待渲染完成）
  useEffect(() => {
    if (!searchText.trim() || !selectedFile || !rightPanelRef.current) return
    let t1: number | undefined
    let t2: number | undefined
    const tryScroll = () => {
      const hit = rightPanelRef.current?.querySelector('.hb-search-hit')
      if (hit) {
        hit.scrollIntoView({ behavior: 'smooth', block: 'center' })
        return true
      }
      return false
    }
    // 先等一轮渲染+高亮，未命中再补一轮（大块 markdown 渲染较慢时兜底）
    t1 = window.setTimeout(() => {
      if (!tryScroll() && t2 === undefined) t2 = window.setTimeout(tryScroll, 650)
    }, 450)
    return () => {
      if (t1) window.clearTimeout(t1)
      if (t2) window.clearTimeout(t2)
    }
  }, [searchText, selectedFile])

  useEffect(() => { injectEcoStyles() }, [])

  // ---- mode 切换时重置 ----
  const handleModeChange = useCallback((m: BrowseMode) => {
    setMode(m)
    setSelectedDate(null)
    setSelectedFile(null)
    setExpandedYears(new Set())
    setExpandedMonths(new Set())
    setSearchText('')
    setBlockLimit(50)
    setSelectedTag(null)
  }, [setSearchText])

  // ---- 基础数据 ----

  // 文件 → 所有块
  const blocksByFile = useMemo(() => {
    const map = new Map<string, HighlightBlock[]>()
    for (const b of blocks) {
      const fp = b.filePath || ''
      if (!map.has(fp)) map.set(fp, [])
      map.get(fp)!.push(b)
    }
    return map
  }, [blocks])

  // 文件信息列表
  const fileInfos = useMemo(() => {
    return Array.from(blocksByFile.entries()).map(([fp, blks]) => ({
      filePath: fp,
      fileName: fp.split('/').pop() || fp,
      ctime: scanRecords[fp]?.ctime ?? 0,
      mtime: scanRecords[fp]?.lastModified ?? 0,
      blockCount: blks.length,
      wordCount: blks.reduce((sum, b) => sum + countCharacters(b.content || ''), 0),
    }))
  }, [blocksByFile, scanRecords])

  // ---- 按块创建时间分组 ----
  const dateGroups = useMemo(() => {
    const groups: Record<string, HighlightBlock[]> = {}
    blocks.forEach(block => {
      const ds = formatDateString(new Date(getBlockCreatedAt(block)))
      if (!groups[ds]) groups[ds] = []
      groups[ds].push(block)
    })
    return groups
  }, [blocks])

  // 标签树（flomo 式层级标签，供「全部文档」模式筛选复用）
  const tagTree = useMemo(() => buildTagTree(blocks), [blocks])

  // ====== 日期条数据 ======

  // 「按高亮块」日期树：年份 → 月份 → 日期 → 该日期新增块的(文件路径→块数量)
  const blockDateTree = useMemo(() => {
    if (mode !== 'byBlockDate') return new Map<string, Map<string, Map<string, Map<string, number>>>>()
    const yearMap = new Map<string, Map<string, Map<string, Map<string, number>>>>()
    for (const b of blocks) {
      const d = new Date(getBlockCreatedAt(b))
      const y = String(d.getFullYear())
      const m = String(d.getMonth() + 1).padStart(2, '0')
      const day = String(d.getDate()).padStart(2, '0')
      if (!yearMap.has(y)) yearMap.set(y, new Map())
      const monthMap = yearMap.get(y)!
      if (!monthMap.has(m)) monthMap.set(m, new Map())
      const dayMap = monthMap.get(m)!
      if (!dayMap.has(day)) dayMap.set(day, new Map())
      const fpMap = dayMap.get(day)!
      const fp = b.filePath || ''
      fpMap.set(fp, (fpMap.get(fp) || 0) + 1)
    }
    return yearMap
  }, [mode, blocks])

  // ====== 中间栏：文件列表 ======

  // 全部文档 - 支持搜索高亮块内容、标签、主题
  const allFiles = useMemo(() => {
    if (mode !== 'allDocs') return []
    let files = fileInfos
    
    if (searchText) {
      const q = searchText.toLowerCase()
      files = files.filter(f => {
        const fileBlocks = blocksByFile.get(f.filePath) || []
        const matchesContent = fileBlocks.some(b => b.content.toLowerCase().includes(q))
        const matchesTitle = fileBlocks.some(b => (b.title || '').toLowerCase().includes(q))
        const matchesTags = fileBlocks.some(b => b.tags.some(t => t.toLowerCase().includes(q)))
        const matchesTheme = fileBlocks.some(b => (b.theme || '').toLowerCase().includes(q))
        const matchesFileName = f.fileName.toLowerCase().includes(q)
        const matchesFilePath = f.filePath.toLowerCase().includes(q)
        return matchesContent || matchesTitle || matchesTags || matchesTheme || matchesFileName || matchesFilePath
      })
    }

    if (options.hasNoTheme) {
      files = files.filter(f => {
        const fileBlocks = blocksByFile.get(f.filePath) || []
        return fileBlocks.every(b => !safeTheme(b).trim())
      })
    }
    if (options.hasNoTitle) {
      files = files.filter(f => {
        const fileBlocks = blocksByFile.get(f.filePath) || []
        return fileBlocks.every(b => !hasUserTitle(b))
      })
    }
    if (options.hasNoTags) {
      files = files.filter(f => {
        const fileBlocks = blocksByFile.get(f.filePath) || []
        return fileBlocks.every(b => !b.tags || b.tags.length === 0)
      })
    }
    if (options.minWordCount > 0) {
      files = files.filter(f => {
        const fileBlocks = blocksByFile.get(f.filePath) || []
        return fileBlocks.some(b => countCharacters(b.content || '') >= options.minWordCount)
      })
    }
    // 取成局部常量再进闭包：闭包里读 options.maxWordCount 会丢掉外层 `!== null` 的收窄
    const maxWordCount = options.maxWordCount
    if (maxWordCount !== null && maxWordCount > 0) {
      files = files.filter(f => {
        const fileBlocks = blocksByFile.get(f.filePath) || []
        return fileBlocks.some(b => countCharacters(b.content || '') <= maxWordCount)
      })
    }

    return files.sort((a, b) => b.blockCount - a.blockCount)
  }, [mode, fileInfos, searchText, blocksByFile, options])

  // 按块日期 → 当日有新增块的文档 + 新增块数量
  const blockDateFiles = useMemo(() => {
    if (mode !== 'byBlockDate' || !selectedDate) return []
    const parts = selectedDate.split('-')
    if (parts.length < 3) return []
    const [y, m, d] = parts
    const fpMap = blockDateTree.get(y)?.get(m)?.get(d)
    if (!fpMap) return []
    return Array.from(fpMap.entries()).map(([fp, count]) => {
      const blks = blocksByFile.get(fp) || []
      return {
        filePath: fp,
        fileName: fp.split('/').pop() || fp,
        blockCount: count,
        wordCount: blks.reduce((sum, b) => sum + countCharacters(b.content || ''), 0),
      }
    })
  }, [mode, selectedDate, blockDateTree, blocksByFile])

  const currentFileList = mode === 'allDocs' ? allFiles : blockDateFiles

  // ====== 右侧栏：块列表 ======

  // 右侧块列表：选中文件后，若左侧主题/标签筛选仍生效，只保留该文档内匹配主题或标签的块
  // （而非该文档全部块）；无筛选时行为不变（返回文档全部块）。
  const rightBlocks = useMemo(() => {
    if (!selectedFile) return []
    let list: HighlightBlock[]
    if (mode === 'allDocs') {
      list = blocksByFile.get(selectedFile) || []
    } else if (mode === 'byBlockDate' && selectedDate) {
      const allFileBlocks = blocksByFile.get(selectedFile) || []
      list = allFileBlocks.filter(b => formatDateString(new Date(getBlockCreatedAt(b))) === selectedDate)
    } else {
      list = []
    }
    if (themeFilter) {
      list = list.filter(b => (b.theme || '未分类') === themeFilter)
    }
    if (selectedTag) {
      const isDirect = selectedTag.endsWith(':direct')
      const tagPath = isDirect ? selectedTag.slice(0, ':direct'.length * -1) : selectedTag
      list = list.filter(b => {
        const tags = b.tags || []
        return isDirect ? tags.includes(tagPath) : tags.some(t => t === tagPath || t.startsWith(tagPath + '/'))
      })
    }
    return list
  }, [selectedFile, mode, selectedDate, blocksByFile, themeFilter, selectedTag])

  // ====== 筛选后的文件列表（主题/标签筛选作用于「全部文档」模式）======
  // 放在 stats 之前声明，stats 依赖它；同时必须晚于 themeFilter/selectedTag 的声明（已在顶部）。
  const displayFiles = useMemo(() => {
    if (mode !== 'allDocs') return currentFileList
    // 关键修复：把主题/标签筛选下钻到块级（详见 applyBlockFilterToFiles 的说明）——
    // 此前只筛文档却沿用文档的全部块数，导致「选中某标签后每行仍显示该文档的整体块数」。
    return applyBlockFilterToFiles(currentFileList, blocksByFile, themeFilter, selectedTag)
  }, [mode, themeFilter, selectedTag, currentFileList, blocksByFile])

  // 「全部文档」的最终排序：创建时间 / 修改时间 / 块数。
  // 放在 displayFiles 之后统一排序，覆盖 applyBlockFilterToFiles 内部「按匹配块数」的排序，
  // 保证无论是否启用主题/标签筛选，用户选择的排序都生效。
  const sortedDisplayFiles = useMemo(() => {
    if (mode !== 'allDocs') return displayFiles
    const arr = [...displayFiles] as Array<(typeof displayFiles)[number] & { ctime?: number; mtime?: number }>
    switch (docSort) {
      case 'ctime': return arr.sort((a, b) => (b.ctime || 0) - (a.ctime || 0))
      case 'mtime': return arr.sort((a, b) => (b.mtime || 0) - (a.mtime || 0))
      default: return arr.sort((a, b) => b.blockCount - a.blockCount)
    }
  }, [displayFiles, mode, docSort])

  // ====== 统计 ======
  // 关键修复：统计必须反映「当前筛选/模式下的文件列表」，而非全部块。
  // 否则在按主题/标签/日期筛选时，卡片仍显示全库总数，与中间栏列表内容不符。
  const stats = useMemo(() => {
    const files = displayFiles
    const blockCount = files.reduce((s, f) => s + (f.blockCount || 0), 0)
    const wordCount = files.reduce((s, f) => s + (f.wordCount || 0), 0)
    return { fileCount: files.length, blockCount, wordCount }
  }, [displayFiles])

  const formatWordCount = (count: number) => {
    const abs = Math.abs(Number.isFinite(count) ? count : 0)
    const sign = count < 0 ? '-' : ''
    if (abs < 1000) return sign + String(Math.round(abs))
    if (abs < 10000) return sign + (Math.ceil(abs / 10) / 100).toFixed(2).replace(/\.?0+$/, '') + 'k'
    return sign + (Math.ceil(abs / 100) / 100).toFixed(2).replace(/\.?0+$/, '') + 'w'
  }

  // ====== 主题筛选（仅全部文档模式）======
  // 主题/标签筛选的 state 已上移到组件顶部（themeFilter/selectedTag 的 useState），
  // 派生列表 displayFiles 已上移到「统计」段之前；此段仅保留主题候选聚合。
  const allThemes = useMemo(() => {
    const map = new Map<string, number>()
    for (const b of blocks) map.set(b.theme || '未分类', (map.get(b.theme || '未分类') || 0) + 1)
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1])
  }, [blocks])

  // ====== 左侧栏内容（桌面左侧面板 / 移动端抽屉共用） ======
  const closeDrawer = useCallback(() => setDrawerOpen(false), [])

  // 左侧分区状态话术 + 建议（数据派生、非硬编码），供 ViewLeftStatus 使用
  const browseAdvice = useMemo(() => {
    const hasFilter = !!(themeFilter || selectedTag || searchText)
    const filtered = hasFilter ? displayFiles.reduce((s, f) => s + (f.blockCount || 0), 0) : blocks.length
    const filterType = themeFilter ? 'theme' : selectedTag ? 'tag' : searchText ? 'search' : null
    const filterValue = themeFilter || selectedTag || searchText || ''
    return adviseBrowse({ total: blocks.length, filtered, filterType, filterValue })
  }, [blocks, displayFiles, themeFilter, selectedTag, searchText])

  const leftPanelInner = (
    <>
      <ViewLeftStatus advice={browseAdvice} />
      {/* 模式切换按钮 */}
      <div className="hb-seg hb-browse-modes">
        {([
          { key: 'allDocs' as BrowseMode, label: '全部文档', icon: 'folder-open' },
          { key: 'byBlockDate' as BrowseMode, label: '按增量', icon: 'package' },
        ]).map(item => (
          <button
            key={item.key}
            onClick={() => { handleModeChange(item.key) }}
            className={'hb-seg-btn' + (mode === item.key ? ' is-active' : '')}
            aria-pressed={mode === item.key}
          >
            <UiIcon name={item.icon} size={15} />
            <span>{item.label}</span>
          </button>
        ))}
      </div>

      <div className="hb-browse-left-scroll">
        {/* 统计卡片 */}
        <div className="hb-browse-stats">
          <StatCard icon="folder" value={stats.fileCount} label="文档" />
          <StatCard icon="package" value={stats.blockCount} label="块" />
          <StatCard icon="pencil" value={formatWordCount(stats.wordCount)} label="字数" />
        </div>

        {/* 全部文档：搜索 + 主题筛选 */}
        {mode === 'allDocs' && (
          <>
            <input value={searchText} onChange={e => setSearchText(e.target.value)}
              placeholder="搜索文档名..." className="hb-input hb-browse-search" aria-label="搜索文档名" />
            <div className="hb-browse-themes">
              <button
                onClick={() => { setThemeFilter(null); closeDrawer() }}
                className={'hb-list-row hb-theme-row' + (!themeFilter ? ' is-active' : '')}
              >
                <span className="hb-list-row-main"><UiIcon name="folder-open" size={15} /> 全部 ({allFiles.length})</span>
              </button>
              {allThemes.map(([name, count]) => {
                const tc = getThemeColor(name === '未分类' ? undefined : name, themes, tagColors)
                return (
                  <button
                    key={name}
                    onClick={() => { setThemeFilter(name); closeDrawer() }}
                    className={'hb-list-row hb-theme-row' + (themeFilter === name ? ' is-active' : '')}
                    style={{ ['--row-accent' as string]: tc }}
                  >
                    <span className="hb-list-row-main"><UiIcon name="tag" size={14} /> {name}</span>
                    <span className="hb-list-row-num">{count}</span>
                  </button>
                )
              })}
            </div>
            {/* 标签树筛选（flomo 式层级标签） */}
            <div className="hb-browse-tagblock">
              <div className="hb-section-label">标签</div>
              <TagFilter
                variant="tree"
                tags={tagTree}
                selected={selectedTag}
                onSelect={(t) => setSelectedTag(t)}
                isMobile={isMobile}
              />
              {selectedTag && (
                <button
                  onClick={() => setSelectedTag(null)}
                  className="hb-filter-clear"
                >清除标签筛选</button>
              )}
            </div>
          </>
        )}

        {/* 按增量：日期条 */}
        {mode === 'byBlockDate' && (
          <DateTimeline
            mode={mode}
            blockDateTree={blockDateTree}
            selectedDate={selectedDate}
            expandedYears={expandedYears}
            expandedMonths={expandedMonths}
            onSelectDate={d => { setSelectedDate(d); setSelectedFile(null); if (isMobile) { closeDrawer(); setViewStack(['list']) } }}
            onToggleYear={y => setExpandedYears(prev => { const n = new Set(prev); n.has(y) ? n.delete(y) : n.add(y); return n })}
            onToggleMonth={key => setExpandedMonths(prev => { const n = new Set(prev); n.has(key) ? n.delete(key) : n.add(key); return n })}
            dateGroups={dateGroups}
          />
        )}
      </div>
    </>
  )

  // ====== 渲染：左侧栏（桌面端） ======
  const renderLeftPanel = () => (
    <div className="hb-browse-left" style={isMobile && activePanel !== 'left' ? { display: 'none' } : {}}>
      {leftPanelInner}
    </div>
  )

  // ====== 渲染：中间栏（文件列表） ======
  const renderMiddlePanel = () => {
    const list = mode === 'allDocs' ? sortedDisplayFiles : currentFileList
    const label = mode === 'allDocs' ? '文档列表' : selectedDate || '选择日期'

    return (
      <div className="hb-browse-middle">
        {/* 搜索 */}
        {!isMobile && (
        <div className="hb-browse-searchwrap">
          <SearchBar
            searchText={searchText}
            searchHistory={searchHistory}
            onSearchChange={setSearchText}
            onSearch={search}
            onClearHistory={clearHistory}
            onToggleFilter={() => setShowFilterPanel(!showFilterPanel)}
            isFilterActive={isFilterActive}
            placeholder={mode === 'allDocs' ? '搜索文档、内容、标签、主题...' : '搜索文档或内容...'}
            showFilter={true}
          />
        </div>
        )}
        {/* 筛选面板 */}
        {showFilterPanel && (
          <FilterPanel
            options={options}
            onUpdateOption={updateOption}
            onClose={() => setShowFilterPanel(false)}
            availableThemes={availableThemes}
            availableTags={availableTags}
          />
        )}

        <div className="hb-browse-list-scroll">
          <div className="hb-list-head">
            <span className="hb-list-head-text">{label} · {list.length} 个文档 · {list.reduce((sum, f) => sum + (f.wordCount || 0), 0) >= 10000 ? `${(list.reduce((sum, f) => sum + (f.wordCount || 0), 0) / 10000).toFixed(1)}万` : list.reduce((sum, f) => sum + (f.wordCount || 0), 0)} 字</span>
            {/* HZ-21：原来「块数 / 创建 / 修改」三颗 10px 微按钮其实都是排序 → 收成一颗下拉。
                移动端 10px 的命中区根本点不准，且三颗并排看着像三个不同功能。 */}
            {list.length > 0 && (
              <button
                className="hb-sort-btn"
                title="旧文重温：按修改时间打开当前列表里最久没动过的一篇"
                aria-label="旧文重温，打开最久未修改的文档"
                onClick={() => {
                  const pick = [...list].sort((a, b) => ((a as { mtime?: number }).mtime || 0) - ((b as { mtime?: number }).mtime || 0))[0]
                  setSelectedFile(pick.filePath)
                  if (isMobile) setViewStack(['list', 'detail'])
                }}
              ><UiIcon name="history" size={13} /> 旧文重温</button>
            )}
            {mode === 'allDocs' && (
              <button
                onClick={(e) => {
                  const opts = [
                    { key: 'blockCount' as const, label: '块数（默认）' },
                    { key: 'ctime' as const, label: '创建时间' },
                    { key: 'mtime' as const, label: '修改时间' },
                  ]
                  openCardMenu(opts.map(o => ({
                    title: (docSort === o.key ? '✓ ' : '') + '按' + o.label,
                    onClick: () => setDocSort(o.key),
                  })), { anchorEl: e.currentTarget as HTMLElement })
                }}
                className="hb-sort-btn" title={`排序：${docSort === 'blockCount' ? '块数' : docSort === 'ctime' ? '创建时间' : '修改时间'}（点击查看全部）`}
              ><UiIcon name="arrow-up-down" size={13} /> {docSort === 'blockCount' ? '按块数' : docSort === 'ctime' ? '按创建时间' : '按修改时间'}</button>
            )}
          </div>

          {list.length === 0 ? (
            <div className="hb-empty hb-empty-compact">
              <div className="hb-empty-text">
                {selectedDate ? '该日期无匹配文档' : mode === 'allDocs' ? '无匹配文档' : '请选择左侧日期'}
              </div>
            </div>
          ) : (
            <div className="hb-list hb-file-list">
              {list.map((f) => (
                <div key={f.filePath}>
                  <button
                    onClick={() => { setSelectedFile(f.filePath); if (isMobile) setViewStack(['list', 'detail']) }}
                    className={'hb-file-item' + (selectedFile === f.filePath ? ' hb-file-item-active' : '')}
                  >
                    <span className="hb-file-item-main">
                      <UiIcon name="file-text" size={15} className="hb-file-item-icon" />
                      <span className="hb-file-item-title">
                        {searchText ? <HighlightedText text={f.fileName} searchTerm={searchText} /> : f.fileName}
                      </span>
                    </span>
                    <span className="hb-file-item-badge">{f.blockCount} 块</span>
                    {mode === 'byBlockDate' && selectedDate && (
                      <span className="hb-file-item-meta">{selectedDate}</span>
                    )}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    )
  }

  // ====== 渲染：右侧栏（高亮块卡片） ======

  // 右侧栏统计
  const rightStats = useMemo(() => {
    if (!selectedFile || rightBlocks.length === 0) return null
    const allThemes = [...new Set(rightBlocks.map(b => b.theme).filter(Boolean))]
    const allTags = [...new Set(rightBlocks.flatMap(b => b.tags || []))]
    const totalChars = rightBlocks.reduce((sum, b) => sum + countCharacters(b.content || ''), 0)
    return { themes: allThemes.length, tags: allTags.length, chars: totalChars.toLocaleString() }
  }, [selectedFile, rightBlocks])

  // 分页显示右侧卡片，防止一次性渲染过多 DOM
  const displayedBlocks = useMemo(() => rightBlocks.slice(0, blockLimit), [rightBlocks, blockLimit])
  const hasMoreBlocks = rightBlocks.length > blockLimit

  const renderRightPanel = () => {
    const themeColorMap = themes.reduce((acc, t) => { acc[t.name] = t.color; return acc }, {} as Record<string, string>)

    return (
      <div className="hb-browse-right" ref={rightPanelRef}>
        <div className="hb-browse-right-inner">
          {!selectedFile ? (
            <div className="hb-empty hb-browse-empty">
              <div className="hb-empty-icon"><UiIcon name={mode === 'allDocs' ? 'folder-open' : 'file-text'} size={30} /></div>
              <div className="hb-empty-text">选择中间栏文档查看块详情</div>
            </div>
          ) : (
            <>
              <button
                className="hb-browse-back"
                onClick={() => { setSelectedFile(null); if (isMobile) setViewStack(['list']) }}
              ><UiIcon name="chevron-right" size={13} className="hb-back-arrow" /> 返回文件列表</button>
              <div className="hb-browse-filehead">
                <UiIcon name="file-text" size={15} />
                <span className="hb-browse-filehead-name">{selectedFile.split('/').pop()}</span>
                <span className="hb-browse-filehead-count">{rightBlocks.length} 块</span>
                {mode === 'byBlockDate' && selectedDate && (
                  <span className="hb-browse-filehead-date">{selectedDate} 增量</span>
                )}
              </div>

              {/* 文件路径 + 多选 */}
              <div className="hb-browse-pathrow">
                <span className="hb-browse-path">{selectedFile}</span>
                <button
                  className={'hb-batch-toggle' + (selectMode ? ' is-active' : '')}
                  title="多选模式：批量打标签 / 换主题 / 改评分 / 收藏 / 删除 / 导出"
                  aria-pressed={selectMode}
                  onClick={() => { setSelectMode(v => !v); setSelectedIds([]) }}
                >
                  <UiIcon name={selectMode ? 'check-square' : 'square'} size={14} /> 多选
                </button>
              </div>

              {/* 统计卡片：主题 / 标签 / 字数 */}
              {rightStats && (
                <div className="hb-browse-rightstats">
                  <div className="hb-browse-rstat"><span className="hb-browse-rstat-value">{rightStats.themes}</span><span className="hb-browse-rstat-label">主题</span></div>
                  <div className="hb-browse-rstat"><span className="hb-browse-rstat-value">{rightStats.tags}</span><span className="hb-browse-rstat-label">标签</span></div>
                  <div className="hb-browse-rstat"><span className="hb-browse-rstat-value">{rightStats.chars}</span><span className="hb-browse-rstat-label">字数</span></div>
                </div>
              )}

              <div className={'hb-browse-blocks' + (isMobile ? ' is-mobile' : '')}>
                {displayedBlocks.map(b => (
                  <div key={b.id} className={'hb-browse-block' + (selectMode && selectedIds.includes(b.id) ? ' is-selected' : '')}>
                    {selectMode && (
                      <label className="hb-batch-check">
                        <input
                          type="checkbox"
                          checked={selectedIds.includes(b.id)}
                          onChange={() => toggleSelect(b.id)}
                        />
                        <span>选择此块</span>
                      </label>
                    )}
                    <HighlightBlockCard
                      app={app}
                      block={b}
                      onCopy={() => onCopy(b.id)}
                      onNavigate={() => onNavigate(b.filePath, b.lineNumber || 0, b.id)}
                      onToggleFavorite={onToggleFavorite ? () => onToggleFavorite(b.id) : undefined}
                      onEdit={onEdit ? () => onEdit(b) : undefined}
                      onRate={onRate ? (r) => onRate(b.id, r) : undefined}
                      onSetStatus={onSetStatus ? (s) => onSetStatus(b.id, s) : undefined}
                      tagColors={tagColors}
                      themes={themes}
                      isMobile={isMobile}
                      showRelativeTime={showRelativeTime}
                      highlightSearchTerm={searchText}
                    />
                  </div>
                ))}
                {hasMoreBlocks && (
                  <button
                    onClick={() => setBlockLimit(prev => prev + 50)}
                    className="hb-load-more"
                  >
                    <UiIcon name="chevron-down" size={14} /> 加载更多（已显示 {displayedBlocks.length} / {rightBlocks.length}）
                  </button>
                )}
              </div>
              {selectMode && (
                <BatchActionBar
                  count={selectedIds.length}
                  themes={themes}
                  busy={batchBusy}
                  isMobile={isMobile}
                  onSetTheme={(t) => void runBatch('批量换主题', (ctx, ids) => batchSetTheme(ctx, ids, t))}
                  onAddTags={(tags) => void runBatch('批量加标签', (ctx, ids) => batchAddTags(ctx, ids, tags))}
                  onSetRating={(r) => void runBatch('批量改评分', (ctx, ids) => batchSetRating(ctx, ids, r))}
                  onSetFavorite={(on) => void runBatch(on ? '批量收藏' : '批量取消收藏', (ctx, ids) => batchSetFavorite(ctx, ids, on))}
                  onSetStatus={(s) => void runBatch(s ? `批量设状态「${CARD_STATUS_META[s].label}」` : '批量清除状态', (ctx, ids) => batchSetCardStatus(ctx, ids, s))}
                  onExport={() => { plugin?.showExportModal?.(blocks.filter(b => selectedIds.includes(b.id))) }}
                  onCompose={() => setComposeOpen(true)}
                  onComposeBook={() => setBookOpen(true)}
                  onDelete={() => {
                    if (!confirm(`确定删除选中的 ${selectedIds.length} 个高亮块吗？此操作会修改文档，不可撤销。`)) return
                    void runBatch('批量删除', (ctx, ids) => batchDelete(ctx, ids))
                  }}
                  onSelectAll={() => setSelectedIds(displayedBlocks.map(b => b.id))}
                  onClear={() => setSelectedIds([])}
                  onExit={() => { setSelectMode(false); setSelectedIds([]) }}
                />
              )}
              {bookOpen && (
                <ComposeBookModal
                  app={app}
                  plugin={plugin}
                  blocks={blocks.filter(b => selectedIds.includes(b.id))}
                  isMobile={isMobile}
                  onClose={() => setBookOpen(false)}
                  onDone={() => setSelectedIds([])}
                />
              )}
              {composeOpen && (
                <ComposeArticleModal
                  app={app}
                  plugin={plugin}
                  blocks={blocks.filter(b => selectedIds.includes(b.id))}
                  isMobile={isMobile}
                  onClose={() => setComposeOpen(false)}
                  onDone={() => setSelectedIds([])}
                />
              )}
            </>
          )}
        </div>
      </div>
    )
  }

  // ====== 移动端标题 ======
  const isInDetail = viewStack.length > 1
  const mobileTitle = isInDetail
    ? (selectedFile?.split('/').pop() || '详情')
    : (mode === 'allDocs' ? '全部文档' : selectedDate || '浏览文档')

  // ====== 主渲染 ======

  return (
    <div className="hb-browse-panel">
      {isMobile ? (
        <>
          <MobileTopBar
            showMenu={!isInDetail}
            showBack={isInDetail}
            onMenuClick={() => setDrawerOpen(true)}
            onBackClick={() => { setSelectedFile(null); setViewStack(['list']) }}
            title={isInDetail ? mobileTitle : undefined}
            inlineSearch={!isInDetail ? (
              <SearchBar
                searchText={searchText}
                searchHistory={searchHistory}
                onSearchChange={setSearchText}
                onSearch={search}
                onClearHistory={clearHistory}
                onToggleFilter={() => setShowFilterPanel(!showFilterPanel)}
                isFilterActive={isFilterActive}
                placeholder="在全部文档中搜索..."
                showFilter={false}
              />
            ) : undefined}
            actionSlot={!isInDetail ? (
              <button className="hb-mobile-topbar-action" onClick={() => setShowFilterPanel(!showFilterPanel)} aria-label="筛选"><UiIcon name="settings" size={16} /></button>
            ) : undefined}
          />
          <MobileDrawer isOpen={drawerOpen} title="筛选与导航" onClose={() => setDrawerOpen(false)}>
            {leftPanelInner}
          </MobileDrawer>
          <div className="hb-mobile-main-content" style={{ padding: isMobile ? '16px' : undefined }}>
            {isInDetail ? renderRightPanel() : renderMiddlePanel()}
          </div>
        </>
      ) : (
        <>
          {renderLeftPanel()}
          {renderMiddlePanel()}
          {renderRightPanel()}
        </>
      )}
    </div>
  )
})

// ============ 日期时间条子组件 ============

function DateTimeline({
  blockDateTree, selectedDate,
  expandedYears, expandedMonths,
  onSelectDate, onToggleYear, onToggleMonth,
  dateGroups
}: {
  mode: BrowseMode
  blockDateTree: Map<string, Map<string, Map<string, Map<string, number>>>>
  selectedDate: string | null
  expandedYears: Set<string>
  expandedMonths: Set<string>
  onSelectDate: (date: string) => void
  onToggleYear: (year: string) => void
  onToggleMonth: (key: string) => void
  dateGroups: Record<string, HighlightBlock[]>
}) {
  const yearSet = new Set(blockDateTree.keys())
  const sortedYears = Array.from(yearSet).sort((a, b) => Number(b) - Number(a))

  const getDayCount = (year: string, month: string, day: string): number => {
    const fpMap = blockDateTree.get(year)?.get(month)?.get(day)
    if (!fpMap) return 0
    let count = 0
    fpMap.forEach(c => count += c)
    return count
  }

  const getMonthCount = (year: string, month: string): number => {
    let total = 0
    const dayMap = blockDateTree.get(year)?.get(month)
    if (dayMap) dayMap.forEach(fpMap => fpMap.forEach(c => total += c))
    return total
  }

  const getYearCount = (year: string): number => {
    let total = 0
    const monthMap = blockDateTree.get(year)
    if (monthMap) monthMap.forEach(dayMap => dayMap.forEach(fpMap => fpMap.forEach(c => total += c)))
    return total
  }

  const getMonthDays = (year: string, month: string): string[] => {
    const days: string[] = []
    const dayMap = blockDateTree.get(year)?.get(month)
    if (dayMap) dayMap.forEach((_, day) => days.push(`${year}-${month}-${day}`))
    return days.sort((a, b) => Number(b.split('-')[2]) - Number(a.split('-')[2]))
  }

  return (
    <div className="hb-date-tree">
      {sortedYears.map(year => {
        const isYearExpanded = expandedYears.has(year)
        const yearMonths: string[] = []
        const ym = blockDateTree.get(year)
        if (ym) ym.forEach((_, m) => yearMonths.push(m))
        yearMonths.sort((a, b) => Number(b) - Number(a))

        return (
          <div key={year}>
            {/* 年份行 */}
            <button
              onClick={() => { onToggleYear(year) }}
              className="hb-date-row is-year"
              aria-expanded={isYearExpanded}
            >
              <span className="hb-date-row-label">
                <UiIcon name={isYearExpanded ? 'chevron-down' : 'chevron-right'} size={13} /> {year}年
              </span>
              <span className="hb-date-row-num">{getYearCount(year)}</span>
            </button>

            {/* 展开的月份 */}
            {isYearExpanded && yearMonths.map(month => {
              const monthKey = `${year}-${month}`
              const isMonthExpanded = expandedMonths.has(monthKey)
              const days = getMonthDays(year, month)

              return (
                <div key={monthKey}>
                  <button
                    onClick={() => { onToggleMonth(monthKey) }}
                    className="hb-date-row is-month"
                    aria-expanded={isMonthExpanded}
                  >
                    <span className="hb-date-row-label">
                      <UiIcon name={isMonthExpanded ? 'chevron-down' : 'chevron-right'} size={12} /> {MONTH_NAMES[Number(month) - 1]}
                    </span>
                    <span className="hb-date-row-num">{getMonthCount(year, month)}</span>
                  </button>

                  {/* 展开的日期 */}
                  {isMonthExpanded && days.map(date => {
                    const count = getDayCount(date.split('-')[0], date.split('-')[1], date.split('-')[2])
                    if (count === 0) return null
                    const isSel = selectedDate === date
                    const dateObj = new Date(date)
                    const dayNum = dateObj.getDate()
                    const weekday = WEEKDAY_NAMES[dateObj.getDay()]

                    return (
                      <button
                        key={date}
                        onClick={() => onSelectDate(date)}
                        className={'hb-date-row is-day' + (isSel ? ' is-active' : '')}
                      >
                        <span className="hb-date-row-label">{dayNum}日 {weekday}</span>
                        <span className="hb-date-row-badge">{count}</span>
                      </button>
                    )
                  })}
                </div>
              )
            })}
          </div>
        )
      })}
    </div>
  )
}

