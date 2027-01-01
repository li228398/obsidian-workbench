import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { IHighlightBlocksPlugin } from '../../views/index'
import { ORGANIZE_DESK_VIEW_TYPE } from '../../views/index'
import { UiIcon } from '../../components/Icons'
import { showEmbeddedToolsMenu } from '../../components/ShellHeader'
import { ThemeManagementPanel } from '../../components/ThemeManagementPanel'
import { OrganizeMode } from '../../components/writing-desk/organize/OrganizeMode'
import { ClassificationPanel } from '../../components/writing-desk/organize/ClassificationPanel'
import { PlacementPanel } from '../../components/writing-desk/organize/PlacementPanel'
import { OrganizeRulesPanel } from '../../components/writing-desk/organize/OrganizeRulesPanel'
import { loadOrganizeConfig, saveOrganizeConfig } from '../../components/writing-desk/organize/organize-config-store'
import { DEFAULT_ORGANIZE_CONFIG, type OrganizeDeskConfig } from '../../components/writing-desk/organize/organize-config'
import { InboxPanel } from './InboxPanel'
import { RecentBlocksPanel } from './RecentBlocksPanel'
import { CurrentNoteBar, type CurrentNoteInfo, type CurrentNoteZone } from './CurrentNoteBar'
import { ORGANIZE_ROOTS } from '../../components/writing-desk/organize/scanner'

type DeskTab = 'records' | 'classify' | 'place'

const DESK_TAB_KEY = 'wb:ui:organize-desk:tab'
const ONBOARD_KEY = 'wb:ui:organize-desk:onboard-dismissed'

function readStoredDeskTab(): DeskTab {
  try {
    const v = window.localStorage.getItem(DESK_TAB_KEY)
    if (v === 'records' || v === 'classify' || v === 'place') return v
  } catch {
    /* 储值不可用不影响默认页签 */
  }
  return 'records'
}

function readStoredOnboardOpen(): boolean {
  try {
    return window.localStorage.getItem(ONBOARD_KEY) !== '1'
  } catch {
    return true
  }
}

function cleanRootPath(raw: string): string {
  return String(raw || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').replace(/\/{2,}/g, '/')
}

function toMarkdownInfo(file: any): CurrentNoteInfo | null {
  if (!file || typeof file.path !== 'string') return null
  const path = file.path.replace(/\\/g, '/')
  const ext = String(file.extension || (path.includes('.') ? path.slice(path.lastIndexOf('.') + 1) : '')).toLowerCase()
  if (ext && ext !== 'md') return null
  const fallbackName = path.split('/').pop()?.replace(/\.md$/i, '') || path
  return { path, basename: String(file.basename || fallbackName) }
}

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
  const [deskTab, setDeskTab] = useState<DeskTab>(() => readStoredDeskTab())
  const [visitedTabs, setVisitedTabs] = useState<Set<DeskTab>>(() => new Set<DeskTab>([readStoredDeskTab()]))
  const [classifyFocus, setClassifyFocus] = useState<{ rel: string; seq: number } | null>(null)
  const [placeQuery, setPlaceQuery] = useState<{ q: string; seq: number } | null>(null)
  const [collectSeq, setCollectSeq] = useState(0)
  const [activeNote, setActiveNote] = useState<CurrentNoteInfo | null>(null)
  const activeNoteRef = useRef<CurrentNoteInfo | null>(null)
  const [onboardOpen, setOnboardOpen] = useState<boolean>(() => readStoredOnboardOpen())
  const [showThemeManagement, setShowThemeManagement] = useState(false)
  const [rulesOpen, setRulesOpen] = useState(false)
  const [rulesBusy, setRulesBusy] = useState(false)
  const [rulesError, setRulesError] = useState('')
  const [organizeConfig, setOrganizeConfig] = useState<OrganizeDeskConfig>(() => ({
    ...DEFAULT_ORGANIZE_CONFIG,
    blockedZones: [...DEFAULT_ORGANIZE_CONFIG.blockedZones],
  }))

  useEffect(() => {
    let alive = true
    void loadOrganizeConfig(plugin as any).then((cfg) => {
      if (alive) setOrganizeConfig(cfg)
    }).catch(() => { /* 读取失败沿用默认值 */ })
    return () => { alive = false }
  }, [plugin])

  // 当前文档：侧边栏打开时跟随主区正在阅读的笔记；主区打开时退回最近的主区笔记。
  useEffect(() => {
    const ws: any = app.workspace
    const vault: any = app.vault
    const setNote = (next: CurrentNoteInfo | null) => {
      const prev = activeNoteRef.current
      if (prev?.path === next?.path && prev?.basename === next?.basename) return
      activeNoteRef.current = next
      setActiveNote(next)
    }
    const snapshot = (): CurrentNoteInfo | null => {
      try {
        const direct = toMarkdownInfo(ws.getActiveFile?.())
        if (direct) return direct
      } catch { /* 查询活动文件失败时继续回退 */ }
      try {
        const recent = ws.getMostRecentLeaf?.(ws.rootSplit)
        const recentNote = toMarkdownInfo(recent?.view?.file)
        if (recentNote) return recentNote
      } catch { /* 旧版本无 getMostRecentLeaf 或签名差异 */ }
      try {
        const leaves = ws.getLeavesOfType?.('markdown') || []
        for (const leaf of leaves) {
          const info = toMarkdownInfo(leaf?.view?.file)
          if (info) return info
        }
      } catch { /* ignore */ }
      return null
    }
    const refresh = () => {
      const next = snapshot()
      if (next) setNote(next)
    }
    refresh()
    const refs: any[] = []
    const bind = (emitter: any, event: string, fn: (...args: any[]) => void) => {
      try {
        const ref = emitter?.on?.(event, fn)
        if (ref) refs.push(ref)
      } catch { /* 事件不可用时保持初始快照 */ }
    }
    bind(ws, 'active-leaf-change', refresh)
    bind(ws, 'file-open', refresh)
    bind(vault, 'rename', refresh)
    bind(vault, 'delete', (file: any) => {
      if (file?.path && activeNoteRef.current?.path === file.path) {
        activeNoteRef.current = null
        setActiveNote(null)
      }
    })
    return () => {
      for (const ref of refs) {
        try {
          if (typeof ref?.off === 'function') ref.off()
          else if (typeof ref?.emitter?.offref === 'function') ref.emitter.offref(ref)
        } catch { /* ignore */ }
      }
    }
  }, [app])

  const activeZone = useMemo<CurrentNoteZone>(() => {
    if (!activeNote) return 'other'
    const roots = ORGANIZE_ROOTS.map((r) => ({
      zone: r.zone as CurrentNoteZone,
      root: cleanRootPath(r.zone === 'A' ? organizeConfig.aRoot : r.zone === 'D' ? organizeConfig.dRoot : r.root),
    })).filter((r) => !!r.root).sort((a, b) => b.root.length - a.root.length)
    for (const r of roots) {
      if (activeNote.path === r.root || activeNote.path.startsWith(r.root + '/')) return r.zone
    }
    return 'other'
  }, [activeNote, organizeConfig.aRoot, organizeConfig.dRoot])

  const activeAParentRel = useMemo(() => {
    if (!activeNote || activeZone !== 'A') return ''
    const root = cleanRootPath(organizeConfig.aRoot)
    if (!root || !activeNote.path.startsWith(root + '/')) return ''
    const rel = activeNote.path.slice(root.length + 1)
    if (!rel.includes('/')) return ''
    return rel.slice(0, rel.lastIndexOf('/'))
  }, [activeNote, activeZone, organizeConfig.aRoot])

  const selectTab = useCallback((tab: DeskTab) => {
    setDeskTab(tab)
    setVisitedTabs((prev) => (prev.has(tab) ? prev : new Set(prev).add(tab)))
    try { window.localStorage.setItem(DESK_TAB_KEY, tab) } catch { /* 储值不可用不影响切换 */ }
  }, [])

  const inspectCategory = useCallback((rel: string) => {
    setClassifyFocus({ rel, seq: Date.now() })
    selectTab('classify')
  }, [selectTab])

  const saveRules = useCallback(async (next: OrganizeDeskConfig) => {
    setRulesBusy(true)
    setRulesError('')
    try {
      const saved = await saveOrganizeConfig(plugin as any, next)
      setOrganizeConfig(saved)
      setRulesOpen(false)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      setRulesError(msg)
      console.warn('[organize-desk] 保存整理规则失败', err)
    } finally {
      setRulesBusy(false)
    }
  }, [plugin])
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
      const ws: any = app.workspace
      let leaf: any = ws.getLeftLeaf(false) ?? ws.getLeftLeaf(true)
      if (!leaf && typeof ws.getRightLeaf === 'function') leaf = ws.getRightLeaf(false)
      if (!leaf) return
      void leaf.setViewState({ type: ORGANIZE_DESK_VIEW_TYPE, active: true })
      ws.revealLeaf(leaf)
    } catch (err) {
      console.warn('[organize-desk] 在左侧栏打开整理台精简版失败', err)
    }
  }, [app])

  const openNote = useCallback((path: string, line?: number) => {
    void plugin.openFileAtLine(path, line ?? 1)
  }, [plugin])

  const dismissOnboard = useCallback(() => {
    setOnboardOpen(false)
    try { window.localStorage.setItem(ONBOARD_KEY, '1') } catch { /* 储值不可用只影响下次是否显示 */ }
  }, [])

  const locateActiveCategory = useCallback(() => {
    if (!activeAParentRel) return
    inspectCategory(activeAParentRel)
  }, [activeAParentRel, inspectCategory])

  const filterActiveInPlacement = useCallback(() => {
    if (!activeNote) return
    setPlaceQuery({ q: activeNote.path, seq: Date.now() })
    selectTab('place')
  }, [activeNote, selectTab])

  const openCollectForActive = useCallback(() => {
    setCollectSeq(Date.now())
    selectTab('records')
  }, [selectTab])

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
            onClick={() => setOnboardOpen((v) => !v)}
            title="3 步上手：整理记录 → 分类参考 → D→A 落位"
            aria-label="显示或隐藏整理台 3 步上手"
            aria-expanded={onboardOpen}
          >
            <UiIcon name="help-circle" size={15} />
          </button>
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
          title="整理台三个工作区：① 整理记录（A/B/C/D 快照对比、收件箱、近 7 天新块）② 分类参考（只读看 A 区长期分类、编号冲突与修正记录）③ D→A 落位（按建议归属生成草案，预览确认后移动，可撤销）。"
        >
          <UiIcon name="layers" size={14} />
          <span>整理台：整理记录 · 分类参考 · D→A 落位</span>
        </div>
      )}
      <div className="wb-wd-shell-body">
        <CurrentNoteBar
          file={activeNote}
          zone={activeZone}
          surface={surface}
          onOpen={() => { if (activeNote) openNote(activeNote.path, 1) }}
          onLocateA={activeAParentRel ? locateActiveCategory : undefined}
          onFilterD={filterActiveInPlacement}
          onCollectC={openCollectForActive}
        />
        {onboardOpen && (
          <div className="wb-od-onboard" role="note" aria-label="整理台 3 步上手">
            <div className="wb-od-onboard-head">
              <div className="wb-od-onboard-title">
                <UiIcon name="help-circle" size={14} />
                <span>3 步上手</span>
              </div>
              <button type="button" className="wb-wd-btn" onClick={dismissOnboard}>
                <UiIcon name="check" size={13} />
                <span>知道了</span>
              </button>
            </div>
            <ol className="wb-od-onboard-steps">
              <li><b>整理记录</b><span>先点「生成快照」，整理完再点「立即刷新」，自动对比重组与内容变动。</span></li>
              <li><b>分类参考</b><span>展开 A 区分类树，核对编号冲突与修正记录；落位前可先确认目录。</span></li>
              <li><b>D→A 落位</b><span>选分类或搜词 → 全选当前结果 → 预览并确认；可以从「落位记录」撤销。</span></li>
            </ol>
            <div className="wb-od-onboard-tip">
              <UiIcon name="panel-left" size={13} />
              <span>侧边栏使用时，顶部「当前文档」可直接定位 A 分类、筛选 D 落位或打开大纲收集。</span>
            </div>
          </div>
        )}
        <div className="wb-od-worktabs" role="tablist" aria-label="整理台工作区">
          <button
            type="button"
            role="tab"
            id="wb-od-tab-records"
            aria-controls="wb-od-pane-records"
            className="wb-od-worktab"
            aria-selected={deskTab === 'records'}
            data-on={deskTab === 'records' ? '1' : '0'}
            onClick={() => selectTab('records')}
          >
            <UiIcon name="layers" size={14} />
            <span>整理记录</span>
          </button>
          <button
            type="button"
            role="tab"
            id="wb-od-tab-classify"
            aria-controls="wb-od-pane-classify"
            className="wb-od-worktab"
            aria-selected={deskTab === 'classify'}
            data-on={deskTab === 'classify' ? '1' : '0'}
            onClick={() => selectTab('classify')}
          >
            <UiIcon name="folder" size={14} />
            <span>分类参考</span>
          </button>
          <button
            type="button"
            role="tab"
            id="wb-od-tab-place"
            aria-controls="wb-od-pane-place"
            className="wb-od-worktab"
            aria-selected={deskTab === 'place'}
            data-on={deskTab === 'place' ? '1' : '0'}
            onClick={() => selectTab('place')}
          >
            <UiIcon name="file-text" size={14} />
            <span>D→A 落位</span>
          </button>
          <button
            type="button"
            className="wb-od-worktab wb-od-rulesbtn"
            data-on={rulesOpen ? '1' : '0'}
            aria-expanded={rulesOpen}
            onClick={() => {
              setRulesError('')
              setRulesOpen((v) => !v)
            }}
            title="调整 A/D 根目录、合集标记、阻断区与命名模板"
          >
            <UiIcon name="settings" size={14} />
            <span>规则</span>
          </button>
        </div>
        {rulesOpen && (
          <OrganizeRulesPanel
            config={organizeConfig}
            busy={rulesBusy}
            error={rulesError}
            onSave={saveRules}
            onCancel={() => { setRulesError(''); setRulesOpen(false) }}
          />
        )}
        <div
          className="wb-od-pane"
          id="wb-od-pane-records"
          role="tabpanel"
          aria-labelledby="wb-od-tab-records"
          data-active={deskTab === 'records' ? '1' : '0'}
        >
          {visitedTabs.has('records') && (
            <>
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
                openCollectSeq={collectSeq}
              />
            </>
          )}
        </div>
        <div
          className="wb-od-pane"
          id="wb-od-pane-classify"
          role="tabpanel"
          aria-labelledby="wb-od-tab-classify"
          data-active={deskTab === 'classify' ? '1' : '0'}
        >
          {visitedTabs.has('classify') && (
            <ClassificationPanel
              app={app}
              config={organizeConfig}
              onOpenNote={openNote}
              focusRel={classifyFocus?.rel}
              focusSeq={classifyFocus?.seq}
            />
          )}
        </div>
        <div
          className="wb-od-pane"
          id="wb-od-pane-place"
          role="tabpanel"
          aria-labelledby="wb-od-tab-place"
          data-active={deskTab === 'place' ? '1' : '0'}
        >
          {visitedTabs.has('place') && (
            <PlacementPanel
              app={app}
              plugin={plugin}
              config={organizeConfig}
              onOpenNote={openNote}
              onInspectCategory={inspectCategory}
              presetQuery={placeQuery}
            />
          )}
        </div>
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