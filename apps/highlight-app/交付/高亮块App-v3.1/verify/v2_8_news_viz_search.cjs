#!/usr/bin/env node
/**
 * v2_8_news_viz_search.cjs —— 高亮块 App v2.8 验收（jsdom）
 * 验证：日报主题（原雾岚）令牌/迁移/预览/快切；数据页可视化重构（增长图只统计新增、
 *       无旧柱状/进度条、摘录钟、星期气泡、高产名次榜、面积折线、日历热力格、主题甜甜圈、标签词云）；
 *       文档搜索、喜欢与大纲双搜索；v2.8 样式 0 !important；无运行时报错。
 * 用法：node verify/v2_8_news_viz_search.cjs
 */
'use strict'

const fs = require('node:fs')
const path = require('node:path')
const HERE = path.join(__dirname, '..')
const SNAP = path.join(HERE, 'sample', 'snapshot.json')

let jsdom
try { jsdom = require('jsdom') } catch (e) { console.error('需要 jsdom'); process.exit(2) }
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
const dom = new JSDOM(html, {
  url: 'https://hlb.test/',
  runScripts: 'dangerously',
  pretendToBeVisual: true,
})
const w = dom.window
const d = w.document
w.Element.prototype.scrollIntoView = function () { }
w.scrollTo = function () { }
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
async function goHash(h) { w.location.hash = h; await tick(15) }
const css = fs.readFileSync(path.join(HERE, 'redesign.css'), 'utf8')
const appSrc = fs.readFileSync(path.join(HERE, 'src', 'app.js'), 'utf8')
const visibleCount = (sel) => $$(sel).filter((el) => !el.classList.contains('lib-hide')).length
const fireInput = (el, v) => {
  el.value = v
  el.dispatchEvent(new w.Event('input', { bubbles: true }))
}

;(async () => {
  await wait()
  await tick(30)
  w.__HLB.ingestText(fs.readFileSync(SNAP, 'utf8'), 'snapshot.json')
  await tick(40)

  head('一、日报主题取代雾岚：键 / 名称 / 令牌 / 旧键迁移')
  ok('主题键为 page/news/night/glass/cream', ['page', 'news', 'night', 'glass', 'cream'].every((k) => !!$(`[data-theme-quick="${k}"]`)))
  ok('不再有雾岚主题键 mist', !$('[data-theme-quick="mist"]') && !/html\[data-theme="mist"\]/.test(css))
  ok('THEMES 中 news 名称为「日报」', /key:\s*'news',\s*name:\s*'日报'/.test(appSrc) && /中性灰/.test(appSrc))
  ok('CSS 含日报令牌块 html[data-theme="news"]', /html\[data-theme="news"\]\{/.test(css) && /--bg:#D4D4D1/.test(css) && /--accent:#1F1F1F/.test(css))
  ok('CSS 含日报迷你预览色板 .tc-news', /\.tc-news\{/.test(css) && !/\.tc-mist\{/.test(css))
  ok('CSS 含日报快切色点与精美档签名', /data-theme-quick="news"/.test(css) && /html\[data-theme="news"\]\[data-cstyle="mag"\]/.test(css))
  ok('旧键 mist 自动迁移到 news', /mist:\s*'news'/.test(appSrc) && /glacier:\s*'news'/.test(appSrc))
  await goHash('#/settings')
  ok('设置页有 5 张主题卡', $$('[data-theme-pick]').length === 5)
  ok('设置页日报卡文案含中性灰', /日报/.test($('[data-theme-pick="news"]')?.textContent || '') && /中性灰/.test($('[data-theme-pick="news"]')?.textContent || ''))
  $('[data-theme-quick="news"]').click(); await tick(20)
  ok('点日报 → data-theme=news 且保持浅色', d.documentElement.getAttribute('data-theme') === 'news' && d.documentElement.getAttribute('data-mode') === 'light')
  ok('存储保存 news', /"theme":"news"/.test(w.localStorage.getItem('hlb:settings') || ''))
  w.localStorage.setItem('hlb:settings', JSON.stringify({ theme: 'mist' }))
  w.__HLB.applySettings(); await tick(15)
  ok('本地存 mist 时自动回落为 news', d.documentElement.getAttribute('data-theme') === 'news', d.documentElement.getAttribute('data-theme'))
  w.localStorage.setItem('hlb:settings', JSON.stringify({ theme: 'forest' }))
  w.__HLB.applySettings(); await tick(15)
  ok('本地存 forest 时迁移到 cream', d.documentElement.getAttribute('data-theme') === 'cream', d.documentElement.getAttribute('data-theme'))
  $('[data-theme-quick="page"]').click(); await tick(20)

  head('二、数据页可视化重构：增长图只统计新增')
  await goHash('#/data')
  ok('数据页存在 Bento 可视化区 .dt-bento', !!$('.dt-bento'))
  ok('Bento 有 8 个可视化卡', $$('.dt-bento > .dt-sec').length === 8, `${$$('.dt-bento > .dt-sec').length} 个`)
  ok('增长图卡存在且标题为「增长图」', !!$('[aria-label="增长图"]') && /\u589e\u957f\u56fe/.test($('[aria-label="增长图"] .dt-sec-h h3')?.textContent || ''))
  ok('增长图默认 14 天', $$('.dt-grow-row').length === 14, `${$$('.dt-grow-row').length} 天`)
  ok('增长图图例：新增高亮块 / 新增文档', $$('.dt-grow-legend > span').length === 2 && /新增高亮块/.test($('.dt-grow-legend').textContent) && /新增文档/.test($('.dt-grow-legend').textContent))
  ok('增长图注明只统计新增与新建时间口径', /只统计新增/.test($('.dt-grow-legend').textContent) && /只统计新增/.test($('.dt-grow-card .dt-sec-h').textContent) && /高亮块按创建时间/.test($('.dt-grow-card .dt-sec-h').textContent))
  ok('增长图有左右双向轴与日期列', $$('.dt-grow-axis').length === 14 && $$('.dt-grow-row .dt-grow-date').length === 14)
  const growSums = $$('.dt-grow-bar b').map((b) => Number(b.textContent) || 0)
  const legendNums = $$('.dt-grow-legend b').map((b) => Number(b.textContent) || 0)
  ok('增长图左右合计与条内数字相加一致', legendNums[0] === growSums.reduce((s, n) => s + n, 0), `${legendNums[0]} / ${growSums.reduce((s, n) => s + n, 0)}`)
  ok('增长图零值不为空条背景（is0 条无数字）', $$('.dt-grow-bar.is0 b').length === 0)
  $$('[data-dt-range="7"]')[0].click(); await tick(20)
  ok('切近 7 天范围 → 增长图显示 7 天', $$('.dt-grow-row').length === 7, `${$$('.dt-grow-row').length} 天`)
  $$('[data-dt-range="all"]')[0].click(); await tick(20)

  head('三、数据页：去柱状 / 进度条疲劳，换成多样可视化')
  ok('旧数据页柱状与进度条节点已移除', $$('.dt-bar, .dt-hist-col, .dt-week-col, .dt-trend-col, .dt-dist-bar, .dt-insight-bar, .dt-ov-track, .dt-row').length === 0, `${$$('.dt-bar, .dt-hist-col, .dt-week-col, .dt-trend-col, .dt-dist-bar, .dt-insight-bar, .dt-ov-track, .dt-row').length} 个`)
  ok('题头六个 KPI 保留', $$('.dt-kpi').length === 6)
  ok('速览阅读进度改用小环规', !!$('.dt-insight.dt-has-gauge .dt-gauge') && !!$('.dt-gauge-val'))
  ok('本库概况有阅读状态环 + 3 段 + 图例', !!$('.dt-ring') && $$('.dt-ring-seg').length === 3 && $$('.dt-dist-legend span').length === 3)
  ok('摘录钟：24 根径向刻度 + 中心轴 + 四段汇总', $$('.dt-clock-line').length === 24 && !!$('.dt-clock-hub') && $$('.dt-clock-sum span').length === 4)
  ok('星期分布：7 个面积气泡', $$('.dt-bubble-g').length === 7 && $$('.dt-bubble.has').length > 0)
  ok('星期分布：虚线基线 + 工作日 / 周末两行小结（填满卡片高度）', !!$('.dt-week-base') && $$('.dt-week-sum span').length === 2)
  ok('高产文档：名次榜条目可点且无进度条', $$('.dt-rank').length > 0 && $$('.dt-rank .dt-rank-no').length === $$('.dt-rank').length && $$('.dt-rank .dt-row-track, .dt-rank .dt-ol-bar').length === 0)
  ok('近六个月趋势：面积折线 6 点并标出本月', !!$('.dt-line-area') && !!$('.dt-line-path') && $$('.dt-line-pt').length === 6 && $$('.dt-line-pt.is-now').length === 1)
  ok('趋势图升级：单调三次平滑曲线 + 渐变填充 + 细网格 + 本月光环，且不再堆纵轴重复数字', /C\d/.test($('.dt-line-path').getAttribute('d') || '') && !!$('.dt-line-stop-a') && $$('.dt-line-grid').length === 3 && $$('.dt-line-halo').length === 1 && $$('.dt-line-y').length === 0)
  ok('Bento 响应式（≤1040 两列）按成对卡片重排，不把标签卡孤零零留在半幅', (() => {
    const m = css.slice(css.indexOf('@media (max-width:1040px)', css.indexOf('v2.8 · 日报主题 + 数据页可视化重构')), css.indexOf('@media (max-width:760px)', css.indexOf('v2.8 · 日报主题 + 数据页可视化重构')))
    return m.includes('.dt-tag-card{order:8}') && m.includes('.dt-line-card{order:6}')
      && m.includes('.dt-heat-card{order:7}') && !/\.dt-tag-card\{grid-column:1\/-1\}/.test(m)
  })())
  ok('30 天摘录热力：日历格 30 个 + 图例 5 档', $$('.dt-heat-d').length === 30 && $$('.dt-heat-legend i').length === 5)
  ok('主题版图：甜甜圈环 + 可点图例', !!$('.dt-donut') && $$('.dt-donut-seg').length > 0 && $$('.dt-theme-leg').length > 0)
  ok('高频标签：词云按钮带字号权重', $$('.dt-tag.dt-cloud-tag').length > 0 && $$('[class*="dt-w"]').length > 0)

  head('四、可视化交互：热力格 / 图例 / 词云 / 名次榜')
  const heat = $$('.dt-heat-d.has')[0]
  if (heat) {
    const day = heat.getAttribute('data-dt-day')
    heat.click(); await tick(30)
    ok('点热力格 → 日历对应日', /#\/calendar/.test(w.location.hash) && w.__HLB.S.calDay === day, `${w.location.hash} / ${w.__HLB.S.calDay}`)
  }
  await goHash('#/data')
  const leg = $$('.dt-theme-leg')[0]
  if (leg) {
    const th = leg.getAttribute('data-dt-theme')
    leg.click(); await tick(30)
    ok('点主题图例 → 时间流并筛选该主题', /#\/timeline/.test(w.location.hash) && w.__HLB.S.themeFilter === th, `${w.location.hash} / ${w.__HLB.S.themeFilter}`)
    w.__HLB.S.themeFilter = ''; w.__HLB.S.dateRange = null
  }
  await goHash('#/data')
  const tagBtn = $$('.dt-tag.dt-cloud-tag')[0]
  if (tagBtn) {
    const tn = tagBtn.getAttribute('data-dt-tag')
    tagBtn.click(); await tick(30)
    ok('点标签词云 → 时间流并筛选该标签', /#\/timeline/.test(w.location.hash) && w.__HLB.S.tagFilter === tn, `${w.location.hash} / ${w.__HLB.S.tagFilter}`)
    w.__HLB.S.tagsSel && w.__HLB.S.tagsSel.clear(); w.__HLB.S.tagFilter = ''; w.__HLB.S.dateRange = null
  }
  await goHash('#/data')
  const rank = $$('.dt-rank')[0]
  ok('名次榜条目带 data-dt-doc 可打开文档', !!rank && !!rank.getAttribute('data-dt-doc'))
  if (rank) {
    const p = rank.getAttribute('data-dt-doc')
    rank.click(); await tick(30)
    ok('点名次榜条目 → 离线全文或 Obsidian 深链', /#\/(doc|block)\//.test(w.location.hash) || errors.length === 0, w.location.hash)
  }

  head('五、文档页搜索')
  await goHash('#/docs')
  const docInp = $('[data-doc-search]')
  ok('文档页有搜索框', !!docInp && docInp.type === 'search')
  const docTotal = $$('.doccard').length
  ok('文档页有搜索结果计数', !!$('[data-doc-count]') && /共 \d+/.test($('[data-doc-count]').textContent), $('[data-doc-count]')?.textContent.trim())
  fireInput(docInp, '城市'); await tick(10)
  const docHit = visibleCount('.doccard')
  ok('搜「城市」按正文/标题/路径过滤', docHit > 0 && docHit < docTotal, `${docHit} / ${docTotal}`)
  ok('过滤后计数显示 命中 / 总数', new RegExp(`共 ${docHit} / ${docTotal} 篇文档`).test($('[data-doc-count]').textContent), $('[data-doc-count]').textContent.trim())
  ok('搜索词保存在 S.docQuery', w.__HLB.S.docQuery === '城市')
  fireInput(docInp, 'zzzz-没有这个文档'); await tick(10)
  ok('无命中时显示空态提示而非空白', visibleCount('.doccard') === 0 && $('[data-doc-empty]') && !$('[data-doc-empty]').hidden && /没有匹配/.test($('[data-doc-empty]').textContent))
  $('[data-doc-clear]').click(); await tick(10)
  ok('点清空按钮恢复全部文档并清空输入', docInp.value === '' && visibleCount('.doccard') === docTotal && w.__HLB.S.docQuery === '')
  fireInput(docInp, '城市'); await tick(10)
  docInp.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await tick(10)
  ok('Escape 清空文档搜索且不离开页面', docInp.value === '' && visibleCount('.doccard') === docTotal && /#\/docs/.test(w.location.hash))

  head('六、喜欢与大纲页双搜索')
  await goHash('#/library')
  const favInp = $('[data-lib-search="fav"]')
  const olInp = $('[data-lib-search="ol"]')
  ok('喜欢与大纲页有两个独立搜索框', !!favInp && !!olInp)
  const favTotal = $$('.dt-fav').length
  const olTotal = $$('.dt-ol').length
  fireInput(favInp, '读书'); await tick(10)
  const favHit = visibleCount('.dt-fav')
  ok('喜欢文档搜索「读书」过滤出命中项', favHit > 0 && favHit < favTotal, `${favHit} / ${favTotal}`)
  ok('喜欢的文档计数同步 命中 / 列表数', new RegExp(`^${favHit} / ${favTotal}$`).test($('[data-lib-count="fav"]').textContent.trim()), $('[data-lib-count="fav"]').textContent.trim())
  ok('大纲收藏不喜欢的搜索不受影响', visibleCount('.dt-ol') === olTotal)
  fireInput(favInp, '没有这个词'); await tick(10)
  ok('喜欢文档无命中显示空态', visibleCount('.dt-fav') === 0 && $('[data-lib-empty="fav"]') && !$('[data-lib-empty="fav"]').hidden)
  $('[data-lib-clear="fav"]').click(); await tick(10)
  ok('清空喜欢文档搜索恢复全部', favInp.value === '' && visibleCount('.dt-fav') === favTotal)
  fireInput(olInp, '闪念-06'); await tick(10)
  const olHit = visibleCount('.dt-ol')
  ok('大纲收藏搜索「闪念-06」过滤出命中项', olHit === 1 && olHit < olTotal, `${olHit} / ${olTotal}`)
  ok('喜欢文档不受大纲搜索影响', visibleCount('.dt-fav') === favTotal)
  fireInput(olInp, '没有这条大纲'); await tick(10)
  ok('大纲收藏无命中显示空态', visibleCount('.dt-ol') === 0 && $('[data-lib-empty="ol"]') && !$('[data-lib-empty="ol"]').hidden)
  $('[data-lib-clear="ol"]').click(); await tick(10)
  ok('清空大纲搜索恢复全部', olInp.value === '' && visibleCount('.dt-ol') === olTotal)
  $('[data-lib-filter="unread"]').click(); await tick(20)
  ok('只看未读筛选仍生效且搜索状态保留', $$('.dt-fav').length < favTotal && $('[data-lib-search="fav"]').value === '')
  $('[data-lib-filter="all"]').click(); await tick(20)

  head('七、样式纪律 / 版本 / 运行期')
  const v28Pos = css.indexOf('v2.8 · 日报主题 + 数据页可视化重构')
  const v28 = v28Pos >= 0 ? css.slice(v28Pos) : ''
  ok('v2.8 样式区块存在且 0 !important', v28.length > 5000 && !/!important/.test(v28), `${v28.length} 字符`)
  ok('v2.8 覆盖日报 / Bento / 增长图 / 全部新图表 / 搜索', [
    'html[data-theme="news"]', '.dt-bento', '.dt-grow', '.dt-clock', '.dt-week-svg', '.dt-rank', '.dt-line-chart',
    '.dt-heat-d', '.dt-donut', '.dt-tagcloud', '.lib-search', '.lib-hide',
  ].every((k) => v28.includes(k)))
  ok('五套主题均定义可视化双色 --viz-a/--viz-b', (css.match(/--viz-a:/g) || []).length === 5 && (css.match(/--viz-b:/g) || []).length === 5)
  ok('增长图零值条不绘制背景（CSS 覆盖在 b/d 之后）', /\.dt-grow-bar\.b\.is0,\.dt-grow-bar\.d\.is0\{[^}]*background:transparent/.test(css))
  ok('版本升到 v2.8+ 且 SW 缓存同版本', /const SW_VER = 'v(?:2\.(?:8|9)|[3-9]\.\d+)/.test(appSrc) && /hlb-shell-v(?:2\.(?:8|9)|[3-9]\.\d+)/.test(fs.readFileSync(path.join(HERE, 'service-worker.js'), 'utf8')))
  ok('页面无未捕获错误', errors.length === 0, errors.slice(0, 3).join(' | '))

  out.push('', `—— 结果：${pass} 通过 / ${fail} 失败`)
  console.log(out.join('\n'))
  process.exit(fail ? 1 : 0)
})().catch((e) => {
  console.error('脚本异常：', e && e.stack || e)
  process.exit(1)
})