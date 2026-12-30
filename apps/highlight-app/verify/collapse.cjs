#!/usr/bin/env node
'use strict'
// 专门复现「文件流 / 增量流 分组展开后能否收起」
const fs = require('node:fs')
const path = require('node:path')
const HERE = path.join(__dirname, '..')
const SNAP = path.join(HERE, 'sample', 'snapshot.json')
const jsdom = require('jsdom')
const { JSDOM } = jsdom

let html = fs.readFileSync(path.join(HERE, 'highlight-app.html'), 'utf8')
html = html.replace(/<script src="(src\/[^"]+)"[^>]*><\/script>/g, (_, p) =>
  `<script>\n${fs.readFileSync(path.join(HERE, p), 'utf8')}\n</script>`)
html = html.replace(/<script>\s*if \('serviceWorker'[\s\S]*?<\/script>/, '')

const dom = new JSDOM(html, { url: 'https://hlb.test/', runScripts: 'dangerously', pretendToBeVisual: true })
const w = dom.window, d = w.document
w.Element.prototype.scrollIntoView = function () {}
if (!w.URL.createObjectURL) w.URL.createObjectURL = () => 'blob:stub'
if (!w.URL.revokeObjectURL) w.URL.revokeObjectURL = () => {}
const $ = (s) => d.querySelector(s)
const $$ = (s) => Array.from(d.querySelectorAll(s))
const tick = (ms) => new Promise((r) => setTimeout(r, ms || 0))
const goHash = async (h) => { w.location.hash = h; await tick(10) }

let pass = 0, fail = 0
const ok = (name, cond, extra) => {
  if (cond) { pass++; console.log('  ✅ ' + name + (extra ? '  ' + extra : '')) }
  else { fail++; console.log('  ❌ ' + name + (extra ? '  ' + extra : '')) }
}

;(async () => {
  await new Promise((r) => { if (d.readyState === 'complete') return r(); w.addEventListener('load', r) })
  await tick(20)
  w.__HLB.ingestText(fs.readFileSync(SNAP, 'utf8'), 'snapshot.json')
  await tick(40)

  // ---- 按文档流：行点击与 toggle 按钮展开 / 收起 ----
  await goHash('#/files?mode=doc')
  const fi = $('.fileitem')
  ok('按文档流渲染 .fileitem', !!fi)
  const fp = fi.getAttribute('data-path')
  fi.click(); await tick(20)
  ok('点行身展开文件块', w.__HLB.S.expandedFiles.has(fp) && $$('.fileblocks .card').length > 0)
  $('.fileitem').click(); await tick(20)
  ok('再点行身收起（expandedFiles 清除且无残留块 DOM）', !w.__HLB.S.expandedFiles.has(fp) && $$('.fileblocks').length === 0)
  $('[data-ftoggle="' + fp + '"]').click(); await tick(20)
  ok('点 toggle 按钮展开', w.__HLB.S.expandedFiles.has(fp) && $$('.fileblocks .card').length > 0)
  $('[data-ftoggle="' + fp + '"]').click(); await tick(20)
  ok('再点 toggle 按钮收起', !w.__HLB.S.expandedFiles.has(fp) && $$('.fileblocks').length === 0)

  // ---- 按增量流：年/月/日切换 + 当日文档 .incgroup 展开收起 ----
  const incrTab = $('[data-flow-mode="incr"]')
  ok('文件流有「按增量」切换按钮', !!incrTab)
  incrTab.click(); await tick(40)
  ok('按增量模式渲染年/月/日导航', $$('[data-incr-year]').length > 0 && $$('[data-incr-month]').length > 0 && $$('.incr-day').length > 0)
  ok('默认选中有新增的当日并渲染文档行 .incgroup', $$('.incgroup').length > 0, `${$$('.incgroup').length} 行`)
  const days = $$('.incr-day')
  if (days.length > 1) {
    const targetDay = days[1].getAttribute('data-incr-day')
    days[1].click(); await tick(40)
    ok('点另一天后选中态切换', w.__HLB.S.incrDay === targetDay, `incrDay=${w.__HLB.S.incrDay}`)
  }
  const ig = $('.incgroup')
  const key = ig.getAttribute('data-key')
  const ib = ig.querySelector('[data-itoggle]')
  ib.click(); await tick(20)
  ok('增量文档 toggle 展开当日高亮块', w.__HLB.S.expandedIncr.has(key) && $$('.incblocks .card').length > 0)
  $('.incgroup [data-itoggle]').click(); await tick(20)
  ok('增量文档 toggle 再点收起', !w.__HLB.S.expandedIncr.has(key) && $$('.incblocks').length === 0)

  console.log(`\n—— 结果：${pass} 通过 / ${fail} 失败`)
  process.exit(fail ? 1 : 0)
})().catch((e) => { console.error('异常:', e); process.exit(1) })
