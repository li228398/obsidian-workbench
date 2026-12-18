import React from 'react'
import type { MemoriaNote } from '../../services/memoriaStore'

interface Props {
  note: MemoriaNote
  onOpen?: (note: MemoriaNote) => void
  isMobile?: boolean
}

/** Memoria 原生产物的只读时间线卡片：普通 Markdown 文本，不转高亮块、不写 callout。 */
export function MemoriaTimelineCard({ note, onOpen, isMobile = false }: Props) {
  const kindLabel = note.kind === 'essay' ? '短文' : '闪念'
  const timeLabel = `${note.date} ${note.time}`
  const tasks = note.taskTotal > 0 ? `任务 ${note.taskTotal - note.taskOpen}/${note.taskTotal}` : ''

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
      <p className="hb-memoria-card-content">{note.content}</p>
      <footer className="hb-memoria-card-foot">
        {note.tags.map((tag) => (
          <span key={tag} className="hb-memoria-card-tag">#{tag}</span>
        ))}
        {tasks && <span className="hb-memoria-card-meta">{tasks}</span>}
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