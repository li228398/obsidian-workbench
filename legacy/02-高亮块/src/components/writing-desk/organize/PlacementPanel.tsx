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
  emptyPlacementLog,
  loadPlacementLog,
  savePlacementLog,
  type PlacementLog,
  type PlacementRecord,
} from './placement-store'
import type { ClassificationReference } from './classification'

interface PlacementPanelProps {
  app: App
  plugin: IHighlightBlocksPlugin
  onOpenNote?: (path: string) => void
}

type FilterKey = 'all' | 'ready' | 'existing' | 'new' | 'blocked' | 'conflict'

function isFolderLike(f: any): boolean {
  return !!f && typeof f === 'object' && Array.isArray(f.children)
}

function fmtTime(iso: string): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

async function ensureFolder(app: App, folderPath: string): Promise<void> {
  const clean = String(folderPath || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
  if (!clean) return
  const segs = clean.split('/').filter(Boolean)
  let cur = ''
  for (const seg of segs) {
    cur = cur ? `${cur}/${seg}` : seg
    const existing = app.vault.getAbstractFileByPath(cur)
    if (existing) continue
    try {
      await app.vault.createFolder(cur)
    } catch (err) {
      if (!app.vault.getAbstractFileByPath(cur)) throw err
    }
  }
}

/**
 * 整理台 · D→A 落位：只读预览每条建议归属与编号草案，用户勾选并二次预览确认后才移动。
 * 禁区（待人工判定 / 架空创作 / AI生成文档）、冲突、重名/重号一律拦截；每批落位记日志可撤销。
 */
export function PlacementPanel({ app, plugin, onOpenNote }: PlacementPanelProps) {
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
  const [undoPreview, setUndoPreview] = useState(false)
  const [busy, setBusy] = useState(false)
  const [log, setLog] = useState<PlacementLog>(() => emptyPlacementLog())
  const mounted = useRef(true)

  const rescan = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [r, src] = await Promise.all([
        scanClassificationReference(app),
        scanPlacementSources(app),
      ])
      if (!mounted.current) return
      const built = buildPlacementItems(r, src)
      setRef(r)
      setSources(src)
      setItems(built)
      setSelected((prev) => new Set([...prev].filter((p) => built.some((it) => it.path === p && it.selectable))))
      setPreview(false)
    } catch (err) {
      if (mounted.current) setError(err instanceof Error ? err.message : String(err))
    } finally {
      if (mounted.current) setLoading(false)
    }
  }, [app])

  useEffect(() => {
    mounted.current = true
    void rescan()
    void loadPlacementLog(plugin as any).then((l) => {
      if (mounted.current) setLog(l)
    })
    return () => { mounted.current = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const summary = useMemo(() => summarizePlacement(items), [items])
  const categories = useMemo(() => {
    const map = new Map<string, number>()
    for (const it of items) {
      const key = it.targetRel || '__empty__'
      map.set(key, (map.get(key) ?? 0) + 1)
    }
    return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0], 'zh-CN', { numeric: true }))
  }, [items])
  const activeCat = catFilter === 'all' || catFilter === '__empty__' || categories.some(([k]) => k === catFilter)
    ? catFilter
    : 'all'
  const q = query.trim().toLowerCase()
  const filtered = useMemo(() => {
    return items.filter((it) => {
      if (filter === 'ready' && !it.selectable) return false
      if (filter === 'existing' && it.status !== 'existing') return false
      if (filter === 'new' && it.status !== 'new') return false
      if (filter === 'blocked' && !it.blocked) return false
      if (filter === 'conflict' && !it.conflict) return false
      if (activeCat === '__empty__' && it.targetRel) return false
      if (activeCat !== 'all' && activeCat !== '__empty__' && it.targetRel !== activeCat) return false
      if (q) {
        const hay = `${it.path} ${it.title} ${it.suggested} ${it.targetRel} ${it.rationale}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [activeCat, filter, items, q])

  const selectedMoves = useMemo(() => buildMovePlan(items, selected), [items, selected])
  const allReadySelected = summary.selectable > 0 && selectedMoves.length === summary.selectable
  const latestRecord: PlacementRecord | undefined = log.records[0]

  const toggleSelect = useCallback((path: string) => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return next
    })
    setPreview(false)
  }, [])

  const toggleAllReady = useCallback(() => {
    if (allReadySelected) {
      setSelected(new Set())
    } else {
      setSelected(new Set(items.filter((it) => it.selectable).map((it) => it.path)))
    }
    setPreview(false)
  }, [allReadySelected, items])

  const applyMoves = useCallback(async () => {
    if (busy || selectedMoves.length === 0) return
    setBusy(true)
    setError('')
    setMessage('')
    const moved: { from: string; to: string }[] = []
    const errors: string[] = []
    for (const mv of selectedMoves) {
      try {
        const af = app.vault.getAbstractFileByPath(mv.from)
        if (!af || isFolderLike(af)) {
          errors.push(`${mv.from}：源文件不存在`)
          continue
        }
        if (app.vault.getAbstractFileByPath(mv.to)) {
          errors.push(`${mv.to}：目标位置已存在，跳过`)
          continue
        }
        const dir = mv.to.includes('/') ? mv.to.slice(0, mv.to.lastIndexOf('/')) : ''
        await ensureFolder(app, dir)
        await app.vault.rename(af as any, mv.to)
        moved.push({ from: mv.from, to: mv.to })
      } catch (err) {
        errors.push(`${mv.from}：${err instanceof Error ? err.message : String(err)}`)
      }
    }
    if (moved.length > 0) {
      const rec: PlacementRecord = { id: `pl-${Date.now()}`, at: new Date().toISOString(), moves: moved }
      const nextLog: PlacementLog = { version: 1, records: [rec, ...log.records].slice(0, 20) }
      try {
        await savePlacementLog(plugin as any, nextLog)
        if (mounted.current) setLog(nextLog)
      } catch (err) {
        errors.push(`落位日志保存失败：${err instanceof Error ? err.message : String(err)}`)
      }
    }
    if (mounted.current) {
      setMessage(`已落位 ${moved.length} 篇${errors.length ? `，${errors.length} 条未移动` : ''}`)
      if (errors.length) setError(errors.slice(0, 6).join('；') + (errors.length > 6 ? ` 等 ${errors.length} 条` : ''))
      setPreview(false)
      setSelected(new Set())
    }
    await rescan()
    if (mounted.current) setBusy(false)
  }, [app, busy, log.records, plugin, rescan, selectedMoves])

  const undoLast = useCallback(async () => {
    if (busy || !latestRecord) return
    setBusy(true)
    setError('')
    setMessage('')
    const remaining: { from: string; to: string }[] = []
    const errors: string[] = []
    let undone = 0
    for (const mv of [...latestRecord.moves].reverse()) {
      try {
        if (app.vault.getAbstractFileByPath(mv.from)) {
          errors.push(`${mv.from}：D 区原路径已存在，保留不覆盖`)
          remaining.push(mv)
          continue
        }
        const af = app.vault.getAbstractFileByPath(mv.to)
        if (!af || isFolderLike(af)) {
          errors.push(`${mv.to}：A 区文件不存在，无法撤销`)
          remaining.push(mv)
          continue
        }
        const dir = mv.from.includes('/') ? mv.from.slice(0, mv.from.lastIndexOf('/')) : ''
        await ensureFolder(app, dir)
        await app.vault.rename(af as any, mv.from)
        undone += 1
      } catch (err) {
        errors.push(`${mv.to}：${err instanceof Error ? err.message : String(err)}`)
        remaining.push(mv)
      }
    }
    const records = remaining.length > 0
      ? [{ ...latestRecord, moves: remaining }, ...log.records.slice(1)]
      : log.records.slice(1)
    const nextLog: PlacementLog = { version: 1, records }
    try {
      await savePlacementLog(plugin as any, nextLog)
      if (mounted.current) setLog(nextLog)
    } catch (err) {
      errors.push(`撤销日志保存失败：${err instanceof Error ? err.message : String(err)}`)
    }
    if (mounted.current) {
      setMessage(`已撤销 ${undone} 篇${errors.length ? `，${errors.length} 条未撤销` : ''}`)
      if (errors.length) setError(errors.slice(0, 6).join('；') + (errors.length > 6 ? ` 等 ${errors.length} 条` : ''))
      setUndoPreview(false)
    }
    await rescan()
    if (mounted.current) setBusy(false)
  }, [app, busy, latestRecord, log.records, plugin, rescan])

  const filterDefs: Array<[FilterKey, string, number]> = [
    ['all', '全部', summary.total],
    ['ready', '可落位', summary.selectable],
    ['existing', '已有分类', summary.existing],
    ['new', '建议新建', summary.neu],
    ['blocked', '阻断', summary.blocked],
    ['conflict', '冲突', summary.conflict],
  ]

  return (
    <div className="wb-od-desk" data-surface="main">
      <div className="wb-od-bar">
        <div className="wb-od-bar-status">
          {loading ? (
            <span><UiIcon name="refresh-cw" size={14} className="wb-wd-org-spin" /><span>正在扫描 D 区待审条目…</span></span>
          ) : (
            <span><UiIcon name="layers" size={14} /><span>D 区 {summary.total} 条 · 可落位 {summary.selectable} · 建议新建 {summary.neu} · 冲突 {summary.conflict}</span></span>
          )}
          {message && <span className="wb-wd-org-msg">{message}</span>}
        </div>
        <div className="wb-od-bar-actions">
          {latestRecord && (
            <button type="button" className="wb-wd-btn" onClick={() => setUndoPreview(true)} disabled={busy}>
              <UiIcon name="undo-2" size={14} />
              <span>撤销上次落位（{latestRecord.moves.length}）</span>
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

      {undoPreview && latestRecord && (
        <div className="wb-od-card wb-od-confirm" data-tone="warn">
          <div className="wb-od-confirm-title">
            <UiIcon name="undo-2" size={14} />
            <span>确认撤销 {fmtTime(latestRecord.at)} 的落位？</span>
          </div>
          <div className="wb-od-confirm-desc">将把 {latestRecord.moves.length} 篇文件从 A 区移回 D 区原路径；已存在同名的位置会跳过并说明。</div>
          <div className="wb-od-confirm-actions">
            <button type="button" className="wb-wd-btn" onClick={() => setUndoPreview(false)} disabled={busy}>取消</button>
            <button type="button" className="wb-wd-btn wb-wd-btn--primary" onClick={() => void undoLast()} disabled={busy}>
              {busy ? '撤销中…' : '确认撤销'}
            </button>
          </div>
        </div>
      )}

      {!loading && sources.length === 0 ? (
        <div className="wb-od-card wb-od-panel-empty">
          <UiIcon name="layers" size={20} />
          <div className="wb-od-panel-empty-title">D待审查中转 里没有待落位笔记</div>
          <div className="wb-od-panel-empty-desc">在 D 区放入带「建议归属 / 判定依据 / 审查状态」frontmatter 的笔记后，再点重新扫描。</div>
        </div>
      ) : (
        <>
          <div className="wb-od-card">
            <div className="wb-od-card-head">
              <div className="wb-od-card-title">
                <UiIcon name="filter" size={14} />
                <span>筛选与选择</span>
              </div>
              <div className="wb-od-search">
                <UiIcon name="search" size={13} />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="筛选标题、建议归属或依据…"
                  aria-label="筛选落位条目"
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
                {categories.map(([key, count]) => (
                  <option key={key} value={key}>
                    {key === '__empty__' ? '缺少建议归属' : key}（{count}）
                  </option>
                ))}
              </select>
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
              <button
                type="button"
                className="wb-wd-btn wb-od-selectall"
                onClick={toggleAllReady}
                disabled={summary.selectable === 0 || busy}
              >
                <UiIcon name={allReadySelected ? 'x' : 'check'} size={13} />
                <span>{allReadySelected ? '取消全选' : `全选可落位（${summary.selectable}）`}</span>
              </button>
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
                确认后才写入 A 区：只按草案移动/重命名文件，不改写笔记正文，也不会改动 D 条目的审查状态；标有「新建文件夹」的会把对应分类目录建出来。本次操作会记入撤销日志。
              </div>
              <div className="wb-od-preview-list">
                {selectedMoves.map((mv: PlacementMove) => (
                  <div key={mv.from} className="wb-od-preview-row">
                    <div className="wb-od-preview-from" title={mv.from}><UiIcon name="file-text" size={13} /><span>{mv.from}</span></div>
                    <div className="wb-od-preview-arrow"><UiIcon name="chevron-right" size={13} /></div>
                    <div className="wb-od-preview-to" title={mv.to}><UiIcon name="folder" size={13} /><span>{mv.to}</span></div>
                    {mv.item.createsFolder && <span className="wb-od-tag" data-tone="info">新建文件夹</span>}
                  </div>
                ))}
              </div>
              <div className="wb-od-confirm-actions">
                <button type="button" className="wb-wd-btn" onClick={() => setPreview(false)} disabled={busy}>返回调整</button>
                <button type="button" className="wb-wd-btn wb-wd-btn--primary" onClick={() => void applyMoves()} disabled={busy}>
                  {busy ? '落位中…' : `确认写入 A（${selectedMoves.length}）`}
                </button>
              </div>
            </div>
          )}

          {filtered.length === 0 ? (
            <div className="wb-od-card wb-od-panel-empty">
              <UiIcon name="check-circle-2" size={20} />
              <div className="wb-od-panel-empty-title">{items.length === 0 ? '没有待落位条目' : '当前筛选下没有条目'}</div>
              <div className="wb-od-panel-empty-desc">可以切换上方筛选或清空搜索词。</div>
            </div>
          ) : (
            <div className="wb-od-place-list" role="list">
              {filtered.map((it) => (
                <div
                  key={it.path}
                  className="wb-od-place-item"
                  data-disabled={!it.selectable ? '1' : '0'}
                  data-selected={selected.has(it.path) ? '1' : '0'}
                  role="listitem"
                >
                  <div className="wb-od-place-main">
                    <label className="wb-od-place-check">
                      <input
                        type="checkbox"
                        checked={selected.has(it.path)}
                        disabled={!it.selectable || busy}
                        onChange={() => toggleSelect(it.path)}
                      />
                    </label>
                    <div className="wb-od-place-body">
                      <div className="wb-od-place-titleline">
                        <button
                          type="button"
                          className="wb-od-place-title"
                          title={`打开 ${it.path}`}
                          onClick={() => onOpenNote?.(it.path)}
                        >
                          {it.title || it.basename}
                        </button>
                        <span className="wb-od-tag" data-tone={it.status === 'existing' ? 'ok' : it.status === 'new' ? 'info' : 'muted'}>
                          {it.status === 'existing' ? '已有分类' : it.status === 'new' ? '建议新建' : '缺少归属'}
                        </span>
                        <span className="wb-od-tag" data-tone={it.review === '已审查' || it.review === '已确认' ? 'ok' : 'muted'}>
                          {it.review}
                        </span>
                        {it.createsFolder && <span className="wb-od-tag" data-tone="info">将新建文件夹</span>}
                      </div>
                      <div className="wb-od-place-path" title={it.path}>{it.path}</div>
                      <div className="wb-od-place-line">
                        <span className="wb-od-place-k">建议归属</span>
                        <span>{it.suggested || '未填写'}</span>
                        <UiIcon name="chevron-right" size={12} />
                        <span>{it.targetRel || '—'}</span>
                        <span className="wb-od-place-hint">（{it.resolutionMessage}）</span>
                      </div>
                      {it.draftPath && (
                        <div className="wb-od-place-line">
                          <span className="wb-od-place-k">落位草案</span>
                          <span className="wb-od-place-draft" title={it.draftPath}>{it.draftPath}</span>
                        </div>
                      )}
                      {it.rationale && (
                        <div className="wb-od-place-line wb-od-place-rationale">
                          <span className="wb-od-place-k">判定依据</span>
                          <span>{it.rationale}</span>
                        </div>
                      )}
                      {it.sourceFile && (
                        <div className="wb-od-place-line">
                          <span className="wb-od-place-k">来源文件</span>
                          <span className="wb-od-place-source">{it.sourceFile}</span>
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
              ))}
            </div>
          )}

          {selectedMoves.length > 0 && (
            <div className="wb-od-place-foot">
              <span>已选 {selectedMoves.length} 篇待落位</span>
              <button type="button" className="wb-wd-btn wb-wd-btn--primary" onClick={() => setPreview(true)} disabled={busy}>
                <UiIcon name="layers" size={14} />
                <span>预览落位（{selectedMoves.length}）</span>
              </button>
            </div>
          )}
        </>
      )}
    </div>
  )
}
