// 豆包工作 · V5.1 Galley 就地编辑子块（纯 Markdown 文本框 + 状态 / 冲突条 / 写失败条）
import React from 'react'
import { UiIcon } from '../../Icons'
import type { ResolvedChapter } from './types'

export type EditStatus = 'reading' | 'editing' | 'dirty' | 'saving' | 'saved' | 'conflict' | 'error'
export type GalleyErrorKind = 'error' | 'missing'

export interface GalleyEditorProps {
  chapter: ResolvedChapter
  editText: string
  status: EditStatus
  statusText: string
  otherLeafOpen: boolean
  saveError: string
  errorKind: GalleyErrorKind
  conflictDisk: string
  blockMsg: string
  confirmRecreate: boolean
  historyAvailable: boolean
  textareaRef: React.RefObject<HTMLTextAreaElement>
  onChange: (value: string) => void
  onBlur: () => void
  onCompositionStart: () => void
  onCompositionEnd: () => void
  onKeyDown: (e: React.KeyboardEvent<HTMLTextAreaElement>) => void
  onDone: () => void
  onFlush: () => void
  onReloadDisk: () => void
  onOverwrite: () => void
  onRecreateClick: () => void
  onOpenFile: () => void
}

export function GalleyEditor(props: GalleyEditorProps) {
  const {
    chapter: ch, editText, status, statusText, otherLeafOpen, saveError, errorKind,
    conflictDisk, blockMsg, confirmRecreate, historyAvailable, textareaRef,
    onChange, onBlur, onCompositionStart, onCompositionEnd, onKeyDown,
    onDone, onFlush, onReloadDisk, onOverwrite, onRecreateClick, onOpenFile,
  } = props
  return (
    <div className="wb-wd-galley-editor" data-state={status}>
      {otherLeafOpen && (
        <div className="wb-wd-galley-editor-note" role="status">
          这一章的笔记也开在另一个编辑器里：那边若有未保存改动，保存时会触发冲突条，不会静默覆盖。
        </div>
      )}
      <textarea
        ref={textareaRef}
        className="wb-wd-galley-textarea"
        aria-label={`编辑 ${ch.displayTitle || '章节'} 正文`}
        value={editText}
        spellCheck={false}
        onChange={(e) => onChange(e.target.value)}
        onBlur={onBlur}
        onCompositionStart={onCompositionStart}
        onCompositionEnd={onCompositionEnd}
        onKeyDown={onKeyDown}
      />
      <div className="wb-wd-galley-editorfoot">
        <span className="wb-wd-galley-status" role="status" aria-live="polite" data-state={status}>{statusText}</span>
        <span className="wb-wd-galley-editorhint">Ctrl+S 保存 · Esc 完成编辑</span>
        <span className="wb-wd-galley-editoracts">
          <button type="button" className="wb-wd-btn wb-wd-btn--ghost" onClick={onFlush} disabled={status === 'saving'}>
            <UiIcon name="refresh-cw" size={13} /><span>立即保存</span>
          </button>
          <button type="button" className="wb-wd-btn wb-wd-btn--ghost" onClick={onDone} disabled={status === 'saving'}>
            <UiIcon name="check-circle-2" size={13} /><span>完成</span>
          </button>
          <button type="button" className="wb-wd-btn wb-wd-btn--ghost" disabled={!ch.filePath} onClick={onOpenFile}>
            <UiIcon name="arrow-up-right" size={13} /><span>打开单篇</span>
          </button>
        </span>
      </div>
      {status === 'conflict' && (
        <div className="wb-wd-galley-alert" data-tone="warn" role="alert">
          <div className="wb-wd-galley-alert-text">
            <UiIcon name="alert-triangle" size={14} />
            <span>
              磁盘上的这一节在你编辑期间被外部改动了（另一个叶、同步或别的工具）。
              已保留你的文本，没有覆盖磁盘。
              {historyAvailable ? '选择「保留我的并覆盖」前会先记一份外部版本快照。' : '历史快照暂不可用，选择覆盖将直接盖掉外部版本。'}
            </span>
          </div>
          <div className="wb-wd-galley-alert-actions">
            <button type="button" className="wb-wd-btn wb-wd-btn--ghost" onClick={onReloadDisk}>
              <UiIcon name="refresh-cw" size={13} /><span>重新载入磁盘版本</span>
            </button>
            <button type="button" className="wb-wd-btn wb-wd-btn--primary" onClick={onOverwrite}>
              <UiIcon name="check-circle-2" size={13} /><span>保留我的并覆盖</span>
            </button>
            <button type="button" className="wb-wd-btn wb-wd-btn--ghost" disabled={!ch.filePath} onClick={onOpenFile}>
              <span>去原生编辑器看</span>
            </button>
          </div>
          {conflictDisk && (
            <details className="wb-wd-galley-diskpreview">
              <summary>看一眼磁盘版本（只读）</summary>
              <pre>{conflictDisk.slice(0, 4000)}{conflictDisk.length > 4000 ? '\n…（已截断预览）' : ''}</pre>
            </details>
          )}
        </div>
      )}
      {status === 'error' && (
        <div className="wb-wd-galley-alert" data-tone="error" role="alert">
          <div className="wb-wd-galley-alert-text">
            <UiIcon name="alert-triangle" size={14} />
            <span>{saveError || '写入失败'}。你的文字还完整留在编辑框里，没有丢。</span>
          </div>
          <div className="wb-wd-galley-alert-actions">
            {errorKind === 'missing' ? (
              <button type="button" className="wb-wd-btn wb-wd-btn--primary" onClick={onRecreateClick}>
                <UiIcon name="plus" size={13} /><span>{confirmRecreate ? '再点一次确认重新创建文件' : '重新创建该章节文件'}</span>
              </button>
            ) : (
              <button type="button" className="wb-wd-btn wb-wd-btn--primary" onClick={onFlush}>
                <UiIcon name="refresh-cw" size={13} /><span>重试保存</span>
              </button>
            )}
            <button type="button" className="wb-wd-btn wb-wd-btn--ghost" onClick={onReloadDisk}>
              <span>载入磁盘版本</span>
            </button>
            <button type="button" className="wb-wd-btn wb-wd-btn--ghost" disabled={!ch.filePath} onClick={onOpenFile}>
              <span>打开单篇</span>
            </button>
          </div>
        </div>
      )}
      {blockMsg && <div className="wb-wd-galley-blockmsg" role="status">{blockMsg}</div>}
    </div>
  )
}