// 02 shim（M3-33）：GrowthTrajectoryView 动态 import '../WritingDeskView/WritingDeskView' 只取 appendDraft。
// 原文件 1280 行，import 大量 field-manor 组件（未搬）并依赖 workspace.getActiveViewOfType(MarkdownView)
// 的 editor 写面（第二档未开），整份搬会把未就绪的依赖一起拖进来。这里只保留 appendDraft 及其最小依赖，
// 逐字复制自原 WritingDeskView.tsx 31 / 41-45 / 66-97 行；withFileWriteLock 为避免 shim 拖业务模块而
// 内联（逻辑等价 core/fileLock.ts）。记台账：破坏逐字节一致（与 registerCommands.ts 同类）。
// 正式搬 WritingDeskView 时，通道会用原字节 WritingDeskView.tsx 覆盖本桩，内联锁副本随之消失。
import type { App, TFile } from 'obsidian'

export const DRAFT_HEADING = '## 写作构想与草稿'

// 内联串行锁（等价 core/fileLock.ts 的 withFileWriteLock）
const locks = new Map<string, Promise<void>>()
function withFileWriteLock<T>(filePath: string, fn: () => Promise<T>): Promise<T> {
  const prev = locks.get(filePath) ?? Promise.resolve()
  let release: () => void
  const next = new Promise<void>((res) => { release = res })
  const run = prev.then(fn, fn).finally(() => release!())
  locks.set(filePath, next.then(() => {}, () => {}))
  return run
}

function pad2(n: any) { return n < 10 ? '0' + n : '' + n }
function nowStamp() {
  const d = new Date()
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes())
}

/** 向文档写作草稿区追加一条（无则创建于标题后首个 --- 前；再无则文末） */
export async function appendDraft(app: App, file: TFile, text: string): Promise<void> {
  // 在 process 回调内基于最新内容重做插入，避免 read→modify 之间的并发覆盖
  // 写锁（阶段 0.3）：写作台追加草稿与用户手动编辑同一篇时，读-改-写会互相覆盖
  await withFileWriteLock(file.path, () => app.vault.process(file, (data: string) => {
    const content = data
    const line = '**' + nowStamp() + '**：' + text
    const idx = content.indexOf(DRAFT_HEADING)
    if (idx < 0) {
      const hIdx = content.search(/\n#{1,6}\s/)
      const sepIdx = content.indexOf('\n---')
      let insertAt
      if (hIdx >= 0 && (sepIdx < 0 || hIdx < sepIdx)) {
        insertAt = hIdx
      } else if (sepIdx >= 0) {
        insertAt = sepIdx
      } else {
        insertAt = content.length
      }
      const head = content.slice(0, insertAt)
      const tail = content.slice(insertAt)
      const addition = '\n\n' + DRAFT_HEADING + '\n\n' + line + '\n'
      return head + addition + tail
    }
    const rest = content.slice(idx + DRAFT_HEADING.length)
    const next = rest.search(/\n##\s/)
    const blockEnd = (next < 0 ? rest.length : next)
    const before = content.slice(0, idx + DRAFT_HEADING.length + blockEnd)
    const after = content.slice(idx + DRAFT_HEADING.length + blockEnd)
    const sep = before.endsWith('\n') ? '' : '\n'
    return before + sep + line + '\n' + after
  }))
}
