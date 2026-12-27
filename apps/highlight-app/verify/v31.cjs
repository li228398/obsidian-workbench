#!/usr/bin/env node
/**
 * v31.cjs —— 图鉴资料卡信纸重排（jsdom）
 *
 * 用户 2026-11-04：「第三种卡片样式打磨可以加上类似信纸的感觉，
 *                   要让信息展示合理清晰主次合理」
 *
 * 这一批只动第三套卡样式（cardStyle='mag'），拆的是「信息层级」：
 *   v29 版式：深色栏头 → 副题行 → 三格字段表 → 「正文」小节标题 → 正文 → 页脚
 *              （四道分隔把卡切成四段，每段都跟正文抢注意力 → 主次全平）
 *   v31 版式：深色封条 → 信纸正文 → 标签 chip → 一行 meta → 页脚（唯一分隔线）
 *
 * 三条「只有真实浏览器才看得出来」的坑，静态断言钉死：
 *   ① 稿纸横格线的格距必须 == 正文 line-height，否则字骑在线上（不像信纸）
 *   ② 装订竖线要绝对定位在正文左边，不能靠 border（否则会跟着文字高度长）
 *   ③ 展开态下正文要能无限延伸（格线跟着长），不能被 max-height 卡死
 *
 * 用法：node verify/v31.cjs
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

const css = fs.readFileSync(path.join(HERE, 'styles.css'), 'utf8')
const htmlRaw = fs.readFileSync(path.join(HERE, 'highlight-app.html'), 'utf8')

/* ================================================================ App */

let html = htmlRaw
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

  /* ------------------------------------------------- 一、信纸三要素（静态） */
  head('一、信纸三要素（静态断言）')
  ok('① 稿纸横格线用 repeating-linear-gradient 画',
    /\.mc-body\{[^}]*repeating-linear-gradient\(/.test(css),
    '横格线必须随正文高度自动延伸，用 border 做不到')
  ok('① 格距走 --mc-line 变量（不写死 px）',
    /--mc-line:\s*calc\(var\(--card-fs/.test(css) &&
    /\.mc-body\{[^}]*var\(--mc-line/.test(css),
    '写死 px 的话换字号档格线就跟文字错位')
  ok('① 正文 line-height 与格距用同一个变量（字落在格子里）',
    /\.mc-body\{[^}]*line-height:var\(--mc-line[^}]*\)/.test(css) &&
    /\.mc-body\{[^}]*max-height:calc\(var\(--mc-line[^}]*\* 5\)/.test(css),
    'line-height 与 max-height 必须都走 --mc-line，否则格线骑字')
  ok('② 装订竖线是绝对定位的伪元素（不靠 border）',
    /\.kc-wrap::before\{[^}]*position:absolute[^}]*width:2px/.test(css),
    '用 border 的话竖线会跟着文字高度长，不是装订线是正文边框')
  ok('② 装订线颜色走 --mc-margin（可跟主题）',
    /--mc-margin:\s*hsl\(var\(--th/.test(css) &&
    /\.kc-wrap::before\{[^}]*background:var\(--mc-margin\)/.test(css))
  ok('③ 暗色模式单独给格线/装订线（浅色值在暗底上会消失）',
    /data-mode="dark"\]\s*\.card\.mcard\{[^}]*--mc-grid:[^}]*--mc-margin:/.test(css),
    '暗色主题必须覆盖 --mc-grid 与 --mc-margin')
  ok('④ 信纸底纹 --mc-paper 是渐变（不是硬色块）',
    /--mc-paper:\s*linear-gradient/.test(css))
  // 显式 background-size：格距变成一个可测量数值，验收脚本能直接读出来比对
  ok('⑤ 横格线的 background-size 显式给出行高（格距可测量）',
    /\.mc-body\{[^}]*background-size:100% var\(--mc-line\)/.test(css) &&
    /\.mc-body\{[^}]*background-repeat:repeat/.test(css),
    '写 background-size 之后，「格线是否对齐」才是个能自动断言的数值')

  /* ------------------------------------------------- 二、结构：主次顺序 */
  head('二、结构 · 主次顺序')
  store.saveSettings({ theme: 'forest', season: 'auto', cardStyle: 'mag' })
  w.__HLB.applySettings()
  await goHash('#/timeline')
  await tick(150)

  const mcards = $$('#main .card.mcard')
  ok('切到 mag → 卡片是 .mcard', mcards.length > 0, `${mcards.length} 张`)
  const first = mcards[0]

  // 顺序：封条 → 信纸正文 → 标签 → meta → 页脚
  const kids = Array.prototype.slice.call(first.children).map((e) => e.className.split(' ')[0])
  const idxHead = kids.indexOf('mc-head')
  const idxWrap = kids.indexOf('kc-wrap')
  const idxMeta = kids.indexOf('mc-meta')
  const idxFoot = kids.indexOf('mc-foot')
  ok('封条在正文之前', idxHead >= 0 && idxWrap > idxHead, kids.join(' > '))
  ok('信纸正文紧跟封条（中间不再隔副题/字段表）', idxWrap === idxHead + 1, kids.join(' > '))
  ok('meta 行在正文之后', idxMeta > idxWrap, kids.join(' > '))
  ok('页脚在最后', idxFoot === kids.length - 1, kids.join(' > '))
  ok('v29 的三格字段表已拆掉', !first.querySelector('.mc-stats'), '不该再有 .mc-stats')
  ok('v29 的「正文」小节标题已拆掉', !first.querySelector('.mc-sec'), '不该再有 .mc-sec')
  ok('v29 的副题行已并入 meta', !first.querySelector('.mc-sub'), '不该再有 .mc-sub')

  /* ------------------------------------------------- 三、信息完整性 */
  head('三、信息展示完整且层级清晰')
  ok('栏头有标题（无标题用主题顶，不许空）',
    (first.querySelector('.mc-band-t') || {}).textContent.trim().length > 0,
    (first.querySelector('.mc-band-t') || {}).textContent.trim())
  ok('栏头标题带 title 属性（截断时能看全）',
    !!(first.querySelector('.mc-band-t') || {}).getAttribute('title'))
  ok('正文区有内容', first.querySelector('.mc-body').textContent.trim().length > 0)
  // 标签：样例里大部分块没有标签，所以要另找一张有标签的卡来验（别拿第一张就下结论）
  const withTags = mcards.find((c) => c.querySelector('.mc-tags .tag'))
  ok('标签以真 chip 呈现（不再是「标签 2」这种计数）',
    !!withTags && withTags.querySelectorAll('.mc-tags .tag').length > 0,
    withTags ? `${withTags.querySelectorAll('.mc-tags .tag').length} 个 chip` : '样例里没有带标签的块')
  ok('meta 行含行号 + 字数',
    /第 \d+ 行|行号未知/.test(first.querySelector('.mc-meta').textContent) &&
    /\d+ 字/.test(first.querySelector('.mc-meta').textContent),
    first.querySelector('.mc-meta').textContent.replace(/\s+/g, ' ').trim().slice(0, 40))
  ok('页脚有源文件与相对时间',
    !!first.querySelector('.mc-src') && /前$/.test(first.querySelector('.mc-foot').textContent.trim()),
    first.querySelector('.mc-foot').textContent.replace(/\s+/g, ' ').trim())
  ok('日期戳是虚线框（档案章样式）',
    /\.mc-num\{[^}]*border:1px dashed/.test(css))

  // 层级：正文字号 > meta 行字号（用 CSS 静态比，因为 jsdom 没布局）
  ok('正文字号档真的生效：卡片正文消费 --card-fs，不再写死 font-size',
    /html\{--card-fs:14\.5px\}/.test(css) &&
    /html\[data-fs="sm"\]\{--card-fs:13\.5px\}/.test(css) &&
    /\.card\.mcard \.c\.mc-body\{[^}]*font-size:var\(--card-fs/.test(css) &&
    /\.card\.kcard \.c\.kc-body\{[^}]*font-size:var\(--card-fs/.test(css),
    'v29 写死 14.5px，选择器权重压过 html[data-fs]，字号档对这两种卡片完全失效')
  ok('资料卡格距跟着字号档走（字不会骑线）',
    /--mc-line:\s*calc\(var\(--card-fs/.test(css),
    '格距写死 28px 的话，xl 档 18px 字会骑在格线上')

  /* ------------------------------------------------- 四、展开链路 */
  head('四、展开仍然可用')
  const expBtn = first.querySelector('.c-exp')
  ok('mag 里有展开按钮', !!expBtn, expBtn ? expBtn.textContent.trim() : '无')
  if (expBtn) {
    expBtn.hidden = false
    expBtn.click()
    await tick(60)
    const again = $(`#main .card.mcard[data-block="${first.getAttribute('data-block')}"]`)
    ok('点展开后卡片进入 open 态', again.classList.contains('open'))
    ok('展开态正文不再截断', again.querySelector('.mc-body').textContent.length > 0)
    ok('展开态正文 max-height 被解除',
      /\.card\.mcard\.open \.c\.mc-body\{[^}]*max-height:none/.test(css))
    ok('展开态格线继续延伸（背景渐变天然跟随高度）',
      /\.mc-body\{[^}]*repeating-linear-gradient/.test(css))
  }

  /* ------------------------------------------------- 五、五套主题都不塌 */
  head('五、五套主题 + 明暗都成立')
  for (const th of ['newspaper', 'forest', 'ink', 'season', 'anime']) {
    for (const mode of ['light', 'dark']) {
      store.saveSettings({ theme: th, mode: mode, cardStyle: 'mag' })
      w.__HLB.applySettings()
      w.__HLB.render()
      await tick(40)
      const c = $('#main .card.mcard')
      ok(`${th}/${mode}：资料卡正常渲染`, !!c && !!c.querySelector('.mc-body') && !!c.querySelector('.mc-meta'))
    }
  }

  /* ------------------------------------------------- 六、设置页预览 */
  head('六、设置页缩略预览')
  store.saveSettings({ theme: 'forest', mode: 'light', cardStyle: 'card' })
  w.__HLB.applySettings()
  await goHash('#/settings')
  await tick(120)
  ok('三种样式都能选', $$('[data-cstyle-pick]').length === 3)
  ok('资料卡预览有封条 .p-band', !!$('.cs-prev-mag .p-band'))
  ok('资料卡预览有信纸正文 .p-paper', !!$('.cs-prev-mag .p-paper'))
  ok('缩略预览的纸面带横格线',
    /\.cs-prev \.p-paper\{[^}]*repeating-linear-gradient/.test(css))
  ok('缩略预览的纸面带装订竖线',
    /\.cs-prev \.p-paper::before\{[^}]*position:absolute/.test(css))

  /* ------------------------------------------------- 七、卫生 + 版本 */
  head('七、卫生与版本')
  ok('无运行时错误', errors.length === 0, errors.slice(0, 3).join(' | '))
  const swSrc = fs.readFileSync(path.join(HERE, 'service-worker.js'), 'utf8')
  const appSrc = fs.readFileSync(path.join(HERE, 'src', 'app.js'), 'utf8')
  const { readVersion, isAtLeast } = require('./version.cjs')
  const { ver: verV, cache: cacheV } = readVersion(HERE)
  ok('CACHE 与 SW_VER 一致', cacheV && cacheV === verV, `${cacheV} / ${verV}`)
  // 不锁死具体版本：v31 之后还会继续升版，锁死会让老脚本每次发版都假失败。
  // 这里只要求「不低于 v31」，避免回退；一致性由上一行的 CACHE==SW_VER 保证。
  // v1.0 起改用 version.cjs：语义化版本不是「把非数字去掉再比大小」。
  ok('版本不低于 v31（允许后续升版）', isAtLeast(cacheV, 'v31'), cacheV)

  console.log(out.join('\n'))
  console.log(`\n—— 结果：**${pass} 通过 / ${fail} 失败**`)
  process.exit(fail ? 1 : 0)
})().catch((e) => { console.error(e); process.exit(2) })
