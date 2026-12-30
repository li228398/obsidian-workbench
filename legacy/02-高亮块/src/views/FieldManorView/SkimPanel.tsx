import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { UiIcon } from '../../components/Icons'
import type { HighlightBlock } from '../../types'
import { isCitationPlanned, stripCitationTargetMarkup } from '../../services/citationService'

export interface SkimPanelProps {
  /** 全部活跃块（资源池为空时兜底翻阅，保证打开即有内容） */
  blocks: HighlightBlock[]
  /** 资源池：自动/手动入池且未被计划引用分走的长期资产 */
  poolBlocks: HighlightBlock[]
  curatedSet: Set<string>
  plannedIdSet: Set<string>
  busy?: boolean
  onEdit: (b: HighlightBlock) => void
  onNavigate: (b: HighlightBlock) => void
  onToggleCurated: (id: string) => void | Promise<void>
  onTogglePlan: (id: string) => void | Promise<void>
  onToggleSkip: (id: string) => void | Promise<void>
  onOpenBatch: () => void
  onGoFilter: () => void
  onGoPool: () => void
}

function pickRandom<T>(list: T[], excludeId?: string | null): T | null {
  if (list.length === 0) return null
  const pool = excludeId && list.length > 1 ? list.filter((x: any) => x?.id !== excludeId) : list
  return pool[Math.floor(Math.random() * pool.length)] ?? null
}

/**
 * 大河田野 V7.2 · 翻阅页（默认首页）
 * 零配置打开即见一张可读卡：默认在资源池随机翻；池空时自动落到全库并给出一次入池提示。
 * 卡上完成高频动作（编辑 / 留用入池 / 计划引用 / 稍后 / 去原文），批量翻阅作为独立入口留在顶部。
 */
export default function SkimPanel({
  blocks,
  poolBlocks,
  curatedSet,
  plannedIdSet,
  busy,
  onEdit,
  onNavigate,
  onToggleCurated,
  onTogglePlan,
  onToggleSkip,
  onOpenBatch,
  onGoFilter,
  onGoPool,
}: SkimPanelProps) {
  const [scopeAll, setScopeAll] = useState(false)
  const poolEmpty = poolBlocks.length === 0
  const useAll = scopeAll || poolEmpty
  const source = useMemo(() => (useAll ? blocks : poolBlocks), [useAll, blocks, poolBlocks])
  const sourceKey = useMemo(() => source.map((b) => b.id).join('|'), [source])

  const [currentId, setCurrentId] = useState<string | null>(null)
  const seenRef = useRef<Set<string>>(new Set())

  // 当前卡失效（被归档/删除/切范围）或首次进入时随机取一张
  useEffect(() => {
    if (source.length === 0) {
      setCurrentId(null)
      return
    }
    if (currentId && source.some((b) => b.id === currentId)) return
    const next = pickRandom(source)
    setCurrentId(next?.id ?? null)
    // currentId 故意不入依赖：只在当前卡不存在/首次挂载时挑新卡，编辑保存后保持当前卡
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceKey])

  const cur = useMemo(() => source.find((b) => b.id === currentId) ?? null, [source, currentId])

  const markSeen = useCallback((id: string | null) => {
    if (id) seenRef.current.add(id)
  }, [])

  const pickNext = useCallback(() => {
    if (source.length <= 1) return
    markSeen(currentId)
    let candidates = source.filter((b) => b.id !== currentId && !seenRef.current.has(b.id))
    if (candidates.length === 0) {
      seenRef.current.clear()
      markSeen(currentId)
      candidates = source.filter((b) => b.id !== currentId)
    }
    const next = pickRandom(candidates)
    if (next) setCurrentId(next.id)
  }, [source, currentId, markSeen])

  const reshuffle = useCallback(() => {
    seenRef.current.clear()
    const next = pickRandom(source, currentId)
    if (next) {
      markSeen(currentId)
      setCurrentId(next.id)
    }
  }, [source, currentId, markSeen])

  // 手机端点击卡片两侧/滑动不强制；仅支持左右滑动切下一张，避免按钮误触
  const touchRef = useRef<{ x: number; y: number; t: number } | null>(null)
  const onTouchStart = (e: React.TouchEvent) => {
    const t = e.touches[0]
    if (t) touchRef.current = { x: t.clientX, y: t.clientY, t: Date.now() }
  }
  const onTouchEnd = (e: React.TouchEvent) => {
    const start = touchRef.current
    touchRef.current = null
    if (!start) return
    const t = e.changedTouches[0]
    if (!t) return
    const dx = t.clientX - start.x
    const dy = t.clientY - start.y
    if (Math.abs(dx) > 56 && Math.abs(dx) > Math.abs(dy) * 1.4 && Date.now() - start.t < 700) {
      pickNext()
    }
  }

  if (blocks.length === 0) {
    return (
      <section className="fm-section fm-card" data-fm-skim="empty" style={{ padding: '24px 18px', textAlign: 'center' }}>
        <div style={{ fontSize: 34, lineHeight: 1, marginBottom: 10 }}>🌾</div>
        <div className="fm-title" style={{ fontSize: 16 }}>还没有高亮块可以翻阅</div>
        <div className="fm-sub" style={{ marginTop: 6, fontSize: 12, lineHeight: 1.7 }}>
          在笔记里选中文字建立高亮块后，这里打开就会随机给你一张。也可以先去筛选页看看采集入口。
        </div>
        <div style={{ display: 'flex', justifyContent: 'center', gap: 8, marginTop: 14 }}>
          <button type="button" className="fm-btn primary" onClick={onGoFilter}><UiIcon name="door-open" size={13} /> 去筛选</button>
        </div>
      </section>
    )
  }

  const planned = cur ? (isCitationPlanned(cur) || plannedIdSet.has(cur.id)) : false
  const curated = cur ? curatedSet.has(cur.id) : false
  const body = cur ? stripCitationTargetMarkup(cur.content || '') : ''
  const tags = (cur?.tags ?? []).filter((t) => t.replace(/^#+/, '').trim() !== '计划引用').slice(0, 3)
  const fileName = (cur?.filePath || '').split('/').pop()?.replace(/\.md$/i, '') || ''
  const wordCount = body.length

  return (
    <div data-fm-skim="root" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {poolEmpty && (
        <div className="fm-section" data-fm-skim="pool-hint" style={{ padding: '10px 12px', borderRadius: 12, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span className="fm-sub" style={{ flex: '1 1 180px', fontSize: 12, marginTop: 0, lineHeight: 1.6 }}>
            资源池还没有块，先从全库随机翻；遇到想留的，点「留用」就进资源池。
          </span>
          <button type="button" className="fm-btn ghost" onClick={onGoFilter}><UiIcon name="door-open" size={12} /> 去筛选</button>
        </div>
      )}

      <div data-fm-skim="bar" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <button
          type="button"
          className="fm-chip"
          onClick={() => { if (!poolEmpty && blocks.length > poolBlocks.length) { seenRef.current.clear(); setScopeAll((v) => !v) } }}
          disabled={poolEmpty || blocks.length <= poolBlocks.length}
          title={poolEmpty ? '资源池为空，自动使用全库' : '切换资源池 / 全库'}
          style={{ cursor: poolEmpty ? 'default' : 'pointer' }}
        >
          <UiIcon name="layers" size={12} /> 范围：{useAll ? '全库' : '资源池'} · {source.length}
          {!poolEmpty && blocks.length > poolBlocks.length && <UiIcon name="chevron-down" size={11} />}
        </button>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" className="fm-btn ghost" onClick={reshuffle} disabled={source.length <= 1} title="重新随机一张">
            <UiIcon name="shuffle" size={12} /> 换一批
          </button>
          <button type="button" className="fm-btn primary" onClick={onOpenBatch} title="集中过一批，可配置范围和数量">
            <UiIcon name="layers" size={12} /> 批量翻阅
          </button>
        </div>
      </div>

      {cur && (
        <section
          className="fm-section fm-card"
          data-fm-skim="card"
          data-scope={useAll ? 'all' : 'pool'}
          key={cur.id}
          onTouchStart={onTouchStart}
          onTouchEnd={onTouchEnd}
          style={{ padding: '16px 16px 14px', borderRadius: 16, display: 'flex', flexDirection: 'column', gap: 12 }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            {cur.theme && <span className="fm-chip active" style={{ cursor: 'default' }}><UiIcon name="sparkles" size={11} /> {cur.theme}</span>}
            {planned && <span className="fm-chip active" style={{ cursor: 'default' }}><UiIcon name="pin" size={11} /> 计划引用</span>}
            {curated && <span className="fm-chip" style={{ cursor: 'default' }}><UiIcon name="star" size={11} /> 已入池</span>}
            {tags.map((t) => (
              <span key={t} className="fm-chip" style={{ cursor: 'default' }}>#{t.replace(/^#+/, '')}</span>
            ))}
            {(cur.userRating ?? 0) > 0 && <span className="fm-chip" style={{ cursor: 'default' }}>{cur.userRating} 分</span>}
          </div>

          {cur.title && (
            <h2 style={{ margin: 0, fontSize: 17, lineHeight: 1.4, fontWeight: 700, letterSpacing: 0 }}>{cur.title}</h2>
          )}

          <div
            data-fm-skim="body"
            style={{
              fontSize: 15,
              lineHeight: 1.75,
              whiteSpace: 'pre-wrap',
              wordBreak: 'break-word',
              maxHeight: '48vh',
              overflowY: 'auto',
              overscrollBehavior: 'contain',
              paddingRight: 2,
            }}
          >
            {body || '（空内容）'}
          </div>

          <div className="fm-sub" style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 11, opacity: 0.68 }}>
            {fileName && <span title={cur.filePath || ''} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}><UiIcon name="file-text" size={11} /> {fileName}</span>}
            <span>{wordCount} 字</span>
          </div>

          <div data-fm-skim="actions" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(108px, 1fr))', gap: 8 }}>
            <button type="button" className="fm-btn primary" onClick={() => onEdit(cur)} disabled={busy} style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 5, minHeight: 38 }}>
              <UiIcon name="pencil" size={13} /> 编辑
            </button>
            <button type="button" className="fm-btn ghost" onClick={() => void onToggleCurated(cur.id)} disabled={busy} title={curated ? '从资源池移出' : '留用后进入资源池'}>
              <UiIcon name={curated ? 'star' : 'check'} size={13} /> {curated ? '取消留用' : '留用'}
            </button>
            <button type="button" className="fm-btn ghost" onClick={() => void onTogglePlan(cur.id)} disabled={busy} title={planned ? '取消计划引用（同时移除文档标签）' : '在文档块上写入 #计划引用'}>
              <UiIcon name={planned ? 'undo-2' : 'pin'} size={13} /> {planned ? '取消引用' : '计划引用'}
            </button>
            <button type="button" className="fm-btn ghost" onClick={() => { void onToggleSkip(cur.id); pickNext() }} disabled={busy} title="稍后再看">
              <UiIcon name="clock" size={13} /> 稍后
            </button>
            <button type="button" className="fm-btn ghost" onClick={() => onNavigate(cur)} title="打开原文对应位置">
              <UiIcon name="arrow-up-right" size={13} /> 原文
            </button>
          </div>
        </section>
      )}

      <div data-fm-skim="foot" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', padding: '0 2px' }}>
        <button type="button" className="fm-btn ghost" onClick={pickNext} disabled={source.length <= 1} style={{ minHeight: 36 }}>
          <UiIcon name="chevron-right" size={13} /> 下一张
        </button>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" className="fm-btn ghost" onClick={onGoPool} style={{ minHeight: 36 }}>
            <UiIcon name="wheat" size={12} /> 资源池
          </button>
          <button type="button" className="fm-btn ghost" onClick={onGoFilter} style={{ minHeight: 36 }}>
            <UiIcon name="door-open" size={12} /> 筛选
          </button>
        </div>
      </div>
    </div>
  )
}
