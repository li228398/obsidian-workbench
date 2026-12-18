import { fmtWordCount } from '../../../../../../../core/util/word-count'
import { UiIcon } from '../../Icons'
import React, { useState } from 'react'
import { MOODS } from '../model'
import { ORACLE_PROMPTS, ACHIEVEMENTS } from '../panelsShared'

// 牧场节气面板收口对象：以后新增功能只往 SolarPanelProps 加字段，调用处用 {...fm} 整体传入
/**
 * 抽卡类区块共用卡片体：<UiIcon name="dices" size={12} />知识占卜 与 <UiIcon name="sprout" size={12} />每日耕作 的 JSX 原本逐行相同
 * （同一套 5 个按钮，只差标题与文案），抽出来后改一处两处都生效。
 */
function RandomCardPanel(p: {
  title: string
  card: any
  hint?: React.ReactNode
  emptyText: string
  rollLabel: string
  rerollLabel: string
  onRoll: () => void
  onNavigate: (filePath: string, lineNumber?: number, blockId?: string) => void
  toggleRipe: (id: string) => void
  addToFieldLocal: (id: string) => void
  discardBlock: (id: string) => void
}) {
  return (
    <div style={{ padding: '10px 12px', borderRadius: '10px', border: '1px solid var(--background-modifier-border)', background: 'var(--wb-c-surface)' }}>
      <div className="fm-subhead" style={{ marginTop: 0 }}>{p.title}</div>
      {p.card ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
          {p.hint ? <div style={{ fontSize: '12px', opacity: 0.8, fontStyle: 'italic' }}>{p.hint}</div> : null}
          <div style={{ fontSize: '13px', cursor: 'pointer' }} onClick={() => p.onNavigate(p.card.filePath, p.card.lineNumber, p.card.id)} title="点击定位原文">
            {(p.card.title || (p.card.content || '').slice(0, 60) || '未命名卡片')}
          </div>
          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
            <button className="fm-btn ghost" onClick={() => p.onNavigate(p.card.filePath, p.card.lineNumber, p.card.id)}>定位</button>
            <button className="fm-btn ghost" onClick={() => p.toggleRipe(p.card.id)}>留下</button>
            <button className="fm-btn ghost" onClick={() => p.addToFieldLocal(p.card.id)}>加入初筛</button>
            <button className="fm-btn ghost" onClick={() => p.discardBlock(p.card.id)}>丢弃</button>
            <button className="fm-btn ghost" onClick={p.onRoll}>{p.rerollLabel}</button>
          </div>
        </div>
      ) : (
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <div className="fm-empty" style={{ flex: 1, minWidth: '140px' }}>{p.emptyText}</div>
          <button className="fm-btn primary" onClick={p.onRoll}>{p.rollLabel}</button>
        </div>
      )}
    </div>
  )
}

export type SolarPanelProps = {
  pd: any
  blocks: any
  nowTick: any
  elapsedDays: any
  setBatch: any
  solarOpen: any
  setSolarOpen: any
  solarTermNow: any
  solarDate: any
  seasonGradient: any
  seasonNow: any
  TERM_POEM: any
  TERM_SUGGEST: any
  upcomingTerms: any
  prodTotals: any
  momentum: any
  trendForecast: any
  trendWarning: any
  solarInsight: any
  production: any
  prodMax30: any
  topTheme: any
  idleThemes: any
  strategyActions: any
  goTab: any
  runStrategyAction: any
  dueCount: any
  todayMood: any
  MOODS: any
  fieldCandidates: any
  oracleCard: any
  ORACLE_PROMPTS: any
  onNavigate: any
  toggleRipe: any
  addToFieldLocal: any
  discardBlock: any
  rollOracle: any
  tillCard: any
  rollTill: any
  stats: any
  timelineBuckets: any
  timelineMax: any
  showSoc: any
  setShowSoc: any
  socSel: any
  socToggle: any
  activeBlocks: any
  socGen: any
  socQ: any
  socAns: any
  setSocQ: any
  setSocAns: any
  saveSoc: any
  harvestTop: any
  harvestMax: any
  nextAssetMilestone: any
  unlockedIds: any
  ACHIEVEMENTS: any
  busy: any
  rhythmTip: any
  weeklyTip: any
  setSocSel: (v: string[]) => void
}

export function SolarPanel(props: { fm: SolarPanelProps }) {
  const {
    pd,
    blocks,
    nowTick,
    elapsedDays,
    setBatch,
    solarOpen,
    setSolarOpen,
    solarTermNow,
    solarDate,
    seasonGradient,
    seasonNow,
    TERM_POEM,
    TERM_SUGGEST,
    upcomingTerms,
    prodTotals,
    momentum,
    trendForecast,
    trendWarning,
    solarInsight,
    production,
    prodMax30,
    topTheme,
    idleThemes,
    strategyActions,
    goTab,
    runStrategyAction,
    dueCount,
    todayMood,
    MOODS,
    fieldCandidates,
    oracleCard,
    ORACLE_PROMPTS,
    onNavigate,
    toggleRipe,
    addToFieldLocal,
    discardBlock,
    rollOracle,
    tillCard,
    rollTill,
    stats,
    timelineBuckets,
    timelineMax,
    showSoc,
    setShowSoc,
    socSel,
    setSocSel,
    socToggle,
    activeBlocks,
    socGen,
    socQ,
    socAns,
    setSocQ,
    setSocAns,
    saveSoc,
    harvestTop,
    harvestMax,
    nextAssetMilestone,
    unlockedIds,
    ACHIEVEMENTS,
    busy,
    rhythmTip,
    weeklyTip
  } = props.fm
  // 提示语只在挂载时定一次：原先直接写 Math.random()，任何一次重渲染（切页/勾选/打卡）
  // 都会换一句，用户盯着看的那句话会自己跳走。
  const [oraclePrompt] = useState(() => ORACLE_PROMPTS[Math.floor(Math.random() * ORACLE_PROMPTS.length)])
  return (
<>
      <div className="fm-fab">
        <button className="fm-fab-btn" title="批量翻阅（田野）" onClick={() => setBatch({ open: true, mode: 'field' })}><UiIcon name="book-open" size={15} /></button>
        <button className="fm-fab-btn ghost" title="回到顶部" onClick={() => { const el = document.getElementById('fm-sec-mood'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); else window.scrollTo({ top: 0, behavior: 'smooth' }) }}><UiIcon name="arrow-up" size={15} /></button>
      </div>
      <div className="fm-tabpane" id="fm-sec-solar" data-tab="solar">
      <div className="fm-insight fm-insight--solar"><span className="fm-insight-ico"><UiIcon name="calendar-days" size={15} /></span><span className="fm-insight-txt">当前节气 <b>{solarTermNow}</b> · 本季已过 {solarDate.passedDays} 天，距「{solarDate.nextName}」还有 {Math.max(0, solarDate.totalDays - solarDate.passedDays)} 天{solarInsight ? ' · ' + solarInsight : ''}</span></div>
      {weeklyTip && <div className="fm-weekly-tip">{weeklyTip}</div>}
      {trendForecast && (
        <div style={{ padding: '9px 12px', borderRadius: '10px', marginBottom: '10px', fontSize: '12px', lineHeight: 1.5, border: '1px solid ' + (trendForecast.status === 'down' ? 'rgba(250,204,21,0.6)' : trendForecast.status === 'up' ? 'color-mix(in srgb, var(--text-success) 50%, transparent)' : 'var(--wb-c-line)'), background: trendForecast.status === 'down' ? 'rgba(250,204,21,0.14)' : trendForecast.status === 'up' ? 'color-mix(in srgb, var(--text-success) 12%, transparent)' : 'var(--wb-c-surface)' }}>
          <span style={{ fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 4 }}><UiIcon name="bar-chart-3" size={12} /> 趋势预测</span>（基于近 3 个月线性回归） · {trendWarning}
          <span style={{ opacity: 0.75, marginLeft: '6px' }}>· 预测字数约 <span className="wb-words">{fmtWordCount(trendForecast.predWords)}</span> 字</span>
        </div>
      )}
      {/* 节气看板 */}
      <div className="fm-solar" style={{ padding: '0', marginBottom: 10 }}>
        <div className="fm-solar-head" style={{ display: 'flex', alignItems: 'center', gap: 12, cursor: 'pointer', padding: '14px 16px', borderRadius: '16px', background: seasonGradient[seasonNow], border: '1px solid var(--background-modifier-border)', boxShadow: '0 2px 10px rgba(0,0,0,0.08)' }} onClick={() => setSolarOpen((v: any) => !v)}>
          <div style={{ fontSize: '38px', lineHeight: 1, display: 'flex' }}><UiIcon name="calendar-days" size={38} color="var(--hb-sienna,#8C4F28)" /></div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontWeight: 800, fontSize: '18px', letterSpacing: '0.5px' }}>知识节气 · {solarTermNow}</div>
            <div style={{ fontSize: '11px', opacity: 0.8, marginTop: '3px' }}><UiIcon name="calendar-days" size={12} /> {solarDate.start.getMonth() + 1}月{solarDate.start.getDate()}日 – {solarDate.end.getMonth() + 1}月{solarDate.end.getDate()}日 · {TERM_POEM[solarTermNow]}</div>
            <div style={{ fontSize: '11px', opacity: 0.72, marginTop: '2px' }}>本季已过 {solarDate.passedDays} 天 / 共 {solarDate.totalDays} 天 · 距「{solarDate.nextName}」还有 {Math.max(0, solarDate.totalDays - solarDate.passedDays)} 天</div>
            <div style={{ marginTop: '7px', height: '6px', borderRadius: '3px', background: 'rgba(255,255,255,0.30)', overflow: 'hidden' }}>
              <div style={{ height: '100%', width: Math.max(4, Math.min(100, Math.round((solarDate.passedDays / solarDate.totalDays) * 100))) + '%', background: 'var(--text-normal)', opacity: 0.85, borderRadius: '3px', transition: 'width 0.4s ease' }} />
            </div>
          </div>
          <span style={{ fontSize: '12px', opacity: 0.65, whiteSpace: 'nowrap', display: 'inline-flex', alignItems: 'center', gap: 3 }}>{solarOpen ? <><span>收起</span><UiIcon name="chevron-up" size={12} /></> : <><span>展开</span><UiIcon name="chevron-down" size={12} /></>}</span>
        </div>
        {solarOpen && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 10 }}>
            <div style={{ padding: '10px 12px', borderRadius: '10px', border: '1px solid var(--background-modifier-border)', background: 'var(--wb-c-surface)' }}>
              <div className="fm-subhead" style={{ marginTop: 0 }}><UiIcon name="calendar-days" size={12} /> 节气日程统筹（轻量 · 不接系统日历）</div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '12px' }}>
                {upcomingTerms.map((u: any) => (
                  <div key={u.name} style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
                    <span style={{ minWidth: '70px', fontWeight: 600 }}>{u.name}</span>
                    <span style={{ opacity: 0.7, minWidth: '64px' }}>{u.date}</span>
                    <span style={{ flex: 1, opacity: 0.85 }}>建议：{TERM_SUGGEST[u.name] || '围绕本季主题深耕，挑几张待分流卡加工'}</span>
                  </div>
                ))}
              </div>
            </div>
            <div style={{ padding: '10px 12px', borderRadius: '10px', border: '1px solid var(--background-modifier-border)', background: 'var(--wb-c-surface)' }}>
              <div className="fm-subhead" style={{ marginTop: 0 }}><UiIcon name="trending-up" size={12} /> 产出复盘（回顾过去 · 近 7 / 30 天）</div>
              <div style={{ display: 'flex', gap: '16px', flexWrap: 'wrap', fontSize: '12px', marginBottom: '6px' }}>
                <span>近 7 天新增 <b>{prodTotals.last7}</b> 张</span>
                <span>近 30 天新增 <b>{prodTotals.last30}</b> 张</span>
                <span>本周 vs 上周 <b>{momentum}</b></span>
              </div>
              {trendForecast && (
                <div style={{ marginTop: '8px' }}>
                  <div style={{ fontSize: '11px', opacity: 0.7, marginBottom: '4px' }}>月度走势（卡片数）· 最右为下月预测</div>
                  <div style={{ display: 'flex', alignItems: 'flex-end', gap: '8px', height: '64px' }}>
                    {trendForecast.months.map((m: any, i: any) => { const isPred = i === trendForecast.months.length - 1; const maxc = Math.max(1, ...trendForecast.months.map((x: any) => x.count), trendForecast.predCount); const h = Math.max(6, Math.round((m.count / maxc) * 56)); return (
                      <div key={m.key} style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '2px' }}>
                        <span style={{ fontSize: '10px', opacity: 0.7 }}>{m.count || (isPred ? '—' : 0)}</span>
                        <div style={{ width: '60%', height: h + 'px', borderRadius: '4px 4px 0 0', background: isPred ? 'var(--interactive-accent)' : 'rgba(201,120,60,0.55)', opacity: isPred ? 0.9 : 1 }} />
                        <span style={{ fontSize: '10px', opacity: isPred ? 0.9 : 0.6 }}>{m.label}{isPred ? '⁺' : ''}</span>
                      </div>
                    ) })}
                    <div style={{ flex: '0 0 0' }} />
                  </div>
                </div>
              )}
                <div style={{ fontSize: '12px', marginTop: '2px', padding: '7px 9px', borderRadius: '8px', background: 'rgba(201,120,60,0.12)', border: '1px solid var(--background-modifier-border)' }}>
                  <UiIcon name="brain" size={12} /> 智能洞察：{solarInsight}
                </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
                {production.slice(0, 6).map((p: any) => (
                  <div key={p.theme} style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px' }}>
                    <span style={{ width: '96px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.theme}</span>
                    <div className="fm-bar" style={{ flex: 1, minWidth: 0 }}><div className="fm-bar-fill" style={{ width: Math.max(4, Math.round((p.last30 / prodMax30) * 100)) + '%' }} /></div>
                    <span style={{ width: '156px', textAlign: 'right', opacity: 0.75, whiteSpace: 'nowrap' }}>总 {p.total} · 7天 {p.last7} · 30天 {p.last30}</span>
                  </div>
                ))}
                {production.length === 0 && <div className="fm-empty">近 30 天没有产出，去收件箱挑一张开始吧</div>}
                {topTheme && (
                  <div style={{ fontSize: '12px', marginTop: '6px', opacity: 0.85 }}>
                    <UiIcon name="trophy" size={12} /> 产出最多的主题：<b>{topTheme.theme}</b>（近 30 天 {topTheme.last30} 张 · 近 7 天 {topTheme.last7} 张）
                  </div>
                )}
                {topTheme && (
                  <div style={{ fontSize: '12px', marginTop: '4px', opacity: 0.85 }}>
                    {idleThemes.length === 0
                      ? '各主题近 30 天都有产出'
                      : '零产出主题（近 30 天）：' + idleThemes.slice(0, 4).join('、') + (idleThemes.length > 4 ? ' 等 ' + idleThemes.length + ' 块' : '')}
                  </div>
                )}
              </div>
            </div>
            <div style={{ padding: '10px 12px', borderRadius: '10px', border: '1px solid var(--background-modifier-border)', background: 'var(--wb-c-surface)' }}>
              <div className="fm-subhead" style={{ marginTop: 0 }}><UiIcon name="compass" size={12} /> 策略与行动建议（规划未来 · 直接给命令）</div>
              {rhythmTip && <div className="fm-rhythm-tip">{rhythmTip}</div>}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
                {strategyActions.length === 0 && <div className="fm-empty"><UiIcon name="check-circle-2" size={12} /> 当前运转良好，保持节奏即可</div>}
                {strategyActions.map((a: any, i: any) => (
                  <div key={i} style={{ display: 'flex', gap: '6px', alignItems: 'center', fontSize: '12px', padding: '6px 8px', borderRadius: '8px', border: '1px solid var(--background-modifier-border)', background: 'var(--interactive-normal)' }}>
                    <button onClick={() => goTab(a.tab)} title="查看对应模块" style={{ textAlign: 'left', flex: 1, cursor: 'pointer', fontSize: '12px', border: 'none', background: 'transparent', color: 'var(--text-normal)', padding: 0, display: 'flex', alignItems: 'center', gap: 5 }}>{a.icon ? <UiIcon name={a.icon} size={13} /> : null}{a.text}</button>
                    <button className="fm-btn" style={{ padding: '2px 9px', fontSize: '11px' }} onClick={() => runStrategyAction(a)}>{a.kind === 'toWorkshop' ? '送加工区' : a.kind === 'batch' ? '批量翻阅' : '查看'}</button>
                  </div>
                ))}
              </div>
            </div>
            {/* 原「日常日程统筹」11 行里有 5 行是「去别处做事」的提醒，与上方「<UiIcon name="compass" size={12} />策略与行动建议」重复
                （加工队列数在 statbar 已有、每周/每月清单策略建议里都有），这里只留真正需要每天看一眼的三项状态。 */}
            <div style={{ padding: '10px 12px', borderRadius: '10px', border: '1px solid var(--background-modifier-border)', background: 'var(--wb-c-surface)' }}>
              <div className="fm-subhead" style={{ marginTop: 0 }}><UiIcon name="hourglass" size={12} /> 今日待办</div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '12px' }}>
                <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>{todayMood ? <UiIcon name="check-circle-2" size={13} /> : <UiIcon name="circle" size={13} />} 心情打卡{todayMood ? '（' + (MOODS.find((m: any) => m.key === todayMood)?.label ?? '') + '）' : ' — 今日待完成（心情面板可打卡）'}</div>
                <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>{fieldCandidates.length === 0 ? <UiIcon name="check-circle-2" size={13} /> : <UiIcon name="circle" size={13} />} 收件箱清零（剩余 {fieldCandidates.length} 张）</div>
                <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>{dueCount > 0 ? <><UiIcon name="hourglass" size={13} /> 旧料待清理 <b>{dueCount}</b> 块（长期不动 / 已放走 / 归档）</> : <><UiIcon name="check-circle-2" size={13} /> 旧料里没有待清理的</>}</div>
              </div>
            </div>
            {/* ⑩ 知识占卜 · ⑧ 每日耕作 —— solar 区叠加组件 */}
            <RandomCardPanel
              title="知识占卜 · 今日灵感签"
              card={oracleCard}
              hint={oraclePrompt}
              emptyText="今日还没抽签，抽一张唤醒沉睡的卡片吧"
              rollLabel="抽一张"
              rerollLabel="再抽一张"
              onRoll={rollOracle}
              onNavigate={onNavigate}
              toggleRipe={toggleRipe}
              addToFieldLocal={addToFieldLocal}
              discardBlock={discardBlock}
            />
            <RandomCardPanel
              title={'今日一块 · 连续 ' + (pd.tillStreak ?? 0) + ' 天'}
              card={tillCard}
              hint="今日一块（对它做任一动作即算今天到过）"
              emptyText={'今日一块待抽取（连续 ' + (pd.tillStreak ?? 0) + ' 天）'}
              rollLabel="抽一块"
              rerollLabel="换一张"
              onRoll={rollTill}
              onNavigate={onNavigate}
              toggleRipe={toggleRipe}
              addToFieldLocal={addToFieldLocal}
              discardBlock={discardBlock}
            />
            {/* T6.2：原「<UiIcon name="scroll" size={12} />时光胶囊 · 认知演化时间轴」已删 ——
                它与首页的「12 周流入柱 + 通过率」讲的是同一件事（新料 → 长成文章），
                且按采集月份分桶在早期数据上几乎全是单月，读不出"演化"。 */}

            <div style={{ marginTop: 10 }}>
              <button className="fm-btn" onClick={() => setShowSoc(true)}><UiIcon name="message-circle" size={12} /> 苏格拉底对话（选 2-3 张卡综合）</button>
            </div>
            {showSoc && (
              <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.45)', zIndex: 999, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }} onClick={() => setShowSoc(false)}>
                <div style={{ background: 'var(--wb-c-paper)', borderRadius: 12, border: '1px solid var(--background-modifier-border)', maxWidth: 560, width: '100%', maxHeight: '86vh', overflow: 'auto', padding: 16 }} onClick={(e) => e.stopPropagation()}>
                  <div className="fm-subhead" style={{ marginTop: 0 }}><UiIcon name="message-circle" size={12} /> 苏格拉底对话（选 2-3 张卡，逼自己综合）</div>
                  <div className="fm-sub" style={{ marginTop: 0, marginBottom: 8 }}>已选 {socSel.length}/3。下方为你的卡片池，勾选后点「生成张力问题」。</div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4, maxHeight: 220, overflow: 'auto', border: '1px solid var(--background-modifier-border)', borderRadius: 8, padding: 6 }}>
                    {activeBlocks.slice(0, 60).map((b: any) => (
                      <label key={b.id} style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 12, cursor: 'pointer' }}>
                        <input type="checkbox" checked={socSel.includes(b.id)} onChange={() => socToggle(b.id)} />
                        <span style={{ opacity: 0.85 }}>{(b.title || b.content || '未命名').slice(0, 46)}</span>
                      </label>
                    ))}
                  </div>
                  <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
                    <button className="fm-btn" disabled={socSel.length < 2} onClick={socGen}>生成张力问题</button>
                    <button className="fm-btn primary" disabled={!socQ || !socAns.trim()} onClick={saveSoc}>存入闪念</button>
                    <button className="fm-btn ghost" onClick={() => { setShowSoc(false); setSocSel([]); setSocQ(''); setSocAns('') }}>关闭</button>
                  </div>
                  {socQ && (
                    <div style={{ marginTop: 10, padding: 10, borderRadius: 8, background: 'var(--wb-c-surface)', fontSize: 13 }}>
                      <div style={{ fontWeight: 600, marginBottom: 4 }}>张力问题</div>
                      <div>{socQ}</div>
                      <div style={{ fontWeight: 600, margin: '8px 0 4px' }}>你的综合看法</div>
                      <textarea value={socAns} onChange={(e) => setSocAns(e.target.value)} rows={4} style={{ width: '100%', background: 'var(--wb-c-paper)', color: 'var(--text-normal)', border: '1px solid var(--background-modifier-border)', borderRadius: 6, padding: 6, fontSize: 13 }} placeholder="写下你把这几张卡综合后的看法……" />
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
      <div className="fm-section fm-section--wall">
        <div className="fm-head">
          <div className="fm-badge"><UiIcon name="flower" size={15} /></div>
          <div>
            <div className="fm-title">成果墙</div>
            <div className="fm-sub">知识资产 · 主题排行 · 里程碑</div>
          </div>
        </div>
        <div className="fm-subhead"><UiIcon name="flask" size={12} /> 知识资产 <span className="fm-count">{stats.assets}</span></div>
        {stats.assets === 0 && <div className="fm-empty">还没有知识资产，去工坊写作第一件吧</div>}
        <div className="fm-masonry">
          {(pd.workshopHistory ?? []).slice(0, 5).map((h: any) => (
            <div key={h.id} className="fm-card" style={{ cursor: 'pointer' }} onClick={() => onNavigate(h.file)}>
              <div className="fm-card-title"><UiIcon name="file-text" size={12} /> {h.title}</div>
              <span style={{ fontSize: '11px', opacity: 0.6 }}>{new Date(h.time).toLocaleDateString('zh-CN')}</span>
            </div>
          ))}
        </div>
        <div className="fm-subhead" style={{ marginTop: '14px' }}><UiIcon name="bar-chart-3" size={12} /> 主题排行</div>
        {harvestTop.length === 0 && <div className="fm-empty">还没有带主题的卡片</div>}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
          {harvestTop.map((c: any) => (
            <div key={c.theme} style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px' }}>
              <span style={{ width: '110px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.theme}</span>
              <div className="fm-bar"><div className="fm-bar-fill" style={{ width: Math.round((c.list.length / harvestMax) * 100) + '%' }} /></div>
              <span style={{ width: '32px', textAlign: 'right', opacity: 0.7 }}>{c.list.length}</span>
            </div>
          ))}
        </div>
        <div className="fm-milestone">
          {nextAssetMilestone
            ? '里程碑：已合成 ' + stats.assets + ' 件知识资产，再合成 ' + (nextAssetMilestone - stats.assets) + ' 件达成「' + nextAssetMilestone + ' 件资产」里程碑！'
            : '已达成全部资产里程碑，共 ' + stats.assets + ' 件知识资产！'}
        </div>
      </div>
      {/* 成就殿堂 */}
      <div className="fm-section fm-section--achieve">
        <div className="fm-head">
          <div className="fm-badge"><UiIcon name="trophy" size={15} /></div>
          <div>
            <div className="fm-title">成就殿堂</div>
            <div className="fm-sub">已解锁 {unlockedIds.length} / {ACHIEVEMENTS.length}</div>
          </div>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(160px,1fr))', gap: '8px' }}>
          {ACHIEVEMENTS.map((a: any) => {
            const on = unlockedIds.includes(a.id)
            return (
              <div key={a.id} className={'fm-ach ' + (on ? 'on' : 'off')} title={a.desc}>
                <span style={{ fontSize: '18px', display: 'inline-flex' }}><UiIcon emoji={a.emoji} size={18} /></span>
                <span style={{ display: 'flex', flexDirection: 'column' }}>
                  <span style={{ fontWeight: 700 }}>{a.name}</span>
                  <span style={{ fontSize: '11px', opacity: 0.7 }}>{a.desc}</span>
                </span>
              </div>
            )
          })}
        </div>
      </div>
      </div>

</>
  )
}
