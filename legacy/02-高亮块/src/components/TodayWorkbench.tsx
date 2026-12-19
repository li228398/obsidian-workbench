/**
 * 今日工作台（3.0 批 3 · 2026-11-16）
 *
 * 硬约束：不改数据存储、不新增第 18 个视图、不重构 FieldManorView。
 * 五个数字的口径全部复用各视图现成的权威来源，这里只读不写：
 *  - 待分发：FieldManorView 同步的 plugin.fmPendingDispatchIds（全库唯一真源）
 *  - 待复筛 / 待成文：FieldManorView 同步的 plugin.fmPendingCurateCount / fmCuratedCount
 *  - 收件箱积压：core/inboxService 的 computeInboxStats
 *  - 失效引用：services/referenceService 的 scanAllReferencesEx（用 existingIds 判定，不误判跨设备块）
 *
 * 点数字直接跳对应视图；不在本组件里做跨视图筛选条（会动 FieldManorView，属大河田野专项）。
 */
import React, { useMemo } from 'react'
import { computeInboxStats } from '../core/inboxService'
import { scanAllReferencesEx } from '../services/referenceService'
import { swallow } from '../utils/swallow'
import { UiIcon } from './Icons'
import { ENTRY_GROUPS, showEntryGroupMenuAt } from './entryGroups'

interface Props {
  plugin: any
}

interface CountCard {
  key: string
  label: string
  value: number
  hint: string
  run: (p: any) => void
}

export function TodayWorkbench({ plugin }: Props) {
  const counts = useMemo(() => {
    const blocks: any[] = Array.isArray(plugin?.blocks) ? plugin.blocks : []
    const dispatch = Array.isArray(plugin?.fmPendingDispatchIds) ? plugin.fmPendingDispatchIds.length : 0
    const curate = typeof plugin?.fmPendingCurateCount === 'number' ? plugin.fmPendingCurateCount : 0
    const curated = typeof plugin?.fmCuratedCount === 'number' ? plugin.fmCuratedCount : 0
    const inbox = computeInboxStats(blocks, 'all').total
    let dangling = 0
    try {
      const scan = scanAllReferencesEx(plugin?.app, blocks)
      dangling = Object.values(scan.dangling || {}).reduce((s, arr) => s + (arr?.length || 0), 0)
    } catch (e) {
      // 扫描失败就给 0，不能因为统计让整个主视图打不开；口径说明在 hover 里
      swallow('TodayWorkbench:scanRefs', e)
      dangling = 0
    }
    return { dispatch, curate, curated, inbox, dangling }
  }, [plugin, plugin?.blocks, plugin?.fmPendingDispatchIds, plugin?.fmPendingCurateCount, plugin?.fmCuratedCount])

  const cards: CountCard[] = [
    { key: 'dispatch', label: '待分发', value: counts.dispatch, hint: '既没进工坊队列、也没挂集市引用牌的良田卡', run: (p) => p.activateFieldManorView?.() },
    { key: 'curate', label: '待复筛', value: counts.curate, hint: '已进良田池、还没点过「标为沉淀」的卡', run: (p) => p.activateFieldManorView?.() },
    { key: 'curated', label: '待成文', value: counts.curated, hint: '已沉淀、可去写作与整理台成文的卡（存量口径）', run: (p) => p.activateWritingDeskView?.() },
    { key: 'dangling', label: '失效引用', value: counts.dangling, hint: '正文里指向已不存在高亮块的断链；用 vault 真实锚点判定', run: (p) => p.activateReferenceManagerView?.() },
    { key: 'inbox', label: '收件箱积压', value: counts.inbox, hint: '待分配 + 已归入收件箱主题的高亮块', run: (p) => p.showInboxModal?.() },
  ]

  return (
    <div className="hb-today-workbench">
      <div className="hb-today-title">今天</div>
      {/* V1-D 四入口：今日 / 记忆 / 工坊 / 档案。只做归并，视图与命令一条不少 */}
      <div className="hb-today-entries" role="group" aria-label="四个入口">
        {ENTRY_GROUPS.map(g => (
          <button
            key={g.key}
            type="button"
            className="hb-today-entry"
            title={g.desc}
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect()
              showEntryGroupMenuAt(plugin, g.key, r.left, r.bottom + 6)
            }}
          >
            <UiIcon emoji={g.icon} size={14} />
            <span>{g.label}</span>
          </button>
        ))}
      </div>
      <div className="hb-today-grid">
        {cards.map((c) => (
          <button
            key={c.key}
            type="button"
            className="hb-today-card"
            title={c.hint}
            aria-label={`${c.label} ${c.value}`}
            onClick={() => c.run(plugin)}
          >
            <span className="hb-today-num">{c.value}</span>
            <span className="hb-today-label">{c.label}</span>
          </button>
        ))}
      </div>
      <div className="hb-today-actions">
        <button type="button" className="hb-today-btn is-primary" onClick={() => plugin.activateFieldManorView?.()}>
          开始处理
        </button>
        <button type="button" className="hb-today-btn is-ghost" onClick={() => plugin.showRandomRoamModal?.()}>
          随机漫游一块
        </button>
      </div>
    </div>
  )
}
