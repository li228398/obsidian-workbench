/**
 * 小镇银行（2026-12-23 · 豆包工作）
 *
 * 只奖励真实照料动作（补标签 / 评分 / 写日记），不按登录、打开视图或机械点击发币；
 * 每日上限 60 币，避免为了刷分反复改标签。数据落在 healthCenter.townBank（Obsidian Sync 友好），
 * 不进入健康缓存，也不参与任何统计渲染，首屏只读一份很小的 JSON。
 */
import type { IHighlightBlocksPlugin } from '../../../index.tsx'
import { hcLoad, hcSave } from '../fileRefs'

const HC_KEY = 'townBank'
const DAILY_CAP = 60
const MAX_HISTORY = 12

export interface TownBankEntry {
  t: number
  amount: number
  reason: string
}

export interface TownBankState {
  coins: number
  totalEarned: number
  day: string
  todayEarned: number
  actions: number
  history: TownBankEntry[]
}

export interface TownBankLevel {
  level: number
  title: string
  nextAt: number
}

const LEVELS: Array<{ at: number; title: string }> = [
  { at: 0, title: '新来镇长' },
  { at: 40, title: '见习镇长' },
  { at: 120, title: '社区管家' },
  { at: 260, title: '小镇理事' },
  { at: 500, title: '金牌镇长' },
  { at: 1000, title: '传说镇长' },
]

export const TOWN_BANK_LEVELS: ReadonlyArray<{ at: number; title: string }> = LEVELS

function todayKey(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function emptyTownBank(): TownBankState {
  return { coins: 0, totalEarned: 0, day: todayKey(), todayEarned: 0, actions: 0, history: [] }
}

export function townBankLevel(totalEarned: number): TownBankLevel {
  let idx = 0
  for (let i = 0; i < LEVELS.length; i++) {
    if (totalEarned >= LEVELS[i].at) idx = i
  }
  const next = LEVELS[idx + 1]
  return { level: idx + 1, title: LEVELS[idx].title, nextAt: next ? next.at : LEVELS[idx].at }
}

export function careReward(action: string): number {
  if (action.includes('标签')) return 8
  if (action.includes('评分')) return 6
  if (action.includes('日记')) return 10
  return 4
}

export async function readTownBank(plugin: IHighlightBlocksPlugin): Promise<TownBankState> {
  try {
    const raw = await hcLoad(plugin, HC_KEY)
    const base = emptyTownBank()
    if (!raw || typeof raw !== 'object') return base
    const r = raw as Partial<TownBankState>
    const state: TownBankState = {
      coins: Number.isFinite(r.coins) ? Number(r.coins) : 0,
      totalEarned: Number.isFinite(r.totalEarned) ? Number(r.totalEarned) : 0,
      day: typeof r.day === 'string' ? r.day : base.day,
      todayEarned: Number.isFinite(r.todayEarned) ? Number(r.todayEarned) : 0,
      actions: Number.isFinite(r.actions) ? Number(r.actions) : 0,
      history: Array.isArray(r.history) ? r.history.slice(0, MAX_HISTORY) : [],
    }
    if (state.day !== base.day) {
      state.day = base.day
      state.todayEarned = 0
    }
    return state
  } catch {
    return emptyTownBank()
  }
}

/**
 * 照料成功后存币；返回本次实际入账（达到每日上限可能为 0）。
 */
export async function awardTownCoins(plugin: IHighlightBlocksPlugin, action: string): Promise<number> {
  const state = await readTownBank(plugin)
  const remain = Math.max(0, DAILY_CAP - state.todayEarned)
  const amount = Math.min(careReward(action), remain)
  if (amount <= 0) return 0
  state.coins += amount
  state.totalEarned += amount
  state.todayEarned += amount
  state.actions += 1
  state.history = [{ t: Date.now(), amount, reason: action }, ...state.history].slice(0, MAX_HISTORY)
  try {
    await hcSave(plugin, HC_KEY, state)
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('hb-town-bank-updated'))
  } catch (e) {
    console.warn('[HC] 小镇银行保存失败:', e)
    return 0
  }
  return amount
}

export const TOWN_BANK_DAILY_CAP = DAILY_CAP