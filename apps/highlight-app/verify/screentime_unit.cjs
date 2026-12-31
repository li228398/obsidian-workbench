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

/* ---------------- v3.3 双层蓄水池（月总池 → 每日水杯 + 8h 结余储蓄） ---------------- */

const mkView = (pairs) => {
  const out = {}
  Object.keys(pairs).forEach((k) => { out[k] = { hasData: true, metricMs: pairs[k] * MIN } })
  return out
}
const noDataDays = (keys) => { const o = {}; keys.forEach((k) => { o[k] = { hasData: false, metricMs: 0 } }); return o }

test('双层蓄水池：每日放水量 = 放水前月库剩水 ÷ 剩余天数，且完全不受「每日设定时长」影响', () => {
  const s = st.mergeSettings({ poolMonthTotalMin: 6000, poolCarryCapMin: 480, budgetWeekdayMin: 120, budgetWeekendMin: 120 })
  const s2 = st.mergeSettings({ poolMonthTotalMin: 6000, poolCarryCapMin: 480, budgetWeekdayMin: 600, budgetWeekendMin: 600 })
  // 10 月 1 日用量 4 小时（240 分）：首日放出 floor(6000/31)=193 分，超 47 分由月库补扣，月库剩 6000−240=5760 分
  const v = Object.assign(mkView({ '2026-10-01': 240 }), noDataDays(['2026-10-02']))
  const rA = st.monthSettlement(v, '2026-10', s, '2026-10-02', {})
  const rB = st.monthSettlement(v, '2026-10', s2, '2026-10-02', {})
  assert.equal(rA.today.grantMs, 192 * MIN) // floor(5760/30) = 192 分
  assert.equal(rB.today.grantMs, 192 * MIN) // 改每日打卡预算不影响蓄水池
  assert.equal(rA.poolBeforeTodayGrantMs, 5760 * MIN)
  assert.equal(rA.carryMs, 0)
  assert.equal(rA.poolConservationOk, true)
  assert.ok(rA.pendingSnapshot && rA.pendingSnapshot.grantMs === 192 * MIN)
})

test('双层蓄水池：今日放水每天只算一次快照，当天用量变化不重算今日额度', () => {
  const s = st.defaultSettings()
  const k0 = '2026-10-02'
  const v1 = Object.assign(mkView({ '2026-10-01': 180 }), mkView({ [k0]: 120 }))
  const r1 = st.monthSettlement(v1, '2026-10', s, k0, {})
  const ps = r1.pendingSnapshot
  const snaps = { [k0]: { grantMs: ps.grantMs, savedAt: ps.savedAt } }
  // 当天内用量从 2h 涨到 7h（超过今日放出额度）：今日放出额度快照保持不变，只有杯内剩余减少
  const v2 = Object.assign(mkView({ '2026-10-01': 180 }), mkView({ [k0]: 420 }))
  const r2 = st.monthSettlement(v2, '2026-10', s, k0, snaps)
  assert.equal(r2.pendingSnapshot, null)
  assert.equal(r2.today.grantMs, r1.today.grantMs)
  assert.equal(r2.today.cupRemainMs, r1.today.grantMs - 420 * MIN)
  assert.equal(r2.poolConservationOk, true) // 今天未收盘不参与过去结算守恒，过去日守恒不变
})

test('双层蓄水池：当日结余入储蓄池、第二天照常按剩余日均放水（不被昨天结余抵扣）', () => {
  const s = st.mergeSettings({ poolMonthTotalMin: 9000, poolCarryCapMin: 480 })
  // 10/1 用 50 分钟，首日放出 floor(9000/31)=290 分钟，结余 240 分钟全部存进储蓄池（<480 封顶）
  const v = Object.assign(mkView({ '2026-10-01': 50 }), noDataDays(['2026-10-02']))
  const r = st.monthSettlement(v, '2026-10', s, '2026-10-02', {})
  assert.equal(r.carryMs, 240 * MIN)
  assert.equal(r.poolBeforeTodayGrantMs, (9000 - 50) * MIN - 240 * MIN) // R = 8710 分（240 分在储蓄池 C 里）
  assert.equal(r.today.grantMs, 290 * MIN) // floor(8710/30) = 290 分，正常放水
  assert.equal(r.poolConservationOk, true)
})

test('双层蓄水池：结余储蓄池蓄满 8 小时（480 分）后不再补入，多余结余回流月总池且账实守恒', () => {
  const s = st.mergeSettings({ poolMonthTotalMin: 9000, poolCarryCapMin: 480 })
  // 10/1 用 60 分钟 → 结余 230 分入储蓄池（C=230）；10/2 剩 18 分钟 → 结余 280 分，其中 250 分补满 480，30 分回流月库
  const v = mkView({ '2026-10-01': 60, '2026-10-02': 18, '2026-10-03': 100, '2026-10-04': 20 })
  const r = st.monthSettlement(v, '2026-10', s, '2026-10-04', {})
  assert.equal(r.carryMs, 480 * MIN, '储蓄池严格封顶 8 小时（480 分）')
  assert.equal(r.carryCappedDays >= 1, true, '记录到了满 8h 后不再补入的天数')
  // 月初满水 9000 = 当前月库剩水 R + 储蓄池 C + 过去已结算用量（60+18+100 = 178）
  assert.equal(r.poolConservationOk, true)
  assert.equal(r.poolBeforeTodayGrantMs, (9000 - 178 - 480) * MIN)
  // 默认参数 poolCarryCapMin 即 480（8 小时）
  assert.equal(st.defaultSettings().poolCarryCapMin, 480)
})

test('双层蓄水池：超支先用结余储蓄池补水，储蓄不够再由月总池垫付；试算只演示不改账本', () => {
  const s = st.mergeSettings({ poolMonthTotalMin: 3100, poolCarryCapMin: 480 })
  // 10/1 用 10 分（grant=100），结余 90 分进储蓄池；R=3000。10/2 grant=floor(3000/30)=100，用 130 分 → 超 30 分由储蓄池补（C 剩 60），月库只少放出的 100
  const v = mkView({ '2026-10-01': 10, '2026-10-02': 130, '2026-10-03': 200 })
  const r = st.monthSettlement(v, '2026-10', s, '2026-10-03', {})
  assert.equal(r.carryMs, 60 * MIN)
  assert.equal(r.poolBeforeTodayGrantMs, 2900 * MIN)
  assert.equal(r.today.grantMs, 100 * MIN) // floor(2900/29)=100
  assert.equal(r.today.cupRemainMs, -100 * MIN) // 今日已用 200，超今日放出 100
  assert.equal(r.today.previewCarryCoverMs, 60 * MIN) // 预览储蓄池可补 60 分
  const sim = st.poolSimulate(r, 50) // 试算再多用 50 分（总 250，超今日放出 150）
  assert.equal(sim.cupRemainMs, -150 * MIN)
  assert.equal(sim.carryUsedMs, 60 * MIN)
  assert.equal(sim.poolExtraMs, 90 * MIN) // 剩余 90 分需月总池垫付
  assert.equal(sim.refilling, true)
  // 试算不改真实值
  assert.equal(r.carryMs, 60 * MIN)
  assert.equal(r.poolConservationOk, true)
})

test('双层蓄水池：过去无记录日不放水、不结算，不白扣月库也不白送结余；跨月互不串账；每日放水按「月预算日均」封顶', () => {
  const s = st.mergeSettings({ poolMonthTotalMin: 9000, poolCarryCapMin: 480 })
  const v = mkView({ '2026-10-05': 60 }) // 10/1~10/4 全无记录
  const r = st.monthSettlement(v, '2026-10', s, '2026-10-06', {})
  // 10/1~10/4 不放水不动水账（grant=0）；10/5 有记录：原剩余日均 floor(9000/27)=333 分，
  // 2026-12-31 起按月预算日均封顶 floor(9000/31)=290 分（多出来的 43 分留在月库），用 60 分，结余 230 分入储蓄池 C
  assert.equal(r.dailyCapMs, 290 * MIN)
  assert.equal(r.poolBeforeTodayGrantMs, (9000 - 290) * MIN) // 8710 分（10/6 放水前月库剩水）
  assert.equal(r.carryMs, 230 * MIN)
  assert.equal(r.days[4].grantMs, 290 * MIN)
  assert.equal(r.days[0].settled, false)
  assert.equal(r.days[0].grantMs, 0)
  assert.equal(r.days[4].settled, true)
  assert.equal(r.poolConservationOk, true)
  // 月末最后一天也不会把整月余水一次全放完：10/31 放水 ≤ 月预算日均
  const vEnd = mkView({ '2026-10-01': 30 })
  const rEnd = st.monthSettlement(vEnd, '2026-10', s, '2026-10-31', {})
  assert.ok(rEnd.today.grantMs <= rEnd.dailyCapMs, '月末放水封顶在月预算日均之内，实际=' + rEnd.today.grantMs / MIN + ' 分')
  assert.ok(rEnd.today.tomorrowGrantMs === 0 || rEnd.today.tomorrowGrantMs <= rEnd.dailyCapMs)
  // 浏览上个月（10 月）时 `today` 降级快照为月末口径、不产生 pendingSnapshot
  const rPrev = st.monthSettlement(v, '2026-10', s, '2026-11-15', {})
  assert.equal(rPrev.isCurrentMonth, false)
  assert.equal(rPrev.pendingSnapshot, null)
})

test('月信息/跨月切换与月历打卡汇总：闰年 2 月、周一开头、自动与手动分开计数', () => {
  const mi = st.monthInfo('2028-02')
  assert.equal(mi.daysInMonth, 29)
  assert.equal(st.shiftMonthKey('2028-01', 1), '2028-02')
  assert.equal(st.shiftMonthKey('2028-01', -1), '2027-12')
  const stMap = {
    '2026-10-01': { pass: true, source: 'auto' },
    '2026-10-02': { pass: true, source: 'manual' },
    '2026-10-03': { pass: false },
  }
  const cs = st.monthCheckinSummary(stMap, '2026-10', '2026-10-05')
  assert.equal(cs.passDays, 2)
  assert.equal(cs.autoDays, 1)
  assert.equal(cs.manualDays, 1)
  assert.equal(cs.elapsedDays, 5)
})

test('校准防归零与今日进行中保护：负向偏移不把清晨短时长减成 0，未结算日不进打卡率', () => {
  const settings = st.mergeSettings({ metric: 'effective', anchorBasis: 'screenOn', calibMode: 'auto-offset', budgetWeekdayMin: 360 })
  const rawToday = { date: '2026-12-31', screenOnMs: 78 * MIN, effectiveMs: 76 * MIN, glanceMs: 0, otherMs: 2 * MIN, nightMs: 0, unlocks: 5, appMs: {}, timeline: [{ s: 0, e: 78 * MIN, k: 'active' }], hasData: true }
  const v = st.calibratedView(rawToday, null, settings, { offsetMs: -80 * MIN, pairs: 4 }, '2026-12-31')
  assert.ok(v.metricMs > 35 * MIN, '1h16m 有效时长不能被 -80m 偏移减成 0，实际=' + v.metricMs)
  // 今天的 provisional 达标状态不应计入月打卡率分母，无数据日也不计入
  const stMap = {
    '2026-12-29': { pass: true, hasData: true, source: 'auto', provisional: false },
    '2026-12-30': { pass: false, hasData: true, source: 'auto', provisional: false },
    '2026-12-31': { pass: true, hasData: true, source: 'auto', provisional: true },
  }
  const cs = st.monthCheckinSummary(stMap, '2026-12', '2026-12-31')
  assert.equal(cs.ratedDays, 2)
  assert.equal(cs.passDays, 1)
  assert.equal(cs.passRatePct, 50)
})

test('双层蓄水池闭环：结余今晚入储蓄后的明早月库/储蓄/明日放水与明日真实重放分毫不差', () => {
  const s = st.mergeSettings({ poolMonthTotalMin: 9000, poolCarryCapMin: 480 })
  const kToday = '2026-10-05', kNext = '2026-10-06'
  const v = mkView({ '2026-10-01': 225, '2026-10-02': 230, '2026-10-03': 235, '2026-10-04': 240, [kToday]: 60 })
  const r0 = st.monthSettlement(v, '2026-10', s, kToday, {})
  const snaps = { [kToday]: { grantMs: r0.today.grantMs, savedAt: Date.now() } }
  const r = st.monthSettlement(v, '2026-10', s, kToday, snaps)
  assert.ok(r.today.previewToCarryMs > 0, '今日有结余可存')
  assert.equal(r.today.previewBackMs, 0)
  // 明天真实重放（无论明天用多少，明早放水前月库与重放前储蓄已固定）
  const vNext = Object.assign({}, v, mkView({ [kNext]: 25 }))
  const rn = st.monthSettlement(vNext, '2026-10', s, kNext, snaps)
  assert.equal(rn.poolBeforeTodayGrantMs, r.today.previewPoolCloseMs, '明早放水前月库与今晚预测一致')
  assert.equal(rn.carryMs, r.today.previewCarryCloseMs, '明早储蓄池存水与今晚预测一致')
  assert.equal(rn.today.grantMs, r.today.tomorrowGrantMs, '明日预计放出与明日实际放出完全一致')
  assert.equal(rn.poolConservationOk, true)
})

test('双层蓄水池闭环：超支先抽储蓄再月库垫付，今晚预测与明日真实重放精确一致', () => {
  const s = st.mergeSettings({ poolMonthTotalMin: 4000, poolCarryCapMin: 480 })
  // 先攒约 60 分储蓄，再让今天大超支耗尽储蓄并动用月库垫付
  const v = mkView({ '2026-10-01': 10, '2026-10-02': 10, '2026-10-03': 10, '2026-10-04': 30, '2026-10-05': 900 })
  const kToday = '2026-10-05', kNext = '2026-10-06'
  const r0 = st.monthSettlement(v, '2026-10', s, kToday, {})
  const snaps = { [kToday]: { grantMs: r0.today.grantMs, savedAt: Date.now() } }
  const r = st.monthSettlement(v, '2026-10', s, kToday, snaps)
  assert.ok(r.today.liveCarryInMs > 0 && r.today.livePoolInMs > 0, `储蓄补=${r.today.liveCarryInMs / MIN}分 月库垫=${r.today.livePoolInMs / MIN}分`)
  const vNext = Object.assign({}, v, mkView({ [kNext]: 40 }))
  const rn = st.monthSettlement(vNext, '2026-10', s, kNext, snaps)
  assert.equal(rn.poolBeforeTodayGrantMs, r.today.previewPoolCloseMs)
  assert.equal(rn.carryMs, r.today.previewCarryCloseMs)
  assert.equal(rn.today.grantMs, r.today.tomorrowGrantMs)
  assert.equal(rn.poolConservationOk, true)
  assert.ok(rn.carryMs === 0, '储蓄被抽干后明日储蓄归零')
})

test('双层蓄水池闭环：储蓄已满 8h 时今晚结余全部回流月总库且不丢水', () => {
  const s = st.mergeSettings({ poolMonthTotalMin: 9000, poolCarryCapMin: 480 })
  // 连续 3 天极低用量攒满 480 分储蓄（首日放出 290，10/2 结余 ~283，10/3 结余 ~290 → 480 封顶）
  const v = mkView({ '2026-10-01': 5, '2026-10-02': 5, '2026-10-03': 5, '2026-10-04': 60, '2026-10-05': 40 })
  const kToday = '2026-10-05', kNext = '2026-10-06'
  const r0 = st.monthSettlement(v, '2026-10', s, kToday, {})
  const snaps = { [kToday]: { grantMs: r0.today.grantMs, savedAt: Date.now() } }
  const r = st.monthSettlement(v, '2026-10', s, kToday, snaps)
  assert.equal(r.carryMs, 480 * MIN, '今日开盘前储蓄已满 8h')
  assert.ok(r.today.previewBackMs > 0 && r.today.previewToCarryMs === 0, '满罐后不再补入储蓄，多余回流月库')
  const vNext = Object.assign({}, v, mkView({ [kNext]: 50 }))
  const rn = st.monthSettlement(vNext, '2026-10', s, kNext, snaps)
  assert.equal(rn.poolBeforeTodayGrantMs, r.today.previewPoolCloseMs)
  assert.equal(rn.carryMs, 480 * MIN)
  assert.equal(rn.today.grantMs, r.today.tomorrowGrantMs)
  assert.equal(rn.poolConservationOk, true)
})

test('双层蓄水池：过去日有放水快照时优先按当日快照结算，改月总池参数不追溯改写历史放水', () => {
  const s1 = st.mergeSettings({ poolMonthTotalMin: 9000 })
  const s2 = st.mergeSettings({ poolMonthTotalMin: 12000 })
  const snaps = { '2026-10-01': { grantMs: 150 * MIN, savedAt: 1 } }
  const v = mkView({ '2026-10-01': 100, '2026-10-02': 90 })
  const r1 = st.monthSettlement(v, '2026-10', s1, '2026-10-03', snaps)
  const r2 = st.monthSettlement(v, '2026-10', s2, '2026-10-03', snaps)
  assert.equal(r1.days[0].grantMs, 150 * MIN)
  assert.equal(r2.days[0].grantMs, 150 * MIN, '改 M 不改写 10/1 已存快照放水额')
  assert.equal(r1.poolConservationOk, true)
  assert.equal(r2.poolConservationOk, true)
})

test('作息与睡前节律：均值只算有事件时间线的天，统计睡前 1 小时与夜间超量天数', () => {
  const todayKey = '2026-12-31'
  const settings = st.mergeSettings({ sleepStart: '23:30', sleepEnd: '07:00', sleepLimitMin: 30 })
  const vMap = {}
  // 构造 12/30 有 40m 夜间使用 + 睡前窗口 30m，12/31 有 10m 夜间；12/29 为 daily-summary 空时间线不应计入均值
  vMap['2026-12-30'] = {
    hasData: true, metricMs: 400 * MIN, nightMs: 40 * MIN, unlocks: 20, maxContinuousMs: 90 * MIN,
    timeline: [
      { s: (22 * 60 + 30) * MIN, e: (23 * 60) * MIN, k: 'active' },
      { s: (23 * 60 + 40) * MIN, e: (24 * 60) * MIN, k: 'active' }, // 跨午夜截断部分
    ],
  }
  vMap['2026-12-31'] = {
    hasData: true, metricMs: 200 * MIN, nightMs: 10 * MIN, unlocks: 10, maxContinuousMs: 60 * MIN,
    timeline: [{ s: (22 * 60 + 45) * MIN, e: (23 * 60 + 15) * MIN, k: 'active' }], // 22:30–23:30 内重叠 30m
  }
  vMap['2026-12-29'] = { hasData: true, metricMs: 300 * MIN, nightMs: 0, timeline: [] }
  const r = st.sleepRhythmSummary(vMap, settings, todayKey)
  assert.equal(r.eventDays, 2, '只统计有事件时间线的 2 天')
  assert.equal(Math.round(r.nightAvgMs / MIN), 25, '夜间日均 (40+10)/2 = 25m')
  assert.equal(Math.round(r.bedtimeAvgMs / MIN), 30, '睡前窗口日均 (30+30)/2 = 30m')
  assert.equal(r.nightOverDays, 1, '仅 12/30 夜间超过 30 分钟')
  assert.equal(r.maxContPeakMs, 90 * MIN)
})

test('每周节奏对比：均值按有数据日、达标只算已结算日、找出涨降最多的 App', () => {
  const todayKey = '2026-12-31' // 近 7 天 12/25..12/31；前 7 天 12/18..12/24
  const vMap = {}, sMap = {}
  const keysCur = st.recentDayKeys(todayKey, 7)
  keysCur.forEach((k, i) => {
    const isToday = k === todayKey
    vMap[k] = { hasData: true, metricMs: (isToday ? 60 : 300) * MIN, nightMs: 20 * MIN, apps: [{ pkg: 'a', ms: (i % 2 ? 120 : 60) * MIN }] }
    sMap[k] = { pass: true, hasData: !isToday, source: 'auto' } // 今天也设 pass 但不应计入已结算
  })
  st.recentDayKeys('2026-12-24', 7).forEach((k, i) => {
    vMap[k] = { hasData: true, metricMs: (i < 5 ? 360 : 0) * MIN, nightMs: 10 * MIN, apps: i < 5 ? [{ pkg: 'a', ms: 30 * MIN }] : [] }
    if (i < 5) sMap[k] = { pass: i % 2 === 0, hasData: true, source: 'auto' } // 5 个已结算日中 3 个达标
  })
  const r = st.weekCompareSummary(vMap, sMap, {}, todayKey)
  assert.equal(r.cur.dataDays, 7)
  assert.equal(r.cur.rated, 6, '近 7 天只统计 6 个已结算日（不含今天）')
  assert.equal(r.cur.pass, 6)
  assert.equal(r.prev.rated, 5)
  assert.equal(r.prev.pass, 3)
  assert.equal(r.movers[0].pkg, 'a')
  assert.ok(r.movers[0].deltaMs > 0, '应用 a 日均上涨应排第一')
  // 回归：前一周只有日汇总（无 App 明细）时不产生 NaN、也不误报「全部涨了很多」，标记 appCompareReady=false
  const vMap2 = Object.assign({}, vMap)
  st.recentDayKeys('2026-12-24', 7).forEach((k) => { vMap2[k] = { hasData: true, metricMs: 360 * MIN, nightMs: 10 * MIN, apps: [] } })
  const r2 = st.weekCompareSummary(vMap2, sMap, {}, todayKey)
  assert.equal(r2.appCompareReady, false)
  assert.deepEqual(r2.movers, [], '缺 App 明细周不误算 NaN movers')
})

console.log(`\nscreentime_unit: ${pass} pass / ${fail} fail`)
process.exit(fail ? 1 : 0)
