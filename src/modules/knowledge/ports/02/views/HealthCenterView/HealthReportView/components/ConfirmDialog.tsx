import { UiIcon } from '../../../../components/Icons'
import React, { useState } from 'react'
import { BaseModal } from '../modals/BaseModal'
import { hcSave } from '../fileRefs'
import { ConfirmDialogProps } from '../types'
import { MACARON_COLORS } from '../utils/macaron'

export const ConfirmDialog: React.FC<ConfirmDialogProps & { colors: typeof MACARON_COLORS; dc: (lightHex: string) => string }> = ({
  title, message, affectedCount, examples, onConfirm, onCancel, plugin, showDontAskAgain = false
}) => {
  const [dontAskAgain, setDontAskAgain] = useState(false)

  return (
    <BaseModal onClose={onCancel} title={title || '确认操作'} icon="alert-triangle" maxWidth={460}>
      <p style={{ fontSize: 14, color: 'var(--text-normal)', lineHeight: 1.6, margin: '0 0 14px' }}>
        {message}
      </p>

      <div style={{
        background: 'color-mix(in srgb, var(--hb-rococo-warn) 10%, var(--wb-c-paper))',
        border: '1px solid color-mix(in srgb, var(--hb-rococo-warn) 34%, transparent)',
        borderRadius: 12, padding: '12px 14px', marginBottom: 14,
      }}>
        <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--hb-rococo-plum-ink)', marginBottom: 6 }}>
          此操作将影响 {affectedCount} 位居民
        </div>
        <div style={{ fontSize: 12, color: 'var(--text-muted)', lineHeight: 1.6 }}>
          涉及居民示例：
          <div style={{ marginTop: 4 }}>
            {examples.slice(0, 3).map((name, index) => (
              <div key={index}>· {name}</div>
            ))}
            {examples.length > 3 && <div>· …还有 {examples.length - 3} 位</div>}
          </div>
        </div>
      </div>

      {showDontAskAgain && (
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 16, fontSize: 12, color: 'var(--text-muted)', cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={dontAskAgain}
            onChange={e => setDontAskAgain(e.target.checked)}
            style={{ cursor: 'pointer' }}
          />
          以后不再询问
        </label>
      )}

      <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
        <button type="button" className="hb-modal-btn" onClick={onCancel}>取消</button>
        <button
          type="button"
          className="hb-modal-btn hb-modal-btn--danger"
          onClick={() => {
            if (showDontAskAgain && dontAskAgain) {
              hcSave(plugin, 'skipConfirm', true)
            }
            onConfirm()
          }}
        ><UiIcon name="check" size={14} /> 确认操作</button>
      </div>
    </BaseModal>
  )
}