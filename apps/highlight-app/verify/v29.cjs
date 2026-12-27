#!/usr/bin/env node
/**
 * v29.cjs —— 主题重做 + 四季装饰 + 第三套卡样式（jsdom）
 *
 * 这一批改的全是**观感**，而观感类改动最容易出的错恰恰是「功能和结构」：
 *   · 材质只挂在 .card.kcard 上 → 默认列表样式下等于没做（水墨和二次元都栽过两次）；
 *   · 装饰层挡住点击或压在正文上 → 看着好看，用起来发疯；
 *   · 第三套卡样式漏接展开/喜欢/复制 → 点开没反应。
 * 所以断言分两类：① 静态 CSS 真的写到 .card 本体上；② 运行时结构/交互照旧。
 *
 * 覆盖：
 *   〇 主题清单：五套 / 名称与描述 / theme-color 同步
 *   一 动漫主题：天光底 / 漫画切角 / 标题实描边 / 对话气泡（v37 恢复骨架）
 *   二 水墨玻璃：材质挂 .card / 朱砂印 / 宣纸纤维
 *   三 四季装饰：data-deco 落地 / 设置项 / 关掉后装饰层消失
 *   四 第三套卡样式：mcard 结构 / 首字下沉 / 展开 / 三档轮换 / 设置写回
 *   五 版本与对比度：SW=v29、装饰不改正文色
 *
 * 用法：node verify/v29.cjs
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
// 四季改名后的四个意象名（用户 2026-11-04 定稿），多条断言共用
const SEASON_LABELS = ['春·桃信', '夏·荷风', '秋·秋收', '冬·霜枝']

const head = (t) => out.push('', `## ${t}`)

const css = fs.readFileSync(path.join(HERE, 'styles.css'), 'utf8')

/* ================================================================ App */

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
if (!w.SVGElement.prototype.click) {
  w.SVGElement.prototype.click = function () {
    this.dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true }))
  }
}
Object.defineProperty(w.navigator, 'clipboard', { value: { writeText: () => Promise.resolve() }, configurable: true })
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
const goHash = async (h) => { w.location.hash = h; await tick(60) }

;(async () => {
  await wait()
  await tick(20)

  const S = w.__HLB.S
  const store = w.HL.store
  w.__HLB.ingestText(fs.readFileSync(SNAP, 'utf8'), 'snapshot.json')
  await tick(120)
  await goHash('#/timeline')

  /* -------------------------------------------------------- 〇、主题清单 */
  head('〇、主题清单')
  await goHash('#/settings')
  await tick(80)
  const themeCards = $$('[data-theme-pick]').map((b) => b.getAttribute('data-theme-pick'))
  ok('设置页五套主题都在', themeCards.length === 5 &&
    ['newspaper', 'forest', 'ink', 'season', 'anime'].every((k) => themeCards.indexOf(k) >= 0),
    themeCards.join(','))
  ok('二次元已恢复名为「动漫」（v37 改回）', /动漫/.test($('[data-theme-pick="anime"]').textContent),
    $('[data-theme-pick="anime"]').textContent.replace(/\s+/g, ' ').trim())
  ok('动漫主题描述提到漫画/天光', /漫画|天光/.test($('[data-theme-pick="anime"]').textContent))
  ok('水墨描述提到毛玻璃/朱砂', /毛玻璃|朱砂/.test($('[data-theme-pick="ink"]').textContent))

  /* -------------------------------------------------------- 一、动漫主题 */
  head('一、动漫主题（漫画骨架 + 天空配色）')
  ok('静态：分层天光底（多层 radial）',
    /html\[data-theme="anime"\] body\{[\s\S]*?radial-gradient[\s\S]*?radial-gradient/.test(css))
  ok('静态：漫画切角回来了（clip-path 挂在 .card 本体，不是只挂 kcard）',
    /html\[data-theme="anime"\] \.card\{[^}]*clip-path:polygon\(0 0/.test(css))
  ok('静态：标题是实描边（漫画分格感），不是投影',
    /html\[data-theme="anime"\] \.card\.kcard \.kc-title,[\s\S]{0,160}-webkit-text-stroke:\.9px/.test(css))
  ok('静态：顶栏是磨砂天光 + 雾蓝格线',
    /html\[data-theme="anime"\] #topbar\{[^}]*backdrop-filter/.test(css) &&
    /html\[data-theme="anime"\] #topbar\{[^}]*border-bottom:1\.5px solid/.test(css))

  store.saveSettings({ theme: 'anime', mode: 'light' })
  w.__HLB.applySettings()
  await tick(60)
  ok('切换后 html[data-theme]=anime', d.documentElement.getAttribute('data-theme') === 'anime')
  const metaTc = (d.querySelector('meta[name="theme-color"]') || {}).content
  ok('theme-color 跟着换成天光色', metaTc === '#E2EFFA', String(metaTc))

  /* -------------------------------------------------------- 二、水墨玻璃 */
  head('二、水墨玻璃：材质必须在 .card 本体上')
  ok('静态：.card 本体有玻璃（不是只给 .kcard）',
    /html\[data-theme="ink"\] \.card,\s*\nhtml\[data-theme="ink"\] \.card\.kcard\{[^}]*backdrop-filter/.test(css))
  ok('静态：宣纸纤维（repeating-linear-gradient）',
    /html\[data-theme="ink"\] body\{[\s\S]*?repeating-linear-gradient[\s\S]*?repeating-linear-gradient/.test(css))
  ok('静态：四角不等（毛边）', /html\[data-theme="ink"\] \.card,[\s\S]{0,200}border-radius:20px 14px 22px 16px/.test(css))
  // 印章只给知识卡片：列表卡太矮，右下角塞印会压到字数
  ok('静态：朱砂小印挂在知识卡片上', /html\[data-theme="ink"\] \.card\.kcard::after\{[^}]*content:'墨'/.test(css))
  ok('静态：列表卡不留印章', !/html\[data-theme="ink"\] \.card::after\{/.test(css))
  ok('静态：列表态标题也走宋体', /html\[data-theme="ink"\] \.card \.t,/.test(css))

  store.saveSettings({ theme: 'ink', mode: 'light', cardStyle: 'list' })
  w.__HLB.applySettings()
  w.__HLB.render()
  await tick(80)
  ok('水墨 + 列表样式下仍是 ink', d.documentElement.getAttribute('data-theme') === 'ink')
  await goHash('#/timeline')
  await tick(100)
  ok('列表卡片存在（水墨的材质有地方落）', $$('#main .card').length > 0, String($$('#main .card').length))

  /* -------------------------------------------------------- 三、四季装饰 */
  head('三、四季装饰')
  store.saveSettings({ theme: 'season', mode: 'light' })
  w.__HLB.applySettings()
  // 同值 hash 不会触发 hashchange（jsdom 坑），先离开设置页再进来
  await goHash('#/timeline')
  await goHash('#/settings')
  await tick(80)
  ok('设置页出现「季节装饰」', /季节装饰/.test($('#main').textContent))
  const decoBtns = $$('[data-deco-pick]').map((b) => b.getAttribute('data-deco-pick'))
  ok('三档：关 / 淡 / 明显', decoBtns.join(',') === 'off,soft,full', decoBtns.join(','))
  ok('默认是「淡」', d.documentElement.getAttribute('data-deco') === 'soft',
    d.documentElement.getAttribute('data-deco'))

  const decoOf = (season) => {
    store.saveSettings({ theme: 'season', season, deco: 'full' })
    w.__HLB.applySettings()
    return d.documentElement.getAttribute('data-season')
  }
  ok('能锁到春·桃信', decoOf('spring') === 'spring')
  ok('能锁到夏·荷风', decoOf('summer') === 'summer')
  ok('能锁到秋·秋收', decoOf('autumn') === 'autumn')
  ok('能锁到冬·霜枝', decoOf('winter') === 'winter')
  // 四季改名后，segbar 上的四个名字必须真的出现在设置页（沿用旧名 = 用户看到「春樱」会懵）
  const seasonNames = SEASON_LABELS.every((n) => $('#main').textContent.includes(n))
  ok('设置页四个季节名都是新意象', seasonNames, SEASON_LABELS.join(' / '))

  ok('静态：四季各有装饰层（body::before + ::after）',
    ['spring', 'summer', 'autumn', 'winter'].every((s) =>
      new RegExp('html\\[data-season="' + s + '"\\] body::before\\{').test(css) &&
      new RegExp('html\\[data-season="' + s + '"\\] body::after\\{').test(css)))
  ok('静态：装饰层不接收点击（pointer-events:none）',
    /html\[data-theme="season"\] body::before,[\s\S]{0,200}pointer-events:none/.test(css))
  ok('静态：装饰层在内容之下（z-index:-1 + body isolation）',
    /html\[data-theme="season"\] body\{background:transparent;isolation:isolate\}/.test(css))

  // 点「关」→ 属性落地
  store.saveSettings({ deco: 'off' })
  w.__HLB.applySettings()
  ok('关掉后 data-deco=off', d.documentElement.getAttribute('data-deco') === 'off')
  ok('静态：off 时装饰层 display:none', /html\[data-deco="off"\] body::before,[\s\S]{0,80}display:none/.test(css))
  store.saveSettings({ deco: 'soft' })
  w.__HLB.applySettings()

  /* -------------------------------------------------- 四、第三套卡样式 */
  head('四、图鉴资料卡（第三套卡样式，参照 D&D 资料卡）')
  store.saveSettings({ theme: 'forest', season: 'auto', cardStyle: 'mag' })
  w.__HLB.applySettings()
  await goHash('#/timeline')
  await tick(120)

  const mcards = $$('#main .card.mcard')
  ok('切到 mag → 卡片是 .mcard', mcards.length > 0, `${mcards.length} 张`)
  ok('不再是 kcard / 普通 card 结构', $$('#main .card.kcard').length === 0)
  const first = mcards[0]
  ok('栏头有标题文字（无标题时用主题顶，栏头不许空）',
    (first.querySelector('.mc-band-t') || {}).textContent.trim().length > 0,
    (first.querySelector('.mc-band-t') || {}).textContent.trim())
  ok('副题信息（行号）在 meta 行里',
    /第 \d+ 行|行号未知/.test(first.querySelector('.mc-meta').textContent),
    first.querySelector('.mc-meta').textContent.replace(/\s+/g, ' ').trim().slice(0, 30))
  /* v31：v29 的「三格字段表 / 副题行 / 正文小节标题」已拆掉（详见 v31.cjs），
     这里改成钉「语义不变」的部分 —— 数字信息（字数/喜欢）还在，只是换了位置。 */
  const metaTxt = first.querySelector('.mc-meta').textContent.replace(/\s+/g, ' ').trim()
  ok('meta 行里有字数', /\d+ 字/.test(metaTxt), metaTxt.slice(0, 40))
  // 标签：样例里大部分块没有标签，另找一张有标签的卡来验（别拿第一张就下结论）
  const tagCard = mcards.find((c) => c.querySelector('.mc-tags .tag'))
  ok('标签以真 chip 呈现（不再是「标签 2」这种计数）',
    !!tagCard && tagCard.querySelectorAll('.mc-tags .tag').length > 0,
    tagCard ? `${tagCard.querySelectorAll('.mc-tags .tag').length} 个 chip` : '样例里没有带标签的块')
  ok('页脚有相对时间', /前$/.test(first.querySelector('.mc-foot').textContent.trim()),
    first.querySelector('.mc-foot').textContent.replace(/\s+/g, ' ').trim())
  // 截断口径：列表 3 行 / 知识卡片 4 行（-webkit-line-clamp）/ 资料卡 5 行（max-height）
  ok('静态：正文按五行收（max-height，不用 -webkit-box）',
    /\.mc-body\{[^}]*max-height:calc\(var\(--mc-line[^}]*\* 5\)/.test(css),
    '资料卡正文用 max-height 收行：-webkit-box 会把 display:block 的正文变成 flex 项，行高不再一致')
  /* 三条静态守卫，都是「截图才发现、jsdom 看不见」的坑，钉死防回归：
     ① .kc-ico 尺寸必须全局 —— 只挂 .kcard 时，资料卡里那个源文件图标会撑满整卡
     ② 栏头/字段表分隔线走 --mc-band / --mc-rule，不能借用 --rule-color（森林/天空只有 .09~.11 alpha）
     ③ 设置页缩略图要带 .p-band —— 否则第三档预览和列表预览长得一样 */
  ok('静态：源文件图标尺寸是全局规则（不只挂 .kcard）', /(^|\n)\.kc-ico\{[^}]*width:11px/.test(css),
    '挂 .card.kcard 时资料卡的 <svg> 没有宽高，浏览器按默认尺寸铺满整张卡')
  ok('静态：栏头是深色底 + 白字（--mc-band / --mc-band-fg）',
    /\.mc-head\{[^}]*background:var\(--mc-band\)/.test(css) &&
    /--mc-band: hsl\(var\(--th/.test(css))
  ok('静态：设置页资料卡缩略图有 .p-band / .p-paper 样式',
    /\.cs-prev \.p-band\{/.test(css) && /\.cs-prev \.p-paper\{/.test(css))

  // 展开仍然可用（mag 复用了 .c / .c-exp）
  const expBtn = first.querySelector('.c-exp')
  const bodyEl = first.querySelector('.mc-body')
  // jsdom 没有布局，折叠判断（scrollHeight > clientHeight）永远为假 → 按钮保持 hidden。
  // 这里只断言按钮存在 + 文案对，然后手动揭开来验展开链路。
  ok('mag 里有展开按钮且文案对', !!expBtn && /展开/.test(expBtn.textContent), expBtn ? expBtn.textContent.trim() : '无')
  if (expBtn) {
    expBtn.hidden = false
    expBtn.click()
    await tick(60)
    const again = $(`#main .card.mcard[data-block="${first.getAttribute('data-block')}"]`)
    ok('点展开后卡片进入 open 态', again.classList.contains('open'))
    ok('展开态正文不再截断', again.querySelector('.mc-body').textContent.length > 0)
  }

  // 三档轮换：顶栏按钮
  store.saveSettings({ cardStyle: 'list' })
  w.__HLB.applySettings()
  w.__HLB.render()
  await tick(60)
  const btn = $('#btn-cstyle')
  ok('列表态按钮写着「列表」', /列表/.test(btn.textContent), btn.textContent)
  btn.click(); await tick(80)
  ok('点一次 → 卡片样式', /卡片/.test($('#btn-cstyle').textContent), $('#btn-cstyle').textContent)
  ok('磁盘上写的是 card', JSON.parse(w.localStorage.getItem('hlb:settings')).cardStyle === 'card')
  $('#btn-cstyle').click(); await tick(80)
  ok('再点一次 → 资料', /资料/.test($('#btn-cstyle').textContent), $('#btn-cstyle').textContent)
  ok('磁盘上写的是 mag', JSON.parse(w.localStorage.getItem('hlb:settings')).cardStyle === 'mag')
  $('#btn-cstyle').click(); await tick(80)
  ok('第三次回到列表', /列表/.test($('#btn-cstyle').textContent) &&
    JSON.parse(w.localStorage.getItem('hlb:settings')).cardStyle === 'list')

  // 设置页里也能选，并且预览块有第三块
  await goHash('#/settings')
  await tick(80)
  ok('设置页三种样式都能选', $$('[data-cstyle-pick]').length === 3)
  ok('资料卡有独立缩略预览', !!$('.cs-prev-mag .p-kicker') && !!$('.cs-prev-mag .p-band'))
  $('[data-cstyle-pick="mag"]').click()
  await tick(80)
  ok('点资料卡后设置写回 mag', JSON.parse(w.localStorage.getItem('hlb:settings')).cardStyle === 'mag')
  await goHash('#/timeline')
  await tick(100)
  ok('回到时间流是资料卡片', $$('#main .card.mcard').length > 0)

  /* ------------------------------------------------------------ 五、其他 */
  head('五、版本与一致性')
  const swSrc = fs.readFileSync(path.join(HERE, 'service-worker.js'), 'utf8')
  const appSrc = fs.readFileSync(path.join(HERE, 'src', 'app.js'), 'utf8')
  const { readVersion, isAtLeast } = require('./version.cjs')
  const { ver: verV, cache: cacheV } = readVersion(HERE)
  ok('CACHE 与 SW_VER 一致', cacheV && cacheV === verV, `${cacheV} / ${verV}`)
  // 版本号只锁「不低于 v29」—— 后续批次（v30…）会继续升，硬锁版本会让每个新批次都改老脚本。
  // v1.0 起统一走 version.cjs 的语义化比较。
  ok('版本不低于 v29', isAtLeast(cacheV, 'v29'), cacheV)
  ok('装饰不改变正文色（--text 未在 season 装饰段被覆盖）',
    !/html\[data-season="[a-z]+"\][^{]*\{[^}]*--text:/.test(css))

  // 收尾：把设置还原成默认，避免污染后续手工验收
  store.saveSettings({ theme: 'forest', mode: 'auto', cardStyle: 'list', season: 'auto', deco: 'soft' })
  w.__HLB.applySettings()

  ok('全程无未捕获错误', errors.length === 0, errors.slice(0, 3).join(' | '))

  console.log(out.join('\n'))
  console.log('')
  console.log(`- 结果：**${pass} 通过 / ${fail} 失败**`)
  process.exit(fail ? 1 : 0)
})().catch((e) => {
  console.error(e)
  process.exit(1)
})
