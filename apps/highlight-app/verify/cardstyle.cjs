#!/usr/bin/env node
/**
 * cardstyle.cjs —— 卡片样式回归（jsdom）
 *
 * 覆盖「紧凑列表 / 知识卡片」两套呈现：
 *   1. 默认仍是紧凑列表，既有卡片结构不变（零回归）
 *   2. 切到知识卡片后，主题 / 标题 / 正文 / 标签 / 时间 / 字数 六要素齐全
 *   3. 标题拆分规则（首行当标题的四种边界）
 *   4. 字数口径与列表卡片完全一致
 *   5. 设置持久化 + 顶栏按钮切换 + 设置页两个预览可选
 *   6. 切样式后事件绑定不能丢（进块详情 / 复制 / 展开全文 / 跳文档）
 *
 * 用法：node verify/cardstyle.cjs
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
const info = (t) => out.push(`  · ${t}`)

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
async function goHash(h) { w.location.hash = h; await tick(10) }

/* ---------------------------------------------------------------- 工具 */

const snap = JSON.parse(fs.readFileSync(SNAP, 'utf8'))
const wordCount = (b) => String(b.content || '').replace(/\s/g, '').length

/**
 * 造一个只含指定块的临时快照，用于测标题拆分的边界。
 * 注意：必须换掉 sha256 与 generatedAt —— 幂等判据是「两者都相同就跳过解析」，
 * 沿用原值会被判成同一份镜像而根本不重新解析（正是 v5_check 里钉死的那条）。
 */
let caseN = 0
async function loadOnly(blocks) {
  caseN++
  // 时间流按 createdAt 倒序，样例里的块都是 2026 年；把临时块推到最新，它才会排在第一张
  const now = Date.now()
  const one = {
    ...snap,
    blocks: blocks.map((b, i) => ({ ...b, createdAt: now + caseN * 1e5 + i })),
    docs: [], files: [],
    // 契约三条硬校验：schemaVersion / blockCount === blocks.length / sha256 是 64 位十六进制
    blockCount: blocks.length,
    fileCount: 0,
    docCount: 0,
    sha256: 'c'.repeat(64),
    generatedAt: now + caseN * 1e5,
  }
  w.__HLB.ingestText(JSON.stringify(one), 'case.json')
  await goHash('#/timeline')
  await tick(20)
}

/* ---------------------------------------------------------------- 主流程 */

;(async () => {
  await wait()
  await tick(20)

  head('一、默认样式 = 标准知识卡（现行默认），切到极简列表')
  w.__HLB.ingestText(fs.readFileSync(SNAP, 'utf8'), 'snapshot.json')
  await goHash('#/timeline')
  await tick(20)

  const setStyle = async (target) => {
    for (let i = 0; i < 5 && d.documentElement.getAttribute('data-cstyle') !== target; i++) {
      $('#btn-cstyle').click()
      await tick(20)
    }
  }
  ok('设置默认是 card（标准）', d.documentElement.getAttribute('data-cstyle') === 'card', d.documentElement.getAttribute('data-cstyle'))
  ok('默认渲染 333 张知识卡片', $$('.card.kcard').length === 333, `${$$('.card.kcard').length} 张`)

  await setStyle('list')
  ok('顶栏按钮切到极简态', /极简/.test($('#btn-cstyle').textContent) && d.documentElement.getAttribute('data-cstyle') === 'list', $('#btn-cstyle').textContent.trim())
  ok('极简态 aria-pressed=true', $('#btn-cstyle').getAttribute('aria-pressed') === 'true')
  ok('极简态渲染 333 张列表卡', $$('.card').length === 333, `${$$('.card').length} 张`)
  ok('极简态没有知识卡片', $$('.kcard').length === 0, `${$$('.kcard').length} 张`)
  ok('列表卡仍是 .src 来源行', $$('.card .src').length === 333, `${$$('.card .src').length} 个`)
  ok('列表卡仍是 .c-theme 主题胶囊', $$('.card .c-theme').length > 0, `${$$('.card .c-theme').length} 个`)
  ok('设置已持久化 list', JSON.parse(w.localStorage.getItem('hlb:settings')).cardStyle === 'list')
  const listWc = $$('.card .wc').map((e) => e.textContent.trim())

  head('二、顶栏按钮切回标准知识卡片')
  await setStyle('card')
  ok('顶栏按钮切到标准态', /标准/.test($('#btn-cstyle').textContent) && d.documentElement.getAttribute('data-cstyle') === 'card', $('#btn-cstyle').textContent.trim())
  ok('按钮 aria-pressed=false（标准即未偏置态）', $('#btn-cstyle').getAttribute('aria-pressed') === 'false')
  ok('333 张全部变成知识卡片', $$('.card.kcard').length === 333, `${$$('.card.kcard').length} 张`)
  ok('设置已持久化 card', JSON.parse(w.localStorage.getItem('hlb:settings')).cardStyle === 'card')

  const k = $$('.card.kcard').find((el) => el.querySelector('.kc-theme')) || $('.card.kcard')
  ok('① 主题：有主题的知识卡带 .kc-theme', !!k.querySelector('.kc-theme'), k.querySelector('.kc-theme') ? k.querySelector('.kc-theme').textContent.trim() : '')
  // 2026-10-22 改版：没有标题就不再渲染标题行（旧版「（无标题）」占位已删）
  ok('② 标题：全库不再出现「（无标题）」占位',
    $$('.kcard .kc-title.none').length === 0 && !/（无标题）/.test(k.textContent))
  ok('③ 正文：.c.kc-body 存在', !!k.querySelector('.c.kc-body'))
  // 旧版「无标签」用了 .empty 类，撞上全局空态 `.empty{padding:56px 20px}` 撑出 131px 空白
  ok('④ 标签：不存在渲染出来的空标签行', $$('.kcard .kc-tags').every((e) => e.querySelector('.tag')))
  ok('④b 标签：全库不再出现「无标签」占位',
    $$('.kcard .kc-tags.empty').length === 0 && !/无标签/.test(k.textContent))
  ok('⑤ 时间：.kc-time 是 YYYY-MM-DD', /^\d{4}-\d{2}-\d{2}$/.test((k.querySelector('.kc-time') || {}).textContent || ''), (k.querySelector('.kc-time') || {}).textContent)
  ok('⑥ 字数：.kc-wc 以「字」收尾', /\d+\s*字$/.test((k.querySelector('.kc-wc') || {}).textContent || ''), (k.querySelector('.kc-wc') || {}).textContent)

  head('二·b、改版的视觉契约（主题色身份 / 卡片化）')
  ok('卡片带主题色相偏移变量 --sp', /--sp:\s*-?\d+/.test(k.getAttribute('style') || ''), k.getAttribute('style') || '')
  const hueOf = (el) => ((el.getAttribute('style') || '').match(/--sp:\s*(-?\d+)/) || [])[1]
  const byTheme = {}
  for (const e of $$('.kcard')) {
    const t = (e.querySelector('.kc-theme') || {}).textContent
    if (!t) continue
    ;(byTheme[t] = byTheme[t] || []).push(hueOf(e))
  }
  const dup = Object.entries(byTheme).find(([, v]) => v.length >= 2)
  ok('同一主题 → 同一色相（稳定映射）',
    !!dup && dup[1].every((h) => h === dup[1][0]),
    dup ? `${dup[0]} ${dup[1].slice(0, 3).join('/')}` : '样本里没有重复主题')
  ok('头部是通栏色帽 .kc-head', $$('.kcard .kc-head').length === $$('.kcard').length)
  ok('底栏有文档图标 .kc-ico（不再用 emoji）', !!k.querySelector('.kc-foot .kc-ico'))
  ok('底栏有字数 · 相对时间分隔', !!k.querySelector('.kc-foot .kc-sep') && !!k.querySelector('.kc-foot .kc-rel'))
  ok('正文给了四行额度（clamp 由 CSS 控制，DOM 上只认 .kc-body）', !!k.querySelector('.kc-wrap > .c.kc-body'))

  head('三、字数口径必须与列表一致')
  const cardWc = $$('.kcard .kc-wc').map((e) => e.textContent.trim())
  ok('知识卡片都有字数', cardWc.length === 333, `${cardWc.length} 个`)
  ok('字数文案与列表态逐条相同', cardWc.join('|') === listWc.join('|'), `首条：列表 ${listWc[0]} / 卡片 ${cardWc[0]}`)
  // 时间流按创建时间倒序，首张卡 ≠ blocks[0]，按 data-block 反查真实块再比
  const firstId = $('.card.kcard').getAttribute('data-block')
  const b0 = snap.blocks.find((x) => x.id === firstId)
  ok('字数数值 = 正文去空白后的字符数', cardWc[0] === wordCount(b0) + ' 字', `${cardWc[0]} vs ${wordCount(b0)} 字（${firstId}）`)

  head('四、标题拆分规则（首行当标题的边界）')
  const mk = (id, content, extra) => ({ id, content, title: '', tags: [], theme: '主题', filePath: 'a/b.md', fileName: 'b.md', lineNumber: 1, createdAt: 1760000000000, ...extra })

  // 1) 首行短 + 多行 → 首行当标题
  await loadOnly([mk('t1', '联邦制对多样性的容纳\n这是一段正文，讲的是制度如何容纳差异。')])
  ok('短首行当标题', $('.kc-title').textContent.trim() === '联邦制对多样性的容纳', $('.kc-title').textContent.trim())
  ok('正文不再含标题那行', !$('.kc-body').textContent.includes('联邦制对多样性的容纳'), $('.kc-body').textContent.trim().slice(0, 30))

  // 2) 单行 → 整段是正文，不再有标题行（旧版显示「（无标题）」占位）
  await loadOnly([mk('t2', '就这一行，没有标题也没有别的')])
  ok('单行时没有标题行（不留占位）', !$('.kc-title'), $('.kc-title') ? $('.kc-title').textContent.trim() : '无')
  ok('单行时正文是原样整段', $('.kc-body').textContent.trim() === '就这一行，没有标题也没有别的')

  // 3) 首行以句号结尾 → 是一句话，不当标题
  await loadOnly([mk('t3', '这是一句完整的话。\n后面还有一点补充。')])
  ok('首行以句号结尾 → 不当标题', !$('.kc-title'), $('.kc-title') ? $('.kc-title').textContent.trim() : '无')
  ok('首行以句号结尾 → 正文含首行', $('.kc-body').textContent.includes('这是一句完整的话。'))

  // 4) 首行超过 40 字 → 太长了，不当标题
  const long = '这是一段非常非常长的首行文字用来测试超过四十个字符之后是否还会被误判成标题的判断逻辑是否正确'
  await loadOnly([mk('t4', long + '\n正文正文')])
  ok('首行超 40 字 → 不当标题', !$('.kc-title'), `首行 ${long.length} 字`)

  // 5) 插件真的给了 title 字段 → 以它为准
  await loadOnly([mk('t5', '正文内容只有一行', { title: '插件给的标题' })])
  ok('插件给了 title 就以 title 为准', $('.kc-title').textContent.trim() === '插件给的标题', $('.kc-title').textContent.trim())
  ok('title 存在时正文是完整 content', $('.kc-body').textContent.trim() === '正文内容只有一行')

  // 6) 有标签才渲染 chip，且最多 4 个 + 「+N」
  await loadOnly([mk('t6', '带标签\n正文', { tags: ['一', '二', '三', '四', '五', '六'] })])
  ok('标签 chip 最多 4 个', $$('.kc-tags .tag').length === 4, `${$$('.kc-tags .tag').length} 个`)
  ok('超出部分显示 +N', ($('.kc-tmore') || {}).textContent === '+2', ($('.kc-tmore') || {}).textContent || '')

  head('五、缺省值：没有就不占位（无主题 / 无标签）')
  await loadOnly([{ id: 'x1', content: '标题行\n正文', title: '', tags: [], theme: '', filePath: 'a/b.md', fileName: 'b.md', lineNumber: 1, createdAt: 1760000000000 }])
  ok('无主题时不渲染主题胶囊（不是「未分类」）', !$('.kc-theme'), $('.kc-theme') ? $('.kc-theme').textContent.trim() : '无')
  ok('无标签时不渲染标签行（不是「无标签」）', !$('.kc-tags'), $('.kc-tags') ? $('.kc-tags').textContent.trim() : '无')
  ok('无主题卡片走中性灰（不冒充绿色主题）', $('.card.kcard').classList.contains('kcard-plain'))
  ok('卡片内不存在全局空态块 .empty（131px 空白 bug 的回归钉）', $$('.card.kcard .empty').length === 0)

  head('六、切样式后交互不能丢')
  w.__HLB.ingestText(fs.readFileSync(SNAP, 'utf8'), 'snapshot.json')
  await goHash('#/timeline')
  await tick(20)
  const id0 = $('.card.kcard').getAttribute('data-block')
  ok('知识卡片仍带 data-block', !!id0)
  ok('动作按钮齐全（喜欢/复制/跳转/更多）', $$('.card.kcard [data-act]').length >= 4, `${$$('.card.kcard [data-act]').length} 个`)

  // 展开全文
  const card0 = $('.card.kcard')
  const cexp = card0.querySelector('[data-cexp]')
  ok('有展开全文按钮', !!cexp)
  cexp.click()
  await tick(10)
  ok('点展开后卡片带 open 类', $('.card.kcard').classList.contains('open'))
  ok('点展开后按钮文案变「收起」', $('.card.kcard [data-cexp]').textContent.trim() === '收起')

  // 点卡片进块详情
  $('.card.kcard').click()
  await tick(20)
  ok('点知识卡片能进块详情', w.location.hash.indexOf('#/block/') === 0, w.location.hash)

  // 源文件跳转
  await goHash('#/timeline')
  await tick(20)
  const srcEl = $('.card.kcard .kc-file')
  const firstId2 = $('.card.kcard').getAttribute('data-block')
  const b2 = snap.blocks.find((x) => x.id === firstId2)
  ok('底栏有源文件（带 data-src）', !!srcEl && srcEl.getAttribute('data-src') === b2.filePath,
    srcEl ? srcEl.getAttribute('data-src') : '')
  srcEl.click()
  await tick(20)
  ok('点源文件能进文档', /^#\/doc\//.test(w.location.hash), w.location.hash)

  // 喜欢按钮
  await goHash('#/timeline')
  await tick(20)
  const likeBtn = $('.card.kcard [data-act="like"]')
  likeBtn.click()
  await tick(20)
  ok('喜欢按钮可用（写入本地）', Object.keys(w.localStorage).some((k) => k.indexOf('hl-like:') === 0), '已有 hl-like 键')

  head('七、设置页两个样式都能选')
  await goHash('#/settings')
  await tick(20)
  ok('设置页有卡片样式区', !!$('.cs-cards'))
  ok('列出三种样式（含缩略预览）', $$('[data-cstyle-pick]').length === 3, `${$$('[data-cstyle-pick]').length} 个`)
  ok('当前 card 处于选中态', $('[data-cstyle-pick="card"]').classList.contains('on'))
  // v29 起第三套是「图鉴资料」；v31 改成信纸版式（深色封条 + 信纸正文 + meta 行），
  // 预览块跟着改：p-band（封条）+ p-paper（信纸正文）+ p-kick（meta）
  ok('预览块真的画出来了（列表/卡片/资料各一块）',
    $$('.cs-prev').length === 3 && $$('.cs-prev .p-theme').length === 2 &&
    $$('.cs-prev .p-title').length === 1 && $$('.cs-prev-mag .p-band').length === 1 &&
    $$('.cs-prev-mag .p-paper').length === 1,
    `${$$('.cs-prev').length} / p-theme ${$$('.cs-prev .p-theme').length} / mag-band ${$$('.cs-prev-mag .p-band').length} / mag-paper ${$$('.cs-prev-mag .p-paper').length}`)

  $$('[data-cstyle-pick]').find((b) => b.getAttribute('data-cstyle-pick') === 'list').click()
  await tick(20)
  ok('点「紧凑列表」后设置写回 list', JSON.parse(w.localStorage.getItem('hlb:settings')).cardStyle === 'list')
  await goHash('#/timeline')
  await tick(20)
  ok('回到时间流已变回列表卡片', $$('.kcard').length === 0 && $$('.card').length === 333, `kcard ${$$('.kcard').length} / card ${$$('.card').length}`)
  ok('顶栏按钮文案同步回「极简」', /极简/.test($('#btn-cstyle').textContent), $('#btn-cstyle').textContent.trim())

  head('八、无脚本报错')
  ok('全程无 console.error / 未捕获异常', errors.length === 0, errors.slice(0, 3).join(' | '))

  console.log(out.join('\n'))
  console.log(`\n**${pass} 通过 / ${fail} 失败**`)
  process.exit(fail ? 1 : 0)
})().catch((e) => { console.error(e); process.exit(1) })
