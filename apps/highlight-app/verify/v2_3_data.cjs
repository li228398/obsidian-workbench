#!/usr/bin/env node
/**
 * v2_3_data.cjs —— 高亮块 App v2.3 数据页与镜像 library 验收（jsdom）
 * 验证：本库概况 / 阅读整理矩阵（已读有块、无块、在读）/ 最近变化 / 最近摘录 /
 *       喜欢文档与大纲收藏 / 备份导出 / 旧快照降级 / 无运行时报错
 * 用法：node verify/v2_3_data.cjs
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
const anchorClicks = []
w.HTMLAnchorElement.prototype.click = function () {
  anchorClicks.push({ href: this.getAttribute('href') || '', download: this.getAttribute('download') || '' })
}
if (!w.URL.createObjectURL) w.URL.createObjectURL = () => 'blob:stub'
w.URL.createObjectURL = () => 'blob:stub'
if (!w.URL.revokeObjectURL) w.URL.revokeObjectURL = () => { }
w.URL.revokeObjectURL = () => { }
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
async function goHash(h) { w.location.hash = h; await tick(20) }

const rawSnapText = fs.readFileSync(SNAP, 'utf8')
const baseSnap = JSON.parse(rawSnapText)

function enrichedSnap() {
  const snap = JSON.parse(rawSnapText)
  snap.vaultName = 'TestVault'
  const mk = (path, mtime, has, readState) => ({
    path, name: path, ctime: mtime - 10, mtime,
    blockCount: has ? 2 : 0, hasHighlights: has, readState,
  })
  const docs = [
    mk('a.md', 100, true, '已读'),
    mk('b.md', 200, true, '已读'),
    mk('c.md', 300, false, '已读'),
    mk('d.md', 400, true, '在读'),
    mk('e.md', 500, false, '在读'),
    mk('f.md', 600, true, '未读'),
    mk('g.md', 700, false, '未读'),
    mk('h.md', 800, false, '未读'),
  ]
  snap.library = {
    totalDocs: 8,
    withHighlights: 4,
    withoutHighlights: 4,
    readTotal: 3,
    readWithHighlights: 2,
    readNoHighlights: 1,
    reading: 2,
    unreadWithHighlights: 1,
    unreadNoHighlights: 2,
    docs,
    favoriteDocs: [
      {
        path: 'a.md', name: 'a.md', mtime: 100, blockCount: 2, hasHighlights: true,
        readState: '已读', source: 'both', excerpt: '这是一篇被原生书签和收藏高亮同时选中的文章摘要。',
      },
      {
        path: 'h.md', name: 'h.md', mtime: 800, blockCount: 0, hasHighlights: false,
        readState: '未读', source: 'bookmark', excerpt: '原生书签里的另一篇文档。',
      },
    ],
    outlineBookmarks: [
      {
        id: 'b1', filePath: 'notes/attention.md', fileName: 'attention',
        title: '注意力机制', displayName: 'Attention', groupPath: ['论文', '待读'],
        level: 2, readState: 'reading', progress: 60, note: '重读多头部分', status: 'ok', updatedAt: 10,
      },
      {
        id: 'b2', filePath: 'a.md', fileName: 'a', title: '总结', groupPath: ['论文'],
        level: 1, readState: 'done', progress: 100, status: 'ok', updatedAt: 20,
      },
    ],
    outlineBackup: { enabled: true, path: '大纲收藏备份.md', exists: true },
  }
  return snap
}

;(async () => {
  await wait()
  await tick(30)
  w.__HLB.ingestText(rawSnapText, 'snapshot.json')
  await tick(40)

  const jumpCalls = []
  w.HL.jump.open = (url, onHint) => { jumpCalls.push(url) }

  head('一、带 library 的新快照：本库概况与阅读整理矩阵')
  w.__HLB.ingestText(JSON.stringify(enrichedSnap()), 'snapshot-library.json')
  await tick(40)
  await goHash('#/data')
  ok('数据页根节点 .dt 存在', !!$('.dt'))
  ok('仍有 6 张 KPI 卡', $$('.dt-kpi').length === 6, `${$$('.dt-kpi').length} 张`)
  ok('KPI 第二张改为「摘录文章」', /摘录文章/.test($$('.dt-kpi')[1].textContent), $$('.dt-kpi')[1].textContent.trim())
  ok('本库概况区块存在', !!$('.dt-overview'))
  const ovText = $('.dt-overview').textContent
  ok('全库文档 8 渲染', /全库文档\s*8/.test(ovText), ovText.slice(0, 80))
  ok('有高亮块 4 / 无高亮块 4 渲染', /有高亮块\s*4/.test(ovText) && /无高亮块\s*4/.test(ovText))
  ok('已读 3 / 已读率 38% 渲染', /已读率 38%/.test(ovText) && /已读\s*3/.test(ovText), ovText.match(/已读率[^·]*/)?.[0] || '')
  ok('矩阵有表头 + 3 行', $$('.dt-mx-row').length === 4, `${$$('.dt-mx-row').length} 行`)
  const rowHas = $$('.dt-mx-row')[1].querySelectorAll('b')
  const rowNo = $$('.dt-mx-row')[2].querySelectorAll('b')
  const rowSum = $$('.dt-mx-row')[3].querySelectorAll('b')
  ok('有高亮块行：已读 2 / 未读 1 / 合计 4', [...rowHas].map((x) => x.textContent).join(',') === '2,1,4', [...rowHas].map((x) => x.textContent).join(','))
  ok('无高亮块行：已读 1 / 未读 2 / 合计 4', [...rowNo].map((x) => x.textContent).join(',') === '1,2,4', [...rowNo].map((x) => x.textContent).join(','))
  ok('合计行：已读 3 / 未读 3 / 合计 8', [...rowSum].map((x) => x.textContent).join(',') === '3,3,8', [...rowSum].map((x) => x.textContent).join(','))
  ok('在读 2 单独标注、不计入已读率', /在读 2 篇/.test($('.dt-ov-note').textContent) && /不计入已读率/.test($('.dt-ov-note').textContent))

  head('二、最近变化 / 最近摘录')
  ok('最近变化最多 6 条', $$('.dt-change').length === 6, `${$$('.dt-change').length} 条`)
  const firstChange = $('.dt-change')
  ok('最近变化按 mtime 倒序（h.md 最新）', firstChange && firstChange.getAttribute('data-dt-doc') === 'h.md', firstChange && firstChange.getAttribute('data-dt-doc'))
  ok('最近变化行带阅读状态与块数', /无高亮/.test(firstChange.textContent) && /未读/.test(firstChange.textContent), firstChange.textContent.replace(/\s+/g, ' ').trim())
  ok('最近摘录区块存在且有文章', $$('.dt-art').length > 0, `${$$('.dt-art').length} 篇`)
  const rangeNote = $('.dt-range-note').textContent
  ok('范围条标明文章数', /篇文章/.test(rangeNote), rangeNote.trim())
  const firstArt = $('.dt-art')
  ok('摘录文章带路径与新增块数', !!firstArt.getAttribute('data-dt-art') && / \+\d+ 块/.test(firstArt.textContent), firstArt.textContent.replace(/\s+/g, ' ').trim())

  head('二·补、v2.4 数据页统计充实（分布 / 时段 / 星期 / 高产 / 趋势）')
  ok('数据页不再混入喜欢与大纲区块（已拆到独立页）', !$('.dt-prefs') && $$('.dt-fav').length === 0 && $$('.dt-ol').length === 0)
  ok('阅读状态分布环与图例存在', !!$('.dt-ring') && $$('.dt-ring-seg').length === 3 && $$('.dt-dist-legend span').length >= 3, ($('.dt-dist-legend')?.textContent || '').replace(/\s+/g, ' ').trim())
  ok('阅读分布显示 已读 3 / 在读 2 / 未读 3', /已读 3/.test($('.dt-dist-legend').textContent) && /在读 2/.test($('.dt-dist-legend').textContent) && /未读 3/.test($('.dt-dist-legend').textContent))
  ok('摘录钟 24 根径向刻度', $$('.dt-clock-line').length === 24, `${$$('.dt-clock-line').length} 根`)
  ok('星期分布 7 个气泡', $$('.dt-bubble-g').length === 7, `${$$('.dt-bubble-g').length} 个`)
  ok('近六个月趋势 6 个折线点且标出本月', $$('.dt-line-pt').length === 6 && $$('.dt-line-pt.is-now').length === 1)
  ok('高产文档区有可点名次条目', $$('[aria-label="高产文档"] .dt-rank').length > 0, `${$$('[aria-label="高产文档"] .dt-rank').length} 篇`)

  head('三、喜欢与大纲独立页（原生书签 + 收藏高亮 + 大纲投影）')
  await goHash('#/library')
  ok('独立页根节点 .lib-page 存在', !!$('.lib-page'))
  ok('独立页存在喜欢与大纲区块', !!$('.lib-page .dt-prefs'))
  ok('喜欢文档 2 条', $$('.dt-fav').length === 2, `${$$('.dt-fav').length} 条`)
  const favText = $('.lib-page .dt-prefs').textContent
  ok('来源标记同时覆盖 原生书签 / 书签 + 收藏', /原生书签/.test(favText) && /书签 \+ 收藏/.test(favText))
  ok('喜欢文档带摘要与最近修改', /同时选中的文章摘要/.test(favText) && /最近修改/.test(favText))
  ok('大纲收藏 2 条', $$('.dt-ol').length === 2, `${$$('.dt-ol').length} 条`)
  ok('大纲收藏显示分组路径与进度', /论文 \/ 待读/.test(favText) && /60%/.test(favText))
  ok('大纲收藏显示已读大纲计数', /1\s*已读大纲/.test(favText.replace(/\s+/g, ' ')), ($('.dt-prefs-chips')?.textContent || '').replace(/\s+/g, ' ').trim())
  ok('统计卡显示 md 备份状态与导出备份按钮', /md 备份/.test((($('.dt-prefs-chips') || {}).textContent || '')) && !!$('[data-dt-backup]'), ($('.dt-prefs-chips') || {}).textContent || '')
  $('[data-lb-backup-help]').click(); await tick(20)
  const bkDrText = ($('#drawer') || {}).textContent || ''
  ok('点 i 打开备份说明抽屉且含 Obsidian JSON 回导路径', $('#drawer') && !$('#drawer').hidden && /从 JSON 备份回导/.test(bkDrText) && /当前备份状态/.test(bkDrText))
  w.__HLB.closeDrawer(); await tick(10)
  ok('独立页有「只看未读」筛选', $$('[data-lib-filter]').length === 2)
  $('[data-lib-filter="unread"]').click(); await tick(20)
  ok('只看未读：喜欢文档剩 1 条、大纲收藏剩 1 条', $$('.dt-fav').length === 1 && $$('.dt-ol').length === 1, `${$$('.dt-fav').length} / ${$$('.dt-ol').length}`)
  $('[data-lib-filter="all"]').click(); await tick(20)
  ok('切回全部恢复 2 / 2', $$('.dt-fav').length === 2 && $$('.dt-ol').length === 2)
  const ol = $$('.dt-ol')[0]
  jumpCalls.length = 0
  ol.click(); await tick(15)
  ok('点大纲条目走 Obsidian 深链', jumpCalls.length === 1 && /obsidian:\/\/open\?vault=TestVault&file=notes%2Fattention/.test(jumpCalls[0]), jumpCalls[0] || '')
  jumpCalls.length = 0
  $$('.dt-fav')[1].click(); await tick(15)
  ok('点喜欢文档（无离线全文）→ Obsidian 深链', jumpCalls.length === 1 && /file=h/.test(jumpCalls[0]), jumpCalls[0] || '')
  anchorClicks.length = 0
  $('[data-dt-backup]').click(); await tick(20)
  ok('导出喜欢与大纲备份触发下载', anchorClicks.some((c) => /^工作台-文档与大纲备份-\d{8}\.json$/.test(c.download)), JSON.stringify(anchorClicks[anchorClicks.length - 1] || {}))
  await goHash('#/data')
  jumpCalls.length = 0
  $$('.dt-change')[0].click(); await tick(15)
  ok('最近变化点开不在离线全文的文档 → Obsidian 深链', jumpCalls.length === 1 && /file=h/.test(jumpCalls[0]), jumpCalls[0] || '')

  head('四、旧快照（无 library）降级不崩')
  const legacySnap = JSON.parse(rawSnapText)
  delete legacySnap.library
  w.__HLB.ingestText(JSON.stringify(legacySnap), 'snapshot.json')
  await tick(40)
  await goHash('#/data')
  ok('旧快照仍显示本库概况壳与提示', !!$('.dt-overview') && /旧版快照未含全库文档/.test($('.dt-overview').textContent))
  ok('旧快照全库数字用 files 兜底', /全库文档/.test($('.dt-ov-grid').textContent) && /仅含/.test($('.dt-ov-grid').textContent))
  ok('旧快照最近变化回退到 files', $$('.dt-change').length > 0, `${$$('.dt-change').length} 条`)
  ok('旧快照阅读分布给出空态提示而非假占比', /重新导出镜像后/.test($('.dt-dist')?.closest('.dt-sec')?.textContent || $('.dt').textContent))
  await goHash('#/library')
  ok('旧快照喜欢/大纲显示空态提示而非假数据', /还没有喜欢的文档/.test($('.dt-prefs').textContent) && $$('.dt-fav').length === 0)
  ok('旧快照独立页仍可打开且无报错', !!$('.lib-page') && errors.length === 0)

  head('五、样式与运行期')
  const css = fs.readFileSync(path.join(HERE, 'redesign.css'), 'utf8')
  ok('样式含本库概况 / 矩阵 / 最近变化 / 喜欢大纲 / 独立页 / 新统计段 / 移动端适配', ['.dt-overview', '.dt-matrix', '.dt-change', '.dt-prefs-cols', '.lib-page', '.dt-dist', '.dt-hist', '.dt-trend', '@media (max-width:760px)', '@media (max-width:720px)'].every((k) => css.includes(k)))
  ok('数据页与独立页新增样式无 !important', !/\.(dt-(overview|matrix|change|prefs|fav|ol|dist|hist|week|trend)|lib-[a-z-]+)[^{]*\{[^}]*!important/s.test(css))
  ok('页面无未捕获错误', errors.length === 0, errors.slice(0, 3).join(' | '))
  ok('样本基础数据未被改动（blocks 仍为 333）', baseSnap.blocks.length === 333)

  out.push('', `—— 结果：${pass} 通过 / ${fail} 失败`)
  console.log(out.join('\n'))
  process.exit(fail ? 1 : 0)
})().catch((e) => {
  console.error('脚本异常：', e && e.stack || e)
  process.exit(1)
})