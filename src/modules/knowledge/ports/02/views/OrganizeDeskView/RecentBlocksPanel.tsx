import React, { useMemo, useState } from 'react'
import { UiIcon } from '../../components/Icons'

interface RecentBlocksPanelProps {
  plugin: any
}

interface HighlightBlockLite {
  id: string
  content?: string
  title?: string
  filePath?: string
  lineNumber?: number
  tags?: string[]
  theme?: string
  createdAt?: number
  updatedAt?: number
}

const DAY = 86400000

/**
 * 整理台 · 近 7 天新块监管（V6.B §7.8，只读 + 直达补全）
 * 列出 7 天内新增的高亮块（按 createdAt），标出「缺标签 / 缺主题 / 无归属」三类；默认缺得最多在前。
 */
export function RecentBlocksPanel({ plugin }: RecentBlocksPanelProps) {
  const [open, setOpen] = useState(true)
  const [showAll, setShowAll] = useState(false)
  const now = Date.now()
  const blocks = (Array.isArray(plugin?.blocks) ? plugin.blocks : []) as HighlightBlockLite[]

  const data = useMemo(() => {
    const since = now - 7 * DAY
    const recent = blocks.filter((b) => (b.createdAt ?? 0) >= since)
    const rows = recent.map((b) => {
      const noTag = !(b.tags ?? []).length
      const noTheme = !(b.theme ?? '').trim()
      const noOwner = !(b.filePath ?? '').trim()
      return { b, noTag, noTheme, noOwner, missing: (noTag ? 1 : 0) + (noTheme ? 1 : 0) + (noOwner ? 1 : 0) }
    })
    rows.sort((x, y) => (y.missing - x.missing) || ((y.b.createdAt ?? 0) - (x.b.createdAt ?? 0)))
    return {
      total: rows.length,
      noTag: rows.filter((r) => r.noTag).length,
      noTheme: rows.filter((r) => r.noTheme).length,
      noOwner: rows.filter((r) => r.noOwner).length,
      rows,
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blocks, Math.floor(now / 3600000)])

  const visible = showAll ? data.rows.slice(0, 60) : data.rows.slice(0, 12)
  const openBlock = (b: HighlightBlockLite) => {
    if (b.filePath) void plugin?.openFileAtLine?.(b.filePath, b.lineNumber ?? 1, b.id)
  }
  const openInbox = () => {
    try { (plugin as any)?.openQuickCapture?.('inbox') } catch { /* 模态不可用则忽略 */ }
  }

  return (
    <section className="wb-od-card" aria-label="近 7 天新块监管">
      <div className="wb-od-head">
        <button type="button" className="wb-od-title-btn" onClick={() => setOpen((v) => !v)} aria-expanded={open} title={open ? '收起' : '展开'}>
          <UiIcon name={open ? 'chevron-down' : 'chevron-right'} size={14} />
          <UiIcon name="calendar-days" size={14} />
          <span>近 7 天新块监管</span>
          <span className="wb-od-count">{data.total}</span>
        </button>
        <span className="wb-od-meta">
          <span data-warn={data.noTag > 0 ? 'true' : 'false'}>缺标签 {data.noTag}</span>
          <span data-warn={data.noTheme > 0 ? 'true' : 'false'}>缺主题 {data.noTheme}</span>
          <span data-warn={data.noOwner > 0 ? 'true' : 'false'}>无归属 {data.noOwner}</span>
        </span>
        <div className="wb-od-actions">
          <button type="button" className="wb-od-btn" onClick={openInbox} title="打开 02 收件箱模态，给未分配主题的块分配主题">
            <UiIcon name="inbox" size={13} /> 去收件箱分配
          </button>
        </div>
      </div>
      {open && (data.total === 0 ? (
        <div className="wb-od-empty"><UiIcon name="calendar-days" size={16} /> 近 7 天没有新增高亮块</div>
      ) : (
        <>
          <ul className="wb-od-list">
            {visible.map(({ b, noTag, noTheme, noOwner }) => (
              <li key={b.id} className="wb-od-row wb-od-row--block">
                <button type="button" className="wb-od-file" onClick={() => openBlock(b)} title="打开原文定位到该块">
                  <span className="wb-od-file-name">{(b.title || b.content || '(无内容)').replace(/\s+/g, ' ').slice(0, 60)}</span>
                  <span className="wb-od-file-path">{b.filePath || '无归属文件'}</span>
                </button>
                <span className="wb-od-pills">
                  {noTag && <span className="wb-od-pill" data-kind="tag"><UiIcon name="tag" size={11} /> 缺标签</span>}
                  {noTheme && <span className="wb-od-pill" data-kind="theme">缺主题</span>}
                  {noOwner && <span className="wb-od-pill" data-kind="owner">无归属</span>}
                </span>
              </li>
            ))}
          </ul>
          {data.rows.length > (showAll ? 60 : 12) && (
            <button type="button" className="wb-od-btn wb-od-more-btn" onClick={() => setShowAll((v) => !v)}>
              {showAll ? '收起' : `展开全部（${data.rows.length}）`}
            </button>
          )}
        </>
      ))}
    </section>
  )
}