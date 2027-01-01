import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { App } from 'obsidian'
import { UiIcon } from '../../Icons'
import { scanClassificationReference } from './classification-scan'
import type { ClassificationCorrection, ClassificationFolderNode, ClassificationReference } from './classification'
import type { OrganizeDeskConfig } from './organize-config'

interface ClassificationPanelProps {
  app: App
  config: OrganizeDeskConfig
  onOpenNote?: (path: string, line?: number) => void
  /** 从 D→A 落位页「看分类树」跳转时定位到的相对路径（A 根下） */
  focusRel?: string
  focusSeq?: number
}

function countFiles(node: ClassificationFolderNode): number {
  let n = node.files.length
  for (const c of node.children) n += countFiles(c)
  return n
}

interface CorrectionGroup {
  title: string
  items: ClassificationCorrection[]
}

function groupCorrections(list: ClassificationCorrection[]): CorrectionGroup[] {
  const map = new Map<string, CorrectionGroup>()
  for (const c of list) {
    const title = c.section || '未分节'
    let g = map.get(title)
    if (!g) {
      g = { title, items: [] }
      map.set(title, g)
    }
    g.items.push(c)
  }
  return Array.from(map.values())
}

/**
 * 整理台 · 分类参考：只读查看 A 区长期分类结构、编号冲突与修正记录。
 * 不写任何文件；分类树只做浏览与定位。
 */
export function ClassificationPanel({ app, config, onOpenNote, focusRel, focusSeq }: ClassificationPanelProps) {
  const [ref, setRef] = useState<ClassificationReference | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set())
  const [focusFlash, setFocusFlash] = useState('')
  const mounted = useRef(true)
  const loadedRoot = useRef('')
  const loadingRef = useRef(false)
  const treeRef = useRef<HTMLDivElement>(null)

  const load = useCallback(async () => {
    if (loadingRef.current) return
    loadingRef.current = true
    setLoading(true)
    setError('')
    try {
      const r = await scanClassificationReference(app, config)
      if (!mounted.current) return
      const sameRoot = loadedRoot.current === r.root
      loadedRoot.current = r.root
      setRef(r)
      setExpanded((prev) => {
        if (sameRoot && prev.size > 0) {
          const valid = new Set([...prev].filter((rel) => rel === '' || r.folderPaths.includes(rel)))
          if (valid.size > 0) return valid
        }
        // 默认展开 A 根下的第一层分类，更深层由用户点开
        return new Set(r.tree.children.map((c) => c.relPath))
      })
    } catch (err) {
      if (mounted.current) setError(err instanceof Error ? err.message : String(err))
    } finally {
      loadingRef.current = false
      if (mounted.current) setLoading(false)
    }
  }, [app, config])

  useEffect(() => {
    mounted.current = true
    void load()
    return () => { mounted.current = false }
  }, [load])

  // 从 D→A 落位页跳转：清空筛选、展开祖先路径、滚动定位并短暂高亮
  useEffect(() => {
    if (!focusRel || !ref) return
    const clean = focusRel.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
    if (!clean || !ref.folderPaths.includes(clean)) return
    setQuery('')
    const parts = clean.split('/')
    const toOpen = new Set<string>()
    for (let i = 1; i <= parts.length; i++) toOpen.add(parts.slice(0, i).join('/'))
    setExpanded((prev) => {
      const next = new Set(prev)
      let changed = false
      for (const p of toOpen) {
        if (!next.has(p)) { next.add(p); changed = true }
      }
      return changed ? next : prev
    })
    setFocusFlash(clean)
    const timer = window.setTimeout(() => setFocusFlash(''), 2600)
    return () => window.clearTimeout(timer)
  }, [focusRel, focusSeq, ref])

  useEffect(() => {
    if (!focusFlash) return
    const timer = window.setTimeout(() => {
      const rows = treeRef.current?.querySelectorAll<HTMLElement>('.wb-od-cls-row')
      if (!rows) return
      for (const row of rows) {
        if (row.dataset.clsRel === focusFlash) {
          try { row.scrollIntoView({ block: 'center' }) } catch { /* 非浏览器环境忽略 */ }
          break
        }
      }
    }, 80)
    return () => window.clearTimeout(timer)
  }, [focusFlash, expanded, focusSeq])

  const expandAll = useCallback(() => {
    if (!ref) return
    setExpanded(new Set(ref.folderPaths))
  }, [ref])

  const collapseAll = useCallback(() => {
    setExpanded(new Set())
  }, [])

  const q = query.trim().toLowerCase()

  const nodeMatches = useCallback((node: ClassificationFolderNode): boolean => {
    if (!q) return true
    if (node.name.toLowerCase().includes(q) || node.relPath.toLowerCase().includes(q) || (node.number || '').includes(q)) return true
    if (node.files.some((f) => f.toLowerCase().includes(q))) return true
    return node.children.some((c) => nodeMatches(c))
  }, [q])

  const toggle = useCallback((rel: string) => {
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(rel)) next.delete(rel)
      else next.add(rel)
      return next
    })
  }, [])

  const renderNode = useCallback((node: ClassificationFolderNode, depth: number): React.ReactNode => {
    if (!nodeMatches(node)) return null
    const hasKids = node.children.length > 0 || node.files.length > 0
    const open = !!q || expanded.has(node.relPath)
    const visibleFiles = q
      ? node.files.filter((f) => f.toLowerCase().includes(q) || node.name.toLowerCase().includes(q) || (node.number || '').includes(q))
      : node.files
    const visibleChildren = node.children.filter((c) => nodeMatches(c))
    return (
      <div key={`folder:${node.relPath}`} className="wb-od-cls-branch" data-depth={Math.min(3, depth)}>
        <button
          type="button"
          className="wb-od-cls-row"
          data-open={open ? '1' : '0'}
          data-depth={Math.min(3, depth)}
          data-cls-rel={node.relPath}
          data-focus={focusFlash === node.relPath ? '1' : '0'}
          onClick={() => hasKids && toggle(node.relPath)}
          aria-expanded={hasKids ? open : undefined}
          title={node.relPath}
        >
          <span className="wb-od-cls-toggle" aria-hidden="true">
            {hasKids ? <UiIcon name={open ? 'chevron-down' : 'chevron-right'} size={13} /> : <span className="wb-od-cls-dot" />}
          </span>
          {node.number && <span className="wb-od-cls-num">#{node.number}</span>}
          <span className="wb-od-cls-name">{node.name}</span>
          <span className="wb-od-cls-meta">{countFiles(node)} 篇</span>
        </button>
        {open && (visibleChildren.length > 0 || visibleFiles.length > 0) && (
          <div className="wb-od-cls-children">
            {visibleChildren.map((c) => renderNode(c, depth + 1))}
            {visibleFiles.length > 0 && (
              <div className="wb-od-cls-files">
                {visibleFiles.slice(0, 120).map((f) => (
                  <button
                    key={f}
                    type="button"
                    className="wb-od-cls-file"
                    title={f}
                    onClick={() => onOpenNote?.(`${ref?.root}/${f}`, 1)}
                  >
                    <UiIcon name="file-text" size={13} />
                    <span>{f.split('/').pop()}</span>
                  </button>
                ))}
                {visibleFiles.length > 120 && (
                  <div className="wb-od-cls-hint">该分类直属文件较多，仅显示前 120 篇。</div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    )
  }, [expanded, focusFlash, nodeMatches, onOpenNote, q, ref?.root, toggle])

  const rootChildren = useMemo(
    () => (ref ? ref.tree.children.filter((c) => nodeMatches(c)) : []),
    [nodeMatches, ref],
  )

  const correctionGroups = useMemo(() => groupCorrections(ref?.corrections || []), [ref?.corrections])
  const checkedCorrections = useMemo(
    () => (ref?.corrections || []).filter((c) => c.applied !== undefined),
    [ref?.corrections],
  )
  const appliedCount = useMemo(
    () => checkedCorrections.filter((c) => c.applied === true).length,
    [checkedCorrections],
  )

  return (
    <div className="wb-od-desk" data-surface="main">
      <div className="wb-od-bar">
        <div className="wb-od-bar-status">
          {loading ? (
            <span><UiIcon name="refresh-cw" size={14} className="wb-wd-org-spin" /><span>正在扫描 A 区分类…</span></span>
          ) : ref ? (
            <span><UiIcon name="folder" size={14} /><span>{ref.root} · {ref.folderCount} 个分类 · {ref.fileCount} 篇笔记</span></span>
          ) : (
            <span>尚未读取分类参考</span>
          )}
        </div>
        <div className="wb-od-bar-actions">
          <button type="button" className="wb-wd-btn" onClick={() => void load()} disabled={loading}>
            <UiIcon name="refresh-cw" size={14} className={loading ? 'wb-wd-org-spin' : undefined} />
            <span>{loading ? '扫描中…' : '重新扫描'}</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="wb-wd-org-error">
          <UiIcon name="alert-triangle" size={14} />
          <span>读取分类参考失败：{error}</span>
        </div>
      )}

      {ref && !loading && ref.folderCount === 0 && ref.fileCount === 0 && (
        <div className="wb-od-card wb-od-panel-empty">
          <UiIcon name="folder" size={20} />
          <div className="wb-od-panel-empty-title">没有找到 {ref.root} 文件夹</div>
          <div className="wb-od-panel-empty-desc">先在仓库根目录建立 {ref.root} 及其分类文件夹，或到「规则」里调整 A 区根目录，再回来重新扫描。</div>
        </div>
      )}

      {ref && (ref.folderCount > 0 || ref.fileCount > 0) && (
        <>
          <div className="wb-od-card">
            <div className="wb-od-card-head">
              <div className="wb-od-card-title">
                <UiIcon name="layers" size={14} />
                <span>长期分类树</span>
                <span className="wb-od-card-count">{ref.folderCount + 1} 个节点</span>
              </div>
              <div className="wb-od-card-tools">
                <button
                  type="button"
                  className="wb-wd-iconbtn"
                  onClick={expandAll}
                  disabled={loading}
                  title="展开全部分类"
                  aria-label="展开全部分类"
                >
                  <UiIcon name="chevron-down" size={14} />
                </button>
                <button
                  type="button"
                  className="wb-wd-iconbtn"
                  onClick={collapseAll}
                  disabled={loading}
                  title="折叠全部分类（保留顶层分类）"
                  aria-label="折叠全部分类"
                >
                  <UiIcon name="chevron-up" size={14} />
                </button>
                <div className="wb-od-search">
                  <UiIcon name="search" size={13} />
                  <input
                    type="search"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="筛选分类或笔记…"
                    aria-label="筛选分类或笔记"
                  />
                </div>
              </div>
            </div>
            {rootChildren.length === 0 ? (
              <div className="wb-od-cls-hint">{q ? `没有匹配「${query.trim()}」的分类或笔记。` : 'A 区暂时没有子分类。'}</div>
            ) : (
              <div ref={treeRef} className="wb-od-cls-tree" role="tree" aria-label="A 区长期分类树">
                {rootChildren.map((c) => renderNode(c, 1))}
              </div>
            )}
          </div>

          <div className="wb-od-card">
            <div className="wb-od-card-head">
              <div className="wb-od-card-title">
                <UiIcon name="alert-triangle" size={14} />
                <span>编号检查</span>
                <span className="wb-od-card-count">{ref.issues.length} 个问题</span>
              </div>
            </div>
            {ref.issues.length === 0 ? (
              <div className="wb-od-okline">
                <UiIcon name="check-circle-2" size={14} />
                <span>未发现同号冲突或编号漂移。</span>
              </div>
            ) : (
              <div className="wb-od-cls-issues">
                {ref.issues.map((it, idx) => (
                  <div key={`${it.kind}:${it.parentRel}:${it.number}:${idx}`} className="wb-od-cls-issue" data-kind={it.kind}>
                    <span className="wb-od-tag" data-tone={it.kind === 'duplicate-number' ? 'warn' : 'info'}>
                      {it.kind === 'duplicate-number' ? '同号冲突' : '编号漂移'}
                    </span>
                    <span className="wb-od-cls-issue-text">{it.message}</span>
                  </div>
                ))}
              </div>
            )}
            {ref.corrections.length > 0 && (
              <details className="wb-od-cls-fold">
                <summary>
                  <span>编号修正记录</span>
                  <span className="wb-od-card-count">
                    {ref.corrections.length} 条
                    {checkedCorrections.length > 0 ? ` · 已核对 ${appliedCount}/${checkedCorrections.length}` : ''}
                  </span>
                </summary>
                <div className="wb-od-cls-corrections">
                  {correctionGroups.map((g) => (
                    <div key={g.title} className="wb-od-cls-corrgroup">
                      <div className="wb-od-subhead">{g.title}（{g.items.length}）</div>
                      {g.items.map((c, idx) => (
                        <div key={`${c.raw}:${idx}`} className="wb-od-cls-correction">
                          {c.from && c.to ? (
                            <span className="wb-od-cls-corrline">
                              <span><code>{c.from}</code> → <code>{c.to}</code>{c.note ? `（${c.note}）` : ''}</span>
                              {c.applied !== undefined && (
                                <span className="wb-od-tag" data-tone={c.applied ? 'ok' : 'muted'}>
                                  {c.applied ? '已应用' : '未找到'}
                                </span>
                              )}
                            </span>
                          ) : (
                            <span>{c.raw}</span>
                          )}
                        </div>
                      ))}
                    </div>
                  ))}
                </div>
              </details>
            )}
          </div>
        </>
      )}
    </div>
  )
}
