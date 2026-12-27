#!/usr/bin/env node
/**
 * screentime_unit.cjs —— 屏幕时长纯函数引擎单元测试（Node 直接跑，无需浏览器/jsdom）
 * 用法：node verify/screentime_unit.cjs
 */
'use strict'

const assert = require('node:assert/strict')
// 仓库根 package.json 为 type:module，UMD 在 ESM 加载时会挂到 globalThis.HL 上
require('../src/screentime.js')
const st = globalThis.HL.screentime

let pass = 0, fail = 0
function test(name, fn) {
  try { fn(); pass++; console.log('  ✅ ' + name) }
  catch (e) { fail++; console.error('  ❌ ' + name + '\n    ' + (e && e.stack || e)) }
}

const D0 = new Date(2026, 11, 26, 0, 0, 0).getTime() // 2026-12-26 00:00 本地
const D1 = new Date(2026, 11, 27, 0, 0, 0).getTime() // 2026-12-27 00:00 本地
const at = (base, h, m = 0, s = 0) => base + ((h * 60 + m) * 60 + s) * 1000
const T = st.TYPE
const ev = (t, type, pkg = '') => ({ t, type, pkg })
const M = st.TYPE.SCREEN_ON * 0 + 60000 // 1 分钟毫秒数（可读性）
const MIN = 60000
const now = new Date(2026, 11, 28, 12, 0, 0).getTime()

function conservation(r) {
  assert.ok(r.effectiveMs >= 0 && r.glanceMs >= 0 && r.otherMs >= 0)
  assert.equal(r.screenOnMs, r.effectiveMs + r.glanceMs + r.otherMs, '物理亮屏必须等于有效+瞥屏+其它之和')
  assert.ok(r.effectiveMs <= r.screenOnMs)
}

test('跨午夜状态带入：23:30 亮屏用 A，次日 00:30 息屏，两天各算各的不丢不重', () => {
  const evs = [
    ev(at(D0, 23, 30), T.SCREEN_ON),
    ev(at(D0, 23, 30), T.KEYGUARD_HIDDEN),
    ev(at(D0, 23, 30), T.RESUMED, 'com.tencent.mm'),
    ev(at(D1, 0, 30), T.SCREEN_OFF),
    ev(at(D1, 0, 30), T.KEYGUARD_SHOWN),
  ]
  const d0 = st.computeDay(evs, '2026-12-26', { nowMs: now })
  const d1 = st.computeDay(evs, '2026-12-27', { nowMs: now })
  assert.equal(d0.effectiveMs, 30 * MIN)
  assert.equal(d1.effectiveMs, 30 * MIN)
  assert.equal(d0.nightMs, 30 * MIN) // 23:30 起属于睡眠时段 23:30-07:00
  assert.equal(d1.nightMs, 30 * MIN) // 00:00-00:30 属于当天凌晨睡眠窗口
  conservation(d0); conservation(d1)
})

test('息屏终结前台：22:00 打开 App 后无 PAUSED，22:20 息屏，绝不会把整夜算进去', () => {
  const evs = [
    ev(at(D1, 22, 0), T.SCREEN_ON),
    ev(at(D1, 22, 0), T.RESUMED, 'tv.danmaku.bili'),
    ev(at(D1, 22, 20), T.SCREEN_OFF),
    // 夜间 App 后台恢复或系统事件但无 SCREEN_INTERACTIVE
    ev(at(D1, 23, 0), T.RESUMED, 'com.android.systemui'),
    ev(at(D1 + 5, 8, 0), T.RESUMED, 'tv.danmaku.bili'),
  ]
  const r = st.computeDay(evs, '2026-12-27', { nowMs: now })
  assert.equal(r.screenOnMs, 20 * MIN)
  assert.equal(r.effectiveMs, 20 * MIN)
  conservation(r)
})

test('锁屏瞥一眼不计入有效使用：亮屏未解锁 40s 计入 glanceMs，解锁后 5 分钟计入 effectiveMs', () => {
  const evs = [
    ev(at(D1, 8, 0), T.SCREEN_ON),
    ev(at(D1, 8, 0), T.KEYGUARD_SHOWN),
    ev(at(D1, 8, 0, 40), T.KEYGUARD_HIDDEN),
    ev(at(D1, 8, 5, 40), T.SCREEN_OFF),
  ]
  // 锁屏态无 type 1 或前台是 SystemUI：把 App resumed 放在解锁后
  evs.push(ev(at(D1, 8, 0, 45), T.RESUMED, 'com.tencent.mm'))
  evs.sort((a, b) => a.t - b.t)
  const r = st.computeDay(evs, '2026-12-27', { nowMs: now })
  assert.equal(r.screenOnMs, Math.round(5 * MIN + 40 * 1000))
  assert.equal(r.glanceMs, 40000)
  assert.equal(r.effectiveMs, 5 * MIN - 5000) // 08:00:40 解锁到 08:00:45 App resumed 之间 5s 前台未定，落入 otherMs
  assert.equal(r.otherMs, 5000)
  assert.equal(r.unlocks, 1)
  assert.equal(r.unlockEstimated, false)
  conservation(r)
})

test('同包多 Activity onPause/onResume 交叉与 type 23 延迟上报：不重复累加，不侵蚀下一个 App', () => {
  const evs = [
    ev(at(D1, 10, 0), T.SCREEN_ON),
    ev(at(D1, 10, 0), T.KEYGUARD_HIDDEN),
    ev(at(D1, 10, 0), T.RESUMED, 'com.tencent.mm'),
    ev(at(D1, 10, 3), T.PAUSED, 'com.tencent.mm'),
    ev(at(D1, 10, 3), T.RESUMED, 'com.tencent.mm'), // 微信内部从聊天切到小程序 Activity
    ev(at(D1, 10, 6), T.PAUSED, 'com.tencent.mm'),  // onPause 后无 type 1，10:20 才切到淘宝
    ev(at(D1, 10, 20), T.RESUMED, 'com.taobao.taobao'),
    ev(at(D1, 10, 21), T.STOPPED, 'com.tencent.mm'), // 迟到的 onStop 若配对会重叠 1 分钟
    ev(at(D1, 10, 25), T.SCREEN_OFF),
  ]
  const r = st.computeDay(evs, '2026-12-27', { nowMs: now })
  assert.equal(r.appMs['com.tencent.mm'], 20 * MIN, '微信前台应按连续片段算 20 分钟')
  assert.equal(r.appMs['com.taobao.taobao'], 5 * MIN, '淘宝 10:20-10:25 算 5 分钟')
  assert.equal(r.effectiveMs, 25 * MIN)
  conservation(r)
})

test('分屏双 App 交替 RESUMED：前台槽位唯一，两 App 时长之和 ≤ 有效使用 ≤ 物理亮屏', () => {
  const evs = [
    ev(at(D1, 14, 0), T.SCREEN_ON),
    ev(at(D1, 14, 0), T.KEYGUARD_HIDDEN),
    ev(at(D1, 14, 0), T.RESUMED, 'com.tencent.mm'),
    ev(at(D1, 14, 5), T.RESUMED, 'md.obsidian'),
    ev(at(D1, 14, 10), T.RESUMED, 'com.tencent.mm'),
    ev(at(D1, 14, 15), T.SCREEN_OFF),
  ]
  const r = st.computeDay(evs, '2026-12-27', { nowMs: now })
  assert.equal(r.appMs['com.tencent.mm'], 10 * MIN)
  assert.equal(r.appMs['md.obsidian'], 5 * MIN)
  conservation(r)
})

test('重复事件去重 + 极短瞬切过滤（<3s）且不破坏时间恒等式', () => {
  const raw = [
    [at(D1, 9, 0), 15, ''], [at(D1, 9, 0), 15, ''],
    [at(D1, 9, 0), 18, ''],
    [at(D1, 9, 0), 1, 'com.tencent.mm'],
    [at(D1, 9, 10), 1, 'com.taobao.taobao'],
    [at(D1, 9, 10, 1.5), 1, 'com.tencent.mm'], // 1.5s 瞬切，应合并回微信
    [at(D1, 9, 20), 16, ''],
  ]
  const r = st.computeDay(raw, '2026-12-27', { nowMs: now, minSessionSec: 3 })
  assert.equal(r.screenOnMs, 20 * MIN)
  assert.equal(r.appMs['com.tencent.mm'], 20 * MIN)
  assert.equal(r.appMs['com.taobao.taobao'], undefined)
  conservation(r)
})

test('桌面/SystemUI 不计入有效应用时长，但算入物理亮屏并体现在 otherMs', () => {
  const evs = [
    ev(at(D1, 12, 0), T.SCREEN_ON),
    ev(at(D1, 12, 0), T.KEYGUARD_HIDDEN),
    ev(at(D1, 12, 0), T.RESUMED, 'com.tencent.mm'),
    ev(at(D1, 12, 10), T.RESUMED, 'com.miui.home'),
    ev(at(D1, 12, 13), T.RESUMED, 'com.android.systemui'),
    ev(at(D1, 12, 14), T.SCREEN_OFF),
  ]
  const r = st.computeDay(evs, '2026-12-27', { nowMs: now })
  assert.equal(r.effectiveMs, 10 * MIN)
  assert.equal(r.screenOnMs, 14 * MIN)
  assert.equal(r.otherMs, 4 * MIN)
  conservation(r)
})

test('小米锚点与智能偏移校准：原始亮屏多算 90 分钟，锚点差值中位数自动扣减，直接对照日精确匹配', () => {
  const mkRaw = (dateKey, h) => {
    const base = st.dayStartMs(dateKey)
    return st.computeDay([
      ev(base + 8 * 3600000, T.SCREEN_ON),
      ev(base + 8 * 3600000, T.KEYGUARD_HIDDEN),
      ev(base + 8 * 3600000, T.RESUMED, 'com.tencent.mm'),
      ev(base + (8 + h) * 3600000, T.SCREEN_OFF),
    ], dateKey, { nowMs: now })
  }
  const days = { '2026-12-24': mkRaw('2026-12-24', 6), '2026-12-25': mkRaw('2026-12-25', 6), '2026-12-26': mkRaw('2026-12-26', 6) }
  const anchors = { '2026-12-24': 270, '2026-12-25': 265, '2026-12-26': 272 } // 小米 4.5h，原始 6h → 差 -90min 左右
  const settings = st.mergeSettings({ metric: 'screenOn', anchorBasis: 'screenOn', calibMode: 'auto-offset' })
  const auto = st.computeAutoOffset(days, anchors, settings)
  assert.equal(auto.pairs, 3)
  assert.equal(auto.offsetMs, -90 * MIN, '中位数偏移应约为 -90 分钟')

  // 直接有锚点的 12-24：精确等于小米显示 270 分钟
  const v24 = st.calibratedView(days['2026-12-24'], 270, settings, auto)
  assert.equal(v24.metricMs, 270 * MIN)
  assert.equal(v24.corrApplied, 'direct-anchor')
  assert.equal(v24.corrMs, -90 * MIN)

  // 没有锚点的今天：应用智能偏移 -90 分钟
  const d27 = mkRaw('2026-12-27', 6)
  const v27 = st.calibratedView(d27, null, settings, auto)
  assert.equal(v27.metricMs, 270 * MIN)
  assert.equal(v27.corrApplied, 'auto-offset')
  assert.equal(v27.rawMetricMs, 360 * MIN)
})

test('clean 口径剔除豁免应用（电话/地图）而不污染原始 effectiveMs', () => {
  const evs = [
    ev(at(D1, 9, 0), T.SCREEN_ON), ev(at(D1, 9, 0), T.KEYGUARD_HIDDEN),
    ev(at(D1, 9, 0), T.RESUMED, 'com.android.dialer'),
    ev(at(D1, 9, 30), T.RESUMED, 'com.ss.android.ugc.aweme'),
    ev(at(D1, 10, 30), T.SCREEN_OFF),
  ]
  const raw = st.computeDay(evs, '2026-12-27', { nowMs: now })
  const s = st.mergeSettings({ metric: 'clean' })
  const v = st.calibratedView(raw, null, s, null)
  assert.equal(v.effectiveMs, 90 * MIN)
  assert.equal(v.metricMs, 60 * MIN)
})

test('节律判定：预算 + 睡眠规则、正向文案、手动打卡覆盖、今天未达标不清连续天数', () => {
  const s = st.mergeSettings({ metric: 'effective', budgetWeekdayMin: 300, sleepLimitMin: 20, enableSleepRule: true })
  const good = { date: '2026-12-26', hasData: true, hasEvents: true, metricMs: 240 * MIN, nightMs: 5 * MIN, unlocks: 20 }
  const bad = { date: '2026-12-27', hasData: true, hasEvents: true, metricMs: 400 * MIN, nightMs: 50 * MIN, unlocks: 80 }
  const a = st.evaluateAuto(good, s, false)
  assert.equal(a.pass, true)
  assert.ok(a.tip.length > 8)
  const b = st.dayCheckInStatus(bad, s, false, { status: 'done', at: now })
  assert.equal(b.pass, true)
  assert.equal(b.source, 'manual')
  const statuses = {
    '2026-12-27': { pass: false }, // 今天还没达标
    '2026-12-26': { pass: true },
    '2026-12-25': { pass: true },
  }
  assert.equal(st.calcStreak(statuses, '2026-12-27'), 2)
})

test('ADB dumpsys 文本解析：支持 ISO 时间、type=1 数字与 12 小时制时间，忽略无关 type', () => {
  const txt = [
    'DUMP OF SERVICE usagestats:',
    'user=0 Last 24 hour events',
    'time="2026-12-27 09:00:00" type=SCREEN_INTERACTIVE',
    'time="2026-12-27 09:00:00" type=ACTIVITY_RESUMED package=com.tencent.mm',
    'time="12/27/2026, 9:00:00 am" type=KEYGUARD_HIDDEN package=com.android.systemui',
    'time="2026-12-27 09:30:00" type=NOTIFICATION_INTERRUPTION package=com.foo',
    'time="2026-12-27 09:30:00" type=SCREEN_NON_INTERACTIVE',
  ].join('\n')
  const r = st.parseAdbText(txt)
  assert.equal(r.events.length, 4, '应保留 15/1/18/16 四条事件，过滤通知事件')
  const d = st.computeDay(r.events, '2026-12-27', { nowMs: now })
  assert.equal(d.effectiveMs, 30 * MIN)

  const csv = 'date,totalMin\n2026-12-25,280\n2026-12-26,310\n'
  const c = st.parseCsvText(csv)
  assert.equal(c.anchors['2026-12-25'], 280)
  assert.equal(c.anchors['2026-12-26'], 310)
})

test('平滑折线：null 断线分段、渐变面积、非过冲控制点、vector-effect 防拉伸、预算虚线', () => {
  const r = st.smoothLineChart({
    points: [
      { label: '1', valueMs: 0 }, { label: '2', valueMs: 60 * MIN }, { label: '3', valueMs: null },
      { label: '4', valueMs: 120 * MIN }, { label: '5', valueMs: 90 * MIN },
    ],
    budgetMs: 180 * MIN, gradId: 'testg',
  })
  assert.equal(r.segments, 2)
  assert.ok(r.svg.includes('vector-effect="non-scaling-stroke"'))
  assert.ok(r.svg.includes('linearGradient'))
  assert.ok(r.svg.includes('预算'))
  assert.ok(!r.svg.includes('!important'))
})

test('时段热力矩阵：按星期×2h 聚合且不超总时长', () => {
  const v = {
    '2026-12-26': st.computeDay([
      ev(at(D0, 21, 10), T.SCREEN_ON), ev(at(D0, 21, 10), T.KEYGUARD_HIDDEN),
      ev(at(D0, 21, 10), T.RESUMED, 'com.tencent.mm'), ev(at(D0, 21, 50), T.SCREEN_OFF),
    ], '2026-12-26', { nowMs: now }),
  }
  const hm = st.rhythmHeatmap(v, '2026-12-27', 14)
  assert.equal(hm.grid.length, 7)
  assert.equal(hm.grid[6][10], 40 * MIN) // 周六 21-22 时段（bucket 10 = 20-22）
  assert.equal(hm.peakLabel, '20:00–22:00')
})

console.log(`\nscreentime_unit: ${pass} pass / ${fail} fail`)
process.exit(fail ? 1 : 0)
