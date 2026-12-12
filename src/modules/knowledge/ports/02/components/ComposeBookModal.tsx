import { UiIcon } from './Icons'
import React, { useMemo, useState } from 'react'
import { App, TFile } from 'obsidian'
import { HighlightBlock } from '../types'
import {
  bookItemLabel,
  buildBookMarkdown,
  COMPOSE_BOOK_DEFAULTS,
  createBookFile,
  DEFAULT_WORKSHOP_FOLDER,
  type ComposeBookOptions,
} from '../services/composeService'

interface Props {
  app: App
  plugin: any
  blocks: HighlightBlock[]
  isMobile?: boolean
  onClose: () => void
  onDone?: (file: TFile) => void
}

const input: React.CSSProperties = {
  width: '100%',
  padding: '8px 10px',
  borderRadius: 8,
  border: '1px solid var(--background-modifier-border)',
  background: 'var(--background-primary)',
  color: 'var(--text-normal)',
  fontSize: 13,
  boxSizing: 'border-box',
}

const btn: React.CSSProperties = {
  padding: '8px 14px',
  borderRadius: 8,
  border: '1px solid var(--background-modifier-border)',
  background: 'var(--background-primary)',
  color: 'var(--text-normal)',
  fontSize: 13,
  fontWeight: 600,
  cursor: 'pointer',
}

const iconBtn: React.CSSProperties = {
  padding: '2px 7px',
  borderRadius: 6,
  border: '1px solid var(--background-modifier-border)',
  background: 'var(--background-primary)',
  color: 'var(--text-muted)',
  fontSize: 12,
  cursor: 'pointer',
  lineHeight: 1.4,
}

/**
 * 成书 2.0（V1-A）：把选中的高亮块排成一篇稿子。
 *
 * 与「一键成文」的分工见 composeService 文件头：
 * 那边的顺序由分组决定，这边**顺序由人定**——可上移下移、可剔块，并带目录与脚注来源。
 * 预览与生成共用 buildBookMarkdown，避免"预览好看、生成两样"。
 */
export function ComposeBookModal({ app, plugin, blocks, isMobile = false, onClose, onDone }: Props) {
  const [items, setItems] = useState<HighlightBlock[]>(() => blocks.slice())
  const [title, setTitle] = useState('')
  const [opt, setOpt] = useState<ComposeBookOptions>({ ...COMPOSE_BOOK_DEFAULTS })
  const [busy, setBusy] = useState(false)

  const folder: string = plugin?.settings?.workshopFolder || DEFAULT_WORKSHOP_FOLDER

  const preview = useMemo(() => {
    const md = buildBookMarkdown(items, { ...opt, title: title || '未命名成书' })
    return md.length > 1400 ? md.slice(0, 1400) + '\n…（预览已截断）' : md
  }, [items, opt, title])

  const move = (index: number, delta: number) => {
    const next = index + delta
    if (next < 0 || next >= items.length) return
    setItems(prev => {
      const copy = prev.slice()
      const [one] = copy.splice(index, 1)
      copy.splice(next, 0, one)
      return copy
    })
  }

  const remove = (index: number) => setItems(prev => prev.filter((_, i) => i !== index))

  const run = async () => {
    if (items.length === 0) return
    setBusy(true)
    try {
      const file = await createBookFile(app, plugin, items, { ...opt, title })
      if (file) {
        onDone?.(file)
        await app.workspace.getLeaf(false).openFile(file)
      }
      onClose()
    } finally {
      setBusy(false)
    }
  }

  const toggle = (key: keyof ComposeBookOptions) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setOpt(prev => ({ ...prev, [key]: e.target.checked }))

  return (
    <div
      onClick={onClose}
      style={{
        position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)',
        display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: 20,
      }}
    >
      <div
        onClick={e => e.stopPropagation()}
        style={{
          width: '100%', maxWidth: 680, maxHeight: '88vh', overflowY: 'auto',
          background: 'var(--background-primary)', borderRadius: 14, padding: 20,
          boxShadow: '0 12px 48px rgba(0,0,0,0.3)', display: 'flex', flexDirection: 'column', gap: 14,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <span style={{ fontSize: 17, fontWeight: 700, color: 'var(--text-normal)' }}>
            <UiIcon emoji="📖" size={15} /> 成书（{items.length} 块 · 顺序可调）
          </span>
          <button onClick={onClose} style={{ ...btn, padding: '4px 10px' }} aria-label="关闭">
            <UiIcon emoji="✕" size={15} />
          </button>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <label style={{ fontSize: 12, color: 'var(--text-muted)' }}>书名 / 篇名</label>
          <input
            style={input}
            placeholder="例如：关于「联邦」的三章"
            value={title}
            onChange={e => setTitle(e.target.value)}
          />
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <label style={{ fontSize: 12, color: 'var(--text-muted)' }}>
            顺序（决定书稿章节次序，剔掉不要的块）
          </label>
          <div
            style={{
              display: 'flex', flexDirection: 'column', gap: 4,
              maxHeight: isMobile ? 180 : 240, overflowY: 'auto',
              border: '1px solid var(--background-modifier-border)', borderRadius: 8, padding: 6,
            }}
          >
            {items.length === 0 && (
              <div style={{ fontSize: 12, color: 'var(--text-muted)', padding: 8 }}>已经全部剔掉了。</div>
            )}
            {items.map((b, i) => (
              <div
                key={b.id}
                style={{
                  display: 'grid', gridTemplateColumns: '2.2em 1fr auto', alignItems: 'center',
                  gap: 8, padding: '4px 6px', borderRadius: 6,
                }}
              >
                <span style={{ fontSize: 12, color: 'var(--text-faint)', fontVariantNumeric: 'tabular-nums' }}>
                  {String(i + 1).padStart(2, '0')}
                </span>
                <span
                  style={{
                    fontSize: 13, color: 'var(--text-normal)',
                    overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                  }}
                  title={bookItemLabel(b, i)}
                >
                  {bookItemLabel(b, i)}
                </span>
                <span style={{ display: 'flex', gap: 4 }}>
                  <button
                    style={{ ...iconBtn, opacity: i === 0 ? 0.4 : 1 }}
                    disabled={i === 0}
                    onClick={() => move(i, -1)}
                    aria-label="上移"
                  >↑</button>
                  <button
                    style={{ ...iconBtn, opacity: i === items.length - 1 ? 0.4 : 1 }}
                    disabled={i === items.length - 1}
                    onClick={() => move(i, 1)}
                    aria-label="下移"
                  >↓</button>
                  <button
                    style={{ ...iconBtn, color: '#ef4444' }}
                    onClick={() => remove(i)}
                    aria-label="剔除"
                  >✕</button>
                </span>
              </div>
            ))}
          </div>
        </div>

        <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', fontSize: 13, color: 'var(--text-normal)' }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <input type="checkbox" checked={opt.headings} onChange={toggle('headings')} /> 每块加小标题
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <input type="checkbox" checked={opt.toc} onChange={toggle('toc')} /> 目录（≥3 块）
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <input type="checkbox" checked={opt.includeQuote} onChange={toggle('includeQuote')} /> 摘录原文
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <input type="checkbox" checked={opt.footnotes} onChange={toggle('footnotes')} /> 来源用脚注
          </label>
        </div>

        <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
          写入：<code>{folder}/</code>（工坊目录，不会被当作高亮块扫描）
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <label style={{ fontSize: 12, color: 'var(--text-muted)' }}>预览</label>
          <pre
            style={{
              margin: 0, padding: 12, borderRadius: 8,
              background: 'var(--background-secondary)',
              border: '1px solid var(--background-modifier-border)',
              fontSize: 12, lineHeight: 1.6, color: 'var(--text-normal)',
              whiteSpace: 'pre-wrap', wordBreak: 'break-word',
              maxHeight: isMobile ? 200 : 300, overflowY: 'auto',
            }}
          >
            {preview}
          </pre>
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
          <button onClick={onClose} style={btn}>取消</button>
          <button
            onClick={() => void run()}
            disabled={busy || items.length === 0}
            style={{
              ...btn,
              border: 'none',
              background: 'var(--interactive-accent)',
              color: 'var(--text-on-accent)',
              opacity: busy || items.length === 0 ? 0.6 : 1,
            }}
          >
            {busy ? '生成中…' : '生成书稿'}
          </button>
        </div>
      </div>
    </div>
  )
}
