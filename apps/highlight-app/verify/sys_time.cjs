#!/usr/bin/env node
/**
 * sys_time.cjs —— 「系统（小米同源）日汇总时长为准」口径测试（Node 直接跑，无需浏览器/jsdom）
 *
 * 覆盖（2026-12-31 用户拍板：能拿到系统日汇总就以它为准，事件推算不准）：
 *  1. rhythm-store.ingestDailySummary：所有合法日期都写入 sys 账本（含已有精细事件的日子），
 *     日子挂 sysMs；无事件日仍补一条 daily-summary 日汇总兜底；超范围/非正数被忽略；重开 store 仍在。
 *  2. screentime.calibratedView：有 sysMs 时 corrApplied='sys-total'、metricMs = sysMs（同基准直接取），
 *     应用排行按比例缩放；锚点优先于系统日汇总；系统日汇总优先于 auto-offset 智能偏移。
 *  3. 只有系统日汇总、没有事件明细的日子也算 hasData（不进打卡分母的旧规则由 dayCheckInStatus 决定）。
 *
 * 用法：node verify/sys_time.cjs
 */
'use strict'

const assert = require('node:assert/strict')
require('../src/screentime.js')
const st = globalThis.HL.screentime
require('../src/rhythm-store.js')
const rsMod = globalThis.HL.rhythmStore

let pass = 0, fail = 0
function test(name, fn) {
  try { fn(); pass++; console.log('  ✅ ' + name) }
  catch (e) { fail++; console.error('  ❌ ' + name + '\n    ' + (e && e.stack || e)) }
}
const MIN = 60000
const mkLs = () => {
  const m = new Map()
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }
}
const NOW = new Date(2026, 11, 31, 12, 0, 0).getTime() // 2026-12-31 12:00 本地

console.log('=== sys_time：系统日汇总时长为准 ===')

test('ingestDailySummary：所有日期进 sys 账本（含精细事件日）、空日补兜底、越界忽略、可持久化', () => {
  const ls = mkLs()
  const store = rsMod.createStore(ls)
  const T = st.TYPE
  store.ingestEvents([
    { t: new Date(2026, 11, 30, 9, 0, 0).getTime(), type: T.SCREEN_ON, pkg: '' },
    { t: new Date(2026, 11, 30, 9, 2, 0).getTime(), type: T.RESUMED, pkg: 'com.a' },
    { t: new Date(2026, 11, 30, 9, 20, 0).getTime(), type: T.PAUSED, pkg: 'com.a' },
    { t: new Date(2026, 11, 30, 9, 20, 0).getTime(), type: T.SCREEN_OFF, pkg: '' },
  ], NOW - 24 * 3600 * 1000)
  const before = store.days()['2026-12-30']
  assert.ok(before && before.eventCount > 0, '事件日有精细汇总')
  const r = store.ingestDailySummary({
    '2026-12-30': 5 * 60 * MIN, // 与事件推算（20 分）不同：以系统为准
    '2026-12-29': 7 * 60 * MIN, // 无事件日 → 兜底 daily-summary
    '2026-12-31': 3 * 60 * MIN,
    '2027-01-05': 90 * MIN, // 未来日忽略
    '2026-11-01': 90 * MIN, // 超过 31 天忽略
    '2026-12-28': 0, // 非正数忽略
  }, NOW)
  const sys = store.sysTotals()
  assert.equal(sys['2026-12-30'], 5 * 60 * MIN)
  assert.equal(sys['2026-12-29'], 7 * 60 * MIN)
  assert.equal(sys['2026-12-31'], 3 * 60 * MIN)
  assert.equal(sys['2027-01-05'], undefined)
  assert.equal(sys['2026-11-01'], undefined)
  assert.equal(sys['2026-12-28'], undefined)
  const days = store.days()
  assert.equal(days['2026-12-30'].sysMs, 5 * 60 * MIN, '精细事件日也挂 sysMs')
  assert.equal(days['2026-12-30'].eventCount > 0, true, '精细事件日保留事件明细（用于分布/排行）')
  assert.equal(days['2026-12-29'].source, 'daily-summary', '无事件日仍补兜底日汇总')
  assert.equal(days['2026-12-29'].sysMs, 7 * 60 * MIN)
  assert.ok(r.sysDays >= 3)
  // 重新建 store（同一存储）→ sys 账本与 sysMs 仍在
  const store2 = rsMod.createStore(ls)
  assert.equal(store2.days()['2026-12-30'].sysMs, 5 * 60 * MIN)
  assert.equal(store2.sysTotals()['2026-12-29'], 7 * 60 * MIN)
  // 导出 / 导入带 sys
  const ex = JSON.parse(store2.exportText())
  assert.equal(ex.sys['2026-12-30'], 5 * 60 * MIN)
  const store3 = rsMod.createStore(mkLs())
  store3.importText(JSON.stringify(ex), 'replace')
  assert.equal(store3.days()['2026-12-31'].sysMs, 3 * 60 * MIN)
  // 清空也会清掉 sys 账本
  store3.clearAll()
  assert.deepEqual(store3.sysTotals(), {})
})

test('calibratedView：有 sysMs 时以系统日汇总为准（sys-total），优先于智能偏移，应用按时长比例缩放', () => {
  const raw = {
    date: '2026-12-30', screenOnMs: 9 * 60 * MIN, effectiveMs: 8 * 60 * MIN, glanceMs: 0, otherMs: 0, nightMs: 0,
    unlocks: 10, sessions: 0, maxContinuousMs: 0,
    appMs: { 'com.a': 6 * 60 * MIN, 'com.b': 3 * 60 * MIN }, timeline: [{ s: 0, e: 9 * 60 * MIN, k: 'active' }],
    hasData: true, eventCount: 4, sysMs: 6 * 60 * MIN,
  }
  const s = st.mergeSettings({ metric: 'screenOn', anchorBasis: 'screenOn', calibMode: 'auto-offset' })
  const v = st.calibratedView(raw, null, s, { offsetMs: -90 * MIN, pairs: 5 }, '2026-12-30')
  assert.equal(v.corrApplied, 'sys-total')
  assert.equal(v.metricMs, 6 * 60 * MIN, '直接取系统日汇总，不再按 -90 分偏移扣减')
  assert.equal(v.sysMs, 6 * 60 * MIN)
  assert.equal(v.hasData, true)
  const a = v.apps.find((x) => x.pkg === 'com.a')
  assert.equal(a.ms, 4 * 60 * MIN, '应用排行按 6h/9h 比例缩放')
  // 有效使用口径（与基准同口径时也直接取系统值；不同基准时按比例缩放）
  const vEff = st.calibratedView(raw, null, st.mergeSettings({ metric: 'effective', anchorBasis: 'effective' }), null, '2026-12-30')
  assert.equal(vEff.metricMs, 6 * 60 * MIN)
  const vCross = st.calibratedView(raw, null, st.mergeSettings({ metric: 'effective', anchorBasis: 'screenOn' }), null, '2026-12-30')
  assert.equal(Math.round(vCross.metricMs), Math.round(8 * 60 * MIN * (6 / 9)), '亮屏基准×有效指标：按比例同步缩放')
  // 锚点仍然最优先
  const vAnc = st.calibratedView(raw, 5 * 60, s, null, '2026-12-30')
  assert.equal(vAnc.corrApplied, 'direct-anchor')
  assert.equal(vAnc.metricMs, 5 * 60 * MIN)
})

test('calibratedView：只有系统日汇总、没有事件明细的日子也按系统值参与（hasData=true）', () => {
  const s = st.mergeSettings({ metric: 'effective', anchorBasis: 'screenOn', calibMode: 'auto-offset' })
  const v = st.calibratedView({ date: '2026-12-29', hasData: false, sysMs: 4 * 60 * MIN }, null, s, { offsetMs: -60 * MIN, pairs: 3 }, '2026-12-29')
  assert.equal(v.corrApplied, 'sys-total')
  assert.equal(v.metricMs, 4 * 60 * MIN)
  assert.equal(v.hasData, true)
  // 没系统汇总也没事件的日子照旧无数据
  const v0 = st.calibratedView({ date: '2026-12-28', hasData: false }, null, s, null, '2026-12-28')
  assert.equal(v0.hasData, false)
  assert.equal(v0.corrApplied, 'none')
})

console.log(`\nsys_time: ${pass} pass / ${fail} fail`)
process.exit(fail ? 1 : 0)
