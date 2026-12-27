import { UiIcon } from './Icons';
import React, { useState, useMemo, useEffect, useRef } from 'react'
import { App } from 'obsidian'
import type { HighlightBlock } from '../types'
import { ImmersionCard } from './ImmersionCard'
import { countCharacters } from '../utils/helpers'
import type { StreamKind } from '../core/streamSampler'
import { getMemoryService } from '../services/memoryService'

interface RandomRoamModalProps {
  app: App
  blocks: HighlightBlock[]
  tagColors?: Record<string, string>
  themes?: { name: string; color: string; templateId?: number | null }[]
  isMobile?: boolean
  showRelativeTime?: boolean
  batchSize?: number
  customBlocks?: HighlightBlock[]        // 回看：指定批次（覆盖随机）
  reshuffle?: boolean                    // 是否每次挂载重新随机
  onCopy: (id: string) => void
  onNavigate: (filePath: string, lineNumber?: number, blockId?: string, refToBlockId?: string) => void
  onToggleFavorite: (id: string) => void
  onTogglePlanToCite: (id: string) => void
  onRate: (id: string, rating: number) => void
  onEdit: (block: HighlightBlock) => void
  onSaveContent: (id: string, content: string) => void
  onOpenInFlomo: (id: string) => void
  onClose: () => void
  onOpenSea: () => void
  onReshuffle: () => void
  onStreamFinished: (sessionBlocks: HighlightBlock[]) => void
  /** 漫游来源：溪流=智能随机；rain=降水=全库随机。用于完成态文案与大海归类 */
  kind?: StreamKind
  /** 标题前缀 */
  title?: string
  /** 轮次制进度（存量阅读去重）：本轮已读 seen / 全集 total / 第几轮 round / 是否刚完成一轮 */
  roundInfo?: { seen: number; total: number; round: number; didCompleteRound: boolean }
  /** 流 / 雨 切换（顶部切换器） */
  onSwitchKind?: (kind: StreamKind) => void
}

// 评分三档：未评(0) / 一般(1) / 精华(3)。复用 userRating 字段，不新增。
type RatingLevel = 0 | 1 | 3

export function RandomRoamModal(props: RandomRoamModalProps) {
  const {
    app, blocks, tagColors = {}, themes = [], isMobile = false, showRelativeTime = true,
    batchSize = 10, customBlocks, reshuffle = false,
    onCopy, onNavigate, onToggleFavorite, onTogglePlanToCite, onRate, onEdit, onSaveContent, onOpenInFlomo, onClose,
    onOpenSea, onReshuffle, onStreamFinished, kind = 'stream', title,
    roundInfo, onSwitchKind,
  } = props
  const kindClass = kind === 'rain' ? 'is-rain' : 'is-stream'
  const roundPct = roundInfo && roundInfo.total > 0
    ? Math.round((Math.min(roundInfo.seen, roundInfo.total) / roundInfo.total) * 100)
    : null

  // 批次：回看用 customBlocks，否则随机（溪流智能 / 降水纯随机由调用方给定 blocks）
  const batch = useMemo<HighlightBlock[]>(() => {
    if (customBlocks && customBlocks.length > 0) return customBlocks
    if (blocks.length === 0) return []
    const take = Math.max(1, Math.min(batchSize, blocks.length))
    return reshuffle
      ? blocks.slice().sort(() => Math.random() - 0.5).slice(0, take)
      : blocks.slice(0, take)
  }, [customBlocks, blocks, batchSize, reshuffle])

  const [idx, setIdx] = useState(0)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [finished, setFinished] = useState(false)
  const finishedRef = useRef(false)
  const cardAnimKey = useMemo(() => (batch[idx] ? `${batch[idx].id}-${idx}` : `empty-${idx}`), [batch, idx])

  const total = batch.length
  const current = batch[idx]
  const isLast = idx >= total - 1

  // 记录「漫游抽到」实质交互：每次展示一张新块（current.id 变化）记一次（fire-and-forget）
  useEffect(() => {
    if (current) {
      getMemoryService()?.append('roam', current.id, `漫游抽到《${current.title || current.content.slice(0, 12)}》`)
    }
  }, [current?.id])

  const ratingOf = (b?: HighlightBlock): RatingLevel => (b?.userRating === 3 ? 3 : b?.userRating === 1 ? 1 : 0)
  const needsRating = current ? ratingOf(current) === 0 : false
  const isEssence = current ? ratingOf(current) === 3 : false

  const advance = () => {
    if (total === 0) return
    if (idx < total - 1) setIdx(idx + 1)
    else {
      if (!finishedRef.current) {
        finishedRef.current = true
        setFinished(true)
        onStreamFinished(batch)
      }
    }
  }
  const goPrev = () => { if (idx > 0) setIdx(idx - 1) }

  // 键盘：← → 切换；空格下一张
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (editingId) return
      if (e.key === 'ArrowRight' || e.key === ' ' || e.key === 'Enter') { e.preventDefault(); advance() }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); goPrev() }
      else if (e.key === 'Escape') { e.preventDefault(); onClose() }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [idx, total, editingId, finished])

  const handleRate = (lvl: RatingLevel) => {
    if (!current) return
    onRate(current.id, lvl)
    // 评分完成：自动下一张（用户要求的"交互完成自动下一个"）
    setTimeout(advance, 120)
  }
  const handleFavorite = () => {
    if (!current) return
    onToggleFavorite(current.id)
    setTimeout(advance, 120)
  }

  const [draft, setDraft] = useState('')
  const startEdit = () => { if (current) { setDraft(current.content || ''); setEditingId(current.id) } }
  const saveDraft = () => {
    if (current && editingId === current.id) {
      onSaveContent(current.id, draft)
      setEditingId(null)
      advance()
    }
  }

  const kindLabel = kind === 'rain' ? '降水' : '溪流'

  const isQuality = (b?: HighlightBlock) => Boolean(b && (b.isStar || b.isFavorite || (b.userRating ?? 0) >= 3))
  const sourceReason = (b?: HighlightBlock): { icon: string; text: string } => {
    if (kind === 'rain') return { icon: '🌧️', text: '降水 · 全库纯随机抽取，不设筛选' }
    if (isQuality(b)) return { icon: '🌊', text: '溪流 · 因「星标 / 收藏 / 精华」优先入池' }
    return { icon: '🌊', text: '溪流 · 全库随机补足' }
  }
  const handlePlanToCite = () => { if (current) { onTogglePlanToCite(current.id); setTimeout(advance, 120) } }

  return (
    <div className={`hb-random-roam-modal ${kindClass}`} data-mobile={isMobile}>
      {/* 顶部：标题 + 模式切换 + 退出 */}
      <div className="hb-random-roam-header">
        <div className="hb-random-roam-title">
          <span className="hb-roam-title-ico">{kind === 'rain' ? <UiIcon emoji="🌧️" size={14} /> : <UiIcon emoji="🌊" size={14} />}</span>
          <div className="hb-roam-title-text">
            <span>{title ?? `${kindLabel} · 批量翻阅`}</span>
            <span className="hb-roam-title-sub">{kind === 'rain' ? '全库随机 · 不设筛选' : '高质量优先 · 独立轮次'}</span>
          </div>
        </div>
        <div className="hb-random-roam-header-right">
          {onSwitchKind && (
            <div className="hb-random-roam-kind-switch" data-kind={kind}>
              <button
                className={kind === 'stream' ? 'is-active' : ''}
                onClick={() => onSwitchKind('stream')}
                title="溪流：智能高质量优先，独立轮次"
              ><UiIcon emoji="🌊" size={12} /> 溪流</button>
              <button
                className={kind === 'rain' ? 'is-active' : ''}
                onClick={() => onSwitchKind('rain')}
                title="降水：全库随机补足，独立轮次"
              ><UiIcon emoji="🌧️" size={12} /> 降水</button>
            </div>
          )}
          <button className="hb-random-roam-close" onClick={onClose}>退出 (Esc)</button>
        </div>
      </div>

      {/* 统一 HUD：当前进度 + 轮次 + 可点击的本批分段条（替代原先两条重复进度条） */}
      {!finished && (
        <div className="hb-roam-hud">
          <div className="hb-roam-hud-summary">
            <span className="hb-roam-hud-index">
              <b>{Math.min(idx + 1, total)}</b>
              <span>/ {total}</span>
            </span>
            <span className="hb-roam-hud-kind">{kindLabel}漫游</span>
            {roundInfo && roundPct !== null && (
              <span className="hb-roam-hud-round">
                第 {roundInfo.round} 轮 · 本轮已读 {roundInfo.seen}/{roundInfo.total}（{roundPct}%）
              </span>
            )}
          </div>
          {total > 0 && (
            <div className="hb-roam-batch-strip" role="tablist" aria-label="本批翻阅进度">
              {batch.map((b, i) => {
                const st = b.id === current?.id
                  ? 'current'
                  : ratingOf(b) === 3 ? 'essence'
                    : ratingOf(b) === 1 ? 'rated'
                      : b.isFavorite ? 'fav'
                        : 'idle'
                return (
                  <button
                    key={`${b.id}-${i}`}
                    type="button"
                    role="tab"
                    aria-selected={i === idx}
                    className="hb-roam-batch-seg"
                    data-state={st}
                    title={`第 ${i + 1} 张${b.theme ? ` · ${b.theme}` : ''}${ratingOf(b) === 3 ? ' · 精华' : ratingOf(b) === 1 ? ' · 一般' : ''}`}
                    aria-label={`跳到第 ${i + 1} 张`}
                    disabled={Boolean(editingId)}
                    onClick={() => { if (!editingId) setIdx(i) }}
                  ><span /></button>
                )
              })}
            </div>
          )}
        </div>
      )}

      {/* 完成态 */}
      {finished ? (
        <div className="hb-random-roam-finished">
          <div className="hb-random-roam-finished-title">
            {kind === 'rain' ? '今日降水已掠过' : '今日溪流已掠过'} {total} 粒
          </div>
          <div className="hb-random-roam-finished-hint">它们已汇入「大海」，随时可回看。</div>
          {roundInfo && (
            <div className="hb-random-roam-finished-round">本轮进度 {roundInfo.seen} / {roundInfo.total} · 第 {roundInfo.round} 轮{roundInfo.didCompleteRound ? '（已完成一轮，重新漫游将开启新轮）' : ''}</div>
          )}
          <div className="hb-random-roam-finished-actions">
            <button className="hb-random-roam-finished-btn primary" onClick={() => { finishedRef.current = false; setFinished(false); setIdx(0); onReshuffle() }}>
              <UiIcon emoji="🔁" size={12} /> 重新漫游
            </button>
            <button className="hb-random-roam-finished-btn" onClick={onOpenSea}>
              <UiIcon emoji="🌊" size={12} /> 看大海
            </button>
            <button className="hb-random-roam-finished-btn" onClick={onClose}>
              关闭
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* 卡片区 */}
          <div key={cardAnimKey} className="hb-stream-card-anim hb-roam-card-wrap">
            {current ? (
              <div className="hb-roam-card-stage">
                {/* 来源说明 + 角标（放在卡片上方一条，不遮挡正文） */}
                {!editingId && (
                  <div className="hb-roam-card-context">
                    <div className="hb-random-roam-source-bar">
                      <span className="hb-random-roam-source-icon">{sourceReason(current).icon}</span>
                      <span className="hb-random-roam-source-text">{sourceReason(current).text}</span>
                    </div>
                    <div className="hb-random-roam-badges">
                      {isEssence && <span className="hb-random-roam-badge essence">精华</span>}
                      {needsRating && <span className="hb-random-roam-badge rate">该评一下</span>}
                    </div>
                  </div>
                )}
                {editingId === current.id ? (
                  <div className="hb-random-roam-editor">
                    <div className="hb-roam-editor-head">
                      <span>编辑正文</span>
                      <span className="hb-roam-editor-sub">{current.theme || '未分类'} · {countCharacters(draft)} 字</span>
                    </div>
                    <textarea
                      autoFocus
                      value={draft}
                      onChange={e => setDraft(e.target.value)}
                      placeholder="改正文…"
                    />
                    <div className="hb-random-roam-editor-actions">
                      <button className="hb-random-roam-editor-btn" onClick={() => setEditingId(null)}>
                        取消
                      </button>
                      <button className="hb-random-roam-editor-btn primary" onClick={saveDraft}>
                        保存并下一张
                      </button>
                    </div>
                  </div>
                ) : (
                  <ImmersionCard
                    app={app}
                    block={current}
                    themes={themes}
                    tagColors={tagColors}
                    showRelativeTime={showRelativeTime}
                    variant="roam"
                    onNavigate={onNavigate}
                  />
                )}
              </div>
            ) : (
              <div className="hb-random-roam-empty">没有可用于漫游的高亮块。</div>
            )}
          </div>

          {/* 底部操作坞：评分 + 工具 + 导航 */}
          {current && editingId !== current.id && (
            <div className="hb-random-roam-actions">
              <div className="hb-roam-dock-top">
                <div className="hb-random-roam-rate-row">
                  <div className="hb-roam-segmented" role="group" aria-label="评分">
                    {([
                      { lvl: 0, label: '未评', icon: '∅' },
                      { lvl: 1, label: '一般', icon: '★' },
                      { lvl: 3, label: '精华', icon: '★★★' },
                    ] as { lvl: RatingLevel; label: string; icon: string }[]).map(a => {
                      const active = ratingOf(current) === a.lvl
                      return (
                        <button key={a.lvl} onClick={() => handleRate(a.lvl)} aria-pressed={active}
                          className={`hb-roam-action hb-random-roam-rate ${active ? 'active' : ''}`}>
                          <span className="hb-random-roam-rate-icon">{a.icon}</span>
                          <span className="hb-random-roam-rate-label">{a.label}</span>
                        </button>
                      )
                    })}
                  </div>
                </div>
                <div className="hb-random-roam-tool-row">
                  <button onClick={handleFavorite} className={`hb-roam-action hb-random-roam-tool is-main ${current.isFavorite ? 'active' : ''}`}>
                    {current.isFavorite ? <span><UiIcon emoji="⭐" size={12} filled /> 已收藏</span> : <span><UiIcon name="star" size={12} /> 收藏</span>}
                  </button>
                  <button onClick={handlePlanToCite} className={`hb-roam-action hb-random-roam-tool ${current.planToCite ? 'active' : ''}`}>
                    <UiIcon name="bookmark" size={12} /> {current.planToCite ? '已计划' : '计划引用'}
                  </button>
                  <button onClick={startEdit} className="hb-roam-action hb-random-roam-tool">
                    <UiIcon emoji="✎" size={12} /> 编辑
                  </button>
                  <button onClick={() => { if (current) onCopy(current.id) }} className="hb-roam-action hb-random-roam-tool">
                    <UiIcon name="copy" size={12} /> 复制
                  </button>
                  <button onClick={() => onOpenInFlomo(current.id)} className="hb-roam-action hb-random-roam-tool">
                    <UiIcon emoji="🌊" size={12} /> Flomo
                  </button>
                </div>
              </div>

              <div className="hb-random-roam-nav">
                <button onClick={goPrev} disabled={idx === 0} className="hb-roam-action hb-random-roam-nav-btn prev">
                  ← 上一个
                </button>
                <div className="hb-roam-keyhint" aria-hidden="true">
                  <span>← → 切换</span>
                  <span>Space 下一张</span>
                  <span>Esc 退出</span>
                </div>
                <button onClick={advance} className="hb-roam-action hb-random-roam-nav-btn next">
                  {isLast ? '完成' : '划走 →'}
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  )
}
