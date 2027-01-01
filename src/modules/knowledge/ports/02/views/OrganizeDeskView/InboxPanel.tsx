import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { Notice } from 'obsidian'
import { UiIcon } from '../../components/Icons'

interface InboxPanelProps {
  app: any
  plugin: any
}

interface CaptureInboxItem {
  path: string
  name: string
  mtime: number
  suggestion?: { to: string; ruleName: string }
}

interface Snapshot {
  root: string
  items: CaptureInboxItem[]
  ruleCount: number
  badRuleNames: string[]
}

/**
 * 整理台 · 收件箱与分流（V6.B §7.8）
 * 复用 01 capture-triage 规则引擎（经 host.captureBridge）：默认预览「将移动到哪」→ 批量勾选 → 确认执行；
 * 撤销走 01 审计（命令面板「撤销上次整理」）。只移动不删块，不做自动定时分流。
 */
export function InboxPanel({ app, plugin }: InboxPanelProps) {
  const bridge = (plugin as any)?.captureBridge
  const [snap, setSnap] = useState<Snapshot>({ root: '收件箱', items: [], ruleCount: 0, badRuleNames: [] })
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState(true)

  const refresh = useCallback(() => {
    if (!bridge?.getSnapshot) return
    try {
      const s = bridge.getSnapshot() as Snapshot
      setSnap(s)
      setSelected((prev) => {
        const vis = new Set(s.items.filter((i) => i.suggestion).map((i) => i.path))
        const next = new Set<string>()
        for (const p of prev) if (vis.has(p)) next.add(p)
        return next
      })
    } catch (err) {
      console.warn('[organize-desk] 收件箱刷新失败', err)
    }
  }, [bridge])

  useEffect(() => {
    refresh()
    const mc = app?.metadataCache
    const ev = app?.vault
    const onChange = () => refresh()
    const refs: any[] = []
    const bind = (emitter: any, event: string, fn: (...args: any[]) => void) => {
      try {
        const ref = emitter?.on?.(event, fn)
        if (ref) refs.push(ref)
      } catch { /* 事件不可用时只靠手动刷新 */ }
    }
    bind(mc, 'changed', onChange)
    bind(mc, 'resolved', onChange)
    bind(ev, 'create', onChange)
    bind(ev, 'delete', onChange)
    bind(ev, 'rename', onChange)
    return () => {
      for (const ref of refs) {
        try {
          if (typeof ref?.off === 'function') ref.off()
          else if (typeof ref?.emitter?.offref === 'function') ref.emitter.offref(ref)
        } catch { /* ignore */ }
      }
    }
  }, [app, refresh])

  const suggested = useMemo(() => snap.items.filter((i) => i.suggestion), [snap.items])
  const rest = useMemo(() => snap.items.filter((i) => !i.suggestion), [snap.items])
  const selWithSuggestion = useMemo(() => suggested.filter((i) => selected.has(i.path)), [suggested, selected])

  const toggleOne = (path: string) => {
    setSelected((prev) => {
      const n = new Set(prev)
      if (n.has(path)) n.delete(path)
      else n.add(path)
      return n
    })
  }
  const toggleAll = () => {
    if (selWithSuggestion.length === suggested.length) setSelected(new Set())
    else setSelected(new Set(suggested.map((i) => i.path)))
  }
  const runArchive = async () => {
    if (selWithSuggestion.length === 0 || busy) return
    if (!window.confirm(`把选中的 ${selWithSuggestion.length} 篇文件按建议移动到目标位置？\n只移动、不删块；可在命令面板用「撤销上次整理」回滚。`)) return
    setBusy(true)
    try {
      const res = await bridge.archivePaths(selWithSuggestion.map((i) => i.path))
      new Notice(res?.ok ? `已分流：${res.detail}` : `分流：${res?.detail ?? '未执行'}`)
      refresh()
    } catch (err) {
      new Notice(`分流失败：${String(err)}`)
    } finally {
      setBusy(false)
    }
  }
  const openRules = () => {
    bridge?.openRulesModal?.(() => refresh())
  }
  const openFile = (path: string) => {
    void plugin?.openFileAtLine?.(path, 1)
  }

  return (
    <section className="wb-od-card" aria-label="收件箱与分流">
      <div className="wb-od-head">
        <button type="button" className="wb-od-title-btn" onClick={() => setOpen((v) => !v)} aria-expanded={open} title={open ? '收起收件箱' : '展开收件箱'}>
          <UiIcon name={open ? 'chevron-down' : 'chevron-right'} size={14} />
          <UiIcon name="inbox" size={14} />
          <span>收件箱 · 待分流</span>
          <span className="wb-od-count">{snap.items.length}</span>
        </button>
        <span className="wb-od-meta">
          <UiIcon name="folder" size={12} /> {snap.root} · 规则 {snap.ruleCount} 条 · 有建议 {suggested.length} 篇
        </span>
        <div className="wb-od-actions">
          <button type="button" className="wb-od-btn" onClick={openRules} title="管理分流规则（标签 / 属性 / 文件名 / 路径）">
            <UiIcon name="settings" size={13} /> 分流规则
          </button>
          <button type="button" className="wb-od-btn" onClick={refresh} title="重新扫描收件箱">
            <UiIcon name="refresh-cw" size={13} /> 刷新
          </button>
        </div>
      </div>
      {open && (
        <>
          {snap.badRuleNames.length > 0 && (
            <div className="wb-od-warn" role="note">
              <UiIcon name="alert-triangle" size={13} />
              <span>规则「{snap.badRuleNames.join('、')}」作用域在收件箱内但未勾「含子文件夹」，对箱内文件永远判不了；去「分流规则」勾上再试。</span>
            </div>
          )}
          {snap.ruleCount === 0 && (
            <div className="wb-od-warn" role="note">
              <UiIcon name="alert-triangle" size={13} />
              <span>还没有启用的分流规则：点「分流规则」添加（如 标签/属性/路径 → 目标文件夹）。</span>
            </div>
          )}
          {snap.items.length === 0 ? (
            <div className="wb-od-empty">
              <UiIcon name="inbox" size={16} /> 收件箱里没有待分流的笔记（{snap.root}）
            </div>
          ) : (
            <>
              {suggested.length > 0 && (
                <div className="wb-od-bulkbar">
                  <label className="wb-od-check">
                    <input type="checkbox" checked={selWithSuggestion.length === suggested.length && suggested.length > 0} onChange={toggleAll} />
                    <span>全选有建议的（{suggested.length}）</span>
                  </label>
                  <button type="button" className="wb-od-btn wb-od-btn--primary" disabled={selWithSuggestion.length === 0 || busy} onClick={() => void runArchive()} title="按建议移动文件（可撤销）">
                    <UiIcon name="check" size={13} /> {busy ? '分流中…' : `执行分流（${selWithSuggestion.length}）`}
                  </button>
                </div>
              )}
              <ul className="wb-od-list">
                {suggested.map((i) => (
                  <li key={i.path} className="wb-od-row" data-selected={selected.has(i.path) ? 'true' : 'false'}>
                    <label className="wb-od-check">
                      <input type="checkbox" checked={selected.has(i.path)} onChange={() => toggleOne(i.path)} />
                    </label>
                    <button type="button" className="wb-od-file" onClick={() => openFile(i.path)} title={`打开 ${i.path}`}>
                      <span className="wb-od-file-name">{i.name}</span>
                      <span className="wb-od-file-path">{i.path}</span>
                    </button>
                    <span className="wb-od-target" title={`按规则「${i.suggestion!.ruleName}」移动到此`}>
                      <UiIcon name="chevron-right" size={12} />
                      <span>{i.suggestion!.to}</span>
                      <em>{i.suggestion!.ruleName}</em>
                    </span>
                  </li>
                ))}
                {rest.length > 0 && (
                  <li className="wb-od-rest">
                    <details>
                      <summary>未命中规则 · 留在收件箱（{rest.length}）</summary>
                      <ul className="wb-od-list">
                        {rest.slice(0, 30).map((i) => (
                          <li key={i.path} className="wb-od-row">
                            <span className="wb-od-check" />
                            <button type="button" className="wb-od-file" onClick={() => openFile(i.path)} title={`打开 ${i.path}`}>
                              <span className="wb-od-file-name">{i.name}</span>
                              <span className="wb-od-file-path">{i.path}</span>
                            </button>
                          </li>
                        ))}
                        {rest.length > 30 && <li className="wb-od-more">…等 {rest.length} 篇</li>}
                      </ul>
                    </details>
                  </li>
                )}
              </ul>
              <div className="wb-od-foot">
                <UiIcon name="undo-2" size={12} /> 执行后可在命令面板「撤销上次整理」回滚（走 01 审计记录）
              </div>
            </>
          )}
        </>
      )}
    </section>
  )
}