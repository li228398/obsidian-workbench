#!/usr/bin/env node
/**
 * v1_3_overview.cjs —— App 1.3「数据页仓库概况 + 插件使用入口 + 版本」回归（2026-12-31）
 *
 * 覆盖：
 *  1. 数据页顶部新增「仓库概况」：总字数（library.vaultStats）、文档数量、高亮块、插件使用入口；
 *     本月变动（新建文档 / 改动文档 / 新增高亮块 / 活跃天数）与每日柱条按当月自然日生成。
 *  2. 分区顺序：仓库概况 → 区间统计（range）→ KPI → …；移动壳排序 CSS 同步；bento 双栏成对跨度未被破坏。
 *  3. 插件使用入口：点概况卡右上「插件使用」直达 #/plugin-usage，且「接下来」按钮也有入口。
 *  4. 旧快照没带 vaultStats 时显示「—」+ 重新导出引导，不编数字。
 *  5. 版本常量：SW_VER / service-worker 缓存 / 关于页版本标签 / 下载卡均指向 1.3。
 *
 * 用法：node verify/v1_3_overview.cjs（需在 apps/highlight-app 目录下）
 */
'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { JSDOM } = require('jsdom')
const HERE = path.resolve(__dirname, '..')
const out = []
let pass = 0, fail = 0
const ok = (name, cond, extra) => {
  if (cond) { pass++; out.push(`  ✅ ${name}${extra ? '  ' + extra : ''}`) }
  else { fail++; out.push(`  ❌ ${name}${extra ? '  ' + extra : ''}`) }
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

class FakeLS {
  constructor() { this.m = new Map() }
  get length() { return this.m.size }
  key(i) { const a = Array.from(this.m.keys()); return i < a.length ? a[i] : null }
  getItem(k) { return this.m.has(k) ? this.m.get(k) : null }
  setItem(k, v) { this.m.set(k, String(v)) }
  removeItem(k) { this.m.delete(k) }
  clear() { this.m.clear() }
}

async function main() {
  globalThis.localStorage = new FakeLS()
  globalThis.window = globalThis
  const htmlRaw = fs.readFileSync(path.join(HERE, 'highlight-app.html'), 'utf8')
  const inlineHtml = htmlRaw.replace(/<script src="([^"]+)" defer><\/script>/g, (m, src) => {
    return '<script>\n' + fs.readFileSync(path.join(HERE, src), 'utf8').replace(/<\/script/gi, '<\\/script') + '\n</script>'
  }).replace(/<script>\s*if \('serviceWorker' in navigator[\s\S]*?<\/script>/, '')
  const dom = new JSDOM(inlineHtml, { url: 'https://hlb.test/#/data', runScripts: 'dangerously', pretendToBeVisual: true })
  const w = dom.window
  const errs = []
  w.addEventListener('error', (e) => errs.push(e.message || String(e.error || e)))
  w.HTMLElement.prototype.scrollIntoView = function () {}
  w.matchMedia = w.matchMedia || function (q) { return { matches: q.includes('max-width'), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} } }
  w.URL.createObjectURL = () => 'blob:mock'
  w.URL.revokeObjectURL = () => {}
  await wait(300)
  const H = w.__HLB
  const $ = (s) => w.document.querySelector(s)
  const $$ = (s) => Array.from(w.document.querySelectorAll(s))
  ok('应用加载成功', !!H && typeof H.render === 'function')
  if (!H.S.snap) { out.push('  ⚠ 演示快照未加载，跳过 UI 断言'); console.log(out.join('\n')); process.exit(1) }

  // 注入本月可控数据：2 篇本月新建/改动文档 + 1 个本月新增块 + 字数/插件使用概况
  const now = Date.now()
  const dt = new Date(now)
  const daysInMonth = new Date(dt.getFullYear(), dt.getMonth() + 1, 0).getDate()
  const ym = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`
  H.S.snap.library = H.S.snap.library || {}
  H.S.snap.library.totalDocs = 82
  H.S.snap.library.withHighlights = 70
  H.S.snap.library.withoutHighlights = 12
  H.S.snap.library.vaultStats = { totalWords: 123456, wordDocs: 60 }
  H.S.snap.library.pluginUsage = { windowDays: 180, today: ym + '-01', totalSec: 600 * 60, todaySec: 25 * 60, weekSec: 300 * 60, activeDays: 12, eventTotal: 42, topViews: [{ id: 'a' }] }
  H.S.snap.library.docs = H.S.snap.library.docs || []
  H.S.snap.library.docs.push({ path: '本月/新稿.md', name: '新稿.md', ctime: now, mtime: now, blockCount: 1, hasHighlights: true, readState: '未读' })
  H.S.snap.blocks = H.S.snap.blocks || []
  H.S.snap.blocks.push({ id: 'v13-b1', content: '本月新摘录的一段话', filePath: '本月/新稿.md', fileName: '新稿.md', createdAt: now, updatedAt: now, tags: [], theme: '' })
  w.location.hash = '#/data'
  H.render()
  await wait(120)

  ok('数据页顶部出现「仓库概况」卡', !!$('.dt-vault') && $('.dt-vault').textContent.includes('仓库概况'))
  const vt = $('.dt-vault').textContent.replace(/\s+/g, ' ')
  ok('总字数沿用 fmtN 万口径显示 12.3 万并注明计入篇数', vt.includes('总字数') && vt.includes('12.3 万') && vt.includes('60 篇计入'))
  ok('文档数量 / 高亮块来自 library 与快照', vt.includes('文档数量') && vt.includes('82') && vt.includes('70 篇有高亮') && vt.includes('高亮块'))
  ok('插件使用入口卡显示今日停留与累计（小时取整）', !!$('.dt-vault-usage') && vt.includes('25 分') && vt.includes('累计 10 小时'))
  ok('本月变动四项统计齐全', vt.includes('新建文档') && vt.includes('改动文档') && vt.includes('新增高亮块') && vt.includes('活跃天数'))
  const bars = $$('.dt-vm-bar')
  ok(`本月每日柱条数量 = 当月天数（${daysInMonth}）`, bars.length === daysInMonth, `实际 ${bars.length}`)
  const vmNums = $$('.dt-vm-stat b').map((b) => parseInt(b.textContent.replace(/\s+/g, ''), 10) || 0)
  ok('本月新建/改动/新增块计数正确（新建 1 篇、新增块 1 块、活跃 ≥1 天）', vmNums[0] === 1 && vmNums[1] >= 1 && vmNums[2] === 1 && vmNums[3] >= 1, `统计=${vmNums.join('/')}`)
  ok('柱子 tooltip 带拆分口径', $$('.dt-vm-bar.has').some((b) => /改动文档 \d+ 篇 · 新增高亮块 \d+ 块/.test(b.getAttribute('title') || '')))

  // 分区顺序：dt-vault 在 range 前、range 在 kpis 前
  const kids = Array.from($('.dt').children)
  const idxVault = kids.findIndex((x) => x.classList.contains('dt-vault'))
  const idxRange = kids.findIndex((x) => x.classList.contains('dt-range'))
  const idxKpis = kids.findIndex((x) => x.classList.contains('dt-kpis'))
  ok('分区顺序：仓库概况 → 区间统计 → KPI', idxVault >= 0 && idxVault < idxRange && idxRange < idxKpis, `vault=${idxVault} range=${idxRange} kpis=${idxKpis}`)
  ok('区间筛选条有「区间统计」前缀', $('.dt-range .dt-range-lab') && $('.dt-range .dt-range-lab').textContent === '区间统计')

  // 双栏 / bento 成对跨度未被破坏
  const bento = $('.dt-bento')
  ok('bento 保持成对跨度：2×span4 + span7+span5 + 2×span6 + 1×span12',
    bento.querySelectorAll('.dt-span-4').length === 3
    && !!bento.querySelector('.dt-line-card.dt-span-7') && !!bento.querySelector('.dt-heat-card.dt-span-5')
    && bento.querySelectorAll('.dt-span-6').length === 2
    && bento.querySelectorAll('.dt-span-12').length === 1
    && bento.querySelectorAll('.dt-span-7').length === 1 && bento.querySelectorAll('.dt-span-5').length === 1)
  ok('「最近变化 / 最近摘录」双栏仍是两栏', $('.dt-two') && $('.dt-two').children.length === 2)
  const rcss = fs.readFileSync(path.join(HERE, 'redesign.css'), 'utf8')
  ok('移动壳排序同步：仓库概况 2 → 区间 3 → KPI 4 …（不重排丢块）', /html\.mob-shell \.dt > \.dt-vault\{order:2\}/.test(rcss) && /html\.mob-shell \.dt > \.dt-range\{order:3\}/.test(rcss) && /html\.mob-shell \.dt > \.dt-kpis\{order:4\}/.test(rcss) && /html\.mob-shell \.dt > \.dt-bento\{order:5\}/.test(rcss))
  ok('数据页概况样式只用语义令牌且无 !important', /\.dt-vault-tiles\{[^}]*grid-template-columns:repeat\(4/.test(rcss) && !/\.dt-vault[^{]*\{[^}]*!important/.test(rcss))

  // 点击插件使用入口：直达插件使用页
  $('.dt-vault-usage').click()
  await wait(120)
  ok('点仓库概况「插件使用」直达 #/plugin-usage', String(w.location.hash).includes('#/plugin-usage'))
  ok('插件使用页已渲染（含概况或导出引导）', /插件使用/.test(w.document.body.textContent || ''))

  // 旧快照：没有 vaultStats 时如实显示待补齐
  w.location.hash = '#/data'
  delete H.S.snap.library.vaultStats
  delete H.S.snap.library.pluginUsage
  // 换一个对象引用触发缓存失效
  H.S.snap = JSON.parse(JSON.stringify(H.S.snap))
  H.rebuildOrder && H.rebuildOrder()
  H.render()
  await wait(120)
  const vt2 = ($('.dt-vault') ? $('.dt-vault').textContent : '').replace(/\s+/g, ' ')
  ok('旧快照无 vaultStats：总字数显示 — 并给重新导出引导', vt2.includes('—') && vt2.includes('重新导出镜像后补齐'))
  ok('旧快照无 pluginUsage：入口显示未同步而非假 0 分', vt2.includes('未同步'))

  // 空月：本月没有任何改动时收起每日柱图，避免一大片空白占高度
  const old = new Date('2020-01-02T08:00:00').getTime()
  H.S.snap.library.docs.forEach((d) => { d.ctime = old; d.mtime = old })
  if (Array.isArray(H.S.snap.docs)) H.S.snap.docs.forEach((d) => { d.ctime = old; d.mtime = old })
  H.S.snap.blocks.forEach((b) => { b.createdAt = old; b.updatedAt = old })
  H.S.snap = JSON.parse(JSON.stringify(H.S.snap))
  H.rebuildOrder && H.rebuildOrder()
  H.render()
  await wait(120)
  const vt3 = ($('.dt-vault') ? $('.dt-vault').textContent : '').replace(/\s+/g, ' ')
  ok('本月无改动时收起柱图并提示，不铺 31 根空柱', !$('.dt-vm-bars') && !$('.dt-vm-x') && vt3.includes('本月暂无改动记录'))

  // 版本常量
  const appSrc = fs.readFileSync(path.join(HERE, 'src', 'app.js'), 'utf8')
  const swSrc = fs.readFileSync(path.join(HERE, 'service-worker.js'), 'utf8')
  const hubSrc = fs.readFileSync(path.join(HERE, 'src', 'library-hub.js'), 'utf8')
  const gradle = fs.readFileSync(path.join(HERE, 'android-shell', 'app', 'build.gradle'), 'utf8')
  const pagesSrc = fs.readFileSync(path.join(HERE, 'src', 'app-pages.js'), 'utf8')
  ok('SW_VER 与 service-worker 缓存已升到 1.7', /const SW_VER = 'v1\.7'/.test(appSrc) && /hlb-shell-v1\.7/.test(swSrc))
  ok('关于页版本标签与下载卡指向 1.7', hubSrc.includes('me-ver-tag">1.7<') && hubSrc.includes('工作台App-1.7-android.apk') && hubSrc.includes('下载工作台 1.7 安装包'))
  ok('Android versionName 1.7 / versionCode 21', /versionName '1\.7'/.test(gradle) && /versionCode 21/.test(gradle))
  ok('性能：概况统计带快照级缓存 + 频道帖子离屏跳过', (appSrc + pagesSrc).includes('vaultOverviewCache') && /\.ch-posts > \.ch-post\{content-visibility:auto/.test(fs.readFileSync(path.join(HERE, 'styles.css'), 'utf8')))

  ok('全程无未捕获页面 JS 异常', errs.length === 0, errs.join(' | '))
  console.log(out.join('\n'))
  console.log(`\n—— v1_3_overview 结果：**${pass} 通过 / ${fail} 失败**`)
  process.exit(fail ? 1 : 0)
}
main().catch((e) => { console.error(e); process.exit(1) })
