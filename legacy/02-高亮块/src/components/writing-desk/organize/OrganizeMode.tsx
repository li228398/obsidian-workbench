import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { App } from 'obsidian'
import type { IHighlightBlocksPlugin } from '../../../types'
import { UiIcon } from '../../Icons'
import { fmtWordCount } from '../../../../../../../core/util/word-count'
import { compareSnapshots } from './classify'
import { scanOrganizeScope, ORGANIZE_ROOTS, type ScanProgress } from './scanner'
import { loadOrganizeLedger, saveOrganizeLedger } from './store'
import { OutlineCollectWorkbench } from '../outline-collect/OutlineCollectWorkbench'
import {
  ORGANIZE_KIND_META,
  emptyLedger,
  type OrganizeBatch,
  type OrganizeEvent,
  type OrganizeEventKind,
  type OrganizeLedger,
  type ZoneKey,
} from './types'

interface OrganizeModeProps {
  app: App
  plugin: IHighlightBlocksPlugin
  surface: 'main' | 'rail'
  onOpenMain: () => void
  onOpenNote: (path: string, line?: number) => void
  /** 外部请求打开「大纲收集」子视图（如整理台当前文档条对 C 区文档的操作） */
  openCollectSeq?: number
}

const REORG_KINDS: OrganizeEventKind[] = ['collect', 'move', 'split', 'merge', 'composite', 'suspect', 'out']
const CONTENT_KINDS: OrganizeEventKind[] = ['content', 'add', 'delete']

function fmtTime(iso: string): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function zoneOfPath(path: string): ZoneKey | null {
  for (const r of ORGANIZE_ROOTS) {
    if (path === r.root || path.startsWith(r.root + '/')) return r.zone
  }
  return null
}

function stripMd(path: string): string {
  return path.replace(/\.md$/i, '')
}

function eventMeta(e: OrganizeEvent): string {
  switch (e.kind) {
    case 'move':
      return e.renamed ? '改名/移动 · 正文无变化' : '移动 · 正文无变化'
    case 'collect':
      return '大纲归集'
    case 'split':
      return `1 → ${e.to.length} 篇`
    case 'merge':
      return `${e.from.length} → 1 篇`
    case 'composite':
    case 'content': {
      const n = e.netWords ?? 0
      if (n === 0) return '字数不变'
      return `${n > 0 ? '+' : '−'}${fmtWordCount(Math.abs(n))} 字`
    }
    case 'add':
      return e.words != null ? `+${fmtWordCount(e.words)} 字` : '新增'
    case 'delete':
      return e.words != null ? `−${fmtWordCount(e.words)} 字` : '删除'
    case 'out':
      return '移出整理区'
    case 'suspect':
      return '待确认'
    default:
      return ''
  }
}

function formatZoneCounts(ledger: OrganizeLedger): Record<ZoneKey, number> {
  const out: Record<ZoneKey, number> = { A: 0, B: 0, C: 0, D: 0 }
  if (!ledger.baseline) return out
  for (const e of Object.values(ledger.baseline)) out[e.zone] = (out[e.zone] ?? 0) + 1
  return out
}

function PathButton({ path, onOpen, label }: { path: string; onOpen: (p: string) => void; label?: string }) {
  const z = zoneOfPath(path)
  const root = ORGANIZE_ROOTS.find((r) => r.zone === z)
  const rel = root && (path === root.root || path.startsWith(root.root + '/'))
    ? path.slice(root.root.length).replace(/^\/+/, '')
    : stripMd(path)
  return (
    <button
      type="button"
      className="wb-wd-org-path"
      onClick={(ev) => { ev.stopPropagation(); onOpen(path) }}
      title={`打开 ${stripMd(path)}`}
    >
      <UiIcon name="file-text" size={14} />
      <span className="wb-wd-org-path-text">{label ?? rel}</span>
    </button>
  )
}

function EventRow({ e, expanded, onToggle, onOpenNote }: {
  e: OrganizeEvent
  expanded: boolean
  onToggle: () => void
  onOpenNote: (p: string) => void
}) {
  const meta = ORGANIZE_KIND_META[e.kind]
  const canOpenTarget = e.to.length > 0 && e.kind !== 'delete'
  return (
    <div
      className="wb-wd-org-event"
      data-tone={meta.tone}
      data-expanded={expanded}
      role="button"
      tabIndex={0}
      aria-expanded={expanded}
      onClick={onToggle}
      onKeyDown={(ev) => {
        if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); onToggle() }
      }}
    >
      <div className="wb-wd-org-event-head">
        <span className="wb-wd-org-badge" data-tone={meta.tone}>
          <UiIcon name={meta.icon} size={12} />
          <span>{meta.label}</span>
        </span>
        <span className="wb-wd-org-event-title">{e.title}</span>
        <span className="wb-wd-org-event-meta">{eventMeta(e)}</span>
        <UiIcon name={expanded ? 'chevron-down' : 'chevron-right'} size={14} className="wb-wd-org-event-chevron" />
      </div>
      {expanded && (
        <div className="wb-wd-org-event-detail" onClick={(ev) => ev.stopPropagation()}>
          {e.from.length > 0 && (
            <div className="wb-wd-org-event-paths" data-side="from">
              <span className="wb-wd-org-event-side-label">从</span>
              <div className="wb-wd-org-event-path-list">
                {e.from.map((p) => (
                  <PathButton key={p} path={p} onOpen={onOpenNote} />
                ))}
              </div>
            </div>
          )}
          {e.to.length > 0 && (
            <div className="wb-wd-org-event-paths" data-side="to">
              <span className="wb-wd-org-event-side-label">到</span>
              <div className="wb-wd-org-event-path-list">
                {e.to.map((p) => (
                  <PathButton key={p} path={p} onOpen={onOpenNote} />
                ))}
              </div>
            </div>
          )}
          {e.note && <div className="wb-wd-org-event-note">{e.note}</div>}
          {canOpenTarget && (
            <button
              type="button"
              className="wb-wd-btn wb-wd-btn--ghost wb-wd-org-open-btn"
              onClick={(ev) => { ev.stopPropagation(); onOpenNote(e.to[0]) }}
            >
              <UiIcon name="arrow-up-right" size={14} />
              <span>打开笔记</span>
            </button>
          )}
        </div>
      )}
    </div>
  )
}

export function OrganizeMode({ app, plugin, surface, onOpenNote, openCollectSeq }: OrganizeModeProps) {
  const [ledger, setLedger] = useState<OrganizeLedger | null>(null)
  const [scanning, setScanning] = useState(false)
  const [progress, setProgress] = useState<ScanProgress | null>(null)
  const [selectedBatchId, setSelectedBatchId] = useState<string | null>(null)
  const [activeTab, setActiveTab] = useState<'reorg' | 'content'>('reorg')
  const [zoneFilter, setZoneFilter] = useState<ZoneKey | null>(null)
  const [eventQuery, setEventQuery] = useState('')
  const [expandedEventId, setExpandedEventId] = useState<string | null>(null)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [subview, setSubview] = useState<'records' | 'collect'>('records')

  useEffect(() => {
    if (openCollectSeq && openCollectSeq > 0) setSubview('collect')
  }, [openCollectSeq])
  const mountedRef = useRef(true)
  const scanningRef = useRef(false)

  useEffect(() => {
    mountedRef.current = true
    void loadOrganizeLedger(plugin).then((l) => {
      if (!mountedRef.current) return
      setLedger(l)
      if (l.batches.length > 0) setSelectedBatchId((prev) => prev ?? l.batches[0].id)
    })
    return () => { mountedRef.current = false }
  }, [plugin])

  // 从大纲收集返回时刷新台账（收集可能新增了批次 / 刷新了快照）
  const reloadLedger = useCallback(() => {
    void loadOrganizeLedger(plugin).then((l) => {
      if (!mountedRef.current) return
      setLedger(l)
      setSelectedBatchId((prev) => (prev && l.batches.some((b) => b.id === prev)) ? prev : (l.batches[0]?.id ?? null))
    })
  }, [plugin])

  const runScan = useCallback(async () => {
    if (scanningRef.current) return
    scanningRef.current = true
    setScanning(true)
    setError('')
    setMessage('')
    const started = Date.now()
    try {
      const base = ledger ?? emptyLedger()
      const prev = base.baseline
      const res = await scanOrganizeScope(app, prev ?? {}, (p) => {
        if (mountedRef.current) setProgress(p)
      })
      const duration = Date.now() - started
      let next: OrganizeLedger
      if (!prev) {
        next = { version: 1, baseline: res.snapshot, baselineAt: new Date().toISOString(), batches: base.batches }
        setMessage('首次快照已生成，之后整理完再点刷新即可看到记录')
      } else {
        const batch = compareSnapshots(prev, res.snapshot, {
          now: Date.now(),
          durationMs: duration,
          outsideNames: res.outsideNames,
        })
        next = {
          version: 1,
          baseline: res.snapshot,
          baselineAt: batch.at,
          batches: batch.events.length > 0 ? [batch, ...base.batches].slice(0, 30) : base.batches,
        }
        if (batch.events.length > 0) {
          setSelectedBatchId(batch.id)
          setExpandedEventId(null)
          setMessage(`已记录 ${batch.events.length} 条事件`)
        } else {
          setMessage('已检查，没有发现新的变动')
        }
      }
      await saveOrganizeLedger(plugin, next)
      if (mountedRef.current) setLedger(next)
    } catch (err) {
      console.warn('[writing-desk] 整理模式扫描失败', err)
      if (mountedRef.current) setError(err instanceof Error ? err.message : String(err))
    } finally {
      scanningRef.current = false
      if (mountedRef.current) {
        setScanning(false)
        setProgress(null)
      }
    }
  }, [app, plugin, ledger])

  const zoneCounts = useMemo(() => (ledger ? formatZoneCounts(ledger) : { A: 0, B: 0, C: 0, D: 0 }), [ledger])
  const batches: OrganizeBatch[] = ledger?.batches ?? []
  const selectedBatch = useMemo(() => {
    if (!selectedBatchId) return batches[0] ?? null
    return batches.find((b) => b.id === selectedBatchId) ?? batches[0] ?? null
  }, [batches, selectedBatchId])

  const visibleEvents = useMemo(() => {
    if (!selectedBatch) return []
    const kinds = activeTab === 'reorg' ? REORG_KINDS : CONTENT_KINDS
    const tokens = eventQuery.trim().toLowerCase().split(/\s+/).filter(Boolean)
    return selectedBatch.events.filter((e) => {
      if (!kinds.includes(e.kind)) return false
      if (zoneFilter && e.toZone !== zoneFilter && e.fromZone !== zoneFilter) return false
      if (tokens.length > 0) {
        const hay = `${e.title} ${e.note || ''} ${e.from.join(' ')} ${e.to.join(' ')}`.toLowerCase()
        if (!tokens.every((t) => hay.includes(t))) return false
      }
      return true
    })
  }, [activeTab, eventQuery, selectedBatch, zoneFilter])

  const tabCounts = useMemo(() => {
    const events = selectedBatch?.events ?? []
    return {
      reorg: events.filter((e) => REORG_KINDS.includes(e.kind)).length,
      content: events.filter((e) => CONTENT_KINDS.includes(e.kind)).length,
    }
  }, [selectedBatch])

  const latest = batches[0] ?? null
  const hasBaseline = !!ledger?.baseline
  const scanningText = progress && progress.total > 0
    ? `正在扫描 ${progress.done}/${progress.total}`
    : '正在扫描…'

  if (subview === 'collect') {
    return (
      <div className="wb-wd-oc-host" data-surface={surface}>
        <OutlineCollectWorkbench
          app={app}
          plugin={plugin}
          onBack={() => { setSubview('records'); reloadLedger() }}
          onLedgerChanged={reloadLedger}
        />
      </div>
    )
  }

  if (ledger === null) {
    return (
      <div className="wb-wd-org" data-surface={surface}>
        <div className="wb-wd-org-empty">
          <UiIcon name="refresh-cw" size={18} />
          <span>正在读取整理台账…</span>
        </div>
      </div>
    )
  }

  if (surface === 'rail') {
    return (
      <div className="wb-wd-org wb-wd-org--rail" data-surface={surface}>
        <section className="wb-wd-org-rail-card" aria-label="整理快照">
          <div className="wb-wd-org-rail-cardhead">
            <span className="wb-wd-org-rail-cardtitle">
              <UiIcon name="clock" size={14} />
              <span>整理快照</span>
            </span>
            {hasBaseline && latest && <span className="wb-wd-org-rail-badge">已建立</span>}
          </div>
          {hasBaseline ? (
            <>
              <div className="wb-wd-org-rail-counts">
                {ORGANIZE_ROOTS.map((r) => (
                  <span key={r.zone} className="wb-wd-org-rail-count">
                    <b>{r.zone}</b> {zoneCounts[r.zone]}
                  </span>
                ))}
              </div>
              <div className="wb-wd-org-rail-latest">
                {latest ? (
                  <>
                    <span className="wb-wd-org-rail-time">{fmtTime(latest.at)}</span>
                    <span>重组 {latest.counts.reorg} · 内容 {latest.counts.content} · 新增 {latest.counts.add} · 删除 {latest.counts.delete}</span>
                  </>
                ) : (
                  <span>基线已建立，等待第一次整理</span>
                )}
              </div>
            </>
          ) : (
            <p className="wb-wd-org-rail-desc">先给 A/B/C/D 四区拍一张快照，之后每次整理都会对比出重组与内容变动。</p>
          )}
          {scanning && <div className="wb-wd-org-rail-progress">{scanningText}</div>}
          <button type="button" className="wb-wd-btn wb-wd-btn--primary wb-wd-org-rail-submit" onClick={() => void runScan()} disabled={scanning}>
            <UiIcon name="refresh-cw" size={14} className={scanning ? 'wb-wd-org-spin' : undefined} />
            <span>{scanning ? '扫描中…' : hasBaseline ? '立即刷新' : '生成快照'}</span>
          </button>
        </section>

        <section className="wb-wd-org-rail-card" aria-label="大纲收集">
          <div className="wb-wd-org-rail-cardhead">
            <span className="wb-wd-org-rail-cardtitle">
              <UiIcon name="clipboard-list" size={14} />
              <span>大纲收集</span>
            </span>
          </div>
          <p className="wb-wd-org-rail-desc">从 C 区未完成笔记里按大纲挑段落，批量归集到 D 区收集册。</p>
          <button type="button" className="wb-wd-btn wb-wd-org-rail-submit" onClick={() => setSubview('collect')}>
            <UiIcon name="clipboard-list" size={14} />
            <span>打开大纲收集</span>
          </button>
        </section>

        {message && <div className="wb-wd-org-rail-msg">{message}</div>}
        {error && <div className="wb-wd-org-error"><UiIcon name="alert-triangle" size={14} /><span>{error}</span></div>}
      </div>
    )
  }

  return (
    <div className="wb-wd-org" data-surface={surface}>
      <div className="wb-wd-org-bar">
        <div className="wb-wd-org-status">
          {scanning ? (
            <span className="wb-wd-org-scanning">
              <UiIcon name="refresh-cw" size={14} className="wb-wd-org-spin" />
              <span>{scanningText}</span>
            </span>
          ) : hasBaseline ? (
            <span>
              <UiIcon name="clock" size={14} />
              <span>上次快照 · {fmtTime(ledger.baselineAt)}</span>
            </span>
          ) : (
            <span>尚未生成整理快照</span>
          )}
          {message && <span className="wb-wd-org-msg">{message}</span>}
        </div>
        <div className="wb-wd-org-bar-actions">
          <button type="button" className="wb-wd-btn" onClick={() => setSubview('collect')} title="从 C 未完成笔记里按大纲挑段落，批量归集到 D 收集册">
            <UiIcon name="clipboard-list" size={14} />
            <span>大纲收集</span>
          </button>
          {hasBaseline && (
            <button type="button" className="wb-wd-btn" onClick={() => void runScan()} disabled={scanning}>
              <UiIcon name="refresh-cw" size={14} />
              <span>{scanning ? '扫描中…' : '立即刷新'}</span>
            </button>
          )}
        </div>
      </div>

      {scanning && progress && progress.total > 0 && (
        <progress
          className="wb-wd-org-progress"
          max={Math.max(1, progress.total)}
          value={Math.min(progress.done, progress.total)}
          aria-label="整理扫描进度"
          aria-valuemin={0}
          aria-valuemax={progress.total}
          aria-valuenow={progress.done}
        />
      )}

      {error && (
        <div className="wb-wd-org-error">
          <UiIcon name="alert-triangle" size={14} />
          <span>扫描失败：{error}</span>
        </div>
      )}

      {!hasBaseline ? (
        <div className="wb-wd-org-empty-card">
          <div className="wb-wd-org-empty-icon"><UiIcon name="layers" size={22} /></div>
          <div className="wb-wd-org-empty-title">先给 A/B/C/D 四个整理区拍一张快照</div>
          <div className="wb-wd-org-empty-desc">
            快照只记下各区的文件名、正文指纹与字数（不复制内容）；之后每次整理再点「立即刷新」，就能分清哪些只是挪位置、哪些是真正的内容变动。
          </div>
          <button type="button" className="wb-wd-btn wb-wd-btn--primary" onClick={() => void runScan()} disabled={scanning}>
            <UiIcon name="refresh-cw" size={14} />
            <span>{scanning ? '扫描中…' : '生成首次快照'}</span>
          </button>
        </div>
      ) : (
        <>
          <div className="wb-wd-org-pipeline" role="group" aria-label="四个整理区">
            {ORGANIZE_ROOTS.map((r) => (
              <button
                key={r.zone}
                type="button"
                className="wb-wd-org-zone"
                data-active={zoneFilter === r.zone}
                onClick={() => setZoneFilter((z) => (z === r.zone ? null : r.zone))}
                title={zoneFilter === r.zone ? '点击取消筛选' : `只看 ${r.label} 相关记录`}
              >
                <div className="wb-wd-org-zone-top">
                  <span className="wb-wd-org-zone-label">{r.label}</span>
                  <span className="wb-wd-org-zone-count">{zoneCounts[r.zone]}<em>篇</em></span>
                </div>
                <div className="wb-wd-org-zone-hint">{r.hint}</div>
              </button>
            ))}
          </div>

          {latest ? (
            <div className="wb-wd-org-summary">
              <span className="wb-wd-org-summary-label">上次整理以来</span>
              <span className="wb-wd-org-chip" data-tone="reorg">重组 {latest.counts.reorg}</span>
              <span className="wb-wd-org-chip" data-tone="change">内容变动 {latest.counts.content}</span>
              <span className="wb-wd-org-chip" data-tone="change">真正新增 {latest.counts.add}</span>
              <span className="wb-wd-org-chip" data-tone="change">删除 {latest.counts.delete}</span>
              {latest.counts.out > 0 && <span className="wb-wd-org-chip" data-tone="warn">移出 {latest.counts.out}</span>}
              {latest.counts.suspect > 0 && <span className="wb-wd-org-chip" data-tone="warn">疑似 {latest.counts.suspect}</span>}
              {zoneFilter && (
                <button type="button" className="wb-wd-org-filter-clear" onClick={() => setZoneFilter(null)}>
                  <UiIcon name="x" size={12} />
                  <span>只看 {ORGANIZE_ROOTS.find((r) => r.zone === zoneFilter)?.label}</span>
                </button>
              )}
            </div>
          ) : (
            <div className="wb-wd-org-hint">
              <UiIcon name="check-circle-2" size={14} />
              <span>基线已建立。整理完笔记后再点右上角「立即刷新」，这里会出现第一条整理记录。</span>
            </div>
          )}

          {batches.length > 0 && (
            <div className="wb-wd-org-batches" role="group" aria-label="整理批次">
              <span className="wb-wd-org-section-label">整理批次</span>
              <div className="wb-wd-org-batch-list">
                {batches.slice(0, 10).map((b) => (
                  <button
                    key={b.id}
                    type="button"
                    className="wb-wd-org-batch"
                    data-active={selectedBatch?.id === b.id}
                    onClick={() => { setSelectedBatchId(b.id); setExpandedEventId(null) }}
                  >
                    <span className="wb-wd-org-batch-time">{fmtTime(b.at)}</span>
                    <span className="wb-wd-org-batch-count">{b.events.length} 条</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {selectedBatch && (
            <div className="wb-wd-org-section">
              <div className="wb-wd-org-tabs" role="tablist" aria-label="记录分类">
                <button
                  type="button"
                  role="tab"
                  className="wb-wd-org-tab"
                  aria-selected={activeTab === 'reorg'}
                  data-active={activeTab === 'reorg'}
                  onClick={() => setActiveTab('reorg')}
                >
                  <span>重组记录</span>
                  <span className="wb-wd-org-tab-count">{tabCounts.reorg}</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  className="wb-wd-org-tab"
                  aria-selected={activeTab === 'content'}
                  data-active={activeTab === 'content'}
                  onClick={() => setActiveTab('content')}
                >
                  <span>内容变动</span>
                  <span className="wb-wd-org-tab-count">{tabCounts.content}</span>
                </button>
                <span className="wb-wd-org-tab-time">{fmtTime(selectedBatch.at)} 的快照</span>
                <div className="wb-od-search wb-wd-org-evtsearch">
                  <UiIcon name="search" size={13} />
                  <input
                    type="search"
                    value={eventQuery}
                    onChange={(e) => setEventQuery(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Escape') setEventQuery('') }}
                    placeholder="筛选事件…"
                    aria-label="筛选整理事件"
                  />
                </div>
              </div>

              {visibleEvents.length === 0 ? (
                <div className="wb-wd-org-hint">
                  <UiIcon name="check-circle-2" size={14} />
                  <span>
                    {eventQuery.trim()
                      ? `没有匹配「${eventQuery.trim()}」的${activeTab === 'reorg' ? '重组' : '内容变动'}记录`
                      : zoneFilter
                        ? `${ORGANIZE_ROOTS.find((r) => r.zone === zoneFilter)?.label} 在这一批里没有${activeTab === 'reorg' ? '重组' : '内容变动'}记录`
                        : `这一批里没有${activeTab === 'reorg' ? '重组记录' : '内容变动'}`}
                  </span>
                </div>
              ) : (
                <div className="wb-wd-org-events" role="list">
                  {visibleEvents.map((e) => (
                    <EventRow
                      key={e.id}
                      e={e}
                      expanded={expandedEventId === e.id}
                      onToggle={() => setExpandedEventId((cur) => (cur === e.id ? null : e.id))}
                      onOpenNote={onOpenNote}
                    />
                  ))}
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  )
}