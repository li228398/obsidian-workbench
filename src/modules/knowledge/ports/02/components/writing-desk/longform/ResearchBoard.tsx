import React, { useMemo, useState } from 'react'
import { UiIcon } from '../../Icons'
import { fmtWordCount } from '../../../../../../../core/util/word-count'
import type { LoadedProject } from './types'
import { bodyLinksToTarget, buildChapterDeps, collectEvidence, countChapterStatuses, evidenceMapStats, evidenceRelationChips } from './research-board-model'

type BoardTab = 'chapters' | 'clues' | 'evidence' | 'timeline' | 'goals' | 'history'

interface ResearchBoardProps {
  project: LoadedProject
  selectedIndex: number
  chapterBodies: Record<number, string>
  onOpenChapter: (idx: number, target: 'sheet' | 'write') => void
  onNewChapter: () => void
  onOpenFile: (path: string) => void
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
  onOpenFile,
}: ResearchBoardProps) {
  const [tab, setTab] = useState<BoardTab>('chapters')
  const [timelineMode, setTimelineMode] = useState<'deps' | 'time'>('deps')
  // 2026-12-27（概念关系图精简）：不画节点连线；用「概念卡 + 篇目 chips」直接读关系，长列表先折叠 6 条。
  const [evFilter, setEvFilter] = useState<'all' | 'pending'>('all')
  const [evExpanded, setEvExpanded] = useState(false)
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
  const statusCounts = useMemo(() => countChapterStatuses(chapters), [chapters])
  const evidence = useMemo(() => collectEvidence(chapters, chapterBodies), [chapters, chapterBodies])
  const evStat = useMemo(() => evidenceMapStats(evidence), [evidence])
  const evFiltered = evFilter === 'pending' ? evidence.filter((item) => !(item.planning.length > 0 && item.landed.length >= item.planning.length)) : evidence
  const evVisible = evExpanded ? evFiltered : evFiltered.slice(0, 6)
  const chapterDeps = useMemo(() => buildChapterDeps(chapters, chapterBodies), [chapters, chapterBodies])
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
        <button type="button" role="tab" aria-selected={tab === 'evidence'} data-active={tab === 'evidence'} onClick={() => setTab('evidence')}>
          <UiIcon name="archive" size={14} /><span>概念与证据</span>
          {evidence.length > 0 && <span className="wb-num wb-wd-rb-tabcount">{evidence.length}</span>}
        </button>
        <button type="button" role="tab" aria-selected={tab === 'timeline'} data-active={tab === 'timeline'} onClick={() => setTab('timeline')}>
          <UiIcon name="list" size={14} /><span>时间轴 / 依赖</span>
        </button>
        <button type="button" role="tab" aria-selected={tab === 'goals'} data-active={tab === 'goals'} onClick={() => setTab('goals')}>
          <UiIcon name="target" size={14} /><span>任务与目标</span>
        </button>
        <button type="button" role="tab" aria-selected={tab === 'history'} data-active={tab === 'history'} onClick={() => setTab('history')}>
          <UiIcon name="clock" size={14} /><span>写作历程</span>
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
              const refLanded = ch.plannedRefs.filter((r) => bodyLinksToTarget(chapterBodies[ch.index] ?? '', r.fileTarget || r.target)).length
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

      {tab === 'evidence' && (
        evidence.length === 0 && project.supportDocs.length === 0 ? (
          <div className="wb-wd-rb-empty">
            <div className="wb-wd-rb-empty-title">还没有可追踪的证据</div>
            <p>在篇目工作单里添「计划引用」，或把资料笔记放进专题文件夹，这里会汇总每条证据被哪些篇目使用、是否已落进正文。</p>
            <button type="button" className="wb-wd-btn" onClick={() => setTab('chapters')}>
              <UiIcon name="book-open" size={14} /><span>回篇目看板</span>
            </button>
          </div>
        ) : (
          <div className="wb-wd-rb-evidence">
            <section className="wb-wd-rb-map">
              <header className="wb-wd-rb-maphead">
                <div className="wb-wd-rb-mapmain">
                  <h3><UiIcon name="archive" size={14} /><span>概念关系</span><span className="wb-num">{evStat.total}</span></h3>
                  <p className="wb-wd-rb-mapsum">
                    已全部落地 <span className="wb-num">{evStat.landedAll}</span> · 仍有待落 <span className="wb-num">{evStat.pending}</span> · 关系直接列在概念下，不画节点连线
                  </p>
                </div>
                <div className="wb-wd-rb-subtabs wb-wd-rb-evtabs" role="tablist" aria-label="概念筛选">
                  <button type="button" role="tab" aria-selected={evFilter === 'all'} data-active={evFilter === 'all'} onClick={() => { setEvFilter('all'); setEvExpanded(false) }}>
                    全部 <span className="wb-num">{evStat.total}</span>
                  </button>
                  <button type="button" role="tab" aria-selected={evFilter === 'pending'} data-active={evFilter === 'pending'} onClick={() => { setEvFilter('pending'); setEvExpanded(false) }}>
                    待落地 <span className="wb-num">{evStat.pending}</span>
                  </button>
                </div>
              </header>
              {evidence.length === 0 ? (
                <p className="wb-wd-rb-group-empty">还没在篇目里登记计划引用。</p>
              ) : evFiltered.length === 0 ? (
                <p className="wb-wd-rb-group-empty">所有概念都已落进正文，待落地已清零。</p>
              ) : (
                <>
                  <div className="wb-wd-rb-concepts">
                    {evVisible.map((item) => {
                      const allLanded = item.planning.length > 0 && item.landed.length >= item.planning.length
                      const rel = evidenceRelationChips(item, 6)
                      return (
                        <article key={item.linkRaw} className="wb-wd-rb-concept" data-landed={allLanded ? 'true' : 'false'}>
                          <div className="wb-wd-rb-concept-head">
                            {item.target ? (
                              <button type="button" className="wb-wd-rb-concept-title" title={`打开 ${item.target}`} onClick={() => onOpenFile(item.target)}>
                                {item.display}
                              </button>
                            ) : (
                              <span className="wb-wd-rb-concept-title">{item.display}</span>
                            )}
                            <span className="wb-wd-rb-concept-badge" data-landed={allLanded ? 'true' : 'false'}>
                              {item.landed.length > 0 ? `已落 ${item.landed.length}/${item.planning.length} 篇` : '待落地'}
                            </span>
                          </div>
                          <div className="wb-wd-rb-rels">
                            {rel.chips.map((chip) => (
                              <span key={chip.title} className="wb-wd-rb-relchip" data-landed={chip.landed ? 'true' : 'false'} title={chip.landed ? '正文已落' : '计划引用 · 待落地'}>
                                {chip.title}
                              </span>
                            ))}
                            {rel.rest > 0 && <span className="wb-wd-rb-relrest">+{rel.rest} 篇</span>}
                          </div>
                        </article>
                      )
                    })}
                  </div>
                  {evFiltered.length > 6 && (
                    <button type="button" className="wb-wd-rb-mapmore" onClick={() => setEvExpanded((v) => !v)}>
                      {evExpanded ? '收起，只看前 6 个' : `展开全部 ${evFiltered.length} 个概念`}
                    </button>
                  )}
                </>
              )}
            </section>
            <section className="wb-wd-rb-group">
              <h3><UiIcon name="folder-open" size={14} /><span>支撑文档</span><span className="wb-num">{project.supportDocs.length}</span></h3>
              {project.supportDocs.length === 0 ? <p className="wb-wd-rb-group-empty">专题文件夹里还没有非篇目笔记。</p> : project.supportDocs.map((doc) => (
                <button key={doc.path} type="button" className="wb-wd-rb-clue" onClick={() => onOpenFile(doc.path)}>
                  <span className="wb-wd-rb-clue-main">{doc.title}</span>
                  <span className="wb-wd-rb-clue-src">{doc.path}</span>
                </button>
              ))}
            </section>
          </div>
        )
      )}

      {tab === 'timeline' && (
        <div className="wb-wd-rb-timeline">
          <div className="wb-wd-rb-subtabs" role="tablist" aria-label="时间轴视图">
            <button type="button" role="tab" aria-selected={timelineMode === 'deps'} data-active={timelineMode === 'deps'} onClick={() => setTimelineMode('deps')}>篇目依赖</button>
            <button type="button" role="tab" aria-selected={timelineMode === 'time'} data-active={timelineMode === 'time'} onClick={() => setTimelineMode('time')}>专题时间</button>
          </div>
          {timelineMode === 'deps' ? (
            chapterDeps.length === 0 ? (
              <div className="wb-wd-rb-empty">
                <div className="wb-wd-rb-empty-title">还没有可排的篇目</div>
                <p>先建篇目，并在工作单里写上先后依赖（例如「参考资料」或前置篇目链接），这里会排出依赖顺序和专题时间线。</p>
                <button type="button" className="wb-wd-btn" onClick={() => setTab('chapters')}>
                  <UiIcon name="book-open" size={14} /><span>回篇目看板</span>
                </button>
              </div>
            ) : (
              <ol className="wb-wd-rb-tllist">
                {chapterDeps.map(({ ch, related, bodyLen }) => (
                  <li key={ch.index}>
                    <button type="button" className="wb-wd-rb-tlrow" data-depth={Math.min(ch.depth ?? 0, 2)} onClick={() => onOpenChapter(ch.index, 'sheet')}>
                      <span className="wb-wd-rb-tlnum wb-num">{ch.index + 1}</span>
                      <span className="wb-wd-rb-tlmain">
                        <span className="wb-wd-rb-tltitle">{ch.displayTitle || `第 ${ch.index + 1} 篇`}</span>
                        <span className="wb-wd-rb-tlmeta">
                          {ch.status} · {fmtWordCount(ch.words)} 字{bodyLen === 0 && ch.status !== '待写' ? ' · 还没正文' : ''}
                          {related.length > 0 ? ` · 提到：${related.join('、')}` : ''}
                        </span>
                      </span>
                      <UiIcon name="arrow-up-right" size={13} />
                    </button>
                  </li>
                ))}
              </ol>
            )
          ) : (
            <div className="wb-wd-rb-miles">
              <div className="wb-wd-rb-mile"><span className="wb-wd-rb-miledot" /><div><strong>立项</strong><p>{project.parsed.frontmatter.created || '未记录日期'}</p></div></div>
              <div className="wb-wd-rb-mile"><span className="wb-wd-rb-miledot" /><div><strong>最近更新</strong><p>{project.parsed.frontmatter.updated || '未记录日期'}</p></div></div>
              <div className="wb-wd-rb-mile"><span className="wb-wd-rb-miledot" /><div><strong>当前进度</strong><p>{chapters.length} 篇 · {fmtWordCount(project.totalWords)} 字 · 状态 {project.parsed.frontmatter.status || '未设置'}</p></div></div>
            </div>
          )}
        </div>
      )}

      {tab === 'history' && (
        <div className="wb-wd-rb-history">
          <div className="wb-wd-rb-miles">
            <div className="wb-wd-rb-mile"><span className="wb-wd-rb-miledot" /><div><strong>专题立项</strong><p>{project.parsed.frontmatter.created || '未记录日期'}</p></div></div>
            <div className="wb-wd-rb-mile"><span className="wb-wd-rb-miledot" /><div><strong>最近更新</strong><p>{project.parsed.frontmatter.updated || '未记录日期'}</p></div></div>
            <div className="wb-wd-rb-mile"><span className="wb-wd-rb-miledot" /><div><strong>已定稿篇目</strong><p>{chapters.filter((ch) => ch.status === '定稿').length > 0 ? chapters.filter((ch) => ch.status === '定稿').map((ch) => ch.displayTitle).join('、') : '还没有定稿篇目'}</p></div></div>
            <div className="wb-wd-rb-mile"><span className="wb-wd-rb-miledot" /><div><strong>当前规模</strong><p>{chapters.length} 篇 · {fmtWordCount(project.totalWords)} 字</p></div></div>
          </div>
          <p className="wb-wd-rb-note">这里只保留专题级里程碑；每次保存的版本、逐步回放与恢复，在编辑器边缘的变更总览条与历史版本面板里查看（也可从命令面板打开「历史版本」）。</p>
        </div>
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