import { UiIcon } from '../../../../components/Icons'
import React from 'react'
import { BaseModal } from './BaseModal'
import { generateGrowthDiary } from '../generators'
import type { CacheData } from '../types'

interface Props {
  cache: CacheData
  colors?: unknown
  onClose: () => void
}

export const GrowthDiaryModal: React.FC<Props> = ({ cache, onClose }) => {
  const growthDiary = generateGrowthDiary(cache)
  return (
    <BaseModal onClose={onClose} title="小镇成长日记" icon="book-open" maxWidth={560}>
      <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 12 }}>
        记录小镇每一天的成长变化
      </div>
      {growthDiary.length === 0 ? (
        <div style={{ textAlign: 'center', padding: '32px 16px', color: 'var(--text-muted)', fontSize: 13 }}>
          暂无成长记录，继续努力吧！
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {growthDiary.map((record, index) => {
            const tone = record.change >= 5 ? 'var(--hb-rococo-ok)' : record.change <= -5 ? 'var(--hb-rococo-danger, var(--text-error))' : 'var(--text-muted)'
            return (
              <div key={index} style={{
                background: 'var(--wb-c-paper)', borderRadius: 10, padding: '12px 14px',
                border: '1px solid var(--background-modifier-border)', borderLeft: `3px solid ${tone}`,
              }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                  <span style={{ fontSize: 13, fontWeight: 600 }}>{record.date}</span>
                  <span style={{ fontSize: 13, color: tone, fontWeight: 600 }}>
                    {record.change >= 0 ? '+' : ''}{record.change} 分
                  </span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>心情值：{record.healthScore} 分</span>
                  {record.milestone && (
                    <span style={{
                      fontSize: 11, padding: '2px 8px', borderRadius: 999,
                      background: 'color-mix(in srgb, var(--hb-rococo-matte-gold) 16%, transparent)',
                      color: 'var(--hb-rococo-plum-ink)',
                    }}>{record.milestone}</span>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}
    </BaseModal>
  )
}