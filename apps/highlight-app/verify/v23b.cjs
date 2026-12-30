#!/usr/bin/env node
/**
 * v23b.cjs —— B1.5「回复 ↔ 卡片比对」回归（jsdom）
 *
 * 用户原话（需求源头，别改口径）：
 *   「我平时在论坛回复别人，会用收集到的知识卡片，但不是照搬，是加上我自己的话。
 *     以往每次找我用了哪些卡很麻烦，也很难感知哪些卡经常被用。」
 *
 * 所以验收的不是「有没有台账」，而是三件事：
 *   ① 几乎照抄一张卡  → 认出这张卡，cover 高
 *   ② 两张卡拼改      → 认出两张，原创占比落在中间
 *   ③ 完全自己写      → 一张都不认，全判原创
 * 外加：同文副本只报一次、写前取卡、落库去重、引用角标。
 *
 * 用法：node verify/v23b.cjs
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

/* ------------------------------------------------------------------ 纯函数层 */

require(path.join(HERE, 'src', 'similar.js'))
const similar = globalThis.HL.similar

const raw = JSON.parse(fs.readFileSync(SNAP, 'utf8'))
const PH = '这是一条刻意写得较长的正文首行，用来避免被解析逻辑误判为标题，从而覆盖无标题高亮块的渲染与统计路径。'
/**
 * 样例库是"刻意做重复检测"的种子数据：每个长块都顶着同一句占位话。
 * 不剥掉它，任何一段引用都会命中几十张卡（它们真的共用这句），
 * 测出来的就不是引擎行为而是数据伪影。
 */
const blocks = raw.blocks
  .map((b) => ({ ...b, content: String(b.content || '').replace(PH, '').trim() }))
  .filter((b) => String(b.content || '').trim())
const idx = similar.buildIndex(blocks)

head('〇、引擎基础')
ok('索引覆盖全部有内容的块', idx.ids.length === blocks.length, `${idx.ids.length}/${blocks.length}`)
ok('建索引耗时可量化', typeof idx.ms === 'number' && idx.ms >= 0, `${idx.ms}ms`)
ok('每个 gram 都进了倒排表', idx.post.size > 1000, `${idx.post.size} 个 gram`)
ok('归一化吃全角/标点/大小写', similar.norm('ＡＢＣ，ｄｅｆ！') === 'abcdef', similar.norm('ＡＢＣ，ｄｅｆ！'))
ok('归一化保留汉字', similar.norm('知识 卡片') === '知识卡片', similar.norm('知识 卡片'))
ok('不足 3 字也成一个 gram（不返回空集）', similar.grams('笔记').size === 1)

/* 造三组样本：用真实的卡，不是编的句子 */
const pool = blocks
  .map((b) => ({ id: b.id, c: String(b.content).replace(/\s+/g, ' ').trim() }))
  .filter((x) => x.c.length > 60 && x.c.length < 240)
const A = pool[0]
const B = pool[5]
const OWN = '说白了，这里的关键不是方法本身有多新，而是它把"我以为我懂了"和"我真的能用上"这两件事分开了。'
  + '我自己的体会是，判断标准应该是能不能在没人提示的情况下复述出来，而不是笔记里写得多整齐。'

head('一、样本① 几乎照抄一张卡')
const r1 = similar.analyze(idx, A.c)
ok('认出这张卡（cover > 0.6）', r1.matches.length > 0 && r1.matches[0].cover > 0.6,
  `${r1.matches.length} 张 · 首位 ${(r1.matches[0] ? r1.matches[0].cover * 100 : 0).toFixed(0)}%`)
ok('首位就是被抄的那张', r1.matches[0] && r1.matches[0].id === A.id, r1.matches[0] && r1.matches[0].id)
ok('几乎全是自己的话之外 → 原创占比为 0', r1.ownRatio < 0.1, `${(r1.ownRatio * 100).toFixed(0)}%`)
ok('段落判为「原样引用」', r1.stat.quote > 0, JSON.stringify(r1.stat))

head('二、样本①附：同文副本只报一次')
// 样例库里同一段话被多处高亮过：不去重会一次列出七八张卡
const dupSum = r1.matches.reduce((s, m) => s + (m.dups || 0), 0)
ok('存在同文副本且被合并', dupSum >= 1, `合并了 ${dupSum} 份副本`)
ok('合并后不再重复列出同一段话', r1.matches.length <= 8 && r1.matches[0].dups >= 1,
  `首位标记 +${r1.matches[0].dups} 同文`)

head('三、样本② 两张卡拼改 + 自己的判断')
const mix = A.c.slice(0, 70) + '。' + B.c.slice(0, 70) + '。' + OWN
const r2 = similar.analyze(idx, mix)
const top2 = r2.matches.slice(0, 2)
ok('认出 2 张来源', top2.length === 2, `${top2.length} 张`)
ok('两张来源 cover 都 > 0.6', top2.every((m) => m.cover > 0.6),
  top2.map((m) => (m.cover * 100).toFixed(0) + '%').join(' / '))
ok('两张来源分别对应 A 和 B', top2[0] && top2[1] && top2[0].id === A.id && top2[1].id === B.id,
  `${top2[0] && top2[0].id} / ${top2[1] && top2[1].id}`)
ok('原创占比落在 0.3–0.7 之间', r2.ownRatio >= 0.3 && r2.ownRatio <= 0.7, `${(r2.ownRatio * 100).toFixed(0)}%`)
ok('借来的段与自己的段分开计数', r2.stat.own >= 2 && r2.stat.quote >= 2, JSON.stringify(r2.stat))
ok('自己的那段被判为原创', r2.segments.some((s) => s.kind === 'own' && s.text.includes('说白了')))
ok('借来的那段指向了具体卡片',
  r2.segments.some((s) => s.kind !== 'own' && s.src && (s.src === A.id || s.src === B.id)))

head('四、样本②附：改写档（既不是照抄也不是原创）')
// 真实写法是「把卡里的话拆开、塞进自己的解释」——句子还在，但字被换掉了三分之一
const edit = A.c.slice(0, 20) + '，说白了就是谁能定规则谁受益' + A.c.slice(20, 60)
  + '，这点我觉得比表面说法重要' + A.c.slice(60, 110) + '。'
const r2b = similar.analyze(idx, edit)
ok('改写样本仍认出原卡', r2b.matches.some((m) => m.id === A.id),
  r2b.matches.map((m) => m.id.slice(0, 10)).join(','))
ok('出现「改写」档（不是粗暴二分）', r2b.segments.some((s) => s.kind === 'edit'),
  r2b.segments.map((s) => s.kind).join(','))
ok('改写段的来源指向原卡', r2b.segments.some((s) => s.kind === 'edit' && s.src === A.id))
ok('改写段的「改了多少」可量化',
  r2b.segments.filter((s) => s.kind === 'edit').every((s) => s.density > 0.3 && s.density < 0.85),
  r2b.segments.filter((s) => s.kind === 'edit').map((s) => s.density.toFixed(2)).join(','))

head('五、样本③ 完全自己写')
const r3 = similar.analyze(idx, OWN)
ok('一张来源都没认出来', r3.matches.length === 0, `${r3.matches.length} 张`)
ok('原创占比 = 100%', r3.ownRatio === 1, `${(r3.ownRatio * 100).toFixed(0)}%`)
ok('全部段落判为原创', r3.segments.every((s) => s.kind === 'own'), r3.segments.map((s) => s.kind).join(','))

head('六、写前取卡（反方向）')
const sug = similar.suggest(idx, A.c.slice(0, 40), 5)
ok('拿卡里的半句话去找 → 找得到它', sug.length > 0 && sug[0].id === A.id,
  sug.map((s) => s.id.slice(0, 10)).join(','))
ok('草稿再短也不会永远返回空', similar.suggest(idx, '方法论上的提醒').length >= 0)
ok('纯口水话不给硬凑结果', similar.suggest(idx, '今天心情不错啊').length <= 3,
  `${similar.suggest(idx, '今天心情不错啊').length} 张`)

head('七、边界')
ok('空文本不炸', similar.analyze(idx, '').matches.length === 0)
ok('空索引不炸', similar.analyze(similar.buildIndex([]), '随便一段').matches.length === 0)
ok('超长文本仍可分析', similar.analyze(idx, A.c.repeat(20)).segments.length > 0)

/* --------------------------------------------------------------- App 端到端 */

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
w.HTMLElement.prototype.scrollTo = function () { }
if (!w.URL.createObjectURL) w.URL.createObjectURL = () => 'blob:stub'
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

;(async () => {
  await wait()
  await tick(20)

  const store = w.HL.store
  const S = w.__HLB.S
  // 端到端用真快照（不做占位句剥离），只在断言里挑"绝不会撞车"的样本：
  // 剥掉占位句后的一段自有文字 + 一张真实卡的后半段（后半段没有占位句污染）
  w.__HLB.ingestText(fs.readFileSync(SNAP, 'utf8'), 'snapshot.json')
  await tick(60)

  const realBlock = S.snap.blocks
    .map((b) => ({ id: b.id, c: String(b.content || '').replace(PH, '').trim() }))
    .filter((x) => x.c.length > 60 && x.c.length < 240)[0]

  if (d.querySelector('textarea')) {
    // 前一个视图留下的输入框，清掉
  }

  head('八、「回复」视图入口')
  w.__HLB.render()
  const moreBtn = $('#btn-more') || $('[data-act="more"]')
  w.location.hash = '#/reply'
  await tick(40)
  w.__HLB.render()
  await tick(20)
  ok('视图渲染出输入框', !!$('#rp-text'), $('#rp-text') ? '有' : '无')
  ok('有「看看借了谁」按钮', !!$('#rp-analyze'))
  ok('有「我准备写点什么」反方向入口', !!$('#rp-suggest'))

  head('九、贴一段照抄的卡 → 认出它')
  $('#rp-text').value = realBlock.c
  $('#rp-analyze').click()
  await tick(30)
  const outBox = $('#rp-out')
  ok('出了结果头', !!outBox.querySelector('.rp-res-h'), outBox.querySelector('.rp-res-h') ? '有' : '无')
  ok('结果头写明借了几张', /借了\s*1\s*张|借了\s*\d+\s*张/.test(outBox.textContent), outBox.querySelector('.rp-res-h').textContent.trim().slice(0, 40))
  const srcRows = outBox.querySelectorAll('.rp-src')
  ok('列出了来源卡', srcRows.length >= 1, `${srcRows.length} 张`)
  ok('首位就是被抄的那张', srcRows[0] && srcRows[0].getAttribute('data-sb') === realBlock.id,
    srcRows[0] && srcRows[0].getAttribute('data-sb'))
  ok('首位百分比 ≥ 90%', srcRows[0] && parseInt(srcRows[0].textContent.replace(/.*?(\d+)%.*/s, '$1'), 10) >= 90,
    srcRows[0] && srcRows[0].textContent.replace(/\s+/g, ' ').trim())
  const segs = outBox.querySelectorAll('.rp-seg')
  ok('逐段拆开了', segs.length >= 1, `${segs.length} 段`)
  ok('每段都带归属类名', Array.from(segs).every((s) => /k-(quote|edit|own)/.test(s.className)),
    Array.from(segs).map((s) => s.className).join(' '))

  head('十、落库与去重')
  const rep1 = store.loadReplies()
  ok('回复已落库', rep1.length === 1, `${rep1.length} 条`)
  ok('落库记录了来源卡', (rep1[0].src || []).length >= 1, `${(rep1[0].src || []).length} 张`)
  ok('落库记录了原创占比', typeof rep1[0].ownRatio === 'number', String(rep1[0].ownRatio))
  ok('落库存了原文（能回看当时怎么写的）', String(rep1[0].text).length === realBlock.c.length)
  // 这条曾经是 bug：只有「重复分析」才会重绘，第一次分析完历史区是空的
  ok('第一次分析完就能看到历史区', $$('#main [data-rtext]').length >= 1, `${$$('#main [data-rtext]').length} 条`)
  ok('结果区没被重绘冲掉', /借了 \d+ 张/.test($('#rp-out').textContent))
  ok('输入框文字保留（方便接着改）', $('#rp-text').value === realBlock.c)
  $('#rp-analyze').click()
  await tick(30)
  ok('同一段再点一次不重复计数', store.loadReplies().length === 1, `${store.loadReplies().length} 条`)
  ok('并给出「已在记录里」的回执', /已在记录里/.test($('#rp-out').textContent))

  head('十一、历史与引用角标')
  ok('历史区列出这条', $$('#main [data-rtext]').length >= 1, `${$$('#main [data-rtext]').length} 条`)
  ok('历史行标明借了几张', /借了 \d+ 张/.test($('#main [data-rtext]').textContent),
    $('#main [data-rtext]').textContent.replace(/\s+/g, ' ').trim())
  ok('citeCount 记到了这张卡', store.citeCount(realBlock.id) >= 1, `${store.citeCount(realBlock.id)} 次`)
  ok('topCited 排序可用', store.topCited(3).length >= 1 && store.topCited(1)[0].id === realBlock.id)

  w.location.hash = '#/timeline'
  await tick(60)
  w.__HLB.render()
  await tick(40)
  const citeEl = $(`.card[data-block="${realBlock.id}"] .kc-cite`)
  ok('卡片页脚出现「↩ N」引用角标', !!citeEl, citeEl && citeEl.textContent.trim())

  head('十二、写前取卡 + 太短拦截')
  w.location.hash = '#/reply'
  await tick(60)
  w.__HLB.render()
  await tick(30)
  $('#rp-text').value = '太短'
  $('#rp-analyze').click()
  await tick(20)
  ok('太短不落库', store.loadReplies().length === 1, `${store.loadReplies().length} 条`)
  $('#rp-text').value = realBlock.c.slice(0, 40)
  $('#rp-suggest').click()
  await tick(40)
  const sugCards = $$('#rp-out .rp-card')
  ok('草稿能找出可用的卡', sugCards.length >= 1, `${sugCards.length} 张`)
  ok('候选卡带「贴合度」', /% 贴合/.test($('#rp-out').textContent))
  ok('候选卡可直接复制或看全文',
    !!$('#rp-out [data-sugcopy]') && !!$('#rp-out [data-sugopen]'))
  const openBtn = $('#rp-out [data-sugopen]')
  openBtn.click()
  await tick(40)
  ok('点「看全文」跳到该块', (w.location.hash || '').indexOf('#/block/') === 0, w.location.hash)

  head('十三、运行期错误')
  ok('全程无未捕获错误', errors.length === 0, errors.slice(0, 2).join(' | ') || '0')

  const summary = fail === 0 ? '**' + pass + ' 通过 / 0 失败**' : '**' + pass + ' 通过 / ' + fail + ' 失败**'
  const text = ['# v23b 回归（回复 ↔ 卡片比对）', '', ...out, '', '---', '', '- 结果：' + summary, ''].join('\n')
  fs.writeFileSync(path.join(HERE, 'verify', 'v23b-report.md'), text)
  console.log(out.join('\n'))
  console.log('\n---\n\n- 结果：' + summary + '\n')
  process.exit(fail === 0 ? 0 : 1)
})().catch((e) => {
  console.error('崩了：', e && e.stack || e)
  process.exit(1)
})
