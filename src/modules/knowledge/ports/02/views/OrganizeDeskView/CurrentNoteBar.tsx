import React from 'react'
import { UiIcon } from '../../components/Icons'

export type CurrentNoteZone = 'A' | 'B' | 'C' | 'D' | 'other'

export interface CurrentNoteInfo {
  path: string
  basename: string
}

interface CurrentNoteBarProps {
  file: CurrentNoteInfo | null
  zone: CurrentNoteZone
  surface: 'main' | 'rail'
  onOpen: () => void
  /** A 区文档：定位到分类参考对应父级目录 */
  onLocateA?: () => void
  /** D 区文档：在 D→A 落位中筛选当前文档 */
  onFilterD?: () => void
  /** C 区文档：打开大纲收集 */
  onCollectC?: () => void
}

function zoneLabel(zone: CurrentNoteZone): string {
  switch (zone) {
    case 'A': return 'A 永久笔记'
    case 'B': return 'B 日常笔记'
    case 'C': return 'C 未完成笔记'
    case 'D': return 'D 待审查中转'
    default: return '未在四区'
  }
}

function zoneTone(zone: CurrentNoteZone): string {
  if (zone === 'A') return 'ok'
  if (zone === 'D') return 'warn'
  if (zone === 'C') return 'info'
  return 'muted'
}

/**
 * 当前文档上下文条（主区 / 侧边栏共用）：
 * 在侧边栏整理台里阅读笔记时，不用离开当前文档就能看所属区，并一键：
 * 打开当前笔记 / 定位 A 分类 / 筛选 D 落位 / 打开大纲收集。
 */
export function CurrentNoteBar({
  file,
  zone,
  surface,
  onOpen,
  onLocateA,
  onFilterD,
  onCollectC,
}: CurrentNoteBarProps) {
  if (!file) return null
  const zoneText = zoneLabel(zone)
  return (
    <div className="wb-od-current" data-surface={surface} data-zone={zone} aria-label="当前文档">
      <div className="wb-od-current-main">
        <span className="wb-od-current-icon" aria-hidden="true">
          <UiIcon name={zone === 'A' ? 'folder-open' : zone === 'D' ? 'inbox' : 'file-text'} size={14} />
        </span>
        <div className="wb-od-current-text">
          <div className="wb-od-current-titleline">
            <span className="wb-od-current-kicker">当前文档</span>
            <span className="wb-od-current-name" title={file.path}>{file.basename}</span>
            <span className="wb-od-tag" data-tone={zoneTone(zone)}>{zoneText}</span>
          </div>
          <div className="wb-od-current-path" title={file.path}>{file.path}</div>
        </div>
        <div className="wb-od-current-actions">
          {zone === 'A' && onLocateA && (
            <button
              type="button"
              className="wb-wd-btn wb-od-current-act"
              onClick={onLocateA}
              title="在分类参考中展开并定位当前文档所在分类"
            >
              <UiIcon name="folder-open" size={13} />
              <span>定位分类</span>
            </button>
          )}
          {zone === 'D' && onFilterD && (
            <button
              type="button"
              className="wb-wd-btn wb-od-current-act"
              onClick={onFilterD}
              title="在 D→A 落位中筛选当前文档（合集会列出其中条目）"
            >
              <UiIcon name="filter" size={13} />
              <span>筛选落位</span>
            </button>
          )}
          {zone === 'C' && onCollectC && (
            <button
              type="button"
              className="wb-wd-btn wb-od-current-act"
              onClick={onCollectC}
              title="打开大纲收集，从 C 区未完成笔记按大纲挑段落"
            >
              <UiIcon name="clipboard-list" size={13} />
              <span>大纲收集</span>
            </button>
          )}
          <button
            type="button"
            className="wb-wd-btn wb-od-current-act"
            onClick={onOpen}
            title="打开当前文档"
          >
            <UiIcon name="file-text" size={13} />
            <span>打开</span>
          </button>
        </div>
      </div>
    </div>
  )
}
