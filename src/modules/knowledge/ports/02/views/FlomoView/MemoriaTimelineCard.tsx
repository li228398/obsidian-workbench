import React, { useState } from 'react'
import { parseTasks, type MemoriaNote } from '../../services/memoriaStore'

interface Props {
  note: MemoriaNote
  onOpen?: (note: MemoriaNote) => void
  /** Phase 2：卡片内直接勾选/取消任务行（写回原 Markdown） */
  onToggleTask?: (note: MemoriaNote, lineIndex: number, done: boolean) => void
  /** Phase 2：卡片内直接编辑正文 / 删除整条 */
  onUpdate?: (note: MemoriaNote, content: string) => void
  onDelete?: (note: MemoriaNote) => void
  isMobile?: boolean
}

/** Memoria 原生产物的时间线卡片：普通 Markdown 文本，不转高亮块、不写 callout。 */
export function MemoriaTimelineCard({ note, onOpen, onToggleTask, onUpdate, onDelete, isMobile = false }: Props) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(note.content)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const kindLabel = note.kind === 'essay' ? '短文' : '闪念'
  const timeLabel = `${note.date} ${note.time}`
  const tasks = parseTasks(note.content)
  const taskLineSet = new Set(tasks.map((t) => t.index))
  const bodyText = tasks.length > 0
    ? note.content.split('\n').filter((_, index) => !taskLineSet.has(index)).join('\n').trim()
    : note.content
  const tasksLabel = note.taskTotal > 0 ? `任务 ${note.taskTotal - note.taskOpen}/${note.taskTotal}` : ''

  const stop = (event: React.MouseEvent) => event.stopPropagation()
  const saveEdit = () => {
    const text = draft.trim()
    if (!text) return
    onUpdate?.(note, text)
    setEditing(false)
  }

  return (
    <article
      className="hb-memoria-card"
      data-source="memoria"
      data-kind={note.kind}
      data-mobile={isMobile ? 'true' : 'false'}
      onClick={() => { if (!editing) onOpen?.(note) }}
    >
      <header className="hb-memoria-card-head">
        <span className="hb-memoria-card-kind" data-kind={note.kind}>{kindLabel}</span>
        <span className="hb-memoria-card-time">
          <span aria-hidden="true">◷</span>
          {timeLabel}
        </span>
      </header>

      {editing ? (
        <div className="hb-memoria-card-edit">
          <textarea
            className="hb-memoria-card-edit-input"
            value={draft}
            rows={3}
            aria-label="编辑闪念正文"
            onClick={stop}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
                event.preventDefault()
                saveEdit()
              } else if (event.key === 'Escape') {
                event.stopPropagation()
                setEditing(false)
                setDraft(note.content)
              }
            }}
          />
          <div className="hb-memoria-card-edit-actions">
            <button type="button" className="hb-memoria-card-act" onClick={(event) => { stop(event); setEditing(false); setDraft(note.content) }}>取消</button>
            <button type="button" className="hb-memoria-card-act" data-primary="true" disabled={!draft.trim()} onClick={(event) => { stop(event); saveEdit() }}>保存</button>
          </div>
        </div>
      ) : (
        <>
          {bodyText && <p className="hb-memoria-card-content">{bodyText}</p>}
          {tasks.length > 0 && (
            <ul className="hb-memoria-card-tasks">
              {tasks.map((task) => (
                <li key={task.index} className="hb-memoria-card-task" data-done={task.done ? 'true' : 'false'}>
                  <label className="hb-memoria-card-task-label">
                    <input
                      type="checkbox"
                      checked={task.done}
                      disabled={!onToggleTask}
                      onClick={(event) => event.stopPropagation()}
                      onChange={(event) => {
                        event.stopPropagation()
                        onToggleTask?.(note, task.index, event.target.checked)
                      }}
                    />
                    <span>{task.text}</span>
                  </label>
                </li>
              ))}
            </ul>
          )}
        </>
      )}

      <footer className="hb-memoria-card-foot">
        {note.tags.map((tag) => (
          <span key={tag} className="hb-memoria-card-tag">#{tag}</span>
        ))}
        {tasksLabel && <span className="hb-memoria-card-meta">{tasksLabel}</span>}
        {note.hasImage && <span className="hb-memoria-card-meta">含图片</span>}
        <span className="hb-memoria-card-actions">
          {!editing && onUpdate && (
            <button
              type="button"
              className="hb-memoria-card-open"
              onClick={(event) => { stop(event); setDraft(note.content); setEditing(true) }}
            >编辑</button>
          )}
          {!editing && onDelete && (
            <button
              type="button"
              className="hb-memoria-card-open"
              data-danger={confirmDelete ? 'true' : 'false'}
              onClick={(event) => {
                stop(event)
                if (confirmDelete) {
                  onDelete(note)
                  setConfirmDelete(false)
                } else {
                  setConfirmDelete(true)
                }
              }}
              onBlur={() => setConfirmDelete(false)}
            >{confirmDelete ? '确认删除' : '删除'}</button>
          )}
          {onOpen && (
            <button
              type="button"
              className="hb-memoria-card-open"
              onClick={(event) => { stop(event); onOpen(note) }}
            >打开年记</button>
          )}
        </span>
      </footer>
    </article>
  )
}