import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { UiIcon } from '../../Icons'
import { BatchKeyHints } from '../../BatchKeyHints'
import { fmtWordCount } from '../../../../../../../core/util/word-count'
import type { ReaderItem } from './types'

interface BatchOutlineReaderProps {
  deck: ReaderItem[]
  initialKeptIds: string[]
  onKeep: (item: ReaderItem) => void
  onSkip: (item: ReaderItem) => void
  onOpenSource: (path: string, line: number) => void
  onClose: () => void
  onRequestCommit?: () => void
}

/**
 * 大纲收集的卡片批量翻阅：一张卡看完整一节，Enter 保留、S 跳过、Shift+S 跳过本文档剩余。
 * 翻阅只改父级收集篮，不写仓库文件。
 */
export function BatchOutlineReader({
  deck,
  initialKeptIds,
  onKeep,
  onSkip,
  onOpenSource,
  onClose,
  onRequestCommit,
}: BatchOutlineReaderProps) {
  const [queue, setQueue] = useState<ReaderItem[]>(deck)
  const [idx, setIdx] = useState(0)
  const [phase, setPhase] = useState<'cards' | 'summary'>('cards')
  const [skippedIds, setSkippedIds] = useState<Set<string>>(new Set())
  const [keptIds, setKeptIds] = useState<Set<string>>(new Set(initialKeptIds))

  useEffect(() => {
    setQueue(deck)
    setIdx(0)
    setPhase('cards')
    setSkippedIds(new Set())
    setKeptIds(new Set(initialKeptIds))
  }, [deck, initialKeptIds])

  const current = phase === 'cards' ? queue[idx] : undefined
  const sameDocRemaining = useMemo(() => {
    if (!current) return 0
    return queue.slice(idx).filter((it) => it.sourcePath === current.sourcePath).length
  }, [queue, idx, current])

  const advance = useCallback(() => {
    setIdx((i) => {
      if (i + 1 < queue.length) return i + 1
      setPhase('summary')
      return i
    })
  }, [queue.length])

  const keep = useCallback((item: ReaderItem) => {
    onKeep(item)
    setKeptIds((prev) => { const n = new Set(prev); n.add(item.id); return n })
    setSkippedIds((prev) => { if (!prev.has(item.id)) return prev; const n = new Set(prev); n.delete(item.id); return n })
    advance()
  }, [onKeep, advance])

  const skip = useCallback((item: ReaderItem) => {
    onSkip(item)
    setSkippedIds((prev) => { const n = new Set(prev); n.add(item.id); return n })
    setKeptIds((prev) => { if (!prev.has(item.id)) return prev; const n = new Set(prev); n.delete(item.id); return n })
    advance()
  }, [onSkip, advance])

  const skipRestOfDoc = useCallback(() => {
    if (!current) return
    const path = current.sourcePath
    const remaining = queue.slice(idx).filter((it) => it.sourcePath === path)
    for (const it of remaining) onSkip(it)
    setSkippedIds((prev) => {
      const n = new Set(prev)
      for (const it of remaining) n.add(it.id)
      return n
    })
    setKeptIds((prev) => {
      const n = new Set(prev)
      for (const it of remaining) n.delete(it.id)
      return n
    })
    let next = idx
    while (next < queue.length && queue[next].sourcePath === path) next++
    if (next < queue.length) setIdx(next)
    else setPhase('summary')
  }, [current, queue, idx, onSkip])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return
      if (e.key === 'Escape') { e.preventDefault(); onClose(); return }
      if (phase !== 'cards' || !current) return
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); keep(current); return }
      if (e.key === 'S' && e.shiftKey) { e.preventDefault(); skipRestOfDoc(); return }
      if (e.key === 'ArrowRight' || e.key === 's' || e.key === 'S') { e.preventDefault(); skip(current); return }
      if (e.key === 'ArrowLeft') { e.preventDefault(); setIdx((i) => Math.max(0, i - 1)); return }
      if (e.key === 'o' || e.key === 'O') { e.preventDefault(); onOpenSource(current.sourcePath, current.line) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [phase, current, keep, skip, skipRestOfDoc, onClose, onOpenSource])

  const restartSkipped = useCallback(() => {
    const skipped = deck.filter((it) => skippedIds.has(it.id))
    if (skipped.length === 0) return
    setQueue(skipped)
    setIdx(0)
    setSkippedIds(new Set())
    setPhase('cards')
  }, [deck, skippedIds])

  const progressPct = queue.length > 0 ? Math.round(((idx + (phase === 'summary' ? 1 : 0)) / queue.length) * 100) : 100

  return (
    <div className="wb-wd-oc-reader" role="dialog" aria-modal="true" aria-label="批量翻阅大纲">
      <div className="wb-wd-oc-reader-panel">
        <div className="wb-wd-oc-reader-top">
          <div className="wb-wd-oc-reader-progress">
            {phase === 'cards' ? (
              <>
                <span className="wb-wd-oc-reader-pos">第 {idx + 1} / {queue.length} 张</span>
                <span className="wb-wd-oc-reader-pill">已保留 {keptIds.size}</span>
                <span className="wb-wd-oc-reader-pill" data-tone="muted">跳过 {skippedIds.size}</span>
              </>
            ) : (
              <span className="wb-wd-oc-reader-pos">翻阅完成</span>
            )}
          </div>
          <button type="button" className="wb-wd-btn wb-wd-btn--icon" onClick={onClose} title="退出翻阅（Esc）" aria-label="退出翻阅">
            <UiIcon name="x" size={14} />
          </button>
        </div>
        {phase === 'cards' && <div className="wb-wd-oc-reader-progressbar"><div className="wb-wd-oc-reader-progressfill" style={{ width: `${progressPct}%` }} /></div>}

        {phase === 'cards' && current ? (
          <>
            <div className="wb-wd-oc-reader-card" key={current.id}>
              <div className="wb-wd-oc-reader-crumb">
                <UiIcon name="file-text" size={14} />
                <span>{current.sourceTitle}</span>
                {current.headingPath.length > 0 && <span className="wb-wd-oc-reader-crumb-sep">›</span>}
                {current.headingPath.length > 0 && <span className="wb-wd-oc-reader-crumb-path">{current.headingPath.join(' › ')}</span>}
              </div>
              <h3 className="wb-wd-oc-reader-title">
                <span className="wb-wd-oc-lv" data-level={current.level}>H{current.level}</span>
                <span>{current.title}</span>
              </h3>
              <div className="wb-wd-oc-reader-meta">
                <span>约 {fmtWordCount(current.words)} 字</span>
                <span>·</span>
                <span>{current.rangeMode === 'subtree' ? '含子章节' : '仅本节'}</span>
                {keptIds.has(current.id) && <span className="wb-wd-oc-reader-kept">已在收集篮</span>}
              </div>
              <div className="wb-wd-oc-reader-body">
                {current.body || <span className="wb-wd-oc-reader-empty">（这一节只有标题，没有正文）</span>}
              </div>
            </div>
            <div className="wb-wd-oc-reader-hints">
              <BatchKeyHints
                hints={[
                  { keys: ['Enter', '空格'], label: '保留' },
                  { keys: ['S', '→'], label: '跳过稍后' },
                  { keys: ['Shift+S'], label: '跳过本文档剩余' },
                  { keys: ['←'], label: '上一张' },
                  { keys: ['O'], label: '打开原文' },
                  { keys: ['Esc'], label: '退出' },
                ]}
              />
            </div>
            <div className="wb-wd-oc-reader-actions">
              <button type="button" className="wb-wd-btn" onClick={() => onOpenSource(current.sourcePath, current.line)}>
                <UiIcon name="arrow-up-right" size={14} />
                <span>打开原文</span>
              </button>
              <button type="button" className="wb-wd-btn" onClick={skipRestOfDoc} disabled={sameDocRemaining <= 0} title="本轮跳过本文档所有剩余小节">
                <UiIcon name="chevron-right" size={14} />
                <span>跳过本文档剩余（{sameDocRemaining}）</span>
              </button>
              <span className="wb-wd-oc-reader-spacer" />
              <button type="button" className="wb-wd-btn wb-wd-btn--icon" onClick={() => setIdx((i) => Math.max(0, i - 1))} disabled={idx === 0} title="上一张" aria-label="上一张">
                <UiIcon name="chevron-left" size={14} />
              </button>
              <button type="button" className="wb-wd-btn" onClick={() => skip(current)}>
                <UiIcon name="eye-off" size={14} />
                <span>跳过稍后</span>
              </button>
              <button type="button" className="wb-wd-btn wb-wd-btn--primary" onClick={() => keep(current)}>
                <UiIcon name="check" size={14} />
                <span>保留进收集篮</span>
              </button>
            </div>
          </>
        ) : (
          <div className="wb-wd-oc-reader-summary">
            <div className="wb-wd-oc-reader-summary-icon"><UiIcon name="check-circle-2" size={26} /></div>
            <div className="wb-wd-oc-reader-summary-title">本轮翻阅完成</div>
            <div className="wb-wd-oc-reader-summary-desc">
              共 {queue.length} 段：保留 {keptIds.size} 段，跳过 {skippedIds.size} 段。跳过的段没有删除，下次还可以再翻。
            </div>
            <div className="wb-wd-oc-reader-summary-stats">
              <span className="wb-wd-oc-chip" data-tone="reorg">已保留 {keptIds.size}</span>
              <span className="wb-wd-oc-chip">跳过 {skippedIds.size}</span>
            </div>
            <div className="wb-wd-oc-reader-summary-actions">
              {skippedIds.size > 0 && (
                <button type="button" className="wb-wd-btn" onClick={restartSkipped}>
                  <UiIcon name="refresh-cw" size={14} />
                  <span>回看跳过的 {skippedIds.size} 段</span>
                </button>
              )}
              {onRequestCommit && (
                <button type="button" className="wb-wd-btn wb-wd-btn--primary" onClick={() => { onClose(); onRequestCommit() }}>
                  <UiIcon name="clipboard-list" size={14} />
                  <span>去送入目标文档</span>
                </button>
              )}
              <button type="button" className="wb-wd-btn" onClick={onClose}>
                <span>返回收集</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}