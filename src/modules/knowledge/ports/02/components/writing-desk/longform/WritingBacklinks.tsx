// 豆包工作 · V5.1 引用管理反查：列出引用当前高亮块 / 文档的写作章节（正文或计划引用）
import React, { useEffect, useState } from 'react'
import type { App } from 'obsidian'
import { UiIcon } from '../../Icons'
import { PROJECT_FILE, type PlannedRefMeta } from './types'
import { parseProjectDoc } from './model'
import { resolveChapterFile } from './service'
import {
  matchesPlannedRef,
  matchesWritingTarget,
  type WritingRefHit,
  type WritingRefTarget,
} from './ref-backlinks-model'

async function findWritingBacklinks(app: App, target: WritingRefTarget): Promise<WritingRefHit[]> {
  if (!target.blockId && !target.docTitle) return []
  // 不写死某个根目录：写作台根目录可在设置里改，作品靠文件夹里的 _项目.md 识别。
  const projectFiles = app.vault.getMarkdownFiles().filter((f) => f.name === PROJECT_FILE && !f.path.startsWith('.'))
  const out: WritingRefHit[] = []
  for (const pf of projectFiles) {
    const folder = pf.parent?.path ?? ''
    if (!folder) continue
    let parsed: ReturnType<typeof parseProjectDoc>
    try { parsed = parseProjectDoc(await app.vault.cachedRead(pf)) } catch { continue }
    if (!parsed.hasType) continue
    const projectName = (folder.split('/').pop() || folder).trim()
    for (const ch of parsed.chapters) {
      if (!ch.valid) continue
      const file = resolveChapterFile(app, folder, ch.linkTarget)
      let body = ''
      if (file) { try { body = await app.vault.cachedRead(file) } catch { body = '' } }
      const bodyHit = matchesWritingTarget(body, target)
      const plannedHit = (ch.plannedRefs ?? []).some((r: PlannedRefMeta) => matchesPlannedRef(r, target))
      if (!bodyHit && !plannedHit) continue
      out.push({
        projectName,
        projectPath: folder,
        chapterIndex: ch.index,
        chapterTitle: ch.displayTitle || ch.linkTarget,
        chapterPath: file?.path ?? `${folder}/${ch.linkTarget}.md`,
        reason: bodyHit && plannedHit ? 'both' : plannedHit ? 'planned' : 'body',
      })
    }
  }
  out.sort((a, b) => a.projectName.localeCompare(b.projectName) || a.chapterIndex - b.chapterIndex)
  return out
}

const REASON_LABEL: Record<WritingRefHit['reason'], string> = {
  body: '正文引用',
  planned: '计划引用',
  both: '正文 + 计划',
}

export function WritingBacklinks({
  app,
  target,
  onNavigate,
  label = '写作章节引用',
}: {
  app: App
  target: WritingRefTarget
  onNavigate: (path: string, line?: number) => void
  label?: string
}) {
  const [hits, setHits] = useState<WritingRefHit[] | null>(null)
  const blockId = target.blockId ?? ''
  const docTitle = target.docTitle ?? ''
  useEffect(() => {
    let alive = true
    setHits(null)
    void findWritingBacklinks(app, { blockId: blockId || undefined, docTitle: docTitle || undefined })
      .then((r) => { if (alive) setHits(r) })
      .catch(() => { if (alive) setHits([]) })
    return () => { alive = false }
  }, [app, blockId, docTitle])
  return (
    <section className="wb-wd-refback" aria-label={label}>
      <div className="wb-wd-refback-head">
        <UiIcon name="book-open" size={13} />
        <span>{label}</span>
        {hits && hits.length > 0 ? <span className="wb-wd-refback-count">{hits.length}</span> : null}
      </div>
      {hits === null ? (
        <div className="wb-wd-refback-empty">正在查找写作章节…</div>
      ) : hits.length === 0 ? (
        <div className="wb-wd-refback-empty">还没有长文写作章节引用它</div>
      ) : (
        <ul className="wb-wd-refback-list">
          {hits.map((hit) => (
            <li key={`${hit.projectPath}#${hit.chapterIndex}`}>
              <button
                type="button"
                className="wb-wd-refback-row"
                onClick={() => onNavigate(hit.chapterPath, 1)}
                title={`${hit.projectPath} · 打开本章`}
              >
                <span className="wb-wd-refback-proj">{hit.projectName}</span>
                <span className="wb-wd-refback-chapter">{hit.chapterTitle}</span>
                <span className="wb-wd-refback-why">{REASON_LABEL[hit.reason]}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}