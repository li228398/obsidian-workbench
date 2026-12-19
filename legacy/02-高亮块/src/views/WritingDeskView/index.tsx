import { ItemView, WorkspaceLeaf } from 'obsidian'
import React from 'react'
import * as ReactDOM from 'react-dom/client'
import { ErrorBoundary } from '../../components/ErrorBoundary'
import { WritingDeskShell, type WritingDeskMode } from './WritingDeskShell'
import { WRITING_DESK_VIEW_TYPE, IHighlightBlocksPlugin, isMobile } from '../index'

/**
 * 写作与整理台视图：整理记录 + 长文写作（默认主区，可开左侧栏精简版）
 */
export class WritingDeskViewWrapper extends ItemView {
  private container: HTMLElement | null = null
  private root: ReturnType<typeof ReactDOM.createRoot> | null = null
  /** 每个叶子页签独立记忆当前模式：整理（默认）｜长文写作 */
  private mode: WritingDeskMode = 'organize'

  constructor(leaf: WorkspaceLeaf, private plugin: IHighlightBlocksPlugin) {
    super(leaf)
  }

  getViewType(): string {
    return WRITING_DESK_VIEW_TYPE
  }

  getDisplayText(): string {
    return '写作与整理台'
  }

  getIcon(): string {
    return 'pen-line'
  }

  async onOpen() {
    try {
      const st = this.getState()
      if (st?.mode === 'longform' || st?.mode === 'organize') this.mode = st.mode
    } catch { /* 无持久化状态时沿用当前模式 */ }
    this.render()
  }

  getState(): { mode: WritingDeskMode } {
    return { mode: this.mode }
  }

  async onClose() {
    if (this.root) {
      this.root.unmount()
      this.root = null
    }
    if (this.container) {
      this.container.empty()
      this.container = null
    }
  }

  async refresh() {
    if (this.root) {
      this.render()
    }
  }

  private render() {
    if (!this.container) {
      const parent = this.containerEl.children[1] as HTMLElement
      parent.empty()
      parent.style.display = 'flex'
      parent.style.flexDirection = 'column'
      parent.style.height = '100%'
      parent.style.overflow = 'hidden'
      this.container = parent.createDiv({ cls: 'writing-desk-wrapper hb-view-scroll' })
      this.container.style.height = '100%'
    }

    if (!this.root && this.container) {
      this.root = ReactDOM.createRoot(this.container)
    }

    if (this.root) {
      // 2026-12-19：不再外包 ShellHeader（会在视图顶部多出一行三个悬空图标，与模式切换割裂）。
      // ShellHeader 的工具菜单已并入 WritingDeskShell 统一顶栏的「⋯」（showEmbeddedToolsMenu）。
      this.root.render(
        <ErrorBoundary fallback="写作与整理台视图加载失败">
          <WritingDeskShell
            app={this.plugin.app}
            plugin={this.plugin}
            isMobile={isMobile()}
            initialMode={this.mode}
            onModeChange={(m: WritingDeskMode) => { this.mode = m }}
            onNavigate={(filePath: string, lineNumber?: number, blockId?: string) => {
              this.plugin.openFileAtLine(filePath, lineNumber, blockId)
            }}
          />
        </ErrorBoundary>
      )
    }
  }
}
