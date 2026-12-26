import { UiIcon } from '../../../../components/Icons'
import React, { useMemo, useState } from 'react'
import type { DistressedResident } from '../types'
import { RESIDENT_FILTER_BY_KEY } from '../utils/residentFilters'
import type { ResidentFilterKey } from '../utils/residentFilters'
import { isExcellentResident, isDistressedResident } from '../utils/residentClassify'
import { hasUserTitle } from '../../../../core/blockTitle'
import { RESIDENT_BATCH_SIZE, nextResidentExtraCount, residentMoreLabel, residentVisibleCount } from '../utils/residentPaging'

/**
 * 🤝 居民页（2026-11-09 S4 初版 → 2026-12-24 改造成「全部居民」总览 · 豆包工作）
 *
 * 旧版只列待助居民，状态优秀/安稳的居民在这一页完全看不到，等于把小镇切成两半。
 * 新版三档切换：
 *  - 全部居民：待助在前、优秀在后，一屏看全小镇；
 *  - 需要帮助：今天先看 3 位 + 其余待助（问题类型收成一排可点小签，不再占一大块版图）；
 *  - 状态优秀：心情昂扬或三星优质，点开看档案 / 编辑。
 * 卡片统一成一张有头像环、心情刻度、状态徽章与底部动作的居民牌，全部走 CSS 语义令牌。
 */

interface HelpQueuePanelProps {
  /** 全部居民（含待助/普通/优秀） */
  allResidents: DistressedResident[]
  /** 待助居民（沿用缓存口径） */
  residents: DistressedResident[]
  maxDisplay: number
  /** 打开居民详情（信纸弹窗） */
  onOpenResident: (resident: DistressedResident) => void
  /** 去照料：调起编辑高亮块 */
  onCare: (resident: DistressedResident) => void
  /** 带筛选打开居民名册 */
  onOpenRoster: (filterLabel: string) => void
  isNarrow: boolean
}

type Scope = 'all' | 'help' | 'excellent'

const DISTRICTS: Array<{ key: ResidentFilterKey; icon: string }> = [
  { key: 'aging', icon: 'user' },
  { key: 'fat', icon: 'ruler' },
  { key: 'homeless', icon: 'clipboard-list' },
  { key: 'noTag', icon: 'tag' },
  { key: 'noTitle', icon: 'pencil' },
  { key: 'rarelyUpdated', icon: 'hourglass' },
]

function moodTone(score: number): 'ok' | 'warn' | 'danger' {
  if (score >= 80) return 'ok'
  if (score >= 60) return 'warn'
  return 'danger'
}

function moodIcon(score: number): string {
  if (score >= 80) return 'smile'
  if (score >= 60) return 'meh'
  return 'frown'
}

/** 一张居民牌：头像环 + 状态徽章 + 心情刻度 + 完整度 + 心声 + 动作 */
export const ResidentTile: React.FC<{
  resident: DistressedResident
  /** help | excellent | steady */
  status: 'help' | 'excellent' | 'steady'
  featured?: boolean
  onOpenProfile: () => void
  onCare?: () => void
}> = ({ resident, status, featured, onOpenProfile, onCare }) => {
  const { block, metrics } = resident
  const title = block.title || '未命名居民'
  const score = Math.max(0, Math.min(100, metrics.healthScore))
  const tone = status === 'help' ? moodTone(score) : status === 'excellent' ? 'ok' : moodTone(score)
  const statusLabel = status === 'help' ? '需要帮助' : status === 'excellent' ? '状态优秀' : '安稳居民'
  const statusIcon = status === 'help' ? 'heart' : status === 'excellent' ? 'crown' : 'leaf'
  const theme = block.theme || '无家可归'
  const tags = (block.tags || []).slice(0, 2)
  const unnamed = !hasUserTitle(block)

  return (
    <article
      className={`hb-resident-tile is-${status}`}
      data-tone={tone}
      data-featured={featured ? 'true' : 'false'}
      role="button"
      tabIndex={0}
      title={resident.message || title}
      onClick={onOpenProfile}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpenProfile() } }}
    >
      <span className="hb-resident-tile-crest" aria-hidden="true"><UiIcon name={statusIcon} size={12} /></span>
      <header className="hb-resident-tile-head">
        <div className="hb-resident-tile-ring" style={{ ['--pct' as string]: score }} data-tone={tone}>
          <span className="hb-resident-tile-avatar"><UiIcon name={moodIcon(score)} size={18} /></span>
        </div>
        <div className="hb-resident-tile-id">
          <div className="hb-resident-tile-titleline">
            <span className="hb-resident-tile-name" title={title}>{title}</span>
            {unnamed && <span className="hb-card-chip" data-tone="neutral">首行命名</span>}
          </div>
          <div className="hb-resident-tile-meta">
            <span><UiIcon name="map-pin" size={11} /> {theme}</span>
            {status !== 'steady' && (
              <span className="hb-resident-tile-badge" data-tone={status === 'help' ? 'danger' : 'ok'}>
                <UiIcon name={statusIcon} size={10} /> {statusLabel}
              </span>
            )}
          </div>
        </div>
        <div className="hb-resident-tile-mood" data-tone={tone} title="心情值">
          <b>{score}</b>
          <span>心情</span>
        </div>
      </header>

      <div className="hb-resident-tile-meters">
        <div className="hb-resident-tile-meter">
          <span>心情</span>
          <div className="hb-resident-tile-track" data-tone={tone} aria-hidden="true">
            <i style={{ width: `${score}%` }} />
          </div>
          <em>{score}</em>
        </div>
        <div className="hb-resident-tile-meter">
          <span>完整度</span>
          <div className="hb-resident-tile-track" data-tone="neutral" aria-hidden="true">
            <i style={{ width: `${Math.max(0, Math.min(100, metrics.completenessScore))}%` }} />
          </div>
          <em>{metrics.completenessScore}%</em>
        </div>
      </div>

      {resident.message
        ? <p className="hb-resident-tile-quote">“{resident.message}”</p>
        : <p className="hb-resident-tile-quote is-empty">住在「{theme}」，一切如常。</p>}

      <footer className="hb-resident-tile-foot">
        <div className="hb-resident-tile-tags">
          {tags.length > 0
            ? tags.map(t => <span key={t} className="hb-resident-tile-tag">#{t}</span>)
            : <span className="hb-resident-tile-tag is-muted">无标签</span>}
        </div>
        <div className="hb-resident-tile-actions">
          {onCare && (
            <button
              type="button"
              className="hb-card-btn is-primary"
              onClick={(e) => { e.stopPropagation(); onCare() }}
            >去照料 <UiIcon name="chevron-right" size={12} /></button>
          )}
          <button
            type="button"
            className="hb-card-btn is-ghost"
            onClick={(e) => { e.stopPropagation(); onOpenProfile() }}
          ><UiIcon name="contact" size={12} /> 档案</button>
        </div>
      </footer>
    </article>
  )
}

export const HelpQueuePanel: React.FC<HelpQueuePanelProps> = ({
  allResidents, residents, maxDisplay, onOpenResident, onCare, onOpenRoster, isNarrow,
}) => {
  const [scope, setScope] = useState<Scope>('all')
  // 长列表保护（2026-12-26 压测）：一次只追加一批，避免 2500+ 居民卡片同步挂载卡死主线程
  const [extraCount, setExtraCount] = useState(0)

  const total = residents.length
  const allCount = allResidents.length

  const excellentList = useMemo(
    () => allResidents.filter(r => isExcellentResident(r.block, r.metrics) && !isDistressedResident(r.block, r.metrics)),
    [allResidents]
  )

  // 全部居民：待助（心情低的在前）→ 优秀（心情高的在前）→ 普通居民
  const sortedAll = useMemo(() => {
    const helpIds = new Set(residents.map(r => r.block.id || r.block.title))
    const rank = (r: DistressedResident): number => {
      if (helpIds.has(r.block.id || r.block.title)) return 0
      if (isExcellentResident(r.block, r.metrics)) return 1
      return 2
    }
    return [...allResidents].sort((a, b) => {
      const ra = rank(a); const rb = rank(b)
      if (ra !== rb) return ra - rb
      return ra === 2 ? b.metrics.healthScore - a.metrics.healthScore : a.metrics.healthScore - b.metrics.healthScore
    })
  }, [allResidents, residents])

  const todayThree = useMemo(
    () => [...residents].sort((a, b) => a.metrics.healthScore - b.metrics.healthScore).slice(0, 3),
    [residents]
  )

  const districts = useMemo(() => DISTRICTS
    .map(({ key, icon }) => {
      const def = RESIDENT_FILTER_BY_KEY[key]
      const count = residents.filter(r => def.test(r.block, r.metrics)).length
      return { key, icon, label: def.label, count }
    })
    .filter(d => d.count > 0)
    .sort((a, b) => b.count - a.count), [residents])

  const statusOf = (r: DistressedResident): 'help' | 'excellent' | 'steady' => {
    if (residents.some(x => (x.block.id || x.block.title) === (r.block.id || r.block.title))) return 'help'
    if (isExcellentResident(r.block, r.metrics)) return 'excellent'
    return 'steady'
  }

  const pageSize = Math.max(6, maxDisplay || 9)
  const listForScope = scope === 'all' ? sortedAll : scope === 'help' ? residents : excellentList
  const shownCount = residentVisibleCount(pageSize, extraCount, listForScope.length)
  const shown = listForScope.slice(0, shownCount)
  const rest = listForScope.length - shown.length
  const canCollapse = extraCount > 0

  const tabs: Array<{ key: Scope; label: string; icon: string; count: number; tone: string }> = [
    { key: 'all', label: '全部居民', icon: 'users', count: allCount, tone: 'neutral' },
    { key: 'help', label: '需要帮助', icon: 'heart', count: total, tone: 'danger' },
    { key: 'excellent', label: '状态优秀', icon: 'crown', count: excellentList.length, tone: 'ok' },
  ]

  return (
    <div className="hb-resident-board">
      <div className="hb-resident-board-bar">
        <div className="hb-resident-board-tabs" role="tablist" aria-label="居民筛选">
          {tabs.map(t => (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={scope === t.key}
              className="hb-resident-board-tab"
              data-active={scope === t.key ? 'true' : 'false'}
              data-tone={t.tone}
              onClick={() => { setScope(t.key); setExtraCount(0) }}
            >
              <UiIcon name={t.icon} size={14} />
              <span>{t.label}</span>
              <b>{t.count}</b>
            </button>
          ))}
        </div>
        <button
          type="button"
          className="hb-community-visit"
          onClick={() => onOpenRoster(scope === 'excellent' ? '优秀' : scope === 'help' ? '全部' : '全部')}
        ><UiIcon name="clipboard-list" size={12} /> 打开名册</button>
      </div>

      {/* 待助问题类型：收成一排可点小签，不再占一整块版图 */}
      {scope === 'help' && districts.length > 0 && (
        <div className="hb-resident-board-districts" aria-label="待助类型">
          <span className="hb-resident-board-districts-label">问题类型</span>
          {districts.map(d => (
            <button
              key={d.key}
              type="button"
              className="hb-resident-board-chip"
              title={`${d.label} · ${d.count} 位`}
              onClick={() => onOpenRoster(d.label)}
            ><UiIcon name={d.icon} size={12} /> {d.label}<b>{d.count}</b></button>
          ))}
        </div>
      )}

      {scope === 'help' && todayThree.length > 0 && (
        <>
          <h3 className="hb-rococo-section-title">
            <span className="ico"><UiIcon name="sun" size={15} /></span>
            <span className="txt">今天先看这 3 位</span>
            <span className="hint">心情最低的，先照顾他们</span>
          </h3>
          <div className="hb-resident-board-grid is-featured">
            {todayThree.map(r => (
              <ResidentTile
                key={r.block.id || r.block.title}
                resident={r}
                status="help"
                featured
                onOpenProfile={() => onOpenResident(r)}
                onCare={() => onCare(r)}
              />
            ))}
          </div>
        </>
      )}

      <h3 className="hb-rococo-section-title">
        <span className="ico"><UiIcon name={scope === 'excellent' ? 'crown' : scope === 'help' ? 'heart' : 'users'} size={15} /></span>
        <span className="txt">
          {scope === 'all' ? '小镇全部居民' : scope === 'help' ? `其余需要帮助的居民` : '状态优秀的居民'}
        </span>
        <span className="hint">
          {scope === 'all'
            ? `${allCount} 位 · 待助 ${total} · 优秀 ${excellentList.length}`
            : scope === 'help'
              ? `共 ${total} 位`
              : `共 ${excellentList.length} 位 · 心情昂扬或三星优质`}
        </span>
      </h3>

      {listForScope.length === 0 ? (
        <div className="hb-resident-board-empty">
          <UiIcon name={scope === 'help' ? 'sparkles' : 'leaf'} size={18} />
          <b>{scope === 'help' ? '今天没有需要帮助的居民' : scope === 'excellent' ? '还没有状态优秀的居民' : '还没有居民'}</b>
          <span>{scope === 'help' ? '小镇状态不错，切到「全部居民」看看大家吧。' : scope === 'excellent' ? '补完档案、写上标题与标签，居民心情会慢慢涨起来。' : '去笔记里创建第一条高亮块，小镇就会迎来第一位居民。'}</span>
        </div>
      ) : (
        <>
          <div className="hb-resident-board-grid">
            {shown.map(r => {
              const st = statusOf(r)
              return (
                <ResidentTile
                  key={r.block.id || r.block.title}
                  resident={r}
                  status={st}
                  onOpenProfile={() => onOpenResident(r)}
                  onCare={st === 'help' ? () => onCare(r) : undefined}
                />
              )
            })}
          </div>
          {(rest > 0 || canCollapse) && (
            <div className="hb-resident-board-more">
              <button
                type="button"
                className="hb-rococo-btn"
                style={{ height: 'auto', minHeight: 36, background: 'var(--wb-c-surface)', color: 'var(--hb-rococo-plum-ink)', border: '1px solid var(--hb-rococo-border-fine)' }}
                onClick={() => setExtraCount(c => nextResidentExtraCount(c, shown.length, listForScope.length))}
              >
                <UiIcon name={rest > 0 ? 'chevron-down' : 'chevron-up'} size={13} />
                {rest > 0
                  ? residentMoreLabel(rest, RESIDENT_BATCH_SIZE)
                  : `收起，只看前面 ${pageSize} 位`}
              </button>
              <span className="hb-resident-board-more-note">
                当前显示 {shown.length} / {listForScope.length} 位{isNarrow ? '' : ' · 点卡片看档案'}
              </span>
            </div>
          )}
        </>
      )}
    </div>
  )
}