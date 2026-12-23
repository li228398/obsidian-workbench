import React, { useEffect, useState } from 'react'
import { UiIcon } from '../../../../components/Icons'
import type { IHighlightBlocksPlugin } from '../../../index.tsx'
import {
  TOWN_BANK_DAILY_CAP,
  emptyTownBank,
  readTownBank,
  townBankLevel,
  type TownBankState,
} from '../utils/townBank'

/**
 * 小镇银行（2026-12-23 · 豆包工作）：只读一份极小的账本；
 * 不开定时器，只在挂载与照料事件后刷新，不给小镇页增加轮询负担。
 */
export const TownBankPanel: React.FC<{ plugin: IHighlightBlocksPlugin }> = ({ plugin }) => {
  const [bank, setBank] = useState<TownBankState>(() => emptyTownBank())

  useEffect(() => {
    let alive = true
    const load = () => {
      void readTownBank(plugin).then(s => { if (alive) setBank(s) })
    }
    load()
    const onUpdate = () => load()
    window.addEventListener('hb-town-bank-updated', onUpdate)
    return () => {
      alive = false
      window.removeEventListener('hb-town-bank-updated', onUpdate)
    }
  }, [plugin])

  const lvl = townBankLevel(bank.totalEarned)
  const progress = lvl.nextAt > 0 ? Math.min(100, Math.round((bank.totalEarned / lvl.nextAt) * 100)) : 100
  const nextLeft = Math.max(0, lvl.nextAt - bank.totalEarned)

  return (
    <section className="hb-town-bank hb-rococo-panel" aria-label="小镇银行">
      <div className="hb-town-bank-head">
        <div className="hb-town-bank-title">
          <span className="hb-town-bank-icon"><UiIcon name="landmark" size={16} /></span>
          <div>
            <b>小镇银行</b>
            <span>照料居民、补标签与评分，都会变成小镇币存下来</span>
          </div>
        </div>
        <span className="hb-town-bank-level"><UiIcon name="award" size={12} /> Lv.{lvl.level} {lvl.title}</span>
      </div>

      <div className="hb-town-bank-main">
        <div className="hb-town-bank-balance">
          <span>存款</span>
          <div><b>{bank.coins}</b><em>小镇币</em></div>
        </div>
        <div className="hb-town-bank-today">
          <div className="hb-town-bank-todayline">
            <span>今日存入</span>
            <b>{bank.todayEarned} / {TOWN_BANK_DAILY_CAP}</b>
          </div>
          <div className="hb-town-bank-bar" aria-hidden="true">
            <div style={{ width: `${Math.min(100, (bank.todayEarned / TOWN_BANK_DAILY_CAP) * 100)}%` }} />
          </div>
          <div className="hb-town-bank-next">
            {nextLeft > 0 ? `再存 ${nextLeft} 币升到下一级` : '已是当前最高等级'} · 累计照料 {bank.actions} 次
          </div>
        </div>
      </div>

      {bank.history.length > 0 ? (
        <div className="hb-town-bank-ledger" aria-label="最近入账">
          {bank.history.slice(0, 2).map((e, i) => (
            <div key={`${e.t}-${i}`} className="hb-town-bank-entry">
              <span className="hb-town-bank-entry-dot" aria-hidden="true" />
              <span className="hb-town-bank-entry-reason">{e.reason}</span>
              <span className="hb-town-bank-entry-time">{new Date(e.t).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}</span>
              <b>+{e.amount}</b>
            </div>
          ))}
        </div>
      ) : (
        <div className="hb-town-bank-empty">还没有存款。去居民页照料一位需要帮助的居民，第一笔小镇币会自动入账。</div>
      )}
    </section>
  )
}