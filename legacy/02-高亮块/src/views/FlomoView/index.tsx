import { App, ItemView, Notice, WorkspaceLeaf, Platform, normalizePath } from 'obsidian'
import React, { useEffect, useState } from 'react'
import { withShell } from '../../components/ShellHeader'
import * as ReactDOM from 'react-dom/client'
import { HighlightBlock } from '../../types'
import { saveAllBlocksToCache } from '../../core/storage'
import { BlockService } from '../../services/BlockService'
import { FlomoView as FlomoViewComponent } from './FlomoView'
import { MemoriaView } from '../MemoriaView/MemoriaView'
import { UiIcon } from '../../components/Icons'
import { ErrorBoundary } from '../../components/ErrorBoundary'
import { FLOMO_VIEW_TYPE, IHighlightBlocksPlugin, isMobile } from '../index'
import { appendMemoriaNote, deleteMemoriaNote, listMemoriaNotes, MemoriaNote, setMemoriaTaskDone, updateMemoriaNote } from '../../services/memoriaStore'

type FlashMode = 'notes' | 'review'
const FLASH_MODE_KEY = 'wb-flash-unified-mode'
const FLASH_MODE_LABEL: Record<FlashMode, string> = { notes: '闪念本', review: '回顾流' }

function readFlashMode(): FlashMode {
  try {
    return localStorage.getItem(FLASH_MODE_KEY) === 'review' ? 'review' : 'notes'
  } catch {
    return 'notes'
  }
}

/**
 * 闪念单入口外壳（2026-12-22 豆包工作）：
 * 「闪念本」保留原闪念灵感全部写/管/筛/批量能力；「回顾流」保留原 Flomo 高亮回顾与漫游。
 * 两模式互斥切换且各自保留状态；列表上沿常驻「聚焦列表」按钮，一键收起头部与筛选工具，
 * 聚焦后原位变成「展开非列表区」，不用回头找收起钮。
 */
function FlashUnifiedView({ notesCount, highlightCount, notes, review }: {
  notesCount: number
  highlightCount: number
  notes: React.ReactNode
  review: React.ReactNode
}) {
  const [mode, setMode] = useState<FlashMode>(() => readFlashMode())
  const [focusList, setFocusList] = useState(false)

  useEffect(() => {
    try { localStorage.setItem(FLASH_MODE_KEY, mode) } catch { /* 储值不可用不影响使用 */ }
  }, [mode])

  return (
    <div className={`hb-flash-unified${focusList ? ' is-list-focus' : ''}`} data-flash-mode={mode}>
      <header className="hb-flash-hero">
        <div className="hb-flash-hero-main">
          <div className="hb-flash-title">
            <span className="hb-flash-title-ico"><UiIcon name="notebook" size={20} tone="accent" /></span>
            <h1>闪念</h1>
          </div>
          <p className="hb-flash-sub">把一闪而过的念头记下来，或回到高亮块里重新遇见它们。</p>
        </div>
        <div className="hb-flash-stats" aria-label="闪念与高亮块统计">
          <span><b>{notesCount}</b> 闪念</span>
          <span><b>{highlightCount}</b> 高亮块</span>
        </div>
        <div className="hb-flash-mode-seg" role="tablist" aria-label="闪念工作模式">
          {(['notes', 'review'] as FlashMode[]).map((m) => (
            <button
              key={m}
              type="button"
              role="tab"
              aria-selected={mode === m}
              className="hb-flash-mode-btn"
              data-active={mode === m ? 'true' : 'false'}
              onClick={() => setMode(m)}
            >
              <UiIcon name={m === 'notes' ? 'pencil' : 'book-open'} size={14} />{FLASH_MODE_LABEL[m]}
            </button>
          ))}
        </div>
      </header>

      <div className="hb-flash-listbar">
        <span className="hb-flash-listbar-label">
          <UiIcon name="list" size={14} />
          <span>{FLASH_MODE_LABEL[mode]}列表</span>
          {focusList && <em>已聚焦 · 头部与工具已收起</em>}
        </span>
        <button
          type="button"
          className="hb-flash-focus-btn"
          aria-expanded={!focusList}
          title={focusList ? '展开头部与非列表工具' : '只看列表：收起头部与筛选工具'}
          onClick={() => setFocusList((v) => !v)}
        >
          <UiIcon name={focusList ? 'chevron-up' : 'chevron-down'} size={14} />
          {focusList ? '展开非列表区' : '聚焦列表'}
        </button>
      </div>

      <div className="hb-flash-body">
        <div className="hb-flash-pane hb-flash-pane-notes" hidden={mode !== 'notes'}>{notes}</div>
        <div className="hb-flash-pane hb-flash-pane-review" hidden={mode !== 'review'}>{review}</div>
      </div>
    </div>
  )
}

export class FlomoViewWrapper extends ItemView {
  private root: ReturnType<typeof ReactDOM.createRoot> | null = null
  private container: HTMLElement | null = null
  private blockService: BlockService | null = null
  private focusedBlockId: string | undefined = undefined
  private memoriaNotes: MemoriaNote[] = []
  private memoriaReloadTimer: number | null = null

  constructor(leaf: WorkspaceLeaf, private plugin: IHighlightBlocksPlugin) {
    super(leaf)
    // 绑定回调为稳定引用：FlomoView 内部 memo 卡片在 refresh()/focusBlock() 时若收到新建闭包会失效重渲染。
    this.handleCopy = this.handleCopy.bind(this)
    this.handleNavigate = this.handleNavigate.bind(this)
    this.handleToggleFavorite = this.handleToggleFavorite.bind(this)
    this.handleRate = this.handleRate.bind(this)
    this.showEditModal = this.showEditModal.bind(this)
  }

  private getService(): BlockService {
    if (!this.blockService) {
      const plugin = this.plugin
      this.blockService = new BlockService({
        app: this.app,
        blocks: plugin.blocks,
        onBlocksChanged: (blocks: any) => { plugin.blocks = blocks },
        onSaveData: async () => { await saveAllBlocksToCache(plugin.blocks) },
        getAllTags: () => plugin.getAllTags(),
        getAllThemes: () => plugin.settings.themes,
        starMaxCount: plugin.settings.starMaxCount,
      } as any)
    }
    return this.blockService
  }

  getViewType(): string {
    return FLOMO_VIEW_TYPE
  }

  getDisplayText(): string {
    return '闪念'
  }

  getIcon(): string {
    return 'pencil'
  }

  async onOpen() {
    const folder = this.getMemoriaFolder()
    const isMemoriaPath = (p: unknown): boolean => {
      if (typeof p !== 'string' || !p) return false
      const normalized = normalizePath(p)
      if (!normalized.startsWith(normalizePath(folder) + '/')) return false
      return !normalized.endsWith('/待办.md')
    }
    const schedule = (p: unknown) => {
      if (!isMemoriaPath(p)) return
      if (this.memoriaReloadTimer) window.clearTimeout(this.memoriaReloadTimer)
      this.memoriaReloadTimer = window.setTimeout(() => { void this.loadMemoriaNotes() }, 400)
    }
    this.registerEvent(this.app.vault.on('modify', (f: any) => schedule(f?.path)))
    this.registerEvent(this.app.vault.on('create', (f: any) => schedule(f?.path)))
    this.registerEvent(this.app.vault.on('delete', (f: any) => schedule(f?.path)))
    this.registerEvent(this.app.vault.on('rename', (f: any, oldPath: string) => {
      if (isMemoriaPath(f?.path) || isMemoriaPath(oldPath)) schedule(f?.path || oldPath)
    }))
    void this.loadMemoriaNotes()
    this.render()
  }

  private getMemoriaFolder(): string {
    return ((this.plugin as any)?.settings?.memoriaFolder || '闪念') as string
  }

  private async loadMemoriaNotes() {
    try {
      this.memoriaNotes = await listMemoriaNotes(this.app, this.getMemoriaFolder())
    } catch {
      // 读取失败不阻断 Flomo 主流程；保留已有条目
    }
    await this.refresh()
  }

  private async openMemoriaNote(note: MemoriaNote) {
    await this.plugin.openFileAtLine(note.path, note.startLine)
  }

  /** Phase 2 · 内联快速记闪念：直接追加到 `闪念/YYYY.md`（普通 Markdown 列表行，不转高亮块） */
  private async handleAddMemoria(content: string): Promise<boolean> {
    const text = content.trim()
    if (!text) return false
    try {
      const now = new Date()
      const pad = (n: number) => String(n).padStart(2, '0')
      const date = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
      const time = `${pad(now.getHours())}:${pad(now.getMinutes())}`
      await appendMemoriaNote(this.app, this.getMemoriaFolder(), { date, time, content: text })
      await this.loadMemoriaNotes()
      return true
    } catch (e) {
      new Notice(`闪念写入失败：${e instanceof Error ? e.message : String(e)}`)
      return false
    }
  }

  private async handleUpdateMemoriaNote(note: MemoriaNote, content: string): Promise<void> {
    try {
      await updateMemoriaNote(this.app, this.getMemoriaFolder(), note, { date: note.date, time: note.time, content })
      await this.loadMemoriaNotes()
    } catch (e) {
      new Notice(`闪念保存失败：${e instanceof Error ? e.message : String(e)}`)
    }
  }

  private async handleDeleteMemoriaNote(note: MemoriaNote): Promise<void> {
    try {
      const soft = (this.plugin as any)?.settings?.memoriaSoftDelete !== false
      await deleteMemoriaNote(this.app, this.getMemoriaFolder(), note, soft)
      await this.loadMemoriaNotes()
    } catch (e) {
      new Notice(`闪念删除失败：${e instanceof Error ? e.message : String(e)}`)
    }
  }

  /** Phase 2 · 闪念卡片内勾选任务：直接改写原 Markdown 任务行，随后刷新时间线 */
  private async handleToggleMemoriaTask(note: MemoriaNote, lineIndex: number, done: boolean): Promise<void> {
    try {
      await setMemoriaTaskDone(this.app, this.getMemoriaFolder(), note, lineIndex, done)
      await this.loadMemoriaNotes()
    } catch (e) {
      new Notice(`任务更新失败：${e instanceof Error ? e.message : String(e)}`)
    }
  }

  async onClose() {
    if (this.memoriaReloadTimer) {
      window.clearTimeout(this.memoriaReloadTimer)
      this.memoriaReloadTimer = null
    }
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
      this.root.render(withShell(this.plugin, this.renderComponent()))
    }
  }

  /** 供统一定位入口判断就绪（HB-03）：与侧栏同口径，root 存在即可。 */
  isViewReady(): boolean {
    return !!this.root
  }

  /** 滚动并高亮到指定块（溪流/地层「在 Flomo 打开」联动用） */
  async focusBlock(blockId: string) {
    this.focusedBlockId = blockId
    if (this.root) {
      this.root.render(withShell(this.plugin, this.renderComponent()))
    }
  }

  private renderComponent() {
    const plugin = this.plugin
    const themeColors: Record<string, string> = {}
    ;(plugin.settings.themes || []).forEach((t: any) => {
      if (t?.name) themeColors[t.name] = t.color || '#888'
    })

    return (
      <ErrorBoundary fallback="闪念视图加载失败">
        <FlashUnifiedView
          notesCount={this.memoriaNotes.length}
          highlightCount={(plugin.blocks || []).length}
          notes={<MemoriaView app={this.app} plugin={plugin} />}
          review={
        <FlomoViewComponent
          app={this.app}
          plugin={plugin}
          blocks={plugin.blocks}
          memoriaNotes={this.memoriaNotes}
          tagColors={plugin.settings.tagColors || {}}
          themes={plugin.settings.themes || []}
          themeColors={themeColors}
          isMobile={isMobile()}
          showRelativeTime={plugin.settings.flomoShowRelativeTime !== false}
          defaultSort={plugin.settings.flomoDefaultSort || 'createdAt'}
          focusedBlockId={this.focusedBlockId}
          onBlockFocus={(blockId) => { this.focusedBlockId = blockId }}
          onCopy={this.handleCopy}
          onNavigate={this.handleNavigate}
          onToggleFavorite={this.handleToggleFavorite}
          onEdit={this.showEditModal}
          onRate={this.handleRate}
          onInspiration={() => void (plugin as any).showDailyInspiration?.()}
          onRoam={(blocks) => void (plugin as any).showRandomRoamModal?.(blocks)}
          onQuickNote={() => (plugin as any).openQuickCapture?.('memoria')}
          onOpenMemoriaNote={(note) => void this.openMemoriaNote(note)}
          onAddMemoria={this.handleAddMemoria}
          onToggleMemoriaTask={(note, lineIndex, done) => void this.handleToggleMemoriaTask(note, lineIndex, done)}
          onUpdateMemoriaNote={(note, content) => void this.handleUpdateMemoriaNote(note, content)}
          onDeleteMemoriaNote={(note) => void this.handleDeleteMemoriaNote(note)}
          onDailyReviewPrompt={() => void (plugin as any).promptDailyReviewIfNeeded?.()}
          dailyReviewCount={plugin.settings.dailyReviewCount ?? 3}
        />
          }
        />
      </ErrorBoundary>
    )
  }

  private render() {
    const container = this.containerEl.children[1]
    container.empty()

    this.container = container.createDiv({ cls: 'hb-flomo-view hb-view-scroll' })
    this.container.style.height = '100%'

    const root = ReactDOM.createRoot(this.container)
    this.root = root
    // 移动端不套 ShellHeader（opts.mobile:false）：Flomo 移动端有自己的单行顶栏，
    // 套两层壳头就是用户反馈的「两个头部栏」。「☰ 切视图」改由顶栏直接弹
    // showModulesMenuAt（见 FlomoView.tsx 移动端分支），功能不丢。
    root.render(withShell(this.plugin, this.renderComponent(), { mobile: false }))
  }

  async handleCopy(blockId: string) {
    await this.getService().copyContent(blockId)
  }

  async handleNavigate(filePath: string, lineNumber?: number, blockId?: string) {
    if (blockId) {
      void this.getService().updateMeta(blockId, { lastAccessedAt: Date.now() })
    }
    await this.plugin.openFileAtLine(filePath, lineNumber, blockId)
  }

  async handleToggleFavorite(blockId: string) {
    await this.getService().toggleFavorite(blockId)
    await this.refresh()
  }

  async handleRate(blockId: string, rating: number) {
    await this.getService().setRating(blockId, rating)
    await this.refresh()
    new Notice(`评分已更新: ${rating} 星`)
  }

  async showEditModal(block: HighlightBlock) {
    const fresh = this.plugin.blocks.find(b => b.id === block.id) || block
    await (this.plugin as any).showEditModal?.(fresh)
  }
}
