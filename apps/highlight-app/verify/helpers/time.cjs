'use strict'
/**
 * verify/helpers/time.cjs —— 时间夹具 helper（App 1.4 P0）
 *
 * 回归脚本里的「今天 / 凌晨 / 最近几小时」类夹具禁止写死 `dayStart + 8h`：
 * 清晨或刚过零点运行时会把事件写到未来，被测代码按当前时刻过滤后出现假失败。
 * 统一用这里的 `pastWindow()` 生成「从今天起点到此刻之前」的安全时间窗口：
 *   - 默认尽量锚在当天 08:00，但不超过 now - leadMs；
 *   - 窗口跨度按可用过去时长收缩，保证所有点都落在 [当天 00:00, now] 内；
 *   - 刚过零点等极端时刻自动退化到极短窗口（跨度可为 0），仍不产生未来时间。
 */

function pad(n) {
  return String(n).padStart(2, '0')
}

/** 本地时间字符串 `YYYY-MM-DD HH:mm:ss`（与 ADB dumpsys / CSV 夹具格式一致） */
function localStr(ts) {
  const d = new Date(ts)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

/** 本地当天 00:00:00.000 的时间戳 */
function dayStartMs(ts) {
  return new Date(ts).setHours(0, 0, 0, 0)
}

/**
 * 生成一个完全落在「当天已过去时间」内的窗口。
 * @param {object} [opts]
 * @param {number} [opts.now=Date.now()] 当前时刻
 * @param {number} [opts.anchorHour=8] 希望锚定的本地小时（默认 08:00）
 * @param {number} [opts.leadMs=180000] 距离 now 至少留出的安全余量
 * @param {number} [opts.maxSpanMs=5400000] 窗口最大跨度（默认 90 分钟）
 * @param {number} [opts.minSpanMs=0] 窗口最小跨度（可用时间不足时仍不会越过 now）
 * @param {number} [opts.steps=3] 取点数量（含首尾）
 * @returns {{start:number,base:number,span:number,points:number[],at:(f:number)=>number}}
 */
function pastWindow(opts) {
  const o = opts || {}
  const now = Number.isFinite(o.now) ? o.now : Date.now()
  const start = dayStartMs(now)
  const anchorHour = Number.isFinite(o.anchorHour) ? o.anchorHour : 8
  const leadMs = Math.max(0, Number.isFinite(o.leadMs) ? o.leadMs : 3 * 60000)
  const maxSpanMs = Math.max(0, Number.isFinite(o.maxSpanMs) ? o.maxSpanMs : 90 * 60000)
  const minSpanMs = Math.max(0, Number.isFinite(o.minSpanMs) ? o.minSpanMs : 0)
  const steps = Math.max(1, Math.floor(Number.isFinite(o.steps) ? o.steps : 3))

  const safeUpper = Math.max(start, now - leadMs)
  const preferred = Math.min(start + anchorHour * 3600000, safeUpper)
  const base = Math.max(start, Math.min(preferred, now))

  // 收紧可用时长：至少留 1 秒余量（极端到不足 1 秒时直接给 0，绝不越过 now）
  const usable = Math.max(0, now - base - Math.min(1000, leadMs))
  let span = Math.max(0, Math.min(maxSpanMs, Math.floor(usable / 2)))
  if (span < minSpanMs && minSpanMs <= Math.max(0, now - base)) span = minSpanMs
  if (base + span > now) span = Math.max(0, now - base)

  const at = (fraction) => {
    const f = Math.max(0, Math.min(1, Number.isFinite(fraction) ? fraction : 0))
    return Math.min(now, base + Math.floor(span * f))
  }
  const points = []
  for (let i = 0; i < steps; i++) {
    points.push(at(steps === 1 ? 0 : i / (steps - 1)))
  }
  return { start, base, span, points, at }
}

module.exports = { pad, localStr, dayStartMs, pastWindow }
