import { UiIcon } from './Icons'
import React, { useState, useMemo, useEffect } from 'react'
import { App } from 'obsidian'
import type { HighlightBlock } from '../types'
import { ImmersionCard } from './ImmersionCard'
import { RandomRoamModal } from './RandomRoamModal'
import { getThemeColor } from '../utils/helpers'
import {
  StreamSession, StrataRange, groupByDay, filterByRange, resolveSession, dateKeyOf, sampleStream, sampleRain, pickStrataTimestamp, StreamKind, StrataDayGroup,
  nextRoamBatch, RoamProgress,
} from '../core/streamSampler'
import { getStreamHistory, pushStreamSession, removeStreamSession, getRainProgress, saveRainProgress, getStreamProgress, saveStreamProgress } from '../core/memory/analyticsStorage'

interface StreamStrataModalProps {
  app: App
  plugin: any
  blocks: HighlightBlock[]
  tagColors?: Record<string, string>
  themes?: { name: string; color: string; templateId?: number | null }[]
  isMobile?: boolean
  showRelativeTime?: boolean
  streamCount?: number
  onCopy: (block: HighlightBlock) => void
  onNavigate: (filePath: string, lineNumber?: number, blockId?: string, refToBlockId?: string) => void
  onToggleFavorite: (id: string) => void
  onTogglePlanToCite: (id: string) => void
  onRate?: (id: string, rating: number) => void
  onEdit: (block: HighlightBlock) => void
  onSaveContent: (id: string, content: string) => void
  onOpenInFlomo: (id: string) => void
  /** 2026-12-27：选择页直接调整每轮抽取数并持久化到 streamCount（不传则只在本轮生效） */
  onStreamCountChange?: (count: number) => void
  onClose: () => void
}

export function StreamStrataModal(props: StreamStrataModalProps) {
  const {
    app, plugin, blocks, tagColors = {}, themes = [], isMobile = false, showRelativeTime = true,
    streamCount = 10, onCopy, onNavigate, onToggleFavorite, onTogglePlanToCite, onRate = () => {}, onEdit, onSaveContent, onOpenInFlomo, onStreamCountChange, onClose,
  } = props

  const [mode, setMode] = useState<'select' | 'stream' | 'strata'>('select')
  // 每轮抽取数：在设置页与模态内都能调，夹 1..50；只在值变化时回写 host.settings.streamCount。
  const [drawCount, setDrawCount] = useState<number>(() => Math.max(1, Math.min(50, streamCount)))
  const changeDrawCount = (next: number) => {
    const clamped = Math.max(1, Math.min(50, Math.round(next)))
    setDrawCount(clamped)
    if (clamped !== streamCount) onStreamCountChange?.(clamped)
  }

  // 高亮块缓存可能加载较慢：blocks 为空时轮询 plugin.blocks，期间显示「加载中」，
  // 加载完自动出数据；加载完仍空才显示空态。避免缓存慢导致直接空白。
  const [liveBlocks, setLiveBlocks] = useState<HighlightBlock[]>(blocks)
  const [loading, setLoading] = useState<boolean>(blocks.length === 0)
  useEffect(() => {
    if (blocks.length > 0) { setLiveBlocks(blocks); setLoading(false); return }
    let timer: any = null
    let elapsed = 0
    const poll = () => {
      const fresh = (plugin?.blocks as HighlightBlock[] | undefined) ?? []
      if (fresh.length > 0) {
        setLiveBlocks(fresh); setLoading(false)
        if (timer) clearInterval(timer)
        return
      }
      elapsed += 300
      if (elapsed >= 8000) { setLoading(false); if (timer) clearInterval(timer) }
    }
    poll()
    timer = setInterval(poll, 300)
    return () => { if (timer) clearInterval(timer) }
  }, [blocks, plugin])

  const [streamKind, setStreamKind] = useState<StreamKind>('stream')
  const [streamTick, setStreamTick] = useState(0)
  const [showSea, setShowSea] = useState(false)
  const [seaTick, setSeaTick] = useState(0)
  const [replayBlocks, setReplayBlocks] = useState<HighlightBlock[] | undefined>(undefined)

  // 溪流/降水：轮次制存量阅读——从「本轮尚未抽过」的补集抽取，抽满一轮自动重置。
  const [streamBatch, setStreamBatch] = useState<HighlightBlock[]>([])
  const [roamRound, setRoamRound] = useState<number>(1)
  const [roamSeen, setRoamSeen] = useState<number>(0)
  const [roamJustCompleted, setRoamJustCompleted] = useState<boolean>(false)

  // 进入漫游 / 重新漫游时，按当前 kind 取独立游标的补集批次（只读不写：本批不算已读）
  const drawRoamBatch = () => {
    if (liveBlocks.length === 0) { setStreamBatch([]); return }
    const n = Math.max(1, Math.min(drawCount, 50))
    const progress: RoamProgress = streamKind === 'rain' ? getRainProgress() : getStreamProgress()
    const { batch } = nextRoamBatch(liveBlocks, progress, n, streamKind)
    setStreamBatch(batch)
    // 进度条显示「已读 X」= 持久化的 seen（不含本批，本批是即将读的）
    setRoamRound(progress.round)
    setRoamSeen(progress.seenIds.length)
    setRoamJustCompleted(false)
  }

  // 进入漫游 / 重新漫游 / 切换 kind 时，按当前 kind 取独立游标的补集批次
  useEffect(() => { drawRoamBatch() }, [streamTick, streamKind, liveBlocks, drawCount]) // eslint-disable-line react-hooks/exhaustive-deps

  const streamSeed = useMemo(() => `rnd-${streamTick}-${Date.now()}`, [streamTick])

  // 读完（走到最后一张/点完成）才把本批并入轮次进度并落盘——打开即计入已读的问题在此修掉
  const commitRoamBatch = (sessionBlocks: HighlightBlock[]) => {
    const blockIds = sessionBlocks.map(b => b.id)
    const progress: RoamProgress = streamKind === 'rain' ? getRainProgress() : getStreamProgress()
    const merged: RoamProgress = {
      seenIds: Array.from(new Set(progress.seenIds.concat(blockIds))),
      round: progress.round,
      updatedAt: Date.now(),
    }
    // 并入后若覆盖全集 → 标记本轮完成（下一轮将在下次抽取时重置并 round+1）
    const allIds = new Set(blocks.map(b => b.id))
    const completed = merged.seenIds.filter(id => allIds.has(id)).length >= allIds.size
    if (streamKind === 'rain') saveRainProgress(merged); else saveStreamProgress(merged)
    setRoamRound(merged.round)
    setRoamSeen(merged.seenIds.length)
    setRoamJustCompleted(completed)
    return completed
  }

  const handleStreamFinished = (sessionBlocks: HighlightBlock[]) => {
    pushStreamSession({
      date: dateKeyOf(Date.now()),
      seed: streamSeed,
      count: sessionBlocks.length,
      blockIds: sessionBlocks.map(b => b.id),
      kind: streamKind,
    }, plugin?.settings?.streamHistoryLimit ?? 20)
    // 回看（replay）不计轮次；正常漫游才把本批并入已读
    if (!replayBlocks) commitRoamBatch(sessionBlocks)
    setSeaTick(t => t + 1)
  }

  const sea = useMemo<StreamSession[]>(() => {
    return getStreamHistory()
  }, [seaTick])

  const reopenSession = (session: StreamSession) => {
    const resolved = resolveSession(session, blocks)
    setReplayBlocks(resolved.length > 0 ? resolved : undefined)
    setShowSea(false)
  }

  const onRemoveSession = (date: string) => {
    removeStreamSession(date)
    setSeaTick(t => t + 1)
  }

  // 地层：范围过滤 + 按天分组（按时间倒序，最新一天在上）
  // 默认展示「今日高亮块」；7/15/30 天切换不同范围的层。
  // 按天折叠：默认仅展开最新一天（今日），其余天折叠成层带，点击展开当天时间线——避免全展开高度爆炸。
  const [range, setRange] = useState<StrataRange>('today')
  // undefined = 尚未初始化（自动展开最新一天）；null = 用户主动全部收起；string = 当前展开的日期。
  // 修复：此前 null 被 effect 当成「未初始化」立刻回填最新一天，点击收起只闪一下不折叠。
  const [expandedDay, setExpandedDay] = useState<string | null | undefined>(undefined)

  const strataGroups = useMemo(() => {
    const filtered = filterByRange(liveBlocks, range)
    return groupByDay(filtered)
  }, [liveBlocks, range])

  useEffect(() => {
    if (strataGroups.length === 0) return
    setExpandedDay(prev => {
      if (prev === undefined) return strataGroups[0].dateKey
      if (prev !== null && strataGroups.some(g => g.dateKey === prev)) return prev
      return prev
    })
  }, [strataGroups])

  // 地层头部文案：与 strataGroups 联动，必须在所有 early return 之前调用
  const header = useMemo(() => buildStrataHeader(strataGroups, range), [strataGroups, range])

  const overview = useMemo(() => {
    const total = liveBlocks.length
    const groups = groupByDay(liveBlocks)
    const todayCount = groups.find((g) => g.dateKey === dateKeyOf(Date.now()))?.count ?? 0
    const dayKeys = new Set(groups.map((g) => g.dateKey))
    let streak = 0
    for (let i = 0; i < 400; i++) {
      const key = dateKeyOf(Date.now() - i * 86400000)
      if (dayKeys.has(key)) streak++
      else if (i === 0) continue
      else break
    }
    const qualityCount = liveBlocks.filter((b) => Boolean(b.isStar || b.isFavorite || (b.userRating ?? 0) >= 3)).length
    return { total, todayCount, streak, dayCount: groups.length, qualityCount }
  }, [liveBlocks])

  const lastSession = sea[0]
  const reopenLastSession = () => {
    if (!lastSession) return
    const resolved = resolveSession(lastSession, liveBlocks)
    setStreamKind(lastSession.kind === 'rain' ? 'rain' : 'stream')
    setReplayBlocks(resolved.length > 0 ? resolved : undefined)
    setMode('stream')
  }

  if (mode === 'select') {
    return (
      <div className="hb-stream-strata-modal hb-ss-select" data-mobile={isMobile}>
        <div className="hb-ss-select-head">
          <div className="hb-ss-title-wrap">
            <span className="hb-ss-title-ico"><UiIcon name="waves" size={18} /></span>
            <div className="hb-ss-title-text">
              <div className="hb-ss-title">溪流与地层</div>
              <div className="hb-ss-subtitle">在高亮块里漫游，或看看时间留下了什么</div>
            </div>
          </div>
          <div className="hb-ss-head-actions">
            <button
              type="button"
              className="hb-ss-head-btn"
              onClick={() => plugin?.showTimeArchiveModal()}
            >
              <UiIcon name="book-open" size={14} /><span>时光档案</span>
            </button>
            <button type="button" className="hb-ss-head-btn hb-ss-head-btn--quiet" onClick={onClose}>
              退出 (Esc)
            </button>
          </div>
        </div>

        {/* 总览 + 每轮抽取数：让用户进模态前就看见库存与密度 */}
        <div className="hb-ss-overview">
          <div className="hb-ss-stats">
            <div className="hb-ss-stat">
              <span className="hb-ss-stat-num">{overview.total}</span>
              <span className="hb-ss-stat-label">全库高亮块</span>
            </div>
            <div className="hb-ss-stat">
              <span className="hb-ss-stat-num">{overview.todayCount}</span>
              <span className="hb-ss-stat-label">今日新增</span>
            </div>
            <div className="hb-ss-stat">
              <span className="hb-ss-stat-num">{overview.streak}</span>
              <span className="hb-ss-stat-label">连续记录天</span>
            </div>
            <div className="hb-ss-stat">
              <span className="hb-ss-stat-num">{overview.qualityCount}</span>
              <span className="hb-ss-stat-label">高质量卡片</span>
            </div>
          </div>
          <div className="hb-ss-count-control" role="group" aria-label="每轮抽取数量">
            <span className="hb-ss-count-label">每轮抽取</span>
            <button
              type="button"
              className="hb-ss-count-btn"
              aria-label="减少抽取数量"
              disabled={drawCount <= 1}
              onClick={() => changeDrawCount(drawCount - 1)}
            >
              <UiIcon name="minus" size={12} />
            </button>
            <span className="hb-ss-count-value">{drawCount}<small>粒</small></span>
            <button
              type="button"
              className="hb-ss-count-btn"
              aria-label="增加抽取数量"
              disabled={drawCount >= 50}
              onClick={() => changeDrawCount(drawCount + 1)}
            >
              <UiIcon name="plus" size={12} />
            </button>
          </div>
        </div>

        <div className="hb-stream-strata-select-grid">
          <button
            type="button"
            onClick={() => { setStreamKind('stream'); setReplayBlocks(undefined); setMode('stream') }}
            className="hb-stream-strata-select-card stream"
          >
            <span className="hb-ss-card-top">
              <span className="hb-ss-card-ico"><UiIcon name="waves" size={18} /></span>
              <span className="hb-ss-card-heading">
                <span className="hb-ss-card-kicker">智能随机 · 高质量优先</span>
                <span className="hb-stream-strata-card-title">溪流</span>
              </span>
              <span className="hb-ss-card-arrow"><UiIcon name="chevron-right" size={16} /></span>
            </span>
            <span className="hb-stream-strata-card-desc">
              先从星标 / 收藏 / 精华的高质量卡片里优先抽取约 60%，再从全库随机补足到 {drawCount} 粒，适合温习最有价值的记录。
            </span>
            <span className="hb-stream-strata-card-tags">
              <span className="hb-stream-strata-tag">约 60% 高质量</span>
              <span className="hb-stream-strata-tag">每次 {drawCount} 粒</span>
              <span className="hb-stream-strata-tag">可评分 / 收藏 / 计划引用</span>
            </span>
            <span className="hb-ss-card-foot">
              <span className="hb-ss-card-meta">高质量池 {overview.qualityCount} 粒 · 全库 {overview.total} 粒</span>
              <span className="hb-ss-card-cta">开始漫游</span>
            </span>
          </button>

          <button
            type="button"
            onClick={() => { setStreamKind('rain'); setReplayBlocks(undefined); setMode('stream') }}
            className="hb-stream-strata-select-card rain"
          >
            <span className="hb-ss-card-top">
              <span className="hb-ss-card-ico"><UiIcon name="cloud-rain" size={18} /></span>
              <span className="hb-ss-card-heading">
                <span className="hb-ss-card-kicker">全库随机 · 偶遇</span>
                <span className="hb-stream-strata-card-title">降水</span>
              </span>
              <span className="hb-ss-card-arrow"><UiIcon name="chevron-right" size={16} /></span>
            </span>
            <span className="hb-stream-strata-card-desc">
              从全库完全随机抽 {drawCount} 粒，不设任何筛选。像雨天偶遇，适合发现意料之外的知识碎片。
            </span>
            <span className="hb-stream-strata-card-tags">
              <span className="hb-stream-strata-tag">全库随机</span>
              <span className="hb-stream-strata-tag">每次 {drawCount} 粒</span>
              <span className="hb-stream-strata-tag">不设筛选</span>
            </span>
            <span className="hb-ss-card-foot">
              <span className="hb-ss-card-meta">全库 {overview.total} 粒 · 无筛选</span>
              <span className="hb-ss-card-cta">开始降水</span>
            </span>
          </button>

          <button
            type="button"
            onClick={() => { setMode('strata'); setExpandedDay(undefined) }}
            className="hb-stream-strata-select-card strata"
          >
            <span className="hb-ss-card-top">
              <span className="hb-ss-card-ico"><UiIcon name="mountain" size={18} /></span>
              <span className="hb-ss-card-heading">
                <span className="hb-ss-card-kicker">时间沉积 · 按天铺层</span>
                <span className="hb-stream-strata-card-title">地层</span>
              </span>
              <span className="hb-ss-card-arrow"><UiIcon name="chevron-right" size={16} /></span>
            </span>
            <span className="hb-stream-strata-card-desc">
              按天铺成地质层理，厚度随当天块数阶梯增长。默认展开今日，可切 7 / 15 / 30 天，点日期层带展开当天时间线。
            </span>
            <span className="hb-stream-strata-card-tags">
              <span className="hb-stream-strata-tag">今日默认</span>
              <span className="hb-stream-strata-tag">7 / 15 / 30 天</span>
              <span className="hb-stream-strata-tag">垂直时间线</span>
            </span>
            <span className="hb-ss-card-foot">
              <span className="hb-ss-card-meta">今日 {overview.todayCount} 粒 · 已沉积 {overview.dayCount} 天</span>
              <span className="hb-ss-card-cta">查看地层</span>
            </span>
          </button>
        </div>

        {lastSession && (
          <div className="hb-ss-last">
            <span className="hb-ss-last-ico"><UiIcon name="history" size={14} /></span>
            <span className="hb-ss-last-label">上次漫游</span>
            <span className="hb-ss-last-meta">
              {lastSession.kind === 'rain' ? '降水' : '溪流'} · {lastSession.date} · {lastSession.count} 粒
            </span>
            <button type="button" className="hb-ss-last-btn" onClick={reopenLastSession}>
              回看这批
            </button>
          </div>
        )}
      </div>
    )
  }

  // ================= 溪流模式 =================
  if (mode === 'stream') {
    if (showSea) {
      return (
        <div className="hb-sea-page hb-stream-strata-modal" data-mobile={isMobile}>
          <div className="hb-sea-header">
            <div className="hb-sea-title"><UiIcon name="waves" size={15} /><span>大海 · 汇入的漫游</span></div>
            <div className="hb-ss-head-actions">
              <button
                type="button"
                className="hb-ss-head-btn"
                onClick={() => { setShowSea(false); setReplayBlocks(undefined) }}
              >
                返回
              </button>
              <button type="button" className="hb-ss-head-btn hb-ss-head-btn--quiet" onClick={onClose}>
                退出
              </button>
            </div>
          </div>

          {sea.length === 0 ? (
            <div style={{ textAlign: 'center', color: 'var(--text-muted)', padding: 32 }}>还没有汇入的漫游。去「溪流」或「降水」漫游一轮吧～</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {sea.map((s, i) => (
                <div key={i} className={`hb-sea-item ${s.kind === 'rain' ? 'is-rain' : 'is-stream'}`}>
                  <div className="hb-sea-item-body-wrap">
                  <button type="button" className="hb-sea-item-body" onClick={() => reopenSession(s)}>
                    <div className="hb-sea-item-meta">
                      <span className="hb-sea-item-kind">{s.kind === 'rain' ? <span><UiIcon name="cloud-rain" size={12} /> 降水</span> : <span><UiIcon name="waves" size={12} /> 溪流</span>}</span>
                      <span className="hb-sea-item-dot" />
                      <span>{s.date}</span>
                      <span className="hb-sea-item-dot" />
                      <span>{s.count} 粒</span>
                    </div>
                    <div className="hb-sea-item-hint">点击回看这批漫游</div>
                  </button>
                  <button
                    type="button"
                    className="hb-sea-item-remove"
                    title="从大海移除这条记录"
                    aria-label="从大海移除这条记录"
                    onClick={(e) => { e.stopPropagation(); onRemoveSession(s.date) }}
                  >
                    <UiIcon name="trash-2" size={14} />
                  </button>
                </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )
    }

    return (
      <RandomRoamModal
        app={app}
        blocks={blocks}
        tagColors={tagColors}
        themes={themes}
        isMobile={isMobile}
        showRelativeTime={showRelativeTime}
        batchSize={streamBatch.length || drawCount}
        customBlocks={replayBlocks && replayBlocks.length ? replayBlocks : (streamBatch.length ? streamBatch : undefined)}
        reshuffle={!replayBlocks}
        roundInfo={{ seen: roamSeen, total: blocks.length, round: roamRound, didCompleteRound: roamJustCompleted }}
        kind={streamKind}
        onCopy={(id: string) => {
          const b = blocks.find(x => x.id === id)
          if (b) onCopy(b)
        }}
        onNavigate={onNavigate}
        onToggleFavorite={onToggleFavorite}
        onTogglePlanToCite={onTogglePlanToCite}
        onRate={onRate}
        onEdit={onEdit}
        onSaveContent={onSaveContent}
        onOpenInFlomo={onOpenInFlomo}
        onClose={onClose}
        onOpenSea={() => { setReplayBlocks(undefined); setShowSea(true) }}
        onReshuffle={() => { setReplayBlocks(undefined); setStreamTick(t => t + 1) }}
        onSwitchKind={(k: any) => { setReplayBlocks(undefined); setStreamKind(k); setStreamTick(t => t + 1) }}
        onStreamFinished={(sessionBlocks) => handleStreamFinished(sessionBlocks)}
      />
    )
  }

  // ================= 地层模式 =================
  const rangeLabel: Record<StrataRange, string> = { today: '今日高亮块', week: '最近7天', fifteen: '最近15天', month: '最近30天', custom: '自定义' }
  const strataTotal = strataGroups.reduce((s, g) => s + g.count, 0)
  const strataPeak = strataGroups.reduce((m, g) => Math.max(m, g.count), 0)
  const strataQuality = strataGroups.reduce((s, g) => s + g.blocks.filter(b => Boolean(b.isStar || b.isFavorite || (b.userRating ?? 0) >= 3)).length, 0)
  const profileGroups = strataGroups.slice().reverse()
  const focusLayer = (dateKey: string): void => {
    setExpandedDay(dateKey)
    if (typeof requestAnimationFrame === 'undefined') return
    requestAnimationFrame(() => {
      const el = document.getElementById(`hb-strata-layer-${dateKey}`)
      el?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    })
  }

  return (
    <div className="hb-strata-page hb-stream-strata-modal" data-mobile={isMobile}>
      {/* 顶部：大日期 + 周次 + 退出 */}
      <div className="hb-strata-header">
        <div className="hb-strata-heading">
          <div className="hb-strata-title">
            <span className="hb-strata-title-ico"><UiIcon name="mountain" size={16} /></span>
            {header.title}
          </div>
          <div className="hb-strata-subtitle">
            {header.subtitle}
          </div>
        </div>
        <button type="button" onClick={onClose} className="hb-strata-exit">退出 (Esc)</button>
      </div>

      {/* 地层总览：统计 + 每日沉积剖面（点击某一天直接展开并滚到该层） */}
      {!loading && strataGroups.length > 0 && (
        <div className="hb-ss-strata-overview">
          <div className="hb-ss-strata-stats">
            <span className="hb-ss-strata-stat"><b>{strataGroups.length}</b><small>沉积天数</small></span>
            <span className="hb-ss-strata-stat"><b>{strataTotal}</b><small>高亮块</small></span>
            <span className="hb-ss-strata-stat"><b>{strataQuality}</b><small>精华 / 收藏</small></span>
            <span className="hb-ss-strata-stat"><b>{strataPeak}</b><small>最厚一层</small></span>
          </div>
          <div className="hb-strata-profile" role="group" aria-label="每日沉积剖面">
            {profileGroups.map((g) => {
              const pct = strataPeak > 0 ? Math.max(18, Math.round((g.count / strataPeak) * 100)) : 18
              const active = expandedDay === g.dateKey
              return (
                <button
                  key={`profile-${g.dateKey}`}
                  type="button"
                  className="hb-strata-profile-bar"
                  data-active={active}
                  style={{ '--hb-profile-h': `${pct}%` } as React.CSSProperties}
                  title={`${g.dateKey} · ${g.count} 粒`}
                  aria-label={`${formatDateLabel(g.dateKey)} 共 ${g.count} 粒，点击展开`}
                  onClick={() => focusLayer(g.dateKey)}
                ><span /></button>
              )
            })}
          </div>
        </div>
      )}

      {/* 范围切换 */}
      <div className="hb-strata-filters" role="tablist" aria-label="地层时间范围">
        {(['today', 'week', 'fifteen', 'month'] as StrataRange[]).map(r => (
          <button
            type="button"
            key={r}
            role="tab"
            aria-selected={range === r}
            onClick={() => { setRange(r); setExpandedDay(undefined) }}
            className="hb-strata-filter-btn"
            data-active={range === r}>
            {rangeLabel[r]}
          </button>
        ))}
      </div>

      {/* 情绪小标 */}
      {strataGroups.length > 0 && (
        <div className="hb-strata-mood">
          <span className="hb-strata-mood-dot" aria-hidden="true" />
          <span>{header.mood}</span>
        </div>
      )}

      {/* 地层带：按天分层的垂直堆叠，厚度 = 当天块数（保留地层感）；
          每层内是垂直的连续时间线：左侧 HH:mm 徽章 + 右侧高亮块卡片。
          默认仅展开最新一天（今日），其余天折叠成层带，点击展开——避免全展开高度爆炸。 */}
      {loading ? (
        <div className="hb-strata-state">
          <span className="hb-strata-state-ico hb-strata-state-ico--spin"><UiIcon name="refresh-cw" size={18} /></span>
          正在加载高亮块缓存…
        </div>
      ) : strataGroups.length === 0 ? (
        <div className="hb-strata-state">
          <span className="hb-strata-state-ico"><UiIcon name="mountain" size={18} /></span>
          <span>今日还没有高亮块沉积。</span>
          <span className="hb-strata-state-hint">去「溪流」或「降水」漫游几粒，再回来看今日时间轴吧。</span>
        </div>
      ) : (
        <div key={range} className="hb-strata-anim hb-strata-stack">
          {strataGroups.map((g, gi) => {
            const thicknessPx = strataBandHeight(g.count)
            const isExpanded = g.dateKey === expandedDay
            const dayBlocks = g.blocks.slice().sort((a, b) => pickStrataTimestamp(a) - pickStrataTimestamp(b))
            const isLastDay = gi === strataGroups.length - 1
            const contentId = `hb-strata-content-${g.dateKey}`
            const stamps = dayBlocks.map(b => pickStrataTimestamp(b)).filter(n => Number.isFinite(n) && n > 0)
            const dayRange = stamps.length > 1 ? `${formatTime(Math.min(...stamps))}–${formatTime(Math.max(...stamps))}` : (stamps.length ? formatTime(stamps[0]) : '')
            const dayThemes = Array.from(new Set(dayBlocks.map(b => b.theme).filter(Boolean)))
            const metaText = [dayRange, dayThemes.slice(0, 2).join(' / '), dayThemes.length > 2 ? `+${dayThemes.length - 2}` : ''].filter(Boolean).join(' · ')
            const dayAccent = dayThemes[0] ? getThemeColor(dayThemes[0], themes, tagColors) : 'var(--hb-strata-a)'
            return (
              <div
                key={g.dateKey}
                id={`hb-strata-layer-${g.dateKey}`}
                className="hb-strata-layer"
                data-expanded={isExpanded}
                style={{ '--hb-strata-thickness': `${thicknessPx}px`, '--hb-strata-day': dayAccent } as React.CSSProperties}
              >
                {/* 层带头部：日期 + 当日时段/主题 + 粒数 + 厚度条，可点击展开/收起 */}
                <button
                  type="button"
                  onClick={() => setExpandedDay(isExpanded ? null : g.dateKey)}
                  className="hb-strata-layer-header"
                  aria-expanded={isExpanded}
                  aria-controls={contentId}
                >
                  <span className="hb-strata-layer-info">
                    <span className="hb-strata-layer-date">{formatDateLabel(g.dateKey)}</span>
                    {metaText && <span className="hb-strata-layer-meta">{metaText}</span>}
                  </span>
                  <span className="hb-strata-layer-count">{g.count} 粒</span>
                  <span className="hb-strata-layer-toggle">
                    <span>{isExpanded ? '收起' : '展开'}</span>
                    <UiIcon name={isExpanded ? 'chevron-up' : 'chevron-down'} size={14} />
                  </span>
                  <span className="hb-strata-thickness-bar" style={{ height: `${thicknessPx}px` }} aria-hidden="true" />
                </button>

                {/* 展开：当天连续垂直时间线，左 HH:mm 徽章，右卡片 */}
                {isExpanded && (
                  <div className="hb-strata-content" id={contentId}>
                    {dayBlocks.map((b, i, arr) => (
                      <div key={b.id} className={`hb-strata-timeline-item ${i === arr.length - 1 ? 'is-last' : ''} ${isLastDay && i === arr.length - 1 ? 'is-last-day' : ''}`}>
                        <div className="hb-strata-track">
                          <span className="hb-strata-time-pill">{formatTime(b.createdAt)}</span>
                          <span className="hb-strata-track-line" />
                        </div>
                        <StrataTimelineItem
                          app={app}
                          block={b}
                          tagColors={tagColors}
                          themes={themes}
                          showRelativeTime={showRelativeTime}
                          onCopy={onCopy}
                          onNavigate={onNavigate}
                          onToggleFavorite={onToggleFavorite}
                          onTogglePlanToCite={onTogglePlanToCite}
                          onEdit={onEdit}
                          onRate={onRate}
                        />
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

/** 单天地层时间轴：左侧 HH:mm 胶囊 + 垂直线 + 右侧轻盈内容 */
function StrataTimelineItem({
  app, block, tagColors, themes, showRelativeTime,
  onCopy, onNavigate, onToggleFavorite, onTogglePlanToCite, onEdit, onRate,
}: {
  app: App
  block: HighlightBlock
  tagColors: Record<string, string>
  themes: { name: string; color: string; templateId?: number | null }[]
  showRelativeTime: boolean
  onCopy: (block: HighlightBlock) => void
  onNavigate: (filePath: string, lineNumber?: number, blockId?: string, refToBlockId?: string) => void
  onToggleFavorite: (id: string) => void
  onTogglePlanToCite: (id: string) => void
  onEdit: (block: HighlightBlock) => void
  onRate?: (id: string, rating: number) => void
}) {
  return (
    <ImmersionCard
      app={app}
      block={block}
      tagColors={tagColors}
      themes={themes}
      showRelativeTime={showRelativeTime}
      variant="strata"
      onNavigate={(fp, line, id) => onNavigate(fp, line, id)}
      onCopy={() => onCopy(block)}
      onToggleFavorite={() => onToggleFavorite(block.id)}
      onTogglePlanToCite={() => onTogglePlanToCite(block.id)}
      onEdit={() => onEdit(block)}
      onRate={onRate ? (r) => onRate(block.id, r) : undefined}
    />
  )
}

function formatTime(ts?: number | string): string {
  if (ts == null) return '--:--'
  let n = typeof ts === 'string' ? parseInt(ts, 10) : ts
  if (!Number.isFinite(n) || n <= 0) return '--:--'
  if (n < 1_000_000_000_000) n *= 1000
  const d = new Date(n)
  const y = d.getFullYear()
  if (y < 2000 || y > 2100) return '--:--'
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

function formatDateLabel(dateKey: string): string {
  if (dateKey === 'unknown' || !/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return dateKey
  const today = dateKeyOf(Date.now())
  if (dateKey === today) return '今天'
  const yesterday = dateKeyOf(Date.now() - 86400000)
  if (dateKey === yesterday) return '昨天'
  const d = new Date(dateKey + 'T00:00:00')
  const weekdays = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']
  const month = d.getMonth() + 1
  const day = d.getDate()
  return `${month}月${day}日 · ${weekdays[d.getDay()]}`
}

function buildStrataHeader(groups: StrataDayGroup[], range: StrataRange): { title: string; subtitle: string; mood: string } {
  const total = groups.reduce((s, g) => s + g.count, 0)
  const now = new Date()
  const weekNum = getWeekNumber(now)

  if (range === 'today') {
    const todayStr = dateKeyOf(Date.now())
    const g = groups.find(x => x.dateKey === todayStr)
    return {
      title: '今日高亮块',
      subtitle: `${todayStr} · Week ${weekNum}`,
      mood: g ? `今日沉积了 ${g.count} 粒高亮块。${g.count >= 3 ? '很丰富的一天。' : '哪怕一粒，也是知识在生长。'}` : '今日还没有高亮块沉积。',
    }
  }

  if (range === 'week') {
    return {
      title: '最近一周',
      subtitle: `${groups.length} 天 · 共 ${total} 粒 · Week ${weekNum}`,
      mood: total > 0 ? `这周你在一层一层地沉积，累计 ${total} 粒。` : '这一周还没有新的沉积。',
    }
  }

  if (range === 'fifteen') {
    return {
      title: '最近15天',
      subtitle: `${groups.length} 天 · 共 ${total} 粒`,
      mood: total > 0 ? `过去 15 天，你沉淀了 ${total} 粒知识。` : '近 15 天还没有新的沉积。',
    }
  }

  return {
    title: '最近30天',
    subtitle: `${groups.length} 天 · 共 ${total} 粒`,
    mood: total > 0 ? `过去 30 天，你沉淀了 ${total} 粒知识。` : '近 30 天还没有新的沉积。',
  }
}

/** 地层带厚度：阶梯式增长，避免严格比例；块数越多越厚，但超过阈值后转为间距 */
function strataBandHeight(count: number): number {
  if (count <= 2) return 18
  if (count <= 5) return 26
  if (count <= 10) return 36
  return 48
}

function getWeekNumber(d: Date): number {
  const date = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()))
  const dayNum = date.getUTCDay() || 7
  date.setUTCDate(date.getUTCDate() + 4 - dayNum)
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1))
  return Math.ceil((((date.getTime() - yearStart.getTime()) / 86400000) + 1) / 7)
}
