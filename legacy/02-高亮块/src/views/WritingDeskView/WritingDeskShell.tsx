import React, { useCallback, useEffect, useRef, useState } from 'react'
import type { IHighlightBlocksPlugin } from '../../views/index'
import { WRITING_DESK_VIEW_TYPE } from '../../views/index'
import { UiIcon } from '../../components/Icons'
import { OrganizeMode } from '../../components/writing-desk/organize/OrganizeMode'
import { WritingDeskView as LegacyWritingDeskView } from './WritingDeskView'

export type WritingDeskMode = 'organize' | 'longform'

interface WritingDeskShellProps {
  app: IHighlightBlocksPlugin['app']
  plugin: IHighlightBlocksPlugin
  isMobile?: boolean
  onNavigate: (filePath: string, lineNumber?: number, blockId?: string) => void
  initialMode?: WritingDeskMode
  onModeChange?: (mode: WritingDeskMode) => void
}

/**
 * 写作台双模式外壳：整理（A/B/C/D 管道重组记录）｜长文写作（旧文章库，下一步升级）。
 * 单视图不新增视图数量；模式按 leaf 记忆，窄容器（<440px）自动进入 rail 精简版。
 */
export function WritingDeskShell({
  app,
  plugin,
  isMobile,
  onNavigate,
  initialMode = 'organize',
  onModeChange,
}: WritingDeskShellProps) {
  const [mode, setMode] = useState<WritingDeskMode>(initialMode)
  const [surface, setSurface] = useState<'main' | 'rail'>('main')
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const el = rootRef.current
    if (!el) return
    const apply = (w: number) => setSurface(w < 460 ? 'rail' : 'main')
    apply(el.clientWidth || el.getBoundingClientRect().width || 0)
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect
      if (rect) apply(rect.width)
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const switchMode = useCallback((next: WritingDeskMode) => {
    setMode(next)
    onModeChange?.(next)
  }, [onModeChange])

  const openInMain = useCallback(() => {
    try {
      const leaf = app.workspace.getLeaf('tab')
      void leaf.setViewState({ type: WRITING_DESK_VIEW_TYPE, active: true })
    } catch (err) {
      console.warn('[writing-desk] 在主区打开写作台失败', err)
    }
  }, [app])

  const openNote = useCallback((path: string, line?: number) => {
    void plugin.openFileAtLine(path, line ?? 1)
  }, [plugin])

  return (
    <div
      ref={rootRef}
      className="wb-wd-shell"
      data-mode={mode}
      data-surface={surface}
    >
      <div className="wb-wd-shell-bar">
        <div className="wb-wd-shell-tabs" role="tablist" aria-label="写作台模式">
          <button
            type="button"
            role="tab"
            className="wb-wd-shell-tab"
            aria-selected={mode === 'organize'}
            data-active={mode === 'organize'}
            onClick={() => switchMode('organize')}
          >
            <UiIcon name="layers" size={14} />
            <span>整理</span>
          </button>
          <button
            type="button"
            role="tab"
            className="wb-wd-shell-tab"
            aria-selected={mode === 'longform'}
            data-active={mode === 'longform'}
            onClick={() => switchMode('longform')}
          >
            <UiIcon name="pen-line" size={14} />
            <span>长文写作</span>
          </button>
        </div>
        {surface === 'rail' && (
          <button
            type="button"
            className="wb-wd-btn wb-wd-btn--icon wb-wd-shell-open"
            onClick={openInMain}
            title="在主区打开写作台"
            aria-label="在主区打开写作台"
          >
            <UiIcon name="maximize" size={14} />
          </button>
        )}
      </div>
      <div className="wb-wd-shell-body">
        {mode === 'organize' ? (
          <OrganizeMode
            app={app}
            plugin={plugin}
            surface={surface}
            onOpenMain={openInMain}
            onOpenNote={openNote}
          />
        ) : (
          <div className="wb-wd-legacy-wrap" data-surface={surface}>
            <LegacyWritingDeskView
              app={app}
              plugin={plugin}
              isMobile={isMobile}
              onNavigate={onNavigate}
            />
          </div>
        )}
      </div>
    </div>
  )
}