/**
 * 沉浸阅读卡（2026-12-27 · 豆包工作）
 * 溪流批量翻阅与地层时间轴共用：主题色签 + 标题 + 正文 + 标签 + 来源/字数/时间 +（可选）悬停动作。
 * 与视图内 HighlightBlockCard 解耦：这里只做阅读展示，不套卡片壳与全局皮肤变量。
 */
import React, { useState } from 'react'
import { App } from 'obsidian'
import type { HighlightBlock } from '../types'
import { UiIcon } from './Icons'
import { MarkdownContent } from './MarkdownContent'
import { useThemeColor } from '../hooks/useThemeColor'
import { safeTags } from '../core/schemaGuards'
import { displayTags } from '../core/tagNamespace'
import { splitCardTitleAndBody } from '../core/blockTitle'
import { countCharacters, formatRelativeTimeAgo } from '../utils/helpers'

export interface ImmersionCardProps {
  app: App
  block: HighlightBlock
  themes?: { name: string; color: string; templateId?: number | null }[]
  tagColors?: Record<string, string>
  showRelativeTime?: boolean
  onNavigate: (filePath: string, lineNumber?: number, blockId?: string) => void
  variant?: 'roam' | 'strata'
  onCopy?: () => void
  onToggleFavorite?: () => void
  onTogglePlanToCite?: () => void
  onEdit?: () => void
  onRate?: (rating: number) => void
}

const MAX_TAGS = 10

export function ImmersionCard({
  app, block, themes = [], tagColors = {}, showRelativeTime = true,
  onNavigate, variant = 'roam',
  onCopy, onToggleFavorite, onTogglePlanToCite, onEdit, onRate,
}: ImmersionCardProps) {
  const themeColor = useThemeColor(block.theme, themes, tagColors)
  const { title: cardTitle, body: cardBody } = splitCardTitleAndBody(block)
  const tags = displayTags(safeTags(block))
  const shownTags = tags.slice(0, MAX_TAGS)
  const restTagCount = Math.max(0, tags.length - shownTags.length)
  const words = countCharacters(block.content || '')
  const rating = block.userRating === 3 || block.userRating === 1 ? block.userRating : 0
  const updatedAt = block.updatedAt || block.createdAt || ''
  const fileName = block.fileName || (block.filePath ? String(block.filePath).split('/').pop() || '' : '')
  const timeText = showRelativeTime && updatedAt ? formatRelativeTimeAgo(updatedAt) : ''
  const hasActions = Boolean(onCopy || onToggleFavorite || onTogglePlanToCite || onEdit || onRate)
  const [copied, setCopied] = useState(false)
  const tagColorOf = (tag: string): string => {
    const key = String(tag)
    return tagColors[key] || tagColors[key.replace(/^#/, '')] || themeColor
  }
  const handleCopy = (): void => {
    if (!onCopy) return
    onCopy()
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1200)
  }

  return (
    <article
      className="hb-immersion-card"
      data-variant={variant}
      data-rating={rating}
      style={{ '--hb-im-theme': themeColor } as React.CSSProperties}
    >
      <header className="hb-immersion-head">
        {block.theme ? (
          <span className="hb-immersion-theme">
            <span className="hb-immersion-theme-dot" aria-hidden="true" />
            <span className="hb-immersion-theme-name">{block.theme}</span>
          </span>
        ) : (
          <span className="hb-immersion-theme is-plain">未分类</span>
        )}
        {block.isStar && <span className="hb-immersion-chip is-star"><UiIcon name="circle" size={9} filled /> 星标</span>}
        {rating === 3 && <span className="hb-immersion-chip is-essence">精华</span>}
        {rating === 1 && <span className="hb-immersion-chip">一般</span>}
        <span className="hb-immersion-head-spacer" />
        {timeText && <span className="hb-immersion-time">{timeText}</span>}
      </header>

      <div className="hb-immersion-body">
        {cardTitle && <h3 className="hb-immersion-title">{cardTitle}</h3>}
        {cardBody ? (
          <div className="hb-immersion-content">
            <MarkdownContent app={app} content={cardBody} sourcePath={String(block.filePath || '')} />
          </div>
        ) : (
          !cardTitle && <div className="hb-immersion-empty">（无正文）</div>
        )}
      </div>

      {shownTags.length > 0 && (
        <div className="hb-immersion-tags">
          {shownTags.map((tag) => {
            const label = String(tag).startsWith('#') ? String(tag) : `#${String(tag)}`
            return (
              <span
                key={tag}
                className="hb-immersion-tag"
                style={{ '--hb-im-tag': tagColorOf(String(tag)) } as React.CSSProperties}
              >{label}</span>
            )
          })}
          {restTagCount > 0 && <span className="hb-immersion-tag is-more">+{restTagCount}</span>}
        </div>
      )}

      <footer className="hb-immersion-foot">
        <button
          type="button"
          className="hb-immersion-file"
          title={block.filePath ? `打开原文：${block.filePath}` : '打开原文'}
          onClick={(e) => { e.stopPropagation(); onNavigate(block.filePath, block.lineNumber || 0, block.id) }}
        >
          <UiIcon name="file-text" size={12} />
          <span>{fileName || '未知来源'}</span>
        </button>
        <span className="hb-immersion-meta">{words} 字</span>
        {block.isFavorite && (
          <span className="hb-immersion-flag"><UiIcon name="star" size={11} filled /> 已收藏</span>
        )}
        {block.planToCite && (
          <span className="hb-immersion-flag"><UiIcon name="bookmark" size={11} /> 计划引用</span>
        )}
        {hasActions && (
          <div className="hb-immersion-actions">
            {onRate && (
              <div className="hb-immersion-rate" role="group" aria-label="评分">
                {([
                  { lvl: 0, label: '未评', icon: '∅' },
                  { lvl: 1, label: '一般', icon: '★' },
                  { lvl: 3, label: '精华', icon: '★★★' },
                ] as const).map((a) => (
                  <button
                    key={a.lvl}
                    type="button"
                    className={`hb-immersion-act is-rate ${rating === a.lvl ? 'is-active' : ''}`}
                    title={`评「${a.label}」`}
                    aria-label={`评「${a.label}」`}
                    aria-pressed={rating === a.lvl}
                    onClick={(e) => { e.stopPropagation(); onRate(a.lvl) }}
                  >{a.icon}</button>
                ))}
              </div>
            )}
            {onToggleFavorite && (
              <button
                type="button"
                className={`hb-immersion-act ${block.isFavorite ? 'is-active' : ''}`}
                title={block.isFavorite ? '取消收藏' : '收藏'}
                aria-label={block.isFavorite ? '取消收藏' : '收藏'}
                onClick={(e) => { e.stopPropagation(); onToggleFavorite() }}
              ><UiIcon name="star" size={13} filled={Boolean(block.isFavorite)} /></button>
            )}
            {onTogglePlanToCite && (
              <button
                type="button"
                className={`hb-immersion-act ${block.planToCite ? 'is-active' : ''}`}
                title={block.planToCite ? '取消计划引用' : '计划引用'}
                aria-label={block.planToCite ? '取消计划引用' : '计划引用'}
                onClick={(e) => { e.stopPropagation(); onTogglePlanToCite() }}
              ><UiIcon name="bookmark" size={13} filled={Boolean(block.planToCite)} /></button>
            )}
            {onEdit && (
              <button
                type="button"
                className="hb-immersion-act"
                title="编辑正文"
                aria-label="编辑正文"
                onClick={(e) => { e.stopPropagation(); onEdit() }}
              ><UiIcon name="pencil" size={13} /></button>
            )}
            {onCopy && (
              <button
                type="button"
                className="hb-immersion-act"
                title="复制正文"
                aria-label="复制正文"
                onClick={(e) => { e.stopPropagation(); handleCopy() }}
              ><UiIcon name={copied ? 'check' : 'copy'} size={13} /></button>
            )}
          </div>
        )}
      </footer>
    </article>
  )
}