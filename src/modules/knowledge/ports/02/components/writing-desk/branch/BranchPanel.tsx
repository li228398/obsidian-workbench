/**
 * 写作台 · 稿件分支面板（V6.C）
 * 豆包工作 · 2026-12-24
 *
 * 一处管完：新建（整稿 / 单章「另写一版」）、切换、存一版 + 注释、对比正稿、逐章采用、
 * 设为新正稿、标废案 / 恢复、改名改备注、归档、删除（自动备份）。
 */
import React, { useMemo, useState } from 'react'
import { UiIcon } from '../../Icons'
import {
  BRANCH_SCOPE_LABEL,
  BRANCH_STATUS_LABEL,
  type BranchRecord,
  type BranchVersion,
  type DiffOp,
} from './types.ts'
import {
  filesWords,
  formatShortTime,
  lineDiff,
  summarizeDiff,
} from './branchModel.ts'
import type { BranchApi } from './useBranches.ts'

export interface BranchPanelProps {
  api: BranchApi
  surface: 'main' | 'rail'
  projectName: string
  /** 当前选中章节展示名（用于「仅当前章」） */
  selectedChapterTitle: string
  canChapterBranch: boolean
  onClose: () => void
}

interface CompareTarget {
  id: string
  versionId?: string
  title: string
  main: Record<string, string>
  branch: Record<string, string>
}

function WordDelta({ delta }: { delta: number }): React.ReactElement {
  return (
    <span className="wb-wd-br-delta" data-sign={delta > 0 ? 'up' : delta < 0 ? 'down' : 'flat'}>
      {delta > 0 ? `+${delta}` : String(delta)} 字
    </span>
  )
}

export function BranchPanel({ api, surface, projectName, selectedChapterTitle, canChapterBranch, onClose }: BranchPanelProps): React.ReactElement {
  const [newScope, setNewScope] = useState<'project' | 'chapter'>('project')
  const [newName, setNewName] = useState('')
  const [newNote, setNewNote] = useState('')
  const [newSwitch, setNewSwitch] = useState(false)
  const [wasteFor, setWasteFor] = useState<string | null>(null)
  const [wasteReason, setWasteReason] = useState('')
  const [editFor, setEditFor] = useState<string | null>(null)
  const [editName, setEditName] = useState('')
  const [editNote, setEditNote] = useState('')
  const [versionFor, setVersionFor] = useState<string | null>(null)
  const [versionLabel, setVersionLabel] = useState('')
  const [compare, setCompare] = useState<CompareTarget | null>(null)
  const [openFile, setOpenFile] = useState<string | null>(null)
  const [picked, setPicked] = useState<Record<string, boolean>>({})
  const [showWaste, setShowWaste] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)

  const busy = api.busy
  const summary = useMemo(() => (compare ? summarizeDiff(compare.main, compare.branch) : null), [compare])
  const diffOpsCache = useMemo(() => {
    if (!compare || !openFile) return null as DiffOp[] | null
    return lineDiff(compare.main[openFile] ?? '', compare.branch[openFile] ?? '')
  }, [compare, openFile])

  const openCompare = async (rec: BranchRecord): Promise<void> => {
    const data = await api.getCompareData(rec.id)
    setOpenFile(null)
    const s = summarizeDiff(data.main, data.branch)
    const init: Record<string, boolean> = {}
    if (rec.scope === 'chapter' && rec.targetFile) init[rec.targetFile] = true
    else for (const f of s.files) if (f.kind !== 'same' && f.file !== '_项目.md') init[f.file] = true
    setPicked(init)
    setCompare({ id: rec.id, title: `「${rec.name}」对比正稿`, main: data.main, branch: data.branch })
  }

  const openVersionCompare = async (rec: BranchRecord, ver: BranchVersion): Promise<void> => {
    const data = await api.getCompareData(rec.id)
    setOpenFile(null)
    setPicked({})
    setCompare({ id: rec.id, versionId: ver.id, title: `版本「${ver.label}」对比正稿`, main: data.main, branch: ver.files })
  }

  const submitCreate = async (): Promise<void> => {
    await api.createBranch({ scope: newScope, name: newName, note: newNote, switchNow: newSwitch })
    setNewName('')
    setNewNote('')
    setNewSwitch(false)
  }

  const submitVersion = async (id: string): Promise<void> => {
    await api.saveVersion(id, versionLabel)
    setVersionFor(null)
    setVersionLabel('')
  }

  const submitWaste = async (id: string): Promise<void> => {
    await api.markWaste(id, wasteReason)
    setWasteFor(null)
    setWasteReason('')
  }

  const submitEdit = async (id: string): Promise<void> => {
    await api.renameBranch(id, editName)
    await api.editNote(id, editNote)
    setEditFor(null)
  }

  const pickedFiles = Object.entries(picked).filter(([, v]) => v).map(([k]) => k)

  const renderCard = (rec: BranchRecord): React.ReactElement => {
    const isActive = api.activeId === rec.id
    const editing = editFor === rec.id
    const words = filesWords(rec.files)
    return (
      <article key={rec.id} className="wb-wd-br-card" data-active={isActive ? 'true' : 'false'} data-status={rec.status}>
        <div className="wb-wd-br-card-head">
          <div className="wb-wd-br-card-title">
            {editing ? (
              <input
                className="wb-wd-br-input wb-wd-br-input--name"
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                aria-label="分支名"
              />
            ) : (
              <strong>{rec.name}</strong>
            )}
            <span className="wb-wd-br-pill" data-kind="scope">{BRANCH_SCOPE_LABEL[rec.scope]}</span>
            <span className="wb-wd-br-pill" data-kind="status" data-status={rec.status}>{BRANCH_STATUS_LABEL[rec.status]}</span>
            {isActive && <span className="wb-wd-br-pill" data-kind="live"><UiIcon name="check" size={11} />正在使用</span>}
          </div>
          <span className="wb-wd-br-time">{formatShortTime(rec.updatedAt)}{rec.scope === 'chapter' && rec.targetFile ? ` · ${rec.targetFile.replace(/\.md$/, '')}` : ''}</span>
        </div>

        {editing ? (
          <div className="wb-wd-br-editrow">
            <input
              className="wb-wd-br-input"
              value={editNote}
              onChange={(e) => setEditNote(e.target.value)}
              placeholder="分支备注（为什么开它 / 改了什么）"
              aria-label="分支备注"
            />
            <button type="button" className="wb-wd-btn wb-wd-btn--primary" disabled={busy} onClick={() => void submitEdit(rec.id)}>保存</button>
            <button type="button" className="wb-wd-btn wb-wd-btn--ghost" onClick={() => setEditFor(null)}>取消</button>
          </div>
        ) : (
          (rec.note || rec.wasteReason) && (
            <div className="wb-wd-br-note">
              {rec.note}
              {rec.wasteReason ? <span className="wb-wd-br-waste-reason">废案原因：{rec.wasteReason}</span> : null}
            </div>
          )
        )}

        <div className="wb-wd-br-actions">
          {isActive ? (
            <button type="button" className="wb-wd-btn wb-wd-btn--ghost" disabled={busy} onClick={() => void api.switchTo(null)}>
              <UiIcon name="undo-2" size={13} /><span>切回正稿</span>
            </button>
          ) : (
            <button
              type="button"
              className="wb-wd-btn"
              disabled={busy || rec.status === 'waste' || rec.status === 'archived'}
              onClick={() => void api.switchTo(rec.id)}
            >
              <UiIcon name="layers" size={13} /><span>切换到此分支</span>
            </button>
          )}
          <button type="button" className="wb-wd-btn wb-wd-btn--ghost" disabled={busy} onClick={() => void openCompare(rec)}>
            <UiIcon name="history" size={13} /><span>对比正稿</span>
          </button>
          <button
            type="button"
            className="wb-wd-btn wb-wd-btn--ghost"
            disabled={busy || rec.status === 'waste'}
            onClick={() => { setVersionFor(versionFor === rec.id ? null : rec.id); setVersionLabel('') }}
          >
            <UiIcon name="save" size={13} /><span>存一版</span>
          </button>
          {!editing && (
            <button type="button" className="wb-wd-btn wb-wd-btn--ghost" onClick={() => { setEditFor(rec.id); setEditName(rec.name); setEditNote(rec.note) }}>
              <UiIcon name="pencil" size={13} /><span>编辑</span>
            </button>
          )}
          {(rec.status === 'waste' || rec.status === 'archived' || rec.status === 'adopted') && (
            <button type="button" className="wb-wd-btn wb-wd-btn--ghost" disabled={busy} onClick={() => void api.activateBranch(rec.id)}>
              <UiIcon name="undo-2" size={13} /><span>{rec.status === 'waste' ? '恢复（非废案）' : '恢复为进行中'}</span>
            </button>
          )}
          {rec.status === 'active' && (
            <>
              <button type="button" className="wb-wd-btn wb-wd-btn--ghost" disabled={busy} onClick={() => { setWasteFor(wasteFor === rec.id ? null : rec.id); setWasteReason('') }}>
                <UiIcon name="bookmark" size={13} /><span>标记废案</span>
              </button>
              <button type="button" className="wb-wd-btn wb-wd-btn--ghost" disabled={busy} onClick={() => void api.archiveBranch(rec.id)}>
                <UiIcon name="archive" size={13} /><span>归档</span>
              </button>
            </>
          )}
          {rec.scope === 'project' && (rec.status === 'active' || rec.status === 'adopted') && (
            <button
              type="button"
              className="wb-wd-btn wb-wd-btn--ghost"
              disabled={busy}
              onClick={() => {
                if (window.confirm(`把「${rec.name}」设为新正稿？\n当前正稿会先自动备份为一条归档分支，可随时恢复。`)) void api.setAsMain(rec.id)
              }}
            >
              <UiIcon name="check-circle-2" size={13} /><span>设为新正稿</span>
            </button>
          )}
          <button
            type="button"
            className="wb-wd-btn wb-wd-btn--ghost wb-wd-br-danger"
            disabled={busy}
            onClick={() => setConfirmDelete(confirmDelete === rec.id ? null : rec.id)}
          >
            <UiIcon name="trash-2" size={13} /><span>删除</span>
          </button>
        </div>

        {confirmDelete === rec.id && (
          <div className="wb-wd-br-confirm">
            <span>删除「{rec.name}」？删除前会自动备份为一条归档分支，不动当前正文。</span>
            <button type="button" className="wb-wd-btn wb-wd-btn--primary" disabled={busy} onClick={() => { setConfirmDelete(null); void api.deleteBranch(rec.id) }}>确认删除</button>
            <button type="button" className="wb-wd-btn wb-wd-btn--ghost" onClick={() => setConfirmDelete(null)}>取消</button>
          </div>
        )}

        {versionFor === rec.id && (
          <div className="wb-wd-br-editrow">
            <input
              className="wb-wd-br-input"
              value={versionLabel}
              onChange={(e) => setVersionLabel(e.target.value)}
              placeholder="写一句这版的注释，如「改成第二人称试读」"
              aria-label="版本注释"
              autoFocus
            />
            <button type="button" className="wb-wd-btn wb-wd-btn--primary" disabled={busy} onClick={() => void submitVersion(rec.id)}>存一版</button>
            <button type="button" className="wb-wd-btn wb-wd-btn--ghost" onClick={() => setVersionFor(null)}>取消</button>
          </div>
        )}

        {wasteFor === rec.id && (
          <div className="wb-wd-br-editrow">
            <input
              className="wb-wd-br-input"
              value={wasteReason}
              onChange={(e) => setWasteReason(e.target.value)}
              placeholder="为什么废（可不填），例如「方向走偏了」"
              aria-label="废案原因"
              autoFocus
            />
            <button type="button" className="wb-wd-btn wb-wd-btn--primary" disabled={busy} onClick={() => void submitWaste(rec.id)}>标为废案</button>
            <button type="button" className="wb-wd-btn wb-wd-btn--ghost" onClick={() => setWasteFor(null)}>取消</button>
          </div>
        )}

        {rec.versions.length > 0 && (
          <details className="wb-wd-br-versions">
            <summary><UiIcon name="history" size={12} /><span>版本点 · {rec.versions.length}</span></summary>
            <ul>
              {[...rec.versions].reverse().map((ver) => (
                <li key={ver.id} className="wb-wd-br-ver">
                  <span className="wb-wd-br-ver-label">{ver.label}</span>
                  <span className="wb-wd-br-time">{formatShortTime(ver.createdAt)} · {ver.words} 字</span>
                  <span className="wb-wd-br-ver-actions">
                    <button type="button" className="wb-wd-btn wb-wd-btn--ghost" disabled={busy} onClick={() => void openVersionCompare(rec, ver)}>对比正稿</button>
                    <button
                      type="button"
                      className="wb-wd-btn wb-wd-btn--ghost"
                      disabled={busy}
                      onClick={() => {
                        if (window.confirm(`把分支「${rec.name}」恢复到版本「${ver.label}」？\n当前分支工作态会被该版本覆盖。`)) void api.restoreVersion(rec.id, ver.id)
                      }}
                    >
                      恢复到此版
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          </details>
        )}
        <div className="wb-wd-br-words">{words} 字</div>
      </article>
    )
  }

  return (
    <div className="wb-wd-br-mask" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="wb-wd-br-panel" role="dialog" aria-modal="true" aria-label="稿件分支" data-surface={surface}>
        <header className="wb-wd-br-head">
          <div className="wb-wd-br-head-title">
            <UiIcon name="layers" size={16} />
            <strong>稿件分支</strong>
            <span className="wb-wd-br-head-sub">{projectName} · 当前：{api.activeRecord ? `分支「${api.activeRecord.name}」` : '正稿'}</span>
          </div>
          <button type="button" className="wb-wd-btn wb-wd-btn--icon" onClick={onClose} aria-label="关闭分支面板"><UiIcon name="x" size={14} /></button>
        </header>

        <div className="wb-wd-br-body">
          <section className="wb-wd-br-new">
            <div className="wb-wd-br-new-row">
              <select
                className="wb-wd-br-select"
                value={newScope}
                onChange={(e) => setNewScope(e.target.value as 'project' | 'chapter')}
                aria-label="分支范围"
              >
                <option value="project">整稿分支（项目 + 全部章节）</option>
                <option value="chapter" disabled={!canChapterBranch}>
                  单章分支 · 另写一版{canChapterBranch ? `（${selectedChapterTitle}）` : '（先选章节）'}
                </option>
              </select>
              <input
                className="wb-wd-br-input"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="分支名，如「压缩版-投稿」「重写第三章」"
                aria-label="新分支名"
              />
              <input
                className="wb-wd-br-input"
                value={newNote}
                onChange={(e) => setNewNote(e.target.value)}
                placeholder="备注（可选）：为什么开这个分支"
                aria-label="新分支备注"
              />
              <label className="wb-wd-br-check">
                <input type="checkbox" checked={newSwitch} onChange={(e) => setNewSwitch(e.target.checked)} />
                <span>建好立即切过去</span>
              </label>
              <button type="button" className="wb-wd-btn wb-wd-btn--primary" disabled={busy || !newName.trim()} onClick={() => void submitCreate()}>
                <UiIcon name="plus" size={13} /><span>新建分支</span>
              </button>
            </div>
          </section>

          {compare && summary && (
            <section className="wb-wd-br-compare" aria-label="分支对比">
              <div className="wb-wd-br-compare-head">
                <strong>{compare.title}</strong>
                <span className="wb-wd-br-compare-stat">
                  {summary.changed} 个文件不同 · +{summary.addedLines} / −{summary.removedLines} 行 · <WordDelta delta={summary.wordDelta} />
                </span>
                <button type="button" className="wb-wd-btn wb-wd-btn--ghost" onClick={() => setCompare(null)}>收起对比</button>
              </div>
              <ul className="wb-wd-br-difflist">
                {summary.files.map((f) => {
                  const expandable = f.kind !== 'same'
                  const isOpen = openFile === f.file
                  return (
                    <li key={f.file} className="wb-wd-br-diffitem" data-kind={f.kind}>
                      <div className="wb-wd-br-diffrow">
                        {compare.versionId ? null : (
                          <input
                            type="checkbox"
                            checked={!!picked[f.file]}
                            disabled={f.kind === 'same' || f.file === '_项目.md'}
                            onChange={(e) => setPicked((prev) => ({ ...prev, [f.file]: e.target.checked }))}
                            aria-label={`选择采用 ${f.file}`}
                          />
                        )}
                        <span className="wb-wd-br-difffile">{f.file}</span>
                        <span className="wb-wd-br-diffstat">
                          {f.kind === 'same' ? '相同' : f.kind === 'added' ? '分支新增' : f.kind === 'removed' ? '分支没有' : `+${f.addedLines} −${f.removedLines} 行`}
                        </span>
                        <WordDelta delta={f.branchWords - f.baseWords} />
                        {expandable && (
                          <button type="button" className="wb-wd-btn wb-wd-btn--ghost" onClick={() => setOpenFile(isOpen ? null : f.file)}>
                            {isOpen ? '收起差异' : '看差异'}
                          </button>
                        )}
                      </div>
                      {isOpen && diffOpsCache && openFile === f.file && (
                        <pre className="wb-wd-br-diffpre">
                          {diffOpsCache.filter((op) => op.type !== 'same').slice(0, 200).map((op, i) => (
                            <div key={i} data-op={op.type}>{op.type === 'add' ? '+ ' : '- '}{op.text}</div>
                          ))}
                          {diffOpsCache.every((op) => op.type === 'same') ? '（无差异）' : ''}
                        </pre>
                      )}
                    </li>
                  )
                })}
              </ul>
              {!compare.versionId && (
                <div className="wb-wd-br-compare-foot">
                  <span>正稿会先自动备份为「采用前备份」。</span>
                  <button
                    type="button"
                    className="wb-wd-btn wb-wd-btn--primary"
                    disabled={busy || pickedFiles.length === 0}
                    onClick={() => { void api.adoptFiles(compare.id, pickedFiles).then(() => setCompare(null)) }}
                  >
                    <UiIcon name="check" size={13} /><span>采用所选（{pickedFiles.length}）</span>
                  </button>
                </div>
              )}
            </section>
          )}

          {api.records.length === 0 && (
            <div className="wb-wd-br-empty">
              <UiIcon name="layers" size={18} />
              <span>大改前开个分支，正稿始终安全。</span>
            </div>
          )}

          {api.grouped.active.length > 0 && (
            <section className="wb-wd-br-group">
              <h4>进行中 · {api.grouped.active.length}</h4>
              {api.grouped.active.map(renderCard)}
            </section>
          )}
          {api.grouped.adopted.length > 0 && (
            <section className="wb-wd-br-group">
              <h4>已采用 · {api.grouped.adopted.length}</h4>
              {api.grouped.adopted.map(renderCard)}
            </section>
          )}
          {api.grouped.archived.length > 0 && (
            <section className="wb-wd-br-group">
              <h4>已归档 / 自动备份 · {api.grouped.archived.length}</h4>
              {api.grouped.archived.map(renderCard)}
            </section>
          )}
          {api.grouped.waste.length > 0 && (
            <section className="wb-wd-br-group" data-folded="true">
              <button type="button" className="wb-wd-br-fold" aria-expanded={showWaste} onClick={() => setShowWaste((v) => !v)}>
                <UiIcon name={showWaste ? 'chevron-down' : 'chevron-right'} size={13} />
                <span>废案 · {api.grouped.waste.length}（收起，可恢复）</span>
              </button>
              {showWaste && api.grouped.waste.map(renderCard)}
            </section>
          )}
        </div>
      </div>
    </div>
  )
}