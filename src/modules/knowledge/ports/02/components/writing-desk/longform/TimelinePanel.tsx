// 豆包工作 · V5.2 修订时间线面板：按作品聚合各章版本与里程碑，支持两点对比与按章 / 按日恢复
import React, { useCallback, useEffect, useMemo, useState } from 'react'
import type { App } from 'obsidian'
import type { WritingHistoryBridgeLike } from '../../../types'
import { UiIcon } from '../../Icons'
import { lineDiff } from '../branch/branchModel'
import {
  buildDayRollbackPlan,
  buildTimeline,
  formatDelta,
  type TimelineChapterLite,
  type TimelineNode,
  type TimelineVersionLite,
} from './timeline-model'

export interface TimelinePanelProps {
  app: App
  writingHistory?: WritingHistoryBridgeLike
  chapters: TimelineChapterLite[]
  onClose: () => void
  onRestored: (chapterIndex: number) => void | Promise<void>
}

type DiffOp = { type: 'same' | 'add' | 'del'; text: string }

export function TimelinePanel({ app, writingHistory, chapters, onClose, onRestored }: TimelinePanelProps) {
  const [histories, setHistories] = useState<Record<number, TimelineVersionLite[]>>({})
  const [loading, setLoading] = useState(true)
  const [selected, setSelected] = useState<string[]>([])
  const [compare, setCompare] = useState<{ a: TimelineNode; b: TimelineNode; ops?: DiffOp[]; error?: string; textA?: string; textB?: string } | null>(null)
  const [compareBusy, setCompareBusy] = useState(false)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')

  const loadAll = useCallback(async () => {
    if (!writingHistory) { setHistories({}); setLoading(false); return }
    setLoading(true)
    const next: Record<number, TimelineVersionLite[]> = {}
    await Promise.all(chapters.map(async (ch) => {
      if (!ch.path || !ch.exists) { next[ch.index] = []; return }
      try { next[ch.index] = await writingHistory.listFileHistory(ch.path) } catch { next[ch.index] = [] }
    }))
    setHistories(next)
    setLoading(false)
  }, [chapters, writingHistory])

  useEffect(() => { void loadAll() }, [loadAll])

  const days = useMemo(() => buildTimeline(chapters, histories), [chapters, histories])
  const nodeMap = useMemo(() => {
    const m = new Map<string, TimelineNode>()
    for (const d of days) for (const n of d.nodes) m.set(n.key, n)
    return m
  }, [days])
  const totalVersions = days.reduce((s, d) => s + d.nodes.length, 0)
  const milestones = days.reduce((s, d) => s + d.nodes.filter((n) => n.milestone).length, 0)

  const toggleSelect = (key: string) => {
    setSelected((prev) => prev.includes(key) ? prev.filter((k) => k !== key) : [...prev.slice(-1), key])
    setCompare(null)
    setErr('')
  }

  const runCompare = async () => {
    if (selected.length !== 2) return
    const a = nodeMap.get(selected[0])
    const b = nodeMap.get(selected[1])
    if (!a || !b) return
    setErr('')
    setCompareBusy(true)
    try {
      if (!writingHistory?.getVersionContent) {
        setErr('当前版本历史桥不支持读取版本正文，无法逐行对比；可点「完整历史」查看')
        setCompare({ a, b })
        return
      }
      const [ta, tb] = await Promise.all([
        writingHistory.getVersionContent(a.path, a.ref),
        writingHistory.getVersionContent(b.path, b.ref),
      ])
      if (ta === null || tb === null) {
        setCompare({ a, b, error: '有一侧版本内容已回收或读取失败' })
        return
      }
      if (a.path === b.path) {
        setCompare({ a, b, ops: lineDiff(ta, tb) as DiffOp[] })
      } else {
        setCompare({ a, b, textA: ta, textB: tb })
      }
    } finally {
      setCompareBusy(false)
    }
  }

  const restoreOne = async (node: TimelineNode) => {
    if (!writingHistory?.restoreVersion) { setErr('当前版本历史桥不支持恢复版本'); return }
    const ok = window.confirm(`把「${node.chapterTitle}」恢复到 ${node.timestamp.slice(0, 16).replace('T', ' ')} 这一版？\n恢复前会自动固化当前内容成一条新快照，可再恢复回来。`)
    if (!ok) return
    setBusy(true); setErr(''); setMsg('')
    try {
      const res = await writingHistory.restoreVersion(node.path, node.ref)
      if (!res.ok) { setErr(res.detail || '恢复失败'); return }
      setMsg(`已把「${node.chapterTitle}」恢复到 ${node.time || node.date} 版本（当前版已备份）`)
      await onRestored(node.chapterIndex)
      await loadAll()
    } finally { setBusy(false) }
  }

  const restoreDay = async (date: string) => {
    if (!writingHistory?.restoreVersion) { setErr('当前版本历史桥不支持恢复版本'); return }
    const plan = buildDayRollbackPlan(chapters, histories, date)
    if (plan.length === 0) { setErr('这一天之前还没有任何版本'); return }
    const lines = plan.map((p) => `· ${p.chapterTitle} → ${p.timestamp.slice(0, 16).replace('T', ' ')}`).join('\n')
    const ok = window.confirm(`整作品回退到 ${date} 结束时的状态，共 ${plan.length} 章：\n${lines}\n\n每章恢复前都会自动备份当前版；确定整作品回退？`)
    if (!ok) return
    setBusy(true); setErr(''); setMsg('')
    let done = 0
    try {
      for (const p of plan) {
        const res = await writingHistory.restoreVersion(p.path, p.ref)
        if (!res.ok) { setErr(`第 ${done + 1} 章（${p.chapterTitle}）恢复失败：${res.detail || '未知错误'}`); break }
        done += 1
        await onRestored(p.chapterIndex)
      }
      if (done > 0) setMsg(`已整作品回退 ${done}/${plan.length} 章到 ${date}（各章当前版均已备份）`)
      await loadAll()
    } finally { setBusy(false) }
  }

  const compareLabel = (n: TimelineNode) => `${n.chapterTitle} · ${n.time || n.date}`

  return (
    <div className="wb-wd-lf-overlay" role="dialog" aria-modal="true" aria-label="修订时间线" onClick={(e) => { if (e.target === e.currentTarget && !busy) onClose() }}>
      <div className="wb-wd-lf-modal wb-wd-timeline-modal">
        <div className="wb-wd-lf-modal-head">
          <strong>修订时间线</strong>
          <span className="wb-wd-lf-pane-meta">{days.length} 天 · {totalVersions} 版 · 里程碑 {milestones}</span>
          <button type="button" className="wb-wd-btn wb-wd-btn--icon" onClick={onClose} disabled={busy} aria-label="关闭"><UiIcon name="x" size={14} /></button>
        </div>
        <div className="wb-wd-lf-modal-body wb-wd-timeline-body">
          {!writingHistory ? (
            <div className="wb-wd-lf-stage-empty"><span>版本历史后端尚未就绪。</span></div>
          ) : loading ? (
            <div className="wb-wd-lf-stage-empty"><span>正在聚合各章版本…</span></div>
          ) : days.length === 0 ? (
            <div className="wb-wd-lf-stage-empty"><span>还没有版本记录：先去「修订与交付」对章节记一个里程碑。</span></div>
          ) : (
            <>
              <div className="wb-wd-timeline-toolbar">
                <span>{selected.length === 2 ? '已选两个节点' : `勾选两个节点对比（${selected.length}/2）`}</span>
                <button type="button" className="wb-wd-btn wb-wd-btn--primary" disabled={selected.length !== 2 || compareBusy} onClick={() => void runCompare()}>
                  <UiIcon name="layers" size={13} /><span>{compareBusy ? '对比中…' : '对比所选'}</span>
                </button>
                <button type="button" className="wb-wd-btn wb-wd-btn--ghost" onClick={() => { setSelected([]); setCompare(null) }} disabled={selected.length === 0}>清空选择</button>
              </div>
              {compare && (
                <section className="wb-wd-timeline-compare">
                  <div className="wb-wd-timeline-compare-head">
                    <strong>{compareLabel(compare.a)}</strong>
                    <span>↔</span>
                    <strong>{compareLabel(compare.b)}</strong>
                  </div>
                  {compare.error ? <div className="wb-wd-lf-error"><UiIcon name="alert-triangle" size={14} /><span>{compare.error}</span></div> : compare.ops ? (
                    compare.ops.filter((op) => op.type !== 'same').length === 0 ? <div className="wb-wd-lf-stage-empty"><span>两版内容没有差异。</span></div> : (
                      <div className="wb-wd-timeline-diff">
                        {compare.ops.filter((op) => op.type !== 'same').slice(0, 300).map((op, i) => (
                          <div key={i} data-op={op.type} className="wb-wd-timeline-diff-line">{op.type === 'add' ? '+ ' : '- '}{op.text || ' '}</div>
                        ))}
                      </div>
                    )
                  ) : (
                    <div className="wb-wd-timeline-crossdiff">
                      <div><strong>{compare.a.chapterTitle}（{compare.a.time}）</strong><pre>{compare.textA?.slice(0, 4000)}</pre></div>
                      <div><strong>{compare.b.chapterTitle}（{compare.b.time}）</strong><pre>{compare.textB?.slice(0, 4000)}</pre></div>
                    </div>
                  )}
                </section>
              )}
              <div className="wb-wd-timeline-days">
                {days.map((day) => (
                  <section key={day.date} className="wb-wd-timeline-day">
                    <div className="wb-wd-timeline-dayhead">
                      <strong>{day.date}</strong>
                      <span className="wb-wd-lf-pane-meta">{day.touchChapters} 章动了 · {formatDelta(day.totalDelta)} 字</span>
                      <button type="button" className="wb-wd-btn wb-wd-btn--ghost wb-wd-timeline-daybtn" disabled={busy} onClick={() => void restoreDay(day.date)} title="整作品回退到这一天结束时的状态（每章先自动备份）">
                        <UiIcon name="undo-2" size={12} /><span>整作品回退到这天</span>
                      </button>
                    </div>
                    <ul className="wb-wd-timeline-list">
                      {day.nodes.map((n) => {
                        const picked = selected.includes(n.key)
                        return (
                          <li key={n.key} className="wb-wd-timeline-row" data-picked={picked ? '1' : '0'} data-milestone={n.milestone ? '1' : '0'}>
                            <button type="button" className="wb-wd-timeline-pick" onClick={() => toggleSelect(n.key)} aria-pressed={picked} title="选作对比节点">
                              <UiIcon name={picked ? 'check-circle-2' : 'circle'} size={14} />
                            </button>
                            <div className="wb-wd-timeline-main">
                              <div className="wb-wd-timeline-title">
                                {n.milestone ? <span className="wb-wd-timeline-pin"><UiIcon name="pin" size={11} />{n.message}</span> : <span>{n.chapterTitle}</span>}
                                {n.milestone ? <span className="wb-wd-lf-pane-meta">{n.chapterTitle}</span> : null}
                              </div>
                              <div className="wb-wd-lf-pane-meta">
                                <span>{n.time}</span><span>{n.words} 字</span><span>{formatDelta(n.delta)}</span>
                                {n.versionNo ? <span>#{n.versionNo}</span> : null}
                              </div>
                            </div>
                            <button type="button" className="wb-wd-btn wb-wd-btn--ghost" disabled={busy || !n.hasContent || !writingHistory.restoreVersion} onClick={() => void restoreOne(n)} title={n.hasContent ? '恢复该章这一版（先备份当前）' : '该版本内容已回收，无法恢复'}>
                              <UiIcon name="undo-2" size={12} /><span>恢复此版</span>
                            </button>
                          </li>
                        )
                      })}
                    </ul>
                  </section>
                ))}
              </div>
            </>
          )}
          {msg && <div className="wb-wd-lf-rail-msg">{msg}</div>}
          {err && <div className="wb-wd-lf-error"><UiIcon name="alert-triangle" size={14} /><span>{err}</span></div>}
        </div>
      </div>
    </div>
  )
}