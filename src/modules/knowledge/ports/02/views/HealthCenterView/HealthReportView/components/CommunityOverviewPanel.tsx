import React from 'react'
import { UiIcon } from '../../../../components/Icons'
import { rococoColors } from '../components/RococoCard'
import { ResidentCard } from '../components/ResidentCard'
import { hasCompletenessDefect } from '../generators'
import { isDistressedResident, isExcellentResident } from '../utils/residentClassify'
import type { HighlightBlock } from '../../../../types.ts'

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
                <div key="homeless-square" className="hb-rococo-tint" style={{
                  width: '100%',
                  padding: '20px',
                  background: 'var(--wb-c-surface)',
                  borderRadius: '12px',
                  border: '2px dashed var(--hb-rococo-matte-gold)'
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '12px' }}>
                    <div style={{
                      width: '40px',
                      height: '40px',
                      borderRadius: '50%',
                      background: 'var(--hb-rococo-ribbon)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontSize: '20px',
                      boxShadow: '0 4px 8px rgba(201,168,108,0.3)'
                    }}><UiIcon name="landmark" size={20} /></div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <h4 style={{ fontSize: '16px', fontWeight: 'bold', margin: 0, color: 'var(--hb-rococo-plum-ink)' }}>居民广场</h4>
                      <p style={{ fontSize: '11px', color: 'var(--hb-rococo-info)', margin: '2px 0 0 0' }}>无家可归的居民聚集地 · {homelessCommunity.population}位居民</p>
                    </div>
                    <button onClick={() => { onSelectCommunity(homelessCommunity); onShowCommunityDetail() }} className="hb-rococo-btn" style={{ flexShrink: 0 }}>
                      <UiIcon name="eye" size={13} /> 走访
                    </button>
                  </div>
                  {/* 筛选 + 搜索（承接无家可归者的统一归口） */}
                  <div style={{ display: 'flex', gap: '6px', marginBottom: '10px', flexWrap: 'wrap', alignItems: 'center' }}>
                    {(['全部', '待助', '优秀'] as const).map(f => (
                      <button key={f} onClick={() => onResidentSquareFilter(f)} className="hb-rococo-mini-badge" style={{ cursor: 'pointer', padding: isMobile ? '8px 14px' : undefined, fontSize: isMobile ? '13px' : undefined, border: residentSquareFilter === f ? '1.5px solid var(--hb-rococo-matte-gold)' : undefined, fontWeight: residentSquareFilter === f ? 700 : 400 }}>
                        {f === '全部' ? <><UiIcon name="layers" size={12} /> 全部</> : f === '待助' ? <><UiIcon name="heart" size={12} /> 待助</> : <><UiIcon name="crown" size={12} /> 优秀</>}
                      </button>
                    ))}
                    <input value={residentSquareSearch} onChange={e => onResidentSquareSearch(e.target.value)}
                      placeholder="搜索居民..."
                      style={{ flex: 1, minWidth: '120px', padding: '6px 12px', fontSize: '12px', background: 'var(--hb-rococo-cream)', border: '1px solid var(--hb-rococo-border)', borderRadius: '10px', color: 'var(--hb-rococo-plum-ink)', outline: 'none' }} />
                  </div>
                  {/* 沙龙名录：滚动展示全部，去掉前 6 截断 */}
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', marginBottom: '12px', maxHeight: '300px', overflowY: 'auto' }}>
                    {squareBlocks.length > 0 ? squareBlocks.map((block: any, i: any) => (
                      <div key={block.id || i} style={{ flex: '0 0 auto', width: '170px' }}>
                        <ResidentCard
                          resident={{ block, metrics: getMetrics(block), message: '', hasDefect: hasCompletenessDefect(block) }}
                          variant="citizen"
                          compact
                          onVisit={() => onViewResidentProfile(block)}
                        />
                      </div>
                    )) : (
                      <div style={{ fontSize: '11px', color: 'var(--hb-rococo-info)', padding: '8px' }}>没有符合条件的居民</div>
                    )}
                  </div>
                  <div style={{ fontSize: '11px', color: 'var(--hb-rococo-plum-ink)', fontStyle: 'italic', padding: '8px', background: 'var(--hb-rococo-info-bg)', borderRadius: '6px' }}>
                    "{homelessCommunity.message}"
                  </div>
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
            const themeColors: { [key: string]: { bg: string; border: string; badge: string } } = {
              '编程': { bg: '#F1E4D2', border: '#8C7A5C', badge: '#8C7A5C' },
              '写作': { bg: '#F6E8D3', border: '#B96A31', badge: '#B96A31' },
              '设计': { bg: '#F3E0D8', border: '#B8624F', badge: '#B8624F' },
              '学习': { bg: '#ECE7D6', border: '#8A8A5C', badge: '#8A8A5C' },
              '工作': { bg: '#E8E0D5', border: '#7C6A57', badge: '#7C6A57' },
              '生活': { bg: '#F7E6D0', border: '#C9783C', badge: '#C9783C' },
              '阅读': { bg: '#EFE2D6', border: '#9A6B54', badge: '#9A6B54' },
              '思考': { bg: '#F2DFC9', border: '#A85A26', badge: '#A85A26' }
            }
            const themeColor = themeColors[community.name] || { bg: '#F8EFE2', border: '#BE854A', badge: '#BE854A' }
            const avg = Math.max(0, Math.min(100, community.avgHealth || 0))
            const tagFreq: Record<string, number> = {}
            ;(community.blocks || []).forEach((b: any) => (b.tags ?? []).forEach((t: any) => { tagFreq[t] = (tagFreq[t] || 0) + 1 }))
            const hotTags = Object.entries(tagFreq).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([tag, cnt]) => `#${tag}`).join('  ')
            const now = Date.now()
            const todayActive = ((community.blocks || []) as any[]).filter(b => {
              const ts = b.lastModifiedAt || b.updatedAt || b.createdAt || 0
              return ts && now - ts < 86400000
            }).length

            return (
              <div
                key={index}
                role="button"
                tabIndex={0}
                onClick={() => onOpenCommunity(community)}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpenCommunity(community) } }}
                className="hb-community-card"
              >
                <div className="hb-community-head">
                  <div className="hb-community-avatar" style={{ color: themeColor.border, background: `color-mix(in srgb, ${themeColor.border} 14%, transparent)` }}>{community.name.slice(0, 1)}</div>
                  <div className="hb-community-title">
                    <div className="hb-community-name">{community.name}</div>
                    <div className="hb-community-meta">{community.population} 位居民{community.excellentCount > 0 ? ` · ${community.excellentCount} 位优秀` : ''}</div>
                  </div>
                  <div className="hb-community-score" data-tone={avg >= 80 ? 'ok' : avg >= 60 ? 'warn' : 'danger'}>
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

