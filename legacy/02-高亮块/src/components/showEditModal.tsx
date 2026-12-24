// 02 编辑高亮块模态 · 合一宿主封装（豆包工作 2026-12-24）
// legacy 的 showEditModal 在 ModalControllers.tsx 里依赖旧 plugin 对象；合一后视图仍调 plugin.editBlock(id)，
// 之前 host.editBlock 只给「定位到笔记」降级，导致小镇/卡片里所有「编辑」都变跳转。
// 这里用 Modal + ReactDOM 挂载已搬入 ports/02 的 EditBlockModal，并把保存/主题回调接回 host。
import { App, Modal, Notice, Platform } from 'obsidian'
import React from 'react'
import * as ReactDOM from 'react-dom/client'
import { HighlightBlock, PluginSettings, ThemeConfig } from '../types'
import { EditBlockModal } from './EditBlockModal'
import { ErrorBoundary } from './ErrorBoundary'
import { applyModalLanguage } from '../../../../../core/ui/modal-language'

export interface EditModalHost {
  app: App
  blocks: HighlightBlock[]
  settings: PluginSettings
  updateBlockInFile: (
    blockId: string, content: string, tags: string[],
    note?: string, theme?: string, title?: string,
    existingBlock?: HighlightBlock, opts?: { silent?: boolean },
  ) => Promise<void>
  createTheme: (name: string, color: string, templateId?: number) => Promise<{ success: boolean; message: string }>
  updateThemeColor: (name: string, color: string) => Promise<{ success: boolean; message: string }>
  updateThemeSkin: (name: string, scope: 'view' | 'doc', skinId: number | null) => Promise<void>
  getAllTags: () => string[]
  openFileAtLine: (filePath: string, lineNumber?: number, blockId?: string) => Promise<void>
}

export function showEditBlockModal(host: EditModalHost, block: HighlightBlock): void {
  if (!block || !block.id || !/^hl-[a-z0-9-]+$/.test(block.id)) {
    new Notice('无法编辑高亮块：块数据丢失（未找到有效 id）。请尝试刷新视图或重启 Obsidian')
    return
  }
  const modal = new (class extends Modal {
    private root: ReturnType<typeof ReactDOM.createRoot> | null = null
    constructor(app: App, private block: HighlightBlock, private host: EditModalHost) {
      super(app)
    }
    onOpen() {
      applyModalLanguage(this)
      const { contentEl } = this
      contentEl.empty()
      contentEl.addClass('hb-edit-modal-host')
      const viewEl = contentEl.createDiv({ cls: 'hb-highlight-blocks-edit-modal' })
      this.root = ReactDOM.createRoot(viewEl)
      this.root.render(
        <ErrorBoundary fallback="编辑面板加载出错">
          <EditBlockModal
            app={this.app}
            block={this.block}
            onClose={() => this.close()}
            onSave={(blockId, content, tags, note, theme, title) => {
              void this.handleSave(blockId, content, tags, note, theme, title)
              this.close()
            }}
            isMobile={Platform.isMobile}
            themes={(() => {
              const seen = new Set<string>()
              const list: ThemeConfig[] = []
              const add = (t: { name?: string; color?: string } | undefined | null) => {
                if (!t?.name || seen.has(t.name)) return
                seen.add(t.name)
                list.push({ ...t, name: t.name, color: t.color || 'var(--interactive-accent)' } as ThemeConfig)
              }
              const cfg = this.host.settings?.themes || []
              for (const t of cfg) add(t)
              for (const b of this.host.blocks || []) {
                const t = b && b.theme
                if (t && typeof t === 'string') add(cfg.find((c) => c.name === t) || { name: t, color: 'var(--interactive-accent)' })
              }
              return list
            })()}
            allTags={this.host.getAllTags()}
            tagColors={this.host.settings?.tagColors}
            blocks={this.host.blocks || []}
            onNavigate={(filePath, lineNumber, blockId) => { void this.host.openFileAtLine(filePath, lineNumber, blockId) }}
            onCreateTheme={(name, color, templateId) => this.host.createTheme(name, color, templateId)}
            onUpdateThemeColor={(name, color) => { void this.host.updateThemeColor(name, color) }}
            onUpdateThemeTemplate={(name, templateId) => { void this.host.updateThemeSkin(name, 'doc', templateId) }}
          />
        </ErrorBoundary>,
      )
    }
    onClose() {
      this.root?.unmount()
      this.root = null
      this.contentEl.empty()
    }
    async handleSave(blockId: string, content: string, tags: string[], note?: string, theme?: string, title?: string) {
      await this.host.updateBlockInFile(blockId, content, tags, note, theme, title, this.block)
    }
  })(host.app, block, host)
  modal.open()
}