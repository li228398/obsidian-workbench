import { UiIcon } from './Icons';
import React from 'react'

interface Props {
  icon?: string
  label: string
  value: string | number
  subtext?: string
  color?: string
  trend?: 'up' | 'down'
  variant?: 'default' | 'compact' | 'large'
  onClick?: () => void
  children?: React.ReactNode
}

/**
 * 通用统计卡（02 多视图共用）。
 * 2026-12-05 P2：去掉内联样式与按压态 state，改类名 + 令牌；默认数字走焦赭，
 * 需要语义色时由调用方传 color 覆盖。按下反馈交给 CSS :active，避免每次点击重渲染。
 */
export const StatCard: React.FC<Props> = React.memo(function StatCard({ icon, label, value, subtext, color, trend, variant = 'default', onClick, children }) {
  const cls = 'hb-stat-card'
    + (variant === 'large' ? ' is-large' : '')
    + (variant === 'compact' ? ' is-compact' : '')
    + (onClick ? ' is-clickable' : '')

  return (
    <div
      className={cls}
      onClick={onClick}
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      onKeyDown={onClick ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick() } } : undefined}
    >
      {children || (
        <>
          {icon && <span className="hb-stat-card-icon">{/^[a-z][a-z0-9-]*$/.test(icon) ? <UiIcon name={icon} size={variant === 'large' ? 24 : 15} /> : <UiIcon emoji={icon} size={variant === 'large' ? 24 : 15} />}</span>}
          <div className="hb-stat-card-value" style={color ? { color } : undefined}>{value}</div>
          <div className="hb-stat-card-label">{label}</div>
          {subtext && <div className={'hb-stat-card-sub' + (trend ? ' is-' + trend : '')}>{subtext}</div>}
        </>
      )}
    </div>
  )
})
