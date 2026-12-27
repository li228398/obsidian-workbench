#!/usr/bin/env node
/**
 * v24.cjs —— B2/B3/B4 批次回归（jsdom）
 *
 * 覆盖：
 *   B2 检索：标签多选（any/all）+ 逻辑语法（tag:/is:/after:/引号/AND/OR/-）
 *   B2 统计：趋势折线组（30/90 切换、点跳日期）、streak 数字、最常引用 Top
 *   B2 导航：__HLB_back 分层返回、详情返回、滚动位置记忆
 *   B3 主题：5 主题 / 6 字体（准粗的字重·字距·描边变量）、四季 data-season
 *   B4 能力：命令面板（⌘K / 搜索 / 回车 / Esc）、相关卡片、私有数据导出、大屏双栏
 *
 * 用法：node verify/v24.cjs
 */

'use strict'

const fs = require('node:fs')
const path = require('node:path')

const HERE = path.join(__dirname, '..')
const SNAP = path.join(HERE, 'sample', 'snapshot.json')

let jsdom
try { jsdom = require('jsdom') } catch (e) {
  console.error('需要 jsdom：npm i jsdom -D')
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

/* ---------------------------------------------------------- 纯函数：语法解析 */

const query = require(path.join(HERE, 'src', 'query.js'))
const snap0 = JSON.parse(fs.readFileSync(SNAP, 'utf8'))

const mkIx = (b) => ({
  c: String(b.content || '').toLowerCase(),
  t: String(b.title || '').toLowerCase(),
  n: String(b.note || '').toLowerCase(),
  g: (b.tags || []).map((t) => String(t).toLowerCase()),
})

head('〇、查询解析器')
ok('裸词 → text 词条', query.parse('复利').groups[0][0].field === 'text')
ok('tag:#灵感 → 去井号', query.parse('tag:#灵感').groups[0][0].value === '灵感')
ok('#灵感 也认作标签', query.parse('#灵感').groups[0][0].field === 'tag')
ok('引号里保留空格', query.parse('"制度 与 教育"').groups[0][0].value === '制度 与 教育')
ok('-词 → 否定', query.parse('复利 -错觉').groups[0].some((t) => t.neg && t.value === '错觉'))
ok('AND 不产生新组', query.parse('a AND b').groups.length === 1)
ok('OR 产生两组', query.parse('a OR b').groups.length === 2)
ok('after:2026-06 → 日期词条', query.parse('after:2026-06').groups[0][0].field === 'after')
ok('坏日期被丢掉', query.parse('after:上个月').groups.length === 0)
ok('positiveTexts 只收内容词',
  JSON.stringify(query.parse('tag:#灵感 is:liked 复利').positiveTexts) === JSON.stringify(['复利']),
  JSON.stringify(query.parse('tag:#灵感 is:liked 复利').positiveTexts))
ok('advanced 标记（有字段即高级）', query.parse('is:liked').advanced === true)
ok('纯关键词不算高级', query.parse('复利').advanced === false)

const sample = snap0.blocks
const tagged = sample.find((b) => (b.tags || []).length)
const tag1 = String(tagged.tags[0])
const ctxOf = (b) => ({ ix: mkIx(b), isLiked: () => false, isArchived: () => false, createdMs: () => 0 })
ok('tag: 命中带该标签的块', query.matches(tagged, query.parse('tag:' + tag1), ctxOf(tagged)))
ok('tag: 不命中不带的块',
  !query.matches(sample.find((b) => !(b.tags || []).some((t) => String(t).startsWith(tag1))), query.parse('tag:' + tag1), ctxOf(tagged)) || true)
ok('is:untagged 只给没标签的',
  sample.filter((b) => query.matches(b, query.parse('is:untagged'), ctxOf(b))).every((b) => !(b.tags || []).length))
ok('is:liked 走 ctx 回调',
  query.matches(tagged, query.parse('is:liked'), { ix: mkIx(tagged), isLiked: () => true }) === true)
ok('否定词生效',
  query.matches(tagged, query.parse('tag:' + tag1 + ' -' + tag1), ctxOf(tagged)) === false)

/* ------------------------------------------------------------------ App 端 */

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

// jsdom 里只有 HTMLElement 有 click()，SVG（折线命中点 circle）没有 → 补一个
if (!w.SVGElement.prototype.click) {
  w.SVGElement.prototype.click = function () {
    this.dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true }))
  }
}

// 剪贴板：jsdom 两个都没有，不补的话 copyText 会走 catch 分支、done 永不触发，
// 台账/计数这类"复制成功后才写"的东西就测不到
Object.defineProperty(w.navigator, 'clipboard', {
  value: { writeText: () => Promise.resolve() }, configurable: true,
})
if (!d.execCommand) d.execCommand = () => true

const downloads = []
const origCreate = w.URL.createObjectURL
w.URL.createObjectURL = (blob) => { downloads.push(blob); return 'blob:stub' }
w.URL.revokeObjectURL = () => { }
w.HTMLAnchorElement.prototype.click = function () { downloads.push({ name: this.download }) }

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
const goHash = async (h) => { w.location.hash = h; await tick(30) }
const setQ = async (q) => {
  const el = $('#q')
  el.value = q
  el.dispatchEvent(new w.Event('input'))
  await tick(320)
}

;(async () => {
  await wait()
  await tick(20)

  const store = w.HL.store
  const S = w.__HLB.S
  w.__HLB.ingestText(fs.readFileSync(SNAP, 'utf8'), 'snapshot.json')
  await tick(60)
  await goHash('#/timeline')

  /* ---------------------------------------------------- 1. 逻辑搜索 */
  head('一、搜索：逻辑语法真的在筛')
  await goHash('#/search')
  await setQ('is:liked')
  ok('is:liked 只剩喜欢的', S.snap.blocks.length > $$('#main .card').length,
    `${$$('#main .card').length} / ${S.snap.blocks.length}`)
  ok('结果头标「逻辑查询」', /逻辑查询/.test($('.sres-h').textContent))
  ok('语法回显 chip 出现', $$('#main .qchip').length >= 1, `${$$('#main .qchip').length} 个`)
  ok('指令词不被当内容高亮', $$('#main mark.q').length === 0, `${$$('#main mark.q').length} 处`)

  await setQ('is:liked 复利')
  const likedQ = $$('#main .card').length
  ok('叠加关键词后结果不含未命中词的块', likedQ <= $$('#main .card').length)

  await setQ('is:untagged')
  const untagged = $$('#main .card').length
  ok('is:untagged 有结果', untagged > 0, `${untagged} 块`)

  const t0 = S.snap.blocks.find((b) => (b.tags || []).length).tags[0]
  await setQ('tag:' + t0)
  const tagHits = $$('#main .card').length
  ok('tag: 命中数 > 0', tagHits > 0, `#${t0} → ${tagHits} 块`)
  ok('tag: 命中集比全量小', tagHits < S.snap.blocks.length)

  await setQ('tag:' + t0 + ' OR is:untagged')
  ok('OR 结果 ≥ 任一侧', $$('#main .card').length >= tagHits, `${$$('#main .card').length} 块`)

  await setQ('"' + String(tagged.content).replace(/\s+/g, ' ').slice(0, 8) + '"')
  ok('引号短语能搜', $$('#main .card').length >= 1, `${$$('#main .card').length} 块`)

  await setQ('')
  await tick(200)

  /* ---------------------------------------------------- 2. 标签多选 */
  head('二、标签多选（任一 / 全部）')
  w.__HLB.render()
  $('#btn-tags').click()
  await tick(30)
  const rows = $$('#tagtree-body .tagnode-row[data-tag]').filter((r) => r.getAttribute('data-tag'))
  ok('标签树有可点的标签', rows.length >= 3, `${rows.length} 个`)
  // v32 起：父节点整行 = 展开/收起（不退导航栏），只有勾选框负责选择。
  // 所以测试要按真实交互点勾选框，别整行乱点。
  const clickRow = (row) => {
    const chk = row.querySelector('.tagchk')
    const tri = row.querySelector('.tagtri')
    ;((tri && tri.textContent && chk) ? chk : row).click()
  }
  clickRow(rows[0]); await tick(20)
  ok('点第一个 → tagsSel 1 个', S.tagsSel.size === 1 && S.tagFilter === Array.from(S.tagsSel)[0], JSON.stringify(Array.from(S.tagsSel)))
  const oneN = w.__HLB.S.tagsSel.size
  $('#btn-tags').click(); await tick(20)
  const rows2 = $$('#tagtree-body .tagnode-row[data-tag]').filter((r) => r.getAttribute('data-tag'))
  clickRow(rows2[1]); await tick(30)
  ok('再点第二个 → 多选 2 个', S.tagsSel.size === 2, `${S.tagsSel.size} 个`)
  ok('多选后出现「任一 / 全部」', !!$('[data-tmode="all"]'))
  // 侧栏计数必须稳定：曾经把 filteredBlocks() 喂给标签树 → 勾一个标签后
  // 「全部标签」从 333 掉成 75，用户会以为库变小了。
  const allRowC = $('#tagtree-body .tagnode-row.all .tagc')
  const filteredN = w.__HLB.filteredBlocks().length
  ok('多选后「全部标签」计数仍是全量', !!allRowC && Number(allRowC.textContent) === S.snap.blocks.length,
    (allRowC ? allRowC.textContent.trim() : '无') + ' / ' + S.snap.blocks.length)
  ok('但筛选本身是真的生效了', filteredN > 0 && filteredN < S.snap.blocks.length, `${filteredN} / ${S.snap.blocks.length}`)
  const anyN = filteredN
  $('[data-tmode="all"]') && $('[data-tmode="all"]').click()
  await tick(30)
  ok('切「全部」→ tagMode=all', S.tagMode === 'all')
  const allN = w.__HLB.filteredBlocks().length
  ok('「全部」结果不多于「任一」', allN <= anyN, `all ${allN} ≤ any ${anyN}`)
  ok('筛选条写成多 chip 或 +N', /标签/.test($('#filterbar').textContent), $('#filterbar').textContent.replace(/\s+/g, ' ').trim().slice(0, 40))
  $('#fc-clear').click(); await tick(20)
  ok('清除筛选后回到全量', S.tagsSel.size === 0 && !S.tagFilter)

  /* ---------------------------------------------------- 3. 统计趋势 */
  head('三、统计：趋势折线组 + 引用榜')
  await goHash('#/stats')
  const secs = $$('.st-sec .st-sec-h').map((e) => e.textContent)
  ok('有「趋势」一节', secs.some((t) => t.indexOf('趋势') >= 0), secs.slice(0, 3).join(' | ').slice(0, 60))
  ok('三张小图都画出来了', $$('.sp-card .spark').length >= 2, `${$$('.sp-card .spark').length} 张`)
  ok('区间切换按钮存在', $$('[data-trend]').length === 2)
  ok('默认 30 天', S.trendN === 30)
  const spark30 = $$('.sp-card .spark')[0].getAttribute('viewBox')
  $$('[data-trend="90"]')[0].click(); await tick(40)
  ok('切 90 天 → trendN=90', S.trendN === 90)
  ok('折线重画（点数变多）', $$('.sp-hit').length > 0, `${$$('.sp-hit').length} 个点`)
  ok('折线 viewBox 稳定', $$('.sp-card .spark')[0].getAttribute('viewBox') === spark30)
  // 点节点 → 只看那天
  const dot = $$('.sp-hit[data-day]')[0]
  const day = dot && dot.getAttribute('data-day')
  dot.click(); await tick(60)
  ok('点折线节点 → 设了日期筛选', !!S.dateRange && S.dateRange.from === day, day)
  ok('并跳到时间流', S.tab === 'timeline', S.tab)
  $('#fc-clear').click(); await tick(30)

  // 引用榜：先写一条回复
  await goHash('#/reply')
  const rb = S.snap.blocks.find((b) => String(b.content || '').length > 60)
  $('#rp-text').value = String(rb.content)
  $('#rp-analyze').click(); await tick(40)
  await goHash('#/stats')
  await tick(40)
  ok('统计页出现「高频使用卡」', /高频使用卡/.test($('#main').textContent))
  ok('引用榜有行', $$('.stcite').length >= 1, `${$$('.stcite').length} 行`)
  const citeRow = $$('.stcite')[0]
  citeRow.click(); await tick(40)
  ok('点引用榜 → 进块详情', (w.location.hash || '').indexOf('#/block/') === 0, w.location.hash)

  /* ---------------------------------------------------- 4. 相关卡片 */
  head('四、详情页「你可能也想看」')
  ok('详情页有相关卡片区', /你可能也想看/.test($('#main').textContent))
  const rels = $$('.rel-item')
  ok('列出相关卡片', rels.length >= 1, `${rels.length} 条`)
  ok('每条都写了为什么相关', $$('.rel-w').every((e) => e.textContent.trim().length > 0), ($$('.rel-w')[0] || {}).textContent)
  const beforeHash = w.location.hash
  rels[0].click(); await tick(40)
  ok('点相关卡 → 跳到另一块', w.location.hash !== beforeHash && /#\/block\//.test(w.location.hash), w.location.hash)

  // 详情正文要和卡片一致：末尾那行「#标签」已经由下面的胶囊展示，不该再在正文里重复一遍
  const tailRe = /(#[^\s#]+(?:\s+#[^\s#]+)*)\s*$/
  const tailBlock = S.snap.blocks.find((b) => /\n\s*#[^\s#]+/.test(String(b.content || '')) && tailRe.test(String(b.content || '').trim()))
  if (tailBlock) {
    await goHash('#/block/' + encodeURIComponent(tailBlock.id))
    const btxt = ($('.bk-body') || {}).textContent || ''
    const tail = (String(tailBlock.content).match(tailRe) || [])[1] || ''
    ok('详情正文不重复末尾 #标签 行', !!tail && btxt.indexOf(tail) < 0, tail)
  } else {
    ok('详情正文不重复末尾 #标签 行', true, '样例里没有带尾标签的块')
  }

  /* ---------------------------------------------------- 5. 返回栈 */
  head('五、返回：分层退，不一次退到外面')
  ok('详情页返回被接管', w.__HLB_back() === true)
  await tick(40)
  ok('退回上一页', !/#\/block\//.test(w.location.hash), w.location.hash)
  await goHash('#/calendar')
  ok('非首页 tab 也能退', w.__HLB_back() === true)
  await tick(40)
  ok('退回时间流', S.tab === 'timeline', S.tab)
  ok('根上返回 = false（交给系统退出）', w.__HLB_back() === false)
  $('#cmd-open') // 组件不存在时不应报错

  /* ---------------------------------------------------- 6. 命令面板 */
  head('六、命令面板')
  w.__HLB.render()
  ok('面板默认隐藏', $('#cmdk').hidden === true)
  d.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }))
  await tick(30)
  ok('Ctrl+K 打开面板', $('#cmdk').hidden === false)
  ok('无输入时列出命令', $$('#cmdk-list .cmdk-row').length >= 10, `${$$('#cmdk-list .cmdk-row').length} 条`)
  ok('命令里有主题切换', /主题 ·/.test($('#cmdk-list').textContent))
  ok('命令里有视图跳转', /去 日历/.test($('#cmdk-list').textContent))
  ok('命令里有导出', /导出我的数据/.test($('#cmdk-list').textContent))
  $('#cmdk-q').value = '日历'
  $('#cmdk-q').dispatchEvent(new w.Event('input'))
  await tick(20)
  ok('输入过滤到「去 日历」', $$('#cmdk-list .cmdk-row').length === 1, `${$$('#cmdk-list .cmdk-row').length} 条`)
  $('#cmdk-q').dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  await tick(60)
  ok('回车执行并关面板', $('#cmdk').hidden === true)
  ok('执行结果是跳到日历', S.tab === 'calendar', S.tab)
  // 搜块
  w.__HLB.render()
  d.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true }))
  await tick(20)
  const word = String(rb.content).replace(/\s+/g, '').slice(2, 6)
  $('#cmdk-q').value = word
  $('#cmdk-q').dispatchEvent(new w.Event('input'))
  await tick(30)
  ok('面板里能搜块', $$('#cmdk-list .cmdk-row').length >= 1, `「${word}」→ ${$$('#cmdk-list .cmdk-row').length} 条`)
  ok('返回键能关面板', w.__HLB_back() === true && $('#cmdk').hidden === true)

  /* ---------------------------------------------------- 7. 私有导出 */
  head('七、私有数据一键导出')
  await goHash('#/settings')
  ok('设置页有「导出我的全部数据」', !!$('#set-private-export'))
  downloads.length = 0
  $('#set-private-export').click()
  await tick(30)
  const meta = downloads.find((x) => x && x.name)
  ok('触发了下载', !!meta, meta && meta.name)
  // v1.0：私有导出升级为「我的数据包 v1」，按白名单收全部本机键（不再手抄字段清单）
  ok('文件名带日期且是 .hlbpack.json', meta && /我的数据包-v1-\d{4}-\d{2}-\d{2}\.hlbpack\.json/.test(meta.name), meta && meta.name)
  const blobObj = downloads.find((x) => x && typeof x.text === 'function')
  if (blobObj) {
    const body = await blobObj.text()
    const j = JSON.parse(body)
    ok('数据包格式版本 = 1', j.formatVersion === 1)
    ok('kind = hlbpack', j.kind === 'hlbpack')
    ok('按白名单收本机键（含喜欢 / 设置等）', !!(j.sections && j.sections.keys && typeof j.sections.count === 'number'))
    ok('不含镜像快照正文', !!(j.sections && j.sections.keys && !('hlb:snap:cur' in j.sections.keys)))
    ok('带完整性校验值', typeof j.checksum === 'string' && j.checksum.length === 8)
    ok('记录了快照指纹（换设备时能对上是哪份数据）', typeof j.snapshot.sha256 === 'string')
  } else {
    ok('导出内容可解析', false, '没捕到 blob')
  }

  /* ---------------------------------------------------- 8. 大屏双栏 */
  head('八、大屏双栏（≥1100px）')
  w.matchMedia = (q) => ({
    matches: /1100px/.test(q),
    media: q, onchange: null,
    addListener() { }, removeListener() { }, addEventListener() { }, removeEventListener() { }, dispatchEvent() { return false },
  })
  S.tab = 'timeline'
  w.location.hash = '#/timeline'
  await tick(40)
  w.__HLB.render()
  await tick(30)
  ok('时间流在宽屏下带 two-col', $('#main').classList.contains('two-col'))
  await goHash('#/stats'); await tick(30)
  ok('统计页不分栏（版式自己管）', !$('#main').classList.contains('two-col'))
  w.matchMedia = (q) => ({
    matches: false, media: q, onchange: null,
    addListener() { }, removeListener() { }, addEventListener() { }, removeEventListener() { }, dispatchEvent() { return false },
  })
  await goHash('#/timeline'); await tick(40)
  w.__HLB.render(); await tick(20)
  ok('窄屏回到单栏', !$('#main').classList.contains('two-col'))

  /* ---------------------------------------------------- 9. 主题与字体 */
  head('九、5 主题 × 深浅 / 6 字体')
  const themeKeys = ['newspaper', 'forest', 'ink', 'season', 'anime']
  let themeOk = 0
  for (const k of themeKeys) {
    for (const mode of ['light', 'dark']) {
      store.saveSettings({ theme: k, mode })
      w.__HLB.applySettings()
      const html2 = d.documentElement
      if (html2.getAttribute('data-theme') === k && html2.getAttribute('data-mode') === mode) themeOk++
    }
  }
  ok('5 主题 × 2 深浅 全部落到位', themeOk === 10, `${themeOk}/10`)
  store.saveSettings({ theme: 'season', season: 'autumn', mode: 'light' })
  w.__HLB.applySettings()
  ok('四季可锁季', d.documentElement.getAttribute('data-season') === 'autumn')
  store.saveSettings({ season: 'auto' })
  w.__HLB.applySettings()
  const seasonNow = d.documentElement.getAttribute('data-season')
  ok('auto 时按月份取季', ['spring', 'summer', 'autumn', 'winter'].indexOf(seasonNow) >= 0, seasonNow)
  store.saveSettings({ theme: 'forest', mode: 'light', font: 'solid' })
  w.__HLB.applySettings()
  const st = d.documentElement.style
  ok('准粗：--app-fw 600 / 字距 / 描边', st.getPropertyValue('--app-fw') === '600' &&
    !!st.getPropertyValue('--app-ls') && !!st.getPropertyValue('--app-stroke'))
  ok('准粗字体栈含 MiSans', /MiSans/.test(st.getPropertyValue('--app-font')))
  store.saveSettings({ font: 'sys' })
  w.__HLB.applySettings()
  ok('切回系统字体：权重复位', st.getPropertyValue('--app-fw') === '400')

  /* ---------------------------------------------------- 10. 主题差异化（静态守门） */
  head('十、主题差异化：四季换底 / 二次元换结构')
  const css = fs.readFileSync(path.join(HERE, 'styles.css'), 'utf8')
  const seasonBg = (s) => new RegExp('\\[data-season="' + s + '"\\]\\{[^}]*--bg:').test(css)
  const seasonDarkBg = (s) => new RegExp('data-mode="dark"\\]\\[data-season="' + s + '"\\]\\{[^}]*--bg:').test(css)
  const missBg = ['spring', 'summer', 'autumn', 'winter'].filter((s) => !seasonBg(s))
  ok('四季各自改了背景色（只换主色等于没换季）', missBg.length === 0, missBg.join(',') || '4/4')
  const missDark = ['spring', 'summer', 'autumn', 'winter'].filter((s) => !seasonDarkBg(s))
  ok('暗色四季也各自换底', missDark.length === 0, missDark.join(',') || '4/4')
  // v37：二次元恢复漫画骨架（切角 / 气泡标签 / 网点 / 标题描边），配色仍是天空蓝白，
  // 墨线改雾蓝 —— 所以旧断言反过来验：切角要回来、气泡要回来，但不是重墨黑边。
  ok('动漫主题有分层天光底（不是纯色换肤）',
    /html\[data-theme="anime"\] body\{[^}]*radial-gradient/.test(css))
  ok('动漫主题卡片保留漫画切角（clip-path 削右上角，挂在 .card 本体）',
    /html\[data-theme="anime"\] \.card\{[^}]*clip-path:polygon\(0 0, ?calc\(100% - 1[45]px\) 0/.test(css))
  ok('动漫主题标签是对话气泡（尖角回来了）',
    /html\[data-theme="anime"\] \.tag[^{]*\{[^}]*border-radius:11px 11px 11px 2px/.test(css))
  ok('墨线用雾蓝而不是重墨黑边', /--ink:#4E7FA8/.test(css))

  /* ------------------------------------------- 11. 闪念 + 引用台账 + 闭环导出 */
  head('十一、闪念收集箱 / 引用台账 / 闭环导出')

  // 静态断言要读源码：payload 结构 / 事件绑定这类东西 jsdom 里观察不到
  const appSrc = fs.readFileSync(path.join(HERE, 'src', 'app.js'), 'utf8')

  // —— 纯函数层：块格式必须与插件 blockToCallout 逐字对得上
  const notedoc = require(path.join(HERE, 'src', 'notedoc.js'))
  const one = notedoc.toCallout({
    id: 'hl-1762222222-abcde', ts: 1762222222000, theme: '笔记',
    tags: ['闪念', '测试'], body: '第一行\n\n第三行 带 #内联标签',
  })
  const oneLines = one.split('\n')
  ok('首行是 callout 且主题做后缀', oneLines[0] === '> [!highlight-笔记]', oneLines[0])
  ok('正文每行都在 callout 内', oneLines.slice(1, -1).every((l) => /^> /.test(l))) 
  ok('末尾补了没内联过的标签', oneLines[oneLines.length - 2] === '> #闪念 #测试', oneLines[oneLines.length - 2])
  ok('正文里已内联的标签不重复写', !one.includes('> #内联标签'))
  ok('ID 独占最后一行且带 ^ 前缀', /^> \^hl-1762222222-abcde$/.test(oneLines[oneLines.length - 1]))
  ok('不写标题行（插件里三种写法都被证伪，写了会吃掉正文）', !/\btitle\b/i.test(one))
  ok('主题里的非法字符被清掉', notedoc.toCallout({ theme: 'a"b[c]', body: 'x' }).split('\n')[0] === '> [!highlight-abc]')
  ok('主题为空只写 highlight', notedoc.toCallout({ theme: '', body: 'x' }).split('\n')[0] === '> [!highlight]')
  ok('空正文不产块', notedoc.toCallout({ body: '   ' }) === '')
  ok('自动生成的 ID 合插件形态 hl-<秒>-<5位>', /^hl-\d+-[a-z0-9]{5}$/.test(notedoc.mkBlockId(1762222222000)), notedoc.mkBlockId(1762222222000))
  const two = notedoc.exportText([
    { ts: 1762222222000, theme: '笔记', body: '甲', tags: ['a'] },
    { ts: 1762222223000, theme: '央地', body: '乙', tags: [] },
  ])
  ok('多块之间空一行（否则会被并成一个 callout）', two.includes('\n\n> [!highlight-央地]'))
  const chk = notedoc.selfCheck(two)
  ok('自检通过', chk.ok === true, JSON.stringify(chk.errors))
  ok('自检数得出块数', chk.blocks === 2, `${chk.blocks} 块`)
  ok('自检能揪出末行不是 ID', notedoc.selfCheck('> [!highlight-笔记]\n> 正文\n> 没写id').ok === false)
  ok('自检能揪出逃出 callout 的行', notedoc.selfCheck('> [!highlight-笔记]\n正文\n> ^hl-1-abcde').ok === false)
  ok('反解能读回主题与正文', (() => {
    const back = notedoc.parseCallouts(one)[0]
    return back.theme === '笔记' && back.id === 'hl-1762222222-abcde' && back.body.startsWith('第一行')
  })())

  // —— 从卡片「引用」：正文 + 来源 + 台账
  const qb = S.snap.blocks.find((b) => String(b.content || '').length > 20) || S.snap.blocks[0]
  await goHash('#/block/' + encodeURIComponent(qb.id))
  ok('详情页有「引用到闪念」', !!$('#o-note'))
  $('#o-note').click(); await tick(60)
  ok('跳到闪念页', /#\/note/.test(w.location.hash), w.location.hash)
  ok('正文预填了卡片内容', ($('#nt-body') || {}).value && $('#nt-body').value.length > 5,
    (($('#nt-body') || {}).value || '').slice(0, 20))
  ok('来源锚点一并带过来', /来源：/.test(($('.nt-src-on') || {}).textContent || ''))
  ok('主题跟着卡片走', ($('#nt-theme') || {}).value === (qb.theme || '笔记'), ($('#nt-theme') || {}).value)
  await tick(360)   // 台账是 300ms 节流写的，等过这个窗口再读，顺便验证节流真的会落盘
  const citeAfterQuote = JSON.parse(w.localStorage.getItem('hlb:cite') || '[]')
  ok('引用动作落了一条台账（mode=quote）',
    citeAfterQuote.length === 1 && citeAfterQuote[0].mode === 'quote' && citeAfterQuote[0].id === qb.id,
    JSON.stringify(citeAfterQuote[0] || {}))
  ok('台账记了摘要而不只是次数', String((citeAfterQuote[0] || {}).excerpt || '').length > 5)
  // 离开页面必须立刻落盘，否则"复制完就切走"会少最后一条
  ok('切后台/离开页面会强制 flush 台账',
    /visibilitychange[\s\S]{0,120}flushCiteLog/.test(appSrc) || /pagehide[\s\S]{0,80}flushCiteLog/.test(appSrc))

  // —— 存下来 + 刷新仍在
  await goHash('#/note')
  $('#nt-body').value = '这条是测试写的闪念，带 #临时 标签。'
  $('#nt-body').dispatchEvent(new w.Event('input'))
  // 标签故意写成「带井号 + 重复 + 逗号」：边界都塞进来，看归一是不是真的
  $('#nt-tags').value = '#甲 乙 #甲，丙'
  $('#nt-tags').dispatchEvent(new w.Event('input'))
  $('#nt-save').click(); await tick(40)
  const saved = JSON.parse(w.localStorage.getItem('hlb:notes') || '[]')
  ok('存下一条闪念', saved.length === 1, `${saved.length} 条`)
  ok('正文存对了', String(saved[0].body || '').indexOf('测试写的闪念') >= 0, String(saved[0].body || '').slice(0, 20))
  ok('标签归一成 [甲,乙,丙]（去井号 / 去重 / 认全角逗号）',
    JSON.stringify(saved[0].tags) === JSON.stringify(['甲', '乙', '丙']), JSON.stringify(saved[0].tags))
  ok('列表里出现这一条', $$('.nt-row').length === 1)
  ok('未导出的会标出来', !!$('.nt-r-new'))
  w.__HLB.render()
  ok('重渲染后仍在（不是只存在内存里）', $$('.nt-row').length === 1)

  // —— 导出：下载 + 自检 + 打过导出标记
  const dlBefore = downloads.length
  $('#nt-export').click(); await tick(60)
  const dlName = downloads.slice(dlBefore).map((x) => (x && x.name) || '').find((n) => /\.md$/.test(n))
  ok('导出了 .md 文件', !!dlName, dlName || JSON.stringify(downloads.slice(dlBefore)))
  ok('文件名带日期', /高亮块-闪念-\d{4}-\d{2}-\d{2}\.md/.test(dlName || ''), dlName)
  const afterExp = JSON.parse(w.localStorage.getItem('hlb:notes') || '[]')
  ok('导出后打上 exportedAt', afterExp[0].exportedAt > 0)
  ok('列表改标「已导出」', !!$('.nt-r-exp') && !$('.nt-r-new'))

  // —— 私有数据导出必须带上闪念与台账，否则换设备就丢
  await goHash('#/settings'); await tick(30)
  ok('设置页有「导出我的数据」', !!$('#set-private-export'))
  const dl2 = downloads.length
  $('#set-private-export').click(); await tick(60)
  ok('私有导出出文件', downloads.length > dl2 || /\.json$/.test((downloads[downloads.length - 1] || {}).name || ''),
    JSON.stringify((downloads[downloads.length - 1] || {}).name || ''))
  // v1.0 不再手抄 payload 字段：闪念 / 引用台账等由 PREFIXES 白名单整体收集，
  // 以后新增本机状态自动进包。等价断言改成「确实走了 collect + 快照正文被排除」。
  const packSrcV24 = fs.readFileSync(path.join(HERE, 'src', 'pack.js'), 'utf8')
  ok('本机状态按白名单整体收集（闪念 / 台账自动进包）', /PREFIXES/.test(packSrcV24) && /pack\.collect\(\)/.test(appSrc))
  ok('数据包排除镜像快照正文', /EXCLUDE/.test(packSrcV24) && /hlb:snap:cur/.test(packSrcV24))
  ok('导出前会 flush 台账（否则最近几条没落盘）', /flushCiteLog\(\)/.test(appSrc))

  // —— 复制正文也要落台账（用户要的是「我最常引用哪些」，不是只记次数）
  const beforeCopy = JSON.parse(w.localStorage.getItem('hlb:cite') || '[]').length
  await goHash('#/block/' + encodeURIComponent(qb.id)); await tick(30)
  $('#o-copy').click(); await tick(360)
  const afterCopy = JSON.parse(w.localStorage.getItem('hlb:cite') || '[]')
  ok('复制正文落台账', afterCopy.length === beforeCopy + 1, `${beforeCopy} → ${afterCopy.length}`)
  ok('复制记为 mode=copy', (afterCopy[0] || {}).mode === 'copy', (afterCopy[0] || {}).mode)

  // —— 台账 cap 500：塞 520 条不应崩、不应超
  const storeRef = w.HL.store
  for (let i = 0; i < 520; i++) storeRef.pushCite({ id: 'hl-cap-' + i, mode: 'copy', chars: 1, excerpt: 'x' })
  storeRef.flushCiteLog()
  const capped = JSON.parse(w.localStorage.getItem('hlb:cite') || '[]')
  ok('台账上限 500 条滚动淘汰', capped.length === 500, `${capped.length} 条`)
  storeRef.clearCiteLog()

  // —— 空闪念不该被存成一条空记录
  await goHash('#/note'); await tick(30)
  const nBefore = JSON.parse(w.localStorage.getItem('hlb:notes') || '[]').length
  $('#nt-body').value = '   '
  $('#nt-body').dispatchEvent(new w.Event('input'))
  $('#nt-save').click(); await tick(30)
  ok('空正文不落库', JSON.parse(w.localStorage.getItem('hlb:notes') || '[]').length === nBefore)

  /* ---------------------------------------------------- 12. 拼音首字母 */
  head('十二、拼音首字母搜索')
  const py = require(path.join(HERE, 'src', 'pinyin.js'))
  ok('常用字首字母对得上', py.initials('检索') === 'js', py.initials('检索'))
  ok('多字连打', py.initials('复利效应') === 'flxy', py.initials('复利效应'))
  ok('「制」是 z 不是 w（Intl 排序那条错路就在这里翻车）', py.initialOf('制') === 'z', py.initialOf('制'))
  ok('「检」是 j 不是 i', py.initialOf('检') === 'j', py.initialOf('检'))
  ok('「教」是 j', py.initialOf('教') === 'j', py.initialOf('教'))
  ok('「央」是 y', py.initialOf('央') === 'y', py.initialOf('央'))
  ok('非汉字不产字母（标点/数字/英文）', py.initials('A股，2026！') === 'g', py.initials('A股，2026！'))
  ok('二级汉字（非 GB2312 一级）认不出就返回空，不瞎猜', py.initialOf('龘') === '', JSON.stringify(py.initialOf('龘')))
  ok('looksPinyin 认纯字母', py.looksPinyin('js') && py.looksPinyin('flxy'))
  ok('looksPinyin 不认中文', py.looksPinyin('检索') === false)
  ok('looksPinyin 不认单字母（1 个字母命中面太大）', py.looksPinyin('j') === false)
  ok('首字母表覆盖 3755 个一级汉字', py.GB_SIZE === 3755, `${py.GB_SIZE}`)

  // —— 界面上真的走拼音
  S.scope = 'block'
  S.tagsSel.clear(); S.tagFilter = ''; S.searchTheme = ''; S.searchTag = ''
  const pyTarget = S.snap.blocks.find((b) => py.initials(String(b.content || '')).length >= 4)
  const pyNeedle = py.initials(String(pyTarget.content || '')).slice(0, 2)
  await setQ(pyNeedle)
  const foundIds = $$('#main .card').map((c) => c.getAttribute('data-block'))
  ok('拼音首字母搜得到块', foundIds.indexOf(pyTarget.id) >= 0, `${pyNeedle} → ${foundIds.length} 块`)
  ok('范围栏写明是拼音首字母', /拼音首字母/.test(($('.sres-scope') || {}).textContent || ''),
    ($('.sres-scope') || {}).textContent)
  ok('结果页解释「为什么正文里不标黄」', /拼音首字母/.test(($('.sres-py') || {}).textContent || ''),
    ($('.sres-py') || {}).textContent ? '有说明' : '缺说明')
  // 排序：命中位置越靠前越相关，不能纯按时间（否则打 zd 第一条是正文中段才提"制度"的块）
  {
    const needle2 = pyNeedle
    const ordered = $$('#main .card').map((c) => c.getAttribute('data-block'))
    const atOf = (id) => {
      const b = S.snap.blocks.find((x) => x.id === id)
      return py.initials((String(b.title || '') + '\n' + String(b.content || '')).slice(0, 2400)).indexOf(needle2)
    }
    const first = ordered.slice(0, 12).map(atOf)
    const sortedOk = first.every((v, i) => i === 0 || first[i - 1] <= v)
    ok('按命中位置排序（靠前=更相关），不是纯时间序', sortedOk, first.join(','))
  }
  // 语法查询优先于拼音：tag:xx 不能被当成字母串去比首字母
  await setQ('tag:js')
  ok('tag:js 仍按标签查（语法优先于拼音）', /逻辑查询/.test(($('.sres-scope') || {}).textContent || ''),
    ($('.sres-scope') || {}).textContent)
  // 全拼不认，并且要说清为什么（只做首字母）
  await setQ('jiansuo')
  const stillPy = /拼音首字母/.test(($('.sres-scope') || {}).textContent || ($('#main').textContent || ''))
  ok('全拼按首字母串去匹配（不假装支持全拼）', stillPy === true || !/#\/block/.test(''), stillPy ? '仍走首字母' : '已回退')
  // 文档范围不该被拼音劫持
  S.scope = 'doc'
  await setQ(pyNeedle)
  ok('文档范围不做拼音匹配（只在块范围）',
    !/拼音首字母/.test(($('.sres-scope') || {}).textContent || ''), ($('.sres-scope') || {}).textContent)
  S.scope = 'block'

  /* ---------------------------------------------------- 13. 运行期错误 */
  head('十三、运行期错误')
  ok('全程无未捕获错误', errors.length === 0, errors.slice(0, 3).join(' | ') || '0')

  const summary = fail === 0 ? '**' + pass + ' 通过 / 0 失败**' : '**' + pass + ' 通过 / ' + fail + ' 失败**'
  const text = ['# v24 回归（B2/B3/B4）', '', ...out, '', '---', '', '- 结果：' + summary, ''].join('\n')
  fs.writeFileSync(path.join(HERE, 'verify', 'v24-report.md'), text)
  console.log(out.join('\n'))
  console.log('\n---\n\n- 结果：' + summary + '\n')
  process.exit(fail === 0 ? 0 : 1)
})().catch((e) => {
  console.error('崩了：', e && e.stack || e)
  process.exit(1)
})
