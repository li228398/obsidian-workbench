#!/usr/bin/env node
/**
 * updates_noop.cjs —— 镜像更新：纯格式/时间戳重写不刷空卡片（jsdom）
 *
 * 用户 2026-11-04：「测试镜像更新是否有问题」
 *
 * 真实场景：插件升级或大版本重导出时，常会重写镜像文件——
 * 指纹 sha256、generatedAt 都变了，但块正文一个字没动。
 * 老逻辑会把这种「零变化」也记成一条「块内容无变化」的卡片，
 * 把「镜像更新」视图刷得全是空白条目，真变化被淹没。
 *
 * 本脚本验证：
 *   ① 基线 1 条
 *   ② 纯格式变更（内容/文件都没动，只换 sha + gen）→ 不新增卡片，仍是 1 条
 *   ③ 接着真来一次内容变化 → 正常记第 2 条（证明抑制只针对无变化，不动真变化）
 *   ④ 视图里只有基线那张卡
 *
 * 用法：node verify/updates_noop.cjs
 */

'use strict'

const fs = require('node:fs')
const path = require('node:path')
const HERE = path.join(__dirname, '..')
const SNAP = path.join(HERE, 'sample', 'snapshot.json')

let jsdom
try { jsdom = require('jsdom') } catch (e) {
  console.error('需要 jsdom'); process.exit(2)
}
const { JSDOM } = jsdom

let pass = 0, fail = 0
const out = []
const ok = (name, cond, extra) => {
  if (cond) { pass++; out.push(`  ✅ ${name}${extra ? '  ' + extra : ''}`) }
  else { fail++; out.push(`  ❌ ${name}${extra ? '  ' + extra : ''}`) }
}
const head = (t) => out.push('', `## ${t}`)

let html = fs.readFileSync(path.join(HERE, 'highlight-app.html'), 'utf8')
html = html.replace(/<script src="(src\/[^"]+)"[^>]*><\/script>/g, (_, p) =>
  `<script>\n${fs.readFileSync(path.join(HERE, p), 'utf8')}\n</script>`)
html = html.replace(/<script>\s*if \('serviceWorker'[\s\S]*?<\/script>/, '')

const errors = []
const dom = new JSDOM(html, { url: 'https://hlb.test/', runScripts: 'dangerously', pretendToBeVisual: true })
const w = dom.window, d = w.document
w.Element.prototype.scrollIntoView = function () {}
if (!w.URL.createObjectURL) w.URL.createObjectURL = () => 'blob:stub'
if (!w.URL.revokeObjectURL) w.URL.revokeObjectURL = () => { }
w.addEventListener('error', (e) => errors.push(String(e.message || e.error)))
const origErr = w.console.error
w.console.error = function (...a) { errors.push(a.map(String).join(' ')); origErr.apply(w.console, a) }

const $ = (s) => d.querySelector(s)
const $$ = (s) => Array.from(d.querySelectorAll(s))
const tick = (ms) => new Promise((r) => setTimeout(r, ms || 0))
const wait = () => new Promise((r) => { if (d.readyState === 'complete') return r(); w.addEventListener('load', r) })
const log = () => JSON.parse(w.localStorage.getItem('hlb:updates') || '[]')
const goHash = async (h) => { w.location.hash = h; await tick(10) }

;(async () => {
  await wait(); await tick(20)
  const text = fs.readFileSync(SNAP, 'utf8')

  head('① 基线')
  w.HL.store.clearUpdates()
  w.__HLB.ingestText(text, 'snapshot.json'); await tick(20)
  ok('记下 1 条基线', log().length === 1 && log()[0].first === true, `${log().length} 条`)

  head('② 纯格式/时间戳重写（内容、文件都没动，只换 sha + gen）')
  const o = JSON.parse(text)
  o.sha256 = 'a'.repeat(64)
  o.generatedAt = (o.generatedAt || Date.now()) + 999999
  w.__HLB.ingestText(JSON.stringify(o), 'snapshot.json'); await tick(20)
  ok('未新增卡片（仍是 1 条基线）', log().length === 1, `${log().length} 条`)
  await goHash('#/updates')
  ok('镜像更新视图只有基线那张卡', $$('.upd-card').length === 1, `${$$('.upd-card').length} 张`)
  ok('视图里没有「块内容无变化」的卡片', !/块内容无变化/.test($('#main').textContent))

  head('③ 紧接着真来一次内容变化 → 正常记第 2 条')
  const n = JSON.parse(text)
  n.blocks.push({ id: 'hl-real-change', content: '真的变化', title: '变化', contentHash: 'real'.repeat(8) })
  n.sha256 = 'b'.repeat(64)
  n.generatedAt = (n.generatedAt || Date.now()) + 1999999
  n.blockCount = n.blocks.length
  w.__HLB.ingestText(JSON.stringify(n), 'snapshot.json'); await tick(20)
  ok('新增第 2 条（真变化不被抑制）', log().length === 2, `${log().length} 条`)
  ok('第 2 条确实是新增 1 块', log()[0].addN === 1, `+${log()[0] && log()[0].addN}`)

  head('④ 运行期错误')
  ok('全程无未捕获错误', errors.length === 0, errors.slice(0, 3).join(' | '))

  console.log(out.join('\n'))
  console.log('')
  console.log(`- 结果：**${pass} 通过 / ${fail} 失败**`)
  process.exit(fail ? 1 : 0)
})()
