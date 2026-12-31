import React, { useCallback, useEffect, useRef, useState } from 'react'
import type { IHighlightBlocksPlugin } from '../../views/index'
import { ORGANIZE_DESK_VIEW_TYPE } from '../../views/index'
import { UiIcon } from '../../components/Icons'
import { showEmbeddedToolsMenu } from '../../components/ShellHeader'
import { ThemeManagementPanel } from '../../components/ThemeManagementPanel'
import { OrganizeMode } from '../../components/writing-desk/organize/OrganizeMode'
import { InboxPanel } from './InboxPanel'
import { RecentBlocksPanel } from './RecentBlocksPanel'

interface OrganizeDeskShellProps {
  app: IHighlightBlocksPlugin['app']
  plugin: IHighlightBlocksPlugin
  isMobile?: boolean
  onNavigate: (filePath: string, lineNumber?: number, blockId?: string) => void
}

/**
 * 整理台外壳（V6.B，独立视图 organize-desk-view）：
 * 原「写作与整理台」的整理模式整体迁入，外加收件箱 / 近 7 天新块监管（后续切片接入本壳 body 上方）。
 * 窄容器（<460px）自动进入 rail 精简版；主区可一键在左侧栏打开精简版。
 */
export function OrganizeDeskShell({
  app,
  plugin,
  isMobile,
}: OrganizeDeskShellProps) {
  const [surface, setSurface] = useState<'main' | 'rail'>('main')
  const [showThemeManagement, setShowThemeManagement] = useState(false)
  const [guideCollapsed, setGuideCollapsed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('wb:ui:head-collapsed:organize-desk') === '1'
    } catch {
      return false
    }
  })
  const toggleGuideCollapsed = useCallback(() => {
    setGuideCollapsed((prev) => {
      const next = !prev
      try {
        window.localStorage.setItem('wb:ui:head-collapsed:organize-desk', next ? '1' : '0')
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
        try { return l?.view?.getViewType?.() === ORGANIZE_DESK_VIEW_TYPE } catch { return false }
      }
      if (mainRecent && isDesk(mainRecent)) {
        leaf = mainRecent
      } else {
        if (mainRecent && typeof ws.setActiveLeaf === 'function') {
          try { ws.setActiveLeaf(mainRecent, { focus: false }) } catch { /* 旧版本签名差异时忽略 */ }
        }
        leaf = ws.getLeaf('tab')
      }
      if (!leaf) return
      if (!isDesk(leaf)) {
        void Promise.resolve(leaf.setViewState({ type: ORGANIZE_DESK_VIEW_TYPE, active: true })).then(() => {
          try { ws.revealLeaf(leaf) } catch { /* 已销毁 */ }
        }).catch((err: unknown) => {
          console.warn('[organize-desk] 在主区打开整理台失败', err)
        })
      } else {
        try {
          ws.setActiveLeaf(leaf, { focus: true })
          ws.revealLeaf(leaf)
        } catch { /* 已销毁 */ }
      }
    } catch (err) {
      console.warn('[organize-desk] 在主区打开整理台失败', err)
    }
  }, [app])

  const openInRail = useCallback(() => {
    try {
      const leaf = app.workspace.getLeftLeaf(false) ?? app.workspace.getLeftLeaf(true)
      if (!leaf) return
      void leaf.setViewState({ type: ORGANIZE_DESK_VIEW_TYPE, active: true })
      app.workspace.revealLeaf(leaf)
    } catch (err) {
      console.warn('[organize-desk] 在左侧栏打开整理台精简版失败', err)
    }
  }, [app])

  const openNote = useCallback((path: string, line?: number) => {
    void plugin.openFileAtLine(path, line ?? 1)
  }, [plugin])

  return (
    <div
      ref={rootRef}
      className="wb-wd-shell"
      data-mode="organize"
      data-surface={surface}
    >
      <div className="wb-wd-shell-head">
        <div className="wb-wd-shell-title">
          <span className="wb-wd-shell-title-ico" aria-hidden="true">
            <UiIcon name="layers" size={15} />
          </span>
          <span className="wb-wd-shell-title-text">整理台</span>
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
              title="在主区打开整理台"
              aria-label="在主区打开整理台"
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
        // 2026-12-31 审查 P1（去操作说明墙）：原来整条横幅写满 ①②③ 三步，用户还没干活先要背流程。
        // 首屏只留一句「拍快照 → 逐条整理 → 刷新看结果」的极短路标，完整三步法收进原生的 title 提示。
        <div
          className="wb-wd-shell-guide"
          data-mode="organize"
          title="① 选一批笔记拍 A/B/C/D 快照 → ② 在「整理笔记」里逐条处理 → ③ 点「立即刷新」看变动结果；「大纲收集」会把 C 区大纲归到 D 区。"
        >
          <UiIcon name="layers" size={14} />
          <span>整理台：拍快照 → 逐条整理 → 立即刷新看结果</span>
        </div>
      )}
      <div className="wb-wd-shell-body">
        <div className="wb-od-top">
          <InboxPanel app={app} plugin={plugin} />
          <RecentBlocksPanel plugin={plugin} />
        </div>
        <OrganizeMode
          app={app}
          plugin={plugin}
          surface={surface}
          onOpenMain={openInMain}
          onOpenNote={openNote}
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