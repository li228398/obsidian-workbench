import { useEffect, useMemo, useRef, useState } from 'react'
import type { App } from 'obsidian'
import { UiIcon } from '../../Icons'
import { fmtWordCount } from '../../../../../../../core/util/word-count'
import {
  defaultSettingContent,
  filterSettingNoteCandidates,
  includedNotesInSetting,
  insertNotesIntoReviewSetting,
  isReviewSettingDraft,
  parseSettingPreview,
  removeNoteFromSetting,
  settingWordCount,
  type SettingNoteCandidate,
  type SettingPreviewBlock,
  type SettingTemplateKind,
} from './setting-model'
import { SETTING_FILE, type LoadedProject } from './types'

interface SettingPanelProps {
  app: App
  project: LoadedProject
  busy: boolean
  onSave: (raw: string) => Promise<boolean>
  onOpenFile: (path: string, line?: number) => void
}

function SettingPreviewLine({ block }: { block: SettingPreviewBlock }) {
  if (block.kind === 'li') {
    return (
      <div className="wb-wd-lf-setting-line wb-wd-lf-setting-li">
        <span className="wb-wd-lf-setting-dot" aria-hidden="true">•</span>
        <span>{block.text}</span>
      </div>
    )
  }
  return (
    <div className={`wb-wd-lf-setting-line wb-wd-lf-setting-${block.kind}`} data-kind={block.kind}>
      {block.text}
    </div>
  )
}

/**
 * 右侧「核心设定」：查看 / 编辑作品文件夹里的 `_设定.md`。
 * 默认只读预览，点铅笔才进入编辑；保存成功后才退出编辑，失败保留草稿。
 */
export function SettingPanel({ app, project, busy, onSave, onOpenFile }: SettingPanelProps) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const [pickerOpen, setPickerOpen] = useState(false)
  const [pickerQuery, setPickerQuery] = useState('')
  const [pendingNotes, setPendingNotes] = useState<SettingNoteCandidate[]>([])
  const taRef = useRef<HTMLTextAreaElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const raw = project.settingRaw || ''
  const hasContent = raw.trim().length > 0
  const exists = project.settingExists || hasContent
  const words = useMemo(() => settingWordCount(raw), [raw])
  const blocks = useMemo(() => parseSettingPreview(raw), [raw])
  const dirty = editing && draft !== raw
  const reviewDraft = useMemo(() => editing && isReviewSettingDraft(draft), [editing, draft])
  const includedNotes = useMemo(() => (editing ? includedNotesInSetting(draft) : []), [editing, draft])
  const noteCandidates = useMemo(() => {
    if (!pickerOpen || !reviewDraft) return []
    try {
      const files = app.vault.getMarkdownFiles().map((f) => ({
        path: f.path,
        basename: f.basename,
        mtime: f.stat?.mtime ?? 0,
      }))
      return filterSettingNoteCandidates(files, pickerQuery, {
        excludeUnder: project.folderPath,
        included: includedNotes.map((n) => n.target),
      })
    } catch {
      return []
    }
  }, [app, pickerOpen, reviewDraft, pickerQuery, project.folderPath, includedNotes])
  const templateSwitch = useMemo(() => {
    if (!editing || !draft.trim()) return null
    const current = draft.trim()
    if (current === defaultSettingContent('fiction').trim()) return { next: 'review' as SettingTemplateKind, label: '换成综述骨架' }
    if (current === defaultSettingContent('review').trim()) return { next: 'fiction' as SettingTemplateKind, label: '换成创作骨架' }
    return null
  }, [editing, draft])

  useEffect(() => {
    if (!editing) return
    try { taRef.current?.focus() } catch { /* 忽略失焦时机 */ }
  }, [editing])

  useEffect(() => {
    if (!pickerOpen) return
    try { searchRef.current?.focus() } catch { /* 忽略失焦时机 */ }
  }, [pickerOpen])

  const beginEdit = (kind: SettingTemplateKind = 'fiction') => {
    setDraft(raw.trim() ? raw : defaultSettingContent(kind))
    setPickerOpen(false)
    setPickerQuery('')
    setPendingNotes([])
    setEditing(true)
  }

  const cancelEdit = () => {
    if (busy) return
    setEditing(false)
    setDraft('')
    setPickerOpen(false)
    setPickerQuery('')
    setPendingNotes([])
  }

  const togglePending = (note: SettingNoteCandidate) => {
    setPendingNotes((prev) => (
      prev.some((p) => p.path === note.path)
        ? prev.filter((p) => p.path !== note.path)
        : [...prev, note]
    ))
  }

  const applyPendingNotes = () => {
    if (pendingNotes.length === 0) return
    setDraft((prev) => insertNotesIntoReviewSetting(prev, pendingNotes.map((n) => ({ path: n.path, title: n.title }))))
    setPendingNotes([])
    setPickerOpen(false)
    setPickerQuery('')
    try { taRef.current?.focus() } catch { /* 忽略失焦时机 */ }
  }

  const save = async () => {
    if (busy || !dirty) return
    const ok = await onSave(draft)
    if (ok) {
      setEditing(false)
      setDraft('')
      setPickerOpen(false)
      setPickerQuery('')
      setPendingNotes([])
    }
  }

  return (
    <section className="wb-wd-lf-setting" data-editing={editing} aria-label="核心设定">
      <div className="wb-wd-lf-pane-head">
        <span><UiIcon name="book-open" size={14} /> 核心设定</span>
        <span className="wb-wd-lf-pane-meta">{exists ? `${fmtWordCount(words)} 字` : '未建立'}</span>
        {!editing && (
          <span className="wb-wd-lf-setting-head-actions">
            {exists && (
              <button
                type="button"
                className="wb-wd-btn wb-wd-btn--icon"
                onClick={() => onOpenFile(`${project.folderPath}/${SETTING_FILE}`, 1)}
                title="在编辑器中打开 _设定.md"
                aria-label="在编辑器中打开核心设定"
              >
                <UiIcon name="arrow-up-right" size={14} />
              </button>
            )}
            {hasContent && (
              <button
                type="button"
                className="wb-wd-btn wb-wd-btn--icon"
                onClick={() => beginEdit('fiction')}
                disabled={busy}
                title="编辑核心设定"
                aria-label="编辑核心设定"
              >
                <UiIcon name="pencil" size={14} />
              </button>
            )}
          </span>
        )}
      </div>

      {editing ? (
        <div className="wb-wd-lf-setting-edit">
          <textarea
            ref={taRef}
            className="wb-wd-lf-setting-input"
            value={draft}
            rows={9}
            disabled={busy}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if ((e.nativeEvent as any).isComposing) return
              if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); void save() }
              else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancelEdit() }
            }}
            placeholder="写清核心设定、规则、概念或来源口径…"
            aria-label="核心设定内容"
          />
          {templateSwitch && (
            <div className="wb-wd-lf-setting-switchrow">
              <button
                type="button"
                className="wb-wd-lf-setting-switch"
                onClick={() => {
                  setDraft(defaultSettingContent(templateSwitch.next))
                  setPickerOpen(false)
                  setPendingNotes([])
                  setPickerQuery('')
                }}
                disabled={busy}
              >
                <UiIcon name="shuffle" size={12} />
                <span>{templateSwitch.label}</span>
              </button>
            </div>
          )}
          {reviewDraft && (
            <div className="wb-wd-lf-setting-notes" data-open={pickerOpen}>
              <div className="wb-wd-lf-setting-notes-head">
                <span className="wb-wd-lf-setting-notes-title">
                  <UiIcon name="link" size={12} />
                  <span>纳入的笔记{includedNotes.length > 0 ? ` · ${includedNotes.length}` : ''}</span>
                </span>
                <button
                  type="button"
                  className="wb-wd-lf-setting-notes-pick"
                  onClick={() => {
                    setPickerOpen((v) => !v)
                    setPickerQuery('')
                    setPendingNotes([])
                  }}
                  disabled={busy}
                  aria-expanded={pickerOpen}
                >
                  <UiIcon name={pickerOpen ? 'chevron-up' : 'plus'} size={12} />
                  <span>{pickerOpen ? '收起选择器' : '选择笔记…'}</span>
                </button>
              </div>
              {includedNotes.length > 0 ? (
                <div className="wb-wd-lf-setting-notes-list">
                  {includedNotes.map((note) => (
                    <span key={note.target} className="wb-wd-lf-setting-note-chip" title={note.target}>
                      <button
                        type="button"
                        className="wb-wd-lf-setting-note-open"
                        onClick={() => onOpenFile(`${note.target}.md`, 1)}
                        disabled={busy}
                        title={`打开 ${note.title}`}
                      >
                        {note.title}
                      </button>
                      <button
                        type="button"
                        className="wb-wd-lf-setting-note-del"
                        onClick={() => setDraft((prev) => removeNoteFromSetting(prev, note.target))}
                        disabled={busy}
                        aria-label={`从纳入列表移除 ${note.title}`}
                        title="从纳入列表移除"
                      >
                        <UiIcon name="x" size={10} />
                      </button>
                    </span>
                  ))}
                </div>
              ) : (
                <div className="wb-wd-lf-setting-notes-empty">还没纳入笔记；点右侧「选择笔记…」从仓库里挑，自动写进「纳入哪些笔记」。</div>
              )}
              {pickerOpen && (
                <div className="wb-wd-lf-setting-picker">
                  <div className="wb-wd-lf-setting-picker-search">
                    <UiIcon name="search" size={13} />
                    <input
                      ref={searchRef}
                      type="search"
                      value={pickerQuery}
                      onChange={(e) => setPickerQuery(e.target.value)}
                      placeholder="搜笔记标题或路径…"
                      aria-label="搜索要纳入的笔记"
                      onKeyDown={(e) => {
                        e.stopPropagation()
                        if (e.key === 'Escape') { e.preventDefault(); setPickerOpen(false) }
                        if (e.key === 'Enter' && pendingNotes.length > 0) { e.preventDefault(); applyPendingNotes() }
                      }}
                    />
                  </div>
                  <div className="wb-wd-lf-setting-picker-list" role="listbox" aria-multiselectable="true" aria-label="候选笔记">
                    {noteCandidates.length > 0 ? noteCandidates.map((note) => {
                      const on = pendingNotes.some((p) => p.path === note.path)
                      const folder = note.path.split('/').slice(0, -1).join('/')
                      return (
                        <button
                          key={note.path}
                          type="button"
                          className="wb-wd-lf-setting-picker-row"
                          aria-pressed={on}
                          onClick={() => togglePending(note)}
                          title={note.path}
                        >
                          <span className="wb-wd-lf-setting-picker-check" aria-hidden="true">
                            <UiIcon name={on ? 'check' : 'file-text'} size={12} />
                          </span>
                          <span className="wb-wd-lf-setting-picker-main">
                            <span className="wb-wd-lf-setting-picker-title">{note.title}</span>
                            {folder ? <span className="wb-wd-lf-setting-picker-folder">{folder}</span> : null}
                          </span>
                        </button>
                      )
                    }) : (
                      <div className="wb-wd-lf-setting-picker-empty">
                        {pickerQuery.trim() ? '没有匹配的笔记（内部文件、本作品文件夹与已纳入的会跳过）。' : '仓库里没有可选的笔记。'}
                      </div>
                    )}
                  </div>
                  <div className="wb-wd-lf-setting-picker-foot">
                    <span className="wb-wd-lf-setting-picker-count">{pendingNotes.length ? `待加入 ${pendingNotes.length} 篇` : '点选要纳入的笔记'}</span>
                    <button
                      type="button"
                      className="wb-wd-lf-setting-picker-cancel"
                      onClick={() => { setPickerOpen(false); setPendingNotes([]); setPickerQuery('') }}
                      disabled={busy}
                    >取消</button>
                    <button
                      type="button"
                      className="wb-wd-btn wb-wd-btn--primary"
                      onClick={applyPendingNotes}
                      disabled={busy || pendingNotes.length === 0}
                    >
                      <UiIcon name="plus" size={12} />
                      <span>加入所选</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
          <div className="wb-wd-lf-setting-actions">
            <span className="wb-wd-lf-setting-state">{dirty ? '未保存' : '已保存'}</span>
            <button type="button" className="wb-wd-btn wb-wd-btn--ghost" onClick={cancelEdit} disabled={busy}>取消</button>
            <button type="button" className="wb-wd-btn wb-wd-btn--primary" onClick={() => void save()} disabled={busy || !dirty}>
              <UiIcon name="save" size={13} />
              <span>保存</span>
            </button>
          </div>
        </div>
      ) : hasContent ? (
        <div className="wb-wd-lf-setting-view" tabIndex={0} aria-label="核心设定预览">
          {blocks.length > 0
            ? blocks.map((block, i) => <SettingPreviewLine key={`${block.kind}-${i}-${block.text.slice(0, 12)}`} block={block} />)
            : <div className="wb-wd-lf-setting-emptytext">设定文件还是空的，点右上角铅笔开始写。</div>}
        </div>
      ) : (
        <div className="wb-wd-lf-setting-empty">
          <span>选一份骨架开始写，内容会存进作品文件夹的 `_设定.md`，之后可随时修改。</span>
          <div className="wb-wd-lf-setting-templates">
            <button type="button" className="wb-wd-btn wb-wd-btn--primary" onClick={() => beginEdit('fiction')} disabled={busy} title="世界规则、人物关系、时间线与禁忌">
              <UiIcon name="book-open" size={13} />
              <span>创作设定</span>
            </button>
            <button type="button" className="wb-wd-btn" onClick={() => beginEdit('review')} disabled={busy} title="主题范围、核心论点、证据来源与口径">
              <UiIcon name="clipboard-list" size={13} />
              <span>综述设定</span>
            </button>
          </div>
        </div>
      )}
    </section>
  )
}
