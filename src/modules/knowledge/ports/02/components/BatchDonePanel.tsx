import React from 'react'

/**
 * 批量翻阅类界面的统一「完成页」骨架（2026-12-18，豆包工作）。
 *
 * 由来：三处批量翻阅的收尾页各写一套 —— 复习屏是满屏内联样式 + emoji 四宫格，
 * 大纲翻阅是图标 + 标题 + 说明 + 胶囊统计 + 操作行。同一个动作（翻完了）在不同视图里
 * 长得完全不一样，且内联样式把颜色/圆角/间距散在 tsx 里，主题一换就漂。
 *
 * 这里只抽**骨架**：图标 → 标题 → 说明 → 统计（数字等宽、单位降档）→ 操作行。
 * 各视图自己的附加内容（养分收益、里程碑、成长结算）通过 children 接在统计之后，
 * 不强迫所有视图长成同一块 —— 只保证「这是完成了」这件事读起来是同一个东西。
 *
 * 纪律：class 驱动、走语义令牌、无内联颜色；统计用 .wb-num + .wb-num-unit 分权
 * （数字等宽、单位 0.92em），一眼能分清「张 / 段 / 字」。
 */
export interface BatchDoneStat {
  /** 数字（已格式化好的字符串，如 '12' / '1.2k'） */
  value: React.ReactNode
  /** 单位或维度名，如「张」「段」「已保留」 */
  label: string
  /** 语气：正向 / 中性 / 提示（决定数字着色，不决定底色块） */
  tone?: 'positive' | 'neutral' | 'warn'
}

/** 只取统计行（想塞进自己的版式里时用这个，不用整块骨架） */
export function BatchDoneStats({
  items,
  className = '',
}: {
  items: BatchDoneStat[]
  className?: string
}): React.ReactElement | null {
  if (items.length === 0) return null
  return (
    <div className={`wb-batchdone-stats${className ? ` ${className}` : ''}`}>
      {items.map((s) => (
        <span key={s.label} className="wb-batchdone-stat" data-tone={s.tone ?? 'neutral'}>
          <span className="wb-batchdone-stat-num wb-num">{s.value}</span>
          <span className="wb-batchdone-stat-label">{s.label}</span>
        </span>
      ))}
    </div>
  )
}

export function BatchDonePanel({
  icon,
  title,
  desc,
  stats = [],
  actions,
  children,
  className = '',
}: {
  /** 顶部图标（通常是 lucide 名称，各视图自己渲染 svg 传入，组件不绑图标库） */
  icon?: React.ReactNode
  title: string
  desc?: React.ReactNode
  stats?: BatchDoneStat[]
  /** 操作按钮行（右对齐，主操作放最后） */
  actions?: React.ReactNode
  /** 视图自己的附加内容（养分收益 / 里程碑 …），排在统计之后 */
  children?: React.ReactNode
  className?: string
}): React.ReactElement {
  return (
    <div className={`wb-batchdone${className ? ` ${className}` : ''}`} role="status" aria-live="polite">
      {icon && <div className="wb-batchdone-icon" aria-hidden="true">{icon}</div>}
      <div className="wb-batchdone-title">{title}</div>
      {desc && <div className="wb-batchdone-desc">{desc}</div>}
      <BatchDoneStats items={stats} />
      {children}
      {actions && <div className="wb-batchdone-actions">{actions}</div>}
    </div>
  )
}