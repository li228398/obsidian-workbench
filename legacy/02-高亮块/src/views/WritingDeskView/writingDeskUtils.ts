/**
 * 豆包工作 · 写作台纯工具模块
 * 从 WritingDeskView.tsx 拆出：草稿读写、字数统计、引用提取、相对时间、连续写作分析。
 * 视图只负责渲染与交互，这些无 UI 依赖的逻辑集中在这里便于复用与单测。
 */
import { App, TFile } from 'obsidian'
import type { IHighlightBlocksPlugin } from '../../views/index'
import type { WritingStats } from '../../components/field-manor/model'
import { extractBlockIdFromLink } from '../../utils/helpers'
import { withFileWriteLock } from '../../core/fileLock'
import { countTextWords } from '../../utils/wordCountCore'

/** 写作台/文章库文档所在文件夹（与工坊文章产物一致） */
export const WORKSHOP_FOLDER = '田野牧场/文章库'

/** 文档写作草稿区标题（与新建草稿文档 createDraft 保持一致） */
export const DRAFT_HEADING = '## 写作构想与草稿'

/** 文档排序方式：工具栏只用一个「排序」按钮承载，点开为单选菜单（'name' 分支 shownDocs 早已支持，此前无 UI 入口） */
export const DOC_SORTS: { key: string; label: string }[] = [
  { key: 'mtime', label: '时间' },
  { key: 'words', label: '字数' },
  { key: 'refs', label: '引用' },
  { key: 'name', label: '名称' },
]

function pad2(n: any) { return n < 10 ? '0' + n : '' + n }
function nowStamp() {
  const d = new Date()
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes())
}

/** 读取文档写作草稿区内容为行数组（无则返回空数组） */
export async function readDraft(app: App, file: TFile): Promise<string[]> {
  let content = ''
  try { content = await app.vault.read(file) } catch { return [] }
  const idx = content.indexOf(DRAFT_HEADING)
  if (idx < 0) return []
  const rest = content.slice(idx + DRAFT_HEADING.length)
  const next = rest.search(/\n##\s/)
  const block = (next < 0 ? rest : rest.slice(0, next)).trim()
  if (!block) return []
  return block.split('\n').map(l => l.trim()).filter(Boolean)
}

/** 向文档写作草稿区追加一条（无则创建于标题后首个 --- 前；再无则文末）。返回写入的整行文本，供撤销精确定位。 */
export async function appendDraft(app: App, file: TFile, text: string): Promise<string> {
  // 在 process 回调内基于最新内容重做插入，避免 read→modify 之间的并发覆盖
  // 写锁（阶段 0.3）：写作台追加草稿与用户手动编辑同一篇时，读-改-写会互相覆盖
  const line = '**' + nowStamp() + '**：' + text
  await withFileWriteLock(file.path, () => app.vault.process(file, (data: string) => {
    const content = data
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
  return line
}

/** 撤销一条刚追加的草稿行：只删与写入行逐字一致的最近一条，避免误伤手动编辑过的内容。 */
export async function removeDraftLine(app: App, file: TFile, line: string): Promise<boolean> {
  let removed = false
  await withFileWriteLock(file.path, () => app.vault.process(file, (data: string) => {
    const idx = data.indexOf(DRAFT_HEADING)
    if (idx < 0) return data
    const start = idx + DRAFT_HEADING.length
    const rest = data.slice(start)
    const next = rest.search(/\n##\s/)
    const blockEnd = next < 0 ? rest.length : next
    const block = data.slice(start, start + blockEnd)
    const lines = block.split('\n')
    for (let i = lines.length - 1; i >= 0; i--) {
      if (lines[i].trim() === line.trim()) {
        lines.splice(i, 1)
        removed = true
        break
      }
    }
    if (!removed) return data
    return data.slice(0, start) + lines.join('\n') + data.slice(start + blockEnd)
  }))
  return removed
}

export interface WritingDeskViewProps {
  app: App
  plugin: IHighlightBlocksPlugin
  onNavigate: (filePath: string, lineNumber?: number, blockId?: string) => void
}

export interface DocInfo {
  path: string
  name: string
  words: number
  mtime: number
  today: number
  refs: number
  refIds: string[]
}

export function todayStr(d: Date = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/**
 * 统计文档字数：剥掉 frontmatter / 代码块 / 链接语法后，计数交给三插件共享件
 * `utils/wordCountCore`（2026-11-16 统一口径，与超级大纲「字数」视图一致）。
 *
 * 这里保留的是**文档级预处理**（代码块、wikilink、语法符号），不是字数口径；
 * 计数规则（CJK 字符 + 英文词）不在本地另写一份。
 */
export function countDocWords(raw: string): number {
  if (!raw) return 0
  let text = raw
  text = text.replace(/^---[\s\S]*?\n---\n/, '')          // frontmatter
  text = text.replace(/```[\s\S]*?```/g, ' ')             // 代码块
  text = text.replace(/`[^`]*`/g, ' ')                    // 行内代码
  text = text.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')   // 链接/图片
  text = text.replace(/\[\[([^\]|]*\|)?([^\]]*)\]\]/g, '$2') // wikilink
  text = text.replace(/[#>*_~`\-|=]/g, ' ')               // 常见语法符号
  return countTextWords(text)
}

/** 从文档内容提取引用的高亮块 id（hl-xxx） */
export function extractRefIds(content: string): string[] {
  const ids = new Set<string>()
  // 与权威引用提取（referenceService / extractBlockIdFromLink）保持一致：
  // 只解析 [[...]] 链接与 ((...)) 嵌入里的块 id，不裸扫全文正则。
  const re = /\[\[([^\]]+)\]\]|\(\(([^)]+)\)\)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(content)) !== null) {
    const inner = (m[1] ?? m[2] ?? '').trim()
    const id = extractBlockIdFromLink(inner)
    if (id) ids.add(id)
  }
  return [...ids]
}

/** 正文摘要（前 60 字） */
export function snippet(content?: string): string {
  if (!content) return ''
  const text = content.replace(/[#>*_~=\-|]/g, ' ').replace(/\s+/g, ' ').trim()
  return text.length > 60 ? text.slice(0, 60) + '…' : text
}

/** 相对时间（基于 mtime），用于文档列表「最后编辑」 */
export function relTime(ts: number): string {
  if (!ts) return ''
  const diff = Date.now() - ts
  const day = 86400000
  if (diff < 60000) return '刚刚'
  if (diff < 3600000) return Math.floor(diff / 60000) + ' 分钟前'
  if (diff < day) return Math.floor(diff / 3600000) + ' 小时前'
  if (diff < 2 * day) return '昨天'
  if (diff < 7 * day) return Math.floor(diff / day) + ' 天前'
  if (diff < 30 * day) return Math.floor(diff / (7 * day)) + ' 周前'
  return Math.floor(diff / (30 * day)) + ' 个月前'
}

/** 插入前预览浮层定位（跟随光标、贴边自动翻转，避免溢出视口） */
export function previewPopStyle(p: { x: number; y: number }) {
  const w = 300, h = 220
  let left = p.x + 14
  let top = p.y + 14
  if (left + w > window.innerWidth) left = p.x - w - 14
  if (top + h > window.innerHeight) top = window.innerHeight - h - 8
  if (left < 8) left = 8
  if (top < 8) top = 8
  return { position: 'fixed' as const, left, top, width: w, maxHeight: h, zIndex: 9999 }
}

export function defaultWS(): WritingStats {
  return { goalDaily: 500, todayDate: '', todayBaseline: 0, todayWritten: 0, history: [], lastTotal: 0 }
}

/** 连续/中断分析：传入升序去重的活跃日期数组 */
export function analyzeStreaks(days: string[]): { streak: number; interruptions: number; maxGap: number } {
  if (days.length === 0) return { streak: 0, interruptions: 0, maxGap: 0 }
  const toNum = (s: string) => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d) }
  const DAY = 86400000
  const sorted = [...new Set(days)].sort()
  let interruptions = 0
  let maxGap = 0
  for (let i = 1; i < sorted.length; i++) {
    const gap = Math.round((toNum(sorted[i]) - toNum(sorted[i - 1])) / DAY)
    if (gap > 1) { interruptions++; maxGap = Math.max(maxGap, gap - 1) }
  }
  // 当前连续天数：从最后一个活跃日往前数连续
  let streak = 1
  for (let i = sorted.length - 1; i > 0; i--) {
    const gap = Math.round((toNum(sorted[i]) - toNum(sorted[i - 1])) / DAY)
    if (gap === 1) streak++
    else break
  }
  // 若最后活跃日不是今天或昨天，视为已中断，连续天数按最后一段仍返回
  return { streak, interruptions, maxGap }
}