import { UiIcon } from './Icons'
import React, { useState } from 'react'
import { useEscapeClose } from '../hooks/useEscapeClose'

interface Props {
  isOpen: boolean
  title: string
  onClose: () => void
  children: React.ReactNode
}

/** 移动端左侧模态抽屉 - 支持边缘滑动关闭 */
export const MobileDrawer: React.FC<Props> = ({ isOpen, title, onClose, children }) => {
  // 2026-12-18：hooks 必须在任何 return 之前调用。原代码先 `if (!isOpen) return null` 再
  // useState —— 同一个已挂载实例从关→开时 hook 数量变化，React 会报「Rendered more hooks…」。
  const [isDragging, setIsDragging] = useState(false)
  const [dragOffset, setDragOffset] = useState(0)
  const SWIPE_THRESHOLD = 0.4
  // 2026-12-18：自绘抽屉吃不到原生 Modal 的 Esc，补上（桌面用键盘也能关）。
  useEscapeClose(isOpen, onClose)

  if (!isOpen) return null

  const handleTouchStart = (e: React.TouchEvent) => {
    const touch = e.touches[0]
    if (touch.clientX < 30) {
      setIsDragging(true)
      setDragOffset(0)
    }
  }

  const handleTouchMove = (e: React.TouchEvent) => {
    if (!isDragging) return
    const touch = e.touches[0]
    const offset = Math.max(0, touch.clientX - 30)
    setDragOffset(offset)
  }

  const handleTouchEnd = () => {
    if (!isDragging) return
    setIsDragging(false)
    if (dragOffset > window.innerWidth * SWIPE_THRESHOLD) {
      onClose()
    }
    setDragOffset(0)
  }

  return (
    <div className="hb-left-drawer-backdrop" onClick={onClose}>
      <div
        className="hb-left-drawer"
        onClick={(e) => e.stopPropagation()}
        style={{
          transform: isDragging ? `translateX(${dragOffset}px)` : undefined,
          transition: isDragging ? 'none' : undefined
        }}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
      >
        <div className="hb-left-drawer-header">
          <span className="hb-left-drawer-title">{title}</span>
          <button className="hb-left-drawer-close" onClick={onClose}><UiIcon emoji="✕" size={15} /></button>
        </div>
        <div className="hb-left-drawer-content">
          {children}
        </div>
      </div>
    </div>
  )
}