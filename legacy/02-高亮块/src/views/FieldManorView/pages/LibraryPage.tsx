import React, { useEffect, useMemo, useState } from 'react'
import { UiIcon } from '../../../components/Icons'
import type { HighlightBlock } from '../../../types'

export interface LibraryPageProps {
  pool: HighlightBlock[]
  allBlocks: HighlightBlock[]
  archivedSet: Set<string>
  discarded: { id: string; at: number }[]
  skippedSet: Set<string>
  curatedSet: Set<string>
  plannedSet: Set<string>
  citedSet: Set<string>
  healthScoreMap: Map<string, number>
  backCountMap: Map<string, number>
  fixedThemes: Set<string>
  busy?: boolean
  now: number
  onEdit?: (b: HighlightBlock) => void
  onNavigate: (b: HighlightBlock) => void
  onToggleCurated: (id: string) => void | Promise<void>
  onTogglePlan: (id: string) => void | Promise<void>
  onBatchPlan: (ids: string[]) => void | Promise<void>
  onBatchCurate: (ids: string[], curated: boolean) => void | Promise<void>
  onBatchSkip: (ids: string[]) => void | Promise<void>
  onAddWorkshop: (ids: string[]) => void | Promise<void>
  onOpenReverse: () => void
  onArchive: (ids: string[]) => void | Promise<void>
  onDiscard: (ids: string[]) => void | Promise<void>
  onRestore: (ids: string[], kind: 'archived' | 'discarded') => void | Promise<void>
  onGoCitation: (blockId: string) => void
  onOpenBatch: () => void
  onGoFilter: () => void
}

type StatusFilter = 'all' | 'unref' | 'cited' | 'curated' | 'stale'
type OldFilter = 'none' | 'parked' | 'stale' | 'discarded' | 'archived'
type SortKey = 'recent' | 'health' | 'cited' | 'oldest'

const DAY = 86400000
const BORDER = '1px solid var(--background-modifier-border)'
const cardBox: React.CSSProperties = {
  padding: '12px 12px 10px', borderRadius: 14, display: 'flex', flexDirection: 'column', gap: 8,
  border: BORDER, background: 'var(--background-primary)',
}
const rowWrap: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }
const actionGrid: React.CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(96px, 1fr))', gap: 6 }

export default function LibraryPage(props: LibraryPageProps) {
  const {
    pool, allBlocks, archivedSet, discarded, skippedSet, curatedSet, plannedSet, citedSet,
    healthScoreMap, backCountMap, fixedThemes, busy, now, onEdit, onNavigate, onToggleCurated,
    onTogglePlan, onBatchPlan, onBatchCurate, onBatchSkip, onAddWorkshop, onOpenReverse,
    onArchive, onDiscard, onRestore, onGoCitation, onOpenBatch, onGoFilter,
  } = props
  const [status, setStatus] = useState<StatusFilter>('all')
  const [oldFilter, setOldFilter] = useState<OldFilter>('none')
  const [theme, setTheme] = useState<string>('all')
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<SortKey>('recent')
  const [multi, setMulti] = useState(false)
  const [sel, setSel] = useState<Set<string>>(new Set())

  useEffect(() => { setSel(new Set()) }, [status, oldFilter, theme, query, sort, multi])

  const blockById = useMemo(() => new Map(allBlocks.map((b) => [b.id, b])), [allBlocks])
  const themes = useMemo(() => {
    const m = new Map<string, number>()
    for (const b of pool) if (b.theme) m.set(b.theme, (m.get(b.theme) ?? 0) + 1)
    return Array.from(m.entries()).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([t]) => t)
  }, [pool])

  const isCited = (b: HighlightBlock) => citedSet.has(b.id) || (b.referenceCount ?? 0) > 0
  const isPlanned = (b: HighlightBlock) => plannedSet.has(b.id)

  const oldList = useMemo(() => {
    if (oldFilter === 'none') return []
    if (oldFilter === 'archived') return allBlocks.filter((b) => archivedSet.has(b.id))
    if (oldFilter === 'discarded') {
      return discarded.filter((d) => now - d.at <= 7 * DAY).map((d) => blockById.get(d.id)).filter((b): b is HighlightBlock => !!b)
    }
    if (oldFilter === 'parked') return pool.filter((b) => skippedSet.has(b.id))
    return pool.filter((b) => !curatedSet.has(b.id) && !isCited(b) && (now - (b.createdAt ?? now)) > 30 * DAY)
  }, [oldFilter, allBlocks, archivedSet, discarded, now, blockById, pool, skippedSet, curatedSet, citedSet])

  const list = useMemo(() => {
    const base = oldFilter === 'none' ? pool : oldList
    const q = query.trim().toLowerCase()
    let out = base.filter((b) => {
      if (theme !== 'all' && b.theme !== theme) return false
      if (q && !((b.title ?? '') + ' ' + (b.content ?? '') + ' ' + (b.filePath ?? '') + ' ' + (b.tags ?? []).join(' ')).toLowerCase().includes(q)) return false
      if (oldFilter === 'none') {
        if (status === 'unref') return !isPlanned(b) && !isCited(b)
        if (status === 'cited') return isCited(b)
        if (status === 'curated') return curatedSet.has(b.id)
        if (status === 'stale') return !curatedSet.has(b.id) && !isCited(b) && (now - (b.createdAt ?? now)) > 30 * DAY
      }
      return true
    })
    out = [...out].sort((a, b) => {
      if (sort === 'health') return (healthScoreMap.get(b.id) ?? 0) - (healthScoreMap.get(a.id) ?? 0)
      if (sort === 'cited') return (backCountMap.get(b.id) ?? 0) - (backCountMap.get(a.id) ?? 0)
      if (sort === 'oldest') return (a.createdAt ?? 0) - (b.createdAt ?? 0)
      return (b.createdAt ?? 0) - (a.createdAt ?? 0)
    })
    return out
  }, [oldFilter, pool, oldList, query, theme, status, sort, curatedSet, citedSet, plannedSet, now, healthScoreMap, backCountMap])

  const stat = useMemo(() => {
    const unref = pool.filter((b) => !isPlanned(b) && !isCited(b)).length
    const month = pool.filter((b) => (b.createdAt ?? 0) >= now - 30 * DAY).length
    return { total: pool.length, unref, month }
  }, [pool, plannedSet, citedSet, now])

  const toggleSel = (id: string) => setSel((prev) => {
    const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n
  })
  const selectedIds = Array.from(sel)

  const renderCard = (b: HighlightBlock, oldKind?: OldFilter) => {
    const curated = curatedSet.has(b.id)
    const planned = isPlanned(b)
    const cited = isCited(b)
    const backN = backCountMap.get(b.id) ?? b.referenceCount ?? 0
    const ageDays = Math.max(0, Math.floor((now - (b.createdAt ?? now)) / DAY))
    const health = Math.round(healthScoreMap.get(b.id) ?? 0)
    const checked = sel.has(b.id)
    const discardedHere = oldKind === 'discarded'
    return (
      <div key={b.id} data-fm-library-card={oldKind || 'pool'} style={{ ...cardBox, outline: checked ? '2px solid var(--interactive-accent)' : 'none' }}>
        <div style={rowWrap}>
          {multi && oldFilter === 'none' && (
            <input type="checkbox" checked={checked} onChange={() => toggleSel(b.id)} aria-label="选择此块" style={{ width: 18, height: 18 }} />
          )}
          {b.theme && <span className="fm-chip" style={{ cursor: 'default' }}># {b.theme}</span>}
          {curated && <span className="fm-chip active" style={{ cursor: 'default' }}><UiIcon name="star" size={11} /> 精品</span>}
          {planned && <span className="fm-chip active" style={{ cursor: 'default' }}><UiIcon name="pin" size={11} /> 计划引用</span>}
          {cited && <span className="fm-chip" style={{ cursor: 'default' }}><UiIcon name="check-circle-2" size={11} /> 已被引用</span>}
          {fixedThemes.has(b.id) && <span className="fm-chip" style={{ cursor: 'default' }}><UiIcon name="bookmark" size={11} /> 星标</span>}
          <span className="fm-sub" style={{ fontSize: 11, marginLeft: 'auto', marginTop: 0 }}>入池 {ageDays} 天</span>
        </div>
        {b.title && <div style={{ fontWeight: 650, fontSize: 14, lineHeight: 1.45 }}>{(b.title || '').slice(0, 60)}</div>}
        <div style={{ fontSize: 13, lineHeight: 1.65, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
          {(b.content || '').replace(/\s+/g, ' ').trim().slice(0, 190)}{(b.content || '').length > 190 ? '…' : ''}
        </div>
        <div className="fm-sub" style={{ fontSize: 11, display: 'flex', gap: 7, alignItems: 'center', flexWrap: 'wrap', marginTop: 0 }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><UiIcon name="file-text" size={11} /> {(b.filePath || '').split('/').pop() || '未知来源'}</span>
          {health > 0 && <span title="健康分"><UiIcon name="badge-check" size={11} /> {health}</span>}
          {backN > 0 && (
            <button
              type="button"
              className="fm-btn ghost"
              style={{ minHeight: 26, padding: '0 6px', fontSize: 11 }}
              onClick={() => onGoCitation(b.id)}
              title="去引用页查看引用该块的文章"
            ><UiIcon name="link" size={11} /> 已引 {backN} 篇</button>
          )}
          {oldKind === 'archived' && <span>已归档</span>}
          {oldKind === 'discarded' && <span>最近放走 · 7 天内可找回</span>}
          {oldKind === 'parked' && <span>已暂放</span>}
        </div>
        {oldKind ? (
          <div style={actionGrid}>
            {oldKind === 'parked' ? (
              <button type="button" className="fm-btn primary" disabled={busy} onClick={() => void onBatchSkip([b.id])}>
                <UiIcon name="clock" size={13} /> 取消暂放，找回池中
              </button>
            ) : oldKind === 'stale' ? (
              <button type="button" className="fm-btn primary" disabled={busy} onClick={() => void onBatchCurate([b.id], true)}>
                <UiIcon name="star" size={13} /> 收为精品
              </button>
            ) : (
              <button type="button" className="fm-btn primary" disabled={busy} onClick={() => void onRestore([b.id], oldKind === 'archived' ? 'archived' : 'discarded')}>
                <UiIcon name="undo-2" size={13} /> 找回
              </button>
            )}
            <button type="button" className="fm-btn ghost" onClick={() => onNavigate(b)}>
              <UiIcon name="arrow-up-right" size={13} /> 原文
            </button>
          </div>
        ) : (
          <>
            <div style={actionGrid}>
              <button type="button" className={'fm-btn ' + (planned ? 'ghost' : 'primary')} disabled={busy} onClick={() => void onTogglePlan(b.id)}>
                <UiIcon name={planned ? 'undo-2' : 'pin'} size={13} /> {planned ? '取消计划' : '计划引用'}
              </button>
              {onEdit ? (
                <button type="button" className="fm-btn ghost" disabled={busy} onClick={() => onEdit(b)}>
                  <UiIcon name="pencil" size={13} /> 编辑
                </button>
              ) : (
                <button type="button" className="fm-btn ghost" onClick={() => onNavigate(b)}>
                  <UiIcon name="arrow-up-right" size={13} /> 原文
                </button>
              )}
              <details style={{ position: 'relative' }}>
                <summary className="fm-btn ghost" style={{ listStyle: 'none', justifyContent: 'center', cursor: 'pointer' }}>⋯ 更多</summary>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: '8px 0 0' }}>
                  <button type="button" className="fm-btn ghost" disabled={busy} onClick={() => void onBatchCurate([b.id], !curated)}>
                    <UiIcon name="star" size={12} /> {curated ? '取消精品' : '收为精品'}
                  </button>
                  <button type="button" className="fm-btn ghost" disabled={busy} onClick={() => void onAddWorkshop([b.id])}>
                    <UiIcon name="file-pen" size={12} /> 送写作台
                  </button>
                  <button type="button" className="fm-btn ghost" onClick={onOpenReverse}>
                    <UiIcon name="sparkles" size={12} /> 送反向创作
                  </button>
                  <button type="button" className="fm-btn ghost" disabled={busy} onClick={() => { void onBatchSkip([b.id]); }}>
                    <UiIcon name="clock" size={12} /> {skippedSet.has(b.id) ? '取消暂放' : '暂放'}
                  </button>
                  <button type="button" className="fm-btn ghost" disabled={busy} onClick={() => void onArchive([b.id])}>
                    <UiIcon name="archive" size={12} /> 归档
                  </button>
                  <button type="button" className="fm-btn danger" disabled={busy} onClick={() => void onDiscard([b.id])}>
                    <UiIcon name="x" size={12} /> 放走
                  </button>
                  <button type="button" className="fm-btn ghost" onClick={() => onNavigate(b)}>
                    <UiIcon name="arrow-up-right" size={12} /> 去原文
                  </button>
                </div>
              </details>
            </div>
          </>
        )}
      </div>
    )
  }

  return (
    <div data-fm-page="library" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={rowWrap}>
        <span className="fm-chip active" style={{ cursor: 'default' }}><UiIcon name="wheat" size={11} /> 共 {stat.total}</span>
        <span className="fm-chip" style={{ cursor: 'default' }}>未引用 {stat.unref}</span>
        <span className="fm-chip" style={{ cursor: 'default' }}>本月新增 {stat.month}</span>
        <span style={{ marginLeft: 'auto', display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <button type="button" className="fm-btn ghost" onClick={onOpenBatch} title="批量翻阅当前资源池"><UiIcon name="layers" size={12} /> 批量翻阅</button>
          <button type="button" className={multi ? 'fm-chip active' : 'fm-chip'} onClick={() => setMulti((v) => !v)}><UiIcon name="check-square" size={12} /> {multi ? '完成选择' : '多选'}</button>
        </span>
      </div>

      {pool.length === 0 && oldFilter === 'none' && (
        <div className="fm-empty" style={{ fontSize: 12, opacity: 0.78, lineHeight: 1.7, flexWrap: 'wrap' }}>
          资源池还是空的：先去筛选把好块留下，或在翻阅页点「留用」。
          <button type="button" className="fm-btn primary" style={{ marginLeft: 6 }} onClick={onGoFilter}><UiIcon name="door-open" size={12} /> 去筛选</button>
        </div>
      )}

      <div style={rowWrap}>
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="搜索资源池"
          aria-label="搜索资源池"
          style={{ flex: '1 1 180px', minHeight: 36, padding: '0 10px', borderRadius: 10, border: BORDER, background: 'var(--background-primary)' }}
        />
        <select
          value={oldFilter}
          onChange={(e) => { setOldFilter(e.target.value as OldFilter); setStatus('all'); setTheme('all') }}
          aria-label="旧料筛选"
          style={{ minHeight: 36, borderRadius: 10, padding: '0 8px', background: 'var(--background-primary)', border: BORDER }}
        >
          <option value="none">在池资源</option>
          <option value="stale">旧料 · 长期未动</option>
          <option value="parked">旧料 · 已暂放</option>
          <option value="discarded">旧料 · 最近放走</option>
          <option value="archived">旧料 · 已归档</option>
        </select>
        <select
          value={sort}
          onChange={(e) => setSort(e.target.value as SortKey)}
          aria-label="排序"
          style={{ minHeight: 36, borderRadius: 10, padding: '0 8px', background: 'var(--background-primary)', border: BORDER }}
        >
          <option value="recent">最近入池</option>
          <option value="health">健康分</option>
          <option value="cited">引用次数</option>
          <option value="oldest">最久未动</option>
        </select>
      </div>

      {oldFilter === 'none' && (
        <div style={rowWrap}>
          {([
            ['all', '全部'], ['unref', '未引用'], ['cited', '已被引用'], ['curated', '精品'], ['stale', '最久未动'],
          ] as Array<[StatusFilter, string]>).map(([k, label]) => (
            <button key={k} type="button" className={status === k ? 'fm-chip active' : 'fm-chip'} onClick={() => setStatus(k)}>{label}</button>
          ))}
        </div>
      )}

      {themes.length > 0 && (
        <div style={{ display: 'flex', gap: 6, overflowX: 'auto', paddingBottom: 2 }}>
          <button type="button" className={theme === 'all' ? 'fm-chip active' : 'fm-chip'} onClick={() => setTheme('all')} style={{ flex: '0 0 auto' }}>全部主题</button>
          {themes.map((t) => (
            <button key={t} type="button" className={theme === t ? 'fm-chip active' : 'fm-chip'} onClick={() => setTheme(t)} style={{ flex: '0 0 auto' }}># {t}</button>
          ))}
        </div>
      )}

      {list.length === 0 && !(pool.length === 0 && oldFilter === 'none') && (
        <div className="fm-empty" style={{ fontSize: 12, opacity: 0.72 }}>当前筛选下没有块。</div>
      )}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {list.map((b) => renderCard(b, oldFilter === 'none' ? undefined : oldFilter))}
      </div>

      {multi && oldFilter === 'none' && sel.size > 0 && (
        <div data-fm-library-batch style={{
          position: 'sticky', bottom: 8, zIndex: 6, display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center',
          padding: '8px 10px', borderRadius: 14, background: 'var(--background-primary)', border: BORDER,
          boxShadow: '0 6px 18px rgba(0,0,0,.12)',
        }}>
          <span className="fm-sub" style={{ fontSize: 12, marginTop: 0 }}>已选 {selectedIds.length}</span>
          <button type="button" className="fm-btn primary" disabled={busy} onClick={() => { void onBatchPlan(selectedIds); setSel(new Set()) }}><UiIcon name="pin" size={12} /> 送引用</button>
          <button type="button" className="fm-btn ghost" disabled={busy} onClick={() => { void onAddWorkshop(selectedIds); setSel(new Set()) }}><UiIcon name="file-pen" size={12} /> 送写作台</button>
          <button type="button" className="fm-btn ghost" onClick={onOpenReverse}><UiIcon name="sparkles" size={12} /> 反向创作</button>
          <button type="button" className="fm-btn ghost" disabled={busy} onClick={() => { void onBatchCurate(selectedIds, true); setSel(new Set()) }}><UiIcon name="star" size={12} /> 收精品</button>
          <button type="button" className="fm-btn ghost" disabled={busy} onClick={() => { void onBatchSkip(selectedIds); setSel(new Set()) }}><UiIcon name="clock" size={12} /> 暂放</button>
          <button type="button" className="fm-btn ghost" disabled={busy} onClick={() => { void onArchive(selectedIds); setSel(new Set()) }}><UiIcon name="archive" size={12} /> 归档</button>
          <button type="button" className="fm-btn ghost" disabled={busy} onClick={() => { void onDiscard(selectedIds); setSel(new Set()) }}><UiIcon name="x" size={12} /> 放走</button>
          <button type="button" className="fm-btn ghost" onClick={() => setSel(new Set())}>取消</button>
        </div>
      )}
    </div>
  )
}
