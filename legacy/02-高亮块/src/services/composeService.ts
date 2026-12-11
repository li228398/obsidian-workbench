/**
 * 一键成文服务（阶段 3.1）+ 成书 2.0（V1-A，2026-12-07）
 *
 * 选中 N 块 → 生成新笔记。两套形态并存，别混：
 *   · 一键成文（createArticleFile）= 素材汇总：按主题 / 时间**自动分组**，顺序跟分组走，人不能改；
 *   · 成书 2.0（createBookFile）= 排一篇稿子：**顺序由人定**（可上移下移、可剔块），
 *     带目录与脚注来源，每块给一个小标题；分组反而不做——章节顺序不该由主题名决定。
 *
 * 两套都只做「嵌入引用 + 摘录 + 来源」，不复制正文：原文改动后成书里的引用跟着变。
 * 产物写入工坊目录（默认「田野牧场/文章库」）：该目录会被引用扫描与块索引排除，
 * 避免成文产物被误当作高亮块（与知识田野「合成」保持一致）。
 */
import { App, TFile, Notice } from 'obsidian'
import { HighlightBlock } from '../types'
import { normalizeTags } from './batchOrganizeService'
import { swallow } from '../utils/swallow'

export type ComposeGroupBy = 'none' | 'theme' | 'date'
export type ComposeTemplate = 'compact' | 'quote' | 'research'

export interface ComposeOptions {
  title: string
  groupBy: ComposeGroupBy
  template: ComposeTemplate
  /** 是否附带原文摘录（compact 模板恒不附带） */
  includeQuote: boolean
}

export const COMPOSE_TEMPLATE_LABEL: Record<ComposeTemplate, string> = {
  compact: '简洁（嵌入引用 + 来源）',
  quote: '摘录（嵌入引用 + 原文 + 来源）',
  research: '研究（嵌入引用 + 原文 + 备注区）',
}

export const DEFAULT_WORKSHOP_FOLDER = '田野牧场/文章库'

/**
 * 生成物的跨插件排除标记（2026-12-07 · V1 前置）。
 *
 * 成文 / 成书产物落在工坊目录里，正文带 `## 01 主题 · 首句` 这类小标题与大量 `![[…#^id]]` 嵌入。
 * 03（超级大纲）的重复标题检测与链接体检会把这些"机器排出来的标题"当成用户写的标题：
 * 同一主题在两篇成书里出现就报重复，成书里的嵌入则被算进链接健康度。
 *
 * 约定：插件自动生成的 md 在 frontmatter 里写 `hb-generated: <kind>`。
 * 03 侧据此跳过（见 heading-duplicate-detector 的 isPluginGeneratedCache）。
 * 为什么不靠目录名判断：工坊目录用户可以改，改完就失效；frontmatter 跟着文件走。
 */
export const GENERATED_MARKER_KEY = 'hb-generated'

/** 给生成物加一段最小 frontmatter（只写机器可读标记，不写标题，避免与正文 # 标题打架） */
export function generatedFrontmatter(kind: 'article' | 'book'): string {
  return ['---', `${GENERATED_MARKER_KEY}: ${kind}`, 'hb-plugin: highlight-blocks', '---', ''].join('\n')
}

function safeContent(block: HighlightBlock): string {
  return typeof block.content === 'string' ? block.content : String(block.content ?? '')
}

/** 主题可能非字符串（铁律：不可直接 .trim()） */
function safeThemeName(block: HighlightBlock): string {
  const t = block.theme
  return typeof t === 'string' && t.trim() ? t.trim() : ''
}

/** 时间戳防御（铁律）：秒级兼容 + 年份合理 + 非法兜底 'unknown' */
function safeDate(ts: unknown): string {
  const n = typeof ts === 'number' ? ts : Number(ts)
  if (!Number.isFinite(n) || n <= 0) return 'unknown'
  const ms = n < 1e12 ? n * 1000 : n
  const d = new Date(ms)
  const y = d.getFullYear()
  if (!Number.isFinite(y) || y < 2000 || y > 2100) return 'unknown'
  const p = (x: number) => String(x).padStart(2, '0')
  return `${y}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

function toBlockQuote(text: string): string {
  return text.split('\n').map(l => '> ' + l).join('\n')
}

export function groupLabel(block: HighlightBlock, groupBy: ComposeGroupBy): string {
  if (groupBy === 'theme') return safeThemeName(block) || '未分类'
  if (groupBy === 'date') return safeDate(block.createdAt)
  return ''
}

export interface ComposeGroup {
  label: string
  blocks: HighlightBlock[]
}

export function groupBlocks(blocks: HighlightBlock[], groupBy: ComposeGroupBy): ComposeGroup[] {
  const safe = Array.isArray(blocks) ? blocks.filter(b => b && b.id && b.filePath) : []
  if (safe.length === 0) return []
  if (groupBy === 'none') return [{ label: '', blocks: safe }]
  const map = new Map<string, HighlightBlock[]>()
  for (const b of safe) {
    const k = groupLabel(b, groupBy)
    const arr = map.get(k)
    if (arr) arr.push(b)
    else map.set(k, [b])
  }
  // 日期分组按倒序（最近在前）更符合直觉；主题分组按名称
  const keys = Array.from(map.keys()).sort((a, b) =>
    groupBy === 'date' ? b.localeCompare(a) : a.localeCompare(b))
  return keys.map(k => ({ label: k, blocks: map.get(k) || [] }))
}

/** 纯函数：把块渲染成成文 Markdown（便于单测与预览复用） */
export function buildArticleMarkdown(blocks: HighlightBlock[], opts: ComposeOptions): string {
  const title = (opts.title || '').trim() || '未命名成文'
  const safe = Array.isArray(blocks) ? blocks.filter(b => b && b.id && b.filePath) : []
  const lines: string[] = [generatedFrontmatter('article').trimEnd(), '']
  lines.push(`# ${title}`, '')
  lines.push(`> 由 ${safe.length} 个高亮块一键成文 · ${safeDate(Math.floor(Date.now() / 1000))}`, '')
  lines.push('---', '')

  for (const g of groupBlocks(safe, opts.groupBy)) {
    if (g.label) lines.push(`## ${g.label}`, '')
    for (const b of g.blocks) {
      const fileName = (b.filePath || '').split('/').pop() || b.filePath
      // 嵌入引用：点击即跳转原文对应高亮块
      lines.push(`![[${b.filePath}#^${b.id}]]`, '')

      if (opts.template !== 'compact' && opts.includeQuote) {
        const content = safeContent(b).trim()
        if (content) lines.push(toBlockQuote(content), '')
      }

      const tags = normalizeTags(b.tags)
      const meta: string[] = [`[[${b.filePath}|${fileName}]]`]
      const th = safeThemeName(b)
      if (th) meta.push(`主题：${th}`)
      meta.push(`创建于 ${safeDate(b.createdAt)}`)
      if (tags.length) meta.push(tags.map(t => `#${t}`).join(' '))
      lines.push(`— 来源：${meta.join(' · ')}`, '')

      if (opts.template === 'research') {
        lines.push('**备注：**', '')
        lines.push('- ', '')
      }
    }
  }
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n'
}

/** 落盘公共段：确保工坊目录存在 → 重名去重 → 写入。两套成文共用 */
async function writeWorkshopNote(
  app: App,
  plugin: any,
  title: string,
  markdown: string
): Promise<TFile | null> {
  const folder: string = plugin?.settings?.workshopFolder || DEFAULT_WORKSHOP_FOLDER
  try {
    if (!app.vault.getAbstractFileByPath(folder)) {
      await app.vault.createFolder(folder)
    }
  } catch (e) {
    /* 目录已存在时忽略 */
    swallow('services/composeService:silent', e)
  }

  const base = ((title || '').trim() || '未命名成文').replace(/[\\/:*?"<>|]/g, '_')
  let path = `${folder}/${base}.md`
  let i = 2
  while (app.vault.getAbstractFileByPath(path)) {
    path = `${folder}/${base} (${i}).md`
    i++
  }

  return app.vault.create(path, markdown)
}

/** 落盘：写入工坊目录并自动重名去重 */
export async function createArticleFile(
  app: App,
  plugin: any,
  blocks: HighlightBlock[],
  opts: ComposeOptions
): Promise<TFile | null> {
  const file = await writeWorkshopNote(app, plugin, opts.title, buildArticleMarkdown(blocks, opts))
  if (file) new Notice(`已生成《${file.basename}》（${blocks.length} 个高亮块）`)
  return file
}

// ─────────────────────────── 成书 2.0 ───────────────────────────

export interface ComposeBookOptions {
  title: string
  /** 每块加一级小标题（`## 01 主题 · 首句`） */
  headings: boolean
  /** 前面加目录（块数 ≥ 3 时才给，两块的文章不需要目录） */
  toc: boolean
  /** 摘录原文 */
  includeQuote: boolean
  /** 来源用脚注（文末统一列）而不是每块一行 */
  footnotes: boolean
}

export const COMPOSE_BOOK_DEFAULTS: ComposeBookOptions = {
  title: '',
  headings: true,
  toc: true,
  includeQuote: true,
  footnotes: true,
}

/**
 * 目录 / 小标题用的条目名：优先主题，其次首句截断。
 * 主题与首句都给时用「主题 · 首句」——只给主题的话，同一主题下多块在目录里会长得一模一样。
 */
export function bookItemLabel(block: HighlightBlock, index: number): string {
  const theme = safeThemeName(block)
  const text = safeContent(block).replace(/\s+/g, ' ').trim()
  const snippet = text.length > 24 ? text.slice(0, 24) + '…' : text
  if (theme && snippet) return `${theme} · ${snippet}`
  if (theme) return theme
  if (snippet) return snippet
  return `第 ${index + 1} 块`
}

/**
 * 成书 Markdown（纯函数：预览与落盘共用同一份，避免"预览一套、生成另一套"）。
 * 顺序 = 传入顺序；本函数不排序、不分组。
 */
export function buildBookMarkdown(blocks: HighlightBlock[], opts: ComposeBookOptions): string {
  const title = (opts.title || '').trim() || '未命名成书'
  const list = Array.isArray(blocks) ? blocks.filter(b => b && b.id && b.filePath) : []
  if (list.length === 0) return `# ${title}\n\n> 还没有选中的高亮块。\n`
  const pad = (n: number) => String(n).padStart(2, '0')
  const lines: string[] = [generatedFrontmatter('book').trimEnd(), '']
  lines.push(`# ${title}`, '')
  lines.push(`> 由 ${list.length} 个高亮块成书 · ${safeDate(Math.floor(Date.now() / 1000))}`, '')
  lines.push('---', '')

  if (opts.toc && list.length >= 3) {
    lines.push('## 目录', '')
    list.forEach((b, i) => lines.push(`${i + 1}. ${bookItemLabel(b, i)}`))
    lines.push('')
  }

  list.forEach((b, i) => {
    const label = bookItemLabel(b, i)
    if (opts.headings) lines.push(`## ${pad(i + 1)} ${label}`, '')
    lines.push(`![[${b.filePath}#^${b.id}]]`, '')

    if (opts.includeQuote) {
      const content = safeContent(b).trim()
      if (content) lines.push(toBlockQuote(content), '')
    }

    const fileName = (b.filePath || '').split('/').pop() || b.filePath
    if (opts.footnotes) {
      lines.push(`— 来源：[^${i + 1}]`, '')
    } else {
      const meta: string[] = [`[[${b.filePath}|${fileName}]]`]
      const th = safeThemeName(b)
      if (th) meta.push(`主题：${th}`)
      meta.push(`创建于 ${safeDate(b.createdAt)}`)
      lines.push(`— 来源：${meta.join(' · ')}`, '')
    }
  })

  if (opts.footnotes) {
    lines.push('## 来源', '')
    list.forEach((b, i) => {
      const fileName = (b.filePath || '').split('/').pop() || b.filePath
      const th = safeThemeName(b)
      const parts: string[] = [`[[${b.filePath}|${fileName}]]`]
      if (th) parts.push(`主题：${th}`)
      parts.push(`创建于 ${safeDate(b.createdAt)}`)
      lines.push(`[^${i + 1}]: ${parts.join(' · ')}`)
    })
    lines.push('')
  }

  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n'
}

/** 成书落盘：同一套工坊目录与重名规则 */
export async function createBookFile(
  app: App,
  plugin: any,
  blocks: HighlightBlock[],
  opts: ComposeBookOptions
): Promise<TFile | null> {
  const file = await writeWorkshopNote(app, plugin, opts.title, buildBookMarkdown(blocks, opts))
  if (file) new Notice(`已成书《${file.basename}》（${blocks.length} 块，带目录与来源）`)
  return file
}
