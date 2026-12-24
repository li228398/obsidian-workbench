import { UiIcon } from '../../../../components/Icons'
import React from 'react'
import { BaseModal } from './BaseModal'
import { countCharacters } from '../../../../utils/helpers.ts'

interface Props { cache: any; colors?: unknown; onClose: () => void; onRefresh: () => void; onMergeAll?: () => void; onIgnoreAll?: () => void; }

export const ImageReportModal: React.FC<Props> = ({ cache, onClose, onRefresh, onMergeAll, onIgnoreAll }) => {
  const groups = cache.similarityGroups || []
  const total = groups.reduce((acc: number, g: any) => acc + g.blocks.length, 0)
  return (
    <BaseModal onClose={onClose} title="影像科报告" icon="image" maxWidth={600}>
      <div style={{
        marginBottom: 14, padding: '10px 12px', background: 'var(--wb-c-paper)', borderRadius: 10,
        border: '1px solid var(--background-modifier-border)', fontSize: 13, color: 'var(--text-normal)', lineHeight: 1.55,
      }}>
        <div>检查日期：{new Date().toLocaleDateString('zh-CN')}（缓存） · 共发现 {groups.length} 组相似内容，涉及 {total} 位居民。</div>
        <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4, display: 'flex', alignItems: 'center', gap: 4 }}>
          <UiIcon name="lightbulb" size={12} /> 数据已缓存，点击刷新可重新检测。
        </div>
      </div>

      {groups.length > 0 ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {groups.map((group: any, gI: number) => (
            <div key={gI} style={{
              padding: '10px 12px', background: 'var(--wb-c-paper)', borderRadius: 10,
              border: '1px solid var(--background-modifier-border)',
            }}>
              <div style={{
                fontSize: 13, fontWeight: 600, marginBottom: 8, display: 'flex', alignItems: 'center', gap: 5,
                color: group.similarity >= 90 ? 'var(--text-error)' : 'var(--text-warning)',
              }}>
                <UiIcon name="search" size={14} /> 相似度 {group.similarity}% · {group.similarity >= 90 ? '几乎完全相同' : '部分相似'}
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {group.blocks.map((block: any, bI: number) => (
                  <div key={bI} style={{
                    fontSize: 13, padding: '8px 10px', background: 'var(--wb-c-surface)', borderRadius: 8,
                    border: '1px solid var(--background-modifier-border)',
                  }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      {block.userRating === 3 && <span style={{ display: 'inline-flex', color: 'var(--hb-rococo-matte-gold)' }}><UiIcon name="crown" size={13} /></span>}
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{block.title || (block.content || '').slice(0, 50) + '...'}</span>
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 4 }}>
                      {block.filePath?.split('/').pop()} · {countCharacters(block.content || '')} 字
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 4 }}>
            {onIgnoreAll && (
              <button type="button" className="hb-modal-btn" onClick={onIgnoreAll}>
                <UiIcon name="clipboard-list" size={13} /> 忽略全部
              </button>
            )}
            {onMergeAll && (
              <button type="button" className="hb-modal-btn hb-modal-btn--primary" onClick={onMergeAll}>
                <UiIcon name="check" size={13} /> 一键合并可合并项
              </button>
            )}
          </div>
        </div>
      ) : (
        <div style={{ textAlign: 'center', padding: '28px 16px', color: 'var(--text-muted)' }}>
          <div style={{ marginBottom: 10, display: 'inline-flex' }}><UiIcon name="search" size={34} /></div>
          <div style={{ fontSize: 14 }}>暂无相似内容检测结果</div>
          <div style={{ fontSize: 12, marginTop: 6 }}>点击下方按钮重新检测</div>
        </div>
      )}

      <div style={{ display: 'flex', gap: 8, justifyContent: 'center', marginTop: 14 }}>
        <button type="button" className="hb-modal-btn" onClick={onRefresh}>
          <UiIcon name="refresh-cw" size={13} /> 刷新检测
        </button>
      </div>
    </BaseModal>
  )
}