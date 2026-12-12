import { App, TFile } from 'obsidian'
import { perfNow, markPerf } from '../utils/perf'
import { HL_START, calloutDepth } from '../core/anchorGuard'

/**
 * 判定「这一行就是自己的锚点行」：形如 `^hl-xxx`，允许前面有任意层 `>` 引用前缀与空白。
 *
 * 与旧正则 `^(?:\>\s*)*\^<id>\s*$` 等价，但：
 *  - 不需要为每个块 id 现编译一条正则（也没有转义问题，id 里有 `.` `+` 等字符同样安全）；
 *  - 逐字符比较，命中/不命中都在 O(行长度) 内，不会触发正则引擎的 backtrack 分支。
 *
 * 调用方传入的 line 必须已经 trim 过。
 */
function isOwnedAnchorLine(trimmedLine: string, expected: string): boolean {
  if (!trimmedLine) return false
  const expectedLen = expected.length
  if (trimmedLine.length < expectedLen) return false
  // 跳过所有 `>` 引用前缀（`>` 后可跟空白）
  let i = 0
  while (i < trimmedLine.length && trimmedLine.charCodeAt(i) === 62 /* > */) {
    i++
    while (i < trimmedLine.length) {
      const c = trimmedLine.charCodeAt(i)
      if (c === 32 || c === 9) i++
      else break
    }
  }
  if (trimmedLine.length - i !== expectedLen) return false
  return trimmedLine.startsWith(expected, i)
}

/**
 * 在文件正文（按行数组）里按「块锚点 ^hl-<id>」定位高亮块的 callout 区段。
 * 不依赖 block.lineNumber，也不依赖旧格式 [id::] 元数据。
 * 返回 { calloutStart, calloutEnd }：calloutStart 为 `> [!highlight` 起始行（支持任意嵌套层级），
 * calloutEnd 为锚点行 `^hl-<id>`（块的最后一行的索引）。找不到返回 {-1,-1}。
 *
 * 纯函数、零副作用，便于单元测试（见 build-config/test/scanService.test.ts）。
 */
export function findCalloutRangeInFile(
  lines: string[],
  blockId: string
): { calloutStart: number; calloutEnd: number } {
  const NOT_FOUND = { calloutStart: -1, calloutEnd: -1 }
  if (!Array.isArray(lines) || lines.length === 0) return NOT_FOUND

  // 归一化：去掉前导 ^（调用方可能传 `^hl-xxx` 或 `hl-xxx`）
  const id = (blockId || '').replace(/^\^/, '')

  // 1) 先按锚点行 `^hl-<id>`（可能带前导空白 / 前导 `>`）定位
  //
  // ⚠️ 严格匹配（BUG 修复）：原实现用 `t.endsWith('^'+id)`，会把**别的笔记里引用该块的正文行**
  // 也判成锚点，例如 `参见 ^hl-abc` 或 `![[笔记#^hl-abc]]`。
  // 后果极严重：findBlockFileAnywhere 按 getMarkdownFiles() 顺序返回首个命中文件 → 命中「引用方」文件，
  // 随后向上回溯 callout 合成伪造 range，上层 unwrapCallout 会**删/改错误文件的正文**。
  // 因此必须要求：该行去掉空白与 callout 前缀 `>` 之后，整行**就是**锚点。
  //
  // E-1（2026-12-06）：原来严格 / 宽松 / 旧格式是三个独立的全文循环，找不到时要扫三遍。
  // 现在合并成一遍：严格命中立刻 break（优先级最高，位置无关），宽松与旧格式顺带记下首个候选，
  // 最后按 严格 > 宽松 > 旧格式 取值 —— 与原来逐条等价的优先级，但「找不到」这条路径只扫一遍。
  //
  // 同时把严格匹配从「每次调用现建一条 RegExp」改成逐字符判定（isOwnedAnchorLine）：
  // 锚点行本来就是「> 前缀 + ^id」，没必要为每个块 id 编译正则，也省掉一次转义。
  const looseSuffix = `^${id}`
  const legacyNeedle = `id:: ${id}`
  const expectedAnchor = `^${id}`
  let anchorLine = -1
  let looseLine = -1
  let legacyLine = -1
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i] || ''
    const t = raw.trim()
    if (isOwnedAnchorLine(t, expectedAnchor)) {
      anchorLine = i
      break
    }
    // 1b) 宽松兜底：历史数据里锚点可能写在 callout 内容行行尾（如 `> 正文内容 ^hl-abc`）。
    // 仅当行首为 `>`（即确实位于 callout 内）才认，避免再次误命中引用方的正文行。
    if (looseLine < 0 && t.startsWith('>') && t.endsWith(looseSuffix)) looseLine = i
    // 1c) 兜底：旧格式 `id:: hl-<id>` 元数据（兼容历史数据）
    if (legacyLine < 0 && raw.includes(legacyNeedle)) legacyLine = i
  }
  if (anchorLine < 0) anchorLine = looseLine >= 0 ? looseLine : legacyLine

  if (anchorLine < 0) return NOT_FOUND

  // RH4（2026-11-20）：向上回溯最近的**同层** callout 起始行。
  // 跳过更深的 `[!highlight`（那是嵌套子块），遇到更浅的说明锚点不在 callout 内。
  const anchorDepth = calloutDepth(lines[anchorLine] || '')
  let calloutStart = -1
  for (let i = anchorLine; i >= 0; i--) {
    const t = (lines[i] || '').trim()
    if (!HL_START.test(t)) continue
    // 历史宽松格式（锚点行没有 > 前缀）：无法判断深度，回退为"最近一个 callout"
    if (anchorDepth > 0) {
      const d = calloutDepth(lines[i] || '')
      if (d > anchorDepth) continue
      if (d < anchorDepth) break
    }
    calloutStart = i
    break
  }
  if (calloutStart < 0) return NOT_FOUND

  return { calloutStart, calloutEnd: anchorLine }
}

/**
 * 全库搜索含 ^<id> 锚点的文件，兜底定位被移动/重命名的高亮块（极少触发，仅用于 filePath 滞后场景）。
 * 纯函数（仅依赖传入 app 的 vault 读取），便于测试。
 */
export async function findBlockFileAnywhere(
  app: App,
  blockId: string
): Promise<{ file: TFile; range: { calloutStart: number; calloutEnd: number } } | null> {
  // 计时点：这里是 O(文件数) 的全库兜底读盘，幽灵块多时会成为灾难级瓶颈
  const t0 = perfNow()
  let scanned = 0
  try {
    const id = (blockId || '').replace(/^\^/, '')
    const expectedAnchor = `^${id}`
    const legacyNeedle = `id:: ${id}`
    const files = app.vault.getMarkdownFiles()
    for (const file of files) {
      scanned++
      let content = ''
      try {
        // E-1b（2026-12-06）：与 buildAnchorIndex 同口径走 cachedRead，别为一次兜底定位重复读盘。
        content = await app.vault.cachedRead(file)
      } catch {
        continue
      }
      // E-1b（2026-12-06）：先做一次 O(字符数) 的 substring 预筛。
      // 绝大多数字符里根本没有这个锚点，原实现却照样 split('\n') 出一整个行数组、
      // 再逐行 trim 后才判断不命中 —— 全库兜底时这部分纯属浪费。
      // 两种命中格式都覆盖：严格/宽松都要含 `^<id>`，旧格式要含 `id:: <id>`。
      if (!content.includes(expectedAnchor) && !content.includes(legacyNeedle)) continue
      const lines = content.split('\n')
      const range = findCalloutRangeInFile(lines, id)
      if (range.calloutStart !== -1) {
        return { file, range }
      }
    }
    return null
  } finally {
    markPerf('定位·全库兜底搜索', perfNow() - t0, `读了 ${scanned} 个文件`)
  }
}

/**
 * 一次全库扫描，建立「块锚点 id → 所在文件路径」索引（2026-12-06 · 02-6）。
 *
 * 为什么需要：清理幽灵块时，filePath 失效的块原本逐个调 findBlockFileAnywhere，
 * 每个块都把全库读一遍 —— 一篇 20 块的笔记被删，就是 20 × 全库文件数 次小文件读取。
 * 这里改成一次并发扫描建表，之后所有待核对块都查 Map，复杂度从「块数 × 全库」降到「一次全库」。
 *
 * 口径与 findCalloutRangeInFile 严格一致：只认「整行就是一个 ^hl-xxx 锚点」。
 * 宽松的「行尾带锚点」若也算，命中会把引用方文件当成源文件（见本文件开头 2026-10-22 注释）。
 */
export async function buildAnchorIndex(
  app: App,
  opts: { concurrency?: number } = {}
): Promise<Map<string, string>> {
  const t0 = perfNow()
  const files = app.vault.getMarkdownFiles()
  const out = new Map<string, string>()
  const concurrency = Math.max(1, opts.concurrency ?? 8)
  let cursor = 0
  let scanned = 0

  const worker = async (): Promise<void> => {
    for (;;) {
      const i = cursor++
      if (i >= files.length) return
      const file = files[i]
      scanned++
      let content = ''
      try {
        // cachedRead：走 Obsidian 正文缓存，不重复读盘
        content = await app.vault.cachedRead(file)
      } catch {
        continue
      }
      // 允许嵌套：`> ^hl-x` 与 `> > ^hl-x` 都要命中，故用 (?:>\s*)+ 而不是 >+\s*
      const re = /^(?:>\s*)+\^(hl-[A-Za-z0-9_-]+)\s*$/gm
      let m: RegExpExecArray | null
      while ((m = re.exec(content)) !== null) {
        const id = m[1]
        if (!out.has(id)) out.set(id, file.path)
      }
    }
  }

  try {
    await Promise.all(Array.from({ length: concurrency }, () => worker()))
    return out
  } finally {
    markPerf('清理·建锚点索引', perfNow() - t0, '扫了 ' + scanned + ' 个文件，' + out.size + ' 个锚点')
  }
}
