// 豆包工作 · V5.1 单章专注：在原生笔记叶里写当前章，工作区级类隐藏周边 + 迷你条
// 不污染全局 body；退出 / 卸载只移除自己加的类与迷你条。
import { TFile, type App } from 'obsidian'
import { fmtWordCount } from '../../../../../../../core/util/word-count'
import type { ResolvedChapter } from './types'

export interface SingleChapterFocusDeps {
  app: App
  getChapters: () => ResolvedChapter[]
  /** 本次连续写范围（手稿顺序） */
  getSections: () => number[]
  getTodayWritten: () => number
  /** 退出专注：首个参数是退出时停留的章节下标 */
  onExit: (idx: number) => void
  onFail: (message: string) => void
}

export interface SingleChapterFocusHandle {
  /** 只清理 DOM / 类，不切回写作台（卸载时用） */
  dispose: () => void
}

export function startSingleChapterFocus(deps: SingleChapterFocusDeps, startIndex: number): SingleChapterFocusHandle | null {
  const { app } = deps
  const chapters = deps.getChapters()
  const ch = chapters[startIndex]
  const path = ch?.filePath
  if (!path) { deps.onFail('找不到章节正文，无法进入单章专注'); return null }
  const file = app.vault.getAbstractFileByPath(path)
  if (!(file instanceof TFile)) { deps.onFail('找不到章节正文，无法进入单章专注'); return null }
  const ws: any = app.workspace
  const deskLeaf = ws.activeLeaf?.view?.getViewType?.() === 'writing-desk-view'
    ? ws.activeLeaf
    : ws.getLeavesOfType?.('writing-desk-view')?.[0] ?? null
  const container = ws.containerEl as HTMLElement | undefined
  if (!container) { deps.onFail('当前工作区不可用，无法进入单章专注'); return null }

  container.classList.add('wb-wd-focus')
  const bar = document.createElement('div')
  bar.className = 'wb-wd-focus-bar'
  bar.setAttribute('role', 'region')
  bar.setAttribute('aria-label', '单章专注工具条')
  container.appendChild(bar)

  const list = [...deps.getSections()]
  let cur = startIndex
  let noteLeaf: any = null
  let cleaned = false

  const drawBar = () => {
    const c = deps.getChapters()[cur]
    if (!c) return
    bar.replaceChildren()
    const info = document.createElement('span')
    info.className = 'wb-wd-focus-info'
    const title = document.createElement('strong')
    title.textContent = c.displayTitle || '未命名章节'
    const meta = document.createElement('span')
    meta.className = 'wb-wd-focus-meta'
    meta.textContent = `${fmtWordCount(c.words)} 字${c.targetWords ? ` / ${fmtWordCount(c.targetWords)}` : ''} · 今日 ${fmtWordCount(deps.getTodayWritten())} 字`
    info.append(title, meta)
    const acts = document.createElement('span')
    acts.className = 'wb-wd-focus-actions'
    const mkBtn = (label: string, titleText: string, disabled: boolean, fn: () => void) => {
      const b = document.createElement('button')
      b.type = 'button'
      b.className = 'wb-wd-focus-btn'
      b.title = titleText
      b.textContent = label
      b.disabled = disabled
      b.addEventListener('click', fn)
      return b
    }
    const pos = list.indexOf(cur)
    acts.append(
      mkBtn('上一节', '上一节（连续写范围顺序）', pos <= 0, () => { const t = list[pos - 1]; if (t !== undefined) openAt(t) }),
      mkBtn('下一节', '下一节（连续写范围顺序）', pos < 0 || pos >= list.length - 1, () => { const t = list[pos + 1]; if (t !== undefined) openAt(t) }),
      mkBtn('退出专注', '回到写作台连续写', false, () => cleanup(true)),
    )
    bar.append(info, acts)
  }

  const openAt = (i: number) => {
    const p = deps.getChapters()[i]?.filePath
    if (!p) return
    const f = app.vault.getAbstractFileByPath(p)
    if (!(f instanceof TFile)) return
    cur = i
    if (noteLeaf) void (noteLeaf as any).openFile(f, { active: true })
    drawBar()
  }

  const onFileOpen = (f: any) => {
    if (!f?.path) return
    const i = deps.getChapters().findIndex((c) => c.filePath === f.path)
    if (i >= 0 && i !== cur) { cur = i; drawBar() }
  }
  let refEvt: any = null
  try { refEvt = ws.on?.('file-open', onFileOpen) } catch { refEvt = null }

  const cleanup = (restore: boolean) => {
    if (cleaned) return
    cleaned = true
    bar.remove()
    container.classList.remove('wb-wd-focus')
    try { if (refEvt && ws.offref) ws.offref(refEvt) } catch { /* 忽略 */ }
    if (restore) {
      if (deskLeaf && typeof ws.setActiveLeaf === 'function') {
        try { ws.setActiveLeaf(deskLeaf, { focus: false }); ws.revealLeaf?.(deskLeaf) } catch { /* 忽略 */ }
      }
      deps.onExit(cur)
    }
  }

  drawBar()
  try {
    noteLeaf = ws.getLeaf('tab')
    void Promise.resolve(noteLeaf.openFile(file, { active: true })).catch(() => {
      cleanup(false)
      deps.onFail('打开原生笔记失败，可点「打开单篇」手动进入')
    })
  } catch {
    cleanup(false)
    deps.onFail('打开原生笔记失败，可点「打开单篇」手动进入')
    return null
  }
  return { dispose: () => cleanup(false) }
}