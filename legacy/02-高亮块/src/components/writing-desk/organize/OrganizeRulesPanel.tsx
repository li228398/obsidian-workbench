import React, { useEffect, useMemo, useState } from 'react'
import { UiIcon } from '../../Icons'
import {
  DEFAULT_ORGANIZE_CONFIG,
  normalizeOrganizeConfig,
  parseBlockedZonesInput,
  type OrganizeDeskConfig,
} from './organize-config'

interface OrganizeRulesPanelProps {
  config: OrganizeDeskConfig
  busy?: boolean
  error?: string
  onSave: (next: OrganizeDeskConfig) => void | Promise<void>
  onCancel: () => void
}

/**
 * 整理台 · 规则设置（原地展开卡片）：
 * 默认值贴合真实库（A永久笔记 / D待审查中转 / 合集「原文件」分段 / A 区带号新增目录续号），
 * 同时把根目录、合集标记、阻断区与命名模板开放为可修改项，方便迁移到其它库。
 */
export function OrganizeRulesPanel({ config, busy, error, onSave, onCancel }: OrganizeRulesPanelProps) {
  const [aRoot, setARoot] = useState(config.aRoot)
  const [dRoot, setDRoot] = useState(config.dRoot)
  const [correctionFile, setCorrectionFile] = useState(config.correctionFile)
  const [parseCollections, setParseCollections] = useState(config.parseCollections)
  const [collectionMarker, setCollectionMarker] = useState(config.collectionMarker)
  const [autoNumberNewFolders, setAutoNumberNewFolders] = useState(config.autoNumberNewFolders)
  const [filenameTemplate, setFilenameTemplate] = useState(config.filenameTemplate)
  const [maxNameLength, setMaxNameLength] = useState(String(config.maxFilenameLength))
  const [blockedText, setBlockedText] = useState(config.blockedZones.join('\n'))

  useEffect(() => {
    setARoot(config.aRoot)
    setDRoot(config.dRoot)
    setCorrectionFile(config.correctionFile)
    setParseCollections(config.parseCollections)
    setCollectionMarker(config.collectionMarker)
    setAutoNumberNewFolders(config.autoNumberNewFolders)
    setFilenameTemplate(config.filenameTemplate)
    setMaxNameLength(String(config.maxFilenameLength))
    setBlockedText(config.blockedZones.join('\n'))
  }, [config])

  const preview = useMemo(() => normalizeOrganizeConfig({
    ...config,
    aRoot,
    dRoot,
    correctionFile,
    parseCollections,
    collectionMarker,
    autoNumberNewFolders,
    filenameTemplate,
    maxFilenameLength: Number(maxNameLength) || DEFAULT_ORGANIZE_CONFIG.maxFilenameLength,
    blockedZones: parseBlockedZonesInput(blockedText),
  }), [aRoot, autoNumberNewFolders, blockedText, collectionMarker, config, correctionFile, dRoot, filenameTemplate, maxNameLength, parseCollections])

  const saved = useMemo(() => normalizeOrganizeConfig(config), [config])
  const dirty = useMemo(
    () => JSON.stringify(preview) !== JSON.stringify(saved),
    [preview, saved],
  )

  const reset = () => {
    const d = DEFAULT_ORGANIZE_CONFIG
    setARoot(d.aRoot)
    setDRoot(d.dRoot)
    setCorrectionFile(d.correctionFile)
    setParseCollections(d.parseCollections)
    setCollectionMarker(d.collectionMarker)
    setAutoNumberNewFolders(d.autoNumberNewFolders)
    setFilenameTemplate(d.filenameTemplate)
    setMaxNameLength(String(d.maxFilenameLength))
    setBlockedText(d.blockedZones.join('\n'))
  }

  return (
    <div className="wb-od-card wb-od-rules">
      <div className="wb-od-card-head">
        <div className="wb-od-card-title">
          <UiIcon name="settings" size={14} />
          <span>整理规则</span>
        </div>
        <div className="wb-od-rules-note">{dirty ? '有未保存改动 · 保存后重扫分类与条目' : '留空自动回落默认'}</div>
      </div>

      {error && (
        <div className="wb-wd-org-error">
          <UiIcon name="alert-triangle" size={14} />
          <span>保存规则失败：{error}</span>
        </div>
      )}

      <div className="wb-od-rules-grid">
        <label className="wb-od-rules-field">
          <span className="wb-od-rules-label">A 区根目录</span>
          <input
            className="wb-od-rules-input"
            type="text"
            value={aRoot}
            onChange={(e) => setARoot(e.target.value)}
            placeholder={DEFAULT_ORGANIZE_CONFIG.aRoot}
            aria-label="A 区根目录"
          />
        </label>
        <label className="wb-od-rules-field">
          <span className="wb-od-rules-label">D 中转根目录</span>
          <input
            className="wb-od-rules-input"
            type="text"
            value={dRoot}
            onChange={(e) => setDRoot(e.target.value)}
            placeholder={DEFAULT_ORGANIZE_CONFIG.dRoot}
            aria-label="D 中转根目录"
          />
        </label>
        <label className="wb-od-rules-field">
          <span className="wb-od-rules-label">修正记录文件</span>
          <input
            className="wb-od-rules-input"
            type="text"
            value={correctionFile}
            onChange={(e) => setCorrectionFile(e.target.value)}
            placeholder={DEFAULT_ORGANIZE_CONFIG.correctionFile}
            aria-label="编号修正记录文件"
          />
        </label>
        <label className="wb-od-rules-field">
          <span className="wb-od-rules-label">合集条目标题标记</span>
          <input
            className="wb-od-rules-input"
            type="text"
            value={collectionMarker}
            onChange={(e) => setCollectionMarker(e.target.value)}
            placeholder="原文件"
            aria-label="合集条目标题标记"
            title="识别「## 原文件：…」分段；改这里只换“原文件”四个字"
          />
        </label>
        <label className="wb-od-rules-field">
          <span className="wb-od-rules-label">文件名模板</span>
          <input
            className="wb-od-rules-input"
            type="text"
            value={filenameTemplate}
            onChange={(e) => setFilenameTemplate(e.target.value)}
            placeholder="{number}{title}"
            aria-label="文件名模板"
            title="可用 {number} 与 {title}；无编号目录会自动省略 {number}"
          />
        </label>
        <label className="wb-od-rules-field">
          <span className="wb-od-rules-label">文件名最大长度（20–120）</span>
          <input
            className="wb-od-rules-input"
            type="number"
            min={20}
            max={120}
            value={maxNameLength}
            onChange={(e) => setMaxNameLength(e.target.value)}
            placeholder={String(DEFAULT_ORGANIZE_CONFIG.maxFilenameLength)}
            aria-label="文件名最大长度"
            title="超出会截断标题；允许范围 20–120，默认 80"
          />
        </label>
        <div className="wb-od-rules-checks">
          <label className="wb-od-rules-check">
            <input
              type="checkbox"
              checked={parseCollections}
              onChange={(e) => setParseCollections(e.target.checked)}
            />
            <span>解析合集条目</span>
          </label>
          <label className="wb-od-rules-check">
            <input
              type="checkbox"
              checked={autoNumberNewFolders}
              onChange={(e) => setAutoNumberNewFolders(e.target.checked)}
            />
            <span>新建分类按父级续号</span>
          </label>
        </div>
      </div>

      <label className="wb-od-rules-field wb-od-rules-field--wide">
        <span className="wb-od-rules-label">阻断目录 / 标记（每行一个）</span>
        <textarea
          className="wb-od-rules-area"
          value={blockedText}
          onChange={(e) => setBlockedText(e.target.value)}
          rows={4}
          placeholder={'待人工判定\n架空创作（不进A）\nAI生成文档'}
          aria-label="阻断目录或标记"
        />
      </label>

      <div className="wb-od-rules-foot">
        <button type="button" className="wb-wd-btn" onClick={reset} disabled={busy}>
          <UiIcon name="undo-2" size={14} />
          <span>恢复默认</span>
        </button>
        <div className="wb-od-rules-actions">
          <button type="button" className="wb-wd-btn" onClick={onCancel} disabled={busy}>取消</button>
          <button
            type="button"
            className="wb-wd-btn wb-wd-btn--primary"
            onClick={() => void onSave(preview)}
            disabled={busy || !dirty}
          >
            {busy ? '保存中…' : dirty ? '保存并重扫' : '已保存'}
          </button>
        </div>
      </div>
    </div>
  )
}
