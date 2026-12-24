import { UiIcon } from '../../../../components/Icons'
import React, { useEffect, useRef } from 'react'

interface BaseModalProps {
  children: React.ReactNode
  onClose: () => void
  title?: string
  icon?: string
  maxWidth?: number
  maxHeight?: string
  className?: string
  showCloseButton?: boolean
}

export const BaseModal: React.FC<BaseModalProps> = ({
  children,
  onClose,
  title,
  icon,
  maxWidth = 520,
  maxHeight = 'min(86vh, calc(100dvh - 32px))',
  className = '',
  showCloseButton = true
}) => {
  const dialogRef = useRef<HTMLDivElement | null>(null)

  // 批次 2：Esc 关闭 + 打开时把焦点交给对话框（键盘用户不必先 Tab 一圈）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
      }
    }
    document.addEventListener('keydown', onKey)
    dialogRef.current?.focus()
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <>
      <div
        className="hb-modal-backdrop"
        style={{
          position: 'fixed',
          inset: 0,
          background: 'color-mix(in srgb, var(--text-normal) 26%, transparent)',
          backdropFilter: 'blur(4px)',
          WebkitBackdropFilter: 'blur(4px)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '20px',
          zIndex: 1000,
          animation: 'hbModalFadeIn 0.18s ease-out'
        }}
        onClick={onClose}
      >
        <div
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-label={title || '小镇弹窗'}
          tabIndex={-1}
          className={`hb-modal-content hb-rococo-modal ${className}`}
          style={{
            maxWidth,
            maxHeight,
            width: '100%',
            background: 'var(--wb-c-surface, var(--background-primary))',
            borderRadius: '18px',
            boxShadow: '0 18px 48px color-mix(in srgb, var(--text-normal) 22%, transparent), 0 2px 8px color-mix(in srgb, var(--text-normal) 10%, transparent)',
            border: '1px solid var(--background-modifier-border)',
            overflow: 'hidden',
            display: 'flex',
            flexDirection: 'column',
            boxSizing: 'border-box',
            minWidth: 0,
            outline: 'none',
            animation: 'hbModalPopIn 0.22s cubic-bezier(0.18, 0.89, 0.32, 1.28)'
          }}
          onClick={e => e.stopPropagation()}
        >
          {title && (
            <div
              className="hb-modal-header"
              style={{
                flexShrink: 0,
                padding: '14px 18px',
                borderBottom: '1px solid var(--background-modifier-border)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                background: 'linear-gradient(180deg, color-mix(in srgb, var(--hb-rococo-matte-gold) 12%, var(--wb-c-surface)) 0%, var(--wb-c-surface) 100%)'
              }}
            >
              <div className="hb-modal-title" style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                {icon && (
                  <span className="hb-modal-icon" style={{
                    width: 34, height: 34, flex: '0 0 34px', borderRadius: 11,
                    display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                    background: 'color-mix(in srgb, var(--hb-rococo-matte-gold) 20%, transparent)',
                    border: '2px solid color-mix(in srgb, var(--hb-rococo-matte-gold) 38%, transparent)',
                    color: 'var(--hb-rococo-plum-ink)',
                  }}>{/^[a-z][a-z0-9-]*$/.test(icon) ? <UiIcon name={icon} size={18} /> : <UiIcon emoji={icon} size={18} />}</span>
                )}
                <span className="hb-modal-title-text" style={{ fontSize: 15.5, fontWeight: 700, color: 'var(--text-normal)', letterSpacing: '.01em', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{title}</span>
              </div>
              {showCloseButton && (
                <button
                  className="hb-modal-close"
                  aria-label="关闭"
                  onClick={onClose}
                  style={{
                    border: '1px solid var(--background-modifier-border)',
                    background: 'transparent',
                    borderRadius: '999px',
                    width: 34,
                    height: 34,
                    flexShrink: 0,
                    cursor: 'pointer',
                    color: 'var(--text-muted)',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    transition: 'background 0.15s, color 0.15s, border-color 0.15s'
                  }}
                  onMouseOver={e => { e.currentTarget.style.background = 'var(--background-modifier-hover)'; e.currentTarget.style.color = 'var(--text-normal)' }}
                  onMouseOut={e => { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = 'var(--text-muted)' }}
                ><UiIcon name="x" size={15} /></button>
              )}
            </div>
          )}
          <div className="hb-modal-body" style={{ padding: '16px 20px', overflowY: 'auto', flex: '1 1 auto', minHeight: 0, overscrollBehavior: 'contain' }}>
            {children}
          </div>
        </div>
      </div>
      <style>{`
        @keyframes hbModalFadeIn { from { opacity: 0 } to { opacity: 1 } }
        @keyframes hbModalPopIn {
          from { opacity: 0; transform: translateY(12px) scale(0.96); }
          to { opacity: 1; transform: translateY(0) scale(1); }
        }
      `}</style>
    </>
  )
}
