import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { App } from 'obsidian'
import type { IHighlightBlocksPlugin } from '../../../types'
import { UiIcon } from '../../Icons'
import { scanClassificationReference, scanPlacementSources } from './classification-scan'
import {
  buildMovePlan,
  buildPlacementItems,
  summarizePlacement,
  type PlacementItem,
  type PlacementMove,
  type PlacementSource,
} from './placement'
import {
  applyPlacementMoves,
  cleanupBackupKeys,
  undoPlacementRecord,
} from './placement-executor'
import type { OrganizeDeskConfig } from './organize-config'
import {
  collectBackupKeys,
  emptyPlacementLog,
  loadPlacementLog,
  MAX_PLACEMENT_RECORDS,
  savePlacementLog,
  type PlacementLog,
  type PlacementRecord,
} from './placement-store'
import type { ClassificationReference } from './classification'

interface PlacementPanelProps {
  app: App
  plugin: IHighlightBlocksPlugin
  config: OrganizeDeskConfig
  onOpenNote?: (path: string, line?: number) => void
  /** 跳转到「分类参考」并定位某个目标分类（A 根下相对路径） */
  onInspectCategory?: (targetRel: string) => void
  /** 外部预置筛选（如整理台侧边栏「当前文档」对 D 区文档点「筛选落位」） */
  presetQuery?: { q: string; seq: number } | null
}

type FilterKey = 'all' | 'ready' | 'selected' | 'existing' | 'new' | 'blocked' | 'conflict'

const PAGE_SIZE = 60
const PREVIEW_LIMIT = 200

function errText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

function fmtTime(iso: string): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/**
 * 整理台 · D→A 落位：
 *   - 兼容「独立文件」与「合集内条目」两种来源；预览每条目标与草案
 *   - 用户勾选并二次确认后才写入 A：独立文件移动/重命名；合集条目抽取为 A 单文件并从合集移除
 *   - 合集抽取前先把整份原合集写入插件目录快照；撤销时校验未被改动后恢复合集并删除新建的 A 文件
 *   - 禁区、冲突、重名/重号一律拦截；每批记日志
 */
export function PlacementPanel({ app, plugin, config, onOpenNote, onInspectCategory, presetQuery }: PlacementPanelProps) {
  const [ref, setRef] = useState<ClassificationReference | null>(null)
  const [sources, setSources] = useState<PlacementSource[]>([])
  const [items, setItems] = useState<PlacementItem[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<FilterKey>('all')
  const [catFilter, setCatFilter] = useState('all')
  const [selected, setSelected] = useState<Set<string>>(() => new Set())
  const [preview, setPreview] = useState(false)
  const [undoTarget, setUndoTarget] = useState<PlacementRecord | null>(null)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [applyProgress, setApplyProgress] = useState<{ done: number; total: number } | null>(null)
  const [busy, setBusy] = useState(false)
  const [log, setLog] = useState<PlacementLog>(() => emptyPlacementLog())
  const [visibleLimit, setVisibleLimit] = useState(PAGE_SIZE)
  const mounted = useRef(true)
  const searchRef = useRef<HTMLInputElement>(null)

  const rescan = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [r, src] = await Promise.all([
        scanClassificationReference(app, config),
        scanPlacementSources(app, config),
      ])
      if (!mounted.current) return
      const built = buildPlacementItems(r, src, config)
      setRef(r)
      setSources(src)
      setItems(built)
      setSelected((prev) => new Set([...prev].filter((id) => built.some((it) => it.id === id && it.selectable))))
      setPreview(false)
    } catch (err) {
      if (mounted.current) setError(errText(err))
    } finally {
      if (mounted.current) setLoading(false)
    }
  }, [app, config])

  useEffect(() => {
    mounted.current = true
    void rescan()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rescan])

  useEffect(() => {
    void loadPlacementLog(plugin as any).then((l) => {
      if (mounted.current) setLog(l)
    })
    return () => { mounted.current = false }
  }, [plugin])

  useEffect(() => {
    if (!presetQuery?.q) return
    setQuery(presetQuery.q)
    setFilter('all')
    setCatFilter('all')
    setPreview(false)
  }, [presetQuery?.q, presetQuery?.seq])

  useEffect(() => {
    setVisibleLimit(PAGE_SIZE)
  }, [catFilter, config, filter, query])

  useEffect(() => {
    if (filter === 'selected' && selected.size === 0) setFilter('all')
  }, [filter, selected])

  const summary = useMemo(() => summarizePlacement(items), [items])
  const categories = useMemo(() => {
    const map = new Map<string, number>()
    for (const it of items) {
      const key = it.targetRel || '__empty__'
      map.set(key, (map.get(key) ?? 0) + 1)
    }
    return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0], 'zh-CN', { numeric: true }))
  }, [items])
  const categoryGroups = useMemo(() => {
    const withSlash = new Map<string, Array<[string, number]>>()
    const flat: Array<[string, number]> = []
    for (const entry of categories) {
      const key = entry[0]
      if (key === '__empty__' || !key.includes('/')) {
        flat.push(entry)
        continue
      }
      const top = key.split('/')[0]
      const arr = withSlash.get(top) || []
      arr.push(entry)
      withSlash.set(top, arr)
    }
    return { groups: Array.from(withSlash.entries()), flat }
  }, [categories])
  const hasActiveCat = catFilter === 'all' || catFilter === '__empty__' || categories.some(([k]) => k === catFilter)
  const activeCat = hasActiveCat ? catFilter : 'all'
  const queryTokens = useMemo(() => query.trim().toLowerCase().split(/\s+/).filter(Boolean), [query])
  const filtered = useMemo(() => {
    return items.filter((it) => {
      if (filter === 'ready' && !it.selectable) return false
      if (filter === 'selected' && !selected.has(it.id)) return false
      if (filter === 'existing' && it.status !== 'existing') return false
      if (filter === 'new' && (it.status !== 'new' || it.blocked)) return false
      if (filter === 'blocked' && !it.blocked) return false
      if (filter === 'conflict' && !it.conflict) return false
      if (activeCat === '__empty__' && it.targetRel) return false
      if (activeCat !== 'all' && activeCat !== '__empty__' && it.targetRel !== activeCat) return false
      if (queryTokens.length > 0) {
        const hay = `${it.id} ${it.path} ${it.originalFile || ''} ${it.title} ${it.originalTitle || ''} ${it.suggested} ${it.targetRel} ${it.rationale} ${it.sourceFile}`.toLowerCase()
        if (!queryTokens.every((t) => hay.includes(t))) return false
      }
      return true
    })
  }, [activeCat, filter, items, queryTokens, selected])
  const visibleItems = useMemo(() => filtered.slice(0, visibleLimit), [filtered, visibleLimit])
  const filteredReady = useMemo(() => filtered.filter((it) => it.selectable), [filtered])
  const filteredReadyCount = filteredReady.length

  const selectedMoves = useMemo(() => buildMovePlan(items, selected), [items, selected])
  const allFilteredSelected = filteredReadyCount > 0 && filteredReady.every((it) => selected.has(it.id))
  const latestRecord: PlacementRecord | undefined = log.records[0]
  const selectedCollectionMoves = useMemo(
    () => selectedMoves.filter((m) => m.kind === 'collection').length,
    [selectedMoves],
  )
  const previewData = useMemo(() => {
    const slice = selectedMoves.slice(0, PREVIEW_LIMIT)
    const groups = new Map<string, PlacementMove[]>()
    for (const mv of slice) {
      const key = mv.item.targetRel || '未分类'
      const arr = groups.get(key) || []
      arr.push(mv)
      groups.set(key, arr)
    }
    return {
      col: selectedMoves.filter((m) => m.kind === 'collection').length,
      file: selectedMoves.filter((m) => m.kind !== 'collection').length,
      newFolders: new Set(
        selectedMoves
          .filter((m) => m.item.createsFolder && m.item.targetRel)
          .map((m) => m.item.targetRel),
      ).size,
      destinations: new Set(selectedMoves.map((m) => m.item.targetRel).filter(Boolean)).size,
      groups: Array.from(groups.entries()).map(([rel, moves]) => ({ rel, moves })),
    }
  }, [selectedMoves])

  const toggleSelect = useCallback((id: string) => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
    setPreview(false)
  }, [])

  const toggleFilteredReady = useCallback(() => {
    const ids = filteredReady.map((it) => it.id)
    if (ids.length === 0) return
    setSelected((prev) => {
      const next = new Set(prev)
      const allHave = ids.every((id) => next.has(id))
      if (allHave) ids.forEach((id) => next.delete(id))
      else ids.forEach((id) => next.add(id))
      return next
    })
    setPreview(false)
  }, [filteredReady])

  const clearSelected = useCallback(() => {
    setSelected(new Set())
    setPreview(false)
    if (filter === 'selected') setFilter('all')
  }, [filter])

  const onCardClick = useCallback((ev: React.MouseEvent<HTMLDivElement>, it: PlacementItem) => {
    if (!it.selectable || busy) return
    const target = ev.target as HTMLElement | null
    if (target?.closest('button,a,input,select,textarea,label')) return
    try {
      const sel = window.getSelection?.()
      if (sel && !sel.isCollapsed && sel.toString().trim()) return
    } catch { /* 无选区 API 时忽略 */ }
    toggleSelect(it.id)
  }, [busy, toggleSelect])

  const applyMoves = useCallback(async () => {
    if (busy || selectedMoves.length === 0) return
    setBusy(true)
    setError('')
    setMessage('')
    setApplyProgress({ done: 0, total: selectedMoves.length })
    const errors: string[] = []
    let result: Awaited<ReturnType<typeof applyPlacementMoves>>
    try {
      result = await applyPlacementMoves(app, plugin, config, selectedMoves, {
        onProgress: (done, total) => {
          if (mounted.current) setApplyProgress({ done, total })
        },
      })
    } catch (err) {
      result = { record: null, errors: [errText(err)] }
    }
    errors.push(...result.errors)
    const rec = result.record
    if (rec) {
      const combined = [rec, ...log.records]
      const kept = combined.slice(0, MAX_PLACEMENT_RECORDS)
      const dropped = combined.slice(MAX_PLACEMENT_RECORDS)
      const nextLog: PlacementLog = { version: 2, records: kept }
      try {
        await savePlacementLog(plugin as any, nextLog)
        if (mounted.current) setLog(nextLog)
        const droppedKeys: string[] = []
        for (const old of dropped) droppedKeys.push(...collectBackupKeys(old))
        if (droppedKeys.length > 0) await cleanupBackupKeys(app, droppedKeys)
      } catch (err) {
        errors.push(`落位日志保存失败：${errText(err)}`)
      }
    }
    if (mounted.current) {
      const moved = rec?.moves || []
      const colCount = moved.filter((m) => m.kind === 'collection').length
      const fileCount = moved.length - colCount
      const parts: string[] = []
      if (colCount > 0) parts.push(`合集抽取 ${colCount} 条`)
      if (fileCount > 0) parts.push(`独立文件 ${fileCount} 篇`)
      setMessage(`已落位 ${moved.length} 篇${parts.length ? `（${parts.join(' · ')}）` : ''}${errors.length ? `，${errors.length} 条未完成` : ''}`)
      if (errors.length) setError(errors.slice(0, 6).join('；') + (errors.length > 6 ? ` 等 ${errors.length} 条` : ''))
      setPreview(false)
      setSelected(new Set())
      setFilter((f) => (f === 'selected' ? 'all' : f))
      setApplyProgress(null)
    }
    await rescan()
    if (mounted.current) {
      setBusy(false)
      setApplyProgress(null)
    }
  }, [app, busy, config, log.records, plugin, rescan, selectedMoves])

  const undoRecord = useCallback(async (rec: PlacementRecord) => {
    if (busy) return
    setBusy(true)
    setError('')
    setMessage('')
    let result: Awaited<ReturnType<typeof undoPlacementRecord>>
    try {
      result = await undoPlacementRecord(app, rec)
    } catch (err) {
      result = { undone: 0, remainingRecord: rec, errors: [errText(err)] }
    }
    const errors = [...result.errors]
    const remaining = result.remainingRecord && result.remainingRecord.moves.length !== rec.moves.length
      ? result.remainingRecord
      : (result.remainingRecord && result.undone > 0 ? result.remainingRecord : (result.undone > 0 ? null : rec))
    const records = log.records.flatMap((r) => {
      if (r.id !== rec.id) return [r]
      return remaining ? [remaining] : []
    })
    const nextLog: PlacementLog = { version: 2, records }
    try {
      await savePlacementLog(plugin as any, nextLog)
      if (mounted.current) setLog(nextLog)
    } catch (err) {
      errors.push(`撤销日志保存失败：${errText(err)}`)
    }
    if (mounted.current) {
      setMessage(`已撤销 ${result.undone} 篇${errors.length ? `，${errors.length} 条未撤销` : ''}`)
      if (errors.length) setError(errors.slice(0, 6).join('；') + (errors.length > 6 ? ` 等 ${errors.length} 条` : ''))
      setUndoTarget(null)
      if (records.length === 0) setHistoryOpen(false)
    }
    await rescan()
    if (mounted.current) setBusy(false)
  }, [app, busy, log.records, plugin, rescan])

  const filterDefs: Array<[FilterKey, string, number]> = [
    ['all', '全部', summary.total],
    ['ready', '可落位', summary.selectable],
    ['existing', '已有分类', summary.existing],
    ['new', '建议新建', summary.newSelectable],
    ['blocked', '阻断', summary.blocked],
    ['conflict', '冲突', summary.conflict],
  ]
  if (selectedMoves.length > 0) filterDefs.splice(2, 0, ['selected', '已选', selectedMoves.length])
  const emptyCount = categories.find(([k]) => k === '__empty__')?.[1] ?? 0

  const onPanelKeyDown = (ev: React.KeyboardEvent<HTMLDivElement>) => {
    if (ev.key !== '/' || ev.metaKey || ev.ctrlKey || ev.altKey) return
    const t = ev.target as HTMLElement | null
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return
    ev.preventDefault()
    searchRef.current?.focus()
  }

  return (
    <div className="wb-od-desk" data-surface="main" onKeyDown={onPanelKeyDown}>
      <div className="wb-od-bar">
        <div className="wb-od-bar-status">
          {loading ? (
            <span><UiIcon name="refresh-cw" size={14} className="wb-wd-org-spin" /><span>正在扫描 D 区待审条目…</span></span>
          ) : (
            <span>
              <UiIcon name="layers" size={14} />
              <span>
                D 区 {summary.total} 条（合集 {summary.collectionEntries} · 独立 {summary.fileEntries}）· 可落位 {summary.selectable} · 建议新建 {summary.newSelectable} · 阻断 {summary.blocked} · 冲突 {summary.conflict}
              </span>
            </span>
          )}
          {message && <span className="wb-wd-org-msg">{message}</span>}
        </div>
        <div className="wb-od-bar-actions">
          {log.records.length > 0 && (
            <button
              type="button"
              className="wb-wd-btn"
              onClick={() => setHistoryOpen((v) => !v)}
              aria-expanded={historyOpen}
              disabled={busy}
            >
              <UiIcon name="history" size={14} />
              <span>落位记录（{log.records.length}）</span>
            </button>
          )}
          <button type="button" className="wb-wd-btn" onClick={() => void rescan()} disabled={loading || busy}>
            <UiIcon name="refresh-cw" size={14} className={loading ? 'wb-wd-org-spin' : undefined} />
            <span>{loading ? '扫描中…' : '重新扫描'}</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="wb-wd-org-error">
          <UiIcon name="alert-triangle" size={14} />
          <span>{error}</span>
        </div>
      )}

      {historyOpen && log.records.length > 0 && (
        <div className="wb-od-card wb-od-history">
          <div className="wb-od-card-head">
            <div className="wb-od-card-title">
              <UiIcon name="history" size={14} />
              <span>最近落位</span>
              <span className="wb-od-card-count">保留最近 {MAX_PLACEMENT_RECORDS} 批 · 可逐批撤销</span>
            </div>
          </div>
          <div className="wb-od-history-list">
            {log.records.map((rec) => {
              const col = rec.moves.filter((m) => m.kind === 'collection').length
              const file = rec.moves.length - col
              const isLatest = rec.id === latestRecord?.id
              return (
                <div key={rec.id} className="wb-od-history-row" data-latest={isLatest ? '1' : '0'}>
                  <div className="wb-od-history-info">
                    <span className="wb-od-history-time">{fmtTime(rec.at)}{isLatest ? ' · 最近' : ''}</span>
                    <span className="wb-od-history-meta">
                      合集抽取 {col} · 独立文件 {file}{rec.backups && rec.backups.length > 0 ? ` · 快照 ${rec.backups.length}` : ''}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="wb-wd-btn"
                    onClick={() => setUndoTarget(rec)}
                    disabled={busy}
                  >
                    <UiIcon name="undo-2" size={13} />
                    <span>撤销</span>
                  </button>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {undoTarget && (
        <div className="wb-od-card wb-od-confirm" data-tone="warn">
          <div className="wb-od-confirm-title">
            <UiIcon name="undo-2" size={14} />
            <span>确认撤销 {fmtTime(undoTarget.at)} 的落位（{undoTarget.moves.length} 篇）？</span>
          </div>
          <div className="wb-od-confirm-desc">
            将删除这次新建的 A 文件，并按落位前快照恢复被抽取的原合集；独立文件移回 D 区原路径。落位后被编辑过的合集或 A 文件会跳过并说明，不会覆盖。
          </div>
          <div className="wb-od-confirm-actions">
            <button type="button" className="wb-wd-btn" onClick={() => setUndoTarget(null)} disabled={busy}>取消</button>
            <button type="button" className="wb-wd-btn wb-wd-btn--primary" onClick={() => void undoRecord(undoTarget)} disabled={busy}>
              {busy ? '撤销中…' : '确认撤销'}
            </button>
          </div>
        </div>
      )}

      {!loading && sources.length === 0 ? (
        <div className="wb-od-card wb-od-panel-empty">
          <UiIcon name="layers" size={20} />
          <div className="wb-od-panel-empty-title">{config.dRoot} 里没有待落位条目</div>
          <div className="wb-od-panel-empty-desc">
            在 D 区放入带「建议归属 / 判定依据 / 审查状态」的笔记或合集（## {config.collectionMarker}：分段）后，再点重新扫描；也可以到「规则」里调整 D 区根目录。
          </div>
        </div>
      ) : (
        <>
          <div className="wb-od-card">
            <div className="wb-od-card-head">
              <div className="wb-od-card-title">
                <UiIcon name="filter" size={14} />
                <span>筛选与选择</span>
                <span className="wb-od-card-count">
                  {selectedMoves.length > 0 ? `已选 ${selectedMoves.length} / 可落位 ${summary.selectable}` : `可落位 ${summary.selectable}`}
                </span>
              </div>
              <div className="wb-od-search">
                <UiIcon name="search" size={13} />
                <input
                  ref={searchRef}
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Escape') setQuery('') }}
                  placeholder="搜标题 / 原文件 / 分类 / 依据（空格多词）"
                  aria-label="筛选落位条目"
                  title="按 / 聚焦搜索；多个词用空格分隔"
                />
              </div>
            </div>
            <div className="wb-od-catrow">
              <label className="wb-od-catlabel" htmlFor="wb-od-place-cat">A 分类</label>
              <select
                id="wb-od-place-cat"
                className="wb-od-catselect"
                value={activeCat}
                onChange={(e) => setCatFilter(e.target.value)}
              >
                <option value="all">全部分类（{items.length}）</option>
                {categoryGroups.groups.map(([top, entries]) => (
                  <optgroup key={top} label={top}>
                    {entries.map(([key, count]) => (
                      <option key={key} value={key}>{key}（{count}）</option>
                    ))}
                  </optgroup>
                ))}
                {categoryGroups.flat.filter(([k]) => k !== '__empty__').map(([key, count]) => (
                  <option key={key} value={key}>{key}（{count}）</option>
                ))}
                {emptyCount > 0 && <option value="__empty__">缺少建议归属（{emptyCount}）</option>}
                {!hasActiveCat && catFilter !== 'all' && <option value={catFilter}>{catFilter}（0）</option>}
              </select>
              {activeCat !== 'all' && activeCat !== '__empty__' && onInspectCategory && (
                <button
                  type="button"
                  className="wb-wd-btn wb-od-catlink"
                  onClick={() => onInspectCategory(activeCat)}
                  title="在分类参考中查看这个 A 分类的现有结构"
                >
                  <UiIcon name="folder-open" size={14} />
                  <span>看分类树</span>
                </button>
              )}
            </div>
            <div className="wb-od-fchips" role="group" aria-label="落位筛选">
              {filterDefs.map(([key, label, count]) => (
                <button
                  key={key}
                  type="button"
                  className="wb-od-fchip"
                  data-on={filter === key ? '1' : '0'}
                  onClick={() => setFilter(key)}
                >
                  <span>{label}</span>
                  <span className="wb-od-fchip-n">{count}</span>
                </button>
              ))}
              <div className="wb-od-selbtns">
                <button
                  type="button"
                  className="wb-wd-btn"
                  onClick={toggleFilteredReady}
                  disabled={filteredReadyCount === 0 || busy}
                  title="按当前筛选与搜索条件全选（或取消）可落位条目；不会选中阻断 / 冲突项"
                >
                  <UiIcon name={allFilteredSelected ? 'x' : 'check-square'} size={13} />
                  <span>{allFilteredSelected ? `取消当前结果（${filteredReadyCount}）` : `全选当前结果（${filteredReadyCount}）`}</span>
                </button>
                {selectedMoves.length > 0 && (
                  <button type="button" className="wb-wd-btn" onClick={clearSelected} disabled={busy}>
                    <UiIcon name="x" size={13} />
                    <span>清空已选</span>
                  </button>
                )}
              </div>
            </div>
          </div>

          {preview && selectedMoves.length > 0 && (
            <div className="wb-od-card wb-od-preview">
              <div className="wb-od-card-head">
                <div className="wb-od-card-title">
                  <UiIcon name="alert-triangle" size={14} />
                  <span>落位预览（{selectedMoves.length} 篇）</span>
                </div>
              </div>
              <div className="wb-od-preview-desc">
                {selectedCollectionMoves > 0
                  ? `确认后才写入 A 区：独立文件按草案移动/重命名；合集条目会从原合集抽取为 A 单文件并从合集移除（原合集先写快照备份，可撤销）。不改写条目正文；标有「新建文件夹」的会先把分类目录建出来。`
                  : '确认后才写入 A 区：只按草案移动/重命名文件，不改写笔记正文，也不会改动 D 条目的审查状态；标有「新建文件夹」的会把对应分类目录建出来。本次操作会记入撤销日志。'}
              </div>
              <div className="wb-od-preview-summary">
                <span className="wb-od-tag" data-tone="info">共 {selectedMoves.length} 篇</span>
                {previewData.newFolders > 0 && <span className="wb-od-tag" data-tone="info">新建文件夹 {previewData.newFolders} 个</span>}
                {previewData.destinations > 0 && <span className="wb-od-tag" data-tone="muted">{previewData.destinations} 个目标分类</span>}
                {previewData.col > 0 && <span className="wb-od-tag" data-tone="muted">合集抽取 {previewData.col}</span>}
                {previewData.file > 0 && <span className="wb-od-tag" data-tone="muted">独立移动 {previewData.file}</span>}
              </div>
              {applyProgress && (
                <div className="wb-od-progress-wrap">
                  <div className="wb-od-progress-text">正在落位 {applyProgress.done} / {applyProgress.total}…</div>
                  <progress className="wb-od-progress" max={Math.max(1, applyProgress.total)} value={applyProgress.done} aria-label="落位进度" />
                </div>
              )}
              <div className="wb-od-preview-list">
                {previewData.groups.map((g) => (
                  <div key={g.rel} className="wb-od-preview-group">
                    <div className="wb-od-preview-grouphead">
                      <UiIcon name="folder-open" size={13} />
                      <span>{g.rel}</span>
                      <span className="wb-od-preview-groupn">{g.moves.length}</span>
                    </div>
                    {g.moves.map((mv: PlacementMove) => (
                      <div key={mv.id} className="wb-od-preview-row">
                        <div className="wb-od-preview-from" title={mv.from}>
                          <UiIcon name={mv.kind === 'collection' ? 'layers' : 'file-text'} size={13} />
                          <span>
                            {mv.item.title || mv.item.basename}
                            {mv.kind === 'collection' && mv.entryIndex ? ` · 合集第 ${mv.entryIndex} 条` : ''}
                          </span>
                        </div>
                        <div className="wb-od-preview-arrow"><UiIcon name="chevron-right" size={13} /></div>
                        <div className="wb-od-preview-to" title={mv.to}>
                          <UiIcon name="file-text" size={13} />
                          <span>{mv.to.split('/').pop()}</span>
                        </div>
                        {mv.item.createsFolder && <span className="wb-od-tag" data-tone="info">新建文件夹</span>}
                        {mv.kind === 'collection' && <span className="wb-od-tag" data-tone="muted">抽取</span>}
                      </div>
                    ))}
                  </div>
                ))}
                {selectedMoves.length > PREVIEW_LIMIT && (
                  <div className="wb-od-cls-hint">预览按目标分类仅展示前 {PREVIEW_LIMIT} 条，确认时会执行全部 {selectedMoves.length} 条。</div>
                )}
              </div>
              <div className="wb-od-confirm-actions">
                <button type="button" className="wb-wd-btn" onClick={() => setPreview(false)} disabled={busy}>返回调整</button>
                <button type="button" className="wb-wd-btn wb-wd-btn--primary" onClick={() => void applyMoves()} disabled={busy}>
                  {busy
                    ? `落位中${applyProgress ? ` ${applyProgress.done}/${applyProgress.total}` : ''}…`
                    : `确认写入 A（${selectedMoves.length}）`}
                </button>
              </div>
            </div>
          )}

          {filtered.length === 0 ? (
            <div className="wb-od-card wb-od-panel-empty">
              <UiIcon name="check-circle-2" size={20} />
              <div className="wb-od-panel-empty-title">{items.length === 0 ? '没有待落位条目' : '当前筛选下没有条目'}</div>
              <div className="wb-od-panel-empty-desc">
                {filter === 'selected'
                  ? '当前还没有已选条目，可以切回「全部」或其它筛选重新选择。'
                  : '可以切换上方筛选、清空搜索词，或在「规则」中调整 A/D 根目录与合集标记。'}
              </div>
            </div>
          ) : (
            <>
              <div className="wb-od-place-list" role="list">
                {visibleItems.map((it) => {
                  const draftFile = it.draftPath ? (it.draftPath.split('/').pop() || it.draftPath) : ''
                  const showHint = !!it.draftPath && (
                    it.status === 'new'
                    || it.resolutionMessage.includes('按名称匹配')
                    || it.resolutionMessage.includes('无法唯一')
                    || it.resolutionMessage.includes('续号')
                  )
                  return (
                    <div
                      key={it.id}
                      className="wb-od-place-item"
                      data-disabled={!it.selectable ? '1' : '0'}
                      data-selectable={it.selectable ? '1' : '0'}
                      data-selected={selected.has(it.id) ? '1' : '0'}
                      data-source={it.sourceKind}
                      role="listitem"
                      onClick={(ev) => onCardClick(ev, it)}
                    >
                      <div className="wb-od-place-main">
                        <label className="wb-od-place-check">
                          <input
                            type="checkbox"
                            checked={selected.has(it.id)}
                            disabled={!it.selectable || busy}
                            onChange={() => toggleSelect(it.id)}
                            aria-label={`选择 ${it.title}`}
                          />
                        </label>
                        <div className="wb-od-place-body">
                          <div className="wb-od-place-titleline">
                            <button
                              type="button"
                              className="wb-od-place-title"
                              title={`打开 ${it.path}${it.line ? ` 第 ${it.line} 行` : ''}`}
                              onClick={() => onOpenNote?.(it.path, it.line ?? 1)}
                            >
                              {it.title || it.basename}
                            </button>
                            <span className="wb-od-tag" data-tone={it.status === 'existing' ? 'ok' : it.status === 'new' ? 'info' : 'muted'}>
                              {it.status === 'existing' ? '已有分类' : it.status === 'new' ? '建议新建' : '缺少归属'}
                            </span>
                            {it.review && (
                              <span className="wb-od-tag" data-tone={it.review === '已审查' || it.review === '已确认' ? 'ok' : 'muted'}>
                                {it.review}
                              </span>
                            )}
                            {it.sourceKind === 'collection' && (
                              <span
                                className="wb-od-tag"
                                data-tone="info"
                                title={`${it.originalFile ? `原文件：${it.originalFile}；` : ''}${it.sourceFile ? `来源：${it.sourceFile}` : ''}`}
                              >
                                合集 · 第 {it.entryIndex} 条
                              </span>
                            )}
                            {it.createsFolder && <span className="wb-od-tag" data-tone="info">将新建文件夹</span>}
                          </div>
                          <div className="wb-od-place-path" title={it.path}>
                            {it.path}
                            {it.sourceKind === 'collection' && it.entryIndex ? ` · 第 ${it.entryIndex} 条` : ''}
                            {it.originalFile ? ` · 原文件 ${it.originalFile}` : ''}
                          </div>
                          {it.draftPath ? (
                            <div className="wb-od-place-line wb-od-place-draftline" title={it.draftPath}>
                              <span className="wb-od-place-k">落位</span>
                              {it.targetRel && (
                                <>
                                  <span className="wb-od-place-draftpath">{it.targetRel}</span>
                                  <UiIcon name="chevron-right" size={12} />
                                </>
                              )}
                              <span className="wb-od-place-draftfile">{draftFile}</span>
                              {showHint && <span className="wb-od-place-hint">（{it.resolutionMessage}）</span>}
                            </div>
                          ) : null}
                          {it.rationale && (
                            <div className="wb-od-place-line wb-od-place-rationale">
                              <span className="wb-od-place-k">判定依据</span>
                              <span>{it.rationale}</span>
                            </div>
                          )}
                          {it.blocked && (
                            <div className="wb-od-place-warn" data-tone="warn">
                              <UiIcon name="alert-triangle" size={13} /><span>阻断：{it.blockedReason}</span>
                            </div>
                          )}
                          {it.conflict && (
                            <div className="wb-od-place-warn" data-tone="danger">
                              <UiIcon name="alert-triangle" size={13} /><span>冲突：{it.conflict}</span>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  )
                })}
              </div>
              {filtered.length > visibleItems.length && (
                <div className="wb-od-place-more">
                  <button
                    type="button"
                    className="wb-wd-btn"
                    onClick={() => setVisibleLimit((v) => v + PAGE_SIZE)}
                  >
                    <UiIcon name="chevron-down" size={14} />
                    <span>显示更多（剩余 {filtered.length - visibleItems.length} 条）</span>
                  </button>
                </div>
              )}
            </>
          )}

          {selectedMoves.length > 0 && (
            <div className="wb-od-place-foot">
              <span>已选 {selectedMoves.length} 篇待落位{selectedCollectionMoves > 0 ? `（合集抽取 ${selectedCollectionMoves}）` : ''}</span>
              <div className="wb-od-place-footbtns">
                <button type="button" className="wb-wd-btn" onClick={clearSelected} disabled={busy}>
                  <UiIcon name="x" size={13} />
                  <span>清空</span>
                </button>
                <button type="button" className="wb-wd-btn wb-wd-btn--primary" onClick={() => setPreview(true)} disabled={busy}>
                  <UiIcon name="layers" size={14} />
                  <span>预览落位（{selectedMoves.length}）</span>
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  )
}
