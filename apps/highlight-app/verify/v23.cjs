#!/usr/bin/env node
/**
 * v23.cjs —— B1「手感修复」批次回归（jsdom）
 *
 * 覆盖用户《打磨意见》第 4 / 6 / 8 / 9 条与第 7 条的一半：
 *   1. 展开按钮文案：「展开全文」→「展开 1,234 字」，点开变「收起」
 *   2. 搜索命中：命中卡强制展开（否则命中落在三行截断里看不见）+ <mark> 存在
 *   3. 搜索历史：落库、落地页 chip 复现、长按删除
 *   4. 归档：藏起来 → 状态条计数 → 一键显示归档 → 归档箱放回 → 导出 JSON 结构
 *   5. 消息：口语化落库、上限截断、未读点、铃铛抽屉、markLogSeen
 *
 * 用法：node verify/v23.cjs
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
const dom = new JSDOM(html, { url: 'https://hlb.test/?nodemo=1', runScripts: 'dangerously', pretendToBeVisual: true })
const w = dom.window
const d = w.document

w.Element.prototype.scrollIntoView = function () { }
w.scrollTo = function () { }
if (!w.URL.createObjectURL) w.URL.createObjectURL = () => 'blob:stub'
if (!w.URL.revokeObjectURL) w.URL.revokeObjectURL = () => { }
w.HTMLAnchorElement.prototype.click = w.HTMLAnchorElement.prototype.click || function () { }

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

/** 在正文里找一段真实出现 ≥3 次的 2-gram，用来测搜索（不用猜关键词） */
function pickQuery(blocks) {
  const freq = new Map()
  for (const b of blocks) {
    const s = String(b.content || '').replace(/\s+/g, '')
    for (let i = 0; i + 2 <= s.length && i < 400; i++) {
      const g = s.slice(i, i + 2)
      if (/[\u4e00-\u9fa5]{2}/.test(g)) freq.set(g, (freq.get(g) || 0) + 1)
    }
  }
  return Array.from(freq.entries()).filter(([, n]) => n >= 3).sort((a, b) => b[1] - a[1])[0][0]
}

;(async () => {
  await wait()
  await tick(20)

  const store = w.HL.store
  const S = w.__HLB.S
  w.__HLB.ingestText(fs.readFileSync(SNAP, 'utf8'), 'snapshot.json')
  await tick(40)
  await goHash('#/timeline')

  /* ---------------------------------------------------- 1. 展开按钮文案 */
  head('一、展开按钮：展开 1,234 字')
  // 关掉窗口化，保证所有块都挂上 DOM（jsdom 里 rect 恒 0，本就会全量补齐）
  const longB = S.snap.blocks.find((b) => String(b.content || '').replace(/\s/g, '').length > 200)
  ok('样例里有长文块可测', !!longB)
  const wc = String(longB.content || '').replace(/\s/g, '').length
  const btn = $(`.card[data-block="${longB.id}"] .c-exp`)
  ok('长文卡渲染出展开按钮', !!btn)
  ok('文案是「展开 N 字」', /^展开 [\d,]+ 字$/.test(btn.textContent), btn && btn.textContent)
  ok('数字与页脚字数同口径', btn.textContent.includes(wc.toLocaleString('en-US')), `${wc} 字`)
  btn.click(); await tick(10)
  ok('点开后变「收起」', btn.textContent === '收起', btn.textContent)
  ok('卡片带上 open 类', $(`.card[data-block="${longB.id}"]`).classList.contains('open'))
  btn.click(); await tick(10)
  ok('再点收回，文案复原', /^展开 [\d,]+ 字$/.test(btn.textContent), btn.textContent)

  /* --------------------------------------------- 2. 搜索命中强制展开 */
  head('二、搜索：命中必须看得见')
  const q = pickQuery(S.snap.blocks)
  $('#q').value = q
  $('#q').dispatchEvent(new w.Event('input'))
  await tick(320)          // 等 180ms 防抖
  const cards = $$('#main .card')
  ok('搜到了结果', cards.length > 0, `${cards.length} 张 · 关键词「${q}」`)
  ok('命中卡全部强制展开（不再藏在三行截断里）',
    cards.every((c) => c.classList.contains('open')), `${cards.filter((c) => c.classList.contains('open')).length}/${cards.length}`)
  ok('命中词有 <mark> 高亮', $$('#main mark.q').length > 0, `${$$('#main mark.q').length} 处`)
  ok('命中卡显示「收起」而不是「展开」', cards[0].querySelector('.c-exp').textContent === '收起')

  /* ---------------------------------------------------- 3. 搜索历史 */
  head('三、搜索历史')
  $('#q').dispatchEvent(new w.Event('blur'))
  await tick(20)
  ok('关键词已落库', store.loadSearchHist().indexOf(q) >= 0, JSON.stringify(store.loadSearchHist().slice(0, 3)))
  $('#q').value = ''
  $('#q-clear').hidden = true
  $('#q').dispatchEvent(new w.Event('input'))
  await tick(320)
  const chips = $$('#main .sh-chip')
  ok('落地页显示历史 chip', chips.length >= 1, `${chips.length} 个`)
  ok('chip 文案是刚才的查询', chips[0] && chips[0].textContent === q, chips[0] && chips[0].textContent)
  chips[0].click(); await tick(20)
  ok('点 chip 能复现查询', S.q === q && $('#q').value === q, `S.q=${S.q}`)

  // 长按删除：pointerdown 后 500ms
  $('#q').value = ''; $('#q').dispatchEvent(new w.Event('input')); await tick(320)
  const chip2 = $$('#main .sh-chip').find((c) => c.textContent === q)
  if (chip2) {
    chip2.dispatchEvent(new w.Event('pointerdown'))
    await tick(600)
    ok('长按 500ms 删除单条历史', store.loadSearchHist().indexOf(q) < 0, JSON.stringify(store.loadSearchHist().slice(0, 3)))
    chip2.dispatchEvent(new w.Event('pointerup'))
  } else {
    ok('长按 500ms 删除单条历史', false, '没找到 chip')
  }
  store.pushSearchHist('另一个词')
  w.__HLB.render()      // 同值 hash 不触发 hashchange，这里直接调 render
  await tick(20)
  const sc = $('#sh-clear')
  ok('有「清空」按钮', !!sc)
  if (sc) { sc.click(); await tick(20) }
  ok('清空后历史为空', store.loadSearchHist().length === 0)

  /* --------------------------------------------------------- 4. 归档 */
  head('四、归档（只读镜像的软删除）')
  await goHash('#/timeline')
  const target = S.snap.blocks[1]
  ok('归档前块在列表里', !!$(`.card[data-block="${target.id}"]`))
  // 走真实入口：卡片「⋯ 更多」→ 归档
  $(`.card[data-block="${target.id}"] [data-act="more"]`).click(); await tick(10)
  const archItem = $$('#drawer-body [data-m]').find((b) => b.getAttribute('data-m') === 'arch')
  ok('卡片菜单里有「归档」', !!archItem, archItem && archItem.textContent.trim())
  archItem.click(); await tick(30)
  ok('归档后块从列表消失', !$(`.card[data-block="${target.id}"]`))
  ok('归档条出现计数', /已归档 1 张/.test($('#arcbar').textContent), ($('#arcbar').textContent || '').trim())
  ok('归档落库', store.isArchived(target.id) && store.archiveCount() === 1)
  ok('归档留了一条消息', /归档箱/.test((store.loadLog()[0] || {}).text || ''), (store.loadLog()[0] || {}).text)

  const toggle = $('#arc-toggle')
  ok('归档条计数可点', !!toggle)
  toggle.click(); await tick(30)
  ok('点一下就显示归档的块', !!$(`.card[data-block="${target.id}"]`))
  ok('提示当前是「正在显示」', /正在显示/.test($('#arcbar').textContent))
  $('#arc-toggle').click(); await tick(30)
  ok('再点一下重新藏起来', !$(`.card[data-block="${target.id}"]`))

  await goHash('#/archive')
  ok('归档箱列出 1 项', $$('#main .arc-item').length === 1, `${$$('#main .arc-item').length} 项`)
  ok('归档箱有导出 / 导入', !!$('#arc-export') && !!$('#arc-import'))
  const j = JSON.parse(store.exportArchive(S.snap))
  ok('导出的 JSON 自解释（kind=archived-blocks）', j.kind === 'archived-blocks' && j.count === 1 && Array.isArray(j.items))
  ok('导出项带标题与来源', !!j.items[0].title && j.items[0].missing === false)
  $('#main [data-restore]').click(); await tick(30)
  ok('一键放回后归档箱空了', store.archiveCount() === 0 && /归档箱是空的/.test($('#main').textContent))
  await goHash('#/timeline')
  ok('放回后块回到列表', !!$(`.card[data-block="${target.id}"]`))

  /* --------------------------------------------------------- 5. 消息 */
  head('五、消息（口语化 + 上限 + 未读点）')
  store.saveSettings({ logCap: 20 })
  for (let i = 0; i < 25; i++) store.pushLog({ text: '测试消息 ' + i, level: 'ok' })
  ok('上限 20 条生效（25 条只留 20）', store.loadLog().length === 20, `${store.loadLog().length} 条`)
  ok('新的在最前面', store.loadLog()[0].text === '测试消息 24')
  ok('未读数大于 0', store.unreadLog() > 0, `${store.unreadLog()} 条未读`)
  $('#btn-bell').click(); await tick(20)
  ok('铃铛点开是消息抽屉', $$('#drawer-body .log-row').length === 20, `${$$('#drawer-body .log-row').length} 行`)
  ok('看过之后未读清零', store.unreadLog() === 0)
  ok('抽屉里有清空按钮', !!$('#log-clear'))
  $('#log-clear').click(); await tick(20)
  ok('清空后没有消息', store.loadLog().length === 0)

  // 关掉记录 = 不再写
  store.saveSettings({ logCap: 0 })
  store.pushLog({ text: '不该留下的' })
  ok('logCap=0 时不写日志', store.loadLog().length === 0)
  store.saveSettings({ logCap: 50 })

  /* --------------------------------------------------- 6. 整体不报错 */
  head('六、无脚本错误')
  ok('整个过程 0 个 JS 错误', errors.length === 0, errors.slice(0, 2).join(' | '))

  /* --------------------------------------------------------- 输出 */
  console.log(out.join('\n'))
  console.log('')
  console.log(`**${pass} 通过 / ${fail} 失败**`)
  process.exit(fail ? 1 : 0)
})()
