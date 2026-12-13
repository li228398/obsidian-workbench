// A3-1 模态盘点（M3-57）：三插件的 135 个 Modal 类，逐个定性"搬 / 已有 / 未搬域"。
//
// 为什么需要脚本而不是肉眼数：模态是"入口在视图按钮、实现散在 ui/ 目录"的一类代码，
// 搬迁通道按视图 import 闭包走，**动态 import / 事件总线调的模态会被静默漏掉**；
// 而缺一个模态的表现是"点了按钮没反应"，视图冒烟 51/51 全绿也发现不了。
//
// 只做四件事，不猜语义：
//   1. 在 legacy 三仓里找 `class X extends ...Modal`（含自定义基类 ModalShell）；
//   2. 在新仓的 src 里找同名类 / 同名文件；
//   3. 在 legacy 里找每个模态的引用点（`new X(` / `<X` / import），并判断引用点文件是否已搬入新仓；
//   4. 输出 Markdown 表：类名 / 基类 / 定义文件 / 新仓状态 / 引用点数 / 已搬引用点数。
//
// 用法（仓根）：node scripts/modal-audit.mjs [> .audit-out/modals.md]

import fs from 'node:fs'
import path from 'node:path'

const ROOT = process.cwd()
const LEGACY = path.join(ROOT, 'legacy')
const SRC = path.join(ROOT, 'src')
const REPOS = ['01-更好的仓库', '02-高亮块', '03-超级大纲']
const MODAL_RE = /class\s+(\w+)\s+extends\s+([\w<>.]+)/
const MODAL_BASE_RE = /(^|[^\w])(Modal|SuggestModal|FuzzySuggestModal)\b/

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) {
      if (e.name === 'node_modules' || e.name.startsWith('.')) continue
      walk(p, out)
    } else if (/\.(ts|tsx)$/.test(e.name) && !/\.test\./.test(e.name)) {
      out.push(p)
    }
  }
  return out
}

// ---- 1. 新仓索引：类名 → 文件；文件名（basename 去扩展）→ 文件 ----
const newFiles = walk(SRC)
const newClasses = new Map()
const newBasenames = new Set()
for (const f of newFiles) {
  newBasenames.add(path.basename(f).replace(/\.(ts|tsx)$/, ''))
  const text = fs.readFileSync(f, 'utf8')
  for (const m of text.matchAll(/class\s+(\w+)/g)) newClasses.set(m[1], f)
}

// ---- 2. legacy 全量文本索引（用于找引用点） ----
const legacyFiles = []
for (const repo of REPOS) {
  for (const f of walk(path.join(LEGACY, repo, 'src'))) {
    legacyFiles.push({ repo, file: f, rel: path.relative(path.join(LEGACY, repo, 'src'), f) })
  }
}
const texts = new Map(legacyFiles.map((x) => [x.file, fs.readFileSync(x.file, 'utf8')]))
// legacy 相对路径 → 新仓是否已有同名文件（按 ports/<repo号>/ 下同相对路径）
const repoNo = { '01-更好的仓库': '01', '02-高亮块': '02', '03-超级大纲': '03' }
const portRoot = (repo) => {
  const mod = repo === '02-高亮块' ? 'knowledge' : repo === '03-超级大纲' ? 'outline' : 'changelog'
  return path.join(SRC, 'modules', mod, 'ports', repoNo[repo])
}
const ported = (repo, rel) => fs.existsSync(path.join(portRoot(repo), rel))
/**
 * 新仓里那份文件是否**真的还引用着这个类**。
 *
 * 只看"同名文件存在"会误判：01 的 `ports/01/main.ts` 与 02 的 `registerCommands.ts`
 * 都是**手写 shim**（main.ts 只声明类型、registerCommands 只留纯数据），
 * 它们与原文件同名却不含任何 `new XxxModal(`。用文本再确认一次，才不会被同名文件骗。
 */
const refInNewRepo = (repo, rel, cls) => {
  const p = path.join(portRoot(repo), rel)
  if (!fs.existsSync(p)) return false
  const text = fs.readFileSync(p, 'utf8')
  return new RegExp(`\\bnew\\s+${cls}\\s*\\(`).test(text) || new RegExp(`<${cls}[\\s/>]`).test(text)
}

// ---- 3. 发现 Modal 类 ----
const found = []
for (const { repo, file, rel } of legacyFiles) {
  const text = texts.get(file)
  for (const m of text.matchAll(new RegExp(MODAL_RE.source, 'g'))) {
    const [, cls, base] = m
    // 基类不是 Obsidian 的 Modal 时，只收自定义 ModalShell 家族（避免把普通 Component 算进来）
    if (!MODAL_BASE_RE.test(base) && !/Modal$/.test(base)) continue
    found.push({ repo, rel, cls, base })
  }
}

// ---- 4. 引用点 ----
for (const item of found) {
  const refs = []
  for (const { repo, rel } of legacyFiles) {
    const text = texts.get(legacyFiles.find((x) => x.rel === rel && x.repo === repo)?.file)
    if (!text) continue
    if (rel === item.rel) continue
    const used =
      new RegExp(`\\bnew\\s+${item.cls}\\s*\\(`).test(text) ||
      new RegExp(`<${item.cls}[\\s/>]`).test(text) ||
      new RegExp(`\\{[^}]*\\b${item.cls}\\b[^}]*\\}\\s*from`).test(text)
    if (used) refs.push({ repo, rel, ported: refInNewRepo(repo, rel, item.cls) })
  }
  item.refs = refs
  item.portedRefs = refs.filter((r) => r.ported)
  item.inNewRepo = newClasses.has(item.cls) || newBasenames.has(path.basename(item.rel).replace(/\.(ts|tsx)$/, ''))
}

// ---- 4b. 依赖就绪度：这个模态自己的相对 import 有多少已在新仓 ----
// 代理"搬迁成本"：就绪度高 = 只是它自己没搬（往往补一个文件即可）；低 = 它所属的功能域整体没搬。
for (const item of found) {
  if (item.inNewRepo) continue
  const text = texts.get(path.join(LEGACY, item.repo, 'src', item.rel))
  const deps = new Set()
  for (const m of (text ?? '').matchAll(/from\s+['"](\.[^'"]+)['"]/g)) {
    const spec = m[1]
    const base = path.normalize(path.join(path.dirname(item.rel), spec))
    for (const cand of [base, base + '.ts', base + '.tsx', base + '/index.ts', base + '/index.tsx']) {
      if (fs.existsSync(path.join(LEGACY, item.repo, 'src', cand))) {
        deps.add(cand)
        break
      }
    }
  }
  item.deps = [...deps]
  item.depsReady = deps.size === 0 ? 0 : [...deps].filter((d) => ported(item.repo, d)).length
}

// ---- 5. 输出 ----
const byRepo = (r) => found.filter((x) => x.repo === r)
const lines = []
lines.push('# A3-1 模态盘点（机器产出）')
lines.push('')
lines.push(`共 **${found.length}** 个 Modal 类：01 ${byRepo('01-更好的仓库').length} / 02 ${byRepo('02-高亮块').length} / 03 ${byRepo('03-超级大纲').length}。`)
lines.push('')
for (const repo of REPOS) {
  const list = byRepo(repo)
  const inNew = list.filter((x) => x.inNewRepo)
  const notInNew = list.filter((x) => !x.inNewRepo)
  lines.push(`## ${repo}：${list.length} 个（新仓已有 ${inNew.length} / 缺 ${notInNew.length}）`)
  lines.push('')
  lines.push('| 类 | 基类 | 定义文件 | 引用点 | 其中已搬 | 依赖就绪 | 新仓 |')
  lines.push('| --- | --- | --- | --- | --- | --- | --- |')
  for (const x of list.sort((a, b) => (a.inNewRepo === b.inNewRepo ? a.cls.localeCompare(b.cls) : a.inNewRepo ? 1 : -1))) {
    const ready = x.deps ? `${x.depsReady}/${x.deps.length}` : '—'
    lines.push(
      `| \`${x.cls}\` | ${x.base} | ${x.rel.replace(/\\/g, '/')} | ${x.refs.length} | ${x.portedRefs.length} | ${ready} | ${x.inNewRepo ? '✅' : '❌'} |`,
    )
  }
  lines.push('')
  const easy = notInNew.filter((x) => x.deps && x.deps.length > 0 && x.depsReady === x.deps.length)
  lines.push(`**依赖全就绪、只差它自己（补一个文件即可）**：${easy.length} 个`)
  lines.push('')
  if (easy.length) for (const x of easy) lines.push(`- \`${x.cls}\`（${x.rel.replace(/\\/g, '/')}）`)
  else lines.push('- （无）')
  lines.push('')
  const hot = notInNew.filter((x) => x.portedRefs.length > 0)
  lines.push(`**缺 + 但已有"已搬文件"在引用（最可能是真缺口）**：${hot.length} 个`)
  lines.push('')
  if (hot.length) {
    for (const x of hot) {
      lines.push(`- \`${x.cls}\`（${x.portedRefs.map((r) => r.rel.replace(/\\/g, '/')).join('、')}）`)
    }
  } else {
    lines.push('- （无）')
  }
  lines.push('')
}
lines.push('## 说明')
lines.push('')
lines.push('- "新仓 ✅" 判定：新仓里存在同名类，或同名文件（basename）。同名但被改写过也算 ✅——本表只做存在性盘点，不判等价。')
lines.push('- "已搬引用点" = 引用该模态的 legacy 文件，在新仓对应 ports 文件里**确实还有 `new Xxx(` / `<Xxx`**（只判同名文件存在会被 _main.ts / registerCommands.ts_ 两个手写 shim 骗到）。**大于 0 而模态本身缺 = 点击无反应的确定缺口**。')
lines.push('- "依赖就绪" = 该模态自己的相对 import 里，已有多少落在新仓 ports 目录。全就绪 ≈ 补一个文件即可；0/N ≈ 它所属的功能域整体没搬。')
lines.push('- 引用点为 0 的模态多为"命令面板里才出现"或"由事件总线 / 字符串 id 间接调用"，人工复核。')

const md = lines.join('\n') + '\n'
fs.mkdirSync(path.join(ROOT, '.audit-out'), { recursive: true })
fs.writeFileSync(path.join(ROOT, '.audit-out', 'modals.md'), md, 'utf8')
process.stdout.write(md)
