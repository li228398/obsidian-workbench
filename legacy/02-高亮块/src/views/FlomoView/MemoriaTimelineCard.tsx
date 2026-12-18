import React from 'react'
import { parseTasks, type MemoriaNote } from '../../services/memoriaStore'

interface Props {
  note: MemoriaNote
  onOpen?: (note: MemoriaNote) => void
  /** Phase 2：卡片内直接勾选/取消任务行（写回原 Markdown） */
  onToggleTask?: (note: MemoriaNote, lineIndex: number, done: boolean) => void
  isMobile?: boolean
}

/** Memoria 原生产物的时间线卡片：普通 Markdown 文本，不转高亮块、不写 callout。 */
export function MemoriaTimelineCard({ note, onOpen, onToggleTask, isMobile = false }: Props) {
  const kindLabel = note.kind === 'essay' ? '短文' : '闪念'
  const timeLabel = `${note.date} ${note.time}`
  const tasks = parseTasks(note.content)
  const taskLineSet = new Set(tasks.map((t) => t.index))
  const bodyText = tasks.length > 0
    ? note.content.split('\n').filter((_, index) => !taskLineSet.has(index)).join('\n').trim()
    : note.content
  const tasksLabel = note.taskTotal > 0 ? `任务 ${note.taskTotal - note.taskOpen}/${note.taskTotal}` : ''

  return (
    <article
      className="hb-memoria-card"
      data-source="memoria"
      data-kind={note.kind}
      data-mobile={isMobile ? 'true' : 'false'}
      onClick={() => onOpen?.(note)}
    >
      <header className="hb-memoria-card-head">
        <span className="hb-memoria-card-kind" data-kind={note.kind}>{kindLabel}</span>
        <span className="hb-memoria-card-time">
          <span aria-hidden="true">◷</span>
          {timeLabel}
        </span>
      </header>
      <p className="hb-memoria-card-content">{bodyText}</p>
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
      <footer className="hb-memoria-card-foot">
        {note.tags.map((tag) => (
          <span key={tag} className="hb-memoria-card-tag">#{tag}</span>
        ))}
        {tasksLabel && <span className="hb-memoria-card-meta">{tasksLabel}</span>}
        {note.hasImage && <span className="hb-memoria-card-meta">含图片</span>}
        {onOpen && (
          <button
            type="button"
            className="hb-memoria-card-open"
            onClick={(event) => {
              event.stopPropagation()
              onOpen(note)
            }}
          >打开年记</button>
        )}
      </footer>
    </article>
  )
}