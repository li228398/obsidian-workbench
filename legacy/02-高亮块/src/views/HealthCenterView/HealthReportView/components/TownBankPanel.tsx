import React, { useEffect, useState } from 'react'
import { UiIcon } from '../../../../components/Icons'
import type { IHighlightBlocksPlugin } from '../../../index.tsx'
import {
  TOWN_BANK_DAILY_CAP,
  TOWN_BANK_LEVELS,
  emptyTownBank,
  readTownBank,
  townBankLevel,
  type TownBankState,
} from '../utils/townBank'

const EARN_RULES: Array<{ icon: string; label: string; reward: string }> = [
  { icon: 'tag', label: '补标签', reward: '+8' },
  { icon: 'star', label: '评分', reward: '+6' },
  { icon: 'pencil', label: '写日记', reward: '+10' },
]

/**
 * 小镇银行（2026-12-23 首版 / 2026-12-24 游戏化打磨 · 豆包工作）：
 * 只读一份极小的账本；不开定时器，只在挂载与照料事件后刷新，不给小镇页增加轮询负担。
 * 视觉：金库徽章 + 镇长等级里程碑 + 今日额度 + 入账流水，像镇上的小银行而不是一块统计面板。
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
  const curLevelIdx = lvl.level - 1
  const prevAt = TOWN_BANK_LEVELS[curLevelIdx]?.at ?? 0
  const isMax = curLevelIdx >= TOWN_BANK_LEVELS.length - 1
  const span = isMax ? 1 : Math.max(1, lvl.nextAt - prevAt)
  const progress = isMax ? 100 : Math.min(100, Math.round(((bank.totalEarned - prevAt) / span) * 100))
  const nextLeft = Math.max(0, lvl.nextAt - bank.totalEarned)
  const nextTitle = TOWN_BANK_LEVELS[curLevelIdx + 1]?.title
  const todayPct = Math.min(100, Math.round((bank.todayEarned / TOWN_BANK_DAILY_CAP) * 100))
  const capFull = bank.todayEarned >= TOWN_BANK_DAILY_CAP

  return (
    <section className="hb-town-bank hb-rococo-panel" aria-label="小镇银行">
      <div className="hb-town-bank-head">
        <div className="hb-town-bank-title">
          <span className="hb-town-bank-icon" aria-hidden="true"><UiIcon name="landmark" size={18} /></span>
          <div className="hb-town-bank-titletext">
            <b>小镇银行</b>
            <span>照料居民、补标签与评分，都会存成小镇币</span>
          </div>
        </div>
        <span className="hb-town-bank-level" title={`当前等级：Lv.${lvl.level} ${lvl.title}`}>
          <UiIcon name="trophy" size={12} />
          <span>Lv.{lvl.level}</span>
          <b>{lvl.title}</b>
        </span>
      </div>

      <div className="hb-town-bank-main">
        <div className="hb-town-bank-vault">
          <div className="hb-town-bank-coinstack" aria-hidden="true">
            <span className="hb-town-bank-coin hb-town-bank-coin--back" />
            <span className="hb-town-bank-coin hb-town-bank-coin--mid" />
            <span className="hb-town-bank-coin hb-town-bank-coin--front"><UiIcon name="star" size={14} /></span>
          </div>
          <div className="hb-town-bank-balance">
            <span>金库存款</span>
            <div><b>{bank.coins}</b><em>小镇币</em></div>
            <small>累计存入 {bank.totalEarned} · 照料 {bank.actions} 次</small>
          </div>
        </div>

        <div className="hb-town-bank-progress">
          <div className="hb-town-bank-rowline">
            <span>镇长等级</span>
            <b>{isMax ? '已达最高等级' : nextTitle ? `下一站 · ${nextTitle}` : ''}</b>
          </div>
          <div className="hb-town-bank-track" aria-hidden="true">
            <div className="hb-town-bank-track-fill" style={{ width: `${progress}%` }} />
            {TOWN_BANK_LEVELS.map((lv, i) => (
              <span
                key={lv.title}
                className={`hb-town-bank-node${i <= curLevelIdx ? ' is-reached' : ''}${i === curLevelIdx ? ' is-current' : ''}`}
                style={{ left: `${(i / (TOWN_BANK_LEVELS.length - 1)) * 100}%` }}
                title={`Lv.${i + 1} ${lv.title}（${lv.at} 币）`}
              />
            ))}
          </div>
          <div className="hb-town-bank-next">
            {isMax ? `累计存入 ${bank.totalEarned} 币，传说镇长请继续守护小镇` : `再存 ${nextLeft} 币升级 · 当前 ${bank.totalEarned} 币`}
          </div>

          <div className="hb-town-bank-rowline hb-town-bank-rowline--today">
            <span>今日额度</span>
            <b className={capFull ? 'is-full' : ''}>{bank.todayEarned} / {TOWN_BANK_DAILY_CAP}{capFull ? ' · 已满' : ''}</b>
          </div>
          <div className="hb-town-bank-bar" aria-hidden="true">
            <div style={{ width: `${todayPct}%` }} />
          </div>
        </div>
      </div>

      <div className="hb-town-bank-rules" aria-label="赚币方式">
        {EARN_RULES.map(r => (
          <span key={r.label} className="hb-town-bank-rule">
            <UiIcon name={r.icon} size={12} />
            <span>{r.label}</span>
            <b>{r.reward}</b>
          </span>
        ))}
        <span className="hb-town-bank-rule-note">每日上限 {TOWN_BANK_DAILY_CAP} 币</span>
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
        <div className="hb-town-bank-empty">
          <UiIcon name="sparkles" size={13} />
          <span>钱箱还是空的 —— 去居民页照料一位居民，第一笔小镇币会自动入账。</span>
        </div>
      )}
    </section>
  )
}