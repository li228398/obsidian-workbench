import { TFile, TFolder } from 'obsidian'
import type { IHighlightBlocksPlugin } from '../../../types'
import { withFileWriteLock } from '../../../core/fileLock'
import { countTextWords } from '../../../utils/wordCountCore'
import {
  appendChapterToDoc,
  appendIdeaLine,
  completeIdeaLine,
  defaultIdeasContent,
  defaultProjectContent,
  insertIntoChapterPending,
  makeChapterHeadLine,
  moveChapterNode,
  newChapterContent,
  parseIdeas,
  parseProjectDoc,
  removeIdeaLine,
  reorderChapters,
  setChapterDepth,
  setProjectStatus,
  setProjectTargetWords,
  touchProjectUpdated,
  updateChapterInDoc,
  updateOutlineField as updateOutlineFieldInDoc,
} from './model.ts'
import {
  IDEAS_FILE,
  LONGFORM_ROOT,
  PROJECT_FILE,
  SETTING_FILE,
  type ChapterPatch,
  type IdeaItem,
  type LoadedProject,
  type ProjectSummary,
  type ResolvedChapter,
  type ResolvedSupport,
} from './types.ts'
import { defaultSettingContent, type SettingTemplateKind } from './setting-model.ts'
import { hashText } from './galley-model.ts'
import { findDupParagraphs, type DupChapterInput, type DupReport } from './dup-check.ts'

type App = IHighlightBlocksPlugin['app']

export interface ProjectListResult {
  projects: ProjectSummary[]
  unrecognized: Array<{ folderPath: string; name: string }>
  rootExists: boolean
}

export function todayStamp(d = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

function sanitizeFileName(name: string): string {
  return name.replace(/[\\/:*?"<>|#^[\]]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 80) || '未命名'
}

function normFolder(folderPath: string): string {
  return folderPath.replace(/\\/g, '/').replace(/\/+$/, '')
}

function asFile(app: App, path: string): TFile | null {
  const f = app.vault.getAbstractFileByPath(path)
  return f instanceof TFile ? f : null
}

function asFolder(app: App, path: string): TFolder | null {
  const f = app.vault.getAbstractFileByPath(path)
  return f instanceof TFolder ? f : null
}

async function ensureFolderRecursive(app: App, folderPath: string): Promise<void> {
  const parts = normFolder(folderPath).split('/').filter(Boolean)
  let cur = ''
  for (const part of parts) {
    cur = cur ? `${cur}/${part}` : part
    if (!asFolder(app, cur)) {
      try { await app.vault.createFolder(cur) } catch { /* 并发已创建 */ }
    }
  }
}

function stripFrontmatter(raw: string): string {
  return raw.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '')
}

function safeWordCount(raw: string): number {
  try { return countTextWords(stripFrontmatter(raw)) } catch { return 0 }
}

function excerptOf(raw: string): string {
  const body = stripFrontmatter(raw).replace(/^#\s+.*$/m, '').replace(/\n{3,}/g, '\n\n').trim()
  if (body.length <= 600) return body
  return body.slice(0, 600).trimEnd() + '…'
}

/** 解析章节 wikilink 到作品根层的 .md 文件；支持直接路径或同名 basename。 */
export function resolveChapterFile(app: App, folderPath: string, linkTarget: string): TFile | null {
  const folder = normFolder(folderPath)
  const target = linkTarget.trim().replace(/\.md$/i, '')
  if (!target) return null
  const direct = asFile(app, `${folder}/${target}.md`)
  if (direct) return direct
  const folderObj = asFolder(app, folder)
  if (!folderObj) return null
  for (const child of folderObj.children) {
    if (child instanceof TFile && child.extension === 'md' && child.basename === target) return child
  }
  return null
}

export async function listProjects(app: App, rootPath: string = LONGFORM_ROOT): Promise<ProjectListResult> {
  const root = normFolder(rootPath || LONGFORM_ROOT)
  const rootFolder = asFolder(app, root)
  if (!rootFolder) return { projects: [], unrecognized: [], rootExists: false }
  const projects: ProjectSummary[] = []
  const unrecognized: Array<{ folderPath: string; name: string }> = []
  for (const child of rootFolder.children) {
    if (!(child instanceof TFolder)) continue
    const projectPath = `${child.path}/${PROJECT_FILE}`
    const pf = asFile(app, projectPath)
    if (!pf) { unrecognized.push({ folderPath: child.path, name: child.name }); continue }
    let raw = ''
    try { raw = await app.vault.cachedRead(pf) } catch { unrecognized.push({ folderPath: child.path, name: child.name }); continue }
    const parsed = parseProjectDoc(raw)
    if (!parsed.hasType) { unrecognized.push({ folderPath: child.path, name: child.name }); continue }
    projects.push({
      folderPath: child.path,
      name: child.name,
      status: parsed.frontmatter.status,
      targetWords: parsed.frontmatter.targetWords,
      created: parsed.frontmatter.created,
      updated: parsed.frontmatter.updated,
      mtime: pf.stat.mtime,
    })
  }
  projects.sort((a, b) => b.mtime - a.mtime || a.name.localeCompare(b.name))
  unrecognized.sort((a, b) => a.name.localeCompare(b.name))
  return { projects, unrecognized, rootExists: true }
}

/**
 * 「旧文章库收编」用的候选文件夹（2026-12-18，只读建议，不自动动任何东西）。
 *
 * 用户的历史长文散在 A/B/C 各处，写作台只认 `E长文写作/` 下的作品文件夹，
 * 这些旧文章就永远进不来。这里按「直接子笔记数」找可疑的长文文件夹给一个初始化入口：
 * 只列 ≥5 篇的，跳过隐藏目录、E 根、已识别作品与含 `_项目.md` 的文件夹。
 * 只是建议 —— 用户不点，什么都不会发生。
 */
export interface LegacyFolderSuggestion {
  folderPath: string
  name: string
  notes: number
}

export function suggestLegacyFolders(
  app: App,
  opts: { minNotes?: number; max?: number; root?: string } = {}
): LegacyFolderSuggestion[] {
  const minNotes = opts.minNotes ?? 5
  const max = opts.max ?? 6
  const root = normFolder(opts.root || LONGFORM_ROOT)
  const out: LegacyFolderSuggestion[] = []
  for (const f of app.vault.getAllLoadedFiles()) {
    if (!(f instanceof TFolder)) continue
    if (!f.path || f.path === '/') continue
    if (f.path === root || f.path.startsWith(`${root}/`)) continue
    if (f.path.split('/').some((seg) => seg.startsWith('.'))) continue
    if (asFile(app, `${f.path}/${PROJECT_FILE}`)) continue
    let notes = 0
    for (const child of f.children) {
      if (child instanceof TFile && child.extension === 'md' && !child.name.startsWith('_')) notes++
    }
    if (notes < minNotes) continue
    out.push({ folderPath: f.path, name: f.name, notes })
  }
  out.sort((a, b) => b.notes - a.notes || a.name.localeCompare(b.name))
  return out.slice(0, max)
}

export async function loadProjectWorkspace(app: App, folderPath: string): Promise<LoadedProject | null> {
  const folder = normFolder(folderPath)
  const pf = asFile(app, `${folder}/${PROJECT_FILE}`)
  if (!pf) return null
  let raw = ''
  try { raw = await app.vault.cachedRead(pf) } catch { return null }
  const parsed = parseProjectDoc(raw)
  const name = folder.split('/').pop() || folder

  const chapters: ResolvedChapter[] = []
  for (const ch of parsed.chapters) {
    const file = ch.valid ? resolveChapterFile(app, folder, ch.linkTarget) : null
    let words = 0
    let excerpt = ''
    if (file) {
      try {
        const text = await app.vault.cachedRead(file)
        words = safeWordCount(text)
        excerpt = excerptOf(text)
      } catch { /* 读取失败保留空摘要 */ }
    }
    chapters.push({ ...ch, filePath: file?.path ?? null, fileExists: !!file, words, excerpt })
  }
  const totalWords = chapters.reduce((s, ch) => s + (ch.fileExists ? ch.words : 0), 0)

  const chapterPaths = new Set(chapters.map((c) => c.filePath).filter(Boolean) as string[])
  const chapterTargets = new Set(chapters.map((c) => c.linkTarget))
  const supportDocs: ResolvedSupport[] = []
  const seenPaths = new Set<string>()
  for (const ref of parsed.support) {
    const file = resolveChapterFile(app, folder, ref.target)
    const path = file?.path ?? `${folder}/${ref.target}.md`
    if (seenPaths.has(path)) continue
    seenPaths.add(path)
    supportDocs.push({ title: ref.display, path, linked: true })
  }
  const folderObj = asFolder(app, folder)
  if (folderObj) {
    for (const child of folderObj.children) {
      if (!(child instanceof TFile) || child.extension !== 'md') continue
      if (child.name.startsWith('_')) continue
      if (chapterPaths.has(child.path) || chapterTargets.has(child.basename)) continue
      if (seenPaths.has(child.path)) continue
      seenPaths.add(child.path)
      supportDocs.push({ title: child.basename, path: child.path, linked: false })
    }
  }

  const ideasFile = asFile(app, `${folder}/${IDEAS_FILE}`)
  let ideasRaw = ''
  if (ideasFile) { try { ideasRaw = await app.vault.cachedRead(ideasFile) } catch { ideasRaw = '' } }
  const settingFile = asFile(app, `${folder}/${SETTING_FILE}`)
  let settingRaw = ''
  if (settingFile) { try { settingRaw = await app.vault.cachedRead(settingFile) } catch { settingRaw = '' } }
  return {
    folderPath: folder,
    name,
    raw,
    parsed,
    chapters,
    supportDocs,
    totalWords,
    ideasRaw,
    ideas: parseIdeas(ideasRaw),
    settingRaw,
    settingExists: !!settingFile,
  }
}

/**
 * 全库找资料（只读）：按**笔记名 / 大纲标题**匹配，不读正文。
 *
 * 为什么不做全文：写作时要的是"把哪篇笔记链进这一章"，笔记名和标题已经足够定位；
 * 正文全扫一遍在几千篇的库里每次输入都要读盘，反而把"随手引用"变成等待。
 * 走 `metadataCache`（Obsidian 已缓存），零额外索引。
 */
export interface VaultNoteHit {
  path: string
  /** 笔记名（链接目标） */
  title: string
  /** 命中的大纲标题，null 表示命中的是笔记名 */
  heading: string | null
  reason: 'file' | 'heading'
  folder: string
}

export function searchVaultNotes(
  app: App,
  query: string,
  opts: { limit?: number; excludeUnder?: string } = {}
): VaultNoteHit[] {
  const q = query.trim().toLowerCase()
  if (!q) return []
  const limit = opts.limit ?? 20
  const exclude = opts.excludeUnder ? normFolder(opts.excludeUnder) : ''
  const byFile: VaultNoteHit[] = []
  const byHeading: VaultNoteHit[] = []
  for (const f of app.vault.getMarkdownFiles()) {
    if (exclude && (f.path === exclude || f.path.startsWith(`${exclude}/`))) continue
    if (f.name.startsWith('_')) continue
    const folder = f.parent?.path ?? ''
    if (f.basename.toLowerCase().includes(q)) {
      byFile.push({ path: f.path, title: f.basename, heading: null, reason: 'file', folder })
      if (byFile.length >= limit) break
      continue
    }
    const headings = app.metadataCache.getFileCache(f)?.headings ?? []
    const hit = headings.find((h) => h.heading.toLowerCase().includes(q))
    if (hit) byHeading.push({ path: f.path, title: f.basename, heading: hit.heading, reason: 'heading', folder })
    if (byFile.length + byHeading.length >= limit * 2) break
  }
  return [...byFile, ...byHeading].slice(0, limit)
}

/**
 * 作品内跨章重复体检（只读，不改任何文件）。
 *
 * 只读章节正文，不读支撑文档与想法：那两个盒子里重复引用同一段资料是常态，
 * 报了只会让用户把"体检"当噪音关掉。
 */
export async function scanProjectDuplicates(
  app: App,
  chapters: ResolvedChapter[],
  maxPairs = 40
): Promise<DupReport> {
  const inputs: DupChapterInput[] = []
  for (const ch of chapters) {
    if (!ch.filePath) continue
    const file = asFile(app, ch.filePath)
    if (!file) continue
    let text = ''
    try { text = await app.vault.cachedRead(file) } catch { continue }
    inputs.push({ title: ch.displayTitle, path: ch.filePath, text })
  }
  return findDupParagraphs(inputs, { maxPairs })
}

async function processText(app: App, file: TFile, transform: (raw: string) => string): Promise<string> {
  let result = ''
  await withFileWriteLock(file.path, async () => {
    await app.vault.process(file, (raw) => {
      const next = transform(raw)
      result = next
      return next
    })
  })
  return result
}

async function updateProjectDoc(app: App, folderPath: string, transform: (raw: string) => string): Promise<void> {
  const pf = asFile(app, `${normFolder(folderPath)}/${PROJECT_FILE}`)
  if (!pf) throw new Error('找不到 _项目.md，无法写回')
  await processText(app, pf, (raw) => {
    const next = transform(raw)
    if (next === raw) return raw
    return touchProjectUpdated(next, todayStamp())
  })
}

export async function updateChapterMeta(app: App, folderPath: string, chapterIndex: number, patch: ChapterPatch): Promise<void> {
  await updateProjectDoc(app, folderPath, (raw) => updateChapterInDoc(raw, chapterIndex, patch))
}

export async function updateOutlineField(app: App, folderPath: string, key: string, value: string): Promise<void> {
  await updateProjectDoc(app, folderPath, (raw) => updateOutlineFieldInDoc(raw, key, value))
}

export async function updateProjectStatusField(app: App, folderPath: string, status: string): Promise<void> {
  await updateProjectDoc(app, folderPath, (raw) => setProjectStatus(raw, status))
}

export async function updateProjectGoal(app: App, folderPath: string, targetWords: number | null): Promise<void> {
  await updateProjectDoc(app, folderPath, (raw) => setProjectTargetWords(raw, targetWords))
}

/** 保存作品核心设定到 `_设定.md`；文件不存在时按第一份设定自动创建。 */
export async function saveProjectSetting(app: App, folderPath: string, raw: string): Promise<void> {
  const folder = normFolder(folderPath)
  const path = `${folder}/${SETTING_FILE}`
  const text = String(raw ?? '').replace(/\r\n?/g, '\n')
  const existing = asFile(app, path)
  if (existing) {
    await processText(app, existing, () => text)
    return
  }
  await ensureFolderRecursive(app, folder)
  await app.vault.create(path, text)
}

export async function reorderProjectChapters(app: App, folderPath: string, from: number, to: number): Promise<void> {
  await updateProjectDoc(app, folderPath, (raw) => reorderChapters(raw, from, to))
}

/** V5.0 手稿树：拖动重排（携带子树；insertIndexAfterRemoval 为移除后的扁平下标，newDepth 自动钳制）。 */
export async function moveProjectChapterNode(
  app: App,
  folderPath: string,
  fromIndex: number,
  insertIndexAfterRemoval: number,
  newDepth: number | null = null,
): Promise<void> {
  await updateProjectDoc(app, folderPath, (raw) => moveChapterNode(raw, fromIndex, insertIndexAfterRemoval, newDepth))
}

/** V5.0 手稿树：升级 / 降级（改变层级并携带子树缩进；非法时原样不写）。 */
export async function changeProjectChapterDepth(app: App, folderPath: string, chapterIndex: number, targetDepth: number): Promise<void> {
  await updateProjectDoc(app, folderPath, (raw) => setChapterDepth(raw, chapterIndex, targetDepth))
}

async function uniquePath(app: App, folder: string, base: string, ext: string): Promise<{ path: string; basename: string }> {
  let basename = base
  let path = `${folder}/${basename}${ext}`
  let n = 2
  while (app.vault.getAbstractFileByPath(path)) {
    basename = `${base}-${n}`
    path = `${folder}/${basename}${ext}`
    n++
  }
  return { path, basename }
}

export async function createProject(
  app: App,
  input: { name: string; coreQuestion?: string; targetWords?: number | null; settingKind?: SettingTemplateKind },
  rootPath: string = LONGFORM_ROOT,
): Promise<{ folderPath: string; name: string }> {
  const cleanName = sanitizeFileName(input.name)
  const root = normFolder(rootPath || LONGFORM_ROOT)
  await ensureFolderRecursive(app, root)
  const { path: folderPath, basename: folderName } = await uniquePath(app, root, cleanName, '')
  await ensureFolderRecursive(app, folderPath)
  const date = todayStamp()
  await app.vault.create(`${folderPath}/${PROJECT_FILE}`, defaultProjectContent({
    name: folderName,
    coreQuestion: input.coreQuestion,
    targetWords: input.targetWords ?? null,
    date,
  }))
  await app.vault.create(`${folderPath}/${IDEAS_FILE}`, defaultIdeasContent())
  await app.vault.create(`${folderPath}/${SETTING_FILE}`, defaultSettingContent(input.settingKind ?? 'fiction'))
  return { folderPath, name: folderName }
}

export async function initializeFolderAsProject(app: App, folderPath: string, settingKind: SettingTemplateKind = 'fiction'): Promise<void> {
  const folder = normFolder(folderPath)
  const name = folder.split('/').pop() || folder
  if (asFile(app, `${folder}/${PROJECT_FILE}`)) throw new Error('这个文件夹里已经有 _项目.md')
  const date = todayStamp()
  await app.vault.create(`${folder}/${PROJECT_FILE}`, defaultProjectContent({ name, date }))
  if (!asFile(app, `${folder}/${IDEAS_FILE}`)) await app.vault.create(`${folder}/${IDEAS_FILE}`, defaultIdeasContent())
  if (!asFile(app, `${folder}/${SETTING_FILE}`)) await app.vault.create(`${folder}/${SETTING_FILE}`, defaultSettingContent(settingKind))
}

export async function createChapter(
  app: App,
  folderPath: string,
  input: { title: string; purpose?: string; targetWords?: number | null },
): Promise<{ filePath: string; title: string }> {
  const folder = normFolder(folderPath)
  const title = input.title.trim() || '未命名章节'
  const { path: filePath, basename } = await uniquePath(app, folder, sanitizeFileName(title), '.md')
  const file = await app.vault.create(filePath, newChapterContent())
  try {
    const head = makeChapterHeadLine(basename, '待写', input.targetWords ?? null, (input.purpose ?? '').trim())
    await updateProjectDoc(app, folder, (raw) => appendChapterToDoc(raw, head))
  } catch (err) {
    try { await app.vault.delete(file) } catch { /* 回滚新建章节失败不掩盖原错误 */ }
    throw err
  }
  return { filePath, title: basename }
}

async function ensureIdeasFile(app: App, folderPath: string): Promise<TFile> {
  const folder = normFolder(folderPath)
  const path = `${folder}/${IDEAS_FILE}`
  const existing = asFile(app, path)
  if (existing) return existing
  return app.vault.create(path, defaultIdeasContent())
}

export async function appendIdea(app: App, folderPath: string, text: string, source?: string): Promise<void> {
  const clean = text.trim()
  if (!clean) return
  const file = await ensureIdeasFile(app, folderPath)
  const timeText = formatNow()
  await processText(app, file, (raw) => appendIdeaLine(raw, clean, timeText, source))
}

function formatNow(d = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export async function removeIdea(app: App, folderPath: string, lineIndex: number): Promise<void> {
  const file = asFile(app, `${normFolder(folderPath)}/${IDEAS_FILE}`)
  if (!file) return
  await processText(app, file, (raw) => removeIdeaLine(raw, lineIndex))
}

/** 把想法归位到指定章节：先插入到章节「## 灵感与待写」并预览由 UI 完成；成功后把想法行标 [x] 并追加链接。 */
export async function commitIdeaToChapter(
  app: App,
  folderPath: string,
  ideaLineIndex: number,
  expectedIdeaText: string,
  chapterIndex: number,
): Promise<{ chapterPath: string; chapterTitle: string }> {
  const folder = normFolder(folderPath)
  const pf = asFile(app, `${folder}/${PROJECT_FILE}`)
  const ideasFile = asFile(app, `${folder}/${IDEAS_FILE}`)
  if (!pf || !ideasFile) throw new Error('作品索引或想法文件不存在')
  const projectRaw = await app.vault.cachedRead(pf)
  const parsed = parseProjectDoc(projectRaw)
  const chapter = parsed.chapters[chapterIndex]
  if (!chapter || !chapter.valid) throw new Error('目标章节解析失败，不能归位')
  const chapterFile = resolveChapterFile(app, folder, chapter.linkTarget)
  if (!chapterFile) throw new Error(`找不到章节正文：${chapter.linkTarget}.md`)

  const ideasRaw = await app.vault.cachedRead(ideasFile)
  const ideas = parseIdeas(ideasRaw)
  const idea = ideas.find((it) => it.lineIndex === ideaLineIndex && !it.done && it.text === expectedIdeaText)
    ?? ideas.find((it) => !it.done && it.text === expectedIdeaText)
  if (!idea) throw new Error('这条想法已变化或已归位，请刷新后重试')

  const pendingText = idea.sourceText
    ? `${idea.text}（来源：${idea.sourceText}）`
    : idea.text
  await processText(app, chapterFile, (raw) => insertIntoChapterPending(raw, pendingText))
  const link = `[[${chapter.linkTarget}]]`
  try {
    await processText(app, ideasFile, (raw) => {
      const fresh = parseIdeas(raw)
      const target = fresh.find((it) => it.lineIndex === idea.lineIndex && !it.done && it.text === expectedIdeaText)
        ?? fresh.find((it) => !it.done && it.text === expectedIdeaText)
      if (!target) throw new Error('想法在写入过程中发生变化')
      return completeIdeaLine(raw, target.lineIndex, link)
    })
  } catch (err) {
    // 回滚章节里刚插入的那一段，避免半写
    try {
      await processText(app, chapterFile, (raw) => {
        const block = pendingText.startsWith('- ') ? pendingText : `- ${pendingText}`
        const idx = raw.lastIndexOf('\n' + block)
        if (idx < 0) return raw
        return raw.slice(0, idx) + raw.slice(idx + 1 + block.length)
      })
    } catch { /* 回滚失败留给用户可见内容自行处理 */ }
    throw err
  }
  return { chapterPath: chapterFile.path, chapterTitle: chapter.displayTitle }
}

export async function loadIdeasSnapshot(app: App, folderPath: string): Promise<{ raw: string; ideas: IdeaItem[] }> {
  const file = asFile(app, `${normFolder(folderPath)}/${IDEAS_FILE}`)
  if (!file) return { raw: '', ideas: [] }
  try {
    const raw = await app.vault.cachedRead(file)
    return { raw, ideas: parseIdeas(raw) }
  } catch { return { raw: '', ideas: [] } }
}

/** 把支撑文档链接插入当前章节「## 灵感与待写」区块。 */
export async function insertSupportIntoChapter(
  app: App,
  folderPath: string,
  chapterIndex: number,
  supportTitle: string,
): Promise<string> {
  const folder = normFolder(folderPath)
  const pf = asFile(app, `${folder}/${PROJECT_FILE}`)
  if (!pf) throw new Error('找不到 _项目.md')
  const parsed = parseProjectDoc(await app.vault.cachedRead(pf))
  const chapter = parsed.chapters[chapterIndex]
  if (!chapter || !chapter.valid) throw new Error('目标章节解析失败，不能插入资料')
  const chapterFile = resolveChapterFile(app, folder, chapter.linkTarget)
  if (!chapterFile) throw new Error(`找不到章节正文：${chapter.linkTarget}.md`)
  const cleanTitle = supportTitle.replace(/\.md$/i, '')
  await processText(app, chapterFile, (raw) => insertIntoChapterPending(raw, `资料：[[${cleanTitle}]]`))
  return chapterFile.path
}

// ───────────────────────── V5.1 Galley 写回 ─────────────────────────

export type GalleySaveResult =
  | { status: 'saved'; hash: string; mtime: number; text: string }
  | { status: 'conflict'; disk: string; diskHash: string }
  | { status: 'missing' }
  | { status: 'error'; message: string }

/**
 * 整篇章节文件写回（Galley 就地编辑用）。
 * - 与其它写面共用 withFileWriteLock，同一文件串行；
 * - 保存前在 vault.process 回调里比对磁盘内容哈希与基线：不一致不写，返回 conflict 让用户选；
 * - force=true 用于用户明确选择「保留我的并覆盖」。
 */
export async function saveChapterText(
  app: App,
  filePath: string,
  text: string,
  baseHash: string,
  opts: { force?: boolean } = {}
): Promise<GalleySaveResult> {
  return withFileWriteLock(filePath, async () => {
    try {
      const file = asFile(app, filePath)
      if (!file) return { status: 'missing' }
      const holder: { conflict: { disk: string; hash: string } | null } = { conflict: null }
      let nextHash = ''
      await app.vault.process(file, (disk) => {
        const diskHash = hashText(disk)
        if (!opts.force && diskHash !== baseHash) {
          holder.conflict = { disk, hash: diskHash }
          return disk
        }
        nextHash = hashText(text)
        return text
      })
      if (holder.conflict) return { status: 'conflict', disk: holder.conflict.disk, diskHash: holder.conflict.hash }
      if (!nextHash) nextHash = hashText(text)
      let mtime = 0
      try { mtime = file.stat.mtime } catch { mtime = Date.now() }
      return { status: 'saved', hash: nextHash, mtime, text }
    } catch (e) {
      return { status: 'error', message: e instanceof Error ? e.message : String(e) }
    }
  })
}

/** 文件被外部删除后，经用户确认重新创建章节正文（不覆盖任何已存在文件）。 */
export async function recreateChapterFile(app: App, filePath: string, text: string): Promise<GalleySaveResult> {
  return withFileWriteLock(filePath, async () => {
    try {
      const existing = asFile(app, filePath)
      if (existing) {
        await app.vault.modify(existing, text)
        return { status: 'saved', hash: hashText(text), mtime: existing.stat.mtime, text }
      }
      const created = await app.vault.create(filePath, text)
      return { status: 'saved', hash: hashText(text), mtime: created.stat.mtime, text }
    } catch (e) {
      return { status: 'error', message: e instanceof Error ? e.message : String(e) }
    }
  })
}

/** 读章节文件当前磁盘内容（专注返回 / 重新载入用）。 */
export async function readDiskChapter(app: App, filePath: string): Promise<{ status: 'ok'; text: string; hash: string; mtime: number } | { status: 'missing' } | { status: 'error'; message: string }> {
  const file = asFile(app, filePath)
  if (!file) return { status: 'missing' }
  try {
    const text = await app.vault.read(file)
    return { status: 'ok', text, hash: hashText(text), mtime: file.stat.mtime }
  } catch (e) {
    return { status: 'error', message: e instanceof Error ? e.message : String(e) }
  }
}