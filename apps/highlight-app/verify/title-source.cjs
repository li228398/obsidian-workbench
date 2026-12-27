#!/usr/bin/env node
/**
 * title-source.cjs —— 标题来源与「只改标题」更新记录回归（jsdom）
 *
 * 背景（2026-10-22 插件侧链路打通，见 数据交付-给App方.md §7.5）：
 *   UI 设标题 → data.json → 重扫按 id 合并 → snapshot.blocks[].title；
 *   content 不含标题行。外部 App 必须只认 blocks[].title，不解析正文拿标题。
 *   另外实测插件 contentHash（contentFingerprint）只覆盖正文、发布指纹也不含 title，
 *   所以 App 的更新记录必须自己把 title / note 纳入「修改」判据，否则「只改标题」
 *   会被显示成「块内容无变化」。
 *
 * 覆盖：
 *   1. 真实块夹具（hl-1754248517-w6p8e，2026-10-22 测试库镜像原样拷贝）：
 *      知识卡片与列表都用 blocks[].title，正文原样、不重复、不拆首行
 *   2. 镜像契约守护：content 不含 [title:: 元数据行、不含 ^hl- 锚点行
 *   3. 字数口径：title 不计入，卡片与列表一致（真实块 = 43 字）
 *   4. 兜底拆分仍可用（title 空的旧镜像形状，与 cardstyle 边界互补）
 *   5. title-only / note-only 变更 → 更新记录记「修改」（contentHash 不变也要显示）
 *   6. content-only 变更 → 仍然记「修改」（既有判据不回归）；无变化 → 不误报
 *
 * 用法：node verify/title-source.cjs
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

/* ---------------------------------------------------------------- 夹具 */

/**
 * 真实块：2026-10-22 07:38 测试库「高亮块镜像/snapshot.json」原样拷贝。
 * 它是全库唯一带 title 的块（md 里写作 `> [title:: 测试]`），
 * 用来钉死「标题走 blocks[].title、content 不含标题行」这条新链路。
 */
const REAL = {
  id: 'hl-1754248517-w6p8e',
  content: '暂存的想法\n参议院席位均等的设计，本质上是对小州主权的制度性补偿。\n#种子数据/读书 #摘录',
  title: '测试',
  note: '',
  tags: ['种子数据/读书', '摘录'],
  theme: '联邦',
  filePath: '高亮块种子数据/读书笔记/读书-08.md',
  fileName: '读书-08.md',
  lineNumber: 13,
  createdAt: 1754248517000,
  updatedAt: 1792626086171,
  fileModifiedAt: 1792626085624,
  contentHash: '15f6caaa2222d0836e33421e09e7fbad5854ecf818c50d308ed5508b77356426',
  meta: {
    copiedCount: 0, lastCopiedAt: null, isFavorite: false, isStar: false,
    lastAccessedAt: null, planToCite: false,
  },
  context: {
    sectionPath: ['读书-08'],
    before: '> 种子数据：读书笔记 · 用于验证插件在数据充足时的表现。\n#种子数据/读书 #摘录',
    after: '> [!highlight-共和]\n> 这是一条刻意写得较长的正文首行，用来避免被解析逻辑误判为标题，从而覆盖无标题高亮块的渲染与统计路径。',
    lineStart: 13,
    lineEnd: 18,
  },
}

/** 合成块：title 空的旧镜像形状（短首行 + 多行正文），走兜底拆分 */
const UNTITLED = {
  id: 'hl-1760000000000-abcde',
  content: '联邦制对多样性的容纳\n这是一段正文，讲的是制度如何容纳差异。',
  title: '',
  note: '',
  tags: [],
  theme: '央地',
  filePath: 'a/b.md',
  fileName: 'b.md',
  lineNumber: 1,
  createdAt: 1760000000000,
  updatedAt: 1760000000000,
  fileModifiedAt: 1760000000000,
  contentHash: 'b'.repeat(64),
  meta: {},
  context: null,
}

const snap = JSON.parse(fs.readFileSync(SNAP, 'utf8'))

/**
 * 造一份只含指定块的临时快照并喂给 App。
 * 注意：必须换掉 sha256 与 generatedAt —— 幂等判据是「两者都相同就跳过」，
 * 沿用原值会被判成同一份镜像而根本不重新解析（v5_check 钉死的那条）。
 */
let caseN = 0
async function loadSnap(blocks) {
  caseN++
  const now = 1792700000000 + caseN * 1e5
  const one = {
    ...snap,
    blocks,
    docs: [], files: [],
    blockCount: blocks.length,
    fileCount: 0,
    docCount: 0,
    sha256: String(caseN).repeat(64).slice(0, 64),
    generatedAt: now,
  }
  w.__HLB.ingestText(JSON.stringify(one), 'case.json')
  await goHash('#/timeline')
  await tick(20)
  return one
}

const updList = () => JSON.parse(w.localStorage.getItem('hlb:updates') || '[]')
const kcOf = (id) => $(`.card.kcard[data-block="${id}"]`)
const lcOf = (id) => $(`.card[data-block="${id}"]`)

/**
 * v29 起卡片样式是三档（列表 → 知识卡片 → 杂志专栏），
 * 原来「点一次 #btn-cstyle 就切一档」的写法会把杂志当成列表断言（实测 .t 取不到 → 直接崩）。
 * 改成写设置 + 重放：语义明确，以后加第四档也不用改这里。
 */
async function setCstyle(key) {
  const s = JSON.parse(w.localStorage.getItem('hlb:settings') || '{}')
  s.cardStyle = key
  w.localStorage.setItem('hlb:settings', JSON.stringify(s))
  w.__HLB.applySettings()
  w.__HLB.render()
  await tick(30)
}

/* ---------------------------------------------------------------- 主流程 */

;(async () => {
  await wait()
  await tick(20)

  head('一、标题来源 = blocks[].title（真实块夹具）')
  await setCstyle('card')          // 切成知识卡片
  await loadSnap([REAL, UNTITLED])
  const recBase = updList()[0]
  ok('首次载入只记基线（first=true）', !!recBase && recBase.first === true,
    recBase ? `first=${recBase.first} +${recBase.addN}` : '无记录')

  const kc = kcOf(REAL.id)
  ok('知识卡片标题 = 「测试」（blocks[].title）', !!kc && kc.querySelector('.kc-title').textContent.trim() === '测试',
    kc ? kc.querySelector('.kc-title').textContent.trim() : '卡片未找到')
  // v23 起：正文末尾那行「#标签」会被剥掉（标签已由胶囊展示，留着就是重复）。
  // 所以"正文原样"的基准是 content 去掉末尾标签行，而不是 content 字面。
  const BODY = REAL.content.replace(/(?:\r?\n)+\s*(?:#[^\s#]+\s*)+$/, '')
  const kcBody = kc.querySelector('.kc-body').textContent.trim()
  ok('正文首行是「暂存的想法」（标题没被并进正文）', kcBody.split('\n')[0] === '暂存的想法', kcBody.slice(0, 20))
  ok('正文 = content 去掉末尾标签行（v23 起）', kcBody === BODY, `${kcBody.length} vs ${BODY.length} 字`)
  ok('正文里不再重复一排 #标签', !/#种子数据\/读书/.test(kcBody))
  ok('正文不出现标题二字（无重复展示）', !kcBody.includes('测试'))

  await setCstyle('list')          // 切回紧凑列表
  const lc = lcOf(REAL.id)
  ok('列表样式 .t = 「测试」', !!lc && lc.querySelector('.t').textContent.trim() === '测试',
    lc ? lc.querySelector('.t').textContent.trim() : '卡片未找到')
  ok('列表样式正文 = content 去掉末尾标签行', lc.querySelector('.c').textContent.trim() === BODY,
    `${lc.querySelector('.c').textContent.trim().length} vs ${BODY.length} 字`)
  await setCstyle('card')          // 再切回知识卡片

  head('二、镜像契约守护：content 是纯正文')
  ok('content 不含 [title:: 元数据行', !REAL.content.includes('[title::'))
  ok('content 不含 ^hl- 锚点行', !REAL.content.includes('^hl-'))
  ok('content 不以标题行开头', !REAL.content.startsWith(REAL.title))
  ok('夹具 title 非空（链路已通的实证）', REAL.title === '测试' && REAL.contentHash.length === 64)

  head('三、字数口径：title 不计入，两样式一致')
  const wcCard = kcOf(REAL.id).querySelector('.kc-wc').textContent.trim()
  ok('知识卡片字数 = 43 字（实测口径，硬编码防漂移）', wcCard === '43 字', wcCard)
  await setCstyle('list')
  const wcList = lcOf(REAL.id).querySelector('.wc').textContent.trim()
  ok('列表字数与卡片一致', wcList === wcCard, `列表 ${wcList} / 卡片 ${wcCard}`)
  await setCstyle('card')

  head('四、兜底拆分仍可用（title 空的旧镜像形状）')
  const ku = kcOf(UNTITLED.id)
  ok('title 空 + 短首行 → 首行当标题（兼容旧镜像）',
    !!ku && ku.querySelector('.kc-title').textContent.trim() === '联邦制对多样性的容纳',
    ku ? ku.querySelector('.kc-title').textContent.trim() : '卡片未找到')
  ok('兜底拆分后正文不含首行', !ku.querySelector('.kc-body').textContent.includes('联邦制对多样性的容纳'))

  head('五、只改标题 / 备注也要进更新记录（contentHash 不变）')
  // v32 起：指纹/generatedAt 变了但块内容零变化 → 整条更新流水都不记
  // （否则「镜像更新」页会被一排「块内容无变化」刷屏）。旧断言还期望记一条
  // first=false 的空卡，口径已过时，这里按 v32 的真实策略对齐。
  const nBefore = updList().length
  await loadSnap([REAL, UNTITLED])                       // 与首次同一份内容、新 gen/sha
  const rec1 = updList()[0]
  ok('重复载入同一份 → 不记空更新卡（v32 噪声抑制）', updList().length === nBefore, `${nBefore} → ${updList().length}`)
  // 首基（first=true）本来就会把首次读入的块记成 +N，那是基线不是变更；
  // 要断言的是「除此之外没有产生任何 first=false 的变更记录」。
  ok('内容无变化 → 不误报（首基之外没有任何变更记录）',
    updList().every((r) => r.first === true),
    updList().map((r) => `first=${r.first} +${r.addN} ~${r.modN} -${r.delN}`).join(' | '))

  // 此后每份都在上一份基础上只动一个字段，modN 必须恰好是 1
  const T = { ...REAL, title: '联邦制度设计' }
  await loadSnap([T, UNTITLED])                          // 只改标题
  const rec3 = updList()[0]
  ok('只改标题 → 记 1 处修改', !!rec3 && rec3.modN === 1 && rec3.first === false,
    rec3 ? `+${rec3.addN} ~${rec3.modN} -${rec3.delN}` : '无记录')
  ok('修改摘要是新标题', !!rec3 && rec3.mod[0] && rec3.mod[0].t.indexOf('联邦制度设计') === 0,
    rec3 && rec3.mod[0] ? rec3.mod[0].t : '')
  ok('状态条显示 ~1', /~1/.test($('#sb-info').textContent), $('#sb-info').textContent.replace(/\s+/g, ' ').slice(-40))

  await loadSnap([T, { ...UNTITLED, note: '一句备注' }]) // 只改备注（标题保持已改态）
  const rec4 = updList()[0]
  ok('只改备注 → 记 1 处修改', !!rec4 && rec4.modN === 1,
    rec4 ? `+${rec4.addN} ~${rec4.modN} -${rec4.delN}` : '无记录')

  await loadSnap([{ ...T, content: REAL.content + '\n补写的一句。' }, { ...UNTITLED, note: '一句备注' }])  // 只改正文
  const rec5 = updList()[0]
  ok('只改正文 → 仍然记 1 处修改（既有判据不回归）', !!rec5 && rec5.modN === 1,
    rec5 ? `+${rec5.addN} ~${rec5.modN} -${rec5.delN}` : '无记录')

  head('六、运行期无脚本错误')
  ok('无 error 事件', errors.length === 0, errors.slice(0, 3).join(' | '))

  console.log(out.join('\n'))
  console.log(`\n${pass}/${pass + fail} 通过${fail ? `，${fail} 失败` : ''}`)
  process.exit(fail ? 1 : 0)
})()
