import React, { useEffect, useMemo, useState } from 'react'
import { UiIcon } from '../../Icons'
import type { IdeaItem, ResolvedChapter, ResolvedSupport } from './types'
import {
  DELIVER_KIND_LABEL,
  WRITING_STAGES,
  blockDisplayTitle,
  makeBlockRef,
  makeDocRef,
  type BlockLite,
  type DeliverIssue,
  type DeliverReport,
  type MaterialView,
  type QuestionFilter,
  type QuestionRow,
  type ResolvedRef,
  type WritingStageId,
} from './stages-model'

// ───────────────────────── 五层阶段条 ─────────────────────────

export function WritingStageBar({
  stage,
  onChange,
  counts,
}: {
  stage: WritingStageId
  onChange: (next: WritingStageId) => void
  counts?: Partial<Record<WritingStageId, number>>
}) {
  return (
    <nav className="wb-wd-lf-stages" role="tablist" aria-label="写作阶段">
      {WRITING_STAGES.map((s) => {
        const n = counts?.[s.id] ?? 0
        return (
          <button
            key={s.id}
            type="button"
            role="tab"
            className="wb-wd-lf-stage-tab"
            aria-selected={stage === s.id}
            data-active={stage === s.id}
            onClick={() => onChange(s.id)}
          >
            <UiIcon name={s.icon} size={14} />
            <span>{s.label}</span>
            {n > 0 ? <span className="wb-num wb-wd-lf-stage-count" data-kind={s.id}>{n}</span> : null}
          </button>
        )
      })}
    </nav>
  )
}

// ───────────────────────── 素材层 ─────────────────────────

export interface MaterialStageProps {
  chapter?: ResolvedChapter
  view: MaterialView
  supportDocs: ResolvedSupport[]
  ideas: IdeaItem[]
  query: string
  onQueryChange: (v: string) => void
  busy: boolean
  onInsertRef(raw: string, mode: 'footnote' | 'embed' | 'cite'): void
  onAddPlanned(raw: string): void
  onRemovePlanned(raw: string): void
  onInsertSupport: (title: string) => void
  onSendIdea: (idea: IdeaItem) => void
  onGoStructure: () => void
}

export function MaterialStage({
  chapter,
  view,
  supportDocs,
  ideas,
  query,
  onQueryChange,
  busy,
  onInsertRef,
  onAddPlanned,
  onRemovePlanned,
  onInsertSupport,
  onSendIdea,
  onGoStructure,
}: MaterialStageProps) {
  const plannedRaws = useMemo(() => new Set(view.planned.map((r) => r.raw)), [view.planned])
  const undoneIdeas = useMemo(() => ideas.filter((i) => !i.done).slice(0, 6), [ideas])
  if (!chapter) {
    return (
      <div className="wb-wd-lf-stage">
        <div className="wb-wd-lf-stage-empty">
          <div className="wb-wd-lf-empty-title">还没有可配素材的章节</div>
          <button type="button" className="wb-wd-btn wb-wd-btn--primary" onClick={onGoStructure}>
            <UiIcon name="list" size={14} /><span>去结构建第一章</span>
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="wb-wd-lf-stage" data-layer="material">
      <div className="wb-wd-lf-stage-grid">
        <section className="wb-wd-lf-stage-card wb-wd-lf-stage-card--wide">
          <div className="wb-wd-lf-stage-head">
            <span className="wb-wd-lf-stage-title"><UiIcon name="bookmark" size={14} /> 本章计划引用</span>
            <span className="wb-wd-lf-pane-meta">
              计划 {view.counts.planned} · 已落地 {view.counts.landed} · 已失效 {view.counts.invalid}
            </span>
          </div>
          {view.planned.length === 0 ? (
            <div className="wb-wd-lf-stage-empty">
              <span>这一章还没有计划引用。从下面挑素材或支撑文档「加入计划」，也可以直接插入脚注 / 嵌入。</span>
            </div>
          ) : (
            <ul className="wb-wd-lf-ref-list">
              {view.planned.map((r) => (
                <RefRow key={r.raw} refItem={r} busy={busy} onInsertRef={onInsertRef} onRemovePlanned={onRemovePlanned} />
              ))}
            </ul>
          )}
        </section>

        <section className="wb-wd-lf-stage-card wb-wd-lf-stage-card--wide">
          <div className="wb-wd-lf-stage-head">
            <span className="wb-wd-lf-stage-title"><UiIcon name="search" size={14} /> 可补充素材</span>
            <span className="wb-wd-lf-pane-meta">{view.suggestionTotal} 块可选</span>
          </div>
          <div className="wb-wd-lf-stage-search">
            <UiIcon name="search" size={14} />
            <input
              value={query}
              onChange={(e) => onQueryChange(e.target.value)}
              placeholder="按标题 / 内容 / 标签找高亮块"
              aria-label="搜索可补充素材"
            />
            {query && (
              <button type="button" className="wb-wd-btn wb-wd-btn--icon" onClick={() => onQueryChange('')} aria-label="清空搜索">
                <UiIcon name="x" size={12} />
              </button>
            )}
          </div>
          {view.suggestions.length === 0 ? (
            <div className="wb-wd-lf-stage-empty">
              <span>{query ? '没有匹配的高亮块，换个关键词试试。' : '素材库暂时没有可用高亮块。'}</span>
            </div>
          ) : (
            <ul className="wb-wd-lf-ref-list">
              {view.suggestions.map((b) => {
                const raw = makeBlockRef(b)
                const already = plannedRaws.has(raw)
                return (
                  <li key={b.id} className="wb-wd-lf-ref-row" data-state="candidate">
                    <div className="wb-wd-lf-ref-main">
                      <div className="wb-wd-lf-ref-title">{blockDisplayTitle(b)}</div>
                      <div className="wb-wd-lf-ref-meta">
                        {b.theme ? <span>{b.theme}</span> : null}
                        {b.tags && b.tags.length > 0 ? <span>{(b.tags || []).slice(0, 3).map((t) => `#${String(t).replace(/^#/, '')}`).join(' ')}</span> : null}
                      </div>
                    </div>
                    <div className="wb-wd-lf-ref-actions">
                      <button type="button" className="wb-wd-btn wb-wd-btn--ghost" disabled={busy || already} onClick={() => onAddPlanned(raw)} title="加入这一章的计划引用（不写正文）">
                        <UiIcon name="plus" size={12} /><span>{already ? '已在计划' : '加入计划'}</span>
                      </button>
                      <button type="button" className="wb-wd-btn wb-wd-btn--ghost" disabled={busy} onClick={() => onInsertRef(raw, 'cite')} title="插入行内原文引用：编辑/阅读时由「更好的嵌入」直接显示源块原文（淡底色行内文字，不是卡片），原文后跟可点击角标，源稿只存链接">
                        <span>原文引用</span>
                      </button>
                      <button type="button" className="wb-wd-btn wb-wd-btn--ghost" disabled={busy} onClick={() => onInsertRef(raw, 'footnote')} title="写成可点击上标脚注 [^n] + 文末来源条目（旧文档沿用 [n]）；正文保持纯文字">
                        <span>脚注</span>
                      </button>
                      <button type="button" className="wb-wd-btn wb-wd-btn--ghost" disabled={busy} onClick={() => onInsertRef(raw, 'embed')} title="写成 ![[笔记#^块]]（源稿只存链接；「更好的嵌入」开启时同样按行内原文显示，不是块级卡片；不带角标）">
                        <span>原文嵌入</span>
                      </button>
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </section>

        <section className="wb-wd-lf-stage-card">
          <div className="wb-wd-lf-stage-head">
            <span className="wb-wd-lf-stage-title"><UiIcon name="folder-open" size={14} /> 支撑文档</span>
            <span className="wb-wd-lf-pane-meta">{supportDocs.length}</span>
          </div>
          {supportDocs.length === 0 ? (
            <div className="wb-wd-lf-stage-empty"><span>还没有支撑文档；在右侧「支撑文档」里从全库添加。</span></div>
          ) : (
            <ul className="wb-wd-lf-ref-list">
              {supportDocs.map((d) => {
                const raw = makeDocRef(d.title)
                const planned = plannedRaws.has(raw)
                return (
                  <li key={d.path || d.title} className="wb-wd-lf-ref-row" data-state="candidate">
                    <div className="wb-wd-lf-ref-main">
                      <div className="wb-wd-lf-ref-title">{d.title}</div>
                    </div>
                    <div className="wb-wd-lf-ref-actions">
                      <button type="button" className="wb-wd-btn wb-wd-btn--ghost" disabled={busy || planned || !raw} onClick={() => onAddPlanned(raw)}>
                        <UiIcon name="plus" size={12} /><span>{planned ? '已在计划' : '加入计划'}</span>
                      </button>
                      <button type="button" className="wb-wd-btn wb-wd-btn--ghost" disabled={busy} onClick={() => onInsertSupport(d.title)} title="引用到当前章「灵感与待写」">
                        <span>引用</span>
                      </button>
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </section>

        <section className="wb-wd-lf-stage-card">
          <div className="wb-wd-lf-stage-head">
            <span className="wb-wd-lf-stage-title"><UiIcon name="lightbulb" size={14} /> 想法</span>
            <span className="wb-wd-lf-pane-meta">未归位 {ideas.filter((i) => !i.done).length}</span>
          </div>
          {undoneIdeas.length === 0 ? (
            <div className="wb-wd-lf-stage-empty"><span>暂时没有未归位的想法，可在右侧「想法」里随手记。</span></div>
          ) : (
            <ul className="wb-wd-lf-ref-list">
              {undoneIdeas.map((idea) => (
                <li key={`${idea.lineIndex}-${idea.timeText}`} className="wb-wd-lf-ref-row" data-state="candidate">
                  <div className="wb-wd-lf-ref-main">
                    <div className="wb-wd-lf-ref-text">{idea.text}</div>
                  </div>
                  <div className="wb-wd-lf-ref-actions">
                    <button type="button" className="wb-wd-btn wb-wd-btn--ghost" disabled={busy} onClick={() => onSendIdea(idea)} title="把这个想法送进当前章正文光标处">
                      <UiIcon name="pen-line" size={12} /><span>送进正文</span>
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  )
}

const REF_STATE_LABEL: Record<string, string> = { planned: '计划引用', landed: '已落地', invalid: '已失效', candidate: '' }

function RefRow({
  refItem,
  busy,
  onInsertRef,
  onRemovePlanned,
}: {
  refItem: ResolvedRef
  busy: boolean
  onInsertRef: (raw: string, mode: 'footnote' | 'embed' | 'cite') => void
  onRemovePlanned: (raw: string) => void
}) {
  return (
    <li className="wb-wd-lf-ref-row" data-state={refItem.state}>
      <div className="wb-wd-lf-ref-main">
        <div className="wb-wd-lf-ref-title" title={refItem.raw}>{refItem.display || refItem.target}</div>
        <div className="wb-wd-lf-ref-meta">
          <span className="wb-wd-lf-ref-badge" data-state={refItem.state}>{REF_STATE_LABEL[refItem.state]}</span>
          <span>{refItem.kind === 'block' ? '高亮块' : '文档'}</span>
          {refItem.reason ? <span>{refItem.reason}</span> : null}
        </div>
      </div>
      <div className="wb-wd-lf-ref-actions">
        {refItem.kind === 'block' && refItem.state !== 'invalid' && (
          <>
            <button type="button" className="wb-wd-btn wb-wd-btn--ghost" disabled={busy} onClick={() => onInsertRef(refItem.raw, 'cite')} title="插入行内原文引用：编辑/阅读时直接显示源块原文，原文后跟角标">
              <span>原文</span>
            </button>
            <button type="button" className="wb-wd-btn wb-wd-btn--ghost" disabled={busy} onClick={() => onInsertRef(refItem.raw, 'footnote')} title="写成可点击上标脚注 [^n] + 文末来源条目（旧文档沿用 [n]）；阅读视图与导出成稿的来源条目会带原文摘录">
              <span>脚注</span>
            </button>
          </>
        )}
        {refItem.state !== 'invalid' && (
          <button type="button" className="wb-wd-btn wb-wd-btn--ghost" disabled={busy} onClick={() => onInsertRef(refItem.raw, 'embed')} title="写成 ![[笔记#^块]]：源稿只存链接；「更好的嵌入」开启时按行内原文显示，不是块级卡片；不带角标">
            <span>嵌入</span>
          </button>
        )}
        <button type="button" className="wb-wd-btn wb-wd-btn--icon" disabled={busy} onClick={() => onRemovePlanned(refItem.raw)} title="从计划引用移除" aria-label="从计划引用移除">
          <UiIcon name="x" size={12} />
        </button>
      </div>
    </li>
  )
}

// ───────────────────────── 问题层 ─────────────────────────

const QUESTION_FILTERS: Array<{ id: QuestionFilter; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'open', label: '未解决' },
  { id: 'answered', label: '已有答案' },
  { id: 'dead', label: '死胡同' },
]

const QUESTION_STATE_LABEL: Record<string, string> = { open: '未解决', answered: '已有答案', dead: '死胡同' }

export interface QuestionStageProps {
  chapter?: ResolvedChapter
  chapterTitle: string
  chapterQuestion: string
  rows: QuestionRow[]
  filtered: QuestionRow[]
  chapterQuestions: QuestionRow[]
  filter: QuestionFilter
  onFilterChange: (f: QuestionFilter) => void
  query: string
  onQueryChange: (v: string) => void
  candidateBlocks: BlockLite[]
  busy: boolean
  onMarkQuestion: (blockId: string) => void
  onSendBest: (row: QuestionRow) => void
  onGoWrite: () => void
  onEditInSheet: () => void
}

export function QuestionStage({
  chapter,
  chapterTitle,
  chapterQuestion,
  rows,
  filtered,
  chapterQuestions,
  filter,
  onFilterChange,
  query,
  onQueryChange,
  candidateBlocks,
  busy,
  onMarkQuestion,
  onSendBest,
  onGoWrite,
  onEditInSheet,
}: QuestionStageProps) {
  const [markQuery, setMarkQuery] = useState('')
  const candidates = useMemo(() => {
    const q = markQuery.trim().toLowerCase()
    const list = candidateBlocks.filter((b) => {
      if (!b?.id || b.isQuestion) return false
      if (!q) return true
      return `${b.title ?? ''} ${b.content ?? ''} ${(b.tags ?? []).join(' ')}`.toLowerCase().includes(q)
    })
    return list.slice(0, 8)
  }, [candidateBlocks, markQuery])

  const counts = useMemo(() => ({
    open: rows.filter((r) => r.state === 'open').length,
    answered: rows.filter((r) => r.state === 'answered').length,
    dead: rows.filter((r) => r.state === 'dead').length,
  }), [rows])

  return (
    <div className="wb-wd-lf-stage" data-layer="question">
      <div className="wb-wd-lf-stage-grid">
        <section className="wb-wd-lf-stage-card wb-wd-lf-stage-card--wide">
          <div className="wb-wd-lf-stage-head">
            <span className="wb-wd-lf-stage-title"><UiIcon name="target" size={14} /> 本章问题</span>
            <span className="wb-wd-lf-pane-meta">{chapterTitle || '还没选章节'}</span>
            <button type="button" className="wb-wd-btn wb-wd-btn--ghost" onClick={onEditInSheet} title="在工作单里填写或修改本章问题">
              <UiIcon name="pencil" size={12} /><span>填写</span>
            </button>
            <button type="button" className="wb-wd-btn wb-wd-btn--primary" onClick={onGoWrite} disabled={!chapter}>
              <UiIcon name="pen-line" size={14} /><span>去写作</span>
            </button>
          </div>
          {!chapter ? (
            <div className="wb-wd-lf-stage-empty"><span>先在「结构」里选一章。</span></div>
          ) : !chapterQuestion ? (
            <div className="wb-wd-lf-stage-empty">
              <span>这一章还没有写「本章问题」。点「填写」在工作单里写一句，或引用某个问题块。</span>
            </div>
          ) : (
            <>
              <div className="wb-wd-lf-q-chapter-text">{chapterQuestion}</div>
              {chapterQuestions.length > 0 && (
                <ul className="wb-wd-lf-ref-list">
                  {chapterQuestions.map((r) => (
                    <li key={r.id} className="wb-wd-lf-ref-row" data-state="candidate">
                      <div className="wb-wd-lf-ref-main">
                        <div className="wb-wd-lf-ref-title">{r.title}</div>
                        <div className="wb-wd-lf-ref-meta">
                          <span className="wb-wd-lf-ref-badge" data-state={r.state === 'open' ? 'planned' : r.state === 'dead' ? 'invalid' : 'landed'}>
                            {QUESTION_STATE_LABEL[r.state]}
                          </span>
                          <span>{r.answers.length} 个答案</span>
                          {r.best ? <span>最佳：{r.best.text}</span> : null}
                        </div>
                      </div>
                      <div className="wb-wd-lf-ref-actions">
                        <button type="button" className="wb-wd-btn wb-wd-btn--ghost" disabled={busy || !r.best} onClick={() => onSendBest(r)} title={r.best ? '把最佳答案写成脚注 / 嵌入引用' : '还没有标最佳答案'}>
                          <span>最佳答案进正文</span>
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </section>

        <section className="wb-wd-lf-stage-card wb-wd-lf-stage-card--wide">
          <div className="wb-wd-lf-stage-head">
            <span className="wb-wd-lf-stage-title"><UiIcon name="help-circle" size={14} /> 问题清单</span>
            <span className="wb-wd-lf-pane-meta">未解决 {counts.open} · 已答 {counts.answered} · 死胡同 {counts.dead}</span>
          </div>
          <div className="wb-wd-lf-q-tools">
            <div className="wb-wd-lf-q-filters" role="group" aria-label="按状态筛选问题">
              {QUESTION_FILTERS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  className="wb-wd-btn wb-wd-btn--ghost"
                  data-active={filter === f.id}
                  aria-pressed={filter === f.id}
                  onClick={() => onFilterChange(f.id)}
                >{f.label}</button>
              ))}
            </div>
            <div className="wb-wd-lf-stage-search">
              <UiIcon name="search" size={14} />
              <input
                value={query}
                onChange={(e) => onQueryChange(e.target.value)}
                placeholder="搜问题或答案"
                aria-label="搜索问题"
              />
            </div>
          </div>
          {rows.length === 0 ? (
            <div className="wb-wd-lf-stage-empty">
              <span>库里还没有问题块。在下方把现有高亮块「记为问题」，或在大河田野 / 问题里新建。</span>
            </div>
          ) : filtered.length === 0 ? (
            <div className="wb-wd-lf-stage-empty"><span>这个筛选下没有问题。</span></div>
          ) : (
            <ul className="wb-wd-lf-ref-list">
              {filtered.slice(0, 30).map((r) => (
                <li key={r.id} className="wb-wd-lf-ref-row" data-state={r.state === 'open' ? 'planned' : r.state === 'dead' ? 'invalid' : 'landed'}>
                  <div className="wb-wd-lf-ref-main">
                    <div className="wb-wd-lf-ref-title">{r.title}</div>
                    <div className="wb-wd-lf-ref-meta">
                      <span className="wb-wd-lf-ref-badge" data-state={r.state === 'open' ? 'planned' : r.state === 'dead' ? 'invalid' : 'landed'}>
                        {QUESTION_STATE_LABEL[r.state]}
                      </span>
                      <span>{r.answers.length} 个答案</span>
                      {r.best ? <span>最佳：{r.best.text}</span> : <span>还没有最佳答案</span>}
                    </div>
                  </div>
                  <div className="wb-wd-lf-ref-actions">
                    <button type="button" className="wb-wd-btn wb-wd-btn--ghost" disabled={busy || !r.best} onClick={() => onSendBest(r)} title={r.best ? '把最佳答案写成脚注 / 嵌入引用' : '先在答案里标一个最佳'}>
                      <UiIcon name="pen-line" size={12} /><span>送进正文</span>
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="wb-wd-lf-stage-card wb-wd-lf-stage-card--wide">
          <div className="wb-wd-lf-stage-head">
            <span className="wb-wd-lf-stage-title"><UiIcon name="plus" size={14} /> 把高亮块记成问题</span>
            <span className="wb-wd-lf-pane-meta">只写问答动态字段，不碰正文</span>
          </div>
          <div className="wb-wd-lf-stage-search">
            <UiIcon name="search" size={14} />
            <input
              value={markQuery}
              onChange={(e) => setMarkQuery(e.target.value)}
              placeholder="搜高亮块标题 / 内容 / 标签"
              aria-label="搜索要记成问题的高亮块"
            />
          </div>
          {candidates.length === 0 ? (
            <div className="wb-wd-lf-stage-empty"><span>{markQuery ? '没有匹配的高亮块。' : '没有可转成问题的高亮块。'}</span></div>
          ) : (
            <ul className="wb-wd-lf-ref-list">
              {candidates.map((b) => (
                <li key={b.id} className="wb-wd-lf-ref-row" data-state="candidate">
                  <div className="wb-wd-lf-ref-main">
                    <div className="wb-wd-lf-ref-title">{blockDisplayTitle(b)}</div>
                    <div className="wb-wd-lf-ref-meta">
                      {b.theme ? <span>{b.theme}</span> : null}
                      {b.tags && b.tags.length > 0 ? <span>{(b.tags || []).slice(0, 3).map((t) => `#${String(t).replace(/^#/, '')}`).join(' ')}</span> : null}
                    </div>
                  </div>
                  <div className="wb-wd-lf-ref-actions">
                    <button type="button" className="wb-wd-btn wb-wd-btn--ghost" disabled={busy} onClick={() => onMarkQuestion(b.id)}>
                      <UiIcon name="help-circle" size={12} /><span>记为问题</span>
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  )
}

// ───────────────────────── 修订与交付层 ─────────────────────────

export interface HistoryVersionLite {
  ref: string
  timestamp: string
  message?: string
  words: number
  hasContent: boolean
  versionNo?: number
}

export interface DeliverStageProps {
  report: DeliverReport
  chapter?: ResolvedChapter
  chapterTitle: string
  branchLabel: string
  historyAvailable: boolean
  versions: HistoryVersionLite[]
  historyLoading: boolean
  milestoneLabel: string
  onMilestoneLabel: (v: string) => void
  onMilestone: () => void
  onOpenHistory: () => void
  onRefreshHistory: () => void
  onLocateIssue: (issue: DeliverIssue) => void
  onManageBranches: () => void
  onOpenTimeline: () => void
  onOpenExport: () => void
  onSealProject: () => void
  sealing?: boolean
  busy: boolean
}

export function DeliverStage({
  report,
  chapter,
  chapterTitle,
  branchLabel,
  historyAvailable,
  versions,
  historyLoading,
  milestoneLabel,
  onMilestoneLabel,
  onMilestone,
  onOpenHistory,
  onRefreshHistory,
  onLocateIssue,
  onManageBranches,
  onOpenTimeline,
  onOpenExport,
  onSealProject,
  sealing,
  busy,
}: DeliverStageProps) {
  const s = report.summary
  const [labelDraft, setLabelDraft] = useState(milestoneLabel)
  useEffect(() => { setLabelDraft(milestoneLabel) }, [milestoneLabel])

  return (
    <div className="wb-wd-lf-stage" data-layer="deliver">
      <div className="wb-wd-lf-stage-grid">
        <section className="wb-wd-lf-stage-card wb-wd-lf-stage-card--wide">
          <div className="wb-wd-lf-stage-head">
            <span className="wb-wd-lf-stage-title"><UiIcon name="shield" size={14} /> 交付体检</span>
            <span className="wb-wd-lf-pane-meta">
              {s.chapters} 章 · 定稿 {s.finished} · {s.words} 字 · 问题 {report.issues.length}
            </span>
            <div className="wb-wd-lf-stage-actions">
              <button type="button" className="wb-wd-btn wb-wd-btn--ghost" onClick={onOpenTimeline} title="按作品聚合各章版本与里程碑，支持两点对比与恢复">
                <UiIcon name="history" size={13} /><span>修订时间线</span>
              </button>
              <button type="button" className="wb-wd-btn wb-wd-btn--ghost" onClick={onOpenExport} title="把所选章节编译导出到 _成稿/，不覆盖源稿">
                <UiIcon name="download" size={13} /><span>导出成稿</span>
              </button>
              <button type="button" className="wb-wd-btn wb-wd-btn--ghost" onClick={onSealProject} disabled={busy || sealing} title="给全部有正文的章节记「定稿封存」里程碑，并把作品状态标为「完成」">
                <UiIcon name="check-circle-2" size={13} /><span>{sealing ? '封存中…' : '定稿封存'}</span>
              </button>
            </div>
          </div>
          <div className="wb-wd-lf-deliver-metrics">
            <div className="wb-wd-lf-deliver-metric" data-tone={s.planned === 0 ? 'ok' : 'warn'}>
              <span className="wb-wd-lf-deliver-num">{s.planned}</span><span>待落地引用</span>
            </div>
            <div className="wb-wd-lf-deliver-metric" data-tone={s.brokenLinks === 0 ? 'ok' : 'warn'}>
              <span className="wb-wd-lf-deliver-num">{s.brokenLinks}</span><span>断链 / 断嵌入</span>
            </div>
            <div className="wb-wd-lf-deliver-metric" data-tone={s.emptyChapters === 0 ? 'ok' : 'warn'}>
              <span className="wb-wd-lf-deliver-num">{s.emptyChapters}</span><span>空章</span>
            </div>
            <div className="wb-wd-lf-deliver-metric" data-tone={s.invalidRefs === 0 ? 'ok' : 'warn'}>
              <span className="wb-wd-lf-deliver-num">{s.invalidRefs}</span><span>失效引用</span>
            </div>
          </div>
          {report.issues.length === 0 ? (
            <div className="wb-wd-lf-stage-empty wb-wd-lf-stage-empty--ok">
              <UiIcon name="check-circle-2" size={16} />
              <span>体检通过：没有空章、断链、失效引用或待落地引用。</span>
            </div>
          ) : (
            <ul className="wb-wd-lf-ref-list">
              {report.issues.map((issue, i) => (
                <li key={`${issue.kind}-${issue.chapterIndex}-${i}`} className="wb-wd-lf-ref-row" data-state={issue.kind === 'empty-chapter' || issue.kind === 'unlanded-ref' ? 'planned' : 'invalid'}>
                  <div className="wb-wd-lf-ref-main">
                    <div className="wb-wd-lf-ref-title">
                      <span className="wb-wd-lf-ref-badge" data-state={issue.kind === 'empty-chapter' || issue.kind === 'unlanded-ref' ? 'planned' : 'invalid'}>
                        {DELIVER_KIND_LABEL[issue.kind]}
                      </span>
                      {issue.chapterTitle}
                    </div>
                    <div className="wb-wd-lf-ref-meta"><span>{issue.detail}</span></div>
                  </div>
                  <div className="wb-wd-lf-ref-actions">
                    <button type="button" className="wb-wd-btn wb-wd-btn--ghost" onClick={() => onLocateIssue(issue)}>
                      <UiIcon name="arrow-up-right" size={12} /><span>定位</span>
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="wb-wd-lf-stage-card">
          <div className="wb-wd-lf-stage-head">
            <span className="wb-wd-lf-stage-title"><UiIcon name="history" size={14} /> 当前章节版本</span>
            <span className="wb-wd-lf-pane-meta">{chapterTitle || '还没选章节'}</span>
            <button type="button" className="wb-wd-btn wb-wd-btn--icon" onClick={onRefreshHistory} disabled={!chapter || historyLoading} title="刷新版本列表" aria-label="刷新版本列表">
              <UiIcon name="refresh-cw" size={14} />
            </button>
          </div>
          <div className="wb-wd-lf-milestone">
            <input
              value={labelDraft}
              onChange={(e) => setLabelDraft(e.target.value)}
              placeholder="里程碑标签，如：初稿完成"
              aria-label="里程碑标签"
              disabled={!chapter || !historyAvailable || busy}
              onKeyDown={(e) => { if (e.key === 'Enter' && !(e.nativeEvent as any).isComposing) { e.preventDefault(); onMilestoneLabel(labelDraft); onMilestone() } }}
            />
            <button
              type="button"
              className="wb-wd-btn wb-wd-btn--primary"
              disabled={!chapter || !historyAvailable || busy}
              onClick={() => { onMilestoneLabel(labelDraft); onMilestone() }}
              title="把当前内容固化为一版并打上标签"
            >
              <UiIcon name="pin" size={14} /><span>记里程碑</span>
            </button>
            <button
              type="button"
              className="wb-wd-btn wb-wd-btn--ghost"
              disabled={!chapter || !historyAvailable}
              onClick={onOpenHistory}
              title="打开完整版本历史（对比 / 恢复）"
            >
              <UiIcon name="clock" size={14} /><span>完整历史</span>
            </button>
          </div>
          {!historyAvailable ? (
            <div className="wb-wd-lf-stage-empty"><span>版本历史后端尚未就绪（变动追踪模块未加载），稍后再试。</span></div>
          ) : !chapter ? (
            <div className="wb-wd-lf-stage-empty"><span>先在「结构」里选一章。</span></div>
          ) : historyLoading ? (
            <div className="wb-wd-lf-stage-empty"><span>正在读取版本…</span></div>
          ) : versions.length === 0 ? (
            <div className="wb-wd-lf-stage-empty"><span>这一章还没有版本记录。点「记里程碑」留第一版。</span></div>
          ) : (
            <ul className="wb-wd-lf-ref-list">
              {versions.slice(0, 8).map((v) => (
                <li key={v.ref} className="wb-wd-lf-ref-row" data-state="candidate">
                  <div className="wb-wd-lf-ref-main">
                    <div className="wb-wd-lf-ref-title">{v.message ? v.message : '自动版本'}</div>
                    <div className="wb-wd-lf-ref-meta">
                      <span>{v.timestamp.slice(0, 16).replace('T', ' ')}</span>
                      <span>{v.words} 字</span>
                      {v.versionNo ? <span>#{v.versionNo}</span> : null}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="wb-wd-lf-stage-card">
          <div className="wb-wd-lf-stage-head">
            <span className="wb-wd-lf-stage-title"><UiIcon name="layers" size={14} /> 稿件分支</span>
          </div>
          <div className="wb-wd-lf-branch-summary">
            <span>当前：<strong>{branchLabel}</strong></span>
            <button type="button" className="wb-wd-btn wb-wd-btn--ghost" onClick={onManageBranches}>
              <UiIcon name="layers" size={14} /><span>分支管理</span>
            </button>
          </div>
          <div className="wb-wd-lf-stage-empty">
            <span>另写一版、标记废案、回到正稿都在分支管理里；正稿始终安全。</span>
          </div>
        </section>
      </div>
    </div>
  )
}