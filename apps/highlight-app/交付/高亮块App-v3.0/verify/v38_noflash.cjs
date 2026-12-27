#!/usr/bin/env node
/**
 * v38_noflash.cjs —— 「点击展开时闪一下」的防回归（jsdom）
 *
 * 用户 2026-11-06：
 *   「高亮块外部 app 点击展开时会闪一下」
 *
 * 根因（两处，同一个毛病）：
 *   ① 文件流点 ▸ 展开 → render()：整个文件列表 + 已展开文件里的全部卡片
 *      重新拼 HTML、整体替换 #main。
 *   ② 侧栏点父标签展开 → buildSidebarNav()：body.innerHTML 整块重写
 *      （概览卡 + 12 周热力 + 全部导航 + 整棵树）。
 *   移动端一帧画不完 → 用户看到白闪。
 *
 * 修法：两处都改成「就地插删」，并用**元素引用不变**来证明没有整体重建。
 * 这类断言比截图靠谱：像素看不出「是否重建」，引用能。
 *
 * 本脚本锁死：
 *   ① 文件流展开：插入 .fileblocks；同屏其它 fileitem / sortbar 引用不变
 *   ② 文件流收起：.fileblocks 移除；引用仍不变
 *   ③ 标签树展开：出现子树；.rail-card / 热力格引用不变
 *   ④ 标签树收起：子树移除；引用仍不变
 *   ⑤ 勾选叶子：侧栏不重建（引用不变），勾选态就地更新
 *   ⑥ 侧栏折叠整段「标签」：就地 hidden，不重建
 *   ⑦ 全程无未捕获错误
 *
 * 用法：node verify/v38_noflash.cjs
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
const dom = new JSDOM(html, { url: 'https://hlb.test/', runScripts: 'dangerously', pretendToBeVisual: true })
const w = dom.window
const d = w.document

w.Element.prototype.scrollIntoView = function () { }
// v2.7：抽屉改为交互后保持打开，本脚本统一模拟窄屏并使用「未开才点」的打开方式
w.matchMedia = (q) => ({ matches: false, media: q, addListener() { }, removeListener() { }, addEventListener() { }, removeEventListener() { } })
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
const goHash = async (h) => { w.location.hash = h; await tick(20) }

const text = fs.readFileSync(SNAP, 'utf8')

;(async () => {
  await wait()
  await tick(20)
  w.__HLB.ingestText(text, 'snapshot.json')
  await tick(30)

  /* ---------------------------------------------------------- 文件流 */
  head('① 文件流：展开靠就地插入，不重建整个列表')
  await goHash('#/files')
  ok('文件流已渲染', $$('.fileitem').length > 0, `${$$('.fileitem').length} 个文件`)
  const sortbar0 = $('.sortbar')
  const items0 = $$('.fileitem')
  const otherItem = items0[1]
  const otherPath = otherItem.getAttribute('data-path')
  const btn0 = items0[0].querySelector('.fi-toggle')
  btn0.click()
  await tick(20)
  ok('展开后出现 .fileblocks', $$('.fileblocks').length === 1, `${$$('.fileblocks').length} 段`)
  const boxes = $$('.fileblocks')
  ok('展开段里有卡片', boxes[0] && boxes[0].querySelectorAll('.card[data-block]').length > 0,
    boxes[0] ? `${boxes[0].querySelectorAll('.card[data-block]').length} 张` : '无')
  ok('排序条没有被重建（同一个 DOM 节点）', $('.sortbar') === sortbar0)
  const otherNow = $$('.fileitem').filter((x) => x.getAttribute('data-path') === otherPath)[0]
  ok('同屏其它文件条目没有被重建（同一个 DOM 节点）', !!otherNow && otherNow === otherItem)
  ok('展开按钮就地变成展开态', btn0.classList.contains('open'))

  head('② 文件流：收起同样就地移除')
  btn0.click()
  await tick(20)
  ok('收起后 .fileblocks 移除', $$('.fileblocks').length === 0)
  ok('收起后按钮回到折叠态', !btn0.classList.contains('open'))
  const otherNow2 = $$('.fileitem').filter((x) => x.getAttribute('data-path') === otherPath)[0]
  ok('收起也不重建列表', !!otherNow2 && otherNow2 === otherItem)

  /* ---------------------------------------------------------- 标签树 */
  head('③ 标签树：展开只插子树，不重画整块侧栏')
  await goHash('#/timeline')
  if ($('#tagdrawer').hidden) $('#btn-tags').click()
  await tick(20)
  ok('导航抽屉已打开', $('#tagdrawer').hidden === false)
  const rail0 = $('.rail-card')
  const heat0 = $('.rh-cell')
  const toggle0 = $('.rail-sec-tag')
  const parents = $$('.tagnode-row').filter((r) => {
    const tri = r.querySelector('.tagtri')
    return !!(tri && tri.querySelector('svg'))
  })
  ok('存在可展开的父标签', parents.length > 0, `${parents.length} 个`)
  const p0 = parents[0]
  const kidsBefore = $$('.tagkids').length
  p0.click()
  await tick(20)
  ok('展开后出现 .tagkids', $$('.tagkids').length === kidsBefore + 1, `${kidsBefore} → ${$$('.tagkids').length}`)
  ok('子树挂在父节点内部', !!p0.parentElement.querySelector(':scope > .tagkids'))
  ok('概览卡没有被重建（同一个 DOM 节点）', $('.rail-card') === rail0)
  ok('热力格没有被重建（同一个 DOM 节点）', $('.rh-cell') === heat0)
  ok('「标签」段标题没有被重建', $('.rail-sec-tag') === toggle0)
  ok('父节点箭头变成展开态', p0.getAttribute('aria-expanded') === 'true')

  head('④ 标签树：收起只摘子树')
  p0.click()
  await tick(20)
  ok('收起后子树消失', $$('.tagkids').length === kidsBefore)
  ok('收起也不重建侧栏', $('.rail-card') === rail0)
  ok('父节点箭头回到折叠态', p0.getAttribute('aria-expanded') === 'false')

  head('⑤ 勾选叶子标签：就地刷新勾选态，不重建侧栏')
  const leaf = $$('.tagnode-row').filter((r) => {
    const tri = r.querySelector('.tagtri')
    const tag = r.getAttribute('data-tag')
    return tag && !(tri && tri.querySelector('svg'))
  })[0]
  ok('找到叶子标签', !!leaf, leaf ? leaf.getAttribute('data-tag') : '无')
  if (leaf) {
    const tag = leaf.getAttribute('data-tag')
    leaf.click()
    await tick(30)
    ok('标签进入选择集', w.__HLB.S.tagsSel.has(tag), Array.from(w.__HLB.S.tagsSel).join(','))
    const leafNow = $$('.tagnode-row').filter((r) => r.getAttribute('data-tag') === tag)[0]
    ok('选择后侧栏没有被重建（同一个 DOM 节点）', !!leafNow && leafNow === leaf)
    ok('勾选框就地打勾', !!leaf.querySelector('.tagchk svg'))
    ok('该行就地高亮', leaf.classList.contains('on'))
  }

  head('⑥ 折叠整段「标签」：就地 hidden')
  const railBefore = $('.rail-card')
  const tagsWrap = $('.rail-tags')
  const secTag = $('.rail-sec-tag')
  secTag.click()
  await tick(20)
  ok('标签段已折叠', $('.rail-tags').hidden === true)
  ok('折叠后概览卡仍是同一节点', $('.rail-card') === railBefore)
  ok('箭头图标就地更新为折叠态', !!secTag.querySelector('.rt-chev svg'))
  $('.rail-sec-tag').click()
  await tick(20)
  ok('再点展开', $('.rail-tags').hidden === false)
  ok('展开后仍是同一段容器的节点', $('.rail-tags') === tagsWrap)

  head('⑦ 运行期错误')
  ok('全程无未捕获错误', errors.length === 0, errors.slice(0, 2).join(' | '))

  console.log(out.join('\n'))
  console.log(`\n- 结果：**${pass} 通过 / ${fail} 失败**`)
  process.exit(fail ? 1 : 0)
})()
