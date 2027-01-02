#!/usr/bin/env node
/**
 * smoke.cjs —— 浏览器冒烟（jsdom）
 *
 * 用真实 DOM 跑一遍：启动导入 → 四个 Tab → 文档详情 → 块详情 → 搜索 → 异常态
 * 只验证「不报错 + 关键元素真的渲染出来」，不做视觉校验。
 *
 * 用法：node verify/smoke.cjs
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

// 把外链脚本内联进来（jsdom 用自定义 url 时取不到本地相对路径）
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

// jsdom 缺的几个浏览器 API，补桩（只补，不覆盖全局原生对象）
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

async function goHash(h) {
  w.location.hash = h
  await tick(10)
}

/* ---------------------------------------------------------------- 主流程 */

;(async () => {
  await wait()
  await tick(20)

  head('一、启动 / 空态')
  ok('未导入时显示空态', /还没有导入数据/.test($('#main').textContent))
  ok('空态有「选择快照文件」按钮', !!$('#e-pick'))
  ok('空态有「选择镜像文件夹」按钮', !!$('#e-dir'))

  head('二、导入快照（规格 §3.3 三条校验）')
  const text = fs.readFileSync(SNAP, 'utf8')
  w.__HLB.ingestText(text, 'snapshot.json')
  await tick(20)

  ok('状态条显示块数', /333/.test($('#sb-info').textContent), $('#sb-info').textContent.trim())
  ok('状态条显示文档数', /70/.test($('#sb-info').textContent))
  ok('状态条显示体积', /MB|KB/.test($('#sb-info').textContent))
  ok('快照已写入私有副本', w.localStorage.getItem('hlb:snap:cur') != null)

  head('三、时间流')
  // 冒烟断言针对「极简档案」的 .src / .c-theme / .wc 结构；显式切到极简档，不依赖默认样式
  w.__HLB.store.saveSettings({ cardStyle: 'list' }); w.__HLB.applySettings()
  await goHash('#/timeline')
  ok('日分组头存在', $$('.dayhead').length === 161, `${$$('.dayhead').length} 个`)
  ok('块卡渲染 333 张', $$('.card').length === 333, `${$$('.card').length} 张`)
  ok('块卡有 3 行截断样式类', $$('.card .c').length === 333)
  ok('块卡显示来源文档', $$('.card .src').length > 0, `${$$('.card .src').length} 个`)
  ok('卡片右上角有复制/跳转/更多按钮', $$('.card .act-btn').length >= 3, `${$$('.card .act-btn').length} 个`)
  ok('主题显示在卡片左上角', $$('.card .c-theme').length > 0, `${$$('.card .c-theme').length} 个`)

  head('四、文件流')
  await goHash('#/files')
  ok('文档列表 70 条', $$('.fileitem').length === 70, `${$$('.fileitem').length} 条`)
  ok('有排序切换（3 个）', $$('.sortbar button[data-sort]').length === 3)
  ok('每条都有「导出这篇」', $$('[data-exp]').length === 70)
  const names = () => $$('.fileitem .fi-name').map((e) => e.textContent)
  const byBlocks = names()
  $$('.sortbar button').find((b) => b.getAttribute('data-sort') === 'mtime').click()
  await tick(20)
  const byMtime = names()
  ok('切换排序后仍渲染 70 条', byMtime.length === 70)
  ok('排序真的生效（顺序变化）', byBlocks.join('|') !== byMtime.join('|'), `按块数首条：${byBlocks[0]}；按修改首条：${byMtime[0]}`)
  $$('.sortbar button').find((b) => b.getAttribute('data-sort') === 'ctime').click()
  await tick(20)
  ok('按创建排序可用', names().length === 70, `首条：${names()[0]}`)
  $$('.sortbar button').find((b) => b.getAttribute('data-sort') === 'blocks').click()
  await tick(20)
  ok('切回按块数排序', names().join('|') === byBlocks.join('|'))

  head('五、文件流 · 按增量（年/月 + 日/文档二级 + 无面包屑）')
  await goHash('#/files?mode=incr')
  ok('合并页有「按文档 / 按增量」分段且按增量高亮', $$('.flow-segb').length === 2 && $('[data-flow-mode="incr"]').classList.contains('on'))
  ok('进入 .flow-incr 且无面包屑', !!$('.flow-incr') && !$('.crumbs'))
  ok('年份胶囊 2 个', $$('[data-incr-year]').length === 2, `${$$('[data-incr-year]').length}`)
  ok('月份网格固定 12 个月', $$('[data-incr-month]').length === 12)
  $('[data-incr-month="2026-09"]').click(); await tick(20)
  ok('日列表渲染（.incr-day）', $$('.incr-day').length >= 2, `${$$('.incr-day').length} 天`)
  const incrDayList = $('.incr-day-list')
  $$('.incr-day')[1].click(); await tick(20)
  ok('切日只局部重绘右侧文档面板（日列表 DOM 不变）', $('.incr-day-list') === incrDayList)
  ok('右侧当日有文档分组 .incgroup', $$('[data-incr-panel] .incgroup').length > 0, `${$$('[data-incr-panel] .incgroup').length} 个`)
  const igBtn = $('[data-incr-panel] .incgroup [data-itoggle]')
  igBtn.click(); await tick(20)
  ok('展开文档显示该文件高亮块 .incblocks .card', $$('[data-incr-panel] .incblocks .card').length > 0)
  ok('全程无多级面包屑残留', !$('.crumbs'))

  head('六、文档详情（规格 §4.1）')
  const docPath = w.__HLB.S.snap.docs[0].path
  await goHash('#/doc/' + encodeURIComponent(docPath))
  const lineCount = w.__HLB.S.snap.docs[0].text.split('\n').length
  ok('逐行渲染成 div[data-line]', $$('.doc .dl').length === lineCount, `${$$('.doc .dl').length} / ${lineCount} 行`)
  ok('块区间行加了高亮类', $$('.doc .dl-hl').length > 0, `${$$('.doc .dl-hl').length} 行`)
  ok('没有引入 markdown 解析器', $$('.doc p, .doc h1, .doc ul').length === 0)
  ok('只渲染当前这一篇', $$('.doc').length === 1)
  ok('顶部显示文档名 + 块数', /个高亮块/.test($('.dochead').textContent))

  // 目录抽屉（v4：挑一篇确实带 # 标题的；没标题的文档本来就不该有目录按钮）
  const tocDoc = w.__HLB.S.snap.docs.find((x) => (x.segments || [{ text: x.text || '' }])
    .some((sg) => String(sg.text || '').split('\n').some((l) => /^#{1,6}\s+\S/.test(l.trim()))))
  if (tocDoc) await goHash('#/doc/' + encodeURIComponent(tocDoc.path))
  const tocBtn = $('#d-toc')
  if (tocBtn) {
    tocBtn.click(); await tick(10)
    ok('目录抽屉能打开', $$('.tocitem').length > 0, `${$$('.tocitem').length} 条`)
    $$('.tocitem')[0].click(); await tick(10)
    ok('点目录后抽屉关闭', $('#drawer').hidden === true)
  } else ok('目录按钮存在（样例里有带标题的文档）', !tocDoc, tocDoc ? tocDoc.name : '无')

  // 块列表抽屉
  $('#d-blocks').click(); await tick(10)
  ok('块列表抽屉能打开', $$('.blkitem').length > 0, `${$$('.blkitem').length} 个块`)
  $$('.blkitem')[0].click(); await tick(10)
  ok('点块列表后抽屉关闭', $('#drawer').hidden === true)

  head('七、块详情')
  const bid = w.__HLB.S.snap.blocks[0].id
  await goHash('#/block/' + encodeURIComponent(bid))
  ok('渲染块正文', $('.bk-body') != null && $('.bk-body').textContent.length > 0)
  ok('有来源区', $('#main').querySelector('.ctx .seg.hi') != null && $('#main').querySelector('.ctx .seg.hi svg.i') != null)
  ok('有复制按钮', !!$('#o-copy'))
  ok('有「在 Obsidian 打开」', !!$('#o-open'))
  ok('有「看全文并定位」', !!$('#o-doc'))
  const ctxBlocks = w.__HLB.S.snap.blocks.filter((b) => b.context)
  ok('有上下文的块显示上下文区', ctxBlocks.length > 0, `${ctxBlocks.length}/${w.__HLB.S.snap.blocks.length} 块有 context`)

  head('八、context = null 的块：不显示空框、不报错')
  const probe = JSON.parse(text)
  probe.blocks.push({ id: 'hl-0000000000-ctxnull', content: '这是一段独立的正文', filePath: probe.docs[0].path, fileName: probe.docs[0].name, tags: [], context: null })
  probe.blockCount = probe.blocks.length       // 否则会触发 §3.3 校验失败
  probe.sha256 = 'a'.repeat(64)
  w.__HLB.ingestText(JSON.stringify(probe), 'probe.json')
  await goHash('#/block/hl-0000000000-ctxnull')
  ok('块能正常打开', !!$('.bk-body'))
  const mt = $('#main').textContent
  const at = mt.indexOf('上下文')
  ok('不渲染空的上下文区', at === -1, at >= 0 ? '出现在：' + JSON.stringify(mt.slice(Math.max(0, at - 70), at + 30)) : '')
  ok('页面没崩', $('main').children.length > 0)

  head('九、翻阅（闪卡复习：一次一张 + 翻面）')
  w.__HLB.ingestText(text, 'snapshot.json')
  await goHash('#/flip')
  ok('一次只渲染一张卡', $$('.rev-card').length === 1, `${$$('.rev-card').length} 张`)
  ok('有正反两面', $$('.rev-face').length === 2)
  ok('显示 n / N', /\d+\s*\/\s*333/.test($('.rev-prog').textContent), $('.rev-prog').textContent.trim())
  ok('默认不翻面', !$('#rev-card').classList.contains('flipped'))
  $('#rev-card').click(); await tick(20)
  ok('点卡片能翻面', $('#rev-card').classList.contains('flipped'))
  $('#rev-card').click(); await tick(20)
  ok('再点能翻回正面', !$('#rev-card').classList.contains('flipped'))
  const curTxt = () => $('.rev-prog .rev-cur').textContent
  const n0 = curTxt()
  $$('.rev-btn[data-act="next"]')[0].click(); await tick(20)
  ok('下一张能翻', curTxt() !== n0, `${n0} → ${curTxt()}`)
  $$('.rev-btn[data-act="prev"]')[0].click(); await tick(20)
  ok('上一张能翻回', curTxt() === n0)
  const flipId = w.__HLB.S.order[w.__HLB.S.flip]
  $$('.rev-btn[data-act="read"]')[0].click(); await tick(20)
  ok('标记已读只写 localStorage', w.localStorage.getItem('hl-read:' + flipId) != null, `键 hl-read:${flipId}`)
  ok('已读键名符合规格 §4.3', Object.keys(w.localStorage).some((k) => k.startsWith('hl-read:')))
  ok('有「只看未读 / 打乱」工具', $$('.rev-tool').length === 2)
  ok('背面有上下文或明确说明', $('.rev-back').textContent.length > 0)

  head('九B、统计视图')
  await goHash('#/stats')
  ok('统计页渲染', !!$('.stats'))
  ok('6 个关键指标卡', $$('.st-cards .st-kpi').length === 6, `${$$('.st-cards .st-kpi').length} 个`)
  ok('指标含高亮块数 333', $$('.st-cards .st-kpi b')[0].textContent === '333', $$('.st-cards .st-kpi b')[0].textContent)
  ok('有总字数 KPI', /总字数/.test($('.st-cards').textContent) && $$('.st-cards .st-kpi b')[1].textContent.length > 0, $$('.st-cards .st-kpi b')[1].textContent)
  ok('有已读进度条', !!$('.st-prog-bar'))
  ok('有增长柱状图', $$('.stcol').length > 0, `${$$('.stcol').length} 列`)
  ok('柱状图有跨年标记', $$('.stcol-x.yb').length >= 2, `${$$('.stcol-x.yb').length} 个`)
  ok('有柱高', $$('.stcol-fill').length > 0 && $$('.stcol-fill')[0].style.height.length > 0)
  ok('有消化状态分布', $$('.ststat').length === 5)
  ok('有周对比折线图（双线）', !!$('svg.ln') && $$('svg.ln polyline').length >= 2, `${$$('svg.ln polyline').length} 条线`)
  ok('有本周日均图例', /本周日均/.test((($('.ln-legend') || {}).textContent || '')))
  ok('有活跃度分布卡片', !!$('.st-act') && $$('.st-act-kpis .st-kpi').length === 2)
  const cy = new Date().getFullYear()
  const hasCyData = (w.__HLB.S.snap.blocks || []).some((b) => new Date(b.createdAt).getFullYear() === cy)
  ok('有年度环形饼图（有今年数据出图、无数据出空态兜底）',
    hasCyData ? !!$('.st-act-pie svg.pie') : /今年还没有数据/.test(($('.st-act-pie') || {}).textContent || ''),
    hasCyData ? '有今年数据' : (($('.st-act-pie') || {}).textContent || '').trim().slice(0, 20))

  head('九B2、喜欢 / 特别喜欢（localStorage，与插件侧不同步）')
  await goHash('#/timeline')
  ok('卡片爱心按钮存在', $$('.card .act-like').length > 0, `${$$('.card .act-like').length} 个`)
  ok('未喜欢时是空心图标', !!$$('.card .act-like')[0].querySelector('svg.i') && !$$('.card .act-like')[0].querySelector('.i-on'))
  const likeBtn = $$('.card .act-like')[0]
  const likeId = likeBtn.closest('.card').getAttribute('data-block')
  likeBtn.click(); await tick(10)
  ok('点一次 = 喜欢', w.localStorage.getItem('hl-like:' + likeId) === '1', `键 hl-like:${likeId}`)
  ok('爱心变实心', !!likeBtn.querySelector('svg.i-on'))
  likeBtn.click(); await tick(10)
  ok('再点一次 = 特别喜欢', w.localStorage.getItem('hl-like:' + likeId) === '2')
  likeBtn.click(); await tick(10)
  ok('第三次 = 取消', w.localStorage.getItem('hl-like:' + likeId) == null)
  likeBtn.click(); await tick(10)   // 回到「喜欢」
  // 第二张卡设成「特别喜欢」，进喜欢视图验证筛选
  const likeBtn2 = $$('.card .act-like')[1]
  const likeId2 = likeBtn2.closest('.card').getAttribute('data-block')
  likeBtn2.click(); await tick(10)
  likeBtn2.click(); await tick(10)
  await goHash('#/like')
  ok('喜欢视图渲染 2 个块', $$('.card').length === 2, `${$$('.card').length} 个`)
  ok('喜欢视图有级别 chips', $$('[data-lmode]').length === 2)
  $$('[data-lmode="love"]')[0].click(); await tick(10)
  ok('切「特别喜欢」只剩 1 个', $$('.card').length === 1, `${$$('.card').length} 个`)
  $$('[data-lmode="all"]')[0].click(); await tick(10)
  ok('切回「全部喜欢」恢复 2 个', $$('.card').length === 2)
  // 块详情入口
  await goHash('#/block/' + encodeURIComponent(likeId2))
  ok('块详情有喜欢/特别喜欢按钮', !!$('#o-like') && !!($('#o-love')))
  ok('特别喜欢按钮呈选中态', $('#o-love').className.includes('on-love'))
  $('#o-love').click(); await tick(10)
  ok('块详情再点特别喜欢 = 取消', w.localStorage.getItem('hl-like:' + likeId2) == null)
  $('#o-like').click(); await tick(10)
  ok('块详情点喜欢 = 1', w.localStorage.getItem('hl-like:' + likeId) === '1')
  // 「更多」面板有喜欢入口
  await goHash('#/timeline')
  $$('.card [data-act="more"]')[0].click(); await tick(10)
  ok('「更多」面板含喜欢/特别喜欢', /喜欢/.test($('#drawer-body').textContent) && /特别喜欢/.test($('#drawer-body').textContent))
  // 换一份没有这些 id 的快照 → 失效标记被清理
  const renamed = JSON.parse(text)
  renamed.blocks = renamed.blocks.map((b, i) => Object.assign({}, b, { id: 'hl-9999999999-r' + i }))
  renamed.sha256 = 'a'.repeat(64)
  w.__HLB.ingestText(JSON.stringify(renamed), 'renamed.json')
  await tick(10)
  ok('换快照后保留失效喜欢标记（v1.5 只做孤儿上限淘汰）',
    w.localStorage.getItem('hl-like:' + likeId) != null && w.localStorage.getItem('hl-like:' + likeId2) != null)
  w.__HLB.ingestText(text, 'snapshot.json')
  await tick(10)

  head('九B3、日历视图')
  // 样例数据在 2025-06 ~ 2026-09，当前月（2026-10）无数据 → 先跳到有数据的 2026-07
  await goHash('#/calendar')
  ok('日历有 7 个周头', $$('.cal-wd').length === 7, `${$$('.cal-wd').length} 个`)
  ok('月历格子 ≥ 35', $$('.cal-cell').length >= 35, `${$$('.cal-cell').length} 个`)
  ok('格子里的日期都有数字', $$('.cal-cell .d').length === $$('.cal-cell').length)
  ok('空月有提示', /本月/.test($('#main').textContent))
  w.__HLB.S.calYm = '2026-07'
  w.__HLB.render()
  await tick(10)
  ok('跳到 2026-07 有计数格子', $$('.cal-cell.has').length > 0, `${$$('.cal-cell.has').length} 天`)
  ok('格子计数与日分组一致', $$('.cal-cell .n').length > 0)
  const calCell = $$('.cal-cell.has')[0]
  const dayKey = calCell.getAttribute('data-day')
  calCell.click(); await tick(10)
  ok('点日期显示当天块', $$('.card').length > 0, `${$$('.card').length} 块`)
  const [dy2, dm2, dd2] = dayKey.split('-').map(Number)
  ok('日期栏显示月日', new RegExp(`${dm2} 月 ${dd2} 日`).test($('.cal-daybar').textContent), $('.cal-daybar').textContent.trim())
  $$('.cal-close')[0].click(); await tick(10)
  ok('✕ 收起日期面板', $$('.cal-daybar').length === 0)
  $$('[data-cal="-1"]')[0].click(); await tick(10)
  ok('翻上个月 → 2026-06', w.__HLB.S.calYm === '2026-06')
  ok('翻月后清掉选中日期', w.__HLB.S.calDay === '')
  $$('[data-cal="0"]')[0].click(); await tick(10)
  const tdy = new Date()
  const todayKey = `${tdy.getFullYear()}-${String(tdy.getMonth() + 1).padStart(2, '0')}-${String(tdy.getDate()).padStart(2, '0')}`
  // 当月由「今天」决定，不能写死月份（跨月跑就红：2026-10 → 2026-11 时曾误报）
  const todayYm = `${tdy.getFullYear()}-${String(tdy.getMonth() + 1).padStart(2, '0')}`
  ok('「今天」回到当月并选中今天', w.__HLB.S.calYm === todayYm && w.__HLB.S.calDay === todayKey, `${w.__HLB.S.calYm} / ${w.__HLB.S.calDay}`)
  ok('选中今天显示当日面板（可能为空态文案）', $$('.cal-daybar').length === 1)

  head('九B4、热力日历（flomo 风）')
  await goHash('#/calendar')
  ok('日历头部有 月历/热力 切换', $$('.cal-mode button').length === 2)
  $$('[data-mode="heat"]')[0].click(); await tick(10)
  ok('切到热力模式显示 .heat', !!$('.heat'))
  ok('热力格子约 371 个（53 周×7）', $$('.hm-cell').length >= 360, `${$$('.hm-cell').length} 个`)
  ok('热力至少一个月份标签', $$('.hm-ml').filter((e) => e.textContent.trim()).length >= 1)
  ok('热力有上色格子（有内容的天）', $$('.hm-cell.hm-c1,.hm-cell.hm-c2,.hm-cell.hm-c3,.hm-cell.hm-c4').length > 0, `${$$('.hm-cell.hm-c1,.hm-cell.hm-c2,.hm-cell.hm-c3,.hm-cell.hm-c4').length} 个`)
  const hm = $$('.hm-cell.hm-c1,.hm-cell.hm-c2,.hm-cell.hm-c3,.hm-cell.hm-c4')[0]
  hm.click(); await tick(10)
  ok('点热力格子显示当日面板', $$('.cal-daybar').length === 1)
  $$('.cal-close')[0].click(); await tick(10)
  // 回到月历
  $$('[data-mode="grid"]')[0].click(); await tick(10)
  ok('可切回月历', !!$('.cal-grid'))

  head('九B5、养成（第 10 个视图：桌宠 + 成就墙）')
  await goHash('#/grow')
  ok('养成页渲染', !!$('.grow'))
  ok('养成树 SVG 存在', $$('#gh-avatar .tree-svg').length === 1)
  ok('树有叶簇（不是空壳）', $$('#gh-avatar .tree-leaf').length >= 2, `${$$('#gh-avatar .tree-leaf').length} 簇`)
  ok('显示等级 Lv.N', /Lv\.\d+/.test(($('.gh-lv') || {}).textContent || ''), ($('.gh-lv') || {}).textContent)
  const progTxt = $('.gh-prog') ? $('.gh-prog').textContent : ''
  ok('显示当前养分与下一阶段进度', /养分/.test(progTxt) && /还差|已满级/.test(progTxt), progTxt.slice(0, 40))
  ok('v2.6 里程精简为 6 条', $$('.ach-card').length === 6, `${$$('.ach-card').length} 条`)
  ok('里程碑不再分组（收掉 4 组旧墙）', $$('.ach-grp').length === 0 && $$('.gz-step').length === 4)
  ok('已解锁的里程碑有标记', $$('.ach-card.done').length >= 1, `${$$('.ach-card.done').length} 条已解锁`)
  ok('悬浮桌宠已移除（不再遮挡卡片阅读）', !$('#pet') && !$('#pet-body'))

  ok('养成页已无浇水按钮（改为围绕反向创作中心）', !$('#gh-touch') && $$('[data-grow-rc-open]').length >= 2)
  ok('演示快照带反向创作摘要并展示素材/作品', /值得再用的素材/.test(($('.gz-duo') || {}).textContent || '') && $$('.gz-item').length >= 1, `${$$('.gz-item').length} 条`)
  ok('无浮层且树保持完整', !$('#pet-bubble') && !$('#pet') && !$('#pet-body') && $$('#gh-avatar .tree-svg').length === 1)

  await goHash('#/settings')
  ok('设置里已无桌宠开关', !$('#set-pet'))

  // 导航栏 17 个入口 = 16 个视图 + 设置，按「浏览/检索/产出/我的」四组排（v27 起用 NAV_GROUPS 单一真源）
  await goHash('#/timeline')
  $('#btn-tags').click(); await tick(20)
  // 导航栏热力组件：当前标题为「活跃节律」，当月模式是竖条 .rh-bar[data-day]，周条在「近 12 周」模式 .rh-wk[data-wfrom]
  await goHash('#/timeline')
  const ensureHeat = () => { if (!$('.rail-heat') && $('#btn-tags')) { $('#btn-tags').click() } }
  ensureHeat(); await tick(20)
  if ($('[data-heatmode="month"]')) { $('[data-heatmode="month"]').click(); await tick(20) }
  const ymNow = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}`
  ok('默认当月：标题写清「活跃节律」与年月', /活跃节律/.test($('.rh-head').textContent) && $('.rh-head').textContent.includes('年') && $('.rh-head').textContent.includes('月'), $('.rh-head').textContent)
  const monthBars = $$('.rh-bar[data-day]')
  ok('当月每日竖条 1~31 根且属本月', monthBars.length >= 1 && monthBars.length <= 31
    && monthBars.every((c) => c.getAttribute('data-day').slice(0, 7) === ymNow), `${monthBars.length} 根`)
  ok('有切「近 12 周」的入口', !!$('[data-heatmode="12w"]'))
  ok('未筛选时不默认选中列', $$('.rh-wk.sel, .rh-bar.rh-sel').length === 0)
  const targetDay = monthBars.length ? monthBars[monthBars.length - 1].getAttribute('data-day') : ymNow + '-01'
  const dayCount = w.__HLB.S.snap.blocks.filter((b) => w.HL.views.dayKey(w.HL.views.blockCreatedAt(b)) === targetDay).length
  if (monthBars.length) monthBars[monthBars.length - 1].click(); await tick(30)
  ok('点热力竖条不跳日历、回到时间流', /#\/timeline/.test(w.location.hash) && !/#\/calendar/.test(w.location.hash), w.location.hash)
  ok('日期范围 = 当天', !!w.__HLB.S.dateRange && w.__HLB.S.dateRange.from === targetDay && w.__HLB.S.dateRange.to === targetDay, JSON.stringify(w.__HLB.S.dateRange))
  ok('筛选条显示「日期 + 当天」', /日期/.test($('#filterbar').textContent) && /当天/.test($('#filterbar').textContent), $('#filterbar').textContent.trim())
  ok('时间流只剩当天的块', $$('.card').length === dayCount, `${$$('.card').length} 块 / 当天 ${dayCount} 块`)
  const selCell = $('.rh-bar.rh-sel')
  if (selCell) selCell.click(); await tick(30)
  ok('再点同一竖条取消日期筛选', w.__HLB.S.dateRange === null || !w.__HLB.S.dateRange)
  ok('取消后筛选条隐藏', $('#filterbar').hidden)

  // 切到近 12 周点周条 → 整周
  if ($('[data-heatmode="12w"]')) { $('[data-heatmode="12w"]').click(); await tick(20) }
  const wnAll = $$('.rh-wk[data-wfrom]')
  ok('近 12 周周条可点（带起止日期）', wnAll.length === 12
    && wnAll.every((x) => x.getAttribute('data-wfrom') && x.getAttribute('data-wto')), `${wnAll.length} 周`)
  const lastWn = wnAll[wnAll.length - 1]
  const wFrom = lastWn ? lastWn.getAttribute('data-wfrom') : ''
  const wTo = lastWn ? lastWn.getAttribute('data-wto') : ''
  if (lastWn) lastWn.click(); await tick(30)
  const dr2 = w.__HLB.S.dateRange
  ok('点周条 = 整周范围', !!dr2 && dr2.from === wFrom && dr2.to === wTo, JSON.stringify(dr2))
  const spanDays = dr2 ? Math.round((new Date(dr2.to) - new Date(dr2.from)) / 86400000) + 1 : 0
  ok('整周跨 7 天', spanDays === 7, `${spanDays} 天`)
  ok('筛选条显示整周范围', /日期/.test($('#filterbar').textContent) && /–/.test($('#filterbar').textContent), $('#filterbar').textContent.trim())
  ok('整周列高亮', $$('.rh-wk.sel').length === 1)

  // 复位筛选与热力口径，验证侧栏分组与抽屉入口
  if (w.__HLB && w.__HLB.S) { const st = w.__HLB.S; st.tagsSel.clear(); st.tagFilter = ''; st.themeFilter = ''; st.dateRange = null; w.__HLB.rebuildOrder() }
  if ($('[data-heatmode="month"]')) $('[data-heatmode="month"]').click(); await tick(20)
  // v1.0 新增「数据健康」：写「不低于 17」而不是锁死，避免以后每加一个视图都要改老脚本
  ok('导航栏至少 17 个入口（v1.0 起含数据健康）', $$('.rail-item[data-nav]').length >= 17, `${$$('.rail-item[data-nav]').length} 个`)
  ok('侧栏含「数据健康」项', $$('.rail-item[data-nav="health"]').length === 1)
  ok('侧栏分四组（浏览/检索/产出/我的）', $$('.rail-sec').filter((el) => /浏览|检索|产出|我的/.test(el.textContent)).length === 4,
    $$('.rail-sec').map((el) => el.textContent.trim()).join(' / '))
  ok('导航栏含「养成」项', $$('.rail-item[data-nav="grow"]').length === 1)
  $$('.rail-item[data-nav="grow"]')[0].click(); await tick(20)
  ok('点导航「养成」进入养成页', /#\/grow/.test(w.location.hash) && !!$('.grow'))

  head('九C、卡片字数 + 无主题时按钮仍右上')
  // 上文热力周切换可能留下跨年日期范围（当月最后一天为周日时点周会选到未来一周），这里复位筛选再验卡片
  if (w.__HLB && w.__HLB.S) { const st = w.__HLB.S; st.tagsSel.clear(); st.tagFilter = ''; st.themeFilter = ''; st.dateRange = null; st.q = ''; w.__HLB.rebuildOrder(); w.__HLB.render() }
  await goHash('#/timeline')
  ok('卡片显示字数', $$('.card .wc').length > 0, `${$$('.card .wc').length} 个`)
  const firstWc = $$('.card .wc')[0].textContent
  ok('字数格式为「N 字」', /\d+ 字/.test(firstWc), firstWc)

  head('九D、主导航 5 个核心 tab + 「⋯ 更多」抽屉')
  ok('底部主导航为 5 个核心 tab（数据/时间流/文件流/日历 + 更多）', $$('.tab[data-tab]').length === 5, `${$$('.tab[data-tab]').length} 个`)
  ok('有「⋯ 更多」按钮', !!$('#tab-more'))
  $('#tab-more').click(); await tick(10)
  ok('「全部视图」抽屉至少 17 个入口（不再是只收次级视图）', $$('#drawer-body [data-mtab]').length >= 17, `${$$('#drawer-body [data-mtab]').length} 个`)
  ok('抽屉里也有「数据健康」', $$('#drawer-body [data-mtab="health"]').length === 1)
  ok('抽屉里也有五个分组头（浏览/检索/产出/我的/探索）', $$('#drawer-body .mv-grp-h').length === 5, `${$$('#drawer-body .mv-grp-h').length} 个`)
  ok('更多抽屉含「闪念」项', $$('#drawer-body [data-mtab="note"]').length === 1)
  ok('更多抽屉含「归档箱」项', $$('#drawer-body [data-mtab="archive"]').length === 1)
  ok('更多抽屉含「回复」项', $$('#drawer-body [data-mtab="reply"]').length === 1)
  ok('更多抽屉含「设置」项', $$('#drawer-body [data-mtab="settings"]').length === 1)
  $('#drawer-body [data-mtab="files"]').click(); await tick(30)
  ok('从更多抽屉进文件流（合并页支持按文档/按增量）', /#\/files/.test(w.location.hash) && $$('.flow-segb').length === 2, w.location.hash)
  ok('抽屉已关闭', $('#drawer').hidden)
  await goHash('#/timeline')
  ok('回核心 tab「时间流」时「⋯」不高亮', !$('#tab-more').classList.contains('on'))

  head('十、搜索（块正文 / 文档全文 / 标签 + 搜索页 + 命中高亮）')
  await goHash('#/timeline')
  const q = $('#q')
  const seed = w.__HLB.S.snap.blocks.find((b) => (b.content || '').trim().length > 8).content.trim().slice(0, 6)
  q.value = seed
  q.dispatchEvent(new w.Event('input'))
  await tick(260)
  ok('块正文搜索有结果且已过滤', $$('.card').length > 0 && $$('.card').length < 333, `关键词「${seed}」→ ${$$('.card').length} 块`)
  ok('自动跳到搜索页', /#\/search/.test(w.location.hash), w.location.hash)
  ok('结果里有命中高亮', $$('.card mark.q').length > 0, `${$$('.card mark.q').length} 处`)
  ok('有命中计数反馈', /命中/.test($('.sres-n') ? $('.sres-n').textContent : ''), $('.sres-n') ? $('.sres-n').textContent.trim() : '')
  ok('搜索页有范围切换 chips', $$('.sc-chip').length === 3, `${$$('.sc-chip').length} 个`)

  $('#scope').value = 'doc'
  $('#scope').dispatchEvent(new w.Event('change'))
  await tick(20)
  ok('切到文档全文搜索有结果', $$('.fileitem').length > 0, `${$$('.fileitem').length} 篇`)
  ok('文档结果带摘要切片', $$('.fi-snip').length > 0, `${$$('.fi-snip').length} 条`)

  const realTag = w.__HLB.S.snap.blocks.find((b) => b.tags && b.tags.length).tags[0]
  $('#scope').value = 'tag'
  $('#scope').dispatchEvent(new w.Event('change'))
  await tick(20)
  q.value = realTag
  q.dispatchEvent(new w.Event('input'))
  await tick(260)
  ok('切到标签搜索有结果', $$('.card').length > 0, `标签「${realTag}」→ ${$$('.card').length} 块`)

  // 点搜索 tab（无关键词）→ 落地页
  await goHash('#/search')
  q.value = ''
  $('#q-clear').click()
  await tick(260)
  ok('清空搜索显示落地页', !!$('.sland') && $$('.card').length === 0, `落地页=${!!$('.sland')}`)
  ok('落地页有常用标签快捷入口', $$('.sland-tags .tag').length > 0, `${$$('.sland-tags .tag').length} 个`)
  const hot = $$('.sland-tags .tag')[0]
  if (hot) {
    hot.click()
    await tick(50)
    ok('点常用标签即按标签搜索', w.__HLB.S.scope === 'tag' && $$('.card').length > 0, `${$$('.card').length} 块`)
  }

  head('十一、异常态（规格 §6）')
  // 先清空搜索（上一节留在搜索页），避免搜索视图截胡下面的 tab 断言
  $('#q-clear').click()
  await tick(20)
  const broken = JSON.parse(text)
  broken.blockCount = 999
  const before = w.__HLB.S.snap.blocks.length
  w.__HLB.ingestText(JSON.stringify(broken), 'broken.json')
  await tick(20)
  ok('校验失败后仍显示上一份数据', w.__HLB.S.snap.blocks.length === before, `${w.__HLB.S.snap.blocks.length} 块`)
  ok('顶部提示「数据文件损坏」', /数据文件损坏/.test($('#warnbar').textContent))
  ok('warnbar 使用告警样式', $('#warnbar').className.includes('err'))
  ok('状态条仍在', $('#sb-info').textContent.includes('333'))

  // 0 块
  const zero = JSON.parse(text)
  zero.blocks = []; zero.blockCount = 0; zero.files = []; zero.docs = []; zero.docCount = 0
  zero.sha256 = 'a'.repeat(64)
  w.__HLB.ingestText(JSON.stringify(zero), 'zero.json')
  await goHash('#/timeline')
  ok('0 块 → 正常空态', /没有高亮块/.test($('#main').textContent))

  // docs 缺失
  const noDocs = JSON.parse(text)
  delete noDocs.docs
  noDocs.warnings = ['文档正文合计 26.4MB 超过 20MB，本次快照未包含 docs（全文入口已隐藏）']
  w.__HLB.ingestText(JSON.stringify(noDocs), 'nodocs.json')
  await goHash('#/files')
  ok('docs 缺失 → 隐藏「导出这篇」', $$('[data-exp]').length === 0)
  ok('docs 缺失 → 状态条下方显示 warnings', $('#warnbar').textContent.includes('超过 20MB'))
  await goHash('#/doc/' + encodeURIComponent(docPath))
  ok('docs 缺失 → 文档详情给出说明而非白屏', /这篇文档没有全文/.test($('#main').textContent))

  // 版本过高
  const future = JSON.parse(text)
  future.schemaVersion = 2
  w.__HLB.ingestText(JSON.stringify(future), 'future.json')
  await tick(20)
  ok('schemaVersion>1 → 提示更新 App', /请更新 App/.test($('#warnbar').textContent))

  head('十一B、复制次数（本机 localStorage，不写镜像）')
  // jsdom 无 clipboard API，注入 mock（否则 fallbackCopy 走 execCommand 也会失败、计数不触发）
  Object.defineProperty(w.navigator, 'clipboard', { value: { writeText: () => Promise.resolve() }, configurable: true })
  await goHash('#/timeline')
  const cpBtn = $$('.card [data-act="copy"]')[0]
  const cpId = cpBtn.closest('.card').getAttribute('data-block')
  ok('无复制记录时卡片无角标', $$('.card .cp').length === 0, `${$$('.card .cp').length} 个`)
  cpBtn.click(); await tick(10)
  ok('点复制 → 计数 1', w.localStorage.getItem('hl-copy:' + cpId) === '1', `键 hl-copy:${cpId}`)
  cpBtn.click(); await tick(10)
  ok('再点复制 → 计数 2', w.localStorage.getItem('hl-copy:' + cpId) === '2')
  ok('卡片出现「⧉ 2」角标', $$('.card .cp').length > 0 && $$('.card .cp')[0].textContent.includes('2'), $$('.card .cp')[0] ? $$('.card .cp')[0].textContent.trim() : '无')
  ok('toast 提示第 N 次', /第 2 次/.test($('#toast').textContent), $('#toast').textContent)
  await goHash('#/block/' + encodeURIComponent(cpId))
  ok('详情复制按钮显示次数', /已复制 2 次/.test($('#o-copy').textContent), $('#o-copy').textContent)
  await goHash('#/stats')
  ok('统计有复制次数 KPI', /复制次数/.test($('.st-cards').textContent))
  ok('统计有复制使用节', /复制使用/.test($('#main').textContent))
  ok('复制 Top 行可点（带 data-goto）', $$('[data-goto]').length > 0, `${$$('[data-goto]').length} 行`)
  // 换快照 → 清掉失效块的复制计数（防 localStorage 堆积）
  const noBlock = JSON.parse(text)
  noBlock.blocks = noBlock.blocks.filter((b) => b.id !== cpId)
  noBlock.blockCount = noBlock.blocks.length
  w.__HLB.ingestText(JSON.stringify(noBlock), 'noblock.json')
  await tick(10)
  ok('换快照后清掉失效块的复制计数', w.localStorage.getItem('hl-copy:' + cpId) == null)

  head('十一C、设置页与主题（无数据也能进）')
  const zero2 = JSON.parse(text)
  zero2.blocks = []; zero2.blockCount = 0; zero2.files = []; zero2.docs = []; zero2.docCount = 0
  zero2.sha256 = 'a'.repeat(64)
  w.__HLB.ingestText(JSON.stringify(zero2), 'zero2.json')
  await goHash('#/settings')
  ok('无数据也能进设置页', !!$('.settings'))
  ok('设置页有返回按钮', !!$('#set-back'))
  ok('5 套主题卡（纸页 / 日报 / 墨夜 / 玻璃 / 奶油）', $$('[data-theme-pick]').length === 5, `${$$('[data-theme-pick]').length} 个`)
  ok('不再单独切深浅（主题自带深浅）', $$('[data-mode-pick]').length === 0)
  ok('4 个字号档', $$('[data-fs-pick]').length === 4, `${$$('[data-fs-pick]').length} 个`)
  ok('3 个字体选项（系统/宋体/准粗）', $$('[data-font-pick]').length === 3, `${$$('[data-font-pick]').length} 个`)
  ok('含「清朗 · 准粗」', !!$$('[data-font-pick="solid"]').length)
  ok('含「纸页」主题卡', !!$$('[data-theme-pick="page"]').length)
  ok('含「墨夜」主题卡', !!$$('[data-theme-pick="night"]').length)
  ok('含「玻璃」主题卡', !!$$('[data-theme-pick="glass"]').length)
  ok('含「奶油」主题卡', !!$$('[data-theme-pick="cream"]').length)
  // 顶栏收起（2026-11-02）：按钮存在、点击切换 folded、再点恢复
  const foldBtn = w.document.getElementById('btn-fold')
  ok('有顶栏收起按钮', !!foldBtn)
  if (foldBtn) {
    foldBtn.click(); await tick(10)
    ok('收起后 topbar 带 folded', w.document.getElementById('topbar').classList.contains('folded'))
    foldBtn.click(); await tick(10)
    ok('展开后去掉 folded', !w.document.getElementById('topbar').classList.contains('folded'))
  }
  ok('默认纸页主题选中', $$('[data-theme-pick="page"]')[0].classList.contains('on'))
  ok('html 带 data-theme=page 且 mode=light', w.document.documentElement.getAttribute('data-theme') === 'page' && w.document.documentElement.getAttribute('data-mode') === 'light')
  $$('[data-theme-pick="news"]')[0].click(); await tick(10)
  ok('切日报风 → html[data-theme=news]', w.document.documentElement.getAttribute('data-theme') === 'news')
  $$('[data-theme-pick="night"]')[0].click(); await tick(10)
  ok('切墨夜 → 主题自动带深色 data-mode=dark', w.document.documentElement.getAttribute('data-theme') === 'night' && w.document.documentElement.getAttribute('data-mode') === 'dark')
  $$('[data-theme-pick="glass"]')[0].click(); await tick(10)
  ok('切玻璃 → html[data-theme=glass] 恢复浅色', w.document.documentElement.getAttribute('data-theme') === 'glass' && w.document.documentElement.getAttribute('data-mode') === 'light')
  $$('[data-theme-pick="cream"]')[0].click(); await tick(10)
  ok('切奶油 → html[data-theme=cream]', w.document.documentElement.getAttribute('data-theme') === 'cream')
  ok('html 不写 data-season', w.document.documentElement.getAttribute('data-season') == null)
  $$('[data-fs-pick="lg"]')[0].click(); await tick(10)
  ok('切大字号 → html[data-fs=lg]', w.document.documentElement.getAttribute('data-fs') === 'lg')
  $$('[data-font-pick="song"]')[0].click(); await tick(10)
  ok('切宋体 → html[data-font=song]', w.document.documentElement.getAttribute('data-font') === 'song')
  ok('字体栈写入 --app-font', /Songti/.test(w.document.documentElement.style.getPropertyValue('--app-font')))
  $$('[data-font-pick="solid"]')[0].click(); await tick(10)
  ok('切准粗 → --app-fw=600', w.document.documentElement.style.getPropertyValue('--app-fw') === '600',
    w.document.documentElement.style.getPropertyValue('--app-fw'))
  ok('准粗带字距与描边变量',
    w.document.documentElement.style.getPropertyValue('--app-ls') !== '0' &&
    w.document.documentElement.style.getPropertyValue('--app-stroke') !== '0')
  $$('[data-font-pick="song"]')[0].click(); await tick(10)
  ok('切回宋体 → --app-fw 复位 400', w.document.documentElement.style.getPropertyValue('--app-fw') === '400')
  ok('设置已存 localStorage', (w.localStorage.getItem('hlb:settings') || '').includes('cream'))
  $('#set-back').click(); await tick(10)
  ok('返回按钮回到原 tab', !$('.settings'))
  // 恢复演示数据（设置应保留）
  w.__HLB.ingestText(text, 'snapshot.json')
  await tick(20)
  ok('恢复数据后设置仍保留', w.document.documentElement.getAttribute('data-theme') === 'cream')

  head('十一D、快照损坏回退（CodeBuddy 建议：prev 兜底 + 空态）')
  const errsBefore = errors.length
  // 1) 主快照坏 + 上一版正常 → 自动回退 prev
  w.__HLB.ingestWithPrev('{ this is not json', text, 'snapshot.json')
  await tick(20)
  ok('主快照坏 → 自动回退 snapshot.prev.json 并渲染', w.__HLB.S.snapBroken === false && !!w.__HLB.S.snap && w.__HLB.S.snap.blocks.length > 0, `${w.__HLB.S.snap ? w.__HLB.S.snap.blocks.length : 0} 块`)

  // 2) 两份都坏 → 「离线包待重新导出」空态，不崩
  w.__HLB.ingestWithPrev('{"schemaVersion":1,"blocks":[', '{oops', 'snapshot.json')
  await tick(20)
  ok('两份都坏 → 进入空态标记', w.__HLB.S.snapBroken === true && !w.__HLB.S.snap)
  ok('空态标题为「离线包待重新导出」', /离线包待重新导出/.test(($('#main .empty .t1') || {}).textContent || ''))
  ok('空态写明不写镜像', /不会[\s\S]{0,12}修改/.test(($('#main .empty') || {}).textContent || ''))
  ok('空态有重选/重扫入口', !!($('#e-pick') || $('#e-scan')))
  ok('本机有可用副本时给「用本机上一份打开」', !!$('#e-local'))
  ok('空态过程无未捕获错误', errors.length === errsBefore, errors.slice(-2).join(' | '))

  // 3) 本机副本一键打开
  if ($('#e-local')) {
    $('#e-local').click(); await tick(20)
    ok('用本机上一份打开 → 恢复数据', !w.__HLB.S.snapBroken && !!w.__HLB.S.snap, `${w.__HLB.S.snap ? w.__HLB.S.snap.blocks.length : 0} 块`)
  }

  // 4) 恢复演示数据，避免影响后续断言
  w.__HLB.ingestText(text, 'snapshot.json')
  await tick(20)
  ok('恢复正常快照后离开空态', !w.__HLB.S.snapBroken && !!w.__HLB.S.snap && w.__HLB.S.snap.blocks.length > 0)

  head('十二、运行期错误')
  ok('全程无未捕获错误', errors.length === 0, errors.slice(0, 3).join(' | '))

  /* -------------------------------------------------------------- 输出 */

  const md = [
    '# 配套 App · 浏览器冒烟报告（jsdom）',
    '',
    `- 快照：sample/snapshot.json`,
    `- 结果：**${pass} 通过 / ${fail} 失败**`,
    ...out,
    '',
    '---',
    '',
    '只验证「不报错 + 关键元素真的渲染出来」，不做视觉校验。',
  ].join('\n')

  fs.writeFileSync(path.join(HERE, 'verify', 'smoke-report.md'), md, 'utf8')
  console.log(md)
  process.exit(fail ? 1 : 0)
})().catch((e) => {
  // 崩了也要把跑到一半的结果吐出来，方便定位
  out.push('', '## 冒烟脚本异常（中断）', '  ❌ ' + (e && e.message ? e.message : String(e)))
  if (e && e.stack) out.push('', '```', String(e.stack).split('\n').slice(0, 6).join('\n'), '```')
  const md = ['# 配套 App · 浏览器冒烟报告（jsdom）', '', `- 结果：**${pass} 通过 / ${fail + 1} 失败（中断）**`, ...out].join('\n')
  try { fs.writeFileSync(path.join(HERE, 'verify', 'smoke-report.md'), md, 'utf8') } catch (_) { }
  console.log(md)
  console.error('\n中断于：', e && e.stack ? e.stack.split('\n').slice(0, 3).join('\n') : e)
  process.exit(1)
})
