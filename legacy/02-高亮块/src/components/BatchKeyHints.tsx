import React from 'react'

/**
 * 批量翻阅类界面的统一键位提示条（2026-12-18，豆包工作）。
 *
 * 三处批量翻阅（复习屏 / 大纲收集翻阅 / 大河田野翻阅）以前三套写法：
 * 一处没有提示、一处纯文字、一处 <kbd> 胶囊。用户在不同视图里要重新猜键位。
 * 这里只统一**外观**，键位由各视图按自己的语义传入（复习是 1-4 评分，田野是 1-9 操作）。
 *
 * 纪律：只读、无交互、不带底色块；一行内自动换行，窄屏不挤压按钮。
 */
export interface BatchKeyHint {
  /** 一个动作可能有多个等价键（Enter / 空格） */
  keys: string[]
  label: string
}

export function BatchKeyHints({
  hints,
  className = '',
}: {
  hints: BatchKeyHint[]
  className?: string
}): React.ReactElement | null {
  if (hints.length === 0) return null
  return (
    <div className={`wb-keyhints${className ? ` ${className}` : ''}`} role="note">
      {hints.map((h) => (
        <span key={`${h.keys.join('+')}-${h.label}`} className="wb-keyhints-item">
          {h.keys.map((k) => (
            <kbd key={k} className="wb-keyhints-kbd">{k}</kbd>
          ))}
          <span className="wb-keyhints-label">{h.label}</span>
        </span>
      ))}
    </div>
  )
}