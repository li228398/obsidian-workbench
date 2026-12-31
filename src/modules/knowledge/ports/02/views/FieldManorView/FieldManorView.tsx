import { applyModalLanguage } from "../../../../../../core/ui/modal-language";
import { UiIcon } from '../../components/Icons'
/**
 * 田野牧场（Field Manor）视图 —— 庄园 MVP（一期）
 *
 * 定位（见方案「九、定稿补充」）：森林=记牢知识；小镇=感受&管理知识社区；
 * 田野牧场=从碎片**创造新知识资产**。本视图为 MVP 一期，覆盖：
 *   - 板块一 每日记录：心情六态（每日至多 1，存 data.json 顶层 key `highlight-blocks-pasture` 的 moodLog）
 *   - 板块二 田野区·日常任务台：收件箱清零（近 7 天新卡）+ 快速采集（追加 callout 到 田野牧场/收件箱.md）
 *   - 板块三 牧场区·知识资源池：主题聚类 + 智能推荐（合成候选对；合成属二期·加工坊，本期仅推荐）
 * 二期已落地：加工坊/成果墙/谷仓归档/成就殿堂/闪念；「入驻小镇」取消（新建块即自动成为小镇居民，无需入驻流程）。
 *
 * 数据存储：心情/任务完成态走 `savePluginDataKey` 全局写锁，命名空间 `highlight-blocks-pasture`，
 * 与 9.7 数据可行性一致。块列表读取插件内存 `plugin.blocks`（高亮块唯一真相）。
 */
import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { App, Notice, TFile, normalizePath, Modal } from 'obsidian'
import { withFileWriteLock } from '../../core/fileLock'
import { HighlightBlock, type PlannedRef } from '../../types'
import {
  computeFieldCandidates, computePastureInfo, computeInbox, computeFilteredInbox,
  computeInboxGroups, computeHealthScoreMap,
  computeNextFieldPicked, computeEnterPasturePatch,
  computePendingDispatchIds,
  computeDueRipeMarks, computeAutoPasturePatch,
} from '../../services/fieldManorService'
import { initAnalyticsStorage, getAnalyticsData } from '../../core/memory/analyticsStorage'
import { landedByPlannedRef } from '../../core/refDiff'
import { isCitationPlanned, extractCitationTargets, type CitationDisposition } from '../../services/citationService'
import type { IHighlightBlocksPlugin } from '../index'
import { loadPasture, savePasture } from '../../components/field-manor/io'
import { filterPastureReserve } from '../../components/field-manor/dispatch'
import FieldManorBatchBrowse from './FieldManorBatchBrowse'
import SkimPanel from './SkimPanel'
import TriagePage from './pages/TriagePage'
import LibraryPage from './pages/LibraryPage'
import CitationPage, { type CitationDocCandidate } from './pages/CitationPage'
// 单一定义源：此前本文件另写了一份 BatchBrowsePill（多一个 'pasture'、少一个 'neutral'），
// 与组件里那份结构不等价，传 getPills 时被判为不同类型
import type { BatchBrowsePill } from './FieldManorBatchBrowse'
// P5-3 第一步：注入样式已从本文件抽到独立模块（约 780 行 CSS），改外观去那个文件找
import { FIELD_MANOR_CSS } from './fieldManorStyles'
import { listMemoriaNotes, MemoriaNote } from '../../services/memoriaStore'
import { PastureData } from '../../components/field-manor/model'
import { useNowTick, scanBacklinks, parseOutlinks, todayStr, pathBasename, CardLifecycleCtx, CardLifecycleSets, BlockPreviewCtx } from '../../components/field-manor/panelsShared'
import { deriveWaterLevel, formatWaterLevelIssue } from '../../components/field-manor/stateModel'
import { deriveWaterState } from '../../components/field-manor/flow'
import { promptTextModal } from '../../utils/promptModal'
import { swallow } from '../../utils/swallow'

/**
 * T3.1 规则 4：编辑框（或任何 Obsidian 模态）开着时，视图的全局快捷键必须让路。
 * 不挡的后果很具体：正在改正文时按 `1` 被判「留下」、按 `j/k` 把队列焦点挪走、
 * 按 `x` 直接放走 —— 一次误判要手动撤销，而且用户往往没意识到自己按了什么。
 */
function isModalOpen(): boolean {
  return !!document.querySelector('.modal-container')
}


export function FieldManorView(props: {
  plugin: IHighlightBlocksPlugin
  app: App
  blocks: HighlightBlock[]
  onNavigate: (filePath: string, lineNumber?: number, blockId?: string) => void
  onEdit?: (b: HighlightBlock) => void
  /** 阶段 3.2：移动端标记（由 wrapper 注入，与全插件 isMobile() 统一） */
  isMobile?: boolean
}) {
    // ===== 牧场区（优知识资源池）：五条件自动入池 ∪ 手动/田野晋升 =====
  const PLAN_TAG = '计划引用'

const { plugin, app, onNavigate, onEdit } = props
  const [pd, setPd] = useState<PastureData>({ moodLog: [], achievements: [], taskDoneIds: [], workshopHistory: [], archivedIds: [], discarded: [], plannedRefs: [], ripeMarks: [], pastureIds: [], fieldPicked: [], autoRipenDays: 0, workshopQueue: [], rebornIds: [], presetDirs: [] })
  // pd 的最新值镜像。牧场数据有三处 read-modify-write（耕作打卡 / 自动入牧场 / 丢弃清理），
  // 若各自基于**闭包捕获**的 pd 构造 next：同一帧内两处同时触发时，后落盘的那份会把先落盘的变更整体覆盖
  // （例如「刚打卡 +1」立刻被「自动入牧场」写回的旧副本抹掉）。
  // 统一改用 pdRef.current 作基底，并在算出 next 后**立即推进** pdRef，
  // 这样同帧内的后续写入能叠加在最新结果上，而不是覆盖。
  const pdRef = useRef(pd)
  useEffect(() => { pdRef.current = pd }, [pd])
  // 实时时钟：驱动「成熟天数 / 相对时间」等展示。
  // 原来 60s tick 一次，会让整个田野视图（含农场上百张卡片）整体重渲染；
  // 而这些信息本身是「天」级精度 —— 改为 5 分钟，体感无差但省掉大量无谓重渲染
  const nowTick = useNowTick(300000)
  const [blocks, setBlocks] = useState<HighlightBlock[]>(props.blocks)
  const fmSettings = plugin.settings
  const defaultRipenDays = fmSettings.fieldManorDefaultRipenDays ?? 7
  const [fieldWin, setFieldWin] = useState(24)
  const [busy, setBusy] = useState(false)
  const [activeTab, setActiveTab] = useState<string>('skim')
  const hideAdvanced = (props.plugin.settings.fieldManorHideAdvancedModules ?? false)
  /** 批2-③ 卡片密度：紧凑 / 标准 / 宽松，落到根容器 data-density，由 CSS 三档接管 */
  const cardDensity = (props.plugin.settings.fieldManorCardDensity ?? 'cozy')
  // V7.2 大河田野：四页签 = 翻阅（默认）/ 筛选 / 资源池 / 引用
  // 旧 tab 值（farm / pasture / workshop / barn / lake ...）统一走 VIEW_OF 映射，旧调用不炸；
  // 冷区入口不再单独占页签，并入资源池旧料筛选（暂以资源池承载，避免出现无页签可切的孤岛）。
  const VIEW_OF: Record<string, string> = {
    skim: 'skim', browse: 'skim',
    home: 'skim', solar: 'home', overview: 'home', question: 'home',
    filter: 'filter', farm: 'filter', field: 'filter', pasture: 'filter',
    resource: 'resource', pool: 'resource', workshop: 'resource',
    market: 'market', citation: 'market', cite: 'market',
    cold: 'resource', lake: 'resource', barn: 'resource', fishery: 'resource',
  }
  const FM_TABS = [
    { key: 'skim', icon: 'book-open', label: '翻阅', hint: '打开即一张随机可读卡；换一批、留用、计划引用、直接编辑' },
    { key: 'filter', icon: 'door-open', label: '筛选', hint: '初筛最近新增，复筛自动晋升的块仍需你判断' },
    { key: 'resource', icon: 'wheat', label: '资源池', hint: '已入池的长期知识资源与引用去向' },
    { key: 'market', icon: 'shopping-cart', label: '引用', hint: '计划引用、落地与引用后分流' },
  ] as const
  // 高级模块（谷仓 / 渔场）被关闭时，指向它们的跳转要有明确反馈 —— 否则会 setActiveTab('lake')
  // 再被下面的兜底 effect 弹回首页，用户看到「点了没反应」。
  const ADV_ONLY_TABS = ['barn', 'fishery']
  const goTab = (t: string) => {
    if (hideAdvanced && ADV_ONLY_TABS.includes(t)) {
      new Notice('旧料 / 偶遇属于「高级模块」，已在插件设置里关闭')
      return
    }
    setActiveTab(VIEW_OF[t] ?? t)
  }
  // 关闭高级模块时若此刻停在已并入资源池的旧料入口，兜底回资源池/翻阅
  useEffect(() => { if (hideAdvanced && activeTab === 'cold') setActiveTab('resource') }, [hideAdvanced, activeTab])
  const [flashQuery, setFlashQuery] = useState('')
  const [flashTab, setFlashTab] = useState<'all' | 'idea'>('all')
  const [flashList, setFlashList] = useState<MemoriaNote[]>([])
  const [flashNonce, setFlashNonce] = useState(0)
  useEffect(() => {
    let alive = true
    const memFolder = ((plugin as any)?.settings?.memoriaFolder || '闪念') as string
    void listMemoriaNotes(app, memFolder, { kind: 'flash', limit: 200 }).then((ls) => {
      if (!alive) return
      const q = flashQuery.trim().toLowerCase()
      let list = ls
      if (flashTab === 'idea') list = ls.filter((n) => (n.tags || []).every((t) => t !== '拼接'))
      if (q) list = list.filter((n) => ((n.content || '') + ' ' + (n.tags || []).join(' ')).toLowerCase().includes(q))
      setFlashList(list)
    }).catch(() => { /* 忽略 */ })
    return () => { alive = false }
  }, [app, plugin, flashQuery, flashTab, flashNonce])
  const [essayNotes, setEssayNotes] = useState<MemoriaNote[]>([])
  const [essayNonce, setEssayNonce] = useState(0)
  useEffect(() => {
    let alive = true
    const memFolder = ((plugin as any)?.settings?.memoriaFolder || '闪念') as string
    void listMemoriaNotes(app, memFolder, { kind: 'essay', limit: 30 }).then((ls) => { if (alive) setEssayNotes(ls) }).catch(() => { /* 忽略 */ })
    return () => { alive = false }
  }, [app, plugin, essayNonce])
  const [selected, setSelected] = useState<string[]>((pd.workshopQueue ?? []).map((x) => (typeof x === 'string' ? x : x.id)))
  const [refSel, setRefSel] = useState<string[]>([])
  const [batch, setBatch] = useState<{ open: boolean; mode: 'field' | 'pasture' | 'market' | 'skim' }>({ open: false, mode: 'field' })
  const [citeMap, setCiteMap] = useState<Record<string, { back: string[]; out: string[] }> | null>(null)
  const [scanning, setScanning] = useState(false)
  const [citationFocusId, setCitationFocusId] = useState<string | null>(null)
  const [fruitIds, setFruitIds] = useState<Set<string>>(new Set())
  const [fieldFilter, setFieldFilter] = useState<'all' | 'ripe' | 'raw' | 'picked'>('all')

  const reload = useCallback(async () => {
    const data = await loadPasture(plugin)
    setPd(data)
    setSelected((data.workshopQueue ?? []).map((x) => (typeof x === 'string' ? x : x.id)))
    setBlocks([...(plugin.blocks ?? []), ...(((plugin as any).paragraphMarks ?? []) as HighlightBlock[])])
  }, [plugin])

  useEffect(() => { reload() }, [reload])

  // 与父视图（高亮块主视图）传入的 blocks 保持同步，切换 tab 后不陈旧
  useEffect(() => { setBlocks([...(props.blocks || []), ...(((plugin as any).paragraphMarks ?? []) as HighlightBlock[])]) }, [props.blocks, plugin.dataVersion])
  // 键盘漫游：j/k 或 ↑/↓ 移动焦点，Enter 打开，仅纯组件区域生效（输入框内不拦截）
  useEffect(() => {
    const root = document.querySelector('.field-manor-view-container') as HTMLElement | null
    if (!root) return
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (e.target as HTMLElement)?.isContentEditable) return
      if (isModalOpen()) return
      // T2.2：暂放区收起 / 枯水折叠时会留下 display:none 的卡，j/k 不许跳进隐形卡
      // （跳进去的表现是"按了 j 但焦点消失了"，因为 scrollIntoView 对隐形元素无效）
      const cards = (Array.from(root.querySelectorAll('.fm-card')) as HTMLElement[])
        .filter((el) => el.offsetParent !== null)
      if (cards.length === 0) return
      const cur = root.querySelector('.fm-card.is-focus') as HTMLElement | null
      let idx = cur ? cards.indexOf(cur) : -1
      if (e.key === 'j' || e.key === 'ArrowDown') { e.preventDefault(); idx = Math.min(cards.length - 1, idx + 1) }
      else if (e.key === 'k' || e.key === 'ArrowUp') { e.preventDefault(); idx = Math.max(0, idx - 1) }
      else if (e.key === 'Enter') { if (cur) { e.preventDefault(); const id = cur.dataset.id; const b = blocks.find((x) => x.id === id); if (b) onNavigate(b.filePath, b.lineNumber, b.id) } return }
      else return
      cards.forEach((c) => c.classList.remove('is-focus'))
      const el = cards[idx]; el.classList.add('is-focus'); el.scrollIntoView({ block: 'nearest' })
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [blocks, onNavigate])

  // 读取记忆森林果仓：已采摘果实 blockId 集合（牧场自动入池条件之一）；initAnalyticsStorage 幂等
  useEffect(() => {
    let alive = true
    ;(async () => {
      try {
        await initAnalyticsStorage(app)
        const fruits = getAnalyticsData().fruitStorageData?.fruits ?? []
        if (alive) setFruitIds(new Set(fruits.map((f) => f.blockId)))
      } catch (_) {
        /* 果仓不可用时忽略（不影响其余入池条件） */
        swallow('views/FieldManorView/FieldManorView:silent', _)
      }
    })()
    return () => { alive = false }
  }, [app])

  // 注入一次性样式：滚动条 + 按钮悬停（仅作用于本视图容器，不污染全局）
  useEffect(() => {
    const id = 'field-manor-styles'
    // 主题类：Obsidian 以 body.theme-dark 为准（prefers-color-scheme 在 Obsidian 内不可靠，
    // 否则深色主题会误用浅色羊皮纸变体，导致浅字配浅底、知识田野文字几乎看不见）
    const applyTheme = () => {
      const dark = document.body.classList.contains('theme-dark')
      document.querySelectorAll('.field-manor-view-container').forEach((el: any) => el.classList.toggle('fm-dark', dark))
    }
    applyTheme()
    const mo = new MutationObserver(applyTheme)
    mo.observe(document.body, { attributes: true, attributeFilter: ['class'] })
    if (document.getElementById(id)) { mo.disconnect(); return }
    const st = document.createElement('style')
    st.id = id
    st.textContent = FIELD_MANOR_CSS
    document.head.appendChild(st)
  }, [])

  /**
   * T5.1：往事件表追加一条流转（追加式，只留最近 2000 条）。
   * 事件表只记"发生过什么"，**不参与状态判定**——状态仍由 ripeMarks / pastureCurated 等真源决定，
   * 这样事件表写坏了也不会把卡的状态搞乱。
   */
  const withFlow = (base: PastureData, k: 'gate1' | 'gate2' | 'release' | 'park' | 'recover' | 'used', id: string): PastureData => ({
    ...base,
    events: [...(base.events ?? []), { k, id, at: Date.now() }].slice(-2000),
  })
  const discardBlock = async (id: string) => {
    if (busy) return
    setBusy(true)
    try {
      // 初筛觉得无价值：直接离开收件箱(taskDoneIds) + 记入「最近丢弃」(谷仓可找回 7 天)
      const base = pdRef.current
      const next: PastureData = withFlow({
        ...base,
        taskDoneIds: Array.from(new Set([...base.taskDoneIds, id])),
        discarded: [...(base.discarded ?? []).filter((d) => d.id !== id), { id, at: Date.now() }],
        pastureIds: (base.pastureIds ?? []).filter((x) => x !== id),
        pastureCurated: (base.pastureCurated ?? []).filter((x) => x !== id),
        ripeMarks: (base.ripeMarks ?? []).filter((r) => r.id !== id),
        skippedIds: (base.skippedIds ?? []).filter((x) => x !== id),
        pastureExcluded: Array.from(new Set([...(base.pastureExcluded ?? []), id])),
      }, 'release', id)
      await savePasture(plugin, next)
      setPd(next)
      new Notice('已放走，可在旧料「最近放走」找回（保留 7 天）')
    } finally { setBusy(false) }
  }

  // ===== V7.2 新页面批量动作（单次 savePasture，避免循环调单卡动作被 busy 拦掉）=====
  const batchRipe = async (ids: string[]) => {
    if (!ids.length || busy) return
    setBusy(true)
    try {
      const now = Date.now()
      const have = new Set(pd.ripeMarks.map((r) => r.id))
      const add = ids.filter((id) => !have.has(id)).map((id) => ({ id, at: now }))
      const next: PastureData = { ...pd, ripeMarks: [...pd.ripeMarks, ...add] }
      await savePasture(plugin, next); setPd(next)
      new Notice(`已批量留下 ${ids.length} 块`)
    } finally { setBusy(false) }
  }
  const batchPasture = async (ids: string[]) => {
    if (!ids.length || busy) return
    setBusy(true)
    try {
      let next: PastureData = pd
      for (const id of ids) {
        next = withFlow(computeEnterPasturePatch(next, next.pastureIds ?? [], id), 'gate1', id)
      }
      await savePasture(plugin, next); setPd(next)
      new Notice(`已送复筛 ${ids.length} 块`)
    } finally { setBusy(false) }
  }
  const batchDiscard = async (ids: string[]) => {
    if (!ids.length || busy) return
    setBusy(true)
    try {
      const now = Date.now()
      const idSet = new Set(ids)
      const base = pdRef.current
      // 放走必须从资源池/精品/成熟/暂放里摘干净，否则 pastureInfo 仍会把它算回池里，卡片点完不消失
      const next: PastureData = {
        ...base,
        taskDoneIds: Array.from(new Set([...(base.taskDoneIds ?? []), ...ids])),
        discarded: [...(base.discarded ?? []).filter((d) => !idSet.has(d.id)), ...ids.map((id) => ({ id, at: now }))],
        pastureIds: (base.pastureIds ?? []).filter((id) => !idSet.has(id)),
        pastureCurated: (base.pastureCurated ?? []).filter((id) => !idSet.has(id)),
        ripeMarks: (base.ripeMarks ?? []).filter((r) => !idSet.has(r.id)),
        skippedIds: (base.skippedIds ?? []).filter((id) => !idSet.has(id)),
        pastureExcluded: Array.from(new Set([...(base.pastureExcluded ?? []), ...ids])),
      }
      await savePasture(plugin, next); setPd(next)
      new Notice(`已放走 ${ids.length} 块，7 天内可在资源池旧料找回`)
    } finally { setBusy(false) }
  }
  const batchCurate = async (ids: string[], curated: boolean) => {
    if (!ids.length || busy) return
    setBusy(true)
    try {
      const idSet = new Set(ids)
      const prev = pd.pastureCurated ?? []
      const nextList = curated
        ? Array.from(new Set([...prev, ...ids]))
        : prev.filter((id) => !idSet.has(id))
      const next: PastureData = { ...pd, pastureCurated: nextList }
      await savePasture(plugin, next); setPd(next)
      new Notice(curated ? `已通过入池 ${ids.length} 块` : `已取消通过 ${ids.length} 块`)
    } finally { setBusy(false) }
  }
  const batchSkip = async (ids: string[]) => {
    if (!ids.length || busy) return
    setBusy(true)
    try {
      const prev = pd.skippedIds ?? []
      const allIn = ids.every((id) => prev.includes(id))
      const idSet = new Set(ids)
      const nextIds = allIn ? prev.filter((id) => !idSet.has(id)) : Array.from(new Set([...prev, ...ids]))
      const next: PastureData = { ...pd, skippedIds: nextIds }
      await savePasture(plugin, next); setPd(next)
      new Notice(allIn ? `已取消暂放 ${ids.length} 块` : `已暂放 ${ids.length} 块`)
    } finally { setBusy(false) }
  }
  const batchArchive = async (ids: string[]) => {
    if (!ids.length || busy) return
    setBusy(true)
    try {
      const next: PastureData = { ...pd, archivedIds: Array.from(new Set([...(pd.archivedIds ?? []), ...ids])) }
      await savePasture(plugin, next); setPd(next)
      new Notice(`已归档 ${ids.length} 块，可在资源池旧料找回`)
    } finally { setBusy(false) }
  }
  const restorePoolOld = async (ids: string[], kind: 'archived' | 'discarded') => {
    if (!ids.length || busy) return
    setBusy(true)
    try {
      const idSet = new Set(ids)
      const base = pdRef.current
      // 旧料「找回」统一回到资源池：清归档/丢弃/暂放/黑名单并补回 pastureIds，避免只清标记却落回看不见的地方
      const next: PastureData = {
        ...base,
        archivedIds: (base.archivedIds ?? []).filter((id) => !idSet.has(id)),
        taskDoneIds: (base.taskDoneIds ?? []).filter((id) => !idSet.has(id)),
        discarded: kind === 'discarded' ? (base.discarded ?? []).filter((d) => !idSet.has(d.id)) : (base.discarded ?? []),
        pastureIds: Array.from(new Set([...(base.pastureIds ?? []), ...ids])),
        pastureExcluded: (base.pastureExcluded ?? []).filter((id) => !idSet.has(id)),
        skippedIds: (base.skippedIds ?? []).filter((id) => !idSet.has(id)),
      }
      await savePasture(plugin, next); setPd(next)
      new Notice(`已找回 ${ids.length} 块，回到资源池`)
    } finally { setBusy(false) }
  }
  const setDispositions = async (entries: Array<{ blockId: string; disposition: CitationDisposition | null }>) => {
    if (!entries.length || busy) return
    setBusy(true)
    try {
      const refs = plannedRefs.map((r) => ({ ...r }))
      const orig = new Map(plannedRefs.map((r) => [r.blockId, r.disposition]))
      for (const e of entries) {
        let idx = refs.findIndex((r) => r.blockId === e.blockId)
        if (idx < 0) {
          if (!e.disposition) continue
          const b = blocks.find((x) => x.id === e.blockId)
          refs.push({ blockId: e.blockId, directions: [], docPath: b ? resolveDocTarget(b) ?? undefined : undefined, disposition: e.disposition })
          idx = refs.length - 1
        }
        if (e.disposition) refs[idx] = { ...refs[idx], disposition: e.disposition }
        else {
          const copy = { ...refs[idx] }
          delete (copy as any).disposition
          refs[idx] = copy
        }
      }
      const addArch: string[] = []
      const remArch: string[] = []
      const addCur: string[] = []
      const addWs: { id: string; at: number }[] = []
      const remWs: string[] = []
      for (const e of entries) {
        const old = orig.get(e.blockId)
        if (e.disposition === 'archive' && old !== 'archive') addArch.push(e.blockId)
        if (old === 'archive' && e.disposition !== 'archive') remArch.push(e.blockId)
        if (e.disposition === 'essence') addCur.push(e.blockId)
        if (e.disposition === 'writing' && old !== 'writing') addWs.push({ id: e.blockId, at: Date.now() })
        if (old === 'writing' && e.disposition !== 'writing') remWs.push(e.blockId)
      }
      const remArchSet = new Set(remArch); const remWsSet = new Set(remWs)
      const next: PastureData = {
        ...pd,
        plannedRefs: refs,
        archivedIds: Array.from(new Set([...(pd.archivedIds ?? []).filter((id) => !remArchSet.has(id)), ...addArch])),
        pastureCurated: Array.from(new Set([...(pd.pastureCurated ?? []), ...addCur])),
        workshopQueue: [
          ...(pd.workshopQueue ?? []).filter((x: any) => !remWsSet.has(typeof x === 'string' ? x : x.id)),
          ...addWs,
        ],
      }
      await savePasture(plugin, next); setPd(next)
      new Notice('引用去向已保存')
    } finally { setBusy(false) }
  }
  const togglePlanForBlock = async (id: string) => {
    if (busy) return
    const b = blocks.find((x) => x.id === id)
    const hasTag = !!(b && isCitationPlanned(b))
    const hasSidecar = plannedRefs.some((r) => r.blockId === id)
    try {
      if (hasTag || hasSidecar) {
        // 只有块正文真的带标记时才反转宿主标签；仅有旧侧车记录时只清侧车，避免误把标签重新加上
        if (hasTag) await plugin.togglePlanToCite(id)
        if (hasSidecar) {
          const next: PastureData = { ...pdRef.current, plannedRefs: (pdRef.current.plannedRefs ?? []).filter((r) => r.blockId !== id) }
          await savePasture(plugin, next); setPd(next)
        }
        new Notice('已取消计划引用')
      } else {
        await ensurePlanTag(id)
      }
    } catch (e) {
      new Notice('计划引用操作失败：' + (e instanceof Error ? e.message : String(e)))
    }
  }
  const batchPlan = async (ids: string[]) => {
    if (!ids.length) return
    let n = 0
    for (const id of ids) {
      const b = blocks.find((x) => x.id === id)
      if (!b) continue
      if (isCitationPlanned(b) || plannedRefs.some((r) => r.blockId === id)) continue
      try { await ensurePlanTag(id); n++ } catch { /* 单块失败不拦整批 */ }
    }
    new Notice(`已送引用 ${n} 块，去引用页指派文章`)
  }
  const copyAnchor = (b: HighlightBlock) => {
    const base = (b.filePath || '').split('/').pop()?.replace(/\.md$/i, '') || b.fileName || '笔记'
    const token = String(b.id || '').replace(/^\^/, '')
    const full = token.startsWith('hl-') ? token : `hl-${token}`
    const label = String(b.title || b.content || '引用').replace(/\s+/g, ' ').replace(/[\[\]|]/g, ' ').trim().slice(0, 28) || '引用'
    // 自然内联引用：与弹窗「插入自然引用」同一格式；不复制原文、不做块嵌入；悬浮可看完整内容
    const txt = `（参见 [[${base}#^${full}|${label}]]）`
    try {
      if (navigator.clipboard?.writeText) {
        void navigator.clipboard.writeText(txt)
        new Notice('已复制自然引用：' + txt)
        return
      }
    } catch { /* fallback */ }
    new Notice(txt)
  }
  const openCitationFromBlock = (blockId: string) => {
    setCitationFocusId(blockId)
    setActiveTab('market')
  }

  // ===== ⑩ 知识占卜 / ⑧ 每日耕作：组件内状态与动作 =====
  const todayStr2 = todayStr()
  const tillCard = useMemo(() => {
    if (pd.tillLastDate !== todayStr2 || !pd.tillCardId) return null
    return blocks.find((b) => b.id === pd.tillCardId) ?? null
  }, [pd.tillLastDate, pd.tillCardId, blocks])
  // 耕作完成自动检测：对今日耕作卡做任一动作(成熟/入农场/丢弃/归档/入牧场)即打卡；tillDoneDate 防重复与 reload 重算
  useEffect(() => {
    if (!tillCard) return
    if (pd.tillDoneDate === todayStr2) return
    const done = (pd.pastureIds ?? []).includes(tillCard.id)
      || (pd.fieldPicked ?? []).includes(tillCard.id)
      || (pd.discarded ?? []).some((d) => d.id === tillCard.id)
      || (pd.archivedIds ?? []).includes(tillCard.id)
      || (pd.ripeMarks ?? []).some((r) => r.id === tillCard.id)
    if (!done) return
    const ns = (pdRef.current.tillStreak ?? 0) + 1
    // 基于 pdRef（最新值）而非闭包 pd，并立即推进，避免同帧内被其它写入覆盖
    const next: PastureData = { ...pdRef.current, tillStreak: ns, tillDoneDate: todayStr2 }
    pdRef.current = next
    savePasture(plugin, next).then(() => setPd((p) => ({ ...p, tillStreak: ns, tillDoneDate: todayStr2 })))
    new Notice('今日一块 +1，连续 ' + ns + ' 天')
  }, [tillCard, pd.pastureIds, pd.fieldPicked, pd.discarded, pd.archivedIds, pd.ripeMarks, pd.tillDoneDate])

  // 谷仓归档：归档卡从收件箱/聚类/推荐/原料池中排除
  const archivedIds = useMemo(() => pd.archivedIds ?? [], [pd.archivedIds])
  const activeBlocks = useMemo(() => blocks.filter((b) => !archivedIds.includes(b.id)), [blocks, archivedIds])

  // 堆肥休眠胶囊：180 天未编辑且非<UiIcon name="star" size={12} /> 3、未归档/丢弃/已重生的卡
  const rebornIds = useMemo(() => pd.rebornIds ?? [], [pd.rebornIds])

  // ===== 田野区（预处理·初筛）：最近创建 ∪ 最近编辑 ∪ 手动挑选 =====
  const sevenDaysAgo = useMemo(() => Date.now() - 7 * 86400000, [])
  const ripeMarks = useMemo(() => pd.ripeMarks ?? [], [pd.ripeMarks])
  const pastureIds = useMemo(() => pd.pastureIds ?? [], [pd.pastureIds])
  const fieldPicked = useMemo(() => pd.fieldPicked ?? [], [pd.fieldPicked])
  const fieldCandidates = useMemo(() => computeFieldCandidates(activeBlocks, archivedIds, pastureIds), [activeBlocks, archivedIds, pastureIds])
  const ripeSet = useMemo(() => new Set(ripeMarks.map((r) => r.id)), [pd.ripeMarks])

  const psRules = plugin.settings
  const ruleRating = psRules.pastureRuleRating ?? true
  const ruleFav = psRules.pastureRuleFavorite ?? true
  const ruleRef = psRules.pastureRuleRef ?? true
  const ruleFruit = psRules.pastureRuleFruit ?? true
  const ruleHealth = psRules.pastureRuleHealth ?? true
  const ruleStar = psRules.pastureRuleStar ?? true
  const ratingTh = psRules.pastureRatingThreshold ?? 3
  const refTh = psRules.pastureRefThreshold ?? 2
  const healthTh = psRules.pastureHealthThreshold ?? 85
  const healthScoreMap = useMemo(() => computeHealthScoreMap(activeBlocks), [activeBlocks])
  const pastureInfo = useMemo(() => computePastureInfo(activeBlocks, {
    fruitIds, pastureIds, ruleRating, ruleFav, ruleRef, ruleFruit, ruleHealth, ruleStar,
    ratingTh, refTh, healthTh, planTag: PLAN_TAG, pastureExcluded: pd.pastureExcluded ?? [], healthScoreMap,
  }), [activeBlocks, fruitIds, pastureIds, ruleRating, ruleFav, ruleRef, ruleFruit, ruleHealth, ruleStar, ratingTh, refTh, healthTh])
  const inbox = useMemo(() => computeInbox(activeBlocks, sevenDaysAgo, fieldPicked, pd.taskDoneIds, pastureInfo), [activeBlocks, pd.taskDoneIds, fieldPicked, pastureInfo, sevenDaysAgo])
  const filteredInbox = useMemo(() => computeFilteredInbox(inbox, fieldFilter, ripeSet, fieldPicked), [inbox, fieldFilter, ripeSet, fieldPicked])

  const toggleRipe = async (id: string) => {
    if (busy) return
    setBusy(true)
    try {
      // 以 pdRef 为基底并立即推进：批量标记（ripeGroup 的 forEach）在同一帧内多次调用，
      // 若继续用闭包里的旧 pd/ripeMarks，后一次会把前一次的结果整个覆盖掉，只有最后一张生效。
      const base = pdRef.current
      const baseMarks = base.ripeMarks ?? []
      const has = baseMarks.some((r) => r.id === id)
      const patched: PastureData = { ...base, ripeMarks: has ? baseMarks.filter((r) => r.id !== id) : [...baseMarks, { id, at: Date.now() }] }
      // 只记"留下"，取消留下不记事件（撤销不是流转）
      const next: PastureData = has ? patched : withFlow(patched, 'gate1', id)
      pdRef.current = next
      await savePasture(plugin, next)
      setPd(next)
    } finally { setBusy(false) }
  }

  // ===== 农场·智能分批 + 键盘流 =====
  const [smartBatch, setSmartBatch] = useState(false)
  const [kbMode, setKbMode] = useState(false)
  const [kbIndex, setKbIndex] = useState(0)
  const cardRefs = useRef<(HTMLDivElement | null)[]>([])
  const inboxGroups = useMemo(() => computeInboxGroups(filteredInbox), [filteredInbox])
  const flatInbox = smartBatch ? inboxGroups.flatMap((g) => g.items) : filteredInbox
  const kbList = flatInbox
  const pickToField = async (id: string) => {
    if (busy) return
    const next = computeNextFieldPicked(pd, fieldPicked, id)
    await savePasture(plugin, next)
    setPd(next)
  }

  const enterPasture = async (id: string) => {
    if (busy) return
    setBusy(true)
    try {
      const next = withFlow(computeEnterPasturePatch(pd, pastureIds, id), 'gate1', id)
      await savePasture(plugin, next)
      setPd(next)
      new Notice('已送去复筛')
    } finally { setBusy(false) }
  }

  useEffect(() => {
    if (!kbMode) return
    const handler = (e: KeyboardEvent) => {
      const ae = document.activeElement as HTMLElement | null
      if (ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' || ae.isContentEditable)) return
      if (isModalOpen()) return
      if (kbList.length === 0) return
      const cur = kbList[kbIndex]
      const move = (d: number) => setKbIndex((i) => Math.max(0, Math.min(kbList.length - 1, i + d)))
      switch (e.key) {
        case 'ArrowDown': case 'j': e.preventDefault(); move(1); break
        case 'ArrowUp': case 'k': e.preventDefault(); move(-1); break
        case 'Enter': case 'r': case 'm': if (cur) toggleRipe(cur.b.id); e.preventDefault(); break
        // T3.1：e = 就地编辑；没注入 onEdit（降级）时才跳原文改
        case 'e': if (cur) { if (onEdit) onEdit(cur.b); else onNavigate(cur.b.filePath, cur.b.lineNumber, cur.b.id) } break
        case 'a': if (cur) enterPasture(cur.b.id); break
        case 'p': if (cur) pickToField(cur.b.id); break
        case 'd': case 'x': if (cur) discardBlock(cur.b.id); break
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [kbMode, kbList, kbIndex, toggleRipe, enterPasture, discardBlock, onNavigate, pickToField])
  useEffect(() => {
    if (kbMode) cardRefs.current[kbIndex]?.scrollIntoView({ block: 'nearest' })
  }, [kbIndex, kbMode])
  useEffect(() => {
    if (kbList.length === 0) { if (kbIndex !== 0) setKbIndex(0); return }
    if (kbIndex > kbList.length - 1) setKbIndex(kbList.length - 1)
  }, [kbList.length, kbIndex])

  // 定时自动入牧场：成熟标记满 autoRipenDays 天的卡自动迁入（仅真有到期卡才落盘；迁移后 due=0 不会循环）
  useEffect(() => {
    const days = (pd.autoRipenDays && pd.autoRipenDays > 0) ? pd.autoRipenDays : defaultRipenDays
    const ids = computeDueRipeMarks(pd, days)
    if (ids.length === 0) return
    // 同上：基于 pdRef 最新值构造，避免与耕作打卡等同帧写入互相覆盖
    const next = computeAutoPasturePatch(pdRef.current, ids)
    pdRef.current = next
    savePasture(plugin, next).then(() => { setPd(next); new Notice(ids.length + ' 块已到期自动进复筛') })
  }, [pd, plugin])

  // ===== 牧场 · 二次筛选（沉淀）=====
  // 自动入栏 / 田野晋升只说明「进了池子」，不等于你审过；
  // 所以所有卡默认都是「待你过手」，点过「<UiIcon name="star" size={12} />标为沉淀」才算二次筛选完成。
  // <UiIcon name="alert-triangle" size={12} />这个集合必须在 pastureBlocks 之前定义：沉淀池现在是**独立真源**，见下方注释。
  const curatedSet = useMemo(() => new Set(pd.pastureCurated ?? []), [pd.pastureCurated])
  const pastureMeta = useMemo(() => {
    const map = new Map<string, { paths: string[]; source: 'auto' | 'field' }>()
    for (const [id, why] of pastureInfo) {
      const paths: string[] = []
      if (why.includes('rating')) paths.push('rating')
      if (why.includes('favorite')) paths.push('favorite')
      if (why.includes('ref')) paths.push('ref')
      if (why.includes('fruit')) paths.push('fruit')
      if (why.includes('health')) paths.push('health')
      if (why.includes('field')) paths.push('field')
      if (why.includes('plan')) paths.push('plan')
      if (why.includes('star')) paths.push('star')
      const source = paths.length === 1 && paths[0] === 'field' ? 'field' : 'auto'
      map.set(id, { paths, source })
    }
    return map
  }, [pastureInfo])
  // 沉淀池是**独立真源**：被你 <UiIcon name="star" size={12} />确认过的卡，即使不再命中实时入池条件也留在池内。
  // 否则评分下调 / 引用数下降时，沉淀名单里还留着 id、卡片却已不在池中（"成员会漂"）——
  // 沉淀的意义就在于"我审过了"，不该被规则变化推翻。
  const pastureBlocks = useMemo(
    () => activeBlocks.filter((b) => pastureInfo.has(b.id) || curatedSet.has(b.id)),
    [activeBlocks, pastureInfo, curatedSet],
  )
  const plannedIdSet = useMemo(() => new Set((pd.plannedRefs ?? []).map((r) => r.blockId)), [pd.plannedRefs])
  const pastureReserve = useMemo(() => pastureBlocks.filter((b) => !plannedIdSet.has(b.id)), [pastureBlocks, plannedIdSet])
  const pasturePlanned = useMemo(() => pastureBlocks.filter((b) => plannedIdSet.has(b.id)), [pastureBlocks, plannedIdSet])
  const workshopQueueSet = useMemo(() => new Set((pd.workshopQueue ?? []).map((x) => (typeof x === 'string' ? x : x.id))), [pd.workshopQueue])
  // decayed: referenced>=2 but stale>30d and not in workshop queue; demote from intake
  const decayedSet = useMemo(() => {
    const s = new Set<string>()
    for (const x of pastureReserve) {
      if (curatedSet.has(x.id)) continue // 沉淀过的卡是资产，不因闲置被自动降级出待分流
      if ((x.referenceCount ?? 0) >= 2 && !workshopQueueSet.has(x.id) && (Date.now() - (x.fileModifiedAt ?? 0)) / 86400000 > 30) s.add(x.id)
    }
    return s
  }, [pastureReserve, workshopQueueSet])
  const pastureReserveActive = useMemo(() => pastureReserve.filter((b) => !decayedSet.has(b.id)), [pastureReserve, decayedSet])
  // 牧场是二次筛选地，池内卡有两个去向：<UiIcon name="package" size={12} />待分流（→工坊合成） / <UiIcon name="shopping-cart" size={12} />待交易（→集市引用）
  // 待交易 = 已挂「计划引用」牌、但集市还没给它归方向（尚未成交）的池内卡
  const pastureTradeList = useMemo(
    () => pastureReserveActive.filter((b) => !!(b as any).planToCite || ((b.tags ?? []).includes(PLAN_TAG))),
    [pastureReserveActive],
  )
  const pastureTradeSet = useMemo(() => new Set(pastureTradeList.map((b) => b.id)), [pastureTradeList])
  // ===== 牧场 · 二次筛选（沉淀）=====
  // curatedSet 已在 pastureBlocks 之前定义（沉淀池是独立真源，池内成员要能引用它）。
  const curatedCount = useMemo(() => pastureReserveActive.filter((b) => curatedSet.has(b.id)).length, [pastureReserveActive, curatedSet])
  const pendingCurateCount = useMemo(() => pastureReserveActive.filter((b) => !curatedSet.has(b.id)).length, [pastureReserveActive, curatedSet])
  // 「待分流」＝ 既没进工坊队列、也没挂集市引用牌 —— 全库唯一的待处理真源
  // （此前存在 4 套口径：牧场/工坊两套完全恒等，集市与首页建议各宽一档，数字互相打架）
  // 口径已下沉为纯函数 computePendingDispatchIds，供时光信面板与后续中转站复用同一套。
  const pendingDispatchIds = useMemo(
    () => computePendingDispatchIds(pastureReserveActive, workshopQueueSet, pastureTradeSet),
    [pastureReserveActive, workshopQueueSet, pastureTradeSet],
  )
  // 同步到 plugin：不打开本视图的面板（如时光信）也能读到同一个数 ——
  // 此前它们拿不到而硬编码 0，「牧场待分流」永远显示 0。
  useEffect(() => {
    ;(plugin as unknown as { fmPendingDispatchIds?: string[] }).fmPendingDispatchIds = pendingDispatchIds
  }, [plugin, pendingDispatchIds])
  // 今日工作台（2026-11-16）：沿用同一「算好后同步给外部面板」模式，避免首页另算一套口径。
  useEffect(() => {
    ;(plugin as any).fmPendingCurateCount = pendingCurateCount
    ;(plugin as any).fmCuratedCount = curatedCount
  }, [plugin, pendingCurateCount, curatedCount])

  // ===== 中转站（只读监控）=====
  // 各处都有自己的中转/滞留机制（成熟等待、丢弃可找回、鱼缸暂养、工坊队列、稍后暂存……），
  // 语义各不相同、不能合并；但散在各处时"哪里卡住了"根本看不出来。这里只做**只读汇总**：
  // 把滞留项按最久等待时长排到首页，点一下跳到对应页面去处理，不接管任何一处的逻辑。
  const toggleCurated = async (id: string) => {
    if (busy) return
    setBusy(true)
    try {
      const base = pdRef.current
      const cur = base.pastureCurated ?? []
      const patched: PastureData = { ...base, pastureCurated: cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id] }
      // 只记"过"，撤回不记（同 gate1 的口径）
      const next: PastureData = cur.includes(id) ? patched : withFlow(patched, 'gate2', id)
      pdRef.current = next
      await savePasture(plugin, next)
      setPd(next)
    } finally { setBusy(false) }
  }
  /** 已用于产物的原料块 id 集合：来源 ① workshopHistory ② 实际被产物引用的块（citeMap 兜底） */
  const usedBlockIds = useMemo(() => {
    const ids = new Set<string>()
    for (const h of (pd.workshopHistory ?? [])) {
      for (const id of (h.blockIds ?? [])) ids.add(id)
    }
    // 兜底：workshopHistory 丢失/未写时，扫描实际产物中的引用反向判定
    if (citeMap) {
      Object.keys(citeMap).forEach((id) => ids.add(id))
    }
    return ids
  }, [pd.workshopHistory, citeMap])

  const [pathFilter, setPathFilter] = useState<string>('all')
  /**
   * 途径组内多选（组内 OR，与状态/质量/来源组 AND）。
   * 2026-11-21：此前「状态」和「进入途径」共用 pathFilter 这一个单值 ——
   * 选了「待复筛」就再也点不动某个途径（一选就把状态顶掉），跨维度叠加根本做不到。
   */
  const [pathTags, setPathTags] = useState<string[]>([])
  const [srcFilter, setSrcFilter] = useState<string>('all')
  const [pastureSearch, setPastureSearch] = useState('')
  const [pastureSort, setPastureSort] = useState<'created' | 'health' | 'source'>('created')
  const [pastureMenu, setPastureMenu] = useState<string | null>(null)

  // ===== 计划引用（插件内存储，不污染文档） =====
  // 2026-11-16 口径同源：landedMap 原本定义在下方 ~2787，导致上方良田主列表筛选时拿不到，
  // 只能排除 workshopQueue 一项，与 pasture.tsx 的 isDispatched 三出口口径不一致。
  // 依赖 pd(108) / citeMap(275) 均在本段之前定义，故整段上移到此，不改变语义。
  const plannedRefs = useMemo(() => pd.plannedRefs ?? [], [pd.plannedRefs])
  const softUsedIds = useMemo(() => {
    const s = new Set<string>()
    for (const r of plannedRefs) {
      if (r.docPath && app.vault.getAbstractFileByPath(r.docPath)) s.add(r.blockId)
    }
    return s
  }, [plannedRefs, app])
  const landedMapStrict = useMemo(
    () => landedByPlannedRef(plannedRefs, citeMap),
    [plannedRefs, citeMap]
  )
  const isCitedBlock = (blockId: string): boolean => {
    if (landedMapStrict.get(blockId)) return true
    const back = citeMap?.[blockId]?.back ?? []
    if (back.length > 0) return true
    return !citeMap ? softUsedIds.has(blockId) : false
  }
  const landedMap = useMemo(() => {
    const m = new Map<string, boolean>()
    for (const r of plannedRefs) if (r.blockId) m.set(r.blockId, isCitedBlock(r.blockId))
    return m
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plannedRefs, citeMap, softUsedIds])

  // ===== V7.2 新页面共享派生（2026-12-30 · 豆包工作）=====
  const citedSet = useMemo(() => {
    const s = new Set<string>()
    for (const [id, v] of landedMap) if (v) s.add(id)
    for (const b of blocks) {
      if ((citeMap?.[b.id]?.back?.length ?? 0) > 0) s.add(b.id)
    }
    return s
  }, [landedMap, citeMap, blocks])
  const backCountMap = useMemo(() => {
    const m = new Map<string, number>()
    for (const b of blocks) {
      const n = Math.max((citeMap?.[b.id]?.back?.length ?? 0), b.referenceCount ?? 0)
      if (n > 0) m.set(b.id, n)
    }
    return m
  }, [citeMap, blocks])
  const fixedThemes = useMemo(() => new Set(blocks.filter((b) => b.isStar).map((b) => b.id)), [blocks])
  const taskDoneSet = useMemo(() => new Set(pd.taskDoneIds ?? []), [pd.taskDoneIds])
  const discardedIds = useMemo(() => new Set((pd.discarded ?? []).map((d) => d.id)), [pd.discarded])
  const archivedSet = useMemo(() => new Set(archivedIds), [archivedIds])
  const skippedSet = useMemo(() => new Set(pd.skippedIds ?? []), [pd.skippedIds])
  // 计划引用集合 = 手写 #计划引用 / 动态标记 ∪ 侧车 plannedRefs（两路都要进引用页，否则手写目标会漏）
  const citationBlocks = useMemo(() => {
    const seen = new Set<string>()
    const out: HighlightBlock[] = []
    for (const b of activeBlocks) {
      if (isCitationPlanned(b) || plannedIdSet.has(b.id)) { if (!seen.has(b.id)) { seen.add(b.id); out.push(b) } }
    }
    return out
  }, [activeBlocks, plannedIdSet])
  const allPlannedSet = useMemo(() => new Set([...plannedIdSet, ...citationBlocks.map((b) => b.id)]), [plannedIdSet, citationBlocks])
  const refById = useMemo(() => {
    const m = new Map<string, PlannedRef>()
    for (const r of plannedRefs) if (r.blockId) m.set(r.blockId, r)
    return m
  }, [plannedRefs])
  const basenameOf = (p: string) => (p || '').split('/').pop()?.replace(/\.md$/i, '') || ''
  const docTitle = useCallback((path: string) => basenameOf(path) || path, [])
  const resolveDocTarget = useCallback((b: HighlightBlock): string | null => {
    const ref = refById.get(b.id)
    if (ref?.docPath) return ref.docPath
    const targets = extractCitationTargets(b.content)
    for (const t of targets) {
      const direct = app.vault.getAbstractFileByPath(t)
      if (direct) return t
      const dest = app.metadataCache.getFirstLinkpathDest(t, b.filePath || '')
      if (dest) return dest.path
      const hit = app.vault.getMarkdownFiles().find((f) => f.basename === t || f.path.replace(/\.md$/i, '') === t)
      if (hit) return hit.path
    }
    return null
  }, [refById, app])
  const docCandidates = useMemo<CitationDocCandidate[]>(() => {
    if (activeTab !== 'market') return []
    const wf = plugin.settings.workshopFolder || '田野牧场/文章库'
    try {
      return app.vault.getMarkdownFiles()
        .map((f) => ({ path: f.path, title: f.basename, mtime: f.stat?.mtime ?? 0, isWriting: f.path.startsWith(wf) }))
        .sort((a, b) => Number(b.isWriting) - Number(a.isWriting) || b.mtime - a.mtime)
        .slice(0, 120)
    } catch { return [] }
  }, [activeTab, app, plugin.settings.workshopFolder, blocks])

  // 引用衰减：被引用(>=2)但长期未动(>30天)且未入加工区的卡降权沉底，避免短期热门长期占池

  const pastureReserveFiltered = useMemo(() => {
    let list = filterPastureReserve(pastureReserveActive, { workshopQueueSet, pastureTradeSet, landedMap })
    if (pathFilter === 'treasure') list = list.filter((b) => (healthScoreMap.get(b.id) ?? 0) >= 85)
    else if (pathFilter === 'curate') list = list.filter((b) => !curatedSet.has(b.id))
    else if (pathFilter === 'curated') list = list.filter((b) => curatedSet.has(b.id))
    else if (pathFilter === 'trade') list = pastureReserveActive.filter((b) => pastureTradeSet.has(b.id))
    else if (pathFilter === 'plan') list = pasturePlanned
    else if (pathFilter !== 'all') list = list.filter((b) => (pastureMeta.get(b.id)?.paths ?? []).includes(pathFilter))
    // 途径组：组内 OR（任一命中），与上面的状态/质量组是 AND
    if (pathTags.length > 0) {
      list = list.filter((b) => {
        const ps = pastureMeta.get(b.id)?.paths ?? []
        return pathTags.some((k) => ps.includes(k))
      })
    }
    if (srcFilter === 'auto') list = list.filter((b) => pastureMeta.get(b.id)?.source === 'auto')
    else if (srcFilter === 'field') list = list.filter((b) => pastureMeta.get(b.id)?.source === 'field')
    const q = pastureSearch.trim().toLowerCase()
    if (q) {
      list = list.filter((b) => {
        const hay = ((b.title ?? '') + ' ' + (b.content ?? '') + ' ' + (b.tags ?? []).join(' ') + ' ' + b.id).toLowerCase()
        return hay.includes(q)
      })
    }
    const sorted = [...list].sort((a, b) => {
      const da = decayedSet.has(a.id) ? 1 : 0
      const db = decayedSet.has(b.id) ? 1 : 0
      if (da !== db) return da - db
      if (pastureSort === 'health') return (healthScoreMap.get(b.id) ?? 0) - (healthScoreMap.get(a.id) ?? 0)
      if (pastureSort === 'source') {
        const sa = pastureMeta.get(a.id)?.source === 'auto' ? 0 : 1
        const sb = pastureMeta.get(b.id)?.source === 'auto' ? 0 : 1
        if (sa !== sb) return sa - sb
        return (b.createdAt ?? 0) - (a.createdAt ?? 0)
      }
      return (b.createdAt ?? 0) - (a.createdAt ?? 0)
    })
    return sorted
  }, [pastureReserve, pastureMeta, pathFilter, pathTags, srcFilter, pastureSearch, pastureSort, decayedSet, healthScoreMap, workshopQueueSet, pastureTradeSet, landedMap, pastureReserveActive, pasturePlanned, curatedSet])
  /**
   * 往块的 callout 行尾追加一个 #标签。
   * 铁律（T3.1 规则 1）：**只动正文那一行，绝不碰 `> ^hl-<id>` 锚点行** ——
   * id 是 ripeMarks / discarded / pastureIds / pastureCurated 的唯一钥匙，锚点一丢状态全断。
   * 计划引用与 T3.2「过时补主题」共用这一套写法，避免两份复制漂移。
   */
  const appendTagToBlock = async (id: string, tag: string) => {
    const cleanTag = String(tag || '').replace(/^#+/, '').trim()
    if (!cleanTag) return
    const b = plugin.blocks.find((x) => x.id === id)
      || ((plugin as any).paragraphMarks || []).find((x: HighlightBlock) => x.id === id)
    if (!b || !b.filePath) return
    if ((b as any).sourceKind === 'paragraph' && typeof (plugin as any).saveCitationItem === 'function' && cleanTag === PLAN_TAG) {
      const today = new Date(); const p2 = (n: number) => String(n).padStart(2, '0')
      await (plugin as any).saveCitationItem({ kind: 'paragraph', id, filePath: b.filePath, lineNumber: b.lineNumber, planned: true, date: b.markDate || `${today.getFullYear()}-${p2(today.getMonth() + 1)}-${p2(today.getDate())}`, note: b.markNote || '', target: b.targetDoc || '' })
      await (plugin as any).updateViews?.()
      return
    }
    const file = app.vault.getAbstractFileByPath(b.filePath)
    if (!(file instanceof TFile)) return
    const rawId = id.startsWith('hl-') ? id.slice(3) : id
    await withFileWriteLock(file.path, async () => {
      await app.vault.process(file, (data: string) => {
        const lines = data.split(String.fromCharCode(10))
        for (let i = 0; i < lines.length; i++) {
          if (lines[i].trim().startsWith('> ^hl-' + rawId)) {
            const cIdx = i - 1
            if (cIdx >= 0 && !lines[cIdx].includes('#' + cleanTag)) {
              lines[cIdx] = lines[cIdx].replace(/\s+$/, '') + ' #' + cleanTag
            }
            break
          }
        }
        return lines.join(String.fromCharCode(10))
      })
    })
  }
  const ensurePlanTag = async (id: string) => appendTagToBlock(id, PLAN_TAG)
  const removePlanTag = async (id: string) => {
    const b = plugin.blocks.find((x) => x.id === id)
      || ((plugin as any).paragraphMarks || []).find((x: HighlightBlock) => x.id === id)
    if (!b || !b.filePath) return
    if ((b as any).sourceKind === 'paragraph' && typeof (plugin as any).saveCitationItem === 'function') {
      await (plugin as any).saveCitationItem({ kind: 'paragraph', id, filePath: b.filePath, lineNumber: b.lineNumber, planned: false })
      await (plugin as any).updateViews?.()
      return
    }
    const file = app.vault.getAbstractFileByPath(b.filePath)
    if (!(file instanceof TFile)) return
    const rawId = id.startsWith('hl-') ? id.slice(3) : id
    await withFileWriteLock(file.path, async () => {
      await app.vault.process(file, (data: string) => {
        const lines = data.split(String.fromCharCode(10))
        for (let i = 0; i < lines.length; i++) {
          if (lines[i].trim().startsWith('> ^hl-' + rawId)) {
            const cIdx = i - 1
            if (cIdx >= 0) {
              const nl = lines[cIdx].replace('#' + PLAN_TAG, '').replace(/\s+/g, ' ').trim()
              lines[cIdx] = nl
            }
            break
          }
        }
        return lines.join(String.fromCharCode(10))
      })
    })
  }
  const moveOutPasture = async (id: string) => {
    if (busy) return
    const wasField = pastureIds.includes(id)
    const next: PastureData = {
      ...pd,
      pastureIds: pastureIds.filter((x) => x !== id),
      pastureExcluded: wasField ? (pd.pastureExcluded ?? []) : Array.from(new Set([...(pd.pastureExcluded ?? []), id])),
      // 移出牧场 ≠ 已处理：不解除 taskDoneIds 会让这张卡既不在牧场、也回不了农场收件箱，
      // 还会被 stats.processed 计入「已处理」，等于凭空消失再也找不回来。
      taskDoneIds: (pd.taskDoneIds ?? []).filter((x) => x !== id),
    }
    await savePasture(plugin, next)
    setPd(next)
    new Notice(wasField ? '已退回初筛（初筛直留卡）' : '已退回初筛（已加入黑名单，满足条件将不再自动过闸）')
  }
  const setQueue = (next: string[]) => {
    const n2: PastureData = { ...pd, workshopQueue: next.map((id) => ({ id, at: Date.now() })) }
    setSelected(next)
    setPd(n2)
    void savePasture(plugin, n2)
  }
  const addToWorkshop = (ids: string[]) => {
    if (!ids || ids.length === 0) return
    const merged = Array.from(new Set([...selected, ...ids]))
    setQueue(merged)
    new Notice('已加入加工区原料队列：' + Array.from(new Set(ids)).length + ' 张（到加工坊与其它卡拼接成新创作）')
  }

  /** 牧场另一条出路：把池内卡挂上「计划引用」牌送集市，等待被引用（= 待交易） */
  const sendToMarket = async (ids: string[]) => {
    const uniq = Array.from(new Set(ids || []))
    if (uniq.length === 0 || busy) return
    setBusy(true)
    try {
      let n = 0
      for (const id of uniq) {
        const b = blocks.find((x) => x.id === id)
        if (!b) continue
        if (!(b as any).planToCite) { await plugin.togglePlanToCite(id); n++ }
      }
      new Notice(n > 0 ? '已挂上待交易牌 ' + n + ' 张，到集市「待定方向」里归入方向即成交' : '这些卡已在待交易队列中')
    } finally { setBusy(false) }
  }

  /**
   * 卡片全文预览模态 —— 全卡片统一的「点卡片看全文」入口（通过 BlockPreviewCtx 下发）。
   * 不离开当前页面；「定位原文 / 编辑」降级为模态内的显式按钮，
   * 避免用户只想读一遍却被直接跳走。
   */
  const viewBlockFull = (b: HighlightBlock) => {
    const when = (t?: number) => {
      if (!t) return ''
      const d = new Date(t)
      return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
    }
    const modal = new (class extends Modal {
      onOpen() {
        applyModalLanguage(this);
        const { contentEl, modalEl } = this
        contentEl.empty()
        modalEl.addClass('fm-pv-modal')
        contentEl.createEl('div', {
          cls: 'fm-pv-title',
          text: b.title || (b.content || '').replace(/\s+/g, ' ').trim().slice(0, 40) || '（无内容）',
        })

        const meta = contentEl.createDiv({ cls: 'fm-pv-meta' })
        if (b.theme) meta.createSpan({ cls: 'fm-pv-theme', text: '#' + b.theme })
        if (b.createdAt) meta.createSpan({ text: when(b.createdAt) })
        if (b.filePath) meta.createSpan({ text: pathBasename(b.filePath) })
        if (b.id) meta.createSpan({ text: b.id })

        contentEl.createDiv({ cls: 'fm-pv-body', text: b.content || b.title || '（无内容）' })

        const bar = contentEl.createDiv({ cls: 'fm-pv-actions' })
        const goBtn = bar.createEl('button', { text: '定位原文' })
        goBtn.title = '跳转到原文所在位置'
        goBtn.onclick = () => { this.close(); onNavigate(b.filePath, b.lineNumber, b.id) }
        if (onEdit) {
          const edBtn = bar.createEl('button', { text: '编辑' })
          edBtn.title = '打开高亮块编辑对话框'
          edBtn.onclick = () => { this.close(); onEdit(b) }
        }
        const closeBtn = bar.createEl('button', { text: '关闭', cls: 'mod-cta' })
        closeBtn.onclick = () => this.close()
      }
      onClose() { this.contentEl.empty() }
    })(app)
    modal.open()
  }

  // ===== 谷仓归档 =====
  const archiveBlock = async (id: string) => {
    if (busy) return
    setBusy(true)
    try {
      const next: PastureData = {
        ...pd,
        archivedIds: Array.from(new Set([...(pd.archivedIds ?? []), id])),
        taskDoneIds: Array.from(new Set([...pd.taskDoneIds, id])),
      }
      await savePasture(plugin, next)
      setPd(next)
      new Notice('已收进旧料')
    } finally { setBusy(false) }
  }

  // 最近丢弃：派生可找回列表 + 找回 + 7 天自动清理
  const discardedMap = useMemo(() => new Map((pd.discarded ?? []).map((d) => [d.id, d.at])), [pd.discarded])
  useEffect(() => {
    const cut = () => {
      const limit = Date.now() - 7 * 86400000
      const live = (pd.discarded ?? []).filter((d) => d.at >= limit)
      if (live.length !== (pdRef.current.discarded ?? []).length) {
        // 同上：基于 pdRef 最新值构造，避免与自动入牧场等同帧写入互相覆盖
        const next = { ...pdRef.current, discarded: live }
        pdRef.current = next
        savePasture(plugin, next).then(() => setPd((p) => ({ ...p, discarded: live })))
      }
    }
    cut()
    const t = setInterval(cut, 60000)
    return () => clearInterval(t)
  }, [pd.discarded])
  /** 真正激活写作台侧栏（此前集市「<UiIcon name="file-pen" size={12} />打开写作台」只 openFile，打开的是 md 文件） */
  const openWritingDesk = () => { void (plugin as any)?.activateWritingDeskView?.() }
  /** V6.1：集市 / 资源页「去反向创作」直达 */
  const openReverseCreation = () => { void (plugin as any)?.activateReverseCreationView?.() }
  const toggleRefSel = useCallback((id: string) => {
    const adding = !refSel.includes(id)
    const b = (plugin.blocks || []).find((x: any) => x.id === id)
    new Notice(adding ? '已加入引用素材备选：' + (b?.title || b?.content?.slice(0, 12) || '卡片') : '已移出引用素材备选')
    setRefSel((prev) => prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id])
  }, [refSel, plugin])
  const handleAssignDirection = async (dir: string, blockId: string) => {
    if (busy) return
    setBusy(true)
    try {
      const existing = plannedRefs.find((r) => r.blockId === blockId)
      let dirs: string[]
      if (existing) {
        const has = existing.directions.includes(dir)
        dirs = has ? existing.directions.filter((d) => d !== dir) : [...existing.directions, dir]
      } else {
        dirs = [dir]
      }
      const rest = plannedRefs.filter((r) => r.blockId !== blockId)
      const nextRefs = dirs.length > 0 ? [...rest, { blockId, directions: dirs, docPath: existing?.docPath }] : rest
      const next: PastureData = { ...pd, plannedRefs: nextRefs }
      setPd(next)
      await savePasture(plugin, next)
      if (dirs.length > 0) await ensurePlanTag(blockId)
      else await removePlanTag(blockId)
      new Notice(dirs.includes(dir) ? '已归入方向「' + dir + '」' : '已移除方向「' + dir + '」')
    } catch (e) {
      new Notice('归入方向失败：' + (e instanceof Error ? e.message : String(e)))
      throw e
    } finally {
      setBusy(false)
    }
  }
  // 批量翻阅·稍后：持久化到 pd.skippedIds
  const onToggleSkip = useCallback(async (id: string) => {
    const cur = pd.skippedIds ?? []
    const patched: PastureData = { ...pd, skippedIds: cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id] }
    const next: PastureData = cur.includes(id) ? patched : withFlow(patched, 'park', id)
    setPd(next)
    await savePasture(plugin, next)
  }, [pd, plugin])

  const fieldPillsFn = (b: HighlightBlock): BatchBrowsePill[] => {
    const ripe = ripeSet.has(b.id)
    const picked = fieldPicked.includes(b.id)
    return [{ text: ripe ? '已留下' : (picked ? '手动挑选' : '新建'), icon: ripe ? 'clipboard-list' : (picked ? 'pin' : 'plus'), tone: ripe ? 'ripe' : (picked ? 'picked' : 'fresh') }]
  }
  const fieldOpsFn = (b: HighlightBlock) => [
    { label: ripeSet.has(b.id) ? '取消留下' : '留下', icon: ripeSet.has(b.id) ? 'undo-2' : 'clipboard-list', onClick: () => toggleRipe(b.id) },
    { label: '去复筛', icon: 'inbox', primary: true, onClick: () => enterPasture(b.id) },
    { label: '收进旧料', icon: 'archive', ghost: true, onClick: () => archiveBlock(b.id) },
    { label: '丢弃', icon: 'trash-2', danger: true, onClick: () => discardBlock(b.id) },
    { label: '编辑', icon: 'pencil', ghost: true, onClick: () => onEdit?.(b), autoNext: false },
  ]
  const pasturePillsFn = (b: HighlightBlock): BatchBrowsePill[] => {
    const out: BatchBrowsePill[] = [{ text: '备选', icon: 'clipboard-list', tone: 'fresh' }]
    if ((b.userRating ?? 0) === 3) out.push({ text: '3 分', icon: 'star', tone: 'ripe' })
    if ((b as any).isFavorite) out.push({ text: '收藏', icon: 'heart', tone: 'picked' })
    if ((b as any).isStar) out.push({ text: '星标', icon: 'badge-check', tone: 'fresh' })
    return out
  }
  const pastureOpsFn = (b: HighlightBlock) => [
    { label: '入料·送工坊', icon: 'package', primary: true, onClick: () => addToWorkshop([b.id]) },
    { label: '送集市·待交易', icon: 'shopping-cart', ghost: true, onClick: () => void sendToMarket([b.id]) },
    { label: '退回初筛', icon: 'undo-2', ghost: true, onClick: () => moveOutPasture(b.id) },
    { label: '编辑', icon: 'pencil', ghost: true, onClick: () => onEdit?.(b), autoNext: false },
  ]
  // ===== 集市（引用素材池）批量翻阅：两池合并（计划引用 + 待选去处） =====
  const directionTags = plugin?.settings?.directionTags || []
  const marketPool = useMemo(() => {
    const seen = new Set<string>()
    const out: HighlightBlock[] = []
    for (const b of blocks) if ((b as any).planToCite && !seen.has(b.id)) { seen.add(b.id); out.push(b) }
    for (const b of pastureReserve) if (!seen.has(b.id)) { seen.add(b.id); out.push(b) }
    return out
  }, [blocks, pastureReserve])
  const marketPillsFn = (b: HighlightBlock): BatchBrowsePill[] => {
    const out: BatchBrowsePill[] = []
    if ((b as any).planToCite) out.push({ text: '计划引用', icon: 'zap', tone: 'picked' })
    else if (pastureReserve.some((x) => x.id === b.id)) out.push({ text: '待选去处', icon: 'clipboard-list', tone: 'fresh' })
    if (refSel.includes(b.id)) out.push({ text: '已选为素材', icon: 'check', tone: 'ripe' })
    const pr = plannedRefs.find((r) => r.blockId === b.id)
    if (pr?.directions?.length) out.push({ text: pr.directions[0] + (pr.directions.length > 1 ? ' +' : ''), icon: 'compass', tone: 'neutral' })
    if (out.length === 0) out.push({ text: '集市', icon: 'shopping-cart', tone: 'neutral' })
    return out
  }
  const marketOpsFn = (b: HighlightBlock) => {
    const isSel = refSel.includes(b.id)
    const ops = [
      { label: isSel ? '已选为素材' : '选为引用素材', icon: isSel ? 'check' : 'shopping-cart', primary: !isSel, onClick: () => toggleRefSel(b.id) },
    ] as { label: string; icon?: string; onClick: () => void; primary?: boolean; ghost?: boolean; danger?: boolean; autoNext?: boolean }[]
    if ((b as any).planToCite) {
      ops.push({ label: '取消计划标记', icon: 'undo-2', ghost: true, onClick: () => { if (plugin && typeof (plugin as any).togglePlanToCite === 'function') void (plugin as any).togglePlanToCite(b.id) } })
    }
    ops.push({ label: '入料', icon: 'package', ghost: true, onClick: () => addToWorkshop([b.id]) })
    // T3.1 规则 9.4：没注入 onEdit 时不许"点了没反应"——改成跳原文改，文案同步说清楚
    ops.push(onEdit
      ? { label: '编辑', icon: 'pencil', ghost: true, onClick: () => onEdit(b), autoNext: false }
      : { label: '去原文改', icon: 'arrow-up-right', ghost: true, onClick: () => onNavigate(b.filePath, b.lineNumber, b.id), autoNext: false })
    return ops
  }
  const plannedRefsLocked = !!(plugin as any).settings?.plannedRefsLock
  const refuseIfLocked = (act: any) => { if (plannedRefsLocked) { new Notice('计划引用已锁定：请先在设置中关闭「计划引用锁定」再' + act); return true } return false }
  const bindDoc = async (dir: string, docPath: string) => {
    const next: PastureData = { ...pd, plannedRefs: plannedRefs.map((r) => r.directions.includes(dir) ? { ...r, docPath } : r) }
    await savePasture(plugin, next)
    setPd(next)
    new Notice('已决定引用产出文档：' + docPath)
  }
  // 单块级决定引用（同一方向下可部分块单独绑到别的文档，覆盖方向级 docPath）
  // 2026-12-30 V7.2：手写 #计划引用 的块没有侧车记录，指派时补建记录，否则绑了也不生效
  const bindBlockDoc = async (blockId: string, docPath: string) => {
    if (!docPath && refuseIfLocked('清除单块决定引用')) return
    if (!docPath && !window.confirm('确认清除该块的决定引用文档绑定？')) return
    const exists = plannedRefs.some((r) => r.blockId === blockId)
    const nextRefs = exists
      ? plannedRefs.map((r) => r.blockId === blockId ? { ...r, docPath } : r)
      : [...plannedRefs, { blockId, directions: [], docPath }]
    const next: PastureData = { ...pd, plannedRefs: nextRefs }
    await savePasture(plugin, next)
    setPd(next)
    new Notice(docPath ? '已指派引用文章：' + docPath : '已清除该块决定引用')
  }
  // 就地新建文章并绑定（dir 非空=方向级；blockId 非空=单块级）
  const newDocAndBind = async (dir: string | null, blockId: string | null) => {
    const targetFolder = plugin.settings.workshopFolder || '田野牧场/文章库'
    // 用自建输入模态替代 window.prompt：Obsidian(Electron) 下 window.prompt 被禁用并返回 null，
    // 旧写法会让「＋ 新建并绑定…」静默失效。
    const t = (await promptTextModal(app, {
      title: '新建文章并绑定',
      hint: (dir ? '为方向「' + dir + '」' : '为该卡片') + '新建一篇产出文章，建于「' + targetFolder + '」，建好后自动打开。',
      placeholder: '输入文章标题…',
      okLabel: '新建并绑定',
    }))?.trim()
    if (!t) return
    setBusy(true)
    try {
      const folder = plugin.settings.workshopFolder || '田野牧场/文章库'
      try { await app.vault.createFolder(folder) } catch (_) {
        /* 已存在 */
        swallow('views/FieldManorView/FieldManorView:silent', _)
      }
      const safe = t.replace(/[\\/:*?"<>|#^%]/g, '_').trim() || '未命名'
      let fname = folder + '/' + safe + '.md'
      let i = 1
      while (app.vault.getAbstractFileByPath(fname)) { fname = folder + '/' + safe + '-' + (i++) + '.md' }
      const content = '# ' + t + '\n\n## 写作构想与草稿\n\n' + '\n'
      const file = await withFileWriteLock(normalizePath(fname), async () => await app.vault.create(normalizePath(fname), content))
      if (dir) await bindDoc(dir, fname)
      else if (blockId) await bindBlockDoc(blockId, fname)
      new Notice('已新建并绑定：' + fname)
      const leaf = app.workspace.getLeaf('tab')
      await leaf.openFile(file)
    } catch (e: any) { new Notice('新建并绑定失败：' + (e?.message ?? String(e))) }
    finally { setBusy(false) }
  }
  const scanCitations = async () => {
    if (scanning) return
    const sidecarIds = plannedRefs.map((r) => r.blockId)
    const tagIds = blocks.filter((b) => isCitationPlanned(b)).map((b) => b.id)
    const ids = Array.from(new Set([...sidecarIds, ...tagIds]))
    if (ids.length === 0) { setCiteMap({}); return }
    setScanning(true)
    try {
      const back = await scanBacklinks(app, ids)
      const map: Record<string, { back: string[]; out: string[] }> = {}
      for (const id of ids) {
        const b = blocks.find((x) => x.id === id)
        map[id] = {
          back: (back[id] ?? []).filter((p) => p !== b?.filePath),
          out: b ? parseOutlinks(b.content || '') : [],
        }
      }
      setCiteMap(map)
      new Notice('实际引用扫描完成（回链 + 出链）')
    } catch (e: any) { new Notice('扫描失败：' + (e?.message ?? String(e))) }
    finally { setScanning(false) }
  }
  // ===== ① citeMap 自动刷新（闭环命门）=====
  // vault 内容变动（如正文写入 ![[…#^hl-id]]）后防抖重扫，使「已经引用」实时可见
  const scanRef = useRef(scanCitations); scanRef.current = scanCitations
  const plannedRefsAutoRef = useRef(plannedRefs); plannedRefsAutoRef.current = plannedRefs
  const scanningAutoRef = useRef(scanning); scanningAutoRef.current = scanning
  const activeTabAutoRef = useRef(activeTab); activeTabAutoRef.current = activeTab
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null
    const handler = (file?: any) => {
      if (activeTabAutoRef.current !== 'market') return
      // 只在改动文件属于「已绑定文档」集合时才重扫引用，避免任意文件改动都触发全量扫描（读盘很重）
      const boundDocs = new Set((plannedRefsAutoRef.current || []).filter((r: any) => r.docPath).map((r: any) => r.docPath as string))
      if (file && boundDocs.size > 0 && !boundDocs.has(file.path)) return
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => {
        if (plannedRefsAutoRef.current.length > 0 && !scanningAutoRef.current) void scanRef.current()
      }, 1200)
    }
    const evRef = app.vault.on('modify', handler)
    return () => { if (timer) clearTimeout(timer); app.vault.offref(evRef) }
  }, [app])
  // 切回集市标签页时也重扫一次（覆盖「在别处改完回来」的场景）
  useEffect(() => {
    if (activeTab === 'market' && plannedRefs.length > 0 && !scanning) void scanRef.current()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab])
  // 进入集市（组件挂载）默认自动扫描一次实际引用，使「已经引用」无需手动点击即可见；轻量、仅扫计划引用
  // BUG 修复：原依赖数组为 []，effect 只在挂载那一帧执行，而此刻 reload() 尚未完成、
  // pd 还是初始空态 → plannedRefs.length === 0 → 条件恒为 false，这段代码**从未真正执行过**（死代码）。
  // 改为跟随 plannedRefs，并用 ref 保证「数据加载完成后只自动扫一次」，
  // 这样既修好了死代码，又不会因 pd 每次变更都重扫而打爆性能。
  const autoScannedRef = useRef(false)
  useEffect(() => {
    if (autoScannedRef.current) return
    if (plannedRefs.length > 0 && !scanning) {
      autoScannedRef.current = true
      void scanCitations()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plannedRefs.length, scanning])
  // T2.2：全景七格 + 区域表已删（T2.4 用「六格 + 三率」两张卡取代）。
  // 删除理由：七格是"每个模块一个数字"，用户读完仍不知道"今天该动哪一步"；
  // 六格按七态排，读法固定（河三 + 田三），且与水位自检同源。

  // 单卡状态信号集：注入 Context，供所有 ManorCard 渲染唯一一套"七态"徽标（定义见 taxonomy.ts）
  const lifecycleSets = useMemo<CardLifecycleSets>(() => ({
    ripeSet,
    pastureSet: new Set(pastureIds),
    workshopSet: new Set(selected ?? []),
    usedSet: usedBlockIds,
    landedSet: landedMap ? new Set(Array.from(landedMap.keys())) : new Set<string>(),
    reviewedSet: fruitIds,
    curatedSet,
    skippedSet: new Set(pd.skippedIds ?? []),
    releasedSet: new Set(Array.from(discardedMap.keys()).filter((id) => !rebornIds.includes(id))),
    newSet: new Set(inbox.map((it) => it.b.id)),
  }), [ripeSet, pastureIds, selected, usedBlockIds, landedMap, fruitIds, curatedSet, pd.skippedIds, discardedMap, rebornIds, inbox])

  /**
   * T2.1 七态派生 + 水位自检：一块只进一个桶，河 + 田 + 出口 = 活跃块总数。
   * 不平就**不许静默画条**——控制台喊 `[水位不平]`，界面标「数据待校准」，
   * 否则少算的那一块会被当成"丢了"。
   */
  const waterLevel = useMemo(
    () => deriveWaterLevel(activeBlocks.map((b) => b.id), lifecycleSets),
    [activeBlocks, lifecycleSets],
  )
  useEffect(() => {
    if (!waterLevel.ok) console.warn(formatWaterLevelIssue(waterLevel))
  }, [waterLevel])

  /**
   * T6.1 水情三态：近 90 天每日进料数 → 汛/平/枯。
   * 进料口径用块的 `createdAt`（当日新增），不是"过闸"——断流说的是"没有新东西进来"。
   * 状态切换受 3 天冷却约束，所以要把结果落盘（`pd.waterState`）。
   */
  const waterInfo = useMemo(() => {
    const now = Date.now()
    const dayMs = 86400000
    const daily = new Array(90).fill(0) as number[]
    for (const b of blocks) {
      const t = b.createdAt ?? 0
      if (!t) continue
      const idx = Math.floor((now - t) / dayMs)
      if (idx >= 0 && idx < 90) daily[idx] += 1
    }
    return deriveWaterState({ daily, current: pd.waterState, changedAt: pd.waterChangedAt, now })
  }, [blocks, pd.waterState, pd.waterChangedAt])

  /**
   * 汛期的第一个真实界面切换：初筛一屏收到 5 块。
   * 来得多的时候，一屏 24 张没意义（人只会往下滚），5 张刚好"连判一轮"；
   * 离开汛期再恢复原值，不把用户的偏好改掉。
   */
  const prevWinRef = useRef<number | null>(null)
  useEffect(() => {
    if (waterInfo.state === 'flood') {
      if (prevWinRef.current === null) prevWinRef.current = fieldWin
      if (fieldWin !== 5) setFieldWin(5)
    } else if (prevWinRef.current !== null) {
      setFieldWin(prevWinRef.current)
      prevWinRef.current = null
    }
    // 只在状态切换时动手：fieldWin 变化不该反过来触发
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waterInfo.state])

  // 水情变了才落盘（冷却期内不动）；写回后 pd 更新，下一轮条件不成立，不会循环
  useEffect(() => {
    if (waterInfo.cooled) return
    if (pd.waterState === waterInfo.raw) return
    const next = { ...pd, waterState: waterInfo.raw, waterChangedAt: Date.now() }
    pdRef.current = next
    void savePasture(plugin, next)
    setPd(next)
  }, [waterInfo.raw, waterInfo.cooled, pd])

  // Context 的 value 每次渲染新建对象 → 所有订阅 BlockPreviewCtx 的 ManorCard 无条件重渲染。
  // 用 ref 持有最新实现，value 本身只建一次。
  const viewBlockFullRef = useRef(viewBlockFull)
  viewBlockFullRef.current = viewBlockFull
  const previewCtxValue = useMemo(() => ({ open: (b: any) => viewBlockFullRef.current(b) }), [])

  const onFlowbarKeyDown = (ev: React.KeyboardEvent<HTMLElement>) => {
    if (ev.key !== 'ArrowRight' && ev.key !== 'ArrowLeft' && ev.key !== 'Home' && ev.key !== 'End') return
    const stops = Array.from(ev.currentTarget.querySelectorAll<HTMLButtonElement>('.fm-flowbar-stop'))
    if (stops.length === 0) return
    const cur = Math.max(0, stops.indexOf(document.activeElement as HTMLButtonElement))
    const next = ev.key === 'Home' ? 0 : ev.key === 'End' ? stops.length - 1
      : ev.key === 'ArrowRight' ? (cur + 1) % stops.length : (cur - 1 + stops.length) % stops.length
    ev.preventDefault()
    stops[next].click()
    window.requestAnimationFrame(() => {
      document.querySelectorAll<HTMLButtonElement>('.field-manor-view-container .fm-flowbar-stop')[next]?.focus()
    })
  }

  const skimBatchPool = pastureBlocks.length > 0 ? pastureBlocks : activeBlocks
  const skimPillsFn = (b: HighlightBlock): BatchBrowsePill[] => {
    const out: BatchBrowsePill[] = []
    if (b.theme) out.push({ text: b.theme, icon: 'sparkles', tone: 'neutral' })
    if (isCitationPlanned(b) || plannedIdSet.has(b.id)) out.push({ text: '计划引用', icon: 'pin', tone: 'ripe' })
    if (curatedSet.has(b.id)) out.push({ text: '已留用', icon: 'star', tone: 'picked' })
    if (out.length === 0) out.push({ text: '未整理', icon: 'file-text', tone: 'fresh' })
    return out
  }
  const skimOpsFn = (b: HighlightBlock) => {
    const planned = isCitationPlanned(b) || plannedIdSet.has(b.id)
    const curated = curatedSet.has(b.id)
    return [
      { label: curated ? '取消留用' : '留用', icon: curated ? 'star' : 'check', onClick: () => { void toggleCurated(b.id) } },
      { label: planned ? '取消引用' : '计划引用', icon: planned ? 'undo-2' : 'pin', onClick: () => { void togglePlanForBlock(b.id) } },
      ...(onEdit
        ? [{ label: '编辑', icon: 'pencil', primary: true, ghost: true, onClick: () => onEdit(b), autoNext: false }]
        : [{ label: '去原文', icon: 'arrow-up-right', primary: true, ghost: true, onClick: () => onNavigate(b.filePath, b.lineNumber, b.id), autoNext: false }]),
      { label: '稍后', icon: 'clock', ghost: true, onClick: () => { void onToggleSkip(b.id) } },
    ]
  }

  return (
    <CardLifecycleCtx.Provider value={lifecycleSets}>
    <BlockPreviewCtx.Provider value={previewCtxValue}>
    <div  className="field-manor-view-container" data-tab={activeTab} data-density={cardDensity}>
      {pastureMenu && <div className="fm-backdrop" onClick={() => setPastureMenu(null)} />}
      {/* 2026-11-21：原来的左侧 72px「七态水位」竖尺已下线（用户：那列竖着的胶囊去掉）。
          七态数字没有丢，改成首页一张「块都在哪一步」的流程卡片（见下方 fm-map），
          数字仍取 waterLevel.counts（与首页六格、自检同源）。 */}
      <div className="fm-gauge-body">
      {/* V6.1 五页签：首页（仪表盘）/ 筛选 / 资源 / 集市 / 冷区（替代旧河/闸/田/工坊/集市位置条） */}
      <nav className="fm-flowbar fm-tabs" aria-label="大河田野页签" onKeyDown={onFlowbarKeyDown}>
        {FM_TABS.map((s, i) => (
          <React.Fragment key={s.key}>
            {i > 0 && <span className="fm-flowbar-arrow" aria-hidden><UiIcon name="chevron-right" size={12} /></span>}
            <button
              type="button"
              className={'fm-flowbar-stop' + (activeTab === s.key ? ' is-current' : '')}
              aria-current={activeTab === s.key ? 'page' : undefined}
              title={s.hint}
              onClick={() => goTab(s.key)}
            ><UiIcon name={s.icon} size={13} /> {s.label}</button>
          </React.Fragment>
        ))}
      </nav>
      {/* V7.2 翻阅（默认首页）：打开即一张随机可读卡，零配置；资源池为空时自动落全库 */}
      {activeTab === 'skim' && (
        <SkimPanel
          blocks={activeBlocks}
          poolBlocks={pastureBlocks}
          curatedSet={curatedSet}
          plannedIdSet={plannedIdSet}
          busy={busy}
          onEdit={(b) => onEdit?.(b)}
          onNavigate={(b) => onNavigate(b.filePath, b.lineNumber, b.id)}
          onToggleCurated={toggleCurated}
          onTogglePlan={async (id) => { await togglePlanForBlock(id) }}
          onToggleSkip={onToggleSkip}
          onOpenBatch={() => setBatch({ open: true, mode: 'skim' })}
          onGoFilter={() => goTab('filter')}
          onGoPool={() => goTab('resource')}
        />
      )}

      {/* <UiIcon name="sun" size={12} />知识节气 tab：看板 + 每日记录 + 成果墙 + 成就殿堂 */}
      {batch.open && (
        <FieldManorBatchBrowse
          mode={batch.mode}
          blocks={batch.mode === 'field' ? fieldCandidates : batch.mode === 'market' ? marketPool : batch.mode === 'skim' ? skimBatchPool : pastureReserveFiltered}
          onClose={() => setBatch({ open: false, mode: 'field' })}
          getPills={batch.mode === 'field' ? fieldPillsFn : batch.mode === 'market' ? marketPillsFn : batch.mode === 'skim' ? skimPillsFn : pasturePillsFn}
          getOps={batch.mode === 'field' ? fieldOpsFn : batch.mode === 'market' ? marketOpsFn : batch.mode === 'skim' ? skimOpsFn : pastureOpsFn}
          filterOptions={batch.mode === 'market'
            ? [{ key: 'all', label: '全部' }, { key: 'plan', label: '计划引用' }, { key: 'selected', label: '已选' }, { key: 'directed', label: '已定方向' }]
            : batch.mode === 'field'
              ? [{ key: 'all', label: '全部' }, { key: 'ripe', label: '留下' }, { key: 'raw', label: '未留下' }, { key: 'picked', label: '我挑' }]
              : batch.mode === 'skim'
                ? [{ key: 'all', label: '全部' }, { key: 'curated', label: '已留用' }, { key: 'planned', label: '计划引用' }]
                : [{ key: 'all', label: '全部' }, { key: 'rated', label: '3 分' }, { key: 'fav', label: '收藏' }, { key: 'trade', label: '待交易' }]}
          filterFn={batch.mode === 'market'
            ? (b, k) => k === 'plan' ? !!(b as any).planToCite : k === 'selected' ? refSel.includes(b.id) : k === 'directed' ? ((plannedRefs.find((r) => r.blockId === b.id)?.directions?.length) ?? 0) > 0 : true
            : batch.mode === 'field'
              ? (b, k) => k === 'ripe' ? ripeSet.has(b.id) : k === 'raw' ? !ripeSet.has(b.id) : k === 'picked' ? fieldPicked.includes(b.id) : true
              : batch.mode === 'skim'
                ? (b, k) => k === 'curated' ? curatedSet.has(b.id) : k === 'planned' ? (isCitationPlanned(b) || plannedIdSet.has(b.id)) : true
                : (b, k) => k === 'rated' ? (b.userRating ?? 0) === 3 : k === 'fav' ? !!(b as any).isFavorite : k === 'trade' ? pastureTradeSet.has(b.id) : true}
          directions={batch.mode === 'skim' ? undefined : directionTags}
          onAssignDirection={(blockId, dir) => handleAssignDirection(dir, blockId)}
          skippedIds={pd.skippedIds ?? []}
          onToggleSkip={onToggleSkip}
          shuffleDefault={batch.mode === 'skim' || batch.mode === 'pasture'}
          onEdit={onEdit}
        />
      )}
      {/* 右下角浮动操作：快速批量翻阅 / 回顶 */}
      {/* V6.1 起：知识节气 / 占卜 / 每日耕作 / 成就（SolarPanel）下线进技术储备，不渲染；组件文件保留 */}
      {/* V7.2 筛选页（新）：初筛最近新增 / 复筛待判断（自动晋升理由 + 批量），旧 FieldPanel/FarmDashboard/PasturePanel review 停用留待下一批删源码 */}
      {activeTab === 'filter' && (
        <TriagePage
          inbox={inbox}
          activeBlocks={activeBlocks}
          pastureBlocks={pastureBlocks}
          pastureMeta={pastureMeta}
          curatedSet={curatedSet}
          ripeSet={ripeSet}
          archivedSet={archivedSet}
          discardedIds={discardedIds}
          taskDoneSet={taskDoneSet}
          busy={busy}
          onEdit={onEdit}
          onNavigate={(b) => onNavigate(b.filePath, b.lineNumber, b.id)}
          onToggleRipe={toggleRipe}
          onBatchRipe={batchRipe}
          onBatchPasture={batchPasture}
          onBatchDiscard={batchDiscard}
          onToggleCurated={toggleCurated}
          onBatchCurate={(ids) => batchCurate(ids, true)}
          onSendBack={moveOutPasture}
          onGoSkim={() => goTab('skim')}
        />
      )}

      {/* V6.1 资源页：资源池（过初筛且过复筛的知识资源，长期）—— 独立成页，复用牧场面板的池区（mode=pool） */}
      {/* V7.2 资源池页（新）：轻统计 + 主题/状态/旧料筛选 + 多选批量 + 引用反查；旧 PasturePanel pool 停用留待删源码 */}
      {activeTab === 'resource' && (
        <LibraryPage
          pool={pastureBlocks}
          allBlocks={blocks}
          archivedSet={archivedSet}
          discarded={pd.discarded ?? []}
          skippedSet={skippedSet}
          curatedSet={curatedSet}
          plannedSet={allPlannedSet}
          citedSet={citedSet}
          healthScoreMap={healthScoreMap}
          backCountMap={backCountMap}
          fixedThemes={fixedThemes}
          busy={busy}
          now={nowTick}
          onEdit={onEdit}
          onNavigate={(b) => onNavigate(b.filePath, b.lineNumber, b.id)}
          onToggleCurated={toggleCurated}
          onTogglePlan={togglePlanForBlock}
          onBatchPlan={batchPlan}
          onBatchCurate={batchCurate}
          onBatchSkip={batchSkip}
          onAddWorkshop={addToWorkshop}
          onOpenReverse={openReverseCreation}
          onArchive={batchArchive}
          onDiscard={batchDiscard}
          onRestore={restorePoolOld}
          onGoCitation={openCitationFromBlock}
          onOpenBatch={() => setBatch({ open: true, mode: 'skim' })}
          onGoFilter={() => goTab('filter')}
        />
      )}

      {/* 加工坊 · 知识合成（V6.1 起废弃，工坊不再占页签；组件文件保留作技术储备，待迁移去向后由 V6.B/反向创作承接） */}
      {/* V7.2 引用页（新）：待整理/待写入/已引用 + 按文章/主题/方向 + 指派弹层 + 去向 chip + 整组结算；旧 MarketPanel/仪表盘停用留待删源码 */}
      {activeTab === 'market' && (
        <CitationPage
          plannedBlocks={citationBlocks}
          plannedRefs={plannedRefs}
          landedMap={landedMap}
          citeMap={citeMap}
          scanning={scanning}
          onScan={scanCitations}
          onEdit={onEdit}
          onNavigate={(b) => onNavigate(b.filePath, b.lineNumber, b.id)}
          resolveDocTarget={resolveDocTarget}
          docTitle={docTitle}
          docCandidates={docCandidates}
          onAssignTarget={async (blockId, docPath) => { await bindBlockDoc(blockId, docPath) }}
          onNewDoc={async (blockId) => { await newDocAndBind(null, blockId) }}
          onTogglePlan={async (blockId) => { await togglePlanForBlock(blockId) }}
          onSetDispositions={setDispositions}
          onCopyAnchor={copyAnchor}
          focusBlockId={citationFocusId}
          onClearFocus={() => setCitationFocusId(null)}
          onOpenWritingDesk={(docPath) => {
            if (docPath) {
              const f = app.vault.getAbstractFileByPath(docPath)
              if (f instanceof TFile) { void app.workspace.getLeaf('tab').openFile(f); return }
            }
            openWritingDesk()
          }}
          onOpenReferenceManager={() => { void (plugin as any)?.activateReferenceManagerView?.() }}
        />
      )}
      {/* V6.1 冷区页：旧料（谷仓：暂放 / 长期未动 / 已放走 / 已归档）；偶遇（旧渔场）降为轻入口，收在折叠里 */}
      </div>
    </div>
    </BlockPreviewCtx.Provider>
    </CardLifecycleCtx.Provider>
  )
}
