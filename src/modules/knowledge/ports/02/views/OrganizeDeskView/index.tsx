import { ItemView, WorkspaceLeaf } from 'obsidian'
import React from 'react'
import * as ReactDOM from 'react-dom/client'
import { ErrorBoundary } from '../../components/ErrorBoundary'
import { OrganizeDeskShell } from './OrganizeDeskShell'
import { ORGANIZE_DESK_VIEW_TYPE, IHighlightBlocksPlugin, isMobile } from '../index'

/**
 * 整理台视图（V6.B，独立视图）：原「写作与整理台」的整理模式整体迁入
 * （A/B/C/D 整理记录、大纲收集、整理快照；收件箱与近 7 天新块监管后续切片接入）。
 */
export class OrganizeDeskViewWrapper extends ItemView {
  private container: HTMLElement | null = null
  private root: ReturnType<typeof ReactDOM.createRoot> | null = null

  constructor(leaf: WorkspaceLeaf, private plugin: IHighlightBlocksPlugin) {
    super(leaf)
  }

  getViewType(): string {
    return ORGANIZE_DESK_VIEW_TYPE
  }

  getDisplayText(): string {
    return '整理台'
  }

  getIcon(): string {
    return 'layers'
  }

  async onOpen() {
    this.render()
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
    try {
      const parent = this.containerEl.children[1] as HTMLElement | undefined
      parent?.removeClass('wb-od-view-host')
    } catch { /* 视图已销毁 */ }
  }

  async refresh() {
    if (this.root) this.render()
  }

  private render() {
    if (!this.container) {
      const parent = this.containerEl.children[1] as HTMLElement
      parent.empty()
      parent.addClass('wb-od-view-host')
      this.container = parent.createDiv({ cls: 'wb-od-view-host-inner writing-desk-wrapper hb-view-scroll' })
    }
    if (!this.root && this.container) {
      this.root = ReactDOM.createRoot(this.container)
    }
    if (this.root) {
      this.root.render(
        <ErrorBoundary fallback="整理台视图加载失败">
          <OrganizeDeskShell
            app={this.plugin.app}
            plugin={this.plugin}
            isMobile={isMobile()}
            onNavigate={(filePath: string, lineNumber?: number, blockId?: string) => {
              this.plugin.openFileAtLine(filePath, lineNumber, blockId)
            }}
          />
        </ErrorBoundary>
      )
    }
  }
}