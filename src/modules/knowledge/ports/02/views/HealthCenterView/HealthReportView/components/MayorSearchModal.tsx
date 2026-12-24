import React, { useState, useMemo, useEffect, useRef } from 'react'
import { BaseModal } from '../modals/BaseModal'
import { SearchIndex } from '../../../../services/searchService.ts'
import { HighlightBlock } from '../../../../types.ts'

interface Props {
  blocks: HighlightBlock[]
  onViewResident: (block: HighlightBlock) => void
  onClose: () => void
}

const nameOf = (b: HighlightBlock) => b.title || (b.content || '').slice(0, 16) || '无名居民'
const previewOf = (b: HighlightBlock) => (b.content || '').replace(/\s+/g, ' ').trim().slice(0, 72)
const homeOf = (b: HighlightBlock) => (b.filePath || '').split('/').filter(Boolean).pop()?.replace(/\.md$/i, '') || '未知出处'

/**
 * 镇长寻人启事：跨居民 / 全文搜索弹窗。
 * 复用成熟 SearchIndex（content/title/tags/theme/fileName 中文分词 + 评分排序），
 * 实时检索小镇全体居民，命中即张榜，点击进居民档案。
 */
export const MayorSearchModal: React.FC<Props> = ({ blocks, onViewResident, onClose }) => {
  const searchIndex = useMemo(() => new SearchIndex(), [])
  useEffect(() => {
    if (blocks && blocks.length > 0) searchIndex.buildIndex(blocks)
  }, [blocks, searchIndex])

  const [query, setQuery] = useState('')
  const [matchMode, setMatchMode] = useState<'union' | 'intersection'>('union')
  const inputRef = useRef<HTMLInputElement>(null)
  useEffect(() => { inputRef.current?.focus() }, [])

  const multiWord = query.trim().split(/\s+/).filter(Boolean).length > 1
  const results = useMemo(
    () => query.trim() ? searchIndex.search(query, matchMode) : [],
    [query, searchIndex, matchMode]
  )

  return (
    <BaseModal onClose={onClose} title="镇长寻人启事" icon="search" maxWidth={600}>
      <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 12, lineHeight: 1.5 }}>
        全文检索小镇全体居民 · 共 {blocks.length} 人
      </div>
      <input
        ref={inputRef}
        type="text"
        className="hb-modal-input"
        placeholder="输入关键词寻人（正文 / 标题 / 标签 / 出处…）"
        value={query}
        onChange={e => setQuery(e.target.value)}
        style={{
          width: '100%', padding: '10px 14px', borderRadius: 10,
          border: '1px solid var(--background-modifier-border)',
          background: 'var(--background-primary)', color: 'var(--text-normal)',
          fontSize: 14, boxSizing: 'border-box', outline: 'none',
        }}
      />

      <div style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '10px 2px 0', minHeight: 28 }}>
        {multiWord && (
          <div style={{ display: 'inline-flex', gap: 4 }}>
            {(['union', 'intersection'] as const).map(m => (
              <button
                key={m}
                type="button"
                onClick={() => setMatchMode(m)}
                style={{
                  fontSize: 12, fontWeight: 600, cursor: 'pointer', padding: '4px 10px', borderRadius: 8,
                  border: '1px solid var(--background-modifier-border)',
                  background: matchMode === m ? 'var(--interactive-accent)' : 'transparent',
                  color: matchMode === m ? 'var(--text-on-accent)' : 'var(--text-muted)',
                }}
              >{m === 'union' ? '并集 OR' : '交集 AND'}</button>
            ))}
          </div>
        )}
        <span style={{ fontSize: 12, color: 'var(--text-muted)', marginLeft: 'auto' }}>
          {query.trim() ? `寻得 ${results.length} 位居民应榜` : '输入关键词即可张榜'}
        </span>
      </div>

      {query.trim() && results.length === 0 && (
        <div style={{ color: 'var(--text-muted)', padding: '28px 16px', textAlign: 'center', fontSize: 13 }}>
          无人应榜，换个词试试？
        </div>
      )}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 10 }}>
        {results.map(b => (
          <button
            key={b.id}
            type="button"
            className="hb-modal-list-item"
            onClick={() => { onViewResident(b); onClose() }}
            style={{
              textAlign: 'left', padding: '10px 12px', borderRadius: 10, cursor: 'pointer',
              background: 'var(--wb-c-paper)', border: '1px solid var(--background-modifier-border)',
              color: 'var(--text-normal)',
            }}
          >
            <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--text-normal)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {nameOf(b)}
            </div>
            <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>出自《{homeOf(b)}》</div>
            <div style={{
              fontSize: 12, color: 'var(--text-muted)', marginTop: 4, lineHeight: 1.5,
              display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden',
            }}>
              {previewOf(b) || '（无正文）'}
            </div>
          </button>
        ))}
      </div>
    </BaseModal>
  )
}