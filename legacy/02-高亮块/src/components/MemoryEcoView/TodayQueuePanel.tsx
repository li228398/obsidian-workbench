/**
 * 今日队列面板 —— 2026-10-20 第 4 步新增。
 *
 * 为什么要有它：`buildTodayQueue` 早就把"今天该复习谁、为什么"算好了，但界面只露了一个数字
 * （队列里还有 N 张）。用户看得到数、看不到卡，更没法"我只做这几张" —— 队列实际上是只读的。
 *
 * 这个面板把队列摊开：按档位分组、每张卡带"为什么排这里"，前面挂复选框，
 * 选完直接送进批量复习（走 `priorityIds` 强制队列，顺序即队列顺序）。
 *
 * 交互规矩：
 *   - 默认只显示前 20 张（队列可能上百张，全渲染既慢又吓人），可一键展开；
 *   - 「复习所选」与「按顺序全做」分开：前者是你勾的，后者是队列原序；
 *   - 勾选状态不持久化 —— 每次打开重新开始，避免"上次勾的忘了"。
 *
 * 2026-12-05 P2-d：借 L2 的「图标块 + 状态徽片 + 圆形勾选」语言重排，不新增单卡跳转
 * （那需要新的 startSingle 能力，属功能增加，未获确认）。
 */
import * as React from 'react'
import { useState, useMemo } from 'react'
import type { HighlightBlock } from '../../types'
import { BLOCK_TITLE_MAX_CHARS } from './constants'
import type { TodayQueueEntry } from './utils/reviewQueue'
import { UiIcon } from '../Icons'

interface Props {
  entries: TodayQueueEntry[]
  blocks: HighlightBlock[]
  /** 把选中的 blockId 送进批量复习（顺序 = 播放顺序） */
  onStart: (ids: string[]) => void
}

const PAGE = 20

/** 档位 → 线性图标。只做视觉区分，不改变队列排序与档位口径。 */
function tierIcon(tierLabel: string): string {
  if (tierLabel.includes('逾期')) return 'alert-triangle'
  if (tierLabel.includes('新')) return 'sprout'
  if (tierLabel.includes('即将')) return 'calendar-days'
  if (tierLabel.includes('今天') || tierLabel.includes('到期')) return 'clock'
  return 'leaf'
}

function tierTone(tierLabel: string): string {
  if (tierLabel.includes('逾期')) return ' is-overdue'
  if (tierLabel.includes('新')) return ' is-new'
  if (tierLabel.includes('即将')) return ' is-soon'
  if (tierLabel.includes('今天') || tierLabel.includes('到期')) return ' is-due'
  return ''
}

export const TodayQueuePanel: React.FC<Props> = ({ entries, blocks, onStart }) => {
  const [selected, setSelected] = useState<Set<string>>(() => new Set())
  const [showAll, setShowAll] = useState(false)

  const titleOf = useMemo(() => {
    const m = new Map<string, string>()
    for (const b of blocks) {
      m.set(b.id, b.title || (b.content || '').substring(0, BLOCK_TITLE_MAX_CHARS))
    }
    return m
  }, [blocks])

  const visible = showAll ? entries : entries.slice(0, PAGE)
  const allIds = useMemo(() => entries.map(e => e.blockId), [entries])
  // 勾选顺序 ≠ 队列顺序：始终按队列原序送出；同时剔除已不在当前队列里的陈旧选择。
  const selectedIds = useMemo(() => allIds.filter(id => selected.has(id)), [allIds, selected])
  const selectedCount = selectedIds.length

  const toggle = (id: string) => {
    setSelected(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const selectAll = () => setSelected(new Set(allIds))
  const clearAll = () => setSelected(new Set())

  if (entries.length === 0) {
    return (
      <div className="hb-today-queue">
        <div className="hb-tq-empty">
          <span className="hb-tq-empty-icon"><UiIcon name="leaf" size={22} /></span>
          <span className="hb-tq-empty-text">今天没有待复习的卡 —— 森林很安静，去种点新卡片吧</span>
        </div>
      </div>
    )
  }

  return (
    <div className="hb-today-queue">
      <div className="hb-today-queue-head">
        <span className="hb-today-queue-count">共 <b>{entries.length}</b> 张 · 已选 <b>{selectedCount}</b></span>
        <div className="hb-today-queue-head-actions">
          <button
            type="button"
            className="hb-today-queue-btn"
            onClick={selectedCount === allIds.length ? clearAll : selectAll}
          >
            {selectedCount === allIds.length ? '取消全选' : '全选'}
          </button>
        </div>
      </div>

      <div className="hb-today-queue-list">
        {visible.map(e => {
          const on = selected.has(e.blockId)
          return (
            <label key={e.blockId} className={`hb-today-queue-item${on ? ' is-on' : ''}`}>
              <input
                className="hb-tq-input"
                type="checkbox"
                checked={on}
                aria-label={`选择待复习卡片：${titleOf.get(e.blockId) || e.blockId}`}
                onChange={() => toggle(e.blockId)}
              />
              <span className="hb-tq-check" aria-hidden="true">
                {on && <UiIcon name="check" size={12} />}
              </span>
              <span className="hb-tq-icon"><UiIcon name={tierIcon(e.tierLabel)} size={16} /></span>
              <span className="hb-tq-body">
                <span className="hb-tq-top">
                  <span className="hb-tq-title" title={e.reason}>{titleOf.get(e.blockId) || e.blockId}</span>
                  <span className={'hb-tq-tier' + tierTone(e.tierLabel)} title="队列档位">{e.tierLabel}</span>
                </span>
                <span className="hb-tq-reason" title={e.reason}>{e.reason}</span>
              </span>
            </label>
          )
        })}
      </div>

      {entries.length > PAGE && (
        <button
          type="button"
          className="hb-today-queue-more"
          aria-expanded={showAll}
          onClick={() => setShowAll(v => !v)}
        >
          {showAll ? `收起（只看前 ${PAGE} 张）` : `展开全部 ${entries.length} 张`}
          <UiIcon name={showAll ? 'chevron-up' : 'chevron-down'} size={13} />
        </button>
      )}

      <div className="hb-today-queue-foot">
        <button
          type="button"
          className="hb-today-queue-start"
          disabled={selectedCount === 0}
          onClick={() => onStart(selectedIds)}
        >
          复习所选（{selectedCount}）
        </button>
        <button
          type="button"
          className="hb-today-queue-btn"
          onClick={() => onStart(allIds)}
          title="按队列顺序从第一张开始，直到做完"
        >
          按顺序全做（{entries.length}）
        </button>
      </div>
    </div>
  )
}

export default TodayQueuePanel
