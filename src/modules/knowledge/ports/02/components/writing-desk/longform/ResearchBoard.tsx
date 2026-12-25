import React, { useMemo, useState } from 'react'
import { UiIcon } from '../../Icons'
import { fmtWordCount } from '../../../../../../../core/util/word-count'
import type { LoadedProject } from './types'

type BoardTab = 'chapters' | 'clues' | 'goals'

interface ResearchBoardProps {
  project: LoadedProject
  selectedIndex: number
  chapterBodies: Record<number, string>
  onOpenChapter: (idx: number, target: 'sheet' | 'write') => void
  onNewChapter: () => void
}

/**
 * 2026-12-25 · 长篇合集写作工作台（批次 C 第一批）：把「写作流程」旁边补一块
 * 面向研究专题的看板，先落三页：篇目看板 / 线索看板 / 任务与目标。
 * 数据全部从已有专题解析结果派生，不新增文件结构、不复制第二份数据源。
 */
export function ResearchBoard({
  project,
  selectedIndex,
  chapterBodies,
  onOpenChapter,
  onNewChapter,
}: ResearchBoardProps) {
  const [tab, setTab] = useState<BoardTab>('chapters')
  const chapters = project.chapters
  const targetWords = project.parsed.frontmatter.targetWords ?? 0
  const pct = targetWords > 0 ? Math.min(100, Math.round((project.totalWords / targetWords) * 100)) : 0

  const openQuestions = useMemo(
    () => chapters.filter((ch) => ch.question.trim()),
    [chapters],
  )
  const blockers = useMemo(
    () => chapters.filter((ch) => ch.blocker.trim()),
    [chapters],
  )
  const openIdeas = useMemo(
    () => project.ideas.filter((i) => !i.done),
    [project.ideas],
  )
  const nextSteps = useMemo(
    () => chapters.filter((ch) => ch.nextStep.trim()),
    [chapters],
  )
  const statusCounts = useMemo(() => {
    const m: Record<string, number> = { 待写: 0, 草稿: 0, 修订: 0, 定稿: 0 }
    for (const ch of chapters) m[ch.status] = (m[ch.status] ?? 0) + 1
    return m
  }, [chapters])

  const clueCount = openQuestions.length + blockers.length + openIdeas.length
  const bodyLen = (idx: number): number => (chapterBodies[idx] ?? '').trim().length

  return (
    <div className="wb-wd-rb" data-tab={tab}>
      <div className="wb-wd-rb-tabs" role="tablist" aria-label="专题工作台">
        <button type="button" role="tab" aria-selected={tab === 'chapters'} data-active={tab === 'chapters'} onClick={() => setTab('chapters')}>
          <UiIcon name="book-open" size={14} /><span>篇目看板</span>
          <span className="wb-num wb-wd-rb-tabcount">{chapters.length}</span>
        </button>
        <button type="button" role="tab" aria-selected={tab === 'clues'} data-active={tab === 'clues'} onClick={() => setTab('clues')}>
          <UiIcon name="help-circle" size={14} /><span>线索看板</span>
          {clueCount > 0 && <span className="wb-num wb-wd-rb-tabcount">{clueCount}</span>}
        </button>
        <button type="button" role="tab" aria-selected={tab === 'goals'} data-active={tab === 'goals'} onClick={() => setTab('goals')}>
          <UiIcon name="target" size={14} /><span>任务与目标</span>
        </button>
      </div>

      {tab === 'chapters' && (
        chapters.length === 0 ? (
          <div className="wb-wd-rb-empty">
            <div className="wb-wd-rb-empty-title">还没有篇目</div>
            <p>先建一个篇目，把要回答的问题写在工作单里，之后就能在这里看到每篇的进度与下一步。</p>
            <button type="button" className="wb-wd-btn wb-wd-btn--primary" onClick={onNewChapter}>
              <UiIcon name="plus" size={14} /><span>新建篇目</span>
            </button>
          </div>
        ) : (
          <div className="wb-wd-rb-grid">
            {chapters.map((ch) => {
              const body = bodyLen(ch.index)
              const refTotal = ch.plannedRefs.length
              const refLanded = ch.plannedRefs.filter((r) => body > 0 && (chapterBodies[ch.index] ?? '').includes(r.fileTarget || r.target)).length
              return (
                <article
                  key={ch.index}
                  className="wb-wd-rb-card"
                  data-status={ch.status}
                  data-selected={ch.index === selectedIndex ? 'true' : 'false'}
                >
                  <header className="wb-wd-rb-card-head">
                    <span className="wb-wd-rb-status" data-status={ch.status}>{ch.status}</span>
                    <span className="wb-wd-rb-words"><span className="wb-num">{fmtWordCount(ch.words)}</span> 字</span>
                  </header>
                  <button type="button" className="wb-wd-rb-title" onClick={() => onOpenChapter(ch.index, 'sheet')} title="打开篇目工作单">
                    {ch.displayTitle || ch.linkTarget || `第 ${ch.index + 1} 篇`}
                  </button>
                  {ch.purpose ? (
                    <p className="wb-wd-rb-purpose">{ch.purpose}</p>
                  ) : (
                    <p className="wb-wd-rb-purpose is-muted">还没写这一篇的目的</p>
                  )}
                  {ch.question && (
                    <div className="wb-wd-rb-line">
                      <UiIcon name="help-circle" size={13} /><span>{ch.question}</span>
                    </div>
                  )}
                  {refTotal > 0 && (
                    <div className="wb-wd-rb-meta">
                      <span>计划引用 <span className="wb-num">{refTotal}</span> 处</span>
                      {refLanded > 0 && <span> · 正文已落 <span className="wb-num">{refLanded}</span> 处</span>}
                    </div>
                  )}
                  <footer className="wb-wd-rb-card-foot">
                    <div className="wb-wd-rb-next" title={ch.nextStep || '还没有下一步'}>
                      <UiIcon name="target" size={13} />
                      <span>{ch.nextStep || '还没写下一步'}</span>
                    </div>
                    <button type="button" className="wb-wd-btn wb-wd-btn--primary wb-wd-rb-go" onClick={() => onOpenChapter(ch.index, 'write')}>
                      <span>{body > 0 ? '接着写' : '开始写'}</span><UiIcon name="arrow-up-right" size={13} />
                    </button>
                  </footer>
                </article>
              )
            })}
          </div>
        )
      )}

      {tab === 'clues' && (
        clueCount === 0 ? (
          <div className="wb-wd-rb-empty">
            <div className="wb-wd-rb-empty-title">还没有待兑现的线索</div>
            <p>给篇目写上「问题」或「卡点」，或在想法箱里记一条待整理想法，这里就会集中提醒。</p>
            <button type="button" className="wb-wd-btn" onClick={() => setTab('chapters')}>
              <UiIcon name="book-open" size={14} /><span>回篇目看板</span>
            </button>
          </div>
        ) : (
          <div className="wb-wd-rb-clues">
            <section className="wb-wd-rb-group">
              <h3><UiIcon name="help-circle" size={14} /><span>待写议题</span><span className="wb-num">{openQuestions.length}</span></h3>
              {openQuestions.length === 0 ? <p className="wb-wd-rb-group-empty">暂无</p> : openQuestions.map((ch) => (
                <button key={ch.index} type="button" className="wb-wd-rb-clue" onClick={() => onOpenChapter(ch.index, 'sheet')}>
                  <span className="wb-wd-rb-clue-main">{ch.question}</span>
                  <span className="wb-wd-rb-clue-src">{ch.displayTitle}</span>
                </button>
              ))}
            </section>
            <section className="wb-wd-rb-group">
              <h3><UiIcon name="alert-triangle" size={14} /><span>待解卡点</span><span className="wb-num">{blockers.length}</span></h3>
              {blockers.length === 0 ? <p className="wb-wd-rb-group-empty">暂无</p> : blockers.map((ch) => (
                <button key={ch.index} type="button" className="wb-wd-rb-clue" onClick={() => onOpenChapter(ch.index, 'sheet')}>
                  <span className="wb-wd-rb-clue-main">{ch.blocker}</span>
                  <span className="wb-wd-rb-clue-src">{ch.displayTitle}</span>
                </button>
              ))}
            </section>
            <section className="wb-wd-rb-group">
              <h3><UiIcon name="archive" size={14} /><span>待整理想法</span><span className="wb-num">{openIdeas.length}</span></h3>
              {openIdeas.length === 0 ? <p className="wb-wd-rb-group-empty">暂无</p> : openIdeas.map((idea) => (
                <div key={idea.lineIndex} className="wb-wd-rb-idea">
                  <span>{idea.text}</span>
                </div>
              ))}
            </section>
          </div>
        )
      )}

      {tab === 'goals' && (
        <div className="wb-wd-rb-goals">
          <section className="wb-wd-rb-goalcard">
            <div className="wb-wd-rb-goalhead">
              <span>专题字数进度</span>
              <span className="wb-num">{fmtWordCount(project.totalWords)}{targetWords > 0 ? ` / ${fmtWordCount(targetWords)} 字` : ' 字'}</span>
            </div>
            {targetWords > 0 ? (
              <div className="wb-wd-rb-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
                <div className="wb-wd-rb-bar-fill" style={{ width: `${pct}%` }} />
              </div>
            ) : null}
            <div className="wb-wd-rb-statusrow">
              {(['待写', '草稿', '修订', '定稿'] as const).map((s) => (
                <div key={s} className="wb-wd-rb-stat" data-status={s}>
                  <span className="wb-num">{statusCounts[s] ?? 0}</span><span>{s}</span>
                </div>
              ))}
            </div>
          </section>
          <section className="wb-wd-rb-goalcard">
            <div className="wb-wd-rb-goalhead">
              <span>下一步动作</span>
              <span className="wb-num">{nextSteps.length} 条</span>
            </div>
            {nextSteps.length === 0 ? (
              <p className="wb-wd-rb-group-empty">还没有下一步。打开任意篇目的工作单，写一条“接下来具体做什么”。</p>
            ) : (
              <ul className="wb-wd-rb-steps">
                {nextSteps.map((ch) => (
                  <li key={ch.index}>
                    <button type="button" className="wb-wd-rb-step" onClick={() => onOpenChapter(ch.index, 'write')}>
                      <span className="wb-wd-rb-step-title">{ch.displayTitle}</span>
                      <span className="wb-wd-rb-step-text">{ch.nextStep}</span>
                      <UiIcon name="arrow-up-right" size={13} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
    </div>
  )
}