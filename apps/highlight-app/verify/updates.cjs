#!/usr/bin/env node
/**
 * updates.cjs —— 镜像更新记录（jsdom）
 *
 * 验证「插件每次重写镜像，App 这边记一笔」这条链路真的成立：
 *   首次载入记基线 → 第二次读镜像算出 新增/修改/删除/文件变动 → 同一份不重复记
 *   → 「镜像更新」视图渲染得出来、删掉的块不给点击
 *
 * 用法：node verify/updates.cjs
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

/* ---------------------------------------------------------------- 结果 */

let pass = 0, fail = 0
const out = []
const ok = (name, cond, extra) => {
  if (cond) { pass++; out.push(`  ✅ ${name}${extra ? '  ' + extra : ''}`) }
  else { fail++; out.push(`  ❌ ${name}${extra ? '  ' + extra : ''}`) }
}
const head = (t) => out.push('', `## ${t}`)
const info = (t) => out.push(`  · ${t}`)

/* ------------------------------------------------------ 构造 DOM 环境 */

let html = fs.readFileSync(path.join(HERE, 'highlight-app.html'), 'utf8')
html = html.replace(/<script src="(src\/[^"]+)"[^>]*><\/script>/g, (_, p) =>
  `<script>\n${fs.readFileSync(path.join(HERE, p), 'utf8')}\n</script>`)
html = html.replace(/<script>\s*if \('serviceWorker'[\s\S]*?<\/script>/, '')

const errors = []
const dom = new JSDOM(html, { url: 'https://hlb.test/', runScripts: 'dangerously', pretendToBeVisual: true })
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
const goHash = async (h) => { w.location.hash = h; await tick(10) }

/** 读本机更新流水（新的在前） */
const log = () => {
  try { return JSON.parse(w.localStorage.getItem('hlb:updates') || '[]') } catch { return [] }
}

/** 造一份「插件增量导出后」的新快照：删 1 块 / 改 1 块 / 加 1 块 / 改 1 个文件 mtime */
function makeNext(text) {
  const o = JSON.parse(text)
  const gone = o.blocks.shift()                       // 删除
  o.blocks[0].content = o.blocks[0].content + '（改过）'  // 修改（正文变、hash 也换）
  o.blocks[0].contentHash = 'deadbeef'.repeat(8)
  o.blocks.push({                                      // 新增
    ...o.blocks[1],
    id: 'hl-newblock-test',
    content: '这是插件新增的一块',
    title: '新块',
    contentHash: 'newblock'.repeat(8),
  })
  if (o.files && o.files[0]) o.files[0].mtime = String(Number(o.files[0].mtime || 0) + 1000)
  o.generatedAt = (o.generatedAt || Date.now()) + 60000
  o.sha256 = 'f'.repeat(64)
  o.blockCount = o.blocks.length
  return { text: JSON.stringify(o), gone, changed: o.blocks[0].id }
}

/* ---------------------------------------------------------------- 主流程 */

;(async () => {
  await wait()
  await tick(20)

  head('一、首次载入 → 记基线')
  const text = fs.readFileSync(SNAP, 'utf8')
  w.__HLB.ingestText(text, 'snapshot.json')
  await tick(20)

  let l = log()
  ok('记下 1 条', l.length === 1, `${l.length} 条`)
  ok('标记为首次载入（基线，不算新增）', l[0] && l[0].first === true)
  ok('基线块数 = 333', l[0] && l[0].blocks === 333, String(l[0] && l[0].blocks))
  ok('首次不报文件变动（没有可比对象）', l[0] && l[0].fileN === 0, String(l[0] && l[0].fileN))
  ok('记录了插件导出时间', l[0] && l[0].gen > 0)

  head('二、再读一次同一份 → 不重复记')
  w.__HLB.ingestText(text, 'snapshot.json')
  await tick(20)
  ok('仍是 1 条（指纹 + 导出时间都相同）', log().length === 1, `${log().length} 条`)

  head('三、插件增量导出后再读 → 算出 新增 / 修改 / 删除')
  const next = makeNext(text)
  w.__HLB.ingestText(next.text, 'snapshot.json')
  await tick(20)

  l = log()
  ok('记下第 2 条', l.length === 2, `${l.length} 条`)
  const e2 = l[0]
  ok('新增 1 块', e2 && e2.addN === 1, `+${e2 && e2.addN}`)
  ok('修改 1 块', e2 && e2.modN === 1, `~${e2 && e2.modN}`)
  ok('删除 1 块', e2 && e2.delN === 1, `-${e2 && e2.delN}`)
  ok('算出文件变动', e2 && e2.fileN >= 1, `${e2 && e2.fileN} 个文件`)
  ok('块数 333 → 333（删 1 加 1）', e2 && e2.prevBlocks === 333 && e2.blocks === 333)
  ok('新增那块能认出来', e2 && e2.add[0] && e2.add[0].id === 'hl-newblock-test')
  ok('摘要只存标题/文件名，不存整篇正文',
    e2 && e2.add[0] && Object.keys(e2.add[0]).length === 3, JSON.stringify(e2 && e2.add[0]))
  ok('指纹前后都有留档', e2 && e2.prevSha && e2.sha && e2.prevSha !== e2.sha,
    `${e2 && e2.prevSha} → ${e2 && e2.sha}`)

  head('四、镜像更新视图')
  await goHash('#/updates')
  ok('渲染 2 张更新卡片', $$('.upd-card').length === 2, `${$$('.upd-card').length} 张`)
  ok('顶部有累计汇总', !!$('.upd-sum'))
  ok('最新一条在最上面，写明 +1 新增', /\+1 新增/.test($('.upd-card').textContent))
  ok('写明修改与删除', /1 修改/.test($('.upd-card').textContent) && /1 删除/.test($('.upd-card').textContent))
  ok('列出文件变动', !!$('.upd-files'), $('.upd-files') ? $('.upd-files').textContent.trim() : '')
  ok('基线那条显示「基线 333 块」', /基线 333 块/.test($$('.upd-card')[1].textContent))
  ok('删除的块不给点击（已不在快照里）',
    $$('.upd-row.del').length > 0 && $$('.upd-row.del[data-ub]').length === 0)
  ok('新增/修改的块可点开', $$('.upd-row[data-ub]').length >= 1, `${$$('.upd-row[data-ub]').length} 条可点`)

  head('五、状态条带最近一次净变化')
  await goHash('#/timeline')
  ok('状态条出现「更新」', /更新/.test($('#sb-info').textContent), $('#sb-info').textContent.trim())

  head('六、上限与清理')
  ok('流水上限 50 条（store.UPDATE_CAP）', w.HL.store.UPDATE_CAP === 50)
  w.HL.store.clearUpdates()
  ok('清空后视图回到空态', (await (async () => { await goHash('#/updates'); return /还没有更新记录/.test($('#main').textContent) })()) === true)

  head('七、运行期错误')
  ok('全程无未捕获错误', errors.length === 0, errors.slice(0, 3).join(' | '))

  console.log(out.join('\n'))
  console.log('')
  console.log(`- 结果：**${pass} 通过 / ${fail} 失败**`)
  console.log('')
  console.log('本脚本只读：不写库目录、不写插件目录。')
  process.exit(fail ? 1 : 0)
})()
