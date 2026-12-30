#!/usr/bin/env node
/**
 * tagtree.cjs —— 标签树交互（jsdom）
 *
 * 用户 2026-11-04：
 *   「标签树交互感觉不太对，能不能层级收敛而不是平铺；
 *    点击展开标签子树时不要直接退出导航栏」
 *
 * 根因：以前只有那个小三角能展开，点到行身任何别处都变成
 *       「选标签 + 关抽屉」——想钻进子树却被踢出导航，看起来就像平铺。
 * 修复：父节点整行（除勾选框）都是展开/收起，勾选框才负责选择；
 *       展开永远不关抽屉；v2.7 起勾选标签也保持抽屉打开，方便连续勾选多个标签。
 *
 * 本脚本锁死：
 *   ① 默认折叠（顶层以下不渲染）
 *   ② 点父节点行身 → 展开子树 且 抽屉不关
 *   ③ 再点父节点行身 → 收起
 *   ④ 点父节点勾选框 → 选中该标签 且 抽屉保持打开（v2.7）
 *   ⑤ 点叶子行 → 选中 且 抽屉保持打开（v2.7）
 *
 * 用法：node verify/tagtree.cjs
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

let html = fs.readFileSync(path.join(HERE, 'highlight-app.html'), 'utf8')
html = html.replace(/<script src="(src\/[^"]+)"[^>]*><\/script>/g, (_, p) =>
  `<script>\n${fs.readFileSync(path.join(HERE, p), 'utf8')}\n</script>`)
html = html.replace(/<script>\s*if \('serviceWorker'[\s\S]*?<\/script>/, '')

const errors = []
const dom = new JSDOM(html, { url: 'https://hlb.test/', runScripts: 'dangerously', pretendToBeVisual: true,
  beforeParse(win) {
    win.innerWidth = 390
    win.matchMedia = () => ({ matches: false, media: '(min-width:921px)', onchange: null, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent() { return false } })
  } })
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

// 窄屏模拟：jsdom 默认没有 matchMedia → isWideNav() 返回 false → 走抽屉路径
ok('当前是窄屏（抽屉）模式，便于验证「退出导航栏」', typeof w.matchMedia === 'function' && w.matchMedia('(min-width:921px)').matches === false,
  `matchMedia=${typeof w.matchMedia}`)

;(async () => {
  await wait()
  await tick(20)

  head('载入快照 + 打开导航抽屉')
  const text = fs.readFileSync(SNAP, 'utf8')
  w.__HLB.ingestText(text, 'snapshot.json')
  await tick(20)
  // 窄屏：点「☰ 导航」开抽屉
  $('#btn-tags').click()
  await tick(10)
  ok('导航抽屉已打开', $('#tagdrawer').hidden === false)

  const rows = () => $$('.tagnode-row')
  const parentRow = () => rows().find((r) => { const t = r.querySelector('.tagtri'); return !!(t && t.querySelector('svg')) })
  const childRows = () => rows().filter((r) => (r.getAttribute('data-tag') || '').includes('/'))
  const drawerOpen = () => $('#tagdrawer').hidden === false

  head('① 默认折叠：顶层以下不渲染')
  ok('有顶层标签行', rows().length > 0, `${rows().length} 行`)
  ok('默认没有子树行（折叠态）', childRows().length === 0, `${childRows().length} 个子树行`)

  head('② 点父节点行身 → 展开子树 且 不退出导航栏')
  const p = parentRow()
  ok('找到带 ▸/▾ 的父节点', !!p, p ? `#${p.getAttribute('data-tag')}` : '无')
  const pTag = p.getAttribute('data-tag')
  // 点到行身（不是勾选框）：直接 click 行元素，e.target=行本身
  p.click()
  await tick(10)
  ok('展开后抽屉仍打开（没被踢出导航栏）', drawerOpen())
  ok('展开后出现子树行', childRows().length > 0, `${childRows().length} 个子树行`)
  ok('子树行确实挂在父节点下', childRows().some((c) => c.getAttribute('data-tag').startsWith(pTag + '/')))

  head('③ 再点父节点行身 → 收起')
  parentRow().click()
  await tick(10)
  ok('收起后子树行消失', childRows().length === 0, `${childRows().length} 个子树行`)
  ok('收起后抽屉仍打开', drawerOpen())

  head('④ 点父节点勾选框 → 选中该标签 且 窄屏收起抽屉')
  const p2 = parentRow()
  p2.querySelector('.tagchk').click()
  await tick(10)
  ok('该父标签进入了选择集', w.__HLB.S.tagsSel.has(pTag), `tagsSel=${[...w.__HLB.S.tagsSel].join(',')}`)
  ok('窄屏勾选父标签后抽屉保持打开（v2.7 连续勾选口径）', $('#tagdrawer').hidden === false)

  head('⑤ 点叶子行 → 选中 且 窄屏收起抽屉')
  // 先清掉刚才的筛选，重新开抽屉
  w.__HLB.S.tagsSel.clear(); w.__HLB.render()
  if ($('#tagdrawer').hidden) $('#btn-tags').click()
  await tick(10)
  const leaf = rows().find((r) => {
    const t = r.querySelector('.tagtri'); return (!t || !t.querySelector('svg')) && r.getAttribute('data-tag')
  })
  ok('找到叶子节点（无 ▸/▾）', !!leaf, leaf ? `#${leaf.getAttribute('data-tag')}` : '无')
  if (leaf) {
    const lTag = leaf.getAttribute('data-tag')
    leaf.click(); await tick(10)
    ok('叶子标签进入选择集', w.__HLB.S.tagsSel.has(lTag), `tagsSel=${[...w.__HLB.S.tagsSel].join(',')}`)
    ok('窄屏点叶子标签后抽屉保持打开（v2.7）', $('#tagdrawer').hidden === false)
  }

  head('⑥ 运行期错误')
  ok('全程无未捕获错误', errors.length === 0, errors.slice(0, 3).join(' | '))

  console.log(out.join('\n'))
  console.log('')
  console.log(`- 结果：**${pass} 通过 / ${fail} 失败**`)
  process.exit(fail ? 1 : 0)
})()
