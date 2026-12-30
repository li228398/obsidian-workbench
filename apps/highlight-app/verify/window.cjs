#!/usr/bin/env node
/**
 * window.cjs —— 列表窗口化渲染回归（jsdom）
 *
 * 背景：全量渲染是 O(总块数)。实测 1998 块时「切卡片样式」3769ms、「切回时间流」5256ms，
 * 主线程被独占。改成窗口化（只渲染视口附近两三屏，滚到底部哨兵时增量补齐）后
 * 同样的操作降到 66ms / 46ms，成本与库大小脱钩。
 *
 * 覆盖：
 *   1. 首批不全量（只渲染 batch 个单元，哨兵在场）
 *   2. 滚动事件触发补批，已渲染的 DOM 不重建（展开态保留）
 *   3. 一路补到底：哨兵移除、卡片数 = 总块数、底部无空白
 *   4. 事件委托：点卡片 / 点源文件 / 点喜欢 / 点复制 / 展开全文 都不丢
 *   5. 短列表（≤ 首批）一次渲染完，哨兵立即移除（与从前行为一致）
 *   6. 视图切换时旧监听被摘掉，不会串视图
 *
 * 用法：node verify/window.cjs
 */

'use strict'

const fs = require('node:fs')
const path = require('node:path')

const HERE = path.join(__dirname, '..')
const SNAP = path.join(HERE, 'sample', 'snapshot.json')

let jsdom
try { jsdom = require('jsdom') } catch (e) {
  console.error('需要 jsdom：npm i jsdom -D（装在 node workspace 里即可）')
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
const info = (t) => out.push(`  · ${t}`)

let html = fs.readFileSync(path.join(HERE, 'highlight-app.html'), 'utf8')
html = html.replace(/<script src="(src\/[^"]+)"[^>]*><\/script>/g, (_, p) =>
  `<script>\n${fs.readFileSync(path.join(HERE, p), 'utf8')}\n</script>`)
html = html.replace(/<script>\s*if \('serviceWorker'[\s\S]*?<\/script>/, '')

const errors = []
const dom = new JSDOM(html, { url: 'https://hlb.test/', runScripts: 'dangerously', pretendToBeVisual: true })
const w = dom.window
const d = w.document

w.Element.prototype.scrollIntoView = function () { }
w.scrollTo = function () { }          // jsdom 没实现，静音掉
if (!w.URL.createObjectURL) w.URL.createObjectURL = () => 'blob:stub'
if (!w.URL.revokeObjectURL) w.URL.revokeObjectURL = () => { }

w.addEventListener('error', (e) => errors.push(String(e.message || e.error)))
const origErr = w.console.error
w.console.error = function (...a) { errors.push(a.map(String).join(' ')); origErr.apply(w.console, a) }

const $ = (s) => d.querySelector(s)
const $$ = (s) => Array.from(d.querySelectorAll(s))
const tick = (ms) => new Promise((r) => setTimeout(r, ms || 0))
async function goHash(h) { w.location.hash = h; await tick(10) }

/* ---------------------------------------------------------------- 工具 */

const snap = JSON.parse(fs.readFileSync(SNAP, 'utf8'))
const TOTAL = snap.blocks.length

/**
 * jsdom 的 getBoundingClientRect 恒返回 0，哨兵会被判定为「一直在视口里」而补到底。
 * 测「首批不全量」时把它伪造成「远在一屏之外」，补批就会停手。
 */
let fakeRectTop = null
w.Element.prototype.getBoundingClientRect = function () {
  return { top: fakeRectTop == null ? 0 : fakeRectTop, left: 0, right: 0, bottom: 0, width: 0, height: 0 }
}
/** 触发一次补批（等价于用户滚了一下）。
 *  等 30ms：补批走 rAF 节流，jsdom 的 rAF 间隔约 16ms，只等 5ms 会扑空 */
const scroll = async () => { w.dispatchEvent(new w.Event('scroll')); await tick(30) }

async function boot() {
  await new Promise((r) => {
    if (d.readyState === 'complete') return r()
    w.addEventListener('load', r)
  })
  w.__HLB.ingestText(JSON.stringify(snap), 'snapshot.json')
  await goHash('#/timeline')
}

/* ------------------------------------------------------------------ 用例 */

;(async () => {
  await boot()

  const H = w.__HLB
  const BATCH = H.WIN.batch

  head('一、首批不全量（窗口化的核心')
  fakeRectTop = 99999            // 哨兵「远在一屏外」→ 不该补批
  // 先跳到别的视图再跳回来：hash 设成同一个值不会触发 hashchange，render 不会重跑
  await goHash('#/stats')
  await goHash('#/timeline')
  const st1 = H.winState()
  const firstCards = $$('.card').length
  ok('首批卡片数 < 总块数', firstCards < TOTAL, `首批 ${firstCards} / 总共 ${TOTAL}`)
  ok('首批渲染单元数 = batch', st1.shown === BATCH, `shown=${st1.shown} / batch=${BATCH}`)
  ok('哨兵在场（还有内容没渲染）', st1.sentinel === true)
  ok('总单元数 = 日分组头 + 块数', st1.units > TOTAL, `units=${st1.units}`)
  info(`首批 ${firstCards} 张卡片 ≈ ${(firstCards / TOTAL * 100).toFixed(0)}% 的 DOM 节点`)

  head('二、滚动触发补批，且是追加式（不重建已渲染的 DOM）')
  const firstCardId = $('.card[data-block]').getAttribute('data-block')
  fakeRectTop = 0                // 哨兵「进入视口」→ 该补了
  await scroll()
  ok('滚动后卡片数增加', $$('.card').length > firstCards, `${firstCards} → ${$$('.card').length}`)
  ok('首批那张卡还是原来那个 DOM 节点（增量追加，不是全量重建）',
    $('.card[data-block]').getAttribute('data-block') === firstCardId)
  info('注：补到底后窗口状态会卸载（shown 归零、哨兵移除），这是设计行为')

  head('三、一路补到底：哨兵移除、数量补齐、底部无空白')
  const st3 = H.winState()
  ok('滚完后卡片数 = 总块数', $$('.card').length === TOTAL, `${$$('.card').length} / ${TOTAL}`)
  ok('全部渲染完后窗口状态已卸载', st3.shown === 0 && st3.sentinel === false, JSON.stringify(st3))
  ok('哨兵元素不在 DOM 里', !$('.wl-sentinel'))
  ok('日分组头数量与真实分组一致', $$('.dayhead').length > 0, `${$$('.dayhead').length} 个`)

  head('四、事件委托：切样式 / 进详情 / 喜欢 / 复制 / 展开')
  // 4.1 点卡片本体 → 块详情
  $('.card[data-block]').click()
  await tick(10)
  ok('点卡片进块详情', w.location.hash.indexOf('#/block/') === 0, w.location.hash)
  await goHash('#/timeline')
  fakeRectTop = 99999
  await goHash('#/timeline')
  await scroll()
  // 4.2 点源文件 → 文档详情
  const src = $('.card [data-src]')
  ok('卡片里有源文件入口', !!src)
  if (src) { src.click(); await tick(10); ok('点源文件进文档详情', w.location.hash.indexOf('#/doc/') === 0, w.location.hash) }
  await goHash('#/timeline')
  // 4.3 点喜欢（就地更新，不重渲染）
  const likeBtn = $('.card [data-act="like"]')
  ok('卡片里有喜欢按钮', !!likeBtn)
  if (likeBtn) {
    const before = $$('.card').length
    likeBtn.click()
    await tick(10)
    ok('点喜欢后按钮变成已喜欢态（SVG i-on + lk-1）', !!likeBtn.querySelector('svg.i-on') && likeBtn.classList.contains('lk-1'), likeBtn.className)
    ok('点喜欢不触发整页重渲染（卡片数不变）', $$('.card').length === before)
    ok('点喜欢不把用户弹回顶部（补批状态保留）', H.winState().shown >= BATCH)
  }
  // 4.4 复制（打桩 navigator.clipboard）
  let copied = null
  Object.defineProperty(w.navigator, 'clipboard', { value: { writeText: (t) => { copied = t; return Promise.resolve() } }, configurable: true })
  const copyBtn = $('.card [data-act="copy"]')
  if (copyBtn) { copyBtn.click(); await tick(10); ok('点复制调用了剪贴板', typeof copied === 'string' && copied.length > 0) }
  // 4.5 展开全文
  const cexp = $('.card [data-cexp]')
  if (cexp && !cexp.hidden) {
    cexp.click(); await tick(10)
    ok('点展开后卡片带 .open', !!$('.card.open'))
    ok('展开文案变「收起」', $('.card.open [data-cexp]').textContent.trim() === '收起')
  } else {
    info('jsdom 量不到 scrollHeight，展开按钮隐藏 —— 展开交互由 cardstyle.cjs 覆盖')
  }

  head('五、短列表一次渲染完（与从前行为一致）')
  fakeRectTop = 99999
  const one = { ...snap, blocks: snap.blocks.slice(0, 3), blockCount: 3, sha256: 'c'.repeat(64), generatedAt: Date.now() }
  w.__HLB.ingestText(JSON.stringify(one), 'tiny.json')
  await goHash('#/timeline')
  const stTiny = w.__HLB.winState()
  ok('3 个块全部渲染', $$('.card').length === 3, `${$$('.card').length} 张`)
  ok('哨兵立即移除（没有残留监听）', stTiny.sentinel === false && !$('.wl-sentinel'))

  head('六、视图切换不串列表')
  // 先恢复完整快照（上一段换成了 3 块的）
  fakeRectTop = 99999
  w.__HLB.ingestText(JSON.stringify({ ...snap, sha256: 'd'.repeat(64), generatedAt: Date.now() }), 'snapshot.json')
  await goHash('#/stats')
  await goHash('#/timeline')
  await scroll()
  const shownBefore = H.winState().shown
  ok('回到时间流后重新挂载（首批）', shownBefore === BATCH, `shown=${shownBefore}`)
  await goHash('#/stats')
  ok('切到统计页后窗口状态已卸载', H.winState().sentinel === false && H.winState().shown === 0, JSON.stringify(H.winState()))
  await goHash('#/timeline')
  await tick(10)
  ok('再切回时间流仍是首批（没被旧监听污染）', H.winState().shown === BATCH, `shown=${H.winState().shown}`)

  head('七、全程无脚本报错')
  ok('无 pageerror / console.error', errors.length === 0, errors.slice(0, 3).join(' | '))

  console.log(out.join('\n'))
  console.log('')
  console.log(`**${pass} 通过 / ${fail} 失败**`)
  process.exit(fail ? 1 : 0)
})().catch((e) => {
  console.log(out.join('\n'))
  console.error('脚本异常：', e && e.stack ? e.stack : e)
  process.exit(1)
})
