import { countTextWords } from '../../../utils/wordCountCore.ts'

export type SettingPreviewKind = 'h1' | 'h2' | 'h3' | 'li' | 'quote' | 'p'

export interface SettingPreviewBlock {
  kind: SettingPreviewKind
  text: string
}

/** 新作品 / 首次写设定的骨架：只给结构提示，不塞假内容 */
export function defaultSettingContent(): string {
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
