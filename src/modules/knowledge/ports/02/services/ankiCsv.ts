/**
 * Anki 导入用 CSV（V1-B，2026-12-07）
 *
 * 为什么是 CSV 而不是 .apkg：.apkg 是 SQLite + 媒体包，得引第三方库并预打包模板；
 * CSV 是 Anki「导入文件」的直接入口（正面 / 背面 / 标签三列），零依赖、可先看清内容再导。
 *
 * 三条实务规则（踩过就知道）：
 *   1. 单元格内含逗号 / 引号 / 换行必须整格加引号，内部引号双写——否则 Anki 会把一条拆成两条；
 *   2. 不加 BOM：Anki 不认 BOM，会把首格变成 "\uFEFF正面"；Excel 想看中文请用「数据→从文本」导入；
 *   3. 标签列用空格分隔且不带 #（Anki 标签语法），保留 # 会进标签名。
 */
import { HighlightBlock } from '../types'
import { safeTags } from '../core/schemaGuards'

export interface AnkiCsvOptions {
  /** 首行写「正面,背面,标签」。Anki 导入时取消勾「第一行是字段名」即可 */
  includeHeader?: boolean
  /** 正面取首句时的截断长度 */
  maxFrontChars?: number
}

const DEFAULT_MAX_FRONT = 60

function text(v: unknown): string {
  return typeof v === 'string' ? v : v == null ? '' : String(v)
}

/** CSV 单元格转义：含 , " 或换行才加引号，内部 " 双写 */
export function csvCell(value: unknown): string {
  const s = text(value)
  if (/[",\r\n]/.test(s)) return '"' + s.replace(/"/g, '""') + '"'
  return s
}

/** 正面：优先用户标题，其次首句（压平换行、超长截断） */
export function ankiFront(block: HighlightBlock, maxChars = DEFAULT_MAX_FRONT): string {
  // 脏数据铁律：只有字符串才算标题/主题，数字 123 不是「标题 123」
  const rawTitle = (block as any).title
  const title = typeof rawTitle === 'string' ? rawTitle.trim() : ''
  if (title) return title
  const flat = text(block.content).replace(/\s+/g, ' ').trim()
  if (!flat) return '（无内容）'
  return flat.length > maxChars ? flat.slice(0, maxChars) + '…' : flat
}

/**
 * 背面：正文 + 备注 + 来源。
 * 正文换行保留（Anki 会把换行当软换行），来源给「文件名 · 主题」，不给绝对路径。
 */
export function ankiBack(block: HighlightBlock): string {
  const parts: string[] = []
  const content = text(block.content).trim()
  parts.push(content)

  const note = text((block as any).note).trim()
  if (note) parts.push(`备注：${note}`)

  const fileName = text(block.fileName) || text(block.filePath)
  const rawTheme = block.theme
  const theme = typeof rawTheme === 'string' ? rawTheme.trim() : ''
  const meta: string[] = []
  if (fileName) meta.push(`来源：${fileName}`)
  if (theme) meta.push(`主题：${theme}`)
  if (meta.length) parts.push(meta.join(' · '))

  return parts.filter(Boolean).join('\n\n')
}

/** 标签：去 # 、去空、空格连接（Anki 语法） */
export function ankiTags(block: HighlightBlock): string {
  return safeTags(block)
    .map(t => String(t).replace(/^#+/, '').trim())
    .filter(Boolean)
    .join(' ')
}

/** 纯函数：生成完整 CSV 文本（以 \n 结尾，Anki 与 Excel 都吃） */
export function buildAnkiCsv(blocks: HighlightBlock[], opts: AnkiCsvOptions = {}): string {
  const list = Array.isArray(blocks) ? blocks.filter(b => b && b.id) : []
  const maxFront = opts.maxFrontChars && opts.maxFrontChars > 0 ? opts.maxFrontChars : DEFAULT_MAX_FRONT
  const rows: string[] = []
  if (opts.includeHeader !== false) rows.push('正面,背面,标签')
  for (const b of list) {
    rows.push([csvCell(ankiFront(b, maxFront)), csvCell(ankiBack(b)), csvCell(ankiTags(b))].join(','))
  }
  return rows.join('\n') + '\n'
}
