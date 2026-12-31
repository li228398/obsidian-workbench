import React, { useEffect, useMemo, useRef, useState } from 'react'
import { UiIcon } from '../../../components/Icons'
import type { HighlightBlock, PlannedRef } from '../../../types'
import {
  CITATION_DISPOSITION_META,
  stripCitationTargetMarkup,
  stripCitationMarkup,
  extractMarkDate,
  extractMarkNote,
  type CitationDisposition,
} from '../../../services/citationService'

export interface CitationDocCandidate {
  path: string
  title: string
  mtime: number
  isWriting?: boolean
}

export interface CitationPageProps {
  plannedBlocks: HighlightBlock[]
  plannedRefs: PlannedRef[]
  landedMap: Map<string, boolean>
  citeMap: Record<string, { back: string[]; out: string[] }> | null
  scanning: boolean
  onScan: () => void
  onEdit?: (b: HighlightBlock) => void
  onNavigate: (b: HighlightBlock) => void
  resolveDocTarget: (b: HighlightBlock) => string | null
  docTitle: (path: string) => string
  docCandidates: CitationDocCandidate[]
  onAssignTarget: (blockId: string, docPath: string) => Promise<void> | void
  onNewDoc: (blockId: string) => Promise<void> | void
  onTogglePlan: (blockId: string, planned: boolean) => Promise<void> | void
  onSetDispositions: (entries: Array<{ blockId: string; disposition: CitationDisposition | null }>) => Promise<void> | void
  onCopyAnchor: (b: HighlightBlock) => void
  focusBlockId?: string | null
  onClearFocus: () => void
  onOpenWritingDesk: (docPath?: string) => void
  onOpenReferenceManager: () => void
}

type TabKey = 'pending' | 'writing' | 'cited' | 'all'
type GroupBy = 'article' | 'theme' | 'direction'

interface CiteRow {
  b: HighlightBlock
  ref?: PlannedRef
  targetPath: string | null
  targetName: string
  tier: Exclude<TabKey, 'all'>
  disposition?: CitationDisposition
  cited: boolean
  backN: number
}

const BORDER = '1px solid var(--background-modifier-border)'
const cardBox: React.CSSProperties = {
  padding: '10px 12px', borderRadius: 12, display: 'flex', flexDirection: 'column', gap: 6,
  border: BORDER, background: 'var(--background-primary)',
}
const rowWrap: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }
const DISP_ORDER: CitationDisposition[] = ['keep', 'essence', 'writing', 'reverse', 'archive']

function readTab(): TabKey {
  try {
    const v = localStorage.getItem('wb.fm.citation.tab')
    if (v === 'pending' || v === 'writing' || v === 'cited' || v === 'all') return v
  } catch { /* ignore */ }
  return 'all'
}

export default function CitationPage(props: CitationPageProps) {
  const {
    plannedBlocks, plannedRefs, landedMap, citeMap, scanning, onScan, onEdit, onNavigate,
    resolveDocTarget, docTitle, docCandidates, onAssignTarget, onNewDoc, onTogglePlan,
    onSetDispositions, onCopyAnchor, focusBlockId, onClearFocus, onOpenWritingDesk,
    onOpenReferenceManager,
  } = props
  const [tab, setTab] = useState<TabKey>(readTab)
  const [groupBy, setGroupBy] = useState<GroupBy>('article')
  const [query, setQuery] = useState('')
  const [onlyUndisposed, setOnlyUndisposed] = useState(false)
  const [pickerFor, setPickerFor] = useState<string | null>(null)
  const [pickerSearch, setPickerSearch] = useState('')
  const [settleFor, setSettleFor] = useState<string | null>(null)
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set())
  const [undoToast, setUndoToast] = useState<{
    label: string
    prev: Array<{ blockId: string; disposition: CitationDisposition | null }>
  } | null>(null)
  const undoTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  // 进入引用页自动扫一次（只扫有计划引用的块）；planned 数量变化（新增/取消计划）时再扫
  const scanRef = useRef(onScan)
  scanRef.current = onScan
  const plannedCount = plannedBlocks.length
  useEffect(() => { if (plannedCount > 0) void scanRef.current() }, [plannedCount])
  // 目标变化时把未分流组默认收起前先清空展开态，避免旧 key 残留
  useEffect(() => { setSettleFor(null) }, [tab, query, groupBy])
  useEffect(() => () => { if (undoTimer.current) clearTimeout(undoTimer.current) }, [])

  useEffect(() => {
    try { localStorage.setItem('wb.fm.citation.tab', tab) } catch { /* ignore */ }
  }, [tab])

  const refById = useMemo(() => {
    const m = new Map<string, PlannedRef>()
    for (const r of plannedRefs) if (r.blockId) m.set(r.blockId, r)
    return m
  }, [plannedRefs])

  const rows = useMemo<CiteRow[]>(() => {
    return plannedBlocks.map((b) => {
      const ref = refById.get(b.id)
      const targetPath = ref?.docPath || resolveDocTarget(b)
      const targetName = targetPath ? docTitle(targetPath) : ''
      const backN = citeMap?.[b.id]?.back?.length ?? 0
      const cited = !!landedMap.get(b.id) || backN > 0
      const tier: CiteRow['tier'] = cited ? 'cited' : (targetPath ? 'writing' : 'pending')
      return { b, ref, targetPath, targetName, tier, disposition: ref?.disposition, cited, backN }
    })
  }, [plannedBlocks, refById, resolveDocTarget, docTitle, citeMap, landedMap])

  const counts = useMemo(() => ({
    pending: rows.filter((r) => r.tier === 'pending').length,
    writing: rows.filter((r) => r.tier === 'writing').length,
    cited: rows.filter((r) => r.tier === 'cited').length,
    all: rows.length,
  }), [rows])

  const filtered = useMemo(() => {
    const q = query.trim()
    const lower = q.toLowerCase()
    const focusId = focusBlockId || null
    return rows.filter((r) => {
      if (focusId && r.b.id !== focusId) return false
      if (tab !== 'all' && r.tier !== tab) return false
      if (onlyUndisposed && !(r.tier === 'cited' && !r.disposition)) return false
      if (!q) return true
      if (q.startsWith('@')) {
        const needle = q.slice(1).toLowerCase()
        return (r.targetName + ' ' + (r.targetPath || '')).toLowerCase().includes(needle)
      }
      if (q.startsWith('#')) {
        const needle = q.slice(1).toLowerCase()
        return ((r.b.theme ?? '') + ' ' + (r.b.tags ?? []).join(' ')).toLowerCase().includes(needle)
      }
      const hay = [
        r.b.title ?? '', r.b.content ?? '', r.b.filePath ?? '', r.targetName, r.targetPath ?? '',
        r.b.theme ?? '', (r.b.tags ?? []).join(' '), (r.ref?.directions ?? []).join(' '),
        r.b.markDate ?? '', r.b.markNote ?? '',
      ].join(' ').toLowerCase()
      return hay.includes(lower)
    })
  }, [rows, query, tab, onlyUndisposed, focusBlockId])

  const groupKeyOf = (r: CiteRow): string => {
    if (groupBy === 'theme') return r.b.theme || '未分主题'
    if (groupBy === 'direction') return r.ref?.directions?.[0] || '未分方向'
    return r.targetPath || '未指派文章'
  }

  const groups = useMemo(() => {
    const m = new Map<string, CiteRow[]>()
    for (const r of filtered) {
      const k = groupKeyOf(r)
      if (!m.has(k)) m.set(k, [])
      m.get(k)!.push(r)
    }
    return Array.from(m.entries()).map(([key, list]) => ({
      key,
      rows: list.slice().sort((a, b) => {
        const order = { cited: 0, writing: 1, pending: 2 } as const
        return order[a.tier] - order[b.tier] || (b.b.createdAt ?? 0) - (a.b.createdAt ?? 0)
      }),
      targetPath: list.find((r) => r.targetPath)?.targetPath || null,
    })).sort((a, b) => b.rows.length - a.rows.length)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtered, groupBy])

  const applyDispositions = async (entries: Array<{ blockId: string; disposition: CitationDisposition | null }>, label: string) => {
    if (entries.length === 0) return
    const prev = entries.map((e) => ({
      blockId: e.blockId,
      disposition: (refById.get(e.blockId)?.disposition ?? null) as CitationDisposition | null,
    }))
    await onSetDispositions(entries)
    setUndoToast({ label, prev })
    if (undoTimer.current) clearTimeout(undoTimer.current)
    undoTimer.current = setTimeout(() => setUndoToast(null), 5000)
  }

  const undo = async () => {
    if (!undoToast) return
    const snapshot = undoToast.prev
    if (undoTimer.current) clearTimeout(undoTimer.current)
    setUndoToast(null)
    await onSetDispositions(snapshot)
  }

  const pickerCandidates = useMemo(() => {
    const q = pickerSearch.trim().toLowerCase()
    const list = docCandidates.filter((d) => !q || (d.title + ' ' + d.path).toLowerCase().includes(q))
    return list.slice(0, 60)
  }, [docCandidates, pickerSearch])

  const renderDispositionChips = (row: CiteRow) => {
    const active = row.disposition ?? 'keep'
    return (
      <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }} data-fm-cite-disp>
        {DISP_ORDER.map((d) => {
          const meta = CITATION_DISPOSITION_META[d]
          return (
            <button
              key={d}
              type="button"
              className={active === d ? 'fm-chip active' : 'fm-chip'}
              title={meta.hint}
              onClick={() => { void applyDispositions([{ blockId: row.b.id, disposition: d }], `去向已改为「${meta.label}」`) }}
            >{meta.label}</button>
          )
        })}
      </div>
    )
  }

  const renderRow = (row: CiteRow) => {
    const { b } = row
    const summary = stripCitationMarkup(b.content || '').replace(/\s+/g, ' ').trim()
    const markDate = b.markDate || extractMarkDate(b.content || '')
    const markNote = b.markNote || extractMarkNote(b.content || '')
    return (
      <div key={b.id} data-fm-cite-row={row.tier} style={cardBox}>
        <div style={rowWrap}>
          {row.tier === 'cited' && <span className="fm-chip active" style={{ cursor: 'default' }}><UiIcon name="check-circle-2" size={11} /> 已引用</span>}
          {row.tier === 'writing' && <span className="fm-chip" style={{ cursor: 'default' }}><UiIcon name="clock" size={11} /> 待写入</span>}
          {row.tier === 'pending' && <span className="fm-chip" style={{ cursor: 'default' }}><UiIcon name="pin" size={11} /> 待整理</span>}
          {b.theme && <span className="fm-chip" style={{ cursor: 'default' }}># {b.theme}</span>}
          {(row.ref?.directions ?? []).slice(0, 2).map((d) => (
            <span key={d} className="fm-chip" style={{ cursor: 'default' }}>{d}</span>
          ))}
          {row.tier === 'cited' && row.backN > 1 && <span className="fm-sub" style={{ fontSize: 11, marginTop: 0 }}>被引 {row.backN} 处</span>}
          {b.sourceKind === 'paragraph' && <span className="fm-chip" style={{ cursor: 'default' }}><UiIcon name="align-left" size={11} /> 段落标记</span>}
          {markDate && <span className="fm-chip" style={{ cursor: 'default' }} title="标记日期"><UiIcon name="calendar" size={11} /> {markDate}</span>}
        </div>

        {b.title && <div style={{ fontWeight: 650, fontSize: 14, lineHeight: 1.45 }}>{b.title}</div>}
        <div style={{ fontSize: 13, lineHeight: 1.65, wordBreak: 'break-word' }}>
          {summary.slice(0, 170)}{summary.length > 170 ? '…' : ''}
        </div>
        {markNote && <div className="fm-sub" style={{ fontSize: 12, marginTop: 0 }}>备注：{markNote.slice(0, 120)}{markNote.length > 120 ? '…' : ''}</div>}
        <div className="fm-sub" style={{ fontSize: 11, display: 'flex', gap: 7, alignItems: 'center', flexWrap: 'wrap', marginTop: 0 }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><UiIcon name="file-text" size={11} /> {(b.filePath || '').split('/').pop() || '未知来源'}</span>
          {row.targetName && (
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }} title={row.targetPath || ''}><UiIcon name="file-pen" size={11} /> → {row.targetName}</span>
          )}
        </div>

        {row.tier === 'pending' && (
          <>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(110px, 1fr))', gap: 6 }}>
              <button type="button" className="fm-btn primary" onClick={() => { setPickerSearch(''); setPickerFor(b.id) }}>
                <UiIcon name="file-pen" size={13} /> 指派到文章
              </button>
              <button type="button" className="fm-btn ghost" onClick={() => void onTogglePlan(b.id, false)}>
                <UiIcon name="undo-2" size={13} /> 取消计划
              </button>
              {onEdit && b.sourceKind !== 'paragraph' && <button type="button" className="fm-btn ghost" onClick={() => onEdit(b)}><UiIcon name="pencil" size={13} /> 编辑</button>}
            </div>
          </>
        )}

        {row.tier === 'writing' && (
          <>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(110px, 1fr))', gap: 6 }}>
              <button type="button" className="fm-btn primary" onClick={() => onCopyAnchor(b)}>
                <UiIcon name="clipboard-list" size={13} /> 复制自然引用
              </button>
              <button type="button" className="fm-btn ghost" onClick={() => setPickerFor(b.id)}>
                <UiIcon name="file-pen" size={13} /> 改指文章
              </button>
              {onEdit && b.sourceKind !== 'paragraph' && <button type="button" className="fm-btn ghost" onClick={() => onEdit(b)}><UiIcon name="pencil" size={13} /> 编辑</button>}
              <button type="button" className="fm-btn ghost" onClick={() => onNavigate(b)}><UiIcon name="arrow-up-right" size={13} /> 原文</button>
            </div>
            <div className="fm-sub" style={{ fontSize: 11, marginTop: 0, opacity: .75 }}>复制的是行内自然引用（参见 [[来源#^锚点|标题]]），不复制原文、不占版面；放进《{row.targetName || '目标文章'}》后会自动标为已引用。</div>
          </>
        )}

        {row.tier === 'cited' && (
          <>
            {renderDispositionChips(row)}
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <button type="button" className="fm-btn ghost" style={{ minHeight: 30 }} onClick={() => onNavigate(b)}><UiIcon name="arrow-up-right" size={12} /> 定位原文</button>
              {onEdit && b.sourceKind !== 'paragraph' && <button type="button" className="fm-btn ghost" style={{ minHeight: 30 }} onClick={() => onEdit(b)}><UiIcon name="pencil" size={12} /> 编辑</button>}
              <button type="button" className="fm-btn ghost" style={{ minHeight: 30 }} onClick={() => onCopyAnchor(b)}><UiIcon name="clipboard-list" size={12} /> 自然引用</button>
              <button type="button" className="fm-btn ghost" style={{ minHeight: 30 }} onClick={() => setPickerFor(b.id)}><UiIcon name="file-pen" size={12} /> 改指</button>
              <button type="button" className="fm-btn ghost" style={{ minHeight: 30 }} onClick={() => void onTogglePlan(b.id, false)}><UiIcon name="undo-2" size={12} /> 取消计划</button>
            </div>
          </>
        )}
      </div>
    )
  }

  return (
    <div data-fm-page="citation" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {focusBlockId && (() => {
        const fb = plannedBlocks.find((b) => b.id === focusBlockId)
        return (
          <div data-fm-cite-focus style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', padding: '8px 10px', borderRadius: 12, border: BORDER, background: 'var(--background-primary)' }}>
            <span className="fm-sub" style={{ fontSize: 12, marginTop: 0 }}>来自块：{fb?.title || (fb?.content || '').slice(0, 28) || focusBlockId}</span>
            <button type="button" className="fm-btn ghost" style={{ minHeight: 28 }} onClick={onClearFocus}><UiIcon name="x" size={12} /> 清除</button>
          </div>
        )
      })()}

      <div style={rowWrap}>
        <div style={{ display: 'flex', gap: 6, overflowX: 'auto', flex: '1 1 auto', paddingBottom: 2 }}>
          {([
            ['pending', `待整理 ${counts.pending}`],
            ['writing', `待写入 ${counts.writing}`],
            ['cited', `已引用 ${counts.cited}`],
            ['all', `全部 ${counts.all}`],
          ] as Array<[TabKey, string]>).map(([k, label]) => (
            <button key={k} type="button" className={tab === k ? 'fm-btn primary' : 'fm-btn ghost'} onClick={() => setTab(k)} style={{ flex: '0 0 auto', minHeight: 34 }}>{label}</button>
          ))}
        </div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <button type="button" className="fm-btn ghost" disabled={scanning} onClick={onScan} title="重扫已绑定文章的锚点落地情况">
            <UiIcon name="refresh-cw" size={12} /> {scanning ? '扫描中…' : '重新扫描'}
          </button>
          <button type="button" className="fm-btn ghost" onClick={onOpenReferenceManager} title="打开引用图 / 反查 / 断链修复">
            <UiIcon name="link" size={12} /> 引用体检 ↗
          </button>
        </div>
      </div>

      <div style={rowWrap}>
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="搜标题 / 正文 / 来源；@文章  #主题"
          aria-label="搜索引用"
          style={{ flex: '1 1 190px', minHeight: 36, padding: '0 10px', borderRadius: 10, border: BORDER, background: 'var(--background-primary)' }}
        />
        {query && <button type="button" className="fm-btn ghost" onClick={() => setQuery('')}>清除筛选</button>}
        <select
          value={groupBy}
          onChange={(e) => setGroupBy(e.target.value as GroupBy)}
          aria-label="分组方式"
          style={{ minHeight: 36, borderRadius: 10, padding: '0 8px', background: 'var(--background-primary)', border: BORDER }}
        >
          <option value="article">按文章</option>
          <option value="theme">按主题</option>
          <option value="direction">按方向</option>
        </select>
        <button type="button" className={onlyUndisposed ? 'fm-chip active' : 'fm-chip'} onClick={() => setOnlyUndisposed((v) => {
          const next = !v
          if (next && tab !== 'all' && tab !== 'cited') setTab('cited')
          return next
        })} title="只看已引用但还没标记去向的块">仅未分流</button>
      </div>

      <div className="fm-sub" style={{ fontSize: 11, marginTop: 0, opacity: .72 }}>命中 {filtered.length} / 共 {rows.length} 块{rowSummary(filtered)}</div>

      {rows.length === 0 && (
        <div className="fm-empty" style={{ fontSize: 12, opacity: 0.78, lineHeight: 1.7 }}>
          还没有计划引用。在笔记高亮块正文里手写 <code>#计划引用</code>，或在翻阅 / 资源池卡片上点「计划引用」，这里就会自动出现。
        </div>
      )}

      {rows.length > 0 && filtered.length === 0 && (
        <div className="fm-empty" style={{ fontSize: 12, opacity: 0.72 }}>当前分段/搜索下没有块。{onlyUndisposed ? '可以关掉「仅未分流」看看。' : ''}</div>
      )}

      {groups.map((g) => {
        const citedRows = g.rows.filter((r) => r.tier === 'cited')
        const undisposed = citedRows.filter((r) => !r.disposition)
        const isSettled = citedRows.length > 0 && undisposed.length === 0
        const groupSettled = isSettled && g.rows.every((r) => r.tier === 'cited' && !!r.disposition)
        const groupCollapsed = groupSettled && !expandedGroups.has(g.key) && !query
        const citedCount = citedRows.length
        const total = g.rows.length
        const dispSummary = Array.from(new Set(citedRows.map((r) => r.disposition).filter(Boolean))).map((d) => CITATION_DISPOSITION_META[d as CitationDisposition].label).join(' / ')
        return (
          <section key={g.key} data-fm-cite-group style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', padding: '4px 2px' }}>
              <div style={{ fontWeight: 700, fontSize: 13, display: 'inline-flex', alignItems: 'center', gap: 5, minWidth: 0 }}>
                <UiIcon name={groupBy === 'article' ? 'file-pen' : groupBy === 'theme' ? 'sparkles' : 'compass'} size={13} />
                {groupBy === 'article' ? docTitle(g.key === '未指派文章' ? '' : (g.targetPath || g.key)) || g.key : g.key}
              </div>
              {groupBy === 'article' && g.key !== '未指派文章' && (
                <span className="fm-sub" style={{ fontSize: 11, marginTop: 0 }}>{citedCount}/{total} 已引用</span>
              )}
              {!groupBy.includes('article') && <span className="fm-sub" style={{ fontSize: 11, marginTop: 0 }}>{g.rows.length} 块</span>}
              {isSettled && dispSummary && <span className="fm-chip" style={{ cursor: 'default' }}>{dispSummary}</span>}
              <span style={{ marginLeft: 'auto', display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {groupBy === 'article' && g.targetPath && (
                  <button type="button" className="fm-btn ghost" style={{ minHeight: 28 }} onClick={() => onOpenWritingDesk(g.targetPath || undefined)}>
                    <UiIcon name="file-pen" size={12} /> 打开写作台
                  </button>
                )}
                {groupBy === 'article' && citedRows.length > 0 && (
                  <button type="button" className="fm-btn ghost" style={{ minHeight: 28 }} onClick={() => setSettleFor(settleFor === g.key ? null : g.key)}>
                    <UiIcon name="check-circle-2" size={12} /> 结算
                  </button>
                )}
                {groupSettled && (
                  <button type="button" className="fm-btn ghost" style={{ minHeight: 28 }} onClick={() => setExpandedGroups((prev) => {
                    const n = new Set(prev); if (n.has(g.key)) n.delete(g.key); else n.add(g.key); return n
                  })}>
                    <UiIcon name={groupCollapsed ? 'chevron-right' : 'chevron-down'} size={12} /> {groupCollapsed ? '展开' : '收起'}
                  </button>
                )}
              </span>
            </div>

            {settleFor === g.key && groupBy === 'article' && (
              <div data-fm-cite-settle style={{ ...cardBox, gap: 8 }}>
                <div className="fm-sub" style={{ fontSize: 12, marginTop: 0, fontWeight: 600 }}>整组设为去向（应用到本组全部 {citedRows.length} 个已引用块）</div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {DISP_ORDER.map((d) => (
                    <button key={d} type="button" className="fm-chip" title={CITATION_DISPOSITION_META[d].hint}
                      onClick={() => { void applyDispositions(citedRows.map((r) => ({ blockId: r.b.id, disposition: d })), `已整组设为「${CITATION_DISPOSITION_META[d].label}」`) }}>
                      {CITATION_DISPOSITION_META[d].label}
                    </button>
                  ))}
                </div>
                {undisposed.length > 0 && (
                  <>
                    <div className="fm-sub" style={{ fontSize: 12, marginTop: 0, fontWeight: 600 }}>仅结算未分流（{undisposed.length} 块）</div>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {DISP_ORDER.map((d) => (
                        <button key={d} type="button" className="fm-chip" title={CITATION_DISPOSITION_META[d].hint}
                          onClick={() => { void applyDispositions(undisposed.map((r) => ({ blockId: r.b.id, disposition: d })), `已结算未分流块为「${CITATION_DISPOSITION_META[d].label}」`) }}>
                          {CITATION_DISPOSITION_META[d].label}
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </div>
            )}

            {!groupCollapsed && g.rows.map(renderRow)}
            {groupCollapsed && (
              <div className="fm-sub" style={{ fontSize: 11, marginTop: 0, paddingLeft: 4 }}>已全部结算 · 共 {g.rows.length} 块</div>
            )}
          </section>
        )
      })}

      {undoToast && (
        <div data-fm-cite-undo style={{
          position: 'sticky', bottom: 8, zIndex: 7, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap',
          padding: '8px 10px', borderRadius: 14, background: 'var(--background-primary)', border: BORDER,
          boxShadow: '0 6px 18px rgba(0,0,0,.12)',
        }}>
          <span style={{ fontSize: 12 }}>{undoToast.label}</span>
          <button type="button" className="fm-btn ghost" onClick={() => { void undo() }}><UiIcon name="undo-2" size={12} /> 撤销</button>
        </div>
      )}

      {pickerFor && (
        <div data-fm-cite-picker style={{
          position: 'fixed', inset: 0, zIndex: 900, background: 'rgba(0,0,0,.35)', display: 'flex', alignItems: 'flex-end', justifyContent: 'center',
        }} onClick={(e) => { if (e.target === e.currentTarget) setPickerFor(null) }}>
          <div style={{
            width: 'min(520px, 100%)', maxHeight: '76vh', overflow: 'auto', background: 'var(--background-primary)', borderRadius: '16px 16px 0 0',
            padding: '14px 14px calc(14px + env(safe-area-inset-bottom))', display: 'flex', flexDirection: 'column', gap: 10,
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <div style={{ fontWeight: 700, fontSize: 14 }}>指派到文章</div>
              <button type="button" className="fm-btn ghost" style={{ marginLeft: 'auto' }} onClick={() => setPickerFor(null)}><UiIcon name="x" size={13} /> 关闭</button>
            </div>
            <input
              autoFocus
              type="search"
              value={pickerSearch}
              onChange={(e) => setPickerSearch(e.target.value)}
              placeholder="搜索文章标题或路径"
              style={{ minHeight: 38, padding: '0 10px', borderRadius: 10, border: BORDER, background: 'var(--background-primary)' }}
            />
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {pickerCandidates.map((d) => (
                <button
                  key={d.path}
                  type="button"
                  className="fm-btn ghost"
                  style={{ justifyContent: 'flex-start', textAlign: 'left', minHeight: 40 }}
                  onClick={async () => {
                    await onAssignTarget(pickerFor, d.path)
                    setPickerFor(null)
                  }}
                >
                  <UiIcon name="file-pen" size={13} />
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{d.title}</span>
                  {d.isWriting && <span className="fm-chip" style={{ marginLeft: 'auto', cursor: 'default' }}>写作台</span>}
                </button>
              ))}
              {pickerCandidates.length === 0 && <div className="fm-empty" style={{ fontSize: 12 }}>没有匹配的文章。</div>}
            </div>
            <button
              type="button"
              className="fm-btn primary"
              onClick={async () => { const id = pickerFor; setPickerFor(null); await onNewDoc(id) }}
            ><UiIcon name="plus" size={13} /> 新建文章并绑定…</button>
          </div>
        </div>
      )}
    </div>
  )
}

function rowSummary(rows: CiteRow[]): string {
  if (rows.length === 0) return ''
  const cited = rows.filter((r) => r.tier === 'cited').length
  const pending = rows.filter((r) => r.tier === 'pending').length
  const writing = rows.filter((r) => r.tier === 'writing').length
  return ` · 待整理 ${pending} / 待写入 ${writing} / 已引用 ${cited}`
}
