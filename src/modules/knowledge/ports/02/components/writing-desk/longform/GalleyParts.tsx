// 豆包工作 · V5.1 Galley 子块：只读正文渲染（每节自管 Component 生命周期）与范围调整面板
import React, { useEffect, useRef } from 'react'
import { Component, MarkdownRenderer, type App } from 'obsidian'
import { UiIcon } from '../../Icons'
import { fmtWordCount } from '../../../../../../../core/util/word-count'
import type { ResolvedChapter } from './types'

export function GalleyMarkdown({ app, text, sourcePath }: { app: App; text: string; sourcePath: string }) {
  const hostRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    const el = hostRef.current
    if (!el) return
    el.replaceChildren()
    if (!text.trim()) return
    const comp = new Component()
    comp.load()
    let cancelled = false
    void MarkdownRenderer.render(app, text, el, sourcePath, comp).catch((err: unknown) => {
      if (cancelled) return
      try {
        el.textContent = '这一节暂时渲染不出来，可点「打开单篇」查看。'
        console.warn('[galley] markdown render failed', err)
      } catch { /* 忽略 */ }
    })
    return () => {
      cancelled = true
      try { comp.unload() } catch { /* 忽略 */ }
      try { el.replaceChildren() } catch { /* 忽略 */ }
    }
  }, [app, text, sourcePath])
  return <div ref={hostRef} className="wb-wd-galley-prose markdown-rendered" />
}

export interface GalleyRangePanelProps {
  chapters: ResolvedChapter[]
  draft: number[]
  onDraftChange: (next: number[]) => void
  onUseSubtree: () => void
  onCancel: () => void
  onApply: () => void
}

export function GalleyRangePanel({ chapters, draft, onDraftChange, onUseSubtree, onCancel, onApply }: GalleyRangePanelProps) {
  return (
    <div className="wb-wd-galley-rangepanel" aria-label="调整连续写范围">
      <div className="wb-wd-galley-rangepanel-head">
        <span>选择要连续排入的章节（按手稿顺序）</span>
        <button type="button" className="wb-wd-btn wb-wd-btn--ghost" onClick={onUseSubtree}>
          <UiIcon name="list" size={13} /><span>当前节及其子节</span>
        </button>
      </div>
      <div className="wb-wd-galley-rangelist">
        {chapters.map((ch, i) => {
          const usable = ch.valid && ch.fileExists
          const checked = draft.includes(i)
          return (
            <label key={`${ch.linkRaw}-${i}`} className="wb-wd-galley-rangeitem" data-depth={ch.depth} data-disabled={!usable}>
              <input
                type="checkbox"
                checked={checked}
                disabled={!usable}
                onChange={(e) => {
                  if (e.target.checked) onDraftChange(Array.from(new Set([...draft, i])).sort((a, b) => a - b))
                  else onDraftChange(draft.filter((x) => x !== i))
                }}
              />
              <span className="wb-wd-galley-rangeitem-title">{ch.displayTitle || '未命名章节'}</span>
              <span className="wb-wd-galley-rangeitem-meta">
                {!ch.valid ? '索引非法' : !ch.fileExists ? '正文缺失' : `${fmtWordCount(ch.words)} 字`}
              </span>
            </label>
          )
        })}
      </div>
      <div className="wb-wd-galley-rangepanel-foot">
        <span className="wb-wd-galley-rangecount">已选 {draft.length} 节 · 上限 20 节 / 约 10 万字</span>
        <button type="button" className="wb-wd-btn wb-wd-btn--ghost" onClick={onCancel}>取消</button>
        <button type="button" className="wb-wd-btn wb-wd-btn--primary" disabled={draft.length === 0} onClick={onApply}>
          <UiIcon name="check-circle-2" size={13} /><span>应用范围</span>
        </button>
      </div>
    </div>
  )
}