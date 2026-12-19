/**
 * 弹层通用 Esc 关闭（2026-12-18，豆包工作；2026-12-19 R2 IL-02 加 Esc 栈）
 *
 * 走查发现：记忆森林里几个 React 自绘弹层只支持点遮罩关闭，键盘按 Esc 没反应。
 * Obsidian 原生 Modal 自带 Esc，但这些是 createPortal / 绝对定位的 overlay，吃不到 Modal 的行为。
 * 捕获阶段监听，避免被宿主或其他全局快捷键先吞；用 ref 存回调，父组件重渲染不会反复解绑。
 *
 * IL-02（两层以上弹层叠开）：所有实例都在 window 上监听，`stopPropagation` 拦不住同一目标上的
 * 后注册监听 → 一次 Esc 会把两层一起关。改为模块级 Esc 栈：只有栈顶（最后打开/最后 active 的那层）
 * 响应 Esc，下层直接 return；卸载/关闭时从栈里摘掉自己。
 */
import { useEffect, useRef } from 'react'

type EscLayer = { current: () => void }

/** Esc 栈：按 active 挂载顺序入栈，末尾 = 最上层 */
const escStack: EscLayer[] = []

/** active 为 true 时按 Esc 触发 onClose；组件卸载或 active 变 false 自动解绑。 */
export function useEscapeClose(active: boolean, onClose: () => void): void {
  const ref = useRef(onClose)
  ref.current = onClose
  useEffect(() => {
    if (!active) return
    const token = ref
    escStack.push(token)
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      // 只有最上层响应；下层放行给栈顶（栈顶处理完会 preventDefault）
      if (escStack[escStack.length - 1] !== token) return
      e.preventDefault()
      e.stopPropagation()
      token.current()
    }
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      const i = escStack.lastIndexOf(token)
      if (i >= 0) escStack.splice(i, 1)
    }
  }, [active])
}