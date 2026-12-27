import { copyToClipboard } from "../../../../../../../../core/ui/clipboard.ts";
import { UiIcon } from '../../../../components/Icons'
import React, { useMemo, useState } from 'react'
import { hasCompletenessDefect } from '../generators'
import { TIME } from '../../../../constants.ts'
import { getResidentMessage } from '../messageUtils'
import { applyResidentFilters } from '../utils/residentFilters'
import { isExcellentResident, isDistressedResident } from '../utils/residentClassify'
import type { ColorPalette } from '../utils/macaron.ts'
import type { CommunityData, DistressedResident, HealthMetrics } from '../types'
import type { HighlightBlock } from '../../../../types.ts'
import { displayTag, displayTags } from '../../../../core/tagNamespace'
import { ResidentTile } from './HelpQueuePanel'

type CommunityFilter = '全部' | '老龄化' | '字数偏多' | '字数偏少' | '完整度低' | '更新少' | '未评分' | '有标签' | '无标签' | '正文字数为0'

interface Props {
  community: CommunityData
  colors: ColorPalette
  isMobile: boolean
  referenceCounts: Map<string, number>
  getMetrics: (block: HighlightBlock) => HealthMetrics
  onClose: () => void
  onViewResident: (block: HighlightBlock) => void
  onViewResidentActivity: (block: HighlightBlock) => void
  onEditBlock: (id: string) => void
  communityFilter: CommunityFilter
  setCommunityFilter: (v: CommunityFilter) => void
  communitySearch: string
  setCommunitySearch: (v: string) => void
  communityTagFilter: string | null
  setCommunityTagFilter: (v: string | null) => void
  communityPage: number
  setCommunityPage: (v: number) => void
}

const PER_PAGE = 8
const FILTERS: CommunityFilter[] = ['全部', '老龄化', '字数偏多', '字数偏少', '完整度低', '更新少', '未评分', '有标签', '无标签', '正文字数为0']

const statusOf = (block: HighlightBlock, metrics: HealthMetrics): 'help' | 'excellent' | 'steady' =>
  isDistressedResident(block, metrics) ? 'help' : isExcellentResident(block, metrics) ? 'excellent' : 'steady'

/**
 * 「社区走访」弹窗（豆包工作 2026-12-24 重做）。
 * 结构：社区头卡（消息 + 脉搏 + 三位代表）→ 轻量统计 → 工具条（搜索 + 折叠筛选）→ 居民牌栅格 → 分页。
 * 居民牌直接复用小镇居民页的 ResidentTile，保持两处视觉与交互一致，不再用旧的纵向大卡。
 */
export const CommunityDetailModal: React.FC<Props> = (props) => {
  const {
    community, referenceCounts, getMetrics,
    onClose, onViewResident, onEditBlock,
    communityFilter, setCommunityFilter, communitySearch, setCommunitySearch,
    communityTagFilter, setCommunityTagFilter, communityPage, setCommunityPage,
  } = props

  const [rosterCopied, setRosterCopied] = useState(false)
  const [residentGroupBy, setResidentGroupBy] = useState<'none' | 'role'>('none')

  const blocks = community.blocks || []

  const handleExportRoster = () => {
    const lines = [
      '# 社区名册 · ' + community.name,
      '居民人数：' + community.population + '　平均心情：' + community.avgHealth,
      '导出时间：' + new Date().toLocaleString('zh-CN'),
      '',
      ...blocks.map((b, i) => {
        const m = getMetrics(b)
        const cat = isExcellentResident(b, m) ? '优秀' : isDistressedResident(b, m) ? '待助' : '普通'
        const tags = displayTags(b.tags || []).join('、') || '—'
        return String(i + 1).padStart(2, '0') + '. ' + (b.title || '(无标题)') + ' ｜ ' + cat + ' ｜ 心情' + m.healthScore + ' ｜ 标签：' + tags
      })
    ]
    copyToClipboard(lines.join('\n')).then(() => {
      setRosterCopied(true)
      setTimeout(() => setRosterCopied(false), 2200)
    }).catch(() => {})
  }

  const filteredBlocks = applyResidentFilters({
    items: blocks,
    getBlock: (b: HighlightBlock) => b,
    getMetrics,
    filter: communityFilter,
    search: communitySearch,
    tagFilter: communityTagFilter,
  })

  const totalPages = Math.max(1, Math.ceil(filteredBlocks.length / PER_PAGE))
  const safePage = Math.min(Math.max(1, communityPage), totalPages)
  const pagedBlocks = filteredBlocks.slice((safePage - 1) * PER_PAGE, safePage * PER_PAGE)
  const allTags = [...new Set(blocks.flatMap(b => (b.tags || []).map((t: string) => displayTag(t).replace(/^#+/, ''))))]

  const needyCount = useMemo(
    () => blocks.filter(b => isDistressedResident(b, getMetrics(b))).length,
    [blocks, getMetrics],
  )

  const representatives = useMemo(() => {
    const scored = blocks.map(b => ({ block: b, metrics: getMetrics(b) }))
    const distressed = scored.filter(x => isDistressedResident(x.block, x.metrics))
    const excellent = scored.filter(x => isExcellentResident(x.block, x.metrics))
    const rest = scored
      .filter(x => !isDistressedResident(x.block, x.metrics) && !isExcellentResident(x.block, x.metrics))
      .sort((a, b) => b.metrics.healthScore - a.metrics.healthScore)
    return [
      ...distressed.slice(0, 1).map(x => ({ ...x, badge: 'heart' })),
      ...excellent.slice(0, 1).map(x => ({ ...x, badge: 'crown' })),
      ...rest.map(x => ({ ...x, badge: '' })),
    ].slice(0, 3)
  }, [blocks, getMetrics])

  const pulse = useMemo(() => {
    const now = Date.now(); const DAY = TIME.MS_PER_DAY
    const items = blocks
      .map(b => ({ block: b, ts: b.lastModifiedAt || b.updatedAt || b.createdAt || 0 }))
      .sort((a, b) => b.ts - a.ts)
    const todayCount = items.filter(x => now - x.ts < DAY).length
    const weekCount = items.filter(x => now - x.ts < 7 * DAY).length
    return { todayCount, weekCount }
  }, [blocks])

  const activeFilterCount = (communityFilter !== '全部' ? 1 : 0) + (communityTagFilter ? 1 : 0)
  const activeFilterLabel = [communityFilter !== '全部' ? communityFilter : '', communityTagFilter ? `#${communityTagFilter}` : ''].filter(Boolean).join(' · ')

  const toResident = (block: HighlightBlock): { resident: DistressedResident; status: 'help' | 'excellent' | 'steady' } => {
    const metrics = getMetrics(block)
    return {
      status: statusOf(block, metrics),
      resident: {
        block, metrics,
        message: getResidentMessage(block, metrics),
        hasDefect: hasCompletenessDefect(block),
        isCritical: metrics.healthScore < 30,
      },
    }
  }

  const renderTile = (block: HighlightBlock, i: number) => {
    const { resident, status } = toResident(block)
    return (
      <ResidentTile
        key={block.id || i}
        resident={resident}
        status={status}
        featured={status === 'help' && (communityFilter === '全部' || communityFilter === '完整度低')}
        onOpenProfile={() => onViewResident(block)}
        onCare={status === 'help' && block.id ? () => onEditBlock(block.id!) : undefined}
      />
    )
  }

  const groups = residentGroupBy === 'role'
    ? (['excellent', 'help', 'steady'] as const).map(g => ({
      key: g,
      label: g === 'excellent' ? '状态优秀' : g === 'help' ? '需要帮助' : '安稳居民',
      icon: g === 'excellent' ? 'crown' : g === 'help' ? 'heart' : 'leaf',
      blocks: pagedBlocks.filter(b => toResident(b).status === g),
    })).filter(g => g.blocks.length > 0)
    : []

  return (
    <div className="hb-modal-backdrop" onClick={onClose}>
      <div
        className="hb-modal-content hb-community-detail-modal"
        role="dialog"
        aria-modal="true"
        aria-label={`社区走访 · ${community.name}`}
        onClick={e => e.stopPropagation()}
      >
        <header className="hb-cm-head">
          <div className="hb-cm-head-main">
            <span className="hb-cm-crest" style={{ ['--cm-tone' as string]: 'var(--hb-rococo-matte-gold)' }}>{community.name.slice(0, 1)}</span>
            <div className="hb-cm-head-text">
              <h2 className="hb-cm-title">{community.name}</h2>
              <p className="hb-cm-sub">共 {blocks.length || community.population} 位居民 · 平均心情 {community.avgHealth}</p>
            </div>
          </div>
          <div className="hb-cm-head-actions">
            <button type="button" className="hb-modal-btn hb-cm-export" onClick={handleExportRoster}>
              <UiIcon name={rosterCopied ? 'check' : 'clipboard-list'} size={14} />
              <span>{rosterCopied ? '已复制' : '导出名册'}</span>
            </button>
            <button type="button" className="hb-modal-btn hb-cm-close" aria-label="关闭社区走访" onClick={onClose}>
              <UiIcon name="x" size={16} />
            </button>
          </div>
        </header>

        <section className="hb-cm-hero">
          <p className="hb-cm-quote">{community.message ? `“${community.message}”` : '今天这个社区很安静，邻居们都在忙自己的事。'}</p>
          <div className="hb-cm-pulse">
            <span className="hb-cm-pulse-item" data-tone={pulse.todayCount > 0 ? 'ok' : 'muted'}>
              <UiIcon name={pulse.todayCount > 0 ? 'circle' : 'moon'} size={10} /> 今天 {pulse.todayCount} 位邻居动过
            </span>
            <span className="hb-cm-pulse-item" data-tone="muted"><UiIcon name="calendar" size={11} /> 近 7 天 {pulse.weekCount} 位</span>
            <span className="hb-cm-pulse-item" data-tone="danger"><UiIcon name="heart" size={11} /> 需要帮助 {needyCount}</span>
          </div>
          {representatives.length > 0 && (
            <div className="hb-cm-reps">
              <span className="hb-cm-reps-label">门口常客</span>
              {representatives.map(({ block: b, badge }, i) => (
                <button key={b.id || i} type="button" className="hb-cm-rep" onClick={() => onViewResident(b)}>
                  {badge && <UiIcon name={badge} size={11} />}
                  <span>{b.title || (b.content || '').slice(0, 10) || '一位居民'}</span>
                </button>
              ))}
            </div>
          )}
        </section>

        <div className="hb-cm-toolbar">
          <div className="hb-cm-search">
            <UiIcon name="search" size={14} />
            <input
              value={communitySearch}
              onChange={e => { setCommunitySearch(e.target.value); setCommunityPage(1) }}
              placeholder="搜索居民姓名或正文…"
              aria-label="搜索社区里的居民"
            />
          </div>
          <details className="hb-cm-filterbox">
            <summary className="hb-cm-filter-toggle" data-active={activeFilterCount > 0}>
              <UiIcon name="sliders-horizontal" size={14} /> 筛选
              {activeFilterCount > 0 && <b>{activeFilterCount}</b>}
            </summary>
            <div className="hb-cm-filterpanel">
              <div className="hb-cm-filter-row">
                {FILTERS.map(f => (
                  <button
                    key={f}
                    type="button"
                    className="hb-cm-chip"
                    data-active={communityFilter === f}
                    onClick={() => { setCommunityFilter(f); setCommunityPage(1) }}
                  >{f}</button>
                ))}
              </div>
              {allTags.length > 0 && (
                <div className="hb-cm-filter-row">
                  {allTags.slice(0, 12).map(tag => (
                    <button
                      key={tag}
                      type="button"
                      className="hb-cm-chip is-tag"
                      data-active={communityTagFilter === tag}
                      onClick={() => { setCommunityTagFilter(communityTagFilter === tag ? null : tag); setCommunityPage(1) }}
                    >#{tag}</button>
                  ))}
                </div>
              )}
            </div>
          </details>
        </div>

        {activeFilterCount > 0 && (
          <div className="hb-cm-activebar">
            <span>当前筛选：{activeFilterLabel}</span>
            <button type="button" onClick={() => { setCommunityFilter('全部'); setCommunityTagFilter(null); setCommunityPage(1) }}>
              <UiIcon name="x" size={11} /> 清除
            </button>
          </div>
        )}

        <div className="hb-cm-roster-head">
          <div className="hb-cm-roster-count">
            <UiIcon name="users" size={13} /> {filteredBlocks.length} 位居民
            {totalPages > 1 && <span className="hb-cm-pageinfo">第 {safePage} / {totalPages} 页</span>}
          </div>
          <button
            type="button"
            className="hb-cm-groupbtn"
            data-active={residentGroupBy === 'role'}
            onClick={() => setResidentGroupBy(g => g === 'role' ? 'none' : 'role')}
          >
            <UiIcon name="folder-open" size={13} /> {residentGroupBy === 'role' ? '按角色分组' : '按状态分组'}
          </button>
        </div>

        {filteredBlocks.length === 0 ? (
          <div className="hb-cm-empty">
            <UiIcon name="search" size={20} />
            <b>没有符合条件的居民</b>
            <span>换个关键词，或清除筛选再看看。</span>
          </div>
        ) : residentGroupBy === 'role' ? (
          <div className="hb-cm-groups">
            {groups.map(g => (
              <section key={g.key} className="hb-cm-group">
                <h3 className="hb-cm-group-title" data-tone={g.key}>
                  <UiIcon name={g.icon} size={13} /> {g.label}
                  <b>{g.blocks.length}</b>
                </h3>
                <div className="hb-resident-board-grid">
                  {g.blocks.map(renderTile)}
                </div>
              </section>
            ))}
          </div>
        ) : (
          <div className="hb-resident-board-grid hb-cm-grid">
            {pagedBlocks.map(renderTile)}
          </div>
        )}

        {totalPages > 1 && (
          <nav className="hb-cm-pager" aria-label="居民名册分页">
            <button type="button" disabled={safePage === 1} onClick={() => setCommunityPage(Math.max(1, safePage - 1))} aria-label="上一页">
              <UiIcon name="chevron-left" size={14} />
            </button>
            {Array.from({ length: Math.min(5, totalPages) }, (_, i) => {
              let p: number
              if (totalPages <= 5) p = i + 1
              else if (safePage <= 3) p = i + 1
              else if (safePage >= totalPages - 2) p = totalPages - 4 + i
              else p = safePage - 2 + i
              return (
                <button key={p} type="button" data-active={safePage === p} onClick={() => setCommunityPage(p)}>{p}</button>
              )
            })}
            <button type="button" disabled={safePage === totalPages} onClick={() => setCommunityPage(Math.min(totalPages, safePage + 1))} aria-label="下一页">
              <UiIcon name="chevron-right" size={14} />
            </button>
          </nav>
        )}
      </div>
    </div>
  )
}