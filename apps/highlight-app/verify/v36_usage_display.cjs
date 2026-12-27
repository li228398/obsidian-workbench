#!/usr/bin/env node
/**
 * v36 使用次数展示 + 待递交队列清空（2026-11-05）
 *
 * 补两个 v35 遗留缺口：
 *   一、App 消费 blocks[].meta.usageCount / lastUsedAt（全局次数，插件重算发布）
 *   二、本机次数（hlb:cite 台账）与全局次数**并排展示、不叠加**
 *   三、清空「已导出」的待递交事件：导出前按钮禁用；只删到上次导出时刻，导出后新增的保留；
 *      清空不动本机使用统计、不动卡片与正文
 *
 * 用法：NODE_PATH=<node workspace/node_modules> node verify/v36_usage_display.cjs
 */
'use strict'

const fs = require('node:fs')
const path = require('node:path')

const HERE = path.join(__dirname, '..')
const SNAP = path.join(HERE, 'sample', 'snapshot.plugin.json')

let jsdom
try { jsdom = require('jsdom') } catch (e) {
  console.error('需要 jsdom：NODE_PATH 指向 node workspace/node_modules')
  process.exit(2)
}
const { JSDOM } = jsdom

let pass = 0, fail = 0
const out = []
const ok = (name, cond, extra) => {
  if (cond) { pass++; out.push(`  ✅ ${name}${extra ? '  ' + extra : ''}`) }
  else { fail++; out.push(`  ❌ ${name}${extra ? '  ' + extra : ''}`) }
}
const head = (t) => out.push('', `## ${t}`)

// 脚本全部内联（14 个 script 都是 defer，jsdom 不会去拉相对路径的外部文件）
let html = fs.readFileSync(path.join(HERE, 'highlight-app.html'), 'utf8')
html = html.replace(/<script src="(src\/[^"]+)"[^>]*><\/script>/g, (_, p) =>
  `<script>\n${fs.readFileSync(path.join(HERE, p), 'utf8')}\n</script>`)
html = html.replace(/<script>\s*if \('serviceWorker'[\s\S]*?<\/script>/, '')

const errors = []
const dom = new JSDOM(html, { url: 'https://hlb.test/?nodemo=1', runScripts: 'dangerously', pretendToBeVisual: true })
const w = dom.window
const d = w.document
w.Element.prototype.scrollIntoView = function () { }
w.scrollTo = function () { }
w.HTMLElement.prototype.scrollTo = function () { }
if (!w.URL.createObjectURL) w.URL.createObjectURL = () => 'blob:stub'
if (!w.URL.revokeObjectURL) w.URL.revokeObjectURL = () => { }
Object.defineProperty(w.navigator, 'clipboard', {
  value: { writeText: () => Promise.resolve() }, configurable: true,
})
w.HTMLAnchorElement.prototype.click = function () { }
w.addEventListener('error', (e) => errors.push(String(e.message || e.error)))
const $ = (s) => d.querySelector(s)
const tick = (ms) => new Promise((r) => setTimeout(r, ms || 0))
const goHash = async (h) => { w.location.hash = h; await tick(60) }
const flat = (s) => String(s || '').replace(/\s+/g, '')

;(async () => {
  await new Promise((r) => { if (d.readyState === 'complete') r(); else w.addEventListener('load', r) })
  await tick(30)
  const S = w.__HLB.S
  const store = w.HL.store

  const sampleText = fs.readFileSync(SNAP, 'utf8')
  const sample = JSON.parse(sampleText)
  const usedBlock = sample.blocks.find((b) => Number(b.meta && b.meta.usageCount) > 0)
  const zeroBlock = sample.blocks.find((b) => !Number(b.meta && b.meta.usageCount) && b.id !== usedBlock.id)

  head('一、全局次数：快照 meta 里本来就有，App 必须真的读它')
  ok('样例里存在 usageCount>0 的块', !!usedBlock, usedBlock ? `${usedBlock.id} = ${usedBlock.meta.usageCount}` : '')
  ok('样例里存在 usageCount=0 的块（对照组）', !!zeroBlock, zeroBlock ? zeroBlock.id : '')

  w.__HLB.ingestText(sampleText, 'snapshot.plugin.json')
  await tick(120)

  const gN = Number(usedBlock.meta.usageCount)
  await goHash('#/block/' + encodeURIComponent(usedBlock.id))
  const detail = flat($('#main').textContent)
  ok('详情页出现「全局 N 次」', detail.includes('全局' + gN + '次'), `期望 全局${gN}次`)
  ok('详情页同时给出「本机」这一行（此时为 0 次）', detail.includes('本机0次'))
  ok('详情页标明全局口径由插件重算发布', detail.includes('插件重算') && detail.includes('随快照发布'))

  head('二、统计页：全局 + 本机并排，不做加法')
  store.pushCite({ id: usedBlock.id, mode: 'copy', ts: Date.now() - 5000 })
  store.pushCite({ id: usedBlock.id, mode: 'quote', ts: Date.now() - 4000 })
  store.pushCite({ id: zeroBlock.id, mode: 'copy', ts: Date.now() - 3000 })
  await goHash('#/stats')
  await tick(60)

  const rowUsed = d.querySelector(`.stcite[data-goto="${usedBlock.id}"]`)
  ok('高频榜里能找到这张卡', !!rowUsed)
  const cellUsed = flat(rowUsed && rowUsed.textContent)
  ok(`同一张卡显示「${gN} 全局 · 2 本机」`, cellUsed.includes(gN + '全局·2本机'), cellUsed)
  ok('没有把两边相加（不出现 ' + (gN + 2) + ' 全局）', !cellUsed.includes((gN + 2) + '全局'))

  const rowZero = d.querySelector(`.stcite[data-goto="${zeroBlock.id}"]`)
  ok('全局为 0 的卡也进榜（本机刚用过）', !!rowZero)
  ok('全局 0 时只显示「1 本机」，不摆一个假 0 全局',
    !!rowZero && flat(rowZero.textContent).includes('1本机') && !flat(rowZero.textContent).includes('0全局'),
    rowZero ? flat(rowZero.textContent) : '')

  const statsText = flat($('#main').textContent)
  ok('统计页给出两套口径的说明', statsText.includes('插件按（草稿·卡片·模式）重算') && statsText.includes('含还没合并进插件的部分'))
  ok('统计页仍保留本机动作分布', /本机动作分布/.test(statsText))

  head('三、清空待递交队列：只清「已导出」的那批')
  await goHash('#/draft')
  await tick(60)

  ok('有「清空已导出」按钮', !!$('#dw-usage-clear'))
  ok('还没导出过 → 按钮禁用', $('#dw-usage-clear').disabled === true)
  ok('还没导出过 → exportedAt 为空', store.loadUsageExportedAt() === 0)

  const before = store.loadUsageEvents().length
  ok('本机已有待递交事件', before >= 3, String(before))

  $('#dw-usage').click()
  await tick(40)
  const at = store.loadUsageExportedAt()
  ok('导出后记下导出时刻', at > 0, String(at))
  ok('导出后按钮可用', $('#dw-usage-clear').disabled === false)
  ok('按钮文案带条数', /清空已导出（\d+ 条）/.test($('#dw-usage-clear').textContent), $('#dw-usage-clear').textContent)

  // 导出之后继续用：这条必须活下来
  store.pushUsageEvent({ draftId: 'app-test-newer', cardIds: [zeroBlock.id], mode: 'quote', ts: at + 1000 })
  const keep = store.clearUsageEvents(at)
  ok('清空后只剩「导出之后新增」的那条', keep.length === 1 && keep[0].draftId === 'app-test-newer', JSON.stringify(keep.map((x) => x.draftId)))
  ok('清空不动本机使用台账（citeLog 仍有 3 条）', store.loadCiteLog().length === 3, String(store.loadCiteLog().length))
  ok('清空后卡片仍在快照里', !!S.byId.get(usedBlock.id))

  const all = store.clearUsageEvents()
  ok('无参调用仍可全清（向后兼容）', all.length === 0 && store.loadUsageEvents().length === 0)

  head('四、版本一致性')
  const sw = fs.readFileSync(path.join(HERE, 'service-worker.js'), 'utf8')
  const appSrc = fs.readFileSync(path.join(HERE, 'src', 'app.js'), 'utf8')
  const { readVersion, isAtLeast } = require('./version.cjs')
  const { ver: appVer, cache: cacheVer } = readVersion(HERE)
  ok('app.js SW_VER 与 service-worker CACHE 同版本', appVer === cacheVer, `${appVer} / ${cacheVer}`)
  // v1.0 起走语义化比较：Number('1.0') 会变成 1，旧写法会假失败
  ok('版本不低于 v36', isAtLeast(appVer, 'v36'), appVer)

  ok('全程没有运行时报错', errors.length === 0, errors.join(' | '))

  console.log(out.join('\n'))
  console.log(`\n- 结果：${pass} 通过 / ${fail} 失败`)
  process.exit(fail ? 1 : 0)
})().catch((e) => {
  console.error('测试自身崩了：', e)
  process.exit(2)
})
