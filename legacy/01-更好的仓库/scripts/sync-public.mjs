#!/usr/bin/env node
/**
 * 01 · V1-P5 发布工程：主仓 → 公开分发仓 一条命令同步（2026-12-07）
 *
 * 背景：以前每次发版是「手动挑文件 + 手写 CHANGELOG + 再想一遍版本号」，
 * 三处都容易漏（漏文件 = 公开仓编译不过；漏 versions.json = Obsidian 更新不认）。
 * 这个脚本把「搬文件 / 汇总提交 / 版本一致性」做掉，**人话摘要仍由人写**：
 * 脚本只维护 <!-- auto:commits --> 这块，其余文字一律不碰。
 *
 * 用法：
 *   node scripts/sync-public.mjs              # 同步 + 在公开仓提交（不 push）
 *   node scripts/sync-public.mjs --push       # 同步 + 提交 + push
 *   node scripts/sync-public.mjs --dry-run    # 只报告，不写任何文件
 *   node scripts/sync-public.mjs --public <path>   # 指定公开仓路径（默认 ../../公开分发仓/vault-changelog-public）
 *   node scripts/sync-public.mjs --force      # 构建产物比源码旧时仍然同步
 *
 * 为什么默认不 push：push 是对外发布，属于不可撤销动作；脚本把最后一步留给人点名。
 */
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const DEV = path.resolve(HERE, '..')

const argv = process.argv.slice(2)
const has = (f) => argv.includes(f)
const argOf = (f) => {
  const i = argv.indexOf(f)
  return i >= 0 ? argv[i + 1] : ''
}
const DRY = has('--dry-run')
const PUSH = has('--push')
const FORCE = has('--force')
const PUBLIC_DIR = path.resolve(argOf('--public') || path.join(DEV, '..', '..', '公开分发仓', 'vault-changelog-public'))
/** 是否把「本版提交」自动块写进 CHANGELOG。默认关：公开 CHANGELOG 是给人读的策展文本，
 *  默认把十几条原始 commit 塞进去只会让它变得像 git log。 */
const WITH_COMMITS = has('--with-commits')

/** 要同步的文件白名单（不整仓 rsync：公开仓不该出现 perf/ 文档/临时脚本） */
const FILES = [
  'main.js',
  'styles.css',
  'manifest.json',
  'package.json',
  'package-lock.json',
  'tsconfig.json',
  'esbuild.config.cjs',
  'jest.config.cjs',
  'jest.transform.cjs',
  'versions.json',
  'README.md',
  '设计文档.md',
  '功能说明与自测清单.md',
  'LICENSE',
]
const DIRS = ['src']

const log = (...a) => console.log(...a)
const warn = (...a) => console.warn('⚠️ ', ...a)
const die = (msg) => {
  console.error('❌ ' + msg)
  process.exit(1)
}
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'))
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex')

function git(repo, args) {
  return execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim()
}

// ── 0. 前置检查 ──────────────────────────────────────────────
if (!fs.existsSync(DEV)) die('找不到主仓：' + DEV)
if (!fs.existsSync(path.join(PUBLIC_DIR, '.git'))) die('找不到公开仓（需含 .git）：' + PUBLIC_DIR)
const manifest = readJson(path.join(DEV, 'manifest.json'))
const version = manifest.version
if (!/^\d{4}\.\d{2}\.\d{2}$/.test(version)) die(`manifest.version「${version}」不是 YYYY.MM.DD 口径，先 build 再同步`)

// 构建产物陈旧守卫：main.js 比 src 下任何 .ts 旧，说明忘了 build
function newestMtime(dir, exts) {
  let newest = 0
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name)
      if (e.isDirectory()) walk(p)
      else if (exts.some((x) => e.name.endsWith(x))) newest = Math.max(newest, fs.statSync(p).mtimeMs)
    }
  }
  if (fs.existsSync(dir)) walk(dir)
  return newest
}
const srcNewest = newestMtime(path.join(DEV, 'src'), ['.ts', '.tsx', '.css'])
const mainMtime = fs.existsSync(path.join(DEV, 'main.js')) ? fs.statSync(path.join(DEV, 'main.js')).mtimeMs : 0
if (srcNewest > mainMtime + 1000) {
  const msg = `main.js 比 src 下的源码旧（源码 ${new Date(srcNewest).toLocaleString()} / main.js ${new Date(mainMtime).toLocaleString()}），先 npm run build`
  if (!FORCE) die(msg)
  warn(msg + '（--force 继续）')
}

// ── 1. 搬文件 ────────────────────────────────────────────────
const copied = []
const skipped = []
const changed = []
const identical = []
for (const f of FILES) {
  const from = path.join(DEV, f)
  const to = path.join(PUBLIC_DIR, f)
  if (!fs.existsSync(from)) {
    skipped.push(f)
    continue
  }
  const same = fs.existsSync(to) && sha(from) === sha(to)
  if (!same) changed.push(f)
  else identical.push(f)
  if (!DRY) fs.copyFileSync(from, to)
  copied.push(f)
}

// src 目录：按主仓为准做镜像（删掉公开仓里主仓已不存在的 .ts/.tsx/.css，避免幽灵文件）
const srcFrom = path.join(DEV, 'src')
const srcTo = path.join(PUBLIC_DIR, 'src')
const listRel = (root) => {
  const out = []
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name)
      if (e.isDirectory()) walk(p)
      else out.push(path.relative(root, p).replace(/\\/g, '/'))
    }
  }
  walk(root)
  return out
}
const srcFiles = listRel(srcFrom)
const removed = []
for (const rel of srcFiles) {
  const from = path.join(srcFrom, rel)
  const to = path.join(srcTo, rel)
  if (!fs.existsSync(to) || sha(from) !== sha(to)) changed.push('src/' + rel)
  if (!DRY) {
    fs.mkdirSync(path.dirname(to), { recursive: true })
    fs.copyFileSync(from, to)
  }
}
if (fs.existsSync(srcTo)) {
  for (const rel of listRel(srcTo)) {
    if (!srcFiles.includes(rel)) {
      removed.push('src/' + rel)
      if (!DRY) fs.rmSync(path.join(srcTo, rel), { force: true })
    }
  }
}

// ── 2. CHANGELOG：只维护 auto:commits 区块 ────────────────────
const TYPES = [
  ['feat', '新增'],
  ['fix', '修复'],
  ['perf', '性能'],
  ['style', '样式'],
  ['refactor', '重构'],
  ['docs', '文档'],
  ['test', '测试'],
  ['chore', '杂项'],
]
const statePath = path.join(HERE, '.sync-state.json')
const state = fs.existsSync(statePath) ? readJson(statePath) : {}
const versionDate = version.replace(/\./g, '-')
const rangeArgs = state.lastSourceCommit
  ? [`${state.lastSourceCommit}..HEAD`]
  : [`--since=${versionDate} 00:00`, 'HEAD']
let commits = []
try {
  const raw = git(DEV, ['log', '--no-merges', '--pretty=format:%h\t%s', ...rangeArgs])
  commits = raw
    ? raw
        .split('\n')
        .map((l) => {
          const [hash, subject] = l.split('\t')
          return { hash, subject: subject || '' }
        })
        .filter((c) => c.subject)
    : []
} catch (e) {
  warn('读提交失败，CHANGELOG 只更新版本号：' + e.message)
}

const group = new Map()
for (const c of commits) {
  const m = c.subject.match(/^(\w+)(?:\([^)]*\))?:\s*(.+)$/)
  const type = m && TYPES.some(([t]) => t === m[1]) ? m[1] : 'other'
  const text = (m ? m[2] : c.subject).trim()
  if (!group.has(type)) group.set(type, [])
  group.get(type).push(`- \`${c.hash}\` ${text}`)
}
const ordered = [...TYPES.map(([t]) => t), 'other'].filter((t) => group.has(t))
const autoBlock = [
  '<!-- auto:commits:start -->',
  '**本版提交**（脚本按提交类型汇总；正式发布前请在上方补一段给人看的摘要）',
  '',
  ...ordered.flatMap((t) => {
    const label = (TYPES.find(([k]) => k === t) || [, '其它'])[1]
    return [`_${label}_`, ...group.get(t), '']
  }),
  '<!-- auto:commits:end -->',
].join('\n')

const clPath = path.join(PUBLIC_DIR, 'CHANGELOG.md')
let cl = fs.existsSync(clPath) ? fs.readFileSync(clPath, 'utf8') : '# 更新日志\n'
cl = cl.replace(/\r\n/g, '\n')
const heading = `## ${version}`
const hasHeading = cl.includes(heading)
if (!hasHeading) {
  // 新版本但人还没写摘要：先立一个空节，别让公开仓的 CHANGELOG 落后于版本号
  const firstH2 = cl.indexOf('\n## ')
  const section = `${heading}\n\n（待补：本版的一句话定位与人话摘要）\n\n`
  cl = firstH2 >= 0 ? cl.slice(0, firstH2 + 1) + section + cl.slice(firstH2 + 1) : cl + '\n' + section
  log(`· CHANGELOG 新建 ${version} 节（摘要待补）`)
} else if (WITH_COMMITS) {
  if (!cl.includes('<!-- auto:commits:start -->')) {
    const hIdx = cl.indexOf(heading)
    const insertAt = cl.indexOf('\n\n', hIdx)
    cl = cl.slice(0, insertAt + 2) + autoBlock + '\n\n' + cl.slice(insertAt + 2)
  } else {
    cl = cl.replace(/<!-- auto:commits:start -->[\s\S]*?<!-- auto:commits:end -->/, autoBlock)
  }
  log(`· CHANGELOG ${version} 节已更新自动汇总块（${commits.length} 条提交）`)
} else {
  log(`· CHANGELOG 已有 ${version} 节（人写摘要保留，未注入 commit 列表；需要时加 --with-commits）`)
}

// 公开仓的 package.json 不该带「只在主仓可用」的脚本（否则在公开仓跑会报找不到文件）
const pubPkgPath = path.join(PUBLIC_DIR, 'package.json')
if (fs.existsSync(pubPkgPath)) {
  try {
    const pkg = JSON.parse(fs.readFileSync(pubPkgPath, 'utf8'))
    let touched = false
    for (const k of ['sync:public', 'sync:public:push']) {
      if (pkg.scripts && k in pkg.scripts) {
        delete pkg.scripts[k]
        touched = true
      }
    }
    if (touched && !DRY) fs.writeFileSync(pubPkgPath, JSON.stringify(pkg, null, '\t') + '\n', 'utf8')
  } catch (e) {
    warn('公开仓 package.json 整理失败：' + e.message)
  }
}

// ── 3. versions.json 一致性（Obsidian 靠它判断能不能装） ──────
const vPath = path.join(PUBLIC_DIR, 'versions.json')
const versions = fs.existsSync(vPath) ? readJson(vPath) : {}
if (!versions[version]) {
  versions[version] = manifest.minAppVersion || '1.4.11'
  const sorted = {}
  for (const k of Object.keys(versions).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))) sorted[k] = versions[k]
  if (!DRY) fs.writeFileSync(vPath, JSON.stringify(sorted, null, '\t') + '\n', 'utf8')
  log(`· versions.json 补 ${version} → minApp ${sorted[version]}`)
} else {
  log(`· versions.json 已有 ${version}`)
}

// ── 4. 落盘 CHANGELOG + 状态 ────────────────────────────────
if (!DRY) fs.writeFileSync(clPath, cl, 'utf8')

const headCommit = git(DEV, ['rev-parse', 'HEAD'])
if (!DRY) {
  fs.writeFileSync(
    statePath,
    JSON.stringify({ lastSourceCommit: headCommit, lastSyncAt: new Date().toISOString(), version }, null, 2) + '\n',
    'utf8',
  )
}

// ── 5. 报告 ─────────────────────────────────────────────────
log('')
log(`主仓 ${DEV}`)
log(`公开仓 ${PUBLIC_DIR}`)
log(`版本 ${version} ｜ 提交 ${commits.length} 条 ｜ 同步文件 ${copied.length} + src/${srcFiles.length}`)
if (changed.length) {
  log(`变更 ${changed.length} 个：`)
  changed.slice(0, 40).forEach((f) => log('  ± ' + f))
  if (changed.length > 40) log(`  … 另 ${changed.length - 40} 个`)
}
if (removed.length) {
  log(`公开仓多出（已删）${removed.length} 个：`)
  removed.forEach((f) => log('  - ' + f))
}
if (skipped.length) warn('主仓没有、已跳过：' + skipped.join(', '))
log(`逐字节一致 ${identical.length} 个文件`)

if (DRY) {
  log('\n--dry-run：未写入任何文件')
  process.exit(0)
}

// ── 6. 公开仓提交（push 需显式 --push） ─────────────────────
const status = git(PUBLIC_DIR, ['status', '--porcelain'])
if (!status) {
  log('\n公开仓无改动，不提交')
  process.exit(0)
}
const files = status.split('\n').filter(Boolean).length
git(PUBLIC_DIR, ['add', '-A'])
git(PUBLIC_DIR, ['commit', '-m', `chore: 与主仓同步 ${version}（${changed.length} 项变更 / ${files} 个文件）`])
log(`\n✅ 公开仓已提交 ${git(PUBLIC_DIR, ['rev-parse', '--short', 'HEAD'])}`)
if (PUSH) {
  git(PUBLIC_DIR, ['push', 'origin', 'HEAD'])
  log('✅ 已 push origin')
} else {
  log('（未 push；确认无误后跑 `node scripts/sync-public.mjs --push` 或手动 git push）')
}
