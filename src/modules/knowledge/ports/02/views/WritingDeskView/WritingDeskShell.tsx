import React, { useCallback, useEffect, useRef, useState } from 'react'
import type { IHighlightBlocksPlugin } from '../../views/index'
import { WRITING_DESK_VIEW_TYPE } from '../../views/index'
import { UiIcon } from '../../components/Icons'
import { showEmbeddedToolsMenu } from '../../components/ShellHeader'
import { ThemeManagementPanel } from '../../components/ThemeManagementPanel'
import { LongformMode } from '../../components/writing-desk/longform/LongformMode'

interface WritingDeskShellProps {
  app: IHighlightBlocksPlugin['app']
  plugin: IHighlightBlocksPlugin
  isMobile?: boolean
  onNavigate: (filePath: string, lineNumber?: number, blockId?: string) => void
}

/**
 * 写作台外壳（V6.1 起只做长篇创作；原「整理」模式已迁出为独立视图「整理台」organize-desk-view）。
 * 窄容器（<460px）自动进入 rail 精简版；主区可一键在左侧栏打开精简版。
 */
export function WritingDeskShell({
  app,
  plugin,
  isMobile,
}: WritingDeskShellProps) {
  const [surface, setSurface] = useState<'main' | 'rail'>('main')
  const [showThemeManagement, setShowThemeManagement] = useState(false)
  const [guideCollapsed, setGuideCollapsed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('wb:ui:head-collapsed:writing-desk') === '1'
    } catch {
      return false
    }
  })
  const toggleGuideCollapsed = useCallback(() => {
    setGuideCollapsed((prev) => {
      const next = !prev
      try {
        window.localStorage.setItem('wb:ui:head-collapsed:writing-desk', next ? '1' : '0')
      } catch {
        /* 储值不可用不影响交互 */
      }
      return next
    })
  }, [])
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

  const openInMain = useCallback(() => {
    try {
      const ws = app.workspace as any
      const mainRecent = typeof ws.getMostRecentLeaf === 'function' ? ws.getMostRecentLeaf(ws.rootSplit) : null
      let leaf: any = null
      const isDesk = (l: any): boolean => {
        try { return l?.view?.getViewType?.() === WRITING_DESK_VIEW_TYPE } catch { return false }
      }
      if (mainRecent && isDesk(mainRecent)) {
        leaf = mainRecent
      } else {
        // 侧栏处于活动状态时 getLeaf("tab") 会把新页签开回侧栏；先把主区最近页签设为活动再新建
        if (mainRecent && typeof ws.setActiveLeaf === 'function') {
          try { ws.setActiveLeaf(mainRecent, { focus: false }) } catch { /* 旧版本签名差异时忽略 */ }
        }
        leaf = ws.getLeaf('tab')
      }
      if (!leaf) return
      if (!isDesk(leaf)) {
        void Promise.resolve(leaf.setViewState({ type: WRITING_DESK_VIEW_TYPE, active: true })).then(() => {
          try { ws.revealLeaf(leaf) } catch { /* 已销毁 */ }
        }).catch((err: unknown) => {
          console.warn('[writing-desk] 在主区打开写作台失败', err)
        })
      } else {
        try {
          ws.setActiveLeaf(leaf, { focus: true })
          ws.revealLeaf(leaf)
        } catch { /* 已销毁 */ }
      }
    } catch (err) {
      console.warn('[writing-desk] 在主区打开写作台失败', err)
    }
  }, [app])

  const openInRail = useCallback(() => {
    try {
      const leaf = app.workspace.getLeftLeaf(false) ?? app.workspace.getLeftLeaf(true)
      if (!leaf) return
      void leaf.setViewState({ type: WRITING_DESK_VIEW_TYPE, active: true })
      app.workspace.revealLeaf(leaf)
    } catch (err) {
      console.warn('[writing-desk] 在左侧栏打开写作台精简版失败', err)
    }
  }, [app])

  const openNote = useCallback((path: string, line?: number) => {
    void plugin.openFileAtLine(path, line ?? 1)
  }, [plugin])

  return (
    <div
      ref={rootRef}
      className="wb-wd-shell"
      data-mode="longform"
      data-surface={surface}
    >
      <div className="wb-wd-shell-head">
        <div className="wb-wd-shell-title">
          <span className="wb-wd-shell-title-ico" aria-hidden="true">
            <UiIcon name="pen-line" size={15} />
          </span>
          <span className="wb-wd-shell-title-text">写作台</span>
        </div>
        <div className="wb-wd-shell-actions">
          <button
            type="button"
            className="wb-wd-iconbtn"
            onClick={toggleGuideCollapsed}
            title={guideCollapsed ? '展开头部卡片' : '收起头部卡片'}
            aria-label={guideCollapsed ? '展开头部卡片' : '收起头部卡片'}
            aria-expanded={!guideCollapsed}
          >
            <UiIcon name={guideCollapsed ? 'chevron-down' : 'chevron-up'} size={15} />
          </button>
          {surface === 'main' ? (
            <button
              type="button"
              className="wb-wd-iconbtn"
              onClick={openInRail}
              title="在左侧边栏打开精简版（随时可回来）"
              aria-label="在左侧边栏打开精简版"
            >
              <UiIcon name="panel-left" size={15} />
            </button>
          ) : (
            <button
              type="button"
              className="wb-wd-iconbtn"
              onClick={openInMain}
              title="在主区打开写作台"
              aria-label="在主区打开写作台"
            >
              <UiIcon name="maximize" size={15} />
            </button>
          )}
          <button
            type="button"
            className="wb-wd-iconbtn"
            onClick={(e) => showEmbeddedToolsMenu(plugin, e, () => setShowThemeManagement(true))}
            title="更多：主题管理 / 溪流与地层 / 工具"
            aria-label="更多"
          >
            <UiIcon name="more-horizontal" size={16} />
          </button>
        </div>
      </div>
      {!guideCollapsed && (
        <div className="wb-wd-shell-guide" data-mode="longform">
          <UiIcon name="pen-line" size={14} />
          <span>
            写作台：长篇合集与研究型专题写作 —— 起个标题直接开写（自动建专题和第一篇），或选已有专题 → 记「下一步」→ 右侧看字数进度与引用。
          </span>
        </div>
      )}
      <div className="wb-wd-shell-body">
        <LongformMode
          app={app}
          plugin={plugin}
          surface={surface}
          onOpenMain={openInMain}
          onOpenFile={openNote}
        />
      </div>
      {showThemeManagement && (
        <ThemeManagementPanel
          blocks={plugin.blocks || []}
          tagColors={plugin.settings?.tagColors || {}}
          themes={plugin.settings?.themes || []}
          cardStyle={plugin.settings?.cardStyle ?? null}
          isMobile={isMobile}
          onUpdateGlobalSkin={(scope: any, skinId: any) => (plugin as any).updateGlobalSkin?.(scope, skinId)}
          onCreateTheme={(name: string, color: string, templateId?: number) => (plugin as any).createTheme?.(name, color, templateId)}
          onUpdateThemeColor={(name: string, color: string) => (plugin as any).updateThemeColor?.(name, color)}
          onUpdateThemeSkin={(name: string, scope: any, skinId: any) => (plugin as any).updateThemeSkin?.(name, scope, skinId)}
          onRenameTheme={(oldName: string, newName: string) => (plugin as any).renameTheme?.(oldName, newName)}
          onDeleteTheme={(name: string) => (plugin as any).deleteTheme?.(name)}
          onClose={() => setShowThemeManagement(false)}
        />
      )}
    </div>
  )
}