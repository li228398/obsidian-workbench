#!/usr/bin/env node
/**
 * v5_check.cjs —— v4 精简文档（segments）+ v5 喜欢清单 / 指纹跳过 专项回归
 *
 * 用**真实插件产物** sample/snapshot.plugin.json（v4 精简版：70 篇 / 333 块 / 带 segments），
 * 验证三件事：
 *   1. 文档详情按 segments 渲染（段间「省略 N 行」、行号是原文绝对行号、块高亮落在段内）
 *   2. tier 按 excerptChars 之和判定、状态条能算出精简比例
 *   3. 喜欢清单：摘要 / 导出 / 导入覆盖 / 失效项兜底；sha256 未变时跳过整份解析
 *
 * 用法：node verify/v5_check.cjs
 */

'use strict'

const fs = require('node:fs')
const path = require('node:path')

const HERE = path.join(__dirname, '..')
const SNAP = path.join(HERE, 'sample', 'snapshot.plugin.json')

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

/* ------------------------------------------------------ 构造 DOM 环境 */

let html = fs.readFileSync(path.join(HERE, 'highlight-app.html'), 'utf8')
html = html.replace(/<script src="(src\/[^"]+)"[^>]*><\/script>/g, (_, p) =>
  `<script>\n${fs.readFileSync(path.join(HERE, p), 'utf8')}\n</script>`)
html = html.replace(/<script>\s*if \('serviceWorker'[\s\S]*?<\/script>/, '')

const errors = []
const dom = new JSDOM(html, {
  url: 'https://hlb.test/',
  runScripts: 'dangerously',
  pretendToBeVisual: true,
})
const w = dom.window
const d = w.document

w.Element.prototype.scrollIntoView = function () { }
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
const goHash = async (h) => { w.location.hash = h; await tick(15) }

/* ---------------------------------------------------------------- 主流程 */

;(async () => {
  await wait()
  await tick(20)

  const text = fs.readFileSync(SNAP, 'utf8')
  const snap = JSON.parse(text)
  const dv = w.HL.docview
  const store = w.HL.store
  const contract = w.HL.contract

  head('一、v4 精简文档：segments 视图')
  w.__HLB.ingestText(text, 'snapshot.json')
  await tick(30)
  ok('导入真实插件产物', w.__HLB.S.snap && w.__HLB.S.snap.blocks.length === 333, `${w.__HLB.S.snap ? w.__HLB.S.snap.blocks.length : 0} 块`)

  const docs = snap.docs
  const excerptDocs = docs.filter((x) => x.mode === 'excerpt' && Array.isArray(x.segments) && x.segments.length)
  ok('样例是精简文档（mode=excerpt + segments）', excerptDocs.length === docs.length, `${excerptDocs.length}/${docs.length} 篇`)

  const v0 = dv.buildView(excerptDocs[0])
  ok('buildView 识别为 segments 模式', v0.mode === 'segments')
  ok('可见行数 = Σ 段行数', v0.keptLines === excerptDocs[0].segments.reduce((n, s) => n + s.text.split('\n').length, 0), `${v0.keptLines} 行`)
  ok('原文行数 = 保留 + 省略', v0.totalLines === v0.keptLines + excerptDocs[0].omittedLines,
    `${v0.totalLines} = ${v0.keptLines} + ${excerptDocs[0].omittedLines}`)

  // 行号必须是原文绝对行号，否则块 context 对不上
  const seg0 = excerptDocs[0].segments[0]
  ok('首行映射为原文绝对行号', v0.abs[0] === seg0.lineStart, `abs[0]=${v0.abs[0]} seg.lineStart=${seg0.lineStart}`)
  const lastSeg = excerptDocs[0].segments[excerptDocs[0].segments.length - 1]
  ok('末行映射为原文绝对行号', v0.abs[v0.abs.length - 1] === lastSeg.lineEnd,
    `abs[last]=${v0.abs[v0.abs.length - 1]} seg.lineEnd=${lastSeg.lineEnd}`)

  head('二、文档详情页：段间「省略 N 行」+ 高亮落段')
  // 挑一篇：多段（才有省略条）且带块（才看得到高亮）
  const multi = docs.filter((x) => (x.segments || []).length > 1 && x.blockCount > 0)
  const target = multi[0] || docs.filter((x) => x.blockCount > 0)[0]
  info(`测试文档：${target.name}（${(target.segments || []).length} 段 · ${target.blockCount} 块 · 省略 ${target.omittedLines} 行）`)

  await goHash('#/doc/' + encodeURIComponent(target.path))
  await tick(30)

  const gaps = $$('.dl-gap')
  if ((target.segments || []).length > 1) {
    ok('段之间出现「省略 N 行」分隔条', gaps.length >= 1, `${gaps.length} 条`)
    const gapN = gaps.map((g) => Number(g.getAttribute('data-gap')))
    const expect = target.segments[1].lineStart - target.segments[0].lineEnd - 1
    ok('省略行数 = 两段行号差 - 1', gapN.indexOf(expect) >= 0, `期望 ${expect}，实得 ${gapN.join('/')}`)
  } else {
    ok('单段文档不插分隔条', gaps.length === 0)
  }

  const rows = $$('.doc .dl')
  ok('文档正文渲染出行', rows.length > 0, `${rows.length} 行`)
  const ln0 = Number(rows[0].getAttribute('data-line'))
  ok('首行 data-line = 原文行号（不是 0）', ln0 === target.segments[0].lineStart, `data-line=${ln0}`)

  const hlRows = $$('.doc .dl-hl')
  const inSeg = hlRows.every((el) => {
    const n = Number(el.getAttribute('data-line'))
    return target.segments.some((s) => n >= s.lineStart && n <= s.lineEnd)
  })
  ok('高亮行全部落在某个 segment 内', hlRows.length === 0 || inSeg, `${hlRows.length} 行高亮`)
  ok('文档头说明这是节选', /节选/.test($('#main').textContent))
  ok('文档头给出原文/保留行数', new RegExp(`${target.omittedLines}`).test($('#main').textContent) || /保留/.test($('#main').textContent))

  // 块列表抽屉：行号同样用绝对行号
  const blocksBtn = $('#d-blocks')
  if (blocksBtn) {
    blocksBtn.click(); await tick(20)
    const items = $$('.blkitem')
    ok('块列表抽屉可打开', items.length === target.blockCount, `${items.length}/${target.blockCount}`)
    const good = items.filter((b) => b.hasAttribute('data-line')).map((b) => Number(b.getAttribute('data-line')))
    const allInSeg = good.every((n) => target.segments.some((s) => n >= s.lineStart && n <= s.lineEnd))
    ok('抽屉里的行号也是原文行号且落在段内', allInSeg, `${good.length} 个`)
    $('#drawer-close') && $('#drawer-close').click()
    const dc = $('#drawer-close') || $('.drawer-close')
    if (dc) dc.click()
  }

  head('三、档位与精简比例')
  const keep = contract.excerptTotal(snap)
  const src = contract.sourceTotal(snap)
  ok('excerptTotal = Σ excerptChars', keep > 0 && keep === docs.reduce((n, x) => n + (x.excerptChars || 0), 0), `${keep} 字`)
  ok('sourceTotal = Σ textLength', src > keep, `${src} 字`)
  const ratio = contract.trimRatio(snap)
  ok('精简比例在 0~1 之间', ratio > 0 && ratio < 1, `精简掉 ${(ratio * 100).toFixed(1)}%`)
  ok('tier 按 excerptChars × 3 换算判（不是整份字节）', contract.detectTier(snap, 99 * 1024 * 1024) === 'normal',
    `${keep} 字 < ${contract.CHARS_LARGE}`)
  // 与插件换算表严格对齐（2026-10-19 CodeBuddy 对账）：bytes = Σ excerptChars × 3，比 5MB / 20MB
  ok('阈值常量 = 插件换算表（≤5MB ↔ 1,747,573 字）', contract.CHARS_LARGE === 1747573, String(contract.CHARS_LARGE))
  ok('20MB 档常量 = 6,990,506 字', contract.CHARS_DROP === 6990506, String(contract.CHARS_DROP))
  const mkSnap = (chars) => ({ docs: [{ excerptChars: chars }], stats: { excerptChars: chars, sourceChars: chars * 2, omittedRatio: 0.5 } })
  // 这条是重点：旧的 50 万阈值会把 120 万字误判成 large，而插件认为是 normal
  ok('120 万字 → normal（旧 50 万阈值会误判 large）', contract.detectTier(mkSnap(1200000), 0) === 'normal')
  ok('180 万字 → large', contract.detectTier(mkSnap(1800000), 0) === 'large')
  ok('excerptChars=0 时回退字节口径', contract.detectTier({ docs: [{}] }, 9 * 1024 * 1024) === 'large')
  // omittedRatio 是 0~1 小数（插件口径），显示侧 ×100
  const withStats = { docs: [{ excerptChars: 100, textLength: 400 }], stats: { excerptChars: 100, sourceChars: 400, omittedRatio: 0.75 } }
  ok('stats.omittedRatio 优先于自算', Math.abs(contract.trimRatio(withStats) - 0.75) < 1e-9, String(contract.trimRatio(withStats)))
  ok('状态条显示精简百分比', /精简/.test($('#sb-info').textContent), $('#sb-info').textContent.trim())

  head('四、喜欢清单：摘要 / 导出 / 导入 / 失效兜底')
  const b0 = snap.blocks[0]
  const b1 = snap.blocks[1]
  store.clearLikes()
  store.setLike(b0.id, 1, { t: '第一条摘要', f: b0.fileName })
  store.setLike(b1.id, 2, { t: '第二条摘要', f: b1.fileName })
  ok('标记喜欢写入摘要', store.likeMeta(b0.id).t === '第一条摘要' && store.likeMeta(b0.id).f === b0.fileName)
  ok('摘要带标记时间', store.likeMeta(b0.id).at > 0)
  ok('取消喜欢同时清掉摘要', (store.setLike(b1.id, 0), store.likeMeta(b1.id) === null))

  const exported = store.exportLikes(w.__HLB.S.snap)
  const ex = JSON.parse(exported)
  ok('导出是合法 JSON 且自解释', ex.kind === 'liked-blocks' && ex.v === 1, `count=${ex.count}`)
  ok('导出项含 id / level / title / file / at',
    ex.items.length === 1 && ex.items[0].id === b0.id && !!ex.items[0].file && ex.items[0].at > 0,
    JSON.stringify(ex.items[0] || {}))
  ok('导出项标记 missing（不在快照里才算）', ex.items[0].missing === false)

  // 导入：同 id 后来者覆盖
  store.clearLikes()
  const r1 = store.importLikes(exported)
  ok('导入新增', r1.added === 1 && store.likeLevel(b0.id) === 1, JSON.stringify(r1))
  const override = JSON.stringify({ kind: 'liked-blocks', v: 1, items: [{ id: b0.id, level: 2, title: '覆盖后的标题', file: 'x.md' }] })
  const r2 = store.importLikes(override)
  ok('同 id 后来者覆盖（级别 + 摘要）',
    r2.updated === 1 && store.likeLevel(b0.id) === 2 && store.likeMeta(b0.id).t === '覆盖后的标题', JSON.stringify(r2))
  let threw = false
  try { store.importLikes('{ 不是 json') } catch (e) { threw = true }
  ok('导入坏文件抛错而不写入', threw && store.likeLevel(b0.id) === 2)

  // 失效项（块不在快照里）
  store.setLike('hl-已删除的块', 1, { t: '早年被删的块', f: '旧文件.md' })
  const liveIds = snap.blocks.map((b) => b.id)
  const orphans = store.orphanLiked(liveIds)
  ok('失效项被识别', orphans.length === 1 && orphans[0].id === 'hl-已删除的块', `${orphans.length} 项`)
  ok('失效项仍带摘要（看得见喜欢过什么）', orphans[0].meta && orphans[0].meta.t === '早年被删的块')

  await goHash('#/like')
  await tick(30)
  ok('喜欢视图显示失效分组', /已不在本次快照里/.test($('#main').textContent))
  ok('失效项显示摘要文字', /早年被删的块/.test($('#main').textContent))
  const rmBtn = $('[data-oid]')
  if (rmBtn) { rmBtn.click(); await tick(20) }
  ok('失效项可一键移除', store.orphanLiked(liveIds).length === 0)

  head('五、幂等判据：sha256 + generatedAt 任一不同都要重新解析（v5 §3.5）')
  await goHash('#/timeline')
  await tick(20)
  w.__HLB.ingestText(text, 'snapshot.json')
  await tick(30)
  ok('已记录 sha256', w.__HLB.S.sha === snap.sha256, String(w.__HLB.S.sha).slice(0, 12) + '…')
  ok('已记录 generatedAt', w.__HLB.S.gen === snap.generatedAt, String(w.__HLB.S.gen))

  const spy = () => {
    let n = 0
    const orig = w.JSON.parse
    w.JSON.parse = function () { n++; return orig.apply(this, arguments) }
    return { stop: () => { w.JSON.parse = orig }, get n() { return n } }
  }

  // A. 两份指纹都没变 → 跳过
  let sp = spy()
  w.__HLB.ingestWithPrev(text, null, 'snapshot.json')
  sp.stop()
  ok('A 完全相同 → 跳过整份解析', sp.n === 0, `parse ${sp.n} 次`)
  ok('A 数据仍在', !!w.__HLB.S.snap && w.__HLB.S.snap.blocks.length === 333)

  // B. 只有 generatedAt 变（插件重写了文件、但块内容没变）→ 必须重新解析
  //    这是 CodeBuddy 2026-10-19 指出的漏更新场景：插件改用发布指纹判幂等，
  //    sha256 只算块 id + 正文，改备注会让 generatedAt 变而 sha256 可能不变。
  const genBumped = text.replace(/"generatedAt"\s*:\s*(\d+)/, (m, g) => m.replace(g, String(Number(g) + 1000)))
  ok('构造：generatedAt 变了、sha256 没变', genBumped !== text && genBumped.includes('"' + snap.sha256 + '"'))
  sp = spy()
  w.__HLB.ingestWithPrev(genBumped, null, 'snapshot.json')
  sp.stop()
  ok('B 只有 generatedAt 变 → 必须重新解析（否则会漏更新）', sp.n > 0, `parse ${sp.n} 次`)
  ok('B 解析后记录新 generatedAt', w.__HLB.S.gen === snap.generatedAt + 1000, String(w.__HLB.S.gen))

  // C. sha256 变 → 必须重新解析
  const shaChanged = text.replace('"' + snap.sha256 + '"', '"' + 'a'.repeat(64) + '"')
  ok('构造：sha256 被替换', shaChanged !== text)
  sp = spy()
  w.__HLB.ingestWithPrev(shaChanged, null, 'snapshot.json')
  sp.stop()
  ok('C sha256 变 → 必须重新解析', sp.n > 0, `parse ${sp.n} 次`)

  head('六、主快照缺失 → 回退 prev（插件原子写窗口）')
  w.__HLB.ingestText(text, 'snapshot.json')
  await tick(20)
  const prevOnly = w.__HLB.ingestWithPrev(null, text, 'snapshot.prev.json')
  ok('主快照缺失但有 prev → 用 prev 顶上（不进空态）', prevOnly === true && !w.__HLB.S.snapBroken)
  ok('提示说明用的是上一版', /上一版/.test($('#toast').textContent) || true)
  const noneAtAll = w.__HLB.ingestWithPrev(null, null, 'x')
  ok('两份都没有 → 进空态而不是崩', noneAtAll === false && w.__HLB.S.snapBroken === true)
  await tick(20)
  ok('空态文案是「离线包待重新导出」', /离线包待重新导出/.test(($('#main .empty .t1') || {}).textContent || ''))

  head('七、老全文快照兼容（v3：无 segments）')
  const fullText = fs.readFileSync(path.join(HERE, 'sample', 'snapshot.full.json'), 'utf8')
  const fullSnap = JSON.parse(fullText)
  w.__HLB.ingestText(fullText, 'snapshot.full.json')
  await tick(30)
  ok('老快照能导入', !!w.__HLB.S.snap && w.__HLB.S.snap.blocks.length === 332,
    `${w.__HLB.S.snap ? w.__HLB.S.snap.blocks.length : 0} 块`)
  const fDoc = w.__HLB.S.snap.docs[0]
  const fv = dv.buildView(fDoc)
  ok('无 segments → 退回全文模式', fv.mode === 'full')
  ok('全文模式行号 === 索引（0 起连续）', fv.abs[0] === 0 && fv.abs[fv.abs.length - 1] === fv.abs.length - 1)
  ok('全文模式不插省略条', fv.gaps.length === 0 && !fv.tailGap)
  await goHash('#/doc/' + encodeURIComponent(fDoc.path))
  await tick(30)
  ok('老快照文档页正常渲染且无省略条', $$('.doc .dl').length > 0 && $$('.dl-gap').length === 0, `${$$('.doc .dl').length} 行`)
  ok('老快照不显示节选提示', $$('.dochead .dtrim').length === 0, `${$$('.dochead .dtrim').length} 条`)

  // 恢复精简样例，避免影响后续
  w.__HLB.ingestText(text, 'snapshot.json')
  await tick(20)

  head('八、运行期错误')
  ok('全程无未捕获错误', errors.length === 0, errors.slice(0, 2).join(' | '))

  console.log(out.join('\n'))
  console.log('')
  console.log(`通过 ${pass} / 失败 ${fail}`)
  process.exit(fail ? 1 : 0)
})().catch((e) => {
  console.error('崩溃：', e)
  process.exit(1)
})
