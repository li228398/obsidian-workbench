#!/usr/bin/env node
'use strict'
/**
 * time_fixture.cjs —— 时间夹具 helper 护栏（App 1.4 P0）
 * 验证 verify/helpers/time.cjs 在午夜、凌晨、早八、中午、深夜等时刻生成的窗口
 * 始终落在 [当天 00:00, now] 内、单调不降，且正常时段有非零跨度。
 * 用法：node verify/time_fixture.cjs
 */
const { localStr, dayStartMs, pastWindow } = require('./helpers/time.cjs')

let pass = 0
let fail = 0
const ok = (name, cond, extra) => {
  if (cond) pass++
  else {
    fail++
    console.error('FAIL', name, extra || '')
  }
}

const cases = [
  ['午夜整点', new Date(2027, 0, 2, 0, 0, 0, 0).getTime()],
  ['午夜后 0.5 秒', new Date(2027, 0, 2, 0, 0, 0, 500).getTime()],
  ['午夜后 5 秒', new Date(2027, 0, 2, 0, 0, 5, 0).getTime()],
  ['午夜后 2 分钟', new Date(2027, 0, 2, 0, 2, 0, 0).getTime()],
  ['凌晨 3 点', new Date(2027, 0, 2, 3, 0, 0, 0).getTime()],
  ['早上 8 点整', new Date(2027, 0, 2, 8, 0, 0, 0).getTime()],
  ['上午 8:30', new Date(2027, 0, 2, 8, 30, 0, 0).getTime()],
  ['中午 12 点', new Date(2027, 0, 2, 12, 0, 0, 0).getTime()],
  ['深夜 23:59:59', new Date(2027, 0, 2, 23, 59, 59, 0).getTime()],
]

for (const [label, now] of cases) {
  const start = dayStartMs(now)
  const win = pastWindow({ now })
  ok(`${label}：base 不早于当天 0 点`, win.base >= start, `${win.base} < ${start}`)
  ok(`${label}：base 不晚于 now`, win.base <= now, `${win.base} > ${now}`)
  ok(`${label}：所有取点都在 [0 点, now]`, win.points.length === 3 && win.points.every((p) => p >= start && p <= now), JSON.stringify(win.points))
  ok(`${label}：取点单调不降`, win.points.every((p, i) => i === 0 || p >= win.points[i - 1]), JSON.stringify(win.points))
  ok(`${label}：localStr 格式固定为 YYYY-MM-DD HH:mm:ss`, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(localStr(win.points[0])), localStr(win.points[0]))
  if (now - start >= 10 * 60000) {
    ok(`${label}：正常时段窗口跨度 > 0`, win.span > 0, String(win.span))
    ok(`${label}：末点不晚于 now`, win.points[win.points.length - 1] <= now)
  }
  if (now - start < 1000) {
    ok(`${label}：不足 1 秒时不生成未来时间（跨度退化为 0）`, win.span === 0 && win.points.every((p) => p <= now))
  }
}

// 自定义 anchorHour / steps / maxSpanMs 生效且仍不越过 now
const noon = new Date(2027, 0, 2, 12, 0, 0, 0).getTime()
const custom = pastWindow({ now: noon, anchorHour: 20, maxSpanMs: 30 * 60000, steps: 5 })
ok('custom：anchorHour 超过当前时刻时自动落到 now 之前', custom.base <= noon - 3 * 60000)
ok('custom：steps=5 返回 5 个点且不越过 now', custom.points.length === 5 && custom.points.every((p) => p <= noon))
ok('custom：maxSpanMs 限制生效', custom.span <= 30 * 60000, String(custom.span))
ok('custom：at(0) / at(1) 落在 base 与末点', custom.at(0) === custom.base && custom.at(1) === custom.points[4])

// 默认锚定 08:00 附近：中午运行 base 应为当天 08:00
const noonWin = pastWindow({ now: noon })
ok('noon：默认锚定当天 08:00', noonWin.base === dayStartMs(noon) + 8 * 3600000, new Date(noonWin.base).toString())

console.log(`time_fixture: ${pass} pass / ${fail} fail`)
process.exit(fail ? 1 : 0)
