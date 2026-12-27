import { UiIcon } from './Icons'
﻿import React, { useState, memo, useCallback, useRef, useEffect, useLayoutEffect, useMemo } from 'react'
import { App, Menu, Notice } from 'obsidian'
import { HighlightBlock, ThemeConfig, CardStatus, CARD_STATUS_META, CARD_STATUS_LIST } from '../types'
import { resolveCardStatus } from '../core/inboxService'
import { BlockDynamicData } from '../core/dataTypes.ts'
import { formatDateWithWeekday, formatRelativeTimeAgo, countCharacters } from '../utils/helpers'
import { splitCardTitleAndBody } from '../core/blockTitle'
import { useThemeColor } from '../hooks/useThemeColor'
import { CopyIcon, StarIcon, CheckIcon, EditIcon, MoreIcon } from './Icons'
import { MarkdownContent } from './MarkdownContent'
import { showRelatedBlocksModal } from './showRelatedBlocksModal'
import { getActivePlugin } from '../utils/pluginSingleton.ts'
import { safeTags } from '../core/schemaGuards'
import { displayTag } from '../core/tagNamespace'
import { addBlockToField } from './field-manor/io'
import { copyText } from '../utils/clipboard'
import { guardAsync } from '../utils/asyncGuard'
import { checkBlockValidity } from '../services/blockValidity'

interface Props {
  app: App
  block: HighlightBlock
  dynamicData?: BlockDynamicData
  onCopy: () => void
  onNavigate: () => void
  onNavigateFile?: (filePath: string, lineNumber: number, blockId?: string) => void
  onToggleFavorite?: () => void
  onTogglePlanToCite?: () => void
  onEdit?: (block: HighlightBlock) => void
  onRate?: (rating: number) => void
  /** 设置卡片状态（C2）；传 undefined = 清除显式状态 */
  onSetStatus?: (status: CardStatus | undefined) => void
  tagColors: Record<string, string>
  themes?: ThemeConfig[]
  compact?: boolean
  isMobile?: boolean
  selected?: boolean
  onSelect?: () => void
  showRelativeTime?: boolean
  highlightSearchTerm?: string
  customBadge?: string
  index?: number
  onTagClick?: (tag: string) => void
  onThemeClick?: (theme: string) => void
  /** 简化展示（溪流/地层沉浸模态用）：只显示正文 + 极小来源角标，隐藏主题头/标签/冗余 footer */
  minimal?: boolean
}

/** 评分显示：1→⭐, 2→⭐⭐, 3→👑⭐⭐⭐ */
function StarRating({ rating }: { rating: number }) {
  const cls = 'hb-card-rating';
  if (rating === 3) return <span className={cls} style={{ display: 'inline-flex', alignItems: 'center', gap: 1, marginLeft: 4 }} title="评分3/3"><UiIcon name="crown" size={12} color="#c79a3a" /><UiIcon name="star" size={12} color="#c79a3a" filled /><UiIcon name="star" size={12} color="#c79a3a" filled /><UiIcon name="star" size={12} color="#c79a3a" filled /></span>
  if (rating === 2) return <span className={cls} style={{ display: 'inline-flex', alignItems: 'center', gap: 1, marginLeft: 4 }} title="评分3/3"><UiIcon name="star" size={12} color="#c79a3a" filled /><UiIcon name="star" size={12} color="#c79a3a" filled /></span>
  if (rating === 1) return <span className={cls} style={{ display: 'inline-flex', alignItems: 'center', gap: 1, marginLeft: 4 }} title="评分3/3"><UiIcon name="star" size={12} color="#c79a3a" filled /></span>
  return null
}

export const HighlightBlockCard = memo(function HighlightBlockCard({ 
  app, block, dynamicData, onCopy, onNavigate, onNavigateFile,
  onToggleFavorite, onEdit, onRate, tagColors, themes = [], compact = false, 
  isMobile = false, selected = false, onSelect, showRelativeTime = false,
  highlightSearchTerm,
  index = 0,
  onTagClick,
  onThemeClick,
  customBadge,
  minimal = false,
  onTogglePlanToCite,
  onSetStatus
}: Props) {
  const [isHovered, setIsHovered] = useState(false)
  const [copied, setCopied] = useState(false)
  const [showReferences, setShowReferences] = useState(false)
  // F-1（2026-12-06）：紧凑卡（侧栏 3 行截断）悬停 300ms 就地展开全文。
  // 不做浮层：浮层要算定位、要处理贴边与滚动跟随，收益却只是「多显示几行字」；
  // 就地展开用同一份 DOM，不动布局约定，也不会在卡片上下叠出第二层视觉。
  const [peek, setPeek] = useState(false)
  // 26 极简皮肤：默认 3 行预览，点「展开（N 字）」就地展开全文；与 compact 悬停 peek 独立。
  const [minimalExpanded, setMinimalExpanded] = useState(false)
  const [minimalOverflow, setMinimalOverflow] = useState(false)
  const minimalContentRef = useRef<HTMLDivElement>(null)
  const peekTimer = useRef<number | null>(null)
  const cancelPeek = useCallback(() => {
    if (peekTimer.current !== null) {
      window.clearTimeout(peekTimer.current)
      peekTimer.current = null
    }
  }, [])
  useEffect(() => cancelPeek, [cancelPeek])
  const handlePointerEnter = useCallback(() => {
    setIsHovered(true)
    if (!compact) return // 非紧凑卡本来就显示全文，不需要展开
    cancelPeek()
    peekTimer.current = window.setTimeout(() => {
      peekTimer.current = null
      setPeek(true)
    }, 300)
  }, [compact, cancelPeek])
  const handlePointerLeave = useCallback(() => {
    setIsHovered(false)
    cancelPeek()
    setPeek(false)
  }, [cancelPeek])
  const moreBtnRef = useRef<HTMLButtonElement>(null)
  // 脱锚态在下面（validity 判定后）才算出来，但右键菜单在上面构建；
  // 用 ref 传递，避免把整段 state 上移打乱依赖顺序。
  const detachedRef = useRef(false)
  const rating = block.userRating
  const isPlanToCite = block.planToCite || dynamicData?.planToCite

  /**
   * 标题层 + 正文净化（**只影响渲染，不改数据、不改笔记原文**，逻辑在 core/blockTitle.ts 可单测）：
   * title 优先；title 为空则正文首行当标题（≤24 字、非纯标签行）；末尾纯标签行不渲染。
   */
  // 注意：helper 返回的是 { title, body }，这里必须改名映射 ——
  // 直接 `const { cardTitle } = split(...)` 会解构出 undefined，整张卡片标题和正文一起消失。
  const { cardTitle, cardBody } = useMemo(() => {
    const parts = splitCardTitleAndBody(block)
    return { cardTitle: parts.title, cardBody: parts.body }
  }, [block])

  // 卡片状态徽标（C2）：显式状态优先，否则按主题派生；派生出来的加浅色提示
  const currentStatus = resolveCardStatus(block)
  const statusMeta = CARD_STATUS_META[currentStatus]
  const statusBadge = (
    <span
      className="hb-card-status-badge"
      title={`状态：${statusMeta.label} —— ${statusMeta.desc}${block.cardStatus ? '' : '（按主题派生，未手动设置）'}`}
      style={{ fontSize: 11, color: statusMeta.color, whiteSpace: 'nowrap' }}
    >{statusMeta.icon} {statusMeta.label}</span>
  )

  
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (moreBtnRef.current && !moreBtnRef.current.contains(e.target as Node)) setShowReferences(false)
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])
  
  const handleContextMenu = useCallback((e: React.MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
    showActionsMenu({ x: e.clientX, y: e.clientY })
  }, [app, block.isFavorite, dynamicData?.isFavorite, onCopy, onEdit, onNavigate, onToggleFavorite, onTogglePlanToCite, isPlanToCite, rating])

  /** 弹出操作菜单 */
  const showActionsMenu = useCallback((pos: { x: number; y: number }) => {
    if (!block) return
    
    const menu = new Menu()
    if (onEdit) menu.addItem((item) => item.setIcon('pencil').setTitle('编辑').onClick(() => onEdit(block)))
    if (onToggleFavorite) menu.addItem((item) => item.setIcon((dynamicData?.isFavorite || block.isFavorite) ? 'star' : 'star-empty').setTitle((dynamicData?.isFavorite || block.isFavorite) ? '取消收藏' : '收藏').onClick(() => onToggleFavorite()))
    if (onTogglePlanToCite) menu.addItem((item) => item.setIcon(isPlanToCite ? 'pin' : 'pin-off').setTitle(isPlanToCite ? '取消计划引用' : '计划引用').onClick(() => onTogglePlanToCite()))
    if (getActivePlugin()) menu.addItem((item) => item.setIcon(block.isStar ? 'star' : 'star-empty').setTitle(block.isStar ? '取消星标' : '星标（收藏的上位，互斥）').onClick(() => { const p = getActivePlugin(); if (p && typeof p.toggleStar === 'function') p.toggleStar(block.id) }))
    // 待回收：人工排定「未来可能删掉」。不直接删，只打标，回收站里统一审
    if (getActivePlugin()) menu.addItem((item) => item.setIcon(block.pendingRecycle ? 'archive-restore' : 'archive').setTitle(block.pendingRecycle ? '取消待回收标记' : '标记为待回收').onClick(() => { const p = getActivePlugin(); if (p && typeof p.togglePendingRecycle === 'function') p.togglePendingRecycle(block.id) }))
    menu.addItem((item) => item.setIcon('file-text').setTitle('跳转到文件').onClick(() => onNavigate()))
    // C-4：脱锚块可能在正文里已经没了，但摘录文本还只留在这里 —— 移除走二次确认，不放在横幅上误点
    if (detachedRef.current && getActivePlugin() && typeof getActivePlugin()?.removeDetachedBlock === 'function') {
      menu.addItem((item) => item
        .setIcon('trash')
        .setTitle('移除这条已脱锚的记录')
        .onClick(() => { getActivePlugin()?.removeDetachedBlock?.(block.id) }))
    }
    menu.addItem((item) => item.setIcon('copy').setTitle('复制正文').onClick(() => { onCopy(); setCopied(true); setTimeout(() => setCopied(false), 2000) }))
    menu.addItem((item) => item.setIcon('text-cursor').setTitle('复制选中内容').onClick(async () => {
      const sel = window.getSelection()
      const text = sel ? sel.toString() : ''
      if (text && text.trim().length > 0) {
        await copyText(text, { ok: '已复制选中内容', label: '卡片菜单·复制选中内容' })
      } else {
        onCopy(); setCopied(true); setTimeout(() => setCopied(false), 2000)
        new Notice('未选中文本，已复制整块正文')
      }
    }))
    menu.addItem((item) => item
      .setIcon('link')
      .setTitle('复制块引用链接')
      .onClick(async () => {
        const link = `[[${block.fileName}#^${block.id}]]`
        await copyText(link, { ok: `已复制: ${link}`, label: '卡片菜单·复制块引用链接' })
      }))

    menu.addItem((item) => item
      .setIcon('tags')
      .setTitle('查看包含标签的相关高亮块')
      .onClick(() => showRelatedBlocksModal(app, block)))
    menu.addItem((item) => item
      .setTitle('加入初筛（收件箱）')
      .setIcon('seedling')
      .onClick(guardAsync('卡片菜单·加入初筛', async () => {
        const plugin = getActivePlugin()
        if (plugin) await addBlockToField(plugin as any, block.id)
      }, '加入初筛失败')))
    if (onRate) {
      menu.addSeparator()
      menu.addItem((item) => item.setIcon('star').setTitle('评分: 1 星').onClick(() => onRate(1)))
      menu.addItem((item) => item.setIcon('star').setTitle('评分: 2 星').onClick(() => onRate(2)))
      menu.addItem((item) => item.setIcon('star').setTitle('评分: 3 星').onClick(() => onRate(3)))
    }
    if (onSetStatus) {
      menu.addSeparator()
      menu.addItem((item) => item.setIcon('list').setTitle(`状态：${statusMeta.label}`).onClick(() => {}))
      for (const s of CARD_STATUS_LIST) {
        menu.addItem((item) => item
          .setIcon(currentStatus === s ? 'check' : 'circle')
          .setTitle(`${CARD_STATUS_META[s].icon} ${CARD_STATUS_META[s].label} —— ${CARD_STATUS_META[s].desc}`)
          .onClick(() => onSetStatus(s)))
      }
      menu.addItem((item) => item.setIcon('reset').setTitle('清除状态（回到按主题派生）').onClick(() => onSetStatus(undefined)))
    }
    menu.showAtPosition(pos)
  }, [app, block, block.isFavorite, block.id, block.fileName, block.isStar, dynamicData?.isFavorite, onCopy, onEdit, onNavigate, onToggleFavorite, onTogglePlanToCite, isPlanToCite, onRate, rating, onSetStatus, currentStatus])

  /** 点击"更多"按钮 */
  const handleMoreClick = useCallback((e: React.MouseEvent) => {
    e.stopPropagation()
    e.preventDefault()
    showActionsMenu({ x: e.clientX, y: e.clientY })
  }, [showActionsMenu])

  const handleCopy = useCallback(() => { onCopy(); setCopied(true); setTimeout(() => setCopied(false), 2000) }, [onCopy])

  const handleCardClick = useCallback((e: React.MouseEvent) => {
    // 如果用户选中了文本，不触发选择
    const selection = window.getSelection()
    if (selection && selection.toString().trim().length > 0) return
    onSelect?.()
  }, [onSelect])

  const themeColor = useThemeColor(block.theme, themes, tagColors)

  // 主题级卡片风格覆盖（视图内）：个别主题可在主题管理里指定 viewSkinId，优先于全局 Card Skin。
  // 语义区分：null = 未指定（不挂 class，跟随全局 cardStyle）；0 = 显式默认（原生），需挂 hb-theme-skin-0
  // 以覆盖全局风格；1..26 = 具体 skin。
  const themeSkinId = useMemo<number | null>(() => {
    if (!block.theme) return null
    const hit = (themes || []).find(t => t.name === block.theme)
    return (typeof hit?.viewSkinId === 'number' ? hit.viewSkinId : null)
  }, [block.theme, themes])
  const isMinimalSkin = themeSkinId === 26 || (themeSkinId === null && typeof document !== 'undefined' && document.body.classList.contains('hb-skin-view-26'))

  useEffect(() => {
    setMinimalExpanded(false)
  }, [block.id])

  // 与侧栏同一口径：实测折叠 3 行是否真的溢出，避免短文本也冒出「展开」按钮。
  useLayoutEffect(() => {
    if (!isMinimalSkin) {
      setMinimalOverflow(false)
      return
    }
    if (minimalExpanded) return
    const el = minimalContentRef.current
    if (!el) return
    const measure = (): void => {
      setMinimalOverflow(el.scrollHeight - el.clientHeight > 2)
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [isMinimalSkin, minimalExpanded, cardBody, highlightSearchTerm])

  // R6：源文件已删除/移动 → 卡片标记为「已失效」（灰显 + 角标）。
  // 基于 vault 路径自检，无需读取文件内容，开销极低，对所有使用该卡片的视图生效。
  //
  // C-2（2026-12-06）：再补一级「已脱锚」——文件还在、块没了（callout 头或锚点被手动删）。
  // 判定走 services/blockValidity（与扫描判删同口径），按文件 mtime 缓存，N 张卡只读一次盘。
  const fileMissing = !!block.filePath && !app.vault.getAbstractFileByPath(block.filePath)
  const [validity, setValidity] = useState<'ok' | 'no-file' | 'no-anchor'>(fileMissing ? 'no-file' : 'ok')

  useEffect(() => {
    if (!block.filePath) { setValidity('no-file'); return }
    if (!app.vault.getAbstractFileByPath(block.filePath)) { setValidity('no-file'); return }
    let cancelled = false
    setValidity('ok') // 切块/切文件时先按健康显示，等异步判定回来再纠正，避免残留上一张卡的状态
    const run = () => {
      void checkBlockValidity(app, { filePath: block.filePath, blockId: block.id, createdAt: block.createdAt })
        .then(v => { if (!cancelled) setValidity(v) })
        .catch(() => { /* 判定失败按健康处理，不误伤卡片 */ })
    }
    // 一屏几十张卡同时挂载时不要在渲染帧里排队读文件：空闲回调优先，退化到 200ms 后
    const w = window as any
    let idleId: number | null = null
    let timer: number | null = null
    if (typeof w.requestIdleCallback === 'function') {
      idleId = w.requestIdleCallback(run, { timeout: 1200 })
    } else {
      timer = window.setTimeout(run, 200)
    }
    return () => {
      cancelled = true
      if (idleId !== null && typeof w.cancelIdleCallback === 'function') w.cancelIdleCallback(idleId)
      if (timer !== null) window.clearTimeout(timer)
    }
  }, [app, block.filePath, block.id, block.createdAt, block.updatedAt])

  const isInvalid = validity === 'no-file'
  const isDetached = validity === 'no-anchor'
  detachedRef.current = isDetached

  const cardClass = `highlight-block-card${selected ? ' selected' : ''}${isInvalid ? ' highlight-block-card-invalid' : ''}${isDetached ? ' highlight-block-card-detached' : ''}${themeSkinId !== null ? ` hb-theme-skin-${themeSkinId}` : ''}`

  // 主题色以 CSS 变量下传：顶部主题色条由 CSS 用 color-mix 消费，
  // 卡片风格（skin）只能调浓淡（--hb-skin-header-tint），无法改掉色相，保证主题色映射稳定。
  // ⚠️ 边框绝不能写成内联 `border`：内联样式优先级高于一切样式表，会把 skin 的
  // --hb-skin-border 全部盖掉 → 表现就是「换了皮肤只有背景变，边框/圆角/阴影都没反应」
  // （用户 2026-10-22 实测）。改为下发变量，让 CSS 用
  // `border: var(--hb-skin-border, var(--hb-card-border, 原生默认))` 逐层回退：
  //   有 skin → skin 边框；无 skin → 主题色描边（与旧行为一致）；minimal → none。
  const rootStyle = {
    '--hb-card-border': minimal ? 'none' : `1px solid ${themeColor}22`,
    marginTop: minimal ? 0 : 6,
    ...(isInvalid ? { opacity: 0.55, filter: 'grayscale(0.85)' } : {}),
    // 已脱锚：文件还在、块没了 —— 不灰到看不清（内容仍可复制），只降一档
    ...(isDetached ? { opacity: 0.82 } : {}),
    // 卡片根是 display:flex 的一行（左色条 + 内容）。横幅是第三个直接子元素，
    // 不换行就会被挤成一条竖条、把正文压到右边 —— 原有「已失效」横幅其实一直是这个状态。
    // 有横幅时允许换行，配合横幅自身 flex-basis:100% 独占一行。
    ...(isInvalid || isDetached ? { flexWrap: 'wrap' as const } : {}),
    '--hb-theme-color': themeColor,
  } as React.CSSProperties
  const btnClass = isMobile ? 'hb-btn-action hb-btn-action-touch' : 'hb-btn-action'

  const handleCardKeyDown = useCallback((e: React.KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      // 键盘激活等同点击：触发选择+导航（忽略文本选择判断，键盘场景无选区）
      onSelect?.()
      onNavigate()
    }
  }, [onSelect, onNavigate])

  return (
    <div 
      id={`highlight-block-${block.id}`}
      className={cardClass}
      data-hb-minimal={minimal ? 'true' : undefined}
      role="button"
      tabIndex={0}
      aria-label={(block.title || block.content || '高亮块') + '，按 Enter 跳转'}
      style={rootStyle}
      onMouseEnter={handlePointerEnter}
      onMouseLeave={handlePointerLeave}
      onClick={handleCardClick}
      onKeyDown={handleCardKeyDown}
      onContextMenu={handleContextMenu}
    >
      {isInvalid && (
        <div className="hb-card-invalid-banner" style={{
          // 不用 flex-basis:100%：「100% 基宽 + margin」和 content-box 内距都会横向溢出卡片。
          // 改为 flex:0 0 auto + calc(100% - 4px) + marginLeft 4px，给左侧主题色条让出位置。
          flex: '0 0 auto',
          width: 'calc(100% - 4px)',
          marginLeft: 4,
          boxSizing: 'border-box',
          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          gap: 8, padding: '4px 10px 4px 16px', fontSize: 12,
          background: 'var(--background-modifier-error-rgb, #5c1e1e)',
          color: 'var(--text-error, #e6a0a0)', borderRadius: 4, marginBottom: 6,
        }}>
          <span>已失效：源文件已删除或移动</span>
          <button
            className={btnClass}
            onClick={(e) => { e.stopPropagation(); getActivePlugin()?.removeInvalidBlock?.(block.id) }}
            style={{ flexShrink: 0, whiteSpace: 'nowrap', fontSize: 11, padding: '2px 8px' }}
            title="从列表中移除该失效块"
          >从列表移除</button>
        </div>
      )}
      {isDetached && (
        <div className="hb-card-invalid-banner hb-card-detached-banner" style={{
          // 不用 flex-basis:100%：「100% 基宽 + margin」和 content-box 内距都会横向溢出卡片。
          // 改为 flex:0 0 auto + calc(100% - 4px) + marginLeft 4px，给左侧主题色条让出位置。
          flex: '0 0 auto',
          width: 'calc(100% - 4px)',
          marginLeft: 4,
          boxSizing: 'border-box',
          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          gap: 8, padding: '4px 10px 4px 16px', fontSize: 12,
          background: 'var(--background-modifier-warning, #3a2f1a)',
          color: 'var(--text-warning, #d9b26a)', borderRadius: 4, marginBottom: 6,
        }}>
          <span>已脱锚：正文里找不到该块</span>
          <button
            className={btnClass}
            onClick={(e) => { e.stopPropagation(); onNavigate() }}
            style={{ flexShrink: 0, whiteSpace: 'nowrap', fontSize: 11, padding: '2px 8px' }}
            title="打开正文看一眼（会说明当前状态）"
          >定位</button>
        </div>
      )}
      {/* 左侧主题色条 (6px + glow) */}
      {!minimal && <div className="hb-card-left-bar" style={{ backgroundColor: themeColor, boxShadow: `0 1px 3px ${themeColor}40`,
        // 有横幅时横幅独占一行，色条若仍在流内就只覆盖下半截，看着像「线画在卡片里」；
        // 改为绝对定位贯通整张卡，正文用 paddingLeft 让开同样宽度。
        ...((isInvalid || isDetached) ? { position: 'absolute' as const, left: 0, top: 0, bottom: 0, borderRadius: '6px 0 0 6px' } : {}) }} />}

      <div style={{ flex: 1, padding: 0, position: 'relative', ...((isInvalid || isDetached) ? { paddingLeft: 4 } : {}) }}>
        {minimal ? (
          /* 简化展示：正文优先，空则显示 title，再空则占位；极小来源角标（溪流/地层沉浸模态） */
          <div className="hb-card-body" style={{ userSelect: 'text', padding: '6px 2px' }}>
            {block.content?.trim() ? (
              <div className={compact ? 'hb-card-content-compact' : 'hb-card-content'} style={{ userSelect: 'text' }}>
                <MarkdownContent app={app} content={String(block.content || '')} sourcePath={String(block.filePath || '')} highlight={highlightSearchTerm} />
              </div>
            ) : block.title?.trim() ? (
              <h3 className="hb-card-title" style={{ userSelect: 'text', margin: 0, fontSize: 15, fontWeight: 600 }}>
                <MarkdownContent app={app} content={String(block.title || '')} sourcePath={String(block.filePath || '')} inline highlight={highlightSearchTerm} />
              </h3>
            ) : (
              <div style={{ fontSize: 13, color: 'var(--text-muted)', fontStyle: 'italic' }}>
                <div style={{ fontWeight: 500, color: 'var(--text-normal)', marginBottom: 4 }}>{block.fileName}</div>
                这块内容为空，像在等人写下什么。
              </div>
            )}
            <div style={{ marginTop: 10, display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 11, color: 'var(--hb-skin-muted, var(--text-muted))' }}>
              <span>{block.content?.trim() ? block.fileName : '点击卡片右上角「更多」→ 编辑'}</span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                {rating ? <StarRating rating={rating} /> : null}
                {(dynamicData?.isFavorite || block.isFavorite) && <span style={{ color: '#c79a3a' }}><UiIcon name="star" size={12} filled /></span>}
                {block.isStar && <span style={{ color: '#5b9bd5', display: 'inline-flex', alignItems: 'center' }}><UiIcon name="circle" size={10} filled /></span>}
                {isPlanToCite && <span style={{ color: 'var(--interactive-accent)' }} title="计划引用"><UiIcon name="bookmark" size={15} /></span>}
                {onTogglePlanToCite && (
                  <button
                    className={btnClass}
                    onClick={(e) => { e.stopPropagation(); onTogglePlanToCite() }}
                    title={isPlanToCite ? '取消计划引用' : '加入计划引用'}
                    style={{ fontSize: 11, padding: '1px 5px' }}
                  >{isPlanToCite ? '已计划' : '+计划'}</button>
                )}
              </span>
            </div>
          </div>
        ) : (
          <>
          {/* 头部 */}
      {block.theme ? (
        /* 顶部主题色条：背景色交给 CSS（color-mix 主题色 × --hb-skin-header-tint），
           skin 只能调浓淡，色相恒为 --hb-theme-color，保证主题色映射不被风格覆盖。 */
        <div className="hb-card-header">
          <span
            className="hb-card-theme-label"
            style={{ color: themeColor, ...(onThemeClick ? { cursor: 'pointer' } : {}) }}
            onClick={onThemeClick ? (e: React.MouseEvent) => { e.stopPropagation(); onThemeClick(String((block.theme as any)?.name ?? block.theme ?? '')) } : undefined}
            title={onThemeClick ? `点击聚焦主题「${String((block.theme as any)?.name ?? block.theme ?? '')}」（动态流中加权）` : undefined}
          ><span className="hb-emoji"><UiIcon name="file-pen" size={13} /></span> {String((block.theme as any)?.name ?? block.theme ?? '未分类')}</span>
          {statusBadge}
          <div style={{ display: 'flex', gap: 8 }}>
            {customBadge && (
              <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-normal)', background: 'color-mix(in srgb, var(--interactive-accent) 18%, transparent)', padding: '1px 6px', borderRadius: 8, marginRight: 6 }}>
                {customBadge}
              </span>
            )}
            <button className={btnClass} onClick={e => { e.stopPropagation(); handleCopy() }}
              style={copied ? { background: 'var(--color-accent)', color: 'white' } : {}}
              title={copied ? '已复制!' : '复制正文'}>
              <CopyIcon size={14} />
            </button>
            <button ref={moreBtnRef} className={btnClass} onClick={handleMoreClick}
              title="更多操作"><MoreIcon size={14} /></button>
          </div>
        </div>
      ) : (
        <div className="hb-card-header" style={{ backgroundColor: 'var(--wb-c-line)' }}>
          <span className="hb-card-theme-label" style={{ color: 'var(--hb-skin-text, var(--text-muted))' }}><span className="hb-emoji"><UiIcon name="file-text" size={13} /></span> 未分类</span>
          {statusBadge}
          <div style={{ display: 'flex', gap: 8 }}>
            <button className={btnClass} onClick={e => { e.stopPropagation(); handleCopy() }}
              style={copied ? { background: 'var(--color-accent)', color: 'white' } : {}}
              title={copied ? '已复制!' : '复制正文'}><CopyIcon size={14} /></button>
            <button ref={moreBtnRef} className={btnClass} onClick={handleMoreClick}
              title="更多操作"><MoreIcon size={14} /></button>
          </div>
        </div>
      )}

        {/* 正文区 - user-select: text 允许选中复制 */}
        <div className="hb-card-body" style={{ userSelect: 'text' }}>
          {/* 时间降为次要信息：旧版 14px + 加粗，比标题还重，抢走了卡片的第一眼 */}
          <div className="hb-card-date" style={{ fontSize: 12, color: 'var(--hb-skin-muted, var(--text-faint))', marginBottom: 8, fontWeight: 500 }}>
            {formatDateWithWeekday(block.createdAt)}
          </div>
          {/* 标题：title 优先，其次正文首行（见上方 cardTitle 规则） */}
          {cardTitle && (
            <h3 className="hb-card-title" style={{ userSelect: 'text' }}>
              <MarkdownContent app={app} content={cardTitle} sourcePath={String(block.filePath || '')} inline highlight={highlightSearchTerm} />
            </h3>
          )}
          {/* 正文：已剥掉"被提升为标题的首行"与"末尾纯标签行" */}
          {cardBody && (
            <div
              ref={minimalContentRef}
              className={compact ? 'hb-card-content-compact' : 'hb-card-content'}
              style={{ userSelect: 'text', ...(compact && peek ? { display: 'block', WebkitLineClamp: 'unset', WebkitBoxOrient: 'unset', overflow: 'visible' } : null), ...(isMinimalSkin && minimalExpanded ? { display: 'block', WebkitLineClamp: 'unset', WebkitBoxOrient: 'unset', overflow: 'visible' } : null) }}
            >
              <MarkdownContent app={app} content={cardBody} sourcePath={String(block.filePath || '')} highlight={highlightSearchTerm} />
            </div>
          )}
          {/* 26 极简：展开文案与侧栏共用「展开（N 字）」口径 */}
          {isMinimalSkin && cardBody && (minimalOverflow || minimalExpanded) && (
            <button
              type="button"
              className="hb-card-expand-btn"
              aria-expanded={minimalExpanded}
              onClick={(e) => { e.stopPropagation(); setMinimalExpanded(v => !v) }}
            >
              <span>{minimalExpanded ? '收起' : `展开（${countCharacters(block.content)} 字）`}</span>
              <UiIcon name={minimalExpanded ? 'chevron-up' : 'chevron-down'} size={12} />
            </button>
          )}

          {/* 标签 */}
          {block.tags?.length > 0 && (
            <div className="hb-card-tags" style={{ marginTop: 12 }}>
              {/* 第一道分割线：虚线，60% 宽，居中。
                  颜色改用 text-faint 混合而非 background-modifier-border —— 后者在深色主题下
                  只有约 9% 白（rgba(255,255,255,.09)），1px 线条几乎不可见（用户反馈"细到看不见"）。 */}
              <div className="hb-card-divider hb-card-divider-dashed" style={{ width: '60%', margin: '0 auto 10px', borderTop: '1px dashed color-mix(in srgb, var(--text-faint) 55%, transparent)' }} />
              <div style={{ paddingTop: 10 }}>
                <div className="hb-tags-row">
                  {safeTags(block).map((tag, tagIdx) => {
                    // 展示剥掉命名空间前缀（可配置「标签命名空间前缀」）；筛选回调传展示态，各视图按剥前缀口径匹配
                    const shown = displayTag(tag)
                    const plain = shown.replace(/^#+/, '')
                    return (
                    <span
                      key={`${tag}-${tagIdx}`}
                      className={onTagClick ? 'hb-tag hb-tag-clickable' : 'hb-tag'}
                      onClick={onTagClick ? (e) => { e.stopPropagation(); onTagClick(plain) } : undefined}
                      style={onTagClick ? { cursor: 'pointer' } : undefined}
                      title={onTagClick ? `点击筛选含「${plain}」的高亮块` : undefined}
                    >{shown.startsWith('#') ? shown : `#${shown}`}</span>
                    )
                  })}
                </div>
              </div>
            </div>
          )}

          {/* 底部 */}
          {/* 第二道分割线：实线，85% 宽，居中（中和 footer 自带上边框，避免重复）。
              与第一道同理提亮：深色主题下 background-modifier-border 几乎不可见。 */}
          <div className="hb-card-divider hb-card-divider-solid" style={{ width: '85%', margin: '0 auto 10px', borderTop: '1px solid var(--hb-skin-divider, color-mix(in srgb, var(--text-faint) 60%, transparent))' }} />
          <div className="hb-card-footer" style={{ borderTop: 'none' }}>
            <span className="hb-card-footer-item" onClick={e => { e.stopPropagation(); onNavigate() }} style={{ cursor: 'pointer' }}><span className="hb-emoji"><UiIcon name="file-text" size={12} /></span> {block.fileName}</span>
            <span style={{ display: 'inline-flex', alignItems: 'center' }}>
              <span className="hb-emoji"><UiIcon name="pencil" size={12} /></span> {countCharacters(block.content)}字
              <StarRating rating={rating || 0} />
            </span>
            {block.updatedAt && <span style={{ color: 'var(--hb-skin-muted, var(--text-faint))' }}><span className="hb-emoji"><UiIcon name="pencil" size={12} /></span> {formatRelativeTimeAgo(block.updatedAt)}</span>}
            {(dynamicData?.copiedCount || block.copiedCount || 0) > 0 && <span><span className="hb-emoji"><UiIcon name="copy" size={12} /></span> {dynamicData?.copiedCount || block.copiedCount}次复制</span>}
            {(dynamicData?.isFavorite || block.isFavorite) && <span style={{ color: '#c79a3a', display: 'inline-flex', alignItems: 'center', gap: 3 }}><UiIcon name="star" size={12} /> 已收藏</span>}
            {(block.isStar) && <span style={{ color: '#5b9bd5', display: 'inline-flex', alignItems: 'center', gap: 3 }}><UiIcon name="circle" size={10} filled /> 已星标</span>}
            {isPlanToCite && <span style={{ color: 'var(--interactive-accent)', display: 'inline-flex', alignItems: 'center', gap: 3 }} title="计划引用"><UiIcon name="bookmark" size={12} /> 计划引用</span>}
            {onTogglePlanToCite && (
              <button
                className={btnClass}
                onClick={(e) => { e.stopPropagation(); onTogglePlanToCite() }}
                title={isPlanToCite ? '取消计划引用' : '加入计划引用'}
                style={{ fontSize: 11, padding: '1px 6px', marginLeft: 'auto' }}
              >{isPlanToCite ? '已计划' : '+计划引用'}</button>
            )}
          </div>
        </div>
        </>
        )}
      </div>
    </div>
  )
})
