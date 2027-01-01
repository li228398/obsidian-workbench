import { countTextWords } from '../../../utils/wordCountCore.ts'

export type SettingPreviewKind = 'h1' | 'h2' | 'h3' | 'li' | 'quote' | 'p'

export type SettingTemplateKind = 'fiction' | 'review'

export interface SettingPreviewBlock {
  kind: SettingPreviewKind
  text: string
}

/** 创作骨架：世界规则、人物关系、时间线与禁忌 */
export function fictionSettingContent(): string {
  return [
    '# 核心设定',
    '',
    '> 写正文前先在这里定住世界规则、人物与关键事实；写每一章时回来对一下，避免前后矛盾。',
    '',
    '## 一句话核心',
    '- ',
    '',
    '## 世界与规则',
    '- ',
    '',
    '## 人物与关系',
    '- ',
    '',
    '## 地点 / 组织 / 关键物件',
    '- ',
    '',
    '## 术语与称谓',
    '- ',
    '',
    '## 时间线与已定事实',
    '- ',
    '',
    '## 禁忌与待确认',
    '- ',
    '',
  ].join('\n')
}

/** 综述骨架：汇总仓库笔记时先定主题、边界、论点、证据与口径 */
export function reviewSettingContent(): string {
  return [
    '# 核心设定',
    '',
    '> 写正文前先在这里定住综述的主题、范围、论点与来源口径；每写一章回来对一下，避免跑题或口径打架。',
    '',
    '## 主题与核心问题',
    '- 这篇综述想回答什么？读完最该带走的一句话是：',
    '',
    '## 范围与边界',
    '- 纳入哪些笔记 / 时间 / 主题：',
    '- 先不展开的相邻话题：',
    '',
    '## 核心论点',
    '- ',
    '',
    '## 结构与论证顺序',
    '- 每一章回答哪个小问题、用哪些材料支撑：',
    '',
    '## 证据与资料来源',
    '- 主要笔记 / 高亮块入口：',
    '- 一手材料、二手观点与待核实项：',
    '',
    '## 关键概念与口径',
    '- 术语定义、统计口径、时间范围、译名统一：',
    '',
    '## 争议、反例与空白',
    '- 不同观点 / 反例 / 还没答案的问题：',
    '',
    '## 引用与更新约定',
    '- 引用方式（自然引用 / 摘录）与推翻旧结论时要同步改的地方：',
    '',
  ].join('\n')
}

/** 新作品 / 首次写设定的骨架：只给结构提示，不塞假内容 */
export function defaultSettingContent(kind: SettingTemplateKind = 'fiction'): string {
  return kind === 'review' ? reviewSettingContent() : fictionSettingContent()
}

export function settingWordCount(raw: string): number {
  try { return countTextWords(String(raw || '')) } catch { return 0 }
}

/**
 * 把设定 Markdown 变成侧栏可读的轻量结构：
 * 只认标题 / 列表 / 引用 / 普通段落，不执行 HTML，不改原文。
 * 首个 `# 核心设定` 标题与侧栏标题重复，直接略过。
 */
export function parseSettingPreview(raw: string): SettingPreviewBlock[] {
  const lines = String(raw || '').replace(/\r\n?/g, '\n').split('\n')
  const out: SettingPreviewBlock[] = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].replace(/\s+$/, '')
    const trimmed = line.trim()
    if (!trimmed) continue
    const heading = /^(#{1,3})\s+(.+)$/.exec(trimmed)
    if (heading) {
      const level = heading[1].length
      const text = heading[2].trim()
      if (level === 1 && i === 0 && /^核心设定$/.test(text)) continue
      out.push({ kind: level === 1 ? 'h1' : level === 2 ? 'h2' : 'h3', text })
      continue
    }
    if (/^[-*+]$/.test(trimmed)) continue
    const bullet = /^[-*+]\s+(.*)$/.exec(trimmed)
    if (bullet) {
      const text = bullet[1].trim()
      if (text) out.push({ kind: 'li', text })
      continue
    }
    const quote = /^>\s*(.*)$/.exec(trimmed)
    if (quote) {
      const text = quote[1].trim()
      if (text) out.push({ kind: 'quote', text })
      continue
    }
    out.push({ kind: 'p', text: trimmed })
  }
  return out
}
