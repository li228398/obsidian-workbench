/**
 * 弹层通用 Esc 关闭（2026-12-18，豆包工作）
 *
 * 走查发现：记忆森林里几个 React 自绘弹层只支持点遮罩关闭，键盘按 Esc 没反应。
 * Obsidian 原生 Modal 自带 Esc，但这些是 createPortal / 绝对定位的 overlay，吃不到 Modal 的行为。
 * 捕获阶段监听，避免被宿主或其他全局快捷键先吞；用 ref 存回调，父组件重渲染不会反复解绑。
 */
import { useEffect, useRef } from 'react'

/** active 为 true 时按 Esc 触发 onClose；组件卸载或 active 变 false 自动解绑。 */
export function useEscapeClose(active: boolean, onClose: () => void): void {
  const ref = useRef(onClose)
  ref.current = onClose
  useEffect(() => {
    if (!active) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      ref.current()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [active])
}