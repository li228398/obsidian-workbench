import { UiIcon } from '../../../../components/Icons'
import React, { useState } from 'react'
import { injectRococoStyles, rococoColors, RococoCorner } from './RococoCard'
import { classifyResidentSubType } from '../residentUtils'
import { RESIDENT_SUBTYPES } from '../constants'
import { hasCompletenessDefect } from '../generators'
import { countCharacters } from '../../../../utils/helpers.ts'
import { TIME } from '../../../../constants.ts'
import type { DistressedResident, ResidentVariant } from '../types'
import { safeTheme } from '../../../../core/schemaGuards.ts'
import { hasUserTitle } from '../../../../core/blockTitle'
import { residentTitle } from '../utils/residentTitles'

/**
 * 居民代表卡（普通 / 待助 / 优秀三态共用）。
 * 批次 2（2026-11-08）：主角是居民本人 —— 名字 → 一句近况 → 折叠的心声与状态 → 一个能点的动作。
 * 装饰减负（只留左上 / 右上卷草），颜色一律走主题变量与洛可令牌。
 */
export const ResidentCard: React.FC<{
  resident: DistressedResident
  variant?: ResidentVariant
  rank?: number          // excellent 名次：0=金 1=银 2=铜
  refCount?: number      // 被引用次数
  compact?: boolean      // 紧凑一行（居民广场名录）
  onVisit?: () => void
  onEdit?: () => void
  /** 打开「居民档案」（信纸详情）。2026-11-09：⋯ 菜单里常驻入口，
   *  原因 —— 旧版进档案只能点卡片/主按钮，而「去照料」在社区走访里因模态互斥失效后，
   *  用户完全找不到档案入口。 */
  onOpenProfile?: () => void
}> = ({ resident, variant = 'citizen', rank, refCount = 0, compact = false, onVisit, onEdit, onOpenProfile }) => {
  injectRococoStyles()
  const [showMore, setShowMore] = useState(false)
  const { block, metrics } = resident
  const hasDefect = resident.hasDefect ?? hasCompletenessDefect(block)
  const rating = block.userRating || 0
  const title = block.title || ((block.content || '').slice(0, 20) + (block.title ? '' : '…'))
  const theme = block.theme || '无家可归'
  const message = resident.message || ''
  const danger = 'var(--hb-rococo-danger, var(--text-error))'
  const dangerBg = 'var(--hb-rococo-danger-bg, var(--background-modifier-error))'

  const sub = classifyResidentSubType(variant, metrics, hasDefect, rating)
  const S = RESIDENT_SUBTYPES[sub]

  const now = Date.now()
  const lastActivity = block.lastModifiedAt || block.updatedAt || block.createdAt || now
  const daysIdle = Math.floor((now - lastActivity) / TIME.MS_PER_DAY)
  const onlineTone = daysIdle <= 1 ? 'fresh' : daysIdle <= 7 ? 'warm' : daysIdle <= 30 ? 'stale' : 'cold'
  const age = Math.floor((now - (block.createdAt || now)) / TIME.MS_PER_DAY)
  const charLen = countCharacters(block.content || '')
  // 阅历称号：住得久是资产，不是缺陷（详见 utils/residentTitles.ts）
  const titleInfo = residentTitle(block)
  const moodIcon = metrics.healthScore >= 80 ? 'smile' : metrics.healthScore >= 60 ? 'meh' : 'frown'
  const medal = rank === 0 ? 'is-gold' : rank === 1 ? 'is-silver' : rank === 2 ? 'is-bronze' : null

  const cssVars = {
    '--rc-bar': S.bar,
    '--rc-avatar-ring': S.ring,
    '--rc-avatar-bg': S.avatarBg,
    '--rc-chip-bg': S.chipBg,
    '--rc-chip-fg': S.chipFg,
  } as React.CSSProperties

  const keyActivate = (fn?: () => void) => fn
    ? (e: React.KeyboardEvent<HTMLDivElement>) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fn() }
      }
    : undefined

  // ── 普通居民：紧凑名录一行 ──
  if (variant === 'citizen' && compact) {
    return (
      <div
        className={`hb-resident-card is-compact is-citizen hb-rococo-sheen${onVisit ? ' is-clickable' : ''}`}
        style={cssVars}
        role={onVisit ? 'button' : undefined}
        tabIndex={onVisit ? 0 : undefined}
        onClick={onVisit}
        onKeyDown={keyActivate(onVisit)}
      >
        <RococoCorner corner="tl" size={22} opacity={0.6} />
        <div className="hb-resident-avatar"><UiIcon name={moodIcon} size={18} /></div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <span className="hb-resident-name" title={!hasUserTitle(block) ? '名称取自正文首行；可在编辑弹窗填写标题' : title} style={{ flex: 1, minWidth: 0, fontWeight: 600, fontSize: '13px', color: 'var(--text-normal)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{title}</span>
            <span className={`hb-resident-status is-${onlineTone}`} aria-label={`${daysIdle} 天未更新`} style={{ flex: 'none' }} />
            {rating === 3 && !hasDefect && <UiIcon name="crown" size={12} style={{ color: 'var(--hb-rococo-matte-gold)' }} />}
          </div>
          <div style={{ fontSize: '10px', color: rococoColors.info, marginTop: '2px', display: 'flex', gap: '8px' }}>
            <span>{theme}</span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}><UiIcon name="heart" size={11} />{metrics.healthScore}</span>
          </div>
        </div>
      </div>
    )
  }

  // ── 待助居民：紧凑卡（默认约 140px，一屏能看 4–5 张）──
  if ((variant as ResidentVariant) === 'distressed') {
    const actions: string[] = []
    if (!(block.tags?.length || 0)) actions.push('缺标签')
    if (!hasUserTitle(block)) actions.push('缺标题')
    if (!safeTheme(block).trim()) actions.push('缺社区')
    if (charLen < 20) actions.push('缺内容')
    const shortActions = actions.slice(0, 3).join(' · ') + (actions.length > 3 ? ' 等 ' + actions.length + ' 项' : '')
    const suggestion = shortActions || (metrics.healthScore < 60 ? '补完档案后复习一次' : '状态还行，去看看也行')
    const moodTone = metrics.healthScore >= 80 ? 'ok' : metrics.healthScore >= 60 ? 'warn' : 'danger'
    return (
      <div
        className={`hb-resident-card is-distressed${resident.isCritical ? ' is-critical' : ''}`}
        style={cssVars}
      >
        <div className="hb-resident-card-head">
          <div className="hb-resident-card-avatar"><UiIcon name={S.emoji} size={17} /></div>
          <div className="hb-resident-card-id">
            <div className="hb-resident-card-titleline">
              <span className="hb-resident-card-title" title={title}>{title}</span>
              {!hasUserTitle(block) && <span className="hb-card-chip" data-tone="neutral">首行命名</span>}
              {resident.isCritical && <span className="hb-card-chip" data-tone="danger">重点关注</span>}
            </div>
            <div className="hb-resident-card-metarow">
              <UiIcon name="map-pin" size={12} /> {theme} · {S.label}
              {titleInfo && <><span className="hb-resident-card-dot" /><UiIcon name={titleInfo.icon} size={12} /> {titleInfo.label}</>}
            </div>
          </div>
          <button
            type="button"
            aria-label="查看心声与更多状态"
            aria-expanded={showMore}
            title="查看心声与更多状态"
            className="hb-resident-card-more"
            onClick={(e) => { e.stopPropagation(); setShowMore(!showMore) }}
          ><UiIcon name={showMore ? 'chevron-up' : 'more-horizontal'} size={16} /></button>
        </div>

        <div className="hb-resident-card-stats" data-tone={moodTone}>
          <div><span>心情</span><b>{metrics.healthScore}</b></div>
          <div><span>完整度</span><b>{metrics.completenessScore}%</b></div>
          <div><span>字数</span><b>{charLen}</b></div>
        </div>

        <div className="hb-resident-card-bar" data-tone={moodTone} aria-hidden="true">
          <div style={{ width: `${Math.max(0, Math.min(100, metrics.healthScore))}%` }} />
        </div>

        {message && <div className="hb-resident-card-quote" title={message}>“{message}”</div>}

        <div className="hb-resident-card-foot">
          <span className="hb-resident-card-suggest" title={suggestion}>
            {actions.length > 0 ? <><em>建议</em>{suggestion}</> : suggestion}
          </span>
          <div className="hb-resident-card-actions">
            {onEdit ? (
              <>
                <button type="button" className="hb-card-btn is-primary" onClick={(e) => { e.stopPropagation(); onEdit() }}>去照料 <UiIcon name="chevron-right" size={12} /></button>
                {onVisit && <button type="button" className="hb-card-btn is-ghost" onClick={(e) => { e.stopPropagation(); onVisit() }}>看档案</button>}
              </>
            ) : onVisit && (
              <button type="button" className="hb-card-btn is-primary" onClick={(e) => { e.stopPropagation(); onVisit() }}>看档案 <UiIcon name="chevron-right" size={12} /></button>
            )}
          </div>
        </div>

        {showMore && (
          <div className="hb-resident-card-morebody">
            <div className="hb-resident-card-moremeta">
              <span>{age} 天</span>
              {resident.reason === 'thin' && <span><UiIcon name="feather" size={12} /> 体重偏轻</span>}
              {resident.reason === 'empty' && <span><UiIcon name="eye-off" size={12} /> 正文空白</span>}
              <span><UiIcon name="tag" size={12} /> {(block.tags?.length || 0)} 个标签</span>
            </div>
            {(onEdit || onOpenProfile) && (
              <div className="hb-resident-card-actions">
                {onOpenProfile && <button type="button" className="hb-card-btn is-ghost" onClick={(e) => { e.stopPropagation(); onOpenProfile() }}><UiIcon name="contact" size={12} /> 居民档案</button>}
                {onEdit && <button type="button" className="hb-card-btn is-ghost" onClick={(e) => { e.stopPropagation(); onEdit() }}><UiIcon name="pencil" size={12} /> 编辑高亮块</button>}
              </div>
            )}
          </div>
        )}
      </div>
    )
  }

  const showButtons = variant === 'distressed'
  const clickable = !!onVisit && !showButtons

  return (
    <div
      className={`hb-resident-card is-${variant} hb-rococo-sheen${clickable ? ' is-clickable' : ''}`}
      style={{ ...cssVars, ...(variant === 'distressed' && resident.isCritical ? {
        border: '1.5px solid ' + danger,
        boxShadow: '0 0 0 2px ' + dangerBg
      } : {}) }}
      role={clickable ? 'button' : undefined}
      tabIndex={clickable ? 0 : undefined}
      onClick={clickable ? onVisit : undefined}
      onKeyDown={keyActivate(clickable ? onVisit : undefined)}
    >
      {/* 减负：只留左上 / 右上卷草，去掉下角与底部卷草纹 */}
      <RococoCorner corner="tl" size={variant === 'excellent' ? 32 : 26} opacity={0.66} />
      <RococoCorner corner="tr" size={24} opacity={0.58} />

      {medal && <div className={`hb-resident-rank ${medal}`}><UiIcon name="trophy" size={20} /></div>}
      <div className="hb-resident-avatar">{variant === 'citizen' ? <UiIcon name={moodIcon} size={20} /> : <UiIcon name={S.emoji} size={20} />}</div>

      <div style={{ flex: 1, minWidth: 0 }}>
        {/* 1 · 名字与身份（最多 3 个 chip） */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px', flexWrap: 'wrap' }}>
          <span className="hb-resident-name" style={{ fontWeight: 700, fontSize: '13px', color: 'var(--text-normal)' }}>{title}</span>
          {!hasUserTitle(block) && (
            <span className="hb-resident-chip" title="名称取自正文首行（自动命名）；想改名就编辑这条高亮块的正文首行，或在编辑弹窗里填写标题"
              style={{ '--rc-chip-bg': 'rgba(148,163,184,0.18)', '--rc-chip-fg': 'var(--text-muted)', fontSize: '10px' } as React.CSSProperties}>首行命名</span>
          )}
          <span className="hb-resident-chip" style={{ '--rc-chip-bg': S.chipBg, '--rc-chip-fg': S.chipFg } as React.CSSProperties}>
            <UiIcon name={S.emoji} size={12} /> {S.label}
          </span>
          <span style={{ fontSize: '11px', color: rococoColors.info, display: 'inline-flex', alignItems: 'center', gap: 3 }}><UiIcon name="map-pin" size={12} />{theme}</span>
          {variant === 'citizen' && <span className={`hb-resident-status is-${onlineTone}`} title={`${daysIdle} 天未更新`} />}
          {titleInfo && (
            <span
              className="hb-resident-chip"
              title={titleInfo.hint}
              style={{ '--rc-chip-bg': 'rgba(201,168,108,0.18)', '--rc-chip-fg': 'var(--hb-rococo-matte-gold)', fontSize: '10px' } as React.CSSProperties}
            ><UiIcon name={titleInfo.icon} size={11} /> {titleInfo.label}</span>
          )}
        </div>

        {/* 2 · 一句近况：先讲人话，再谈数字 */}
        <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginBottom: '6px' }}>
          {variant === 'distressed' ? '档案还差一点，等你来照看' : variant === 'excellent' ? '状态很好，是小镇的榜样' : `住在「${theme}」，一切如常`}
        </div>

        {/* 3 · 心声默认折叠 */}
        {message && (
          <details style={{ marginBottom: '6px' }}>
            <summary style={{ cursor: 'pointer', minHeight: 40, display: 'flex', alignItems: 'center', fontSize: '11px', color: 'var(--text-muted)' }}><UiIcon name="message-circle" size={12} /> 居民心声</summary>
            <div style={{
              fontStyle: 'italic', color: rococoColors.inkSoft, fontSize: '12px', lineHeight: 1.5,
              marginTop: '6px', padding: '6px 10px', background: 'var(--wb-c-surface)',
              borderRadius: '8px', borderLeft: '3px solid var(--hb-rococo-matte-gold)',
            }}>"{message}"</div>
          </details>
        )}

        {/* 4 · 状态明细默认折叠（chip 数量不再淹没主角） */}
        <details style={{ marginBottom: '6px' }}>
          <summary style={{ cursor: 'pointer', minHeight: 40, display: 'flex', alignItems: 'center', fontSize: '11px', color: 'var(--text-muted)' }}>⋯ 更多状态</summary>
          <div style={{ marginTop: '6px' }}>
            {variant === 'distressed' && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', fontSize: '11px', color: rococoColors.info, alignItems: 'center' }}>
                {resident.isCritical && (
                  <span className="hb-resident-chip" style={{ '--rc-chip-bg': dangerBg, '--rc-chip-fg': danger, fontWeight: 700 } as React.CSSProperties}><span className="hb-resident-status is-cold" /> 重点关注</span>
                )}
                <span className="hb-resident-chip">❤️ 心情 {metrics.healthScore}</span>
                <span>{age}天</span>
                <span style={{ color: resident.isCritical ? danger : 'var(--hb-rococo-info)' }}><UiIcon name="file-pen" size={12} /> {charLen}字</span>
                <span style={{ color: resident.isCritical ? danger : (hasDefect ? 'var(--hb-rococo-warn)' : 'var(--hb-rococo-ok)') }}><UiIcon name="clipboard-list" size={12} /> 完整 {metrics.completenessScore}%</span>
                {resident.reason === 'thin' && (
                  <span className="hb-resident-chip" style={{ '--rc-chip-bg': 'rgba(96,165,250,0.18)', '--rc-chip-fg': 'var(--hb-rococo-info)' } as React.CSSProperties}><UiIcon name="feather" size={12} /> 体重偏轻</span>
                )}
                {resident.reason === 'empty' && (
                  <span className="hb-resident-chip" style={{ '--rc-chip-bg': 'rgba(148,163,184,0.22)', '--rc-chip-fg': 'var(--text-muted)' } as React.CSSProperties}><UiIcon name="eye-off" size={12} /> 正文空白</span>
                )}
              </div>
            )}
            {variant === 'excellent' && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', alignItems: 'center' }}>
                {metrics.healthScore > 80 && <span className="hb-resident-chip" style={{ '--rc-chip-bg': 'var(--hb-rococo-ok-bg)', '--rc-chip-fg': 'var(--hb-rococo-ok)' } as React.CSSProperties}><UiIcon name="heart" size={12} /> 心情 {metrics.healthScore}</span>}
                {rating === 3 && <span className="hb-resident-chip" style={{ '--rc-chip-bg': 'var(--hb-rococo-ok-bg)', '--rc-chip-fg': 'var(--hb-rococo-ok)' } as React.CSSProperties}><UiIcon name="crown" size={12} /> 三星优质</span>}
                {rating === 3 && !hasDefect && <span className="hb-resident-chip" style={{ '--rc-chip-bg': 'rgba(201,168,108,0.18)', '--rc-chip-fg': 'var(--hb-rococo-matte-gold)' } as React.CSSProperties}>✅ 档案完整</span>}
                {refCount >= 3 && <span className="hb-resident-chip" style={{ '--rc-chip-bg': 'var(--hb-rococo-info-bg)', '--rc-chip-fg': 'var(--hb-rococo-info)' } as React.CSSProperties}><UiIcon name="book-open" size={12} /> 被引{refCount}次</span>}
                {(block.tags?.length || 0) >= 3 && <span className="hb-resident-chip" style={{ '--rc-chip-bg': 'var(--hb-rococo-info-bg)', '--rc-chip-fg': 'var(--hb-rococo-info)' } as React.CSSProperties}><UiIcon name="tag" size={12} /> {block.tags?.length}标签</span>}
              </div>
            )}
            {onOpenProfile && (
              <button
                onClick={(e) => { e.stopPropagation(); onOpenProfile() }}
                style={{ marginTop: '8px', height: 'auto', minHeight: 40, padding: '4px 12px', fontSize: '11px', borderRadius: '9px', background: 'var(--wb-c-paper)', border: '1px solid var(--background-modifier-border)', color: 'var(--text-normal)', cursor: 'pointer' }}
              ><UiIcon name="contact" size={12} /> 居民档案</button>
            )}
          </div>
        </details>

        {/* 5 · 建议行动变成可点主 CTA */}
        {variant === 'distressed' && (() => {
          const actions: string[] = []
          if (!(block.tags?.length || 0)) actions.push('添加标签')
          if (!hasUserTitle(block)) actions.push('设置标题')
          if (!safeTheme(block).trim()) actions.push('分配社区')
          if (charLen < 20) actions.push('补充内容')
          let suggestion = ''
          if (actions.length > 0) suggestion = `建议行动：${actions.join(' · ')}`
          else if (metrics.healthScore < 60) suggestion = '档案较完整，尝试复习提升心情值'
          if (!suggestion) suggestion = '档案没什么大毛病，也欢迎去看看'
          return (
            <div style={{
              marginTop: '8px', padding: '6px 10px', display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap',
              background: rococoColors.infoBg, borderRadius: '8px', borderLeft: `3px solid ${rococoColors.info}`,
              fontSize: '11px', color: rococoColors.info, fontWeight: 500,
            }}>
              <span style={{ flex: '1 1 160px' }}>{suggestion}</span>
              {(onVisit || onEdit) && (
                <button
                  className='hb-rococo-primary'
                  style={{ height: 'auto', minHeight: '40px', padding: '6px 14px', fontSize: '11px', borderRadius: '10px', cursor: 'pointer' }}
                  onClick={(e) => { e.stopPropagation(); (onVisit || onEdit)!() }}
                >去照料 <UiIcon name="chevron-right" size={12} /></button>
              )}
            </div>
          )
        })()}

        {/* 6 · 1 主 CTA + 1 幽灵按钮，触摸目标 ≥40px */}
        {showButtons && onEdit && (
          <div style={{ marginTop: '8px', display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <button
              onClick={(e) => { e.stopPropagation(); onEdit() }}
              style={{ height: 'auto', minHeight: '40px', padding: '6px 14px', fontSize: '11px', borderRadius: '10px', background: 'var(--wb-c-surface)', border: '1px solid var(--background-modifier-border)', color: 'var(--text-normal)', cursor: 'pointer' }}
            ><UiIcon name="pencil" size={12} /> 编辑高亮块</button>
          </div>
        )}
      </div>
    </div>
  )
}



