#!/usr/bin/env node
/**
 * doc_outline_pipeline.cjs —— 模拟文档 + 模拟大纲数据「插件导出 ↔ App 获取/定位 ↔ 回导 Obsidian」全链路测试（豆包工作）
 * 测试策略（不用手抄假逻辑，正反两端都调用插件真实 TypeScript 源码 + App 真实前端代码）：
 *  1. 静态契约：4 篇 .md 真实文件、snapshot.doc-outline.json 过 contract.validateText（正常档、sha256 合法）；
 *     快照里的 outlineBookmarks 与插件真实 collectOutlineMirrorBookmarks(模拟书签树) 逐字一致。
 *  2. 正向获取（JSDOM 真实 App）：
 *     - __HLB.ingestText 导入模拟镜像后，「文档与大纲」页正确渲染喜欢文档 4、大纲收藏 9；
 *     - 标题为真实大纲标题而非文件名；剥离「收藏夹」根前缀后分组下拉含「专题深读」「方法复盘」；
 *     - 分组下拉、只看未读、搜索不丢焦点、按文档分组视图、H 层级徽章与重命名原标题展示均工作；
 *     - 零高亮纯文档在喜欢卡片与大纲收藏两侧都能直接在 App 打开全文、看目录。
 *  3. 大纲点击直达标题行（App 新能力）：
 *     - 深部 H3、同名第二个「小结」（occurrence + 祖先链消歧）、displayName 重命名条目点击后跳到精确源行并标亮 dl-found；
 *     - 不在镜像里的外部文档收藏点击后走原有 Obsidian 深链兜底（不白屏、不乱跳）。
 *  4. 反向回导（App 本机改阅读状态 → 点「导出备份」→ 插件真实 parseOutlineBackupJson + matchBackupHeading）：
 *     - 导出条目的 readState 已合并本机修改（防旧版只写 localMarks 导致回导丢状态）；
 *     - 插件真实解析器解析通过、skippedInvalid=0，对每条备份用真实 matchBackupHeading 在 .md 真实标题列表里定位，
 *       全部落回原始标题行号（含重复标题与 displayName 重命名条目）。
 */
'use strict'
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { createRequire } = require('node:module')
const { JSDOM } = require('jsdom')

const HERE = path.join(__dirname, '..')
const REPO_ROOT = path.resolve(HERE, '..', '..')
const repoRequire = createRequire(path.join(REPO_ROOT, 'package.json'))
const esbuild = repoRequire('esbuild')

function loadPluginTs(relFromRepo) {
  const built = esbuild.buildSync({ entryPoints: [path.join(REPO_ROOT, relFromRepo)], bundle: true, write: false, format: 'cjs', platform: 'node' })
  const mod = { exports: {} }
  new Function('module', 'exports', 'require', built.outputFiles[0].text)(mod, mod.exports, repoRequire)
  return mod.exports
}

const { collectOutlineMirrorBookmarks } = loadPluginTs('src/modules/outline/bookmark-snapshot.ts')
const { parseOutlineBackupJson, matchBackupHeading, normalizeBackupTitle } = loadPluginTs('src/modules/outline/bookmark-backup.ts')
require(path.join(HERE, 'src', 'contract.js'))
const contract = globalThis.HL.contract
require(path.join(HERE, 'src', 'library-hub.js'))
const LH = globalThis.HL.libraryHub

let pass = 0, fail = 0
const linesOut = []
const ok = (name, cond, extra) => {
  if (cond) { pass++; linesOut.push(`  ✅ ${name}${extra ? '  ' + extra : ''}`) }
  else { fail++; linesOut.push(`  ❌ ${name}${extra ? '  ' + extra : ''}`) }
}
const head = (s) => linesOut.push('', `## ${s}`)
const tick = (ms) => new Promise((r) => setTimeout(r, ms || 20))

// 从 Markdown 构建插件 matchBackupHeading 所需的标题候选列表（含 ancestors 与 occurrence）
function headingCandidates(text) {
  const ls = String(text).split('\n')
  const out = []
  const stack = []
  const counts = {}
  for (let i = 0; i < ls.length; i++) {
    const m = /^(#{1,6})\s+(.+?)\s*$/.exec(ls[i])
    if (!m) continue
    const level = m[1].length
    const title = m[2]
    while (stack.length && stack[stack.length - 1].level >= level) stack.pop()
    const ancestors = stack.map((x) => x.title)
    const ck = normalizeBackupTitle(title)
    const occurrence = counts[ck] || 0
    counts[ck] = occurrence + 1
    out.push({ original: title, coreTitle: title, level, line: i, ancestors, occurrence })
    stack.push({ level, title })
  }
  return out
}

;(async () => {
  const snapText = fs.readFileSync(path.join(HERE, 'sample', 'snapshot.doc-outline.json'), 'utf8')
  const snapObj = JSON.parse(snapText)
  const tree = JSON.parse(fs.readFileSync(path.join(HERE, 'sample', 'doc-outline', '模拟书签树.json'), 'utf8'))
  const standaloneBackupText = fs.readFileSync(path.join(HERE, '交付', '工作台App-1.2', '模拟文档与大纲', '大纲收藏模拟备份.json'), 'utf8')
  const mdTextByPath = {}
  for (const f of snapObj.files) {
    const p = path.join(HERE, '交付', '工作台App-1.2', '模拟文档与大纲', '仓库文件', f.path)
    ok(`交付目录存在 Markdown 原文件：${f.path}`, fs.existsSync(p))
    if (fs.existsSync(p)) mdTextByPath[f.path] = fs.readFileSync(p, 'utf8')
  }

  head('一、快照契约与插件真实导出一致性')
  const v = contract.validateText(snapText)
  ok('模拟镜像通过 contract.validateText（正常档、sha256 与块数匹配）', v.ok === true && v.tier === 'normal', `tier=${v.tier} warnings=${(v.warnings || []).length}`)
  ok('快照含 4 篇全文 docs、1 篇零高亮文档、6 个高亮块', snapObj.docs.length === 4 && snapObj.docs.filter((d) => !d.hasHighlights).length === 1 && snapObj.blocks.length === 6)
  const realOl = collectOutlineMirrorBookmarks(tree)
  assert.deepEqual(snapObj.library.outlineBookmarks, realOl)
  ok('快照 outlineBookmarks 与插件 collectOutlineMirrorBookmarks 实时计算结果完全一致（9 条）', realOl.length === 9)
  ok('大纲标题来自真实标题文本（如「1.2 激励相容的悖论」），而非文件名', realOl.some((b) => b.title === '1.2 激励相容的悖论' && b.fileName !== b.title))
  ok('插件真实导出保留「收藏夹」根前缀（验证 App 兼容处理必要性）', realOl.every((b) => Array.isArray(b.groupPath) && b.groupPath[0] === '收藏夹'))

  const reimport0 = parseOutlineBackupJson(standaloneBackupText)
  ok('插件真实 parseOutlineBackupJson 可直接读取「大纲收藏模拟备份.json」', reimport0.ok === true && reimport0.value.format === 'prefs' && reimport0.value.bookmarks.length === 9 && reimport0.value.skippedInvalid === 0)

  head('二、App 正向导入获取与「文档与大纲」交互')
  let html = fs.readFileSync(path.join(HERE, 'highlight-app.html'), 'utf8').replace(/<script src="(src\/[^"]+)"[^>]*><\/script>/g, (_, p) =>
    `<script>\n${fs.readFileSync(path.join(HERE, p), 'utf8')}\n</script>`)
  html = html.replace(/<script>\s*if \('serviceWorker'[\s\S]*?<\/script>/, '')
  const errors = []
  const dom = new JSDOM(html, { url: 'https://hlb.test/#/library', runScripts: 'dangerously', pretendToBeVisual: true })
  const w = dom.window, d = w.document
  w.Element.prototype.scrollIntoView = function () { }
  w.scrollTo = function () { }
  const jumpCalls = []
  w.HL.jump.open = (u) => { jumpCalls.push(String(u)) }
  let lastBlob = null, lastDownload = ''
  w.URL.createObjectURL = (b) => { lastBlob = b; return 'blob:mock' }
  w.URL.revokeObjectURL = () => { }
  const origCreate = d.createElement.bind(d)
  d.createElement = function (tag) {
    const el = origCreate(tag)
    if (String(tag).toLowerCase() === 'a') {
      const origClick = el.click.bind(el)
      el.click = function () { lastDownload = el.download || ''; return origClick() }
    }
    return el
  }
  w.matchMedia = (q) => ({ media: q, matches: /max-width:760px/.test(q), addEventListener() { }, removeEventListener() { }, addListener() { }, removeListener() { } })
  w.addEventListener('error', (e) => errors.push(String(e.message || e.error)))
  const origErr = w.console.error
  w.console.error = function (...a) { errors.push(a.map(String).join(' ')); origErr.apply(w.console, a) }

  await new Promise((r) => { if (d.readyState === 'complete') r(); else w.addEventListener('load', r) })
  await tick(60)
  const $ = (s) => d.querySelector(s)
  const $$ = (s) => Array.from(d.querySelectorAll(s))
  const visibleOl = () => $$('.dt-ol').filter((el) => !el.classList.contains('lib-hide'))
  const goHash = async (h, t) => { w.location.hash = h; await tick(t || 70) }

  w.__HLB.ingestText(snapText, 'snapshot.doc-outline.json', false)
  await tick(120)
  ok('ingestText 非演示导入后快照正常装载（未进入损坏回滚）', w.__HLB.S.snap && w.__HLB.S.snap.docs.length === 4 && !w.__HLB.S.demo)

  await goHash('#/library', 120)
  ok('喜欢文档渲染 4 篇（含 0 高亮纯文档显示「全文可读」）', $$('.dt-fav').length === 4 && Array.from($$('.dt-fav')).some((c) => c.textContent.includes('全文可读')))
  ok('大纲收藏渲染 9 条且每条保留进度条（进度条数 = 条目数）', $$('.dt-ol').length === 9 && $$('.dt-ol-bar').length === $$('.dt-ol').length)
  const groupSel = $('[data-lb-sel="lbOlGroup"]')
  const groupVals = Array.from(groupSel.options).map((o) => o.value)
  ok('分组下拉剥离「收藏夹」根目录后展示真实分组（专题深读、方法复盘）', groupVals.includes('专题深读') && groupVals.includes('方法复盘') && !groupVals.includes('收藏夹'), JSON.stringify(groupVals))

  groupSel.value = '专题深读'
  groupSel.dispatchEvent(new w.Event('change', { bubbles: true }))
  await tick(60)
  ok('选择分组「专题深读」后只剩该组 4 条大纲收藏', $$('.dt-ol').length === 4, String($$(''.length ? '' : '.dt-ol').length))
  groupSel.value = ''
  groupSel.dispatchEvent(new w.Event('change', { bubbles: true }))
  await tick(60)
  ok('分组切回全部分组恢复 9 条', $$('.dt-ol').length === 9)

  $('[data-lib-filter="unread"]').click()
  await tick(60)
  const unreadCount = $$('.dt-ol').length
  ok('「只看未读」过滤生效且排除已读条目（未读条数 < 9）', unreadCount > 0 && unreadCount < 9, `unread=${unreadCount}`)
  $('[data-lib-filter="all"]').click()
  await tick(50)

  const olSearch = $('[data-lib-search="ol"]')
  olSearch.focus()
  olSearch.value = '激励相容'
  olSearch.dispatchEvent(new w.Event('input', { bubbles: true }))
  await tick(40)
  ok('大纲搜索「激励相容」只留目标条目且输入框不丢焦点', visibleOl().length === 1 && d.activeElement === olSearch)
  olSearch.value = ''
  olSearch.dispatchEvent(new w.Event('input', { bubbles: true }))
  await tick(30)

  $('[data-lb-ol-view="doc"]').click()
  await tick(60)
  ok('「按文档」视图按不同 filePath 出现 5 个分组容器（4 篇本地文档 + 1 篇外部文档）且条目总数不变', $$('.lb-ol-docgroup').length === 5 && $$('.dt-ol').length === 9, `groups=${$$('.lb-ol-docgroup').length}`)
  $('[data-lb-ol-view="list"]').click()
  await tick(50)

  const renamedCard = $$('.dt-ol').find((c) => c.textContent.includes('引用转化法速查'))
  ok('自定义显示名 displayName 条目显示新名并附「原标题：把引用变成自己的问题」', !!renamedCard && !!renamedCard.querySelector('.dt-ol-orig') && /原标题：把引用变成自己的问题/.test(renamedCard.querySelector('.dt-ol-orig').textContent))

  head('三、点击大纲收藏在 App 内直达目标标题行')
  // 3.1 纯函数消歧：同名「小结」occurrence=1 指向第二个小结
  const p1Lines = mdTextByPath['财政与公共选择/央地财政关系札记.md'].split('\n')
  const sumIdxs = p1Lines.map((l, i) => (l === '### 小结' ? i : -1)).filter((i) => i >= 0)
  ok('测试文档确实有两个同名「### 小结」标题', sumIdxs.length === 2)
  const byOcc = LH.findOutlineTargetLine({ path: 'a', text: mdTextByPath['财政与公共选择/央地财政关系札记.md'], mode: 'full' }, { title: '小结', level: 3, occurrence: 1 }, w.HL.docview)
  ok('纯函数按 occurrence=1 精确定位到第二个「小结」行', !!byOcc && byOcc.absLine === sumIdxs[1], JSON.stringify(byOcc))

  // 3.2 实际点击深部 H3 卡片 → hash 带 habs → 对应行被标亮 dl-found
  const targetB = snapObj.library.outlineBookmarks.find((b) => b.title === '1.2 激励相容的悖论')
  const targetLineAbs = p1Lines.indexOf('### 1.2 激励相容的悖论')
  const deepCard = $$('.dt-ol').find((c) => (c.getAttribute('data-dt-outline-key') || '') === targetB.id)
  ok('页面上找到「1.2 激励相容的悖论」对应卡片', !!deepCard)
  deepCard.click()
  await tick(120)
  ok('点击后路由进入 App 内文档页并带绝对行参数 habs', w.location.hash.startsWith('#/doc/') && w.location.hash.includes('habs=' + targetLineAbs), w.location.hash)
  const jumpedEl = d.querySelector(`.doc [data-line="${targetLineAbs}"]`)
  ok('目标 H3 标题行在正文 DOM 中并被标亮（dl-found）', !!jumpedEl && jumpedEl.classList.contains('dl-found') && /激励相容的悖论/.test(jumpedEl.textContent))

  // 3.3 同名第二个「小结」点击（occurrence + 祖先链）→ 跳到第二个小结而非第一个
  await goHash('#/library', 100)
  const sumB = snapObj.library.outlineBookmarks.find((b) => b.title === '小结' && b.occurrence === 1)
  const sumCard = $$('.dt-ol').find((c) => (c.getAttribute('data-dt-outline-key') || '') === sumB.id)
  ok('找到「小结」（第二个同名标题）卡片且提示为 App 内定位', !!sumCard && /在 App 内打开并跳到该标题/.test(sumCard.getAttribute('title') || ''))
  sumCard.click()
  await tick(120)
  const secondSumEl = d.querySelector(`.doc [data-line="${sumIdxs[1]}"]`)
  const firstSumEl = d.querySelector(`.doc [data-line="${sumIdxs[0]}"]`)
  ok('点击第二个「小结」落在第二个小结标题行而非第一章小结行', w.location.hash.includes('habs=' + sumIdxs[1]) && !!secondSumEl && secondSumEl.classList.contains('dl-found') && !(firstSumEl && firstSumEl.classList.contains('dl-found')), `hash=${w.location.hash} sumIdxs=${JSON.stringify(sumIdxs)} firstFound=${!!(firstSumEl && firstSumEl.classList.contains('dl-found'))} secondFound=${!!(secondSumEl && secondSumEl.classList.contains('dl-found'))}`)

  // 3.4 重命名 displayName 条目 → 按原标题 title 定位
  await goHash('#/library', 100)
  const renB = snapObj.library.outlineBookmarks.find((b) => b.displayName === '引用转化法速查')
  $$('.dt-ol').find((c) => (c.getAttribute('data-dt-outline-key') || '') === renB.id).click()
  await tick(120)
  const p3RenLine = mdTextByPath['方法工具箱/卡片写作与素材分流.md'].split('\n').indexOf('### 把引用变成自己的问题')
  ok('displayName 重命名卡片点击后仍按原标题跳到正确 H3 行', w.location.hash.includes('habs=' + p3RenLine) && !!d.querySelector(`.doc [data-line="${p3RenLine}"].dl-found`))

  // 3.5 零高亮纯文档：大纲收藏 & 喜欢文档两种入口都能在 App 打开全文与目录
  await goHash('#/library', 100)
  const p4B = snapObj.library.outlineBookmarks.find((b) => b.title === '摊位动线与人流节奏')
  $$('.dt-ol').find((c) => (c.getAttribute('data-dt-outline-key') || '') === p4B.id).click()
  await tick(120)
  const p4Line = mdTextByPath['灵感收件箱/无高亮观察笔记.md'].split('\n').indexOf('### 摊位动线与人流节奏')
  ok('零高亮文档的大纲收藏在 App 内打开全文并定位到对应标题行', w.location.hash.includes(encodeURIComponent('灵感收件箱/无高亮观察笔记.md')) && w.location.hash.includes('habs=' + p4Line) && !!d.querySelector(`.doc [data-line="${p4Line}"].dl-found`) && d.body.textContent.includes('称重台正好卡在过道收窄的位置'))
  ok('零高亮文档页显示目录按钮与「块列表（0）」', !!$('#d-toc') && !!$('#d-blocks') && /块列表（0）/.test($('#d-blocks').textContent))

  await goHash('#/library', 100)
  const p4Fav = $$('.dt-fav').find((c) => c.getAttribute('data-dt-doc') === '灵感收件箱/无高亮观察笔记.md')
  p4Fav.click()
  await tick(100)
  ok('零高亮喜欢文档卡片点击后同样在 App 内打开全文', w.location.hash.startsWith('#/doc/') && d.body.textContent.includes('傍晚散步的感官记录'))

  // 3.6 无离线全文的外部收藏 → 保持 Obsidian 深链兜底
  await goHash('#/library', 100)
  const extB = snapObj.library.outlineBookmarks.find((b) => b.filePath.startsWith('未导出资料/'))
  jumpCalls.length = 0
  $$('.dt-ol').find((c) => (c.getAttribute('data-dt-outline-key') || '') === extB.id).click()
  await tick(80)
  ok('无离线全文的收藏点击后走 Obsidian 深链兜底（不乱跳 App 空白页）', jumpCalls.length === 1 && /obsidian:\/\/open\?/.test(jumpCalls[0]) && decodeURIComponent(jumpCalls[0]).includes('file=未导出资料/集市空间研究'), `calls=${jumpCalls.length} url=${jumpCalls[0] || ''}`)

  head('四、本机阅读状态 → 导出 → 插件真实解析与回导定位')
  await goHash('#/library', 100)
  const cycleOlBtn = $('.dt-ol [data-lb-ol-cycle]')
  const cycleOlKey = cycleOlBtn.getAttribute('data-lb-ol-cycle')
  const cycleOlItem = snapObj.library.outlineBookmarks.find((b) => String(b.id || b.filePath) === cycleOlKey)
  const expectedNextOlCode = ({ unread: 'reading', reading: 'done', done: 'unread' })[cycleOlItem.readState]
  cycleOlBtn.click()
  await tick(40)

  const cycleFavBtn = $('.dt-fav [data-lb-fav-cycle]')
  const cycleFavPath = cycleFavBtn.getAttribute('data-lb-fav-cycle')
  const beforeFavText = cycleFavBtn.textContent.trim()
  const expectedFavMap = { 未读: '在读', 在读: '已读', 已读: '未读' }
  cycleFavBtn.click()
  await tick(40)

  $('[data-dt-backup]').click()
  await tick(60)
  const exportedText = await new Promise((res, rej) => { const fr = new w.FileReader(); fr.onload = () => res(String(fr.result)); fr.onerror = rej; fr.readAsText(lastBlob) })
  const exportedObj = JSON.parse(exportedText)
  const expOlEntry = exportedObj.outlineBookmarks.find((b) => String(b.id || b.filePath) === cycleOlKey)
  const expFavEntry = exportedObj.favoriteDocs.find((d) => d.path === cycleFavPath)
  ok('导出文件名为工作台品牌 JSON 且保留 localMarks 兼容字段', /^工作台-文档与大纲备份-/.test(lastDownload) && !!exportedObj.localMarks)
  ok('导出的 outlineBookmarks 条目 readState 已合并 App 本机修改（修复旧版只存 localMarks 的丢状态缺陷）', expOlEntry && expOlEntry.readState === expectedNextOlCode, `exp=${expOlEntry && expOlEntry.readState} 期望=${expectedNextOlCode}`)
  ok('导出的 favoriteDocs 条目 readState 同步合并本机修改', expFavEntry && expFavEntry.readState === expectedFavMap[beforeFavText], `${beforeFavText}→${expFavEntry && expFavEntry.readState}`)

  const parsedByPlugin = parseOutlineBackupJson(exportedText)
  ok('插件真实 parseOutlineBackupJson 解析 App 导出备份：ok=true 且 0 条被跳过', parsedByPlugin.ok === true && parsedByPlugin.value.skippedInvalid === 0 && parsedByPlugin.value.bookmarks.length === 9)
  const impOl = parsedByPlugin.value.bookmarks.find((b) => String(b.id) === cycleOlKey)
  ok('通过插件解析器读回本机刚改的大纲收藏，阅读状态与 App 一致', !!impOl && impOl.readState === expectedNextOlCode, impOl && impOl.readState)

  // 插件真实 matchBackupHeading 对导出后的 9 条备份在 .md 原文标题中重新定位
  let matchedAll = true
  const matchDetails = []
  for (const bm of parsedByPlugin.value.bookmarks) {
    const mdText = mdTextByPath[bm.filePath]
    if (!mdText) continue // 外部未导出文件不在本地 .md 中
    const cands = headingCandidates(mdText)
    const titleCands = cands.filter((c) => c.original === bm.title)
    const m = matchBackupHeading(bm, cands)
    const want = titleCands.length > 1 ? titleCands[Math.min(bm.occurrence || 0, titleCands.length - 1)] : titleCands[0]
    const expectLine = want ? want.line : -1
    if (!m || m.heading.line !== expectLine) { matchedAll = false; matchDetails.push(bm.title + '->' + (m && m.heading.line) + ' expect=' + expectLine) }
  }
  ok('插件 matchBackupHeading 对 8 条本地收藏在 .md 原文里全部挂回正确标题行（含重复「小结」与重命名条目）', matchedAll, matchDetails.join('; '))

  ok('全流程 App 无未捕获异常与 console.error', errors.length === 0, errors.slice(0, 3).join(' | '))

  outLinesPrint()
  process.exit(fail ? 1 : 0)

  function outLinesPrint() {
    linesOut.push('', `—— doc_outline_pipeline 结果：${pass} 通过 / ${fail} 失败`)
    console.log(linesOut.join('\n'))
  }
})().catch((e) => {
  linesOut.push('', '异常中断：' + (e && e.stack ? e.stack : String(e)))
  console.log(linesOut.join('\n'))
  process.exit(1)
})
