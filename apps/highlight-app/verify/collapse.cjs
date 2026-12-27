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

;(async () => {
  await new Promise((r) => { if (d.readyState === 'complete') return r(); w.addEventListener('load', r) })
  await tick(20)
  const text = fs.readFileSync(SNAP, 'utf8')
  w.__HLB.ingestText(text, 'snapshot.json')
  await tick(20)

  // ---- 文件流：展开 / 收起 ----
  await goHash('#/files')
  const fi = $('.fileitem')
  const fp = fi.getAttribute('data-path')
  console.log('初始 expandedFiles 大小:', w.__HLB.S.expandedFiles.size)
  fi.click(); await tick(10)
  const afterExpand = { size: w.__HLB.S.expandedFiles.size, has: w.__HLB.S.expandedFiles.has(fp), blocks: $$('.fileblocks .card').length }
  console.log('展开后:', JSON.stringify(afterExpand))
  // 再次点击同一个 fileitem 头部收起
  $('.fileitem').click(); await tick(10)
  const afterCollapse = { size: w.__HLB.S.expandedFiles.size, has: w.__HLB.S.expandedFiles.has(fp), blocks: $$('.fileblocks .card').length }
  console.log('收起后:', JSON.stringify(afterCollapse))
  console.log('>>> 文件流收起是否生效:', afterCollapse.has === false && afterCollapse.blocks === 0)

  // 用 toggle 按钮展开再收起
  $('.fileitem [data-ftoggle]').click(); await tick(10)
  const tExpand = w.__HLB.S.expandedFiles.has(fp)
  $('.fileitem [data-ftoggle]').click(); await tick(10)
  const tCollapse = w.__HLB.S.expandedFiles.has(fp)
  console.log('>>> toggle 按钮 展开/收起:', tExpand, '/', tCollapse, '| 收起是否生效:', tCollapse === false)

  // ---- 增量流：下钻到文件层，展开 / 收起 ----
  await goHash('#/incr')
  $$('.incritem')[0].click(); await tick(10)
  $$('.incritem')[0].click(); await tick(10)
  $$('.incritem')[0].click(); await tick(10)
  const ig = $('.incgroup')
  const key = ig.querySelector('[data-itoggle]').getAttribute('data-itoggle')
  ig.querySelector('[data-itoggle]').click(); await tick(10)
  const iExpand = w.__HLB.S.expandedIncr.has(key) && $$('.incblocks .card').length > 0
  ig.querySelector('[data-itoggle]').click(); await tick(10)
  const iCollapse = w.__HLB.S.expandedIncr.has(key) === false && $$('.incblocks .card').length === 0
  console.log('>>> 增量流 toggle 展开:', iExpand, '| 收起:', iCollapse)

  process.exit(0)
})().catch((e) => { console.error('异常:', e); process.exit(1) })
