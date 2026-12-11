import { App, TFile } from 'obsidian'
import { HL_START } from '../core/anchorGuard'

/**
 * 高亮块「格式体检」（只读，2026-11-27）。
 *
 * 背景：用户报告三类格式病 —— ① 有正文却显示空/压扁 ② `[!highlight` 头缺损
 * ③ 锚点与下一行紧挨。现有自检只认标准写法，坏在识别规则本身时要么扫不到、
 * 要么扫到了只能删。本模块**只诊断不改文件**：给每类问题列出文件 + 行号 + 原因，
 * 供用户先摸清底数，再决定要不要做「逐条修复 + 可撤销」。
 *
 * 零副作用：不写文件、不改缓存、不弹窗，只返回结构化结果。
 */

export type FormatIssueKind =
  | 'anchor-before-content'   // 锚点在正文前 → 其后正文被 parse 丢弃
  | 'content-missing-quote'   // callout 头之后紧跟无 `>` 前缀的正文行 → 正文被截断
  | 'header-missing-bracket'  // `[!highlight-主题` 缺闭合 `]`
  | 'header-missing-quote'    // `[!highlight...]` 行首缺 `>` → 插件扫描不认
  | 'anchor-no-blank-after'   // 锚点独占行后紧跟非空行 → Obsidian 原生可能不注册该块

export interface FormatIssue {
  kind: FormatIssueKind
  line: number          // 1-based，问题所在行
  detail: string        // 一行中文说明
}

/** 修复结果：fixed = 插入的空行数。 */
export interface AnchorSpacingFix {
  content: string
  fixed: number
}

export interface FormatAuditResult {
  file: string
  issues: FormatIssue[]
}

const HL_BODY = /^>\s*(?:>\s*)*\[!highlight(?:-([^\]]+))?\]/i
const HL_LOOSE = /\[!highlight/i
const ANCHOR_ANY = /^\s*(?:>\s*)*\^hl-[A-Za-z0-9_-]+\s*$/

/** 跳过代码围栏与 HTML 注释里的「示例 callout」（与 storage.buildNonContentMask 同口径）。 */
function buildSkipMask(lines: string[]): boolean[] {
  const skip = new Array<boolean>(lines.length).fill(false)
  let inFence = false
  let inHtml = false
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (/^\s*(```|~~~)/.test(line)) { inFence = !inFence; skip[i] = true; continue }
    if (inFence) { skip[i] = true; continue }
    if (!inHtml && line.includes('<!--')) inHtml = !line.includes('-->')
    else if (inHtml && line.includes('-->')) inHtml = false
    if (inHtml) { skip[i] = true; continue }
  }
  return skip
}

/**
 * 纯函数：检查一段笔记正文的格式问题。供单测直接调用，也供命令扫描复用。
 * 只认「看起来像高亮块」的行，不碰正常 Markdown。
 */
export function inspectFormatIssues(content: string): FormatIssue[] {
  const lines = content.split('\n')
  const skip = buildSkipMask(lines)
  const issues: FormatIssue[] = []
  const push = (kind: FormatIssueKind, i: number, detail: string) =>
    issues.push({ kind, line: i + 1, detail })

  for (let i = 0; i < lines.length; i++) {
    if (skip[i]) continue
    const raw = lines[i]
    const t = raw.trim()

    // ── ② 头缺损 ─────────────────────────────────────────────────
    // 缺 `>`：行首就是 `[!highlight...`，插件所有扫描都不认
    if (/^\[!highlight/i.test(t)) {
      push('header-missing-quote', i, 'callout 头缺行首 `>`，插件无法识别为高亮块')
      continue
    }
    // 缺 `]`：有 `>` 前缀和 `[!highlight` 但有主体、却找不到闭合 `]`
    if (HL_START.test(t) && !HL_BODY.test(t)) {
      push('header-missing-bracket', i, 'callout 头缺闭合 `]`，主题无法解析')
      continue
    }

    // ── ① 空块风险：锚点之后还有正文（被 parse 丢弃）──────────────
    // 正常格式是「头 → 正文 → 锚点」；锚点提前时，其后的 `>` 正文行会被 parse 截断。
    if (ANCHOR_ANY.test(t)) {
      const next = lines[i + 1]
      if (next !== undefined && next.trim() && !skip[i + 1]) {
        const nt = next.trim()
        if (nt.startsWith('>') && !ANCHOR_ANY.test(nt) && !HL_START.test(nt)) {
          push('anchor-before-content', i, '锚点出现在正文之前，其后的正文会被解析丢弃（显示为空块）')
        } else {
          // ── ③ 锚点后紧跟非空行（Obsidian 原生可能不注册）────────────
          push('anchor-no-blank-after', i, '锚点行后紧跟内容，Obsidian 原生可能不注册此块（块引用定位失败）')
        }
      }
      continue
    }

    // ── ① 空块风险：callout 头之后紧跟无 `>` 正文行 ───────────────
    if (HL_START.test(t) && HL_BODY.test(t)) {
      const headDepth = (t.match(/^>\s*/) || [''])[0].length
      let j = i + 1
      while (j < lines.length && (skip[j] || lines[j].trim() === '')) j++
      if (j < lines.length) {
        const following = lines[j]
        if (following.trim() && !following.trim().startsWith('>') && !ANCHOR_ANY.test(following.trim())) {
          push('content-missing-quote', i, `callout 头之后第 ${j - i} 行正文缺 \`>\` 前缀，正文会被截断（显示为空/压扁）`)
        }
      }
      void headDepth
    }
  }
  return issues
}

/**
 * 2026-12-02：给「锚点行后紧跟非空外部内容」补一个空行（防误操作护栏）。
 * 与 inspectFormatIssues 的 anchor-no-blank-after 同口径：
 *   · 代码围栏 / HTML 注释里的示例不动；
 *   · 锚点后若还是 `>` 正文（anchor-before-content，另一种病）不动，避免把块拆坏；
 *   · 已有空行不动；纯函数，不改传入字符串。
 */
export function fixAnchorSpacing(content: string): AnchorSpacingFix {
  const lines = content.split('\n')
  const skip = buildSkipMask(lines)
  let fixed = 0
  for (let i = 0; i < lines.length - 1; i++) {
    if (skip[i] || !ANCHOR_ANY.test(lines[i].trim())) continue
    const next = lines[i + 1]
    if (!next || !next.trim() || skip[i + 1]) continue
    const nt = next.trim()
    // 锚点后还是 `>` 正文 = 锚点放错位置，不该用空行掩盖
    if (nt.startsWith('>') && !ANCHOR_ANY.test(nt) && !HL_START.test(nt)) continue
    lines.splice(i + 1, 0, '')
    i++
    fixed++
  }
  return { content: lines.join('\n'), fixed }
}

/** 全库只读体检查找格式问题。default 只查 md；返回有问题的文件列表（按路径排序）。 */
export async function auditAllFormatIssues(app: App): Promise<FormatAuditResult[]> {
  const files = app.vault.getMarkdownFiles().filter((f: TFile) => f instanceof TFile)
  const out: FormatAuditResult[] = []
  for (const file of files) {
    let content: string
    try { content = await app.vault.read(file) } catch { continue }
    const issues = inspectFormatIssues(content)
    if (issues.length) out.push({ file: file.path, issues })
  }
  return out.sort((a, b) => a.file.localeCompare(b.file))
}

/** 把结果格式化成 Notice 文案：总数 + 前几个文件 + 行号，避免一次刷屏。 */
export function summarizeFormatAudit(results: FormatAuditResult[], maxFiles = 8): string {
  const total = results.reduce((n, r) => n + r.issues.length, 0)
  if (!total) return '✅ 格式体检：未发现三类格式问题（正文缺 > / 头缺损 / 锚点紧挨）'
  const kindCount = new Map<FormatIssueKind, number>()
  for (const r of results) for (const it of r.issues) kindCount.set(it.kind, (kindCount.get(it.kind) ?? 0) + 1)
  const kinds = [...kindCount.entries()].map(([k, n]) => `${k} ${n}`).join('、')
  const lines = results.slice(0, maxFiles).map(
    (r) => `· ${r.file}（${r.issues.map((i) => `L${i.line}`).join(', ')}）`,
  )
  const more = results.length > maxFiles ? `\n… 还有 ${results.length - maxFiles} 个文件` : ''
  return `⚠️ 格式体检：${results.length} 个文件 / ${total} 处问题\n${kinds}\n${lines.join('\n')}${more}\n（只读检查，未修改任何文件）`
}
