import React from 'react'
import { BaseModal } from './BaseModal'
import type { ColorPalette } from '../utils/macaron.ts'

interface Props {
  event: any
  colors: ColorPalette
  onClose: () => void
}

export const EventDetailModal: React.FC<Props> = ({ event, onClose }) => {
  return (
    <BaseModal onClose={onClose} title="事件详情" icon="sparkles" maxWidth={440}>
      <div style={{ textAlign: 'center', marginBottom: 16 }}>
        <div style={{ fontSize: 44, marginBottom: 8 }}>{event.icon}</div>
        <div style={{ fontSize: 17, fontWeight: 700, color: 'var(--text-normal)', marginBottom: 4 }}>{event.title}</div>
        <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{event.date}</div>
      </div>
      <div style={{
        padding: '12px 14px', background: 'var(--wb-c-paper)', borderRadius: 10,
        border: '1px solid var(--background-modifier-border)', marginBottom: 16,
      }}>
        <p style={{ fontSize: 13, lineHeight: 1.65, margin: 0, color: 'var(--text-normal)', whiteSpace: 'pre-wrap' }}>{event.description}</p>
      </div>
      <div style={{ display: 'flex', justifyContent: 'center' }}>
        <button type="button" className="hb-modal-btn hb-modal-btn--primary" onClick={onClose}>知道了，回到小镇</button>
      </div>
    </BaseModal>
  )
}