import React from 'react'
import { UiIcon } from '../../../../components/Icons'
import { rococoColors } from '../components/RococoCard'
import { ResidentCard } from '../components/ResidentCard'
import { hasCompletenessDefect } from '../generators'
import { isDistressedResident, isExcellentResident } from '../utils/residentClassify'
import type { HighlightBlock } from '../../../../types.ts'
import { displayTag } from '../../../../core/tagNamespace'

interface CommunityOverviewPanelProps {
  communities: any[]
  showAllCommunities: boolean
  onToggleAllCommunities: () => void
  communitySort: '人口' | '心情' | '最近更新' | '待助数'
  onCommunitySort: (s: '人口' | '心情' | '最近更新' | '待助数') => void
  residentSquareFilter: '全部' | '无家可归' | '待助' | '优秀'
  onResidentSquareFilter: (f: '全部' | '无家可归' | '待助' | '优秀') => void
  residentSquareSearch: string
  onResidentSquareSearch: (q: string) => void
  onSelectCommunity: (c: any) => void
  onShowCommunityDetail: () => void
  onOpenCommunity: (c: any) => void
  onViewResidentProfile: (b: any) => void
  isMobile: boolean
  getMetrics: (b: any) => any
}

export const CommunityOverviewPanel: React.FC<CommunityOverviewPanelProps> = ({
  communities,
  showAllCommunities,
  onToggleAllCommunities,
  communitySort,
  onCommunitySort,
  residentSquareFilter,
  onResidentSquareFilter,
  residentSquareSearch,
  onResidentSquareSearch,
  onSelectCommunity,
  onShowCommunityDetail,
  onOpenCommunity,
  onViewResidentProfile,
  isMobile,
  getMetrics
}) => {
  const namedCommunities = communities.filter(c => c.name !== '无家可归的居民')
  const bestMoodName = [...namedCommunities].sort((a, b) => (b.avgHealth || 0) - (a.avgHealth || 0))[0]?.name
  const busiestName = [...namedCommunities].sort((a, b) => (b.population || 0) - (a.population || 0))[0]?.name
  return (
    <div className="hb-rococo-panel" style={{ marginBottom: '20px' }}>
      <div
        style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px', cursor: 'pointer' }}
        onClick={onToggleAllCommunities}
      >
        <h3 className="hb-rococo-section-title">
          <UiIcon name="buildings" size={16} /> 社区一览
          <span style={{ fontSize: '12px', color: rococoColors.info, fontWeight: 'normal' }}>
            {communities.length}个社区，{showAllCommunities ? '展开' : '折叠'}
          </span>
        </h3>
        <span style={{ fontSize: '16px', color: rococoColors.info, transition: 'transform 0.2s', transform: showAllCommunities ? 'rotate(0deg)' : 'rotate(-90deg)' }}>
          <UiIcon name="chevron-down" size={16} />
        </span>
      </div>
      {showAllCommunities && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          {(() => {
            const homelessCommunity = communities.find(c => c.name === '无家可归的居民')
            if (homelessCommunity && homelessCommunity.population > 0) {
              let squareBlocks = homelessCommunity.blocks
              // 判定统一走 residentClassify（S0）
              if (residentSquareFilter === '待助') squareBlocks = squareBlocks.filter((b: HighlightBlock) => isDistressedResident(b, getMetrics(b)))
              if (residentSquareFilter === '优秀') squareBlocks = squareBlocks.filter((b: HighlightBlock) => isExcellentResident(b, getMetrics(b)))
              if (residentSquareSearch) { const q = residentSquareSearch.toLowerCase(); squareBlocks = squareBlocks.filter((b: any) => (b.title || b.content || '').toLowerCase().includes(q) || (b.tags || []).some((t: any) => t.toLowerCase().includes(q))) }
              return (
                <div key="homeless-square" className="hb-plaza-card">
                  <div className="hb-community-head">
                    <div className="hb-community-avatar" aria-hidden="true"><UiIcon name="landmark" size={19} /></div>
                    <div className="hb-community-title">
                      <h4 className="hb-community-name">居民广场</h4>
                      <p className="hb-community-meta">无家可归的居民聚集地 · {homelessCommunity.population} 位居民</p>
                    </div>
                    <button onClick={() => { onSelectCommunity(homelessCommunity); onShowCommunityDetail() }} className="hb-community-visit" style={{ flexShrink: 0 }}>
                      <UiIcon name="eye" size={13} /> 走访
                    </button>
                  </div>
                  {/* 筛选 + 搜索（承接无家可归者的统一归口） */}
                  <div className="hb-plaza-tools">
                    {(['全部', '待助', '优秀'] as const).map(f => (
                      <button key={f} onClick={() => onResidentSquareFilter(f)} className="hb-plaza-filter" data-active={residentSquareFilter === f ? 'true' : 'false'}>
                        {f === '全部' ? <><UiIcon name="layers" size={12} /> 全部</> : f === '待助' ? <><UiIcon name="heart" size={12} /> 待助</> : <><UiIcon name="crown" size={12} /> 优秀</>}
                      </button>
                    ))}
                    <input className="hb-plaza-search" value={residentSquareSearch} onChange={e => onResidentSquareSearch(e.target.value)}
                      placeholder="搜索居民..." aria-label="搜索居民" />
                  </div>
                  {/* 广场名录：滚动展示全部，去掉前 6 截断 */}
                  <div className="hb-plaza-roster">
                    {squareBlocks.length > 0 ? squareBlocks.map((block: any, i: any) => (
                      <ResidentCard
                        key={block.id || i}
                        resident={{ block, metrics: getMetrics(block), message: '', hasDefect: hasCompletenessDefect(block) }}
                        variant="citizen"
                        compact
                        onVisit={() => onViewResidentProfile(block)}
                      />
                    )) : (
                      <div className="hb-plaza-empty">没有符合条件的居民</div>
                    )}
                  </div>
                  <div className="hb-plaza-message">“{homelessCommunity.message}”</div>
                </div>
              )
            }
            return null
          })()}
          {/* 社区一览排序工具栏 */}
          <div style={{ display: 'flex', gap: '6px', marginBottom: '12px', flexWrap: 'wrap' }}>
            {(['人口', '心情', '最近更新'] as const).map(s => (
              <button key={s} onClick={() => onCommunitySort(s)}
                className="hb-rococo-mini-badge"
                style={{ cursor: 'pointer', padding: isMobile ? '8px 14px' : undefined, fontSize: isMobile ? '13px' : undefined, border: communitySort === s ? '1.5px solid var(--hb-rococo-matte-gold)' : undefined, fontWeight: communitySort === s ? 700 : 400 }}>
                {s === '人口' ? <><UiIcon name="users" size={12} /> 人口</> : s === '心情' ? <><UiIcon name="heart" size={12} /> 心情</> : <><UiIcon name="clock" size={12} /> 最近更新</>}
              </button>
            ))}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(360px, 100%), 1fr))', gap: '16px' }}>
          {communities.filter(c => c.name !== '无家可归的居民')
            .sort((a, b) => communitySort === '人口' ? b.population - a.population
              : communitySort === '心情' ? b.avgHealth - a.avgHealth
              : ((b as any).lastUpdatedAt || (b as any).updatedAt || 0) - ((a as any).lastUpdatedAt || (a as any).updatedAt || 0))
            .map((community, index) => {
            const HOUSE_KEYS: Record<string, string> = {
              '编程': 'info', '写作': 'accent', '设计': 'danger', '学习': 'ok',
              '工作': 'neutral', '生活': 'gold', '阅读': 'info', '思考': 'warn',
            }
            const houseKey = HOUSE_KEYS[community.name] || 'gold'
            const avg = Math.max(0, Math.min(100, community.avgHealth || 0))
            const tone = avg >= 80 ? 'ok' : avg >= 60 ? 'warn' : 'danger'
            const tagFreq: Record<string, number> = {}
            ;(community.blocks || []).forEach((b: any) => (b.tags ?? []).forEach((t: any) => { const k = displayTag(t).replace(/^#+/, ''); if (k) tagFreq[k] = (tagFreq[k] || 0) + 1 }))
            const hotTags = Object.entries(tagFreq).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([tag]) => `#${tag}`).join('  ')
            const now = Date.now()
            const todayActive = ((community.blocks || []) as any[]).filter(b => {
              const ts = b.lastModifiedAt || b.updatedAt || b.createdAt || 0
              return ts && now - ts < 86400000
            }).length
            const faces = [...((community.blocks || []) as any[])]
              .sort((a, b) => (b.userRating || 0) - (a.userRating || 0) || (b.lastModifiedAt || 0) - (a.lastModifiedAt || 0))
              .slice(0, 3)
            const facesMore = Math.max(0, (community.population || 0) - faces.length)

            return (
              <div
                key={index}
                role="button"
                tabIndex={0}
                data-house={houseKey}
                onClick={() => onOpenCommunity(community)}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpenCommunity(community) } }}
                className="hb-community-card"
              >
                <div className="hb-community-head">
                  <div className="hb-community-avatar" aria-hidden="true">
                    <span className="hb-community-avatar-glyph">{community.name.slice(0, 1)}</span>
                  </div>
                  <div className="hb-community-title">
                    <div className="hb-community-name">{community.name}</div>
                    <div className="hb-community-meta">{community.population} 位居民{community.excellentCount > 0 ? ` · ${community.excellentCount} 位优秀` : ''}</div>
                  </div>
                  <div className="hb-community-score" data-tone={tone} style={{ ['--pct' as string]: avg }} title={`平均心情 ${avg}`}>
                    <b>{avg}</b><span>心情</span>
                  </div>
                </div>

                <div className="hb-community-bar" aria-hidden="true"><div style={{ width: `${avg}%` }} /></div>

                <div className="hb-community-tags">
                  {community.name === bestMoodName && <span className="hb-community-chip" data-tone="ok"><UiIcon name="heart" size={11} /> 心情最佳</span>}
                  {community.name === busiestName && <span className="hb-community-chip" data-tone="accent"><UiIcon name="flame" size={11} /> 最热闹</span>}
                  {community.excellentCount > 0 && <span className="hb-community-chip" data-tone="ok"><UiIcon name="crown" size={11} /> {community.excellentCount} 优质</span>}
                  {community.newbornCount > 0 && <span className="hb-community-chip" data-tone="ok"><UiIcon name="sprout" size={11} /> +{community.newbornCount}</span>}
                  {community.agingCount > 0 && <span className="hb-community-chip" data-tone="warn"><UiIcon name="user" size={11} /> {community.agingCount} 老化</span>}
                  {community.fatCount > 0 && <span className="hb-community-chip" data-tone="warn"><UiIcon name="ruler" size={11} /> {community.fatCount} 偏长</span>}
                  {community.departedCount > 0 && <span className="hb-community-chip" data-tone="danger"><UiIcon name="door-open" size={11} /> -{community.departedCount}</span>}
                </div>

                {hotTags && <div className="hb-community-hot"><UiIcon name="flame" size={12} /> 热门：{hotTags}</div>}

                <div className="hb-community-message">“{community.message}”</div>

                <div className="hb-community-foot">
                  <div className="hb-community-people" aria-label="居民代表">
                    {faces.map((b: any, i: number) => (
                      <span key={b.id || i} className="hb-community-face" data-tone={i === 0 ? 'gold' : 'plain'} title={b.title || '居民'}>
                        {(b.title || '居').slice(0, 1)}
                      </span>
                    ))}
                    {facesMore > 0 && <span className="hb-community-face is-more">+{facesMore}</span>}
                  </div>
                  <span className="hb-community-pulse" data-active={todayActive > 0 ? 'true' : 'false'}>
                    {todayActive > 0 ? <span className="hb-resident-status is-fresh" /> : <UiIcon name="moon" size={12} />}
                    {todayActive > 0 ? `今天 ${todayActive} 位动过` : '今天还没人动过'}
                    {community.avgHealth < 60 ? ' · 心情偏低' : ''}
                  </span>
                  <button onClick={(e) => { e.stopPropagation(); onOpenCommunity(community) }} className="hb-community-visit">
                    走访 <UiIcon name="chevron-right" size={12} />
                  </button>
                </div>
              </div>
            )
          })}
          </div>
        </div>
      )}
    </div>
  )
}

