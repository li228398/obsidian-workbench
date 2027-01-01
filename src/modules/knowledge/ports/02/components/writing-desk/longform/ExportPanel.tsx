// 豆包工作 · V5.2 导出成稿面板：一次性编译导出到 `<作品>/_成稿/`，不覆盖源稿、不进 _项目.md 章节列表
import React, { useEffect, useMemo, useState } from 'react'
import type { App } from 'obsidian'
import { UiIcon } from '../../Icons'
import type { DeliverIssue } from './stages-model'
import { DELIVER_KIND_LABEL } from './stages-model'
import { exportDateKey } from './timeline-model'
import {
  DEFAULT_EXPORT_OPTIONS,
  buildExportPath,
  compileManuscript,
  type ExportChapter,
  type ExportOptions,
} from './export-model'

export interface ExportPanelProps {
  app: App
  projectFolder: string
  projectName: string
  chapters: Array<{ index: number; title: string; path: string; exists: boolean }>
  currentIndex: number
  warnings: DeliverIssue[]
  onClose: () => void
  onOpenFile: (path: string) => void
  /** 解析块 id → 源块（用于导出时把引用链接展开成真实原文）；缺省时退回只显示标题 */
  resolveCitation?: (blockId: string) => { content?: string; title?: string; fileName?: string; filePath?: string; paragraphText?: string } | null
}

export function ExportPanel({ app, projectFolder, projectName, chapters, currentIndex, warnings, onClose, onOpenFile, resolveCitation }: ExportPanelProps) {
  const exportable = useMemo(() => chapters.filter((c) => c.exists && c.path), [chapters])
  const [scope, setScope] = useState<'all' | 'custom' | 'current'>('all')
  const [picked, setPicked] = useState<Record<number, boolean>>(() => Object.fromEntries(exportable.map((c) => [c.index, true])))
  const [opts, setOpts] = useState<ExportOptions>({ ...DEFAULT_EXPORT_OPTIONS })
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [result, setResult] = useState<{ path: string; words: number; chapters: number } | null>(null)
  const [presetLoaded, setPresetLoaded] = useState(false)
  const presetPath = `${projectFolder.replace(/\/+$/, '')}/_导出预设.json`

  // V5.2 导出预设持久化：每个作品一份 `_导出预设.json`，下次打开自动回填范围与清理选项。
  useEffect(() => {
    let alive = true
    void (async () => {
      try {
        if (!(await app.vault.adapter.exists(presetPath))) return
        const raw = await app.vault.adapter.read(presetPath)
        const saved = JSON.parse(raw) as { scope?: string; opts?: Partial<ExportOptions> }
        if (!alive || !saved || typeof saved !== 'object') return
        if (saved.scope === 'all' || saved.scope === 'current' || saved.scope === 'custom') setScope(saved.scope)
        if (saved.opts && typeof saved.opts === 'object') {
          setOpts((prev) => ({
            ...prev,
            stripFrontmatter: typeof saved.opts!.stripFrontmatter === 'boolean' ? saved.opts!.stripFrontmatter : prev.stripFrontmatter,
            stripCallouts: typeof saved.opts!.stripCallouts === 'boolean' ? saved.opts!.stripCallouts : prev.stripCallouts,
            linksToText: typeof saved.opts!.linksToText === 'boolean' ? saved.opts!.linksToText : prev.linksToText,
            embedsToText: typeof saved.opts!.embedsToText === 'boolean' ? saved.opts!.embedsToText : prev.embedsToText,
            chapterHeading: [0, 1, 2, 3].includes(Number(saved.opts!.chapterHeading)) ? (Number(saved.opts!.chapterHeading) as ExportOptions['chapterHeading']) : prev.chapterHeading,
            separator: typeof saved.opts!.separator === 'string' ? saved.opts!.separator : prev.separator,
          }))
        }
        if (alive) setPresetLoaded(true)
      } catch { /* 预设损坏时忽略，用默认值 */ }
    })()
    return () => { alive = false }
  }, [app, presetPath])

  const targetChapters = useMemo(() => {
    if (scope === 'current') return exportable.filter((c) => c.index === currentIndex)
    if (scope === 'custom') return exportable.filter((c) => picked[c.index])
    return exportable
  }, [scope, exportable, picked, currentIndex])

  const patch = (p: Partial<ExportOptions>) => setOpts((prev) => ({ ...prev, ...p }))

  const runExport = async () => {
    if (targetChapters.length === 0) { setErr('没有可导出的章节'); return }
    setBusy(true); setErr(''); setResult(null)
    try {
      const loaded: ExportChapter[] = []
      for (const ch of targetChapters) {
        const file = app.vault.getAbstractFileByPath(ch.path)
        if (!file) continue
        const text = await app.vault.cachedRead(file as any)
        loaded.push({ title: ch.title, body: text })
      }
      if (loaded.length === 0) { setErr('所选章节文件都读不到'); return }
      const content = compileManuscript(loaded, opts, projectName, resolveCitation)
      const dir = `${projectFolder.replace(/\/+$/, '')}/_成稿`
      const exists = await app.vault.adapter.exists(dir)
      if (!exists) await app.vault.createFolder(dir)
      const path = buildExportPath(projectFolder, projectName, exportDateKey(), (p) => !!app.vault.getAbstractFileByPath(p))
      await app.vault.create(path, content)
      try {
        await app.vault.adapter.write(presetPath, JSON.stringify({ scope, opts, updatedAt: new Date().toISOString() }, null, 2))
      } catch { /* 预设保存失败不影响本次导出 */ }
      const words = content.replace(/\s+/g, '').length
      setResult({ path, words, chapters: loaded.length })
    } catch (e) {
      setErr(`导出失败：${e instanceof Error ? e.message : String(e)}`)
    } finally { setBusy(false) }
  }

  return (
    <div className="wb-wd-lf-overlay" role="dialog" aria-modal="true" aria-label="导出成稿" onClick={(e) => { if (e.target === e.currentTarget && !busy) onClose() }}>
      <div className="wb-wd-lf-modal wb-wd-export-modal">
        <div className="wb-wd-lf-modal-head">
          <strong>导出成稿</strong>
          <span className="wb-wd-lf-pane-meta">{projectName} · 源稿不会被覆盖{presetLoaded ? ' · 已载入上次导出预设' : ''}</span>
          <button type="button" className="wb-wd-btn wb-wd-btn--icon" onClick={onClose} disabled={busy} aria-label="关闭"><UiIcon name="x" size={14} /></button>
        </div>
        <div className="wb-wd-lf-modal-body wb-wd-export-body">
          <section className="wb-wd-export-section">
            <div className="wb-wd-export-label">导出范围</div>
            <div className="wb-wd-export-scopes" role="radiogroup" aria-label="导出范围">
              <label><input type="radio" name="wb-export-scope" checked={scope === 'all'} onChange={() => setScope('all')} /><span>全部章节（{exportable.length}）</span></label>
              <label><input type="radio" name="wb-export-scope" checked={scope === 'current'} onChange={() => setScope('current')} /><span>当前章</span></label>
              <label><input type="radio" name="wb-export-scope" checked={scope === 'custom'} onChange={() => setScope('custom')} /><span>手选章节</span></label>
            </div>
            {scope === 'custom' && (
              <ul className="wb-wd-export-picks">
                {exportable.map((c) => (
                  <li key={c.index}>
                    <label>
                      <input type="checkbox" checked={!!picked[c.index]} onChange={(e) => setPicked((prev) => ({ ...prev, [c.index]: e.target.checked }))} />
                      <span>{c.title}</span>
                    </label>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="wb-wd-export-section">
            <div className="wb-wd-export-label">清理步骤</div>
            <div className="wb-wd-export-checks">
              <label><input type="checkbox" checked={opts.stripFrontmatter} onChange={(e) => patch({ stripFrontmatter: e.target.checked })} /><span>去 frontmatter</span></label>
              <label><input type="checkbox" checked={opts.stripCallouts} onChange={(e) => patch({ stripCallouts: e.target.checked })} /><span>去 callout 标记与 ==高亮==</span></label>
              <label><input type="checkbox" checked={opts.linksToText} onChange={(e) => patch({ linksToText: e.target.checked })} /><span>wikilink 转文字</span></label>
              <label><input type="checkbox" checked={opts.embedsToText} onChange={(e) => patch({ embedsToText: e.target.checked })} /><span>嵌入引用转「（引用：…）」</span></label>
            </div>
            <div className="wb-wd-export-row">
              <label>
                <span>章标题级别</span>
                <select value={opts.chapterHeading} onChange={(e) => patch({ chapterHeading: Number(e.target.value) as ExportOptions['chapterHeading'] })}>
                  <option value={0}>不加章标题</option>
                  <option value={1}>章名用 #</option>
                  <option value={2}>章名用 ##</option>
                  <option value={3}>章名用 ###</option>
                </select>
              </label>
              <label>
                <span>章节间分隔</span>
                <select value={opts.separator} onChange={(e) => patch({ separator: e.target.value })}>
                  <option value={'\n\n---\n\n'}>分隔线（---）</option>
                  <option value={'\n\n'}>仅空行</option>
                </select>
              </label>
            </div>
          </section>

          {warnings.length > 0 && (
            <section className="wb-wd-export-section wb-wd-export-warn">
              <div className="wb-wd-export-label"><UiIcon name="alert-triangle" size={13} /> 交付体检还有 {warnings.length} 项提醒（导出不会自动修复）</div>
              <ul className="wb-wd-export-warnlist">
                {warnings.slice(0, 5).map((w, i) => (
                  <li key={i}><span className="wb-wd-lf-ref-badge" data-state="planned">{DELIVER_KIND_LABEL[w.kind]}</span><span>{w.chapterTitle} · {w.detail}</span></li>
                ))}
                {warnings.length > 5 ? <li className="wb-wd-lf-pane-meta">另有 {warnings.length - 5} 项，先回交付体检查看</li> : null}
              </ul>
            </section>
          )}

          <div className="wb-wd-export-foot">
            <span className="wb-wd-lf-pane-meta">将编译 {targetChapters.length} 章 → {projectFolder}/_成稿/</span>
            <button type="button" className="wb-wd-btn wb-wd-btn--primary" disabled={busy || targetChapters.length === 0} onClick={() => void runExport()}>
              <UiIcon name="download" size={14} /><span>{busy ? '正在导出…' : '导出成稿'}</span>
            </button>
          </div>
          {result && (
            <div className="wb-wd-export-result">
              <UiIcon name="check-circle-2" size={14} />
              <span>已导出 {result.chapters} 章 · {result.words} 字 → {result.path}</span>
              <button type="button" className="wb-wd-btn wb-wd-btn--ghost" onClick={() => onOpenFile(result.path)}><UiIcon name="arrow-up-right" size={12} /><span>打开成稿</span></button>
            </div>
          )}
          {err && <div className="wb-wd-lf-error"><UiIcon name="alert-triangle" size={14} /><span>{err}</span></div>}
        </div>
      </div>
    </div>
  )
}