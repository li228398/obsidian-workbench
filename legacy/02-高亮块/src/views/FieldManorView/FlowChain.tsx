import React from 'react'
import { UiIcon } from '../../components/Icons'

/**
 * 流转链路（HB-21，2026-11-12）。
 *
 * 用户愿景是「总览页像工厂那样可视化整体流转和工作效率」。
 * 但本页已经有 OverviewPanel（六格水位 + 三条通过率 + 52 周流量日历 + 点格下钻）、
 * 统计格、滞留项、心情面板，再叠一整套「工厂看板」只会变成第三套数字，
 * 还跟 OverviewPanel 定下的「不做红绿监工灯」冲突。
 *
 * 所以这里只补真正缺的一环：把**已经存在的**七态与三条通过率串成一条链。
 * 四站数字全部来自同一份 waterLevel.counts，四站 + 放走 = uniqueTotal，
 * 不需要新口径、不需要新指标字典，也不可能与列表对不上账。
 */

type FlowState = 'new' | 'backlog' | 'parked' | 'gate2' | 'kept' | 'used' | 'released'

export interface FlowRate {
  key: string
  label: string
  fraction: string
  percent: string
  scope: 'week' | 'stock'
  hint: string
  hold?: string
}

export interface FlowStage {
  key: string
  label: string
  icon: string
  count: number
  /** 点击该站下钻到哪个七态（复用 OverviewPanel 的 jumpToState） */
  jump: string
  note: string
}

export interface FlowChainData {
  stages: FlowStage[]
  rates: FlowRate[]
  released: number
  /** 四站 + 放走，用来和 uniqueTotal 对账 */
  counted: number
  uniqueTotal: number
  waterOk: boolean
  issues: string[]
  /** 近 7 天日进料之和（复用既有 daily7） */
  intake7: number
}

const STAGE_DEFS: Array<Omit<FlowStage, 'count'> & { states: FlowState[] }> = [
  {
    key: 'intake', label: '采集', icon: 'inbox', jump: 'new', states: ['new', 'backlog', 'parked'],
    note: '还没过闸：新卡 / 积压 / 暂存',
  },
  {
    key: 'gate2', label: '待复筛', icon: 'search', jump: 'gate2', states: ['gate2'],
    note: '过了初筛，等二次筛选',
  },
  {
    key: 'kept', label: '良田', icon: 'wheat', jump: 'kept', states: ['kept'],
    note: '已留下，可进工坊或挂引用',
  },
  {
    key: 'used', label: '产出', icon: 'sparkles', jump: 'used', states: ['used'],
    note: '已被引用成文',
  },
]

/** 纯函数：只做求和与透传，不推断任何新指标。 */
export function buildFlowChain(i: {
  counts: Record<FlowState, number>
  uniqueTotal: number
  waterOk: boolean
  issues: string[]
  intake7: number
  rates: FlowRate[]
}): FlowChainData {
  const c = i.counts || ({} as Record<FlowState, number>)
  const stages: FlowStage[] = STAGE_DEFS.map((d) => ({
    key: d.key,
    label: d.label,
    icon: d.icon,
    jump: d.jump,
    note: d.note,
    count: d.states.reduce((s, k) => s + (Number(c[k]) || 0), 0),
  }))
  const released = Number(c.released) || 0
  const counted = stages.reduce((s, st) => s + st.count, 0) + released
  return {
    stages,
    rates: i.rates || [],
    released,
    counted,
    uniqueTotal: i.uniqueTotal || 0,
    waterOk: i.waterOk,
    issues: i.issues || [],
    intake7: i.intake7 || 0,
  }
}

export function FlowChain({
  data,
  open,
  onToggle,
  onJump,
}: {
  data: FlowChainData
  open: boolean
  onToggle: () => void
  onJump: (state: string) => void
}) {
  const balanced = data.waterOk && data.counted === data.uniqueTotal
  // 收起态也必须给完整结论，不能只剩标题。
  const summary = data.stages.map((s) => `${s.label} ${s.count}`).join(' → ')
    + ` · 放走 ${data.released} · 近 7 天进料 ${data.intake7}`

  return (
    <div className="hb-flow-chain">
      <button
        onClick={onToggle}
        aria-expanded={open}
        title="展开 / 收起流转链路"
        className="hb-flow-toggle"
      >
        <span className="hb-flow-title"><UiIcon name="refresh-cw" size={14} /> 流转链路 · 四站数字取自水位七态</span>
        <span className="hb-flow-summary">{summary}</span>
        <span className="hb-flow-chevron"><UiIcon name={open ? 'chevron-down' : 'chevron-right'} size={14} /></span>
      </button>

      {open && (
        <>
          <div className="hb-flow-stages">
            {data.stages.map((st, idx) => (
              <React.Fragment key={st.key}>
                <button
                  onClick={() => onJump(st.jump)}
                  title={`${st.note} · 点这里跳到对应页并预筛`}
                  className={'hb-flow-stage is-' + st.key}
                >
                  <span className="hb-flow-stage-label"><UiIcon name={st.icon} size={14} /> {st.label}</span>
                  <span className="hb-flow-stage-count">{st.count}</span>
                </button>
                {idx < data.stages.length - 1 && (
                  <RateArrow rate={data.rates[idx]} />
                )}
              </React.Fragment>
            ))}
          </div>

          <div className="hb-flow-foot">
            <span>七态求和 <b>{data.counted}</b> / 活跃 <b>{data.uniqueTotal}</b></span>
            <span className={'hb-flow-balance' + (balanced ? ' is-ok' : ' is-bad')}>
              {balanced ? '对得上' : '对不上'}
            </span>
            <span>近 7 天进料 <b>{data.intake7}</b></span>
            <button
              onClick={() => onJump('released')}
              title="点这里去旧料看放走的块"
              className="hb-linkbtn"
            >放走 {data.released}</button>
          </div>

          {!balanced && (
            <div className="hb-flow-warn">
              水位校验未平：{data.issues.length ? data.issues.join(' / ') : `求和 ${data.counted} ≠ 活跃 ${data.uniqueTotal}`}
            </div>
          )}
          <div className="hb-flow-note">
            箭头上的通过率直接取自本页既有的三条通过率：周口径与存量比已分别标出，不混着说。点任意一站复用既有的状态跳转。
          </div>
        </>
      )}
    </div>
  )
}

function RateArrow({ rate }: { rate?: FlowRate }) {
  if (!rate) return <span className="hb-flow-arrow"><UiIcon name="chevron-right" size={17} /></span>
  const scope = rate.scope === 'week' ? '本周' : '存量'
  return (
    <span className="hb-flow-rate" title={rate.hint}>
      <span>{rate.label} {rate.fraction}</span>
      <span>{rate.hold ? rate.hold : `${rate.percent} · ${scope}`}</span>
    </span>
  )
}

