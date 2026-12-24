import React from 'react';

interface Props {
  onClose: () => void;
  children: React.ReactNode;
  maxWidth?: number | string;
  windowTheme?: 'wood' | 'metal';
}

/**
 * 小镇漫游 / 向导类弹窗的共用外壳（豆包工作 2026-12-24 统一配色与占用区域）。
 * 与 BaseModal 保持同一套表面、圆角、阴影语言；窗口内容自己负责滚动，Esc 由调用方处理。
 */
export const ModalBackdrop: React.FC<Props> = ({ onClose, children, maxWidth = 520 }) => {
  return (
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
        padding: '16px',
        zIndex: 1000,
      }}
      onClick={onClose}
    >
      <div
        className="hb-modal-content hb-rococo-modal"
        role="dialog"
        aria-modal="true"
        onClick={e => e.stopPropagation()}
        style={{
          width: '100%',
          maxWidth,
          maxHeight: 'min(86vh, calc(100dvh - 32px))',
          overflowY: 'auto',
          boxSizing: 'border-box',
          background: 'var(--wb-c-surface, var(--background-primary))',
          border: '1px solid var(--background-modifier-border)',
          borderRadius: 18,
          boxShadow: '0 18px 48px color-mix(in srgb, var(--text-normal) 22%, transparent), 0 2px 8px color-mix(in srgb, var(--text-normal) 10%, transparent)',
          padding: '18px 20px',
          position: 'relative',
          minWidth: 0,
        }}
      >
        {children}
      </div>
    </div>
  );
};