import React, { useEffect, useMemo, useState } from 'react'
import { UiIcon } from '../../../components/Icons'
import type { HighlightBlock } from '../../../types'
import { isCitationPlanned } from '../../../services/citationService'

export interface TriagePageProps {
  inbox: { b: HighlightBlock; why: string }[]
  activeBlocks: HighlightBlock[]
  pastureBlocks: HighlightBlock[]
  pastureMeta: Map<string, { paths: string[]; source: 'auto' | 'field' }>
  curatedSet: Set<string>
  ripeSet: Set<string>
  archivedSet: Set<string>
  discardedIds: Set<string>
  taskDoneSet: Set<string>
  busy?: boolean
  onEdit?: (b: HighlightBlock) => void
  onNavigate: (b: HighlightBlock) => void
  onToggleRipe: (id: string) => void | Promise<void>
  onBatchRipe: (ids: string[]) => void | Promise<void>
  onBatchPasture: (ids: string[]) => void | Promise<void>
  onBatchDiscard: (ids: string[]) => void | Promise<void>
  onToggleCurated: (id: string) => void | Promise<void>
  onBatchCurate: (ids: string[]) => void | Promise<void>
  onSendBack: (id: string) => void | Promise<void>
  onGoSkim: () => void
}

type Seg = 'field' | 'pasture'
type PastureFilter = 'pending' | 'passed'

const DAY = 86400000
const BORDER = '1px solid var(--background-modifier-border)'
const cardBox: React.CSSProperties = {
  padding: '12px 12px 10px', borderRadius: 14, display: 'flex', flexDirection: 'column', gap: 8,
  border: BORDER, background: 'var(--background-primary)',
}
const rowWrap: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }
const actionGrid: React.CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(92px, 1fr))', gap: 6 }

function dayBucket(ts: number, now: number): '今天' | '昨天' | '本周' | '更早' {
  const startToday = new Date(now); startToday.setHours(0, 0, 0, 0)
  const today = startToday.getTime()
  if (ts >= today) return '今天'
  if (ts >= today - DAY) return '昨天'
  const dow = (new Date(now).getDay() + 6) % 7
  const weekStart = today - dow * DAY
  if (ts >= weekStart) return '本周'
  return '更早'
}

function firstLine(s: string, n: number): string {
  const t = (s || '').replace(/\s+/g, ' ').trim()
  return t.length > n ? t.slice(0, n) + '…' : t
}

export default function TriagePage(props: TriagePageProps) {
  const {
    inbox, activeBlocks, pastureBlocks, pastureMeta, curatedSet, ripeSet, archivedSet,
    discardedIds, taskDoneSet, busy, onEdit, onNavigate, onToggleRipe, onBatchRipe,
    onBatchPasture, onBatchDiscard, onToggleCurated, onBatchCurate, onSendBack, onGoSkim,
  } = props
  const [seg, setSeg] = useState<Seg>('field')
  const [pFilter, setPFilter] = useState<PastureFilter>('pending')
  const [query, setQuery] = useState('')
  const [showOlder, setShowOlder] = useState(false)
  const [multi, setMulti] = useState(false)
  const [sel, setSel] = useState<Set<string>>(new Set())

  useEffect(() => { setSel(new Set()) }, [seg, pFilter, query, multi])

  const now = Date.now()
  const inboxIds = useMemo(() => new Set(inbox.map((x) => x.b.id)), [inbox])
  const pastureIds = useMemo(() => new Set(pastureBlocks.map((b) => b.id)), [pastureBlocks])
  const q = query.trim().toLowerCase()
  const hit = (b: HighlightBlock) => {
    if (!q) return true
    return ((b.title ?? '') + ' ' + (b.content ?? '') + ' ' + (b.filePath ?? '') + ' ' + (b.tags ?? []).join(' ')).toLowerCase().includes(q)
  }

  // 最近新增（默认最近 7 天；手挑旧块 also included by computeInbox）
  const fieldItems = useMemo(() => inbox.filter((x) => hit(x.b)), [inbox, q])
  const sevenAgo = now - 7 * DAY
  const olderAll = useMemo(() => activeBlocks.filter((b) =>
    !inboxIds.has(b.id) && !pastureIds.has(b.id) && !curatedSet.has(b.id) && !archivedSet.has(b.id) &&
    !discardedIds.has(b.id) && !taskDoneSet.has(b.id) && (b.createdAt ?? 0) < sevenAgo && hit(b)
  ), [activeBlocks, inboxIds, pastureIds, curatedSet, archivedSet, discardedIds, taskDoneSet, sevenAgo, q])

  const fieldGroups = useMemo(() => {
    const order: Array<'今天' | '昨天' | '本周' | '更早'> = ['今天', '昨天', '本周', '更早']
    const map = new Map<string, { b: HighlightBlock; why: string }[]>()
    for (const x of fieldItems) {
      const k = dayBucket(x.b.createdAt ?? 0, now)
      if (!map.has(k)) map.set(k, [])
      map.get(k)!.push(x)
    }
    return order.filter((k) => map.has(k)).map((k) => ({
      label: k,
      items: (map.get(k) ?? []).sort((a, b) => (b.b.createdAt ?? 0) - (a.b.createdAt ?? 0)),
    }))
  }, [fieldItems, now])

  const pastureAll = useMemo(() => pastureBlocks.filter(hit), [pastureBlocks, q])
  const pasturePending = useMemo(() => pastureAll.filter((b) => !curatedSet.has(b.id)), [pastureAll, curatedSet])
  const pasturePassed = useMemo(() => pastureAll.filter((b) => curatedSet.has(b.id)), [pastureAll, curatedSet])
  const pastureShown = pFilter === 'pending' ? pasturePending : pasturePassed

  const toggleSel = (id: string) => setSel((prev) => {
    const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n
  })
  const selectedIds = Array.from(sel)

  const autoReason = (b: HighlightBlock): string[] => {
    const out: string[] = []
    const meta = pastureMeta.get(b.id)
    if (meta?.source === 'auto') out.push('自动过闸')
    else out.push('初筛送来')
    if (isCitationPlanned(b)) out.push('计划引用')
    if (b.isFavorite) out.push('收藏')
    if ((b.userRating ?? 0) >= 4) out.push('高评分')
    if ((b.referenceCount ?? 0) >= 2) out.push('高引用')
    return out
  }

  const renderCard = (b: HighlightBlock, opts: { mode: 'field' | 'older' | 'pasture'; why?: string }) => {
    const ripe = ripeSet.has(b.id)
    const curated = curatedSet.has(b.id)
    const why = opts.why || ''
    const reasons = opts.mode === 'pasture' ? autoReason(b) : []
    const checked = sel.has(b.id)
    return (
      <div key={b.id} data-fm-triage-card={opts.mode} style={{ ...cardBox, outline: checked ? '2px solid var(--interactive-accent)' : 'none' }}>
        <div style={rowWrap}>
          {multi && (
            <input type="checkbox" checked={checked} onChange={() => toggleSel(b.id)} aria-label="选择此块" style={{ width: 18, height: 18 }} />
          )}
          {opts.mode === 'field' && (
            <span className="fm-chip" style={{ cursor: 'default' }}>{ripe ? '已留下' : (why === 'picked' ? '手挑' : '新来的')}</span>
          )}
          {opts.mode === 'pasture' && reasons.map((r) => (
            <span key={r} className={'fm-chip' + (r === '自动过闸' ? ' active' : '')} style={{ cursor: 'default' }}>{r}</span>
          ))}
          {opts.mode === 'pasture' && curated && <span className="fm-chip active" style={{ cursor: 'default' }}><UiIcon name="check" size={11} /> 已通过</span>}
          {b.theme && <span className="fm-chip" style={{ cursor: 'default' }}># {b.theme}</span>}
          {opts.mode !== 'field' && <span className="fm-sub" style={{ fontSize: 11, marginLeft: 'auto' }}>{new Date(b.createdAt ?? 0).toLocaleDateString('zh-CN')}</span>}
        </div>
        {b.title && <div style={{ fontWeight: 650, fontSize: 14, lineHeight: 1.45 }}>{firstLine(b.title, 60)}</div>}
        <div style={{ fontSize: 13, lineHeight: 1.65, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{firstLine(b.content || '', 190)}</div>
        <div className="fm-sub" style={{ fontSize: 11, display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', marginTop: 0 }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><UiIcon name="file-text" size={11} /> {(b.filePath || '').split('/').pop() || '未知来源'}</span>
          {b.isFavorite && <span><UiIcon name="heart" size={11} /> 收藏</span>}
          {(b.referenceCount ?? 0) > 0 && <span><UiIcon name="link" size={11} /> {b.referenceCount} 引</span>}
        </div>
        <div style={actionGrid}>
          {opts.mode === 'field' && (
            <button type="button" className="fm-btn primary" disabled={busy} onClick={() => void onToggleRipe(b.id)}>
              <UiIcon name={ripe ? 'undo-2' : 'check'} size={13} /> {ripe ? '取消留下' : '留下'}
            </button>
          )}
          {opts.mode === 'older' && (
            <button type="button" className="fm-btn primary" disabled={busy} onClick={() => void onBatchPasture([b.id])}>
              <UiIcon name="inbox" size={13} /> 去复筛
            </button>
          )}
          {opts.mode === 'field' && (
            <button type="button" className="fm-btn ghost" disabled={busy} onClick={() => void onBatchPasture([b.id])}>
              <UiIcon name="inbox" size={13} /> 去复筛
            </button>
          )}
          {opts.mode === 'pasture' && !curated && (
            <button type="button" className="fm-btn primary" disabled={busy} onClick={() => void onToggleCurated(b.id)}>
              <UiIcon name="check" size={13} /> 通过入池
            </button>
          )}
          {opts.mode === 'pasture' && curated && (
            <button type="button" className="fm-btn ghost" disabled={busy} onClick={() => void onToggleCurated(b.id)}>
              <UiIcon name="undo-2" size={13} /> 取消通过
            </button>
          )}
          {opts.mode === 'pasture' && !curated && (
            <button type="button" className="fm-btn ghost" disabled={busy} onClick={() => void onSendBack(b.id)}>
              <UiIcon name="corner-up-left" size={13} /> 退回初筛
            </button>
          )}
          <button type="button" className="fm-btn ghost" disabled={busy} onClick={() => void onBatchDiscard([b.id])}>
            <UiIcon name="x" size={13} /> 放走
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
        </div>
      </div>
    )
  }

  const olderShown = olderAll.slice(0, 60)

  return (
    <div data-fm-page="triage" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={rowWrap}>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <button type="button" className={seg === 'field' ? 'fm-btn primary' : 'fm-btn ghost'} onClick={() => setSeg('field')}>
            <UiIcon name="door-open" size={13} /> 初筛 · 最近新增 {inbox.length}
          </button>
          <button type="button" className={seg === 'pasture' ? 'fm-btn primary' : 'fm-btn ghost'} onClick={() => setSeg('pasture')}>
            <UiIcon name="wheat" size={13} /> 复筛 · 待判断 {pasturePending.length}
          </button>
        </div>
        <div style={{ display: 'flex', gap: 6, marginLeft: 'auto', alignItems: 'center' }}>
          <button type="button" className={multi ? 'fm-chip active' : 'fm-chip'} onClick={() => setMulti((v) => !v)}>
            <UiIcon name="check-square" size={12} /> {multi ? '完成选择' : '多选'}
          </button>
        </div>
      </div>

      <div style={rowWrap}>
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="搜索标题 / 正文 / 来源"
          aria-label="搜索筛选列表"
          style={{ flex: '1 1 180px', minHeight: 36, padding: '0 10px', borderRadius: 10, border: BORDER, background: 'var(--background-primary)' }}
        />
        {query && <button type="button" className="fm-btn ghost" onClick={() => setQuery('')}>清除</button>}
      </div>

      {seg === 'field' && (
        <>
          {fieldGroups.length === 0 && (
            <div className="fm-empty" style={{ fontSize: 12, opacity: 0.75, lineHeight: 1.7 }}>
              {inbox.length === 0 ? '最近 7 天没有新增高亮块。' : '没有命中搜索的块。'}
              {olderAll.length > 0 && ` 更早还有 ${olderAll.length} 块未处理。`}
            </div>
          )}
          {fieldGroups.map((g) => (
            <div key={g.label} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div className="fm-sub" style={{ fontSize: 12, fontWeight: 600, marginTop: 0 }}>{g.label} · {g.items.length}</div>
              {g.items.map((x) => renderCard(x.b, { mode: 'field', why: x.why }))}
            </div>
          ))}
          {olderAll.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <button type="button" className="fm-btn ghost" onClick={() => setShowOlder((v) => !v)} style={{ alignSelf: 'flex-start' }}>
                <UiIcon name={showOlder ? 'chevron-down' : 'chevron-right'} size={12} /> 更早还有 {olderAll.length} 块{showOlder ? '（收起）' : ''}
              </button>
              {showOlder && olderShown.map((b) => renderCard(b, { mode: 'older' }))}
              {showOlder && olderAll.length > olderShown.length && (
                <div className="fm-sub" style={{ fontSize: 11, opacity: 0.7 }}>仅显示前 {olderShown.length} 块；更多请用搜索或去翻阅页随机回看。</div>
              )}
            </div>
          )}
        </>
      )}

      {seg === 'pasture' && (
        <>
          <div style={rowWrap}>
            <button type="button" className={pFilter === 'pending' ? 'fm-chip active' : 'fm-chip'} onClick={() => setPFilter('pending')}>
              待判断 {pasturePending.length}
            </button>
            {pasturePassed.length > 0 && (
              <button type="button" className={pFilter === 'passed' ? 'fm-chip active' : 'fm-chip'} onClick={() => setPFilter('passed')}>
                已通过 {pasturePassed.length}
              </button>
            )}
          </div>
          {pastureShown.length === 0 && (
            <div className="fm-empty" style={{ fontSize: 12, opacity: 0.75, lineHeight: 1.7, flexWrap: 'wrap' }}>
              {pFilter === 'pending' && pastureBlocks.length === 0
                ? '还没有自动或初筛送来的块。初筛点「去复筛」或去翻阅页留下好块，这里就会出现待判断卡。'
                : '这一栏暂时没有块。'}
              <button type="button" className="fm-btn ghost" onClick={onGoSkim} style={{ marginLeft: 6 }}><UiIcon name="book-open" size={12} /> 去翻阅</button>
            </div>
          )}
          {pastureShown.map((b) => renderCard(b, { mode: 'pasture' }))}
        </>
      )}

      {multi && sel.size > 0 && (
        <div data-fm-triage-batch style={{
          position: 'sticky', bottom: 8, zIndex: 6, display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center',
          padding: '8px 10px', borderRadius: 14, background: 'var(--background-primary)', border: BORDER,
          boxShadow: '0 6px 18px rgba(0,0,0,.12)',
        }}>
          <span className="fm-sub" style={{ fontSize: 12, marginTop: 0 }}>已选 {selectedIds.length}</span>
          {seg === 'field' && (
            <>
              <button type="button" className="fm-btn primary" disabled={busy} onClick={() => { void onBatchRipe(selectedIds); setSel(new Set()) }}><UiIcon name="check" size={12} /> 批量留下</button>
              <button type="button" className="fm-btn ghost" disabled={busy} onClick={() => { void onBatchPasture(selectedIds); setSel(new Set()) }}><UiIcon name="inbox" size={12} /> 送复筛</button>
            </>
          )}
          {seg === 'pasture' && pFilter === 'pending' && (
            <button type="button" className="fm-btn primary" disabled={busy} onClick={() => { void onBatchCurate(selectedIds); setSel(new Set()) }}><UiIcon name="check" size={12} /> 批量通过入池</button>
          )}
          <button type="button" className="fm-btn ghost" disabled={busy} onClick={() => { void onBatchDiscard(selectedIds); setSel(new Set()) }}><UiIcon name="x" size={12} /> 放走</button>
          <button type="button" className="fm-btn ghost" onClick={() => setSel(new Set())}>取消</button>
        </div>
      )}
    </div>
  )
}
