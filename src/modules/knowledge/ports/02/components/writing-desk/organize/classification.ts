// 整理台 · A 区长期分类参考（纯逻辑，不 import obsidian，可单测）。
// ------------------------------------------------------------------
// 只读扫描 A永久笔记 的文件夹/文件结构：
//   1. 建一棵可浏览的分类树（编号 + 名称 + 直属文件数）
//   2. 校验同父级下的「同号冲突」与「编号漂移」（如 12.1 下挂了 13.1.1）
//   3. 读取 vault 根的「编号修正记录.txt」（如有），把修正记录单独列出
//   4. 为 D 区条目的「建议归属」匹配已有文件夹；匹配不到则标记为「建议新建」
// 全部解析/校验都是纯函数；组件只负责把 vault 文件路径与记录文本喂进来。

export const CLASSIFICATION_A_ROOT = 'A永久笔记'
export const CLASSIFICATION_CORRECTION_FILE = '编号修正记录.txt'

export interface ClassificationFolderNode {
  /** 相对 A 根目录的路径；A 根自身为 '' */
  relPath: string
  /** 目录名（A 根为根名） */
  name: string
  /** 目录名开头的编号（如 12、12.1），无编号为 undefined */
  number?: string
  children: ClassificationFolderNode[]
  /** 直属本目录的 markdown 文件（相对 A 根目录） */
  files: string[]
}

export interface NumberingIssue {
  kind: 'duplicate-number' | 'prefix-mismatch'
  number: string
  parentRel: string
  paths: string[]
  message: string
}

export interface ClassificationCorrection {
  raw: string
  from?: string
  to?: string
  note?: string
  /** 记录内部分节标题，如「A 命名瑕疵修正 (19 项)」 */
  section?: string
  /** 仅 A 区命名修正会核对：新名是否已能在 A 区找到（true/false）；B 目录重排等不核对为 undefined */
  applied?: boolean
}

export interface ClassificationReference {
  root: string
  tree: ClassificationFolderNode
  folderPaths: string[]
  filePaths: string[]
  folderCount: number
  fileCount: number
  issues: NumberingIssue[]
  corrections: ClassificationCorrection[]
  generatedAt: number
}

export type SuggestionStatus = 'existing' | 'new' | 'empty'

export interface SuggestionResolution {
  suggested: string
  status: SuggestionStatus
  /** 相对 A 根的文件夹路径；空字符串代表 A 根 */
  targetRel: string
  /** A 根下的完整文件夹路径 */
  targetFolder: string
  message: string
}

export function normRelPath(raw: string | undefined | null): string {
  return String(raw ?? '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/^\/+|\/+$/g, '')
    .replace(/\/{2,}/g, '/')
}

/** 取目录/文件名开头的点分编号：`12.1中国行政` → `12.1`；无编号返回 undefined。 */
export function parseNumberPrefix(name: string): string | undefined {
  const m = String(name ?? '').trim().match(/^(\d+(?:\.\d+)*)(?=$|[^\d.])/)
  return m ? m[1] : undefined
}

/** 去掉开头编号后的标题；文件名顺带去掉 .md。 */
export function stripNumberPrefix(name: string): string {
  const base = String(name ?? '').replace(/\.md$/i, '').trim()
  // 只剥「点分编号（12.1中国行政 / 12.1.2 秦汉）」或「数字后带分隔符（12 历史）」；
  // 不剥「1980年代的国力」这类年份开头标题。
  const stripped = base.replace(/^(?:\d+(?:\.\s*\d+)+|\d+(?=[.\s、_-]))[.\s、_-]*/, '').trim()
  return stripped || base
}

/** 编号修正记录：按 `-- 分节标题 --` 分段，跳过装饰线 / 同步说明，识别箭头改名。 */
export function parseCorrections(text: string): ClassificationCorrection[] {
  const out: ClassificationCorrection[] = []
  let section: string | undefined
  for (const rawLine of String(text ?? '').split(/\r?\n/)) {
    const raw = rawLine.trim()
    if (!raw || raw.startsWith('#')) continue
    const sec = raw.match(/^--\s*(.+?)\s*--$/)
    if (sec) {
      section = sec[1].trim()
      continue
    }
    if (/^=+\s*.*\s*=+$/.test(raw)) continue
    if (/^wikilink\s*同步受影响文件数/i.test(raw)) continue
    const m = raw.match(/^(.+?)\s*(?:->|=>|→|改为|修正为)\s*(.+?)\s*$/)
    if (m) {
      const from = m[1].trim().replace(/^\/+|\/+$/g, '')
      let toRaw = m[2].trim().replace(/^\/+|\/+$/g, '')
      let note: string | undefined
      // 仅把常见说明性尾括号当备注，避免误吃文件名里自带的（A）/（B）等级
      const tail = toRaw.match(/^(.*?)\s*[（(]([^（()）]{1,12})[）)]\s*$/)
      if (tail && /^(更名|重命名|改名|合并|拆分|移动|删除|修正|归档)/.test(tail[2].trim())) {
        toRaw = tail[1].trim()
        note = tail[2].trim()
      }
      out.push({ raw, from: from || undefined, to: toRaw || undefined, note, section })
    } else {
      out.push({ raw, section })
    }
  }
  return out
}

function sortNames(a: string, b: string): number {
  return a.localeCompare(b, 'zh-CN', { numeric: true, sensitivity: 'base' })
}

function blankNode(relPath: string, name: string): ClassificationFolderNode {
  return {
    relPath,
    name,
    number: parseNumberPrefix(name),
    children: [],
    files: [],
  }
}

/**
 * 从 vault 实际路径构建 A 区分组参考。
 * @param allFiles 全库文件路径（只取 root/ 下的 .md）
 * @param allFolders 可选：全库文件夹路径（包含空文件夹，让空分类也显示出来）
 */
export function buildClassificationReference(
  root: string,
  allFiles: string[],
  allFolders: string[] = [],
  correctionsText = '',
  generatedAt = 0,
): ClassificationReference {
  const cleanRoot = normRelPath(root) || CLASSIFICATION_A_ROOT
  const rootNode = blankNode('', cleanRoot)
  const nodes = new Map<string, ClassificationFolderNode>([['', rootNode]])
  const folderSet = new Set<string>([''])

  const ensureFolder = (rel: string): ClassificationFolderNode => {
    const clean = normRelPath(rel)
    if (nodes.has(clean)) return nodes.get(clean)!
    const parentRel = clean.includes('/') ? clean.slice(0, clean.lastIndexOf('/')) : ''
    const parent = ensureFolder(parentRel)
    const name = clean.split('/').pop() || clean
    const node = blankNode(clean, name)
    nodes.set(clean, node)
    folderSet.add(clean)
    parent.children.push(node)
    return node
  }

  for (const raw of allFolders) {
    const f = normRelPath(raw)
    if (f === cleanRoot) continue
    if (!f.startsWith(cleanRoot + '/')) continue
    ensureFolder(f.slice(cleanRoot.length + 1))
  }

  const filePaths: string[] = []
  for (const raw of allFiles) {
    const p = normRelPath(raw)
    if (!p.toLowerCase().endsWith('.md')) continue
    if (!p.startsWith(cleanRoot + '/')) continue
    const rel = p.slice(cleanRoot.length + 1)
    const parentRel = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : ''
    const parent = ensureFolder(parentRel)
    parent.files.push(rel)
    filePaths.push(rel)
  }

  // 排序 + 建索引
  const visit = (n: ClassificationFolderNode): void => {
    n.children.sort((a, b) => sortNames(a.name, b.name))
    n.files.sort(sortNames)
    for (const c of n.children) visit(c)
  }
  visit(rootNode)

  const folderPaths = Array.from(nodes.keys()).filter(Boolean).sort(sortNames)
  filePaths.sort(sortNames)

  // 同号冲突 & 编号漂移：按父级检查直接子目录与直属文件
  const issues: NumberingIssue[] = []
  const parentOfRel = (rel: string): string => (rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '')
  const baseName = (rel: string): string => rel.split('/').pop() || rel

  for (const [parentRel, parentNode] of nodes.entries()) {
    const parentNum = parentRel ? parseNumberPrefix(parentNode.name) : undefined

    type ChildEntry = { number?: string; rel: string; name: string; kind: 'folder' | 'file' }
    const entries: ChildEntry[] = []
    for (const c of parentNode.children) {
      entries.push({ number: c.number, rel: c.relPath, name: c.name, kind: 'folder' })
    }
    for (const f of parentNode.files) {
      const name = baseName(f)
      entries.push({ number: parseNumberPrefix(name), rel: f, name, kind: 'file' })
    }

    // 同号冲突
    const byNum = new Map<string, ChildEntry[]>()
    for (const e of entries) {
      if (!e.number) continue
      const arr = byNum.get(e.number) || []
      arr.push(e)
      byNum.set(e.number, arr)
    }
    for (const [num, arr] of byNum) {
      if (arr.length > 1) {
        issues.push({
          kind: 'duplicate-number',
          number: num,
          parentRel,
          paths: arr.map((e) => e.rel),
          message: `同号冲突：#${num} 在「${parentRel || cleanRoot}」下出现 ${arr.length} 次（${arr.map((e) => e.name).join(' / ')}）`,
        })
      }
    }

    // 编号漂移：若父目录带编号，子项编号需以父编号开头（相等或以「父编号.」开头）
    if (parentNum) {
      for (const e of entries) {
        if (!e.number) continue
        if (e.number !== parentNum && !e.number.startsWith(parentNum + '.')) {
          issues.push({
            kind: 'prefix-mismatch',
            number: e.number,
            parentRel,
            paths: [e.rel],
            message: `编号漂移：${e.name} 位于 #${parentNum}（${baseName(parentRel)}）下，但编号是 #${e.number}`,
          })
        }
      }
    }
  }

  issues.sort((a, b) => a.kind.localeCompare(b.kind) || a.parentRel.localeCompare(b.parentRel, 'zh-CN') || a.number.localeCompare(b.number, 'zh-CN', { numeric: true }))

  const corrections = parseCorrections(correctionsText)
  // 只核对 A 区命名修正（或没有分节的旧记录）：新名是否已存在于 A 区目录/文件基名中
  const knownNames = new Set<string>()
  for (const rel of [...folderPaths, ...filePaths]) {
    knownNames.add(rel)
    const base = baseName(rel).replace(/\.md$/i, '')
    knownNames.add(base)
  }
  for (const c of corrections) {
    if (!c.to) continue
    const sec = c.section || ''
    const isANaming = !sec || /^A(?:\s|区|永久|命名|文件|$)/i.test(sec) || sec.includes('命名')
    if (!isANaming) continue
    const to = c.to.replace(/^.*\//, '').replace(/\.md$/i, '')
    c.applied = knownNames.has(c.to) || knownNames.has(to)
  }

  return {
    root: cleanRoot,
    tree: rootNode,
    folderPaths,
    filePaths,
    folderCount: folderPaths.length,
    fileCount: filePaths.length,
    issues,
    corrections,
    generatedAt,
  }
}

/** 把「建议归属」清理成相对 A 根的候选路径；兼容 A永久笔记/、A/ 前缀与（建议新建）标记。 */
export function normalizeSuggestion(raw: string | undefined | null, aRoot = CLASSIFICATION_A_ROOT): string {
  let s = normRelPath(raw).replace(/^["'“”]+|["'“”]+$/g, '')
  const root = normRelPath(aRoot)
  if (s === root) return ''
  if (root && s.startsWith(root + '/')) s = s.slice(root.length + 1)
  else if (s.startsWith('A/')) s = s.slice(2)
  // classify_c 的特殊返回值「（建议新建）大航天与科幻」→ 目标目录名 大航天与科幻
  s = s.replace(/^[（(]?\s*建议新建\s*[）)]?\s*/, '')
  if (s.toLowerCase().endsWith('.md')) {
    s = s.includes('/') ? s.slice(0, s.lastIndexOf('/')) : ''
  }
  return normRelPath(s)
}

export interface SuggestionOptions {
  /** 新建目录未带编号且父目录带编号时，按父级续号（默认 true） */
  autoNumberNewFolders?: boolean
}

/** 新建分类在带编号父级下自动补编号：10央地…/疆域观… → 10.5疆域观… */
function autoNumberNewFolder(
  folders: string[],
  suggested: string,
): { targetRel: string; message: string } {
  const parts = suggested.split('/').filter(Boolean)
  if (parts.length < 2) return { targetRel: suggested, message: 'A 中暂无此分类，落位时按建议新建' }
  const leaf = parts[parts.length - 1]
  if (parseNumberPrefix(leaf)) return { targetRel: suggested, message: 'A 中暂无此分类，落位时按建议新建' }
  const parentRel = parts.slice(0, -1).join('/')
  if (!folders.includes(parentRel)) return { targetRel: suggested, message: 'A 中暂无此分类，落位时按建议新建' }
  const parentName = parentRel.split('/').pop() || ''
  const parentNum = parseNumberPrefix(parentName)
  if (!parentNum) return { targetRel: suggested, message: 'A 中暂无此分类，落位时按建议新建' }
  const prefix = parentRel + '/'
  let max = 0
  for (const p of folders) {
    if (!p.startsWith(prefix)) continue
    const rest = p.slice(prefix.length)
    if (!rest || rest.includes('/')) continue
    const n = parseNumberPrefix(rest)
    if (!n || !n.startsWith(parentNum + '.')) continue
    const tail = n.slice(parentNum.length + 1)
    if (/^\d+$/.test(tail)) max = Math.max(max, Number(tail))
  }
  const next = `${parentNum}.${max + 1}`
  const numberedLeaf = `${next}${leaf}`
  const targetRel = `${parentRel}/${numberedLeaf}`
  return {
    targetRel,
    message: `A 中暂无此分类；按父级 #${parentNum} 续号新建 #${next}（${numberedLeaf}）`,
  }
}

/**
 * 匹配 D 区「建议归属」到 A 区真实文件夹：
 *   - 精确路径存在 → existing
 *   - 精确不存在，但 basename 在 A 中唯一命中另一个路径 → existing（按名称兜底）
 *   - 无匹配但候选非空 → new（落位时按该路径建议新建；可自动按父级补编号）
 *   - 候选为空 → empty
 */
export function resolveSuggestion(
  ref: Pick<ClassificationReference, 'root' | 'folderPaths'>,
  rawSuggestion: string | undefined | null,
  options: SuggestionOptions = {},
): SuggestionResolution {
  const root = normRelPath(ref.root) || CLASSIFICATION_A_ROOT
  const suggested = normalizeSuggestion(rawSuggestion, root)
  if (!suggested) {
    return {
      suggested: '',
      status: 'empty',
      targetRel: '',
      targetFolder: root,
      message: '缺少「建议归属」，需要先补全后再落位',
    }
  }
  const folders = ref.folderPaths
  if (folders.includes(suggested)) {
    return {
      suggested,
      status: 'existing',
      targetRel: suggested,
      targetFolder: `${root}/${suggested}`,
      message: '匹配 A 中已有文件夹',
    }
  }
  const base = suggested.split('/').pop() || suggested
  const byBase = folders.filter((p) => (p.split('/').pop() || p) === base)
  if (byBase.length === 1) {
    return {
      suggested,
      status: 'existing',
      targetRel: byBase[0],
      targetFolder: `${root}/${byBase[0]}`,
      message: `A 中无此完整路径，按名称匹配到 #${byBase[0].split('/').pop()}（${byBase[0]}）`,
    }
  }
  if (byBase.length > 1) {
    return {
      suggested,
      status: 'new',
      targetRel: suggested,
      targetFolder: `${root}/${suggested}`,
      message: `A 中有 ${byBase.length} 个同名分类，无法唯一匹配；请按完整路径落位或新建`,
    }
  }
  const autoNumber = options.autoNumberNewFolders !== false
  const neu = autoNumber
    ? autoNumberNewFolder(folders, suggested)
    : { targetRel: suggested, message: 'A 中暂无此分类，落位时按建议新建' }
  return {
    suggested,
    status: 'new',
    targetRel: neu.targetRel,
    targetFolder: `${root}/${neu.targetRel}`,
    message: neu.message,
  }
}

/** 只读预览：按建议归属解析出的目标路径（未写入任何文件）。 */
export function sameAFilePath(ref: Pick<ClassificationReference, 'filePaths'>, relFile: string): boolean {
  return ref.filePaths.includes(normRelPath(relFile))
}
