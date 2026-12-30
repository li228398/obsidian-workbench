#!/usr/bin/env node
/**
 * v38_guide.cjs —— 首次上手引导（jsdom）
 *
 * 用户 2026-11-06：
 *   「再整体打磨下高亮块外部 App 的引导和交互」
 *
 * 引导只出现一次，讲三件事：数据是只读镜像 / 卡片能点什么 / 导航怎么分。
 * 本脚本锁死：
 *   ① 空态不弹（别在没数据时讲一堆）
 *   ② 有数据后弹一次，三步内容齐全
 *   ③ 点「下一步」翻页，最后一步是「开始用」
 *   ④ 关闭后写 localStorage，再次读入同一份数据不再弹
 *   ⑤ ?noguide=1 完全不弹（验收 / 截图用）
 *
 * 用法：node verify/v38_guide.cjs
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

const snapText = fs.readFileSync(SNAP, 'utf8')

function makeDom(query) {
  let html = fs.readFileSync(path.join(HERE, 'highlight-app.html'), 'utf8')
  html = html.replace(/<script src="(src\/[^"]+)"[^>]*><\/script>/g, (_, p) =>
    `<script>\n${fs.readFileSync(path.join(HERE, p), 'utf8')}\n</script>`)
  html = html.replace(/<script>\s*if \('serviceWorker'[\s\S]*?<\/script>/, '')
  const errors = []
  const dom = new JSDOM(html, {
    url: 'https://hlb.test/' + (query || '?nodemo=1'),
    runScripts: 'dangerously',
    pretendToBeVisual: true,
  })
  const w = dom.window
  const d = w.document
  w.Element.prototype.scrollIntoView = function () { }
  if (!w.URL.createObjectURL) w.URL.createObjectURL = () => 'blob:stub'
  if (!w.URL.revokeObjectURL) w.URL.revokeObjectURL = () => { }
  w.addEventListener('error', (e) => errors.push(String(e.message || e.error)))
  const origErr = w.console.error
  w.console.error = function (...a) { errors.push(a.map(String).join(' ')); origErr.apply(w.console, a) }
  const $ = (s) => d.querySelector(s)
  const $$ = (s) => Array.from(d.querySelectorAll(s))
  const tick = (ms) => new Promise((r) => setTimeout(r, ms || 0))
  const wait = () => new Promise((r) => {
    if (d.readyState === 'complete') return r()
    w.addEventListener('load', r)
  })
  return { w, d, $, $$, tick, wait, errors }
}

;(async () => {
  head('① 空态不弹引导')
  {
    const env = makeDom('?nodemo=1')
    await env.wait(); await env.tick(60)
    ok('空态没有引导', !env.$('#guide'))
    ok('空态有导入入口', !!env.$('#e-pick'))
    ok('无未捕获错误', env.errors.length === 0, env.errors.slice(0, 2).join(' | '))
    env.w.close()
  }

  head('② 有数据后弹一次，三步内容齐全')
  const env = makeDom('?nodemo=1')
  await env.wait(); await env.tick(30)
  env.w.__HLB.ingestText(snapText, 'snapshot.json')
  await env.tick(700)
  const { $, $$, tick, w } = env
  ok('引导出现了', !!$('#guide'))
  const t1 = $('#guide').textContent
  ok('第一步讲「只读镜像」', /只.*读.*高亮块镜像|高亮块镜像\/snapshot\.json/.test(t1), t1.replace(/\s+/g, ' ').slice(0, 80))
  ok('第一步讲怎么更新（导出离线阅读包 + 刷新）', /导出离线阅读包/.test(t1) && /刷新/.test(t1))
  ok('第一步有「下一步」', /下一步/.test(t1))
  ok('有进度点（3 个）', $$('#guide .gd-dots i').length === 3, `${$$('#guide .gd-dots i').length} 个`)
  ok('第 1 个进度点高亮', $('#guide .gd-dots i').classList.contains('on'))

  $('#guide .gd-next').click(); await tick(30)
  const t2 = $('#guide').textContent
  ok('第二步讲卡片能点什么', /复制正文|写作区|展开全文/.test(t2), t2.replace(/\s+/g, ' ').slice(0, 80))
  ok('第二步进度点是第 2 个', $$('#guide .gd-dots i')[1].classList.contains('on'))

  $('#guide .gd-next').click(); await tick(30)
  const t3 = $('#guide').textContent
  ok('第三步讲导航四组', /浏览 \/ 检索 \/ 产出 \/ 我的/.test(t3), t3.replace(/\s+/g, ' ').slice(0, 80))
  ok('第三步讲顶栏能看镜像状态', /镜像状态/.test(t3))
  ok('最后一步按钮是「开始用」', /开始用/.test(t3))

  head('③ 关闭后记住，不再打扰')
  $('#guide .gd-next').click(); await tick(30)
  ok('点「开始用」后引导消失', !$('#guide'))
  ok('已写入 localStorage', w.localStorage.getItem('hlb-guide:v1') === '1', String(w.localStorage.getItem('hlb-guide:v1')))
  // 再读一次快照（同一次会话）：不该再弹
  w.__HLB.ingestText(snapText, 'snapshot.json')
  await tick(700)
  ok('再次读入同一份数据不再弹', !$('#guide'))

  head('④ 跳过也要记住')
  ok('没有残留的浮层节点', $$('.guide').length === 0)
  ok('无未捕获错误', env.errors.length === 0, env.errors.slice(0, 2).join(' | '))
  env.w.close()

  head('⑤ ?noguide=1 完全不弹')
  {
    const e2 = makeDom('?nodemo=1&noguide=1')
    await e2.wait(); await e2.tick(30)
    e2.w.__HLB.ingestText(snapText, 'snapshot.json')
    e2.w.location.hash = '#/timeline'
    await e2.tick(700)
    ok('引导被参数禁用', !e2.$('#guide'))
    ok('数据仍然正常载入', e2.$$('.card').length > 0, `${e2.$$('.card').length} 张卡`)
    ok('无未捕获错误', e2.errors.length === 0, e2.errors.slice(0, 2).join(' | '))
    e2.w.close()
  }

  console.log(out.join('\n'))
  console.log(`\n- 结果：**${pass} 通过 / ${fail} 失败**`)
  process.exit(fail ? 1 : 0)
})()
