import { useState } from 'react'
import { Notice } from 'obsidian'
import { HighlightBlock } from '../types'
import { blockToCallout, formatDate } from '../utils/helpers'
import { safeTags } from '../core/schemaGuards'
import { buildAnkiCsv } from '../services/ankiCsv'

interface Props {
  blocks: HighlightBlock[]
  onClose: () => void
  isMobile?: boolean
}

// V1-B：csv 是给 Anki 的（正面 / 背面 / 标签三列），不是给 Excel 看的表格
type ExportFormat = 'markdown' | 'json' | 'txt' | 'csv'

export function ExportModal({ blocks, onClose, isMobile = false }: Props) {
  const [format, setFormat] = useState<ExportFormat>('markdown')
  const [includeMetadata, setIncludeMetadata] = useState(true)
  
  // 2026-12-07 · G-5①：Markdown 产物改成「粘回去还是高亮块」的真 callout。
  // 旧实现输出 ```highlight-block {"tags":[...]} 伪代码块：粘回库里只是普通代码块，
  // 选项目文案却写「保持格式，适合分享」；标签塞进 info string 还会被引号打断。
  // 现在复用 blockToCallout（与写库同一份实现），只去掉 ^hl-id 锚点行——
  // 导出产物带同一 id 粘回库里会撞锚点，扫描时互相指错。
  const dateOf = (v: unknown) => (typeof v === 'number' && v > 0 ? formatDate(v) : '未知')
  const countOf = (v: unknown) => (typeof v === 'number' ? v : 0)
  const sourceOf = (block: HighlightBlock) => block.fileName || block.filePath || '未知'

  // 纯文本的分隔线：正文里若真有一整行 50 个 =，会和分隔线混成一条。
  // 按需把线加长到正文里不存在的长度，比改写正文安全。
  const pickTxtSeparator = () => {
    const all = blocks.map(b => String(b.content ?? '')).join('\n')
    let n = 50
    while (all.includes('='.repeat(n))) n += 10
    return '='.repeat(n)
  }

  const generateContent = () => {
    switch (format) {
      case 'markdown':
        // 正文每行自带 `> ` 前缀（callout 语法），所以正文里的 ``` / 空行 / === 都不会撑破结构。
        return blocks.map(block => {
          const callout = blockToCallout(block, { anchor: false })
          const meta = includeMetadata
            ? `\n\n*来源: ${sourceOf(block)} | 创建时间: ${dateOf(block.createdAt)} | 复制次数: ${countOf(block.copiedCount)}*`
            : ''
          return `${callout}${meta}`
        }).join('\n\n---\n\n')
        
      case 'json':
        // 与库内字段对齐：旧版只给 9 键，note/theme/title/isFavorite/userRating 全丢，
        // 拿去做二次加工（按主题筛、按评分排）时数据是残缺的。
        return JSON.stringify(blocks.map(block => ({
          id: block.id,
          title: block.title ?? '',
          content: block.content,
          note: block.note ?? '',
          theme: block.theme ?? '',
          tags: safeTags(block),
          filePath: block.filePath,
          fileName: block.fileName,
          lineNumber: block.lineNumber,
          createdAt: block.createdAt,
          updatedAt: block.updatedAt ?? block.createdAt,
          copiedCount: block.copiedCount,
          lastCopiedAt: block.lastCopiedAt,
          isFavorite: !!block.isFavorite,
          userRating: block.userRating ?? null
        })), null, 2)
        
      case 'csv':
        // 首行表头 + 三列：Anki 导入时按列映射即可。转义/换行/标签规则见 services/ankiCsv.ts 文件头。
        return buildAnkiCsv(blocks)

      case 'txt': {
        const sep = pickTxtSeparator()
        return blocks.map(block => {
          const tagsStr = safeTags(block).length > 0 ? ` [${safeTags(block).map(t => `#${t}`).join(' ')}]` : ''
          const meta = includeMetadata ? `\n来源: ${sourceOf(block)} | 创建时间: ${dateOf(block.createdAt)}` : ''
          return `${block.content}${tagsStr}${meta}`
        }).join('\n\n' + sep + '\n\n')
      }
        
      default:
        return ''
    }
  }
  
  // 2026-12-06 · P6-d：原本无 try/catch —— 生成或触发下载任一步抛错都静默，弹窗还会照常关闭，
  // 用户以为导出了却找不到文件。现在成功给回执、失败留在弹窗里报错。
  const handleExport = async () => {
    try {
      const content = generateContent()
      if (!content) {
        new Notice('没有可导出的内容')
        return
      }
      const ext = format === 'csv' ? 'csv' : format
      const filename = `高亮块-${Date.now()}.${ext}`
      const mime = format === 'csv' ? 'text/csv;charset=utf-8' : 'text/plain;charset=utf-8'
      // 不加 BOM：Anki 会把 \uFEFF 读进首格，把「正面」变成「﻿正面」
      const blob = new Blob([content], { type: mime })
      const url = URL.createObjectURL(blob)

      const a = document.createElement('a')
      a.href = url
      a.download = filename
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      URL.revokeObjectURL(url)

      new Notice(`已导出 ${blocks.length} 个高亮块 · ${filename}`)
      onClose()
    } catch (err: any) {
      new Notice('导出失败：' + String(err?.message || err))
    }
  }

  const buttonStyle: React.CSSProperties = {
    padding: isMobile ? '12px 24px' : '8px 16px',
    borderRadius: isMobile ? '12px' : '8px',
    border: 'none',
    fontSize: isMobile ? '16px' : '14px',
    fontWeight: 500,
    cursor: 'pointer',
    minHeight: isMobile ? '48px' : 'auto'
  }
  
  const radioStyle: React.CSSProperties = {
    marginRight: isMobile ? '12px' : '8px',
    transform: isMobile ? 'scale(1.2)' : 'scale(1)'
  }

  return (
    <div style={{ 
      position: 'fixed',
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      backgroundColor: 'rgba(0, 0, 0, 0.6)',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      zIndex: 1000
    }} onClick={onClose}>
      <div 
        style={{
          backgroundColor: 'var(--background-primary)',
          borderRadius: isMobile ? '16px' : '12px',
          padding: isMobile ? '24px' : '20px',
          width: isMobile ? '90%' : '480px',
          maxHeight: '80vh',
          overflowY: 'auto'
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <h2 style={{ 
          margin: 0, 
          marginBottom: isMobile ? '20px' : '16px',
          fontSize: isMobile ? '20px' : '18px',
          fontWeight: 600,
          color: 'var(--text-normal)'
        }}>
          📤 导出高亮块
        </h2>
        
        <div style={{ marginBottom: isMobile ? '20px' : '16px' }}>
          <h3 style={{ 
            margin: 0, 
            marginBottom: '12px',
            fontSize: isMobile ? '16px' : '14px',
            fontWeight: 500,
            color: 'var(--text-muted)'
          }}>
            导出格式
          </h3>
          
          <div style={{ display: 'flex', flexDirection: 'column', gap: isMobile ? '12px' : '8px' }}>
            {[
              { value: 'markdown' as ExportFormat, label: 'Markdown', desc: '保持格式，适合分享' },
              { value: 'json' as ExportFormat, label: 'JSON', desc: '结构化数据格式' },
              { value: 'txt' as ExportFormat, label: '纯文本', desc: '简单文本格式' },
              { value: 'csv' as ExportFormat, label: 'CSV（Anki）', desc: '正面 / 背面 / 标签三列，可直接导入 Anki 复习' }
            ].map(option => (
              <label 
                key={option.value}
                style={{ 
                  display: 'flex', 
                  alignItems: 'center', 
                  cursor: 'pointer',
                  padding: isMobile ? '12px' : '8px',
                  borderRadius: '8px',
                  backgroundColor: format === option.value ? 'var(--background-secondary)' : 'transparent',
                  transition: 'background-color 0.2s ease'
                }}
              >
                <input
                  type="radio"
                  value={option.value}
                  checked={format === option.value}
                  onChange={(e) => setFormat(e.target.value as ExportFormat)}
                  style={radioStyle}
                />
                <div>
                  <div style={{ fontSize: isMobile ? '16px' : '14px', fontWeight: 500, color: 'var(--text-normal)' }}>
                    {option.label}
                  </div>
                  <div style={{ fontSize: isMobile ? '14px' : '12px', color: 'var(--text-muted)' }}>
                    {option.desc}
                  </div>
                </div>
              </label>
            ))}
          </div>
        </div>
        
        {/* 元数据对 CSV 无意义（列结构固定三列），选中 CSV 时不显示，免得以为勾了会多一列 */}
        <label style={{ 
          display: format === 'csv' ? 'none' : 'flex', 
          alignItems: 'center', 
          cursor: 'pointer',
          marginBottom: isMobile ? '20px' : '16px'
        }}>
          <input
            type="checkbox"
            checked={includeMetadata}
            onChange={(e) => setIncludeMetadata(e.target.checked)}
            style={{ 
              marginRight: isMobile ? '12px' : '8px',
              transform: isMobile ? 'scale(1.2)' : 'scale(1)'
            }}
          />
          <span style={{ fontSize: isMobile ? '16px' : '14px', color: 'var(--text-normal)' }}>
            包含元数据（来源、日期、复制次数）
          </span>
        </label>
        
        {format === 'csv' && (
          <p style={{
            margin: '0 0 12px', padding: '8px 10px', borderRadius: 8,
            background: 'var(--background-secondary)', color: 'var(--text-muted)',
            fontSize: isMobile ? 13 : 12, lineHeight: 1.6
          }}>
            Anki 里「导入文件」→ 选此 CSV → 字段分隔符选逗号 → 按列映射「正面 / 背面 / 标签」。
            首行是表头时勾「第一行是字段名」。标签用空格分隔、不带 #。
          </p>
        )}

        <div style={{ 
          display: 'flex', 
          gap: isMobile ? '12px' : '8px',
          marginBottom: isMobile ? '16px' : '12px'
        }}>
          <button
            onClick={onClose}
            style={{
              ...buttonStyle,
              flex: 1,
              backgroundColor: 'var(--background-secondary)',
              color: 'var(--text-normal)'
            }}
          >
            取消
          </button>
          <button
            onClick={handleExport}
            style={{
              ...buttonStyle,
              flex: 1,
              backgroundColor: 'var(--color-accent)',
              color: 'white'
            }}
          >
            导出 ({blocks.length})
          </button>
        </div>
        
        <p style={{ 
          margin: 0,
          fontSize: isMobile ? '14px' : '12px',
          color: 'var(--text-muted)',
          textAlign: 'center'
        }}>
          将导出 {blocks.length} 个高亮块
        </p>
      </div>
    </div>
  )
}
