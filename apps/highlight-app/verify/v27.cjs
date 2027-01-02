#!/usr/bin/env node
/**
 * v27.cjs —— 导航四分组 + 每日回顾 + 无障碍（jsdom）
 *
 * 这一批的三件事都有一个共同毛病：**看起来对，用起来不对**。
 *   · 导航分组：只要数据源不统一，就会出现「抽屉里有、侧栏没有」；
 *   · 每日回顾：同一天刷新一次就换一批，等于随机推荐，攒不出「今天看完了」；
 *   · 无障碍：高对比开了但 --dim 没抬起来，等于开了个寂寞。
 * 所以断言全部落在**行为**上：稳定、可重复、属性真的落地。
 *
 * 覆盖：
 *   〇 review.js 纯函数：本地日 key / 同种子稳定 / 避开最近 7 天 / 避开 14 天历史 / 逐级放宽 / 连续天数
 *   一、导航：四组 / 17 入口 / 抽屉分组 / ⋯ 小点 / 设置按 hash 判定
 *   二、回顾视图：3 张 / 同一天稳定 / 标记 / 换一批 / 写进写作区
 *   三、无障碍：data-a11y 属性 / 高对比把两级灰提到正文色 / focus-visible / SW 版本号一致
 *
 * 用法：node verify/v27.cjs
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

const DAY = 86400000

/* ============================================ 〇、review.js 纯函数 */

function mkReview() {
  const win = {}
  const fn = new Function('window', fs.readFileSync(path.join(HERE, 'src', 'review.js'), 'utf8'))
  fn(win)
  return win.HL.review
}

head('〇、选卡算法（纯函数）')
{
  const R = mkReview()
  const NOW = new Date(2026, 10, 4, 9, 0, 0).getTime()   // 2026-11-04 09:00 本地

  // 本地日 key：东八区 00:30 必须还是当天，不能用 toISOString
  const t0 = new Date(2026, 10, 4, 0, 30, 0).getTime()
  ok('本地日 key 用本地时区（00:30 仍是当天）', R.dayKey(t0) === '2026-11-04', R.dayKey(t0))
  ok('不是 UTC 日切（toISOString 会给前一天）', new Date(t0).toISOString().slice(0, 10) === '2026-11-03')

  // 造 12 张块：i 天前写的
  const mk = (i) => ({
    id: 'b' + i,
    content: '这是一段足够长的正文，用来通过 24 字下限检查。第 ' + i + ' 号。',
    createdAt: NOW - i * DAY,
  })
  const blocks = []
  for (let i = 0; i < 12; i++) blocks.push(mk(i))

  const a = R.pick(blocks, { now: NOW, n: 3, seed: '2026-11-04' })
  const b = R.pick(blocks, { now: NOW, n: 3, seed: '2026-11-04' })
  ok('同一天同一 salt → 结果完全一致', a.ids.join(',') === b.ids.join(','), a.ids.join(','))
  ok('选出 3 张', a.ids.length === 3, String(a.ids.length))

  const noNew = a.ids.every((id) => blocks.find((x) => x.id === id).createdAt <= NOW - 7 * DAY)
  ok('最近 7 天写的块一张都不选', noNew, a.ids.join(','))

  // 昨天出现过的不再出现
  const y = R.pick(blocks, { now: NOW - DAY, n: 3, seed: '2026-11-03' })
  const todayAvoid = R.pick(blocks, { now: NOW, n: 3, seed: '2026-11-04', history: [{ d: '2026-11-03', ids: y.ids }] })
  ok('昨天出过的卡今天不再出', todayAvoid.ids.every((id) => y.ids.indexOf(id) < 0),
    `昨天 ${y.ids.join(',')} / 今天 ${todayAvoid.ids.join(',')}`)

  // 14 天窗口外的历史不管
  const old = R.pick(blocks, { now: NOW, n: 3, seed: '2026-11-04', history: [{ d: '2026-10-01', ids: y.ids }] })
  ok('14 天以前的历史不参与避重', old.ids.length === 3, old.ids.join(','))

  // 换 salt → 换一批
  const salt1 = R.pick(blocks, { now: NOW, n: 3, seed: '2026-11-04', salt: 1 })
  ok('换 salt 换出不同的一批', salt1.ids.join(',') !== a.ids.join(','), salt1.ids.join(','))

  // 池子不够 → 逐级放宽并给出说明
  const tiny = [mk(1), mk(2)]
  const tr = R.pick(tiny, { now: NOW, n: 3 })
  ok('池子不够时放宽而不是返回空', tr.ids.length === 2 && !!tr.relaxed, `${tr.ids.length} 张 / ${tr.relaxed}`)

  // 归档的块不选
  const arch = blocks.map((x, i) => (i === 0 ? Object.assign({}, x, { meta: { cardStatus: 'archived' } }) : x))
  const ar = R.pick(arch, { now: NOW, n: 12, minAgeDays: 0 })
  ok('归档块不进回顾候选', ar.ids.indexOf('b0') < 0, ar.ids.join(','))

  // 太短的块不选（「> [!highlight-xx]」壳子不算内容）
  const shortie = [{ id: 's1', content: '> [!highlight-甲]', createdAt: NOW - 40 * DAY }]
    .concat(blocks.slice(0, 5))
  const sr = R.pick(shortie, { now: NOW, n: 5, minAgeDays: 0 })
  ok('只有空壳的块不当候选', sr.ids.indexOf('s1') < 0, sr.ids.join(','))

  // 连续天数
  const dd = (k) => ({ d: k, ids: [], marks: {} })
  const days = [
    Object.assign(dd('2026-11-03'), { marks: { b1: 'keep' } }),
    Object.assign(dd('2026-11-02'), { marks: { b2: 'later' } }),
    Object.assign(dd('2026-11-01'), { marks: { b3: 'keep' } }),
    dd('2026-10-31'),                                   // 没标记 → 断在这里
    Object.assign(dd('2026-10-30'), { marks: { b4: 'keep' } }),
  ]
  ok('连续 3 天（今天还没看，从昨天数）', R.streak(days, NOW) === 3, String(R.streak(days, NOW)))
  const withToday = days.concat([Object.assign(dd('2026-11-04'), { marks: { b0: 'keep' } })])
  ok('今天也看过 → 连续 4 天', R.streak(withToday, NOW) === 4, String(R.streak(withToday, NOW)))
  ok('中间断过就不算', R.streak(days, new Date(2026, 10, 10).getTime()) === 0,
    String(R.streak(days, new Date(2026, 10, 10).getTime())))
}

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
Object.defineProperty(w.navigator, 'clipboard', {
  value: { writeText: () => Promise.resolve() }, configurable: true,
})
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
const goHash = async (h) => { w.location.hash = h; await tick(40) }

;(async () => {
  await wait()
  await tick(20)

  const S = w.__HLB.S
  const store = w.HL.store
  const R = w.HL.review
  w.__HLB.ingestText(fs.readFileSync(SNAP, 'utf8'), 'snapshot.json')
  await tick(90)
  await goHash('#/timeline')

  // jsdom 没有 matchMedia → isWideNav() 恒 false，侧栏（rail）根本不会生成。
  // 只让「宽屏」这条 query 命中，别把 prefers-color-scheme 一起带成深色。
  w.matchMedia = (q) => ({
    matches: q.indexOf('min-width') >= 0, media: q, onchange: null,
    addEventListener() { }, removeEventListener() { }, addListener() { }, removeListener() { },
  })
  w.__HLB.render()
  await tick(40)

  /* ------------------------------------------------------------ 一、导航 */
  head('一、导航分组')
  const groups = $$('.rail-sec').map((el) => el.textContent.trim())
  ok('侧栏五个分组头齐全（浏览/检索/产出/我的/探索）', ['浏览', '检索', '产出', '我的', '探索'].every((g) => groups.some((x) => x.indexOf(g) === 0)),
    groups.join(' / '))
  ok('侧栏至少 17 个入口（v1.0 新增数据健康，写「不低于」）', $$('.rail-item[data-nav]').length >= 17, String($$('.rail-item[data-nav]').length))
  ok('侧栏里能看到「每日回顾」', !!$('.rail-item[data-nav="review"]'))
  ok('侧栏概览卡有「今日回顾」入口', !!$('.rc-review'))
  ok('回顾还没看 → 侧栏行是待办态', /3 张旧卡/.test($('.rc-review').textContent), $('.rc-review').textContent.trim())

  $('#tab-more').click()
  await tick(40)
  ok('``⋯`` 打开的是「全部视图」而不是「更多视图」', /全部视图/.test($('#drawer-title').textContent), $('#drawer-title').textContent)
  ok('抽屉里有 5 个分组头', $$('#drawer-body .mv-grp-h').length === 5, String($$('#drawer-body .mv-grp-h').length))
  ok('抽屉列出全部入口（至少 17 个）', $$('#drawer-body [data-mtab]').length >= 17, String($$('#drawer-body [data-mtab]').length))
  ok('抽屉里分组标题带说明（看已有的内容）', /看已有的内容/.test($$('#drawer-body .mv-grp-h')[0].textContent),
    $$('#drawer-body .mv-grp-h')[0].textContent.trim())
  w.__HLB.closeDrawer ? w.__HLB.closeDrawer() : ($('#drawer [data-close]') && $('#drawer [data-close]').click())
  await tick(30)

  ok('⋯ 上有未读小点（今天还没回顾）', $('#tab-more').classList.contains('has-dot'))

  /* ------------------------------------------------------------ 二、回顾 */
  head('二、每日回顾视图')
  await goHash('#/review')
  ok('进入 #/review 不报错', !errors.length, errors.slice(0, 2).join(' | '))
  const cards = $$('#main .rv-item')
  ok('一次给 3 张旧卡', cards.length === 3, String(cards.length))
  const ids1 = cards.map((c) => c.getAttribute('data-rvb'))
  const rec1 = store.reviewDay(R.dayKey(Date.now()))
  ok('记录落盘（同一天可复现）', !!rec1 && rec1.ids.join(',') === ids1.join(','), rec1 && rec1.ids.join(','))
  ok('标题写着「今天回顾 3 张旧卡」', /今天回顾/.test($('.rv-t').textContent), $('.rv-t').textContent.trim())
  ok('进度条从 0 开始', /width:\s*0%/.test($('.rv-bar i').getAttribute('style') || '') ||
    /0%/.test($('.rv-bar i').getAttribute('style') || ''), $('.rv-bar i').getAttribute('style'))
  ok('每张卡都有三个态度按钮', $$('#main .rv-item')[0].querySelectorAll('[data-rv-act]').length === 3,
    String($$('#main .rv-item')[0].querySelectorAll('[data-rv-act]').length))

  // 换视图再回来：还是那 3 张（这是「每日回顾」的核心承诺）
  await goHash('#/timeline')
  await goHash('#/review')
  const ids2 = $$('#main .rv-item').map((c) => c.getAttribute('data-rvb'))
  ok('切走再回来还是同一批（刷新不变）', ids2.join(',') === ids1.join(','), ids2.join(','))

  // 标记
  $$('#main .rv-item')[0].querySelector('[data-rv-act="keep"]').click()
  await tick(40)
  let rec = store.reviewDay(R.dayKey(Date.now()))
  ok('点「记住了」记进 marks', rec.marks[ids1[0]] === 'keep', JSON.stringify(rec.marks))
  ok('进度变成 1/3', /1<.*\/3|1\/3/.test($('.rv-stat').textContent.replace(/\s/g, '')), $('.rv-stat').textContent.trim())
  ok('这张卡标记为已处理', $$('#main .rv-item')[0].classList.contains('done'))

  // 再点一次取消
  $$('#main .rv-item')[0].querySelector('[data-rv-act="keep"]').click()
  await tick(40)
  rec = store.reviewDay(R.dayKey(Date.now()))
  ok('同一态度再点一次 = 取消（点错了能回头）', !rec.marks[ids1[0]], JSON.stringify(rec.marks))

  // 写进写作区
  $$('#main .rv-item')[1].querySelector('[data-rv-act="draft"]').click()
  await tick(60)
  const dft = store.loadDraft()
  ok('「写进写作区」把正文汇进草稿', dft.src.length === 1 && dft.src[0].id === ids1[1], JSON.stringify(dft.src))
  ok('草稿正文里没有编号 / 块 id', dft.text.indexOf(ids1[1]) < 0 && !/^\[\d+\]/m.test(dft.text))
  rec = store.reviewDay(R.dayKey(Date.now()))
  ok('同时记成 draft 态度', rec.marks[ids1[1]] === 'draft', JSON.stringify(rec.marks))
  store.draftClear()

  // 换一批
  $('#rv-shuffle').click()
  await tick(60)
  const ids3 = $$('#main .rv-item').map((c) => c.getAttribute('data-rvb'))
  ok('换一批换掉了（至少换掉两张）', ids3.filter((x) => ids1.indexOf(x) < 0).length >= 2,
    `${ids1.join(',')} → ${ids3.join(',')}`)
  rec = store.reviewDay(R.dayKey(Date.now()))
  ok('换一批后标记清零、salt+1', Object.keys(rec.marks).length === 0 && rec.salt === 1,
    `marks=${JSON.stringify(rec.marks)} salt=${rec.salt}`)
  await goHash('#/timeline')
  await goHash('#/review')
  ok('换过之后刷新也不退回原来那批', $$('#main .rv-item').map((c) => c.getAttribute('data-rvb')).join(',') === ids3.join(','))

  // 全部看完
  $$('#main .rv-item').forEach((it) => it.querySelector('[data-rv-act="later"]').click())
  await tick(60)
  ok('三张都处理完 → 文案变成「今天的看完了」', /今天的看完了/.test($('#main').textContent), '')
  ok('⋯ 上的小点消失', !$('#tab-more').classList.contains('has-dot'))
  ok('侧栏概览卡变成「已完成」', /已完成/.test($('.rail-card, .rc-review').textContent || ''))

  /* ---------------------------------------------------------- 三、无障碍 */
  head('三、无障碍')
  ok('默认没有 data-a11y 属性', !d.documentElement.hasAttribute('data-a11y'),
    d.documentElement.getAttribute('data-a11y') || '(none)')

  await goHash('#/settings')
  ok('设置页有可访问性小节的开关', $$('[data-a11y-pick]').length === 2, String($$('[data-a11y-pick]').length))

  $('[data-a11y-pick="a11yContrast"]').click()
  await tick(40)
  ok('开高对比 → html[data-a11y="contrast"]', d.documentElement.getAttribute('data-a11y') === 'contrast',
    d.documentElement.getAttribute('data-a11y'))
  ok('开关状态持久化到 hlb:settings', store.loadSettings().a11yContrast === true)

  $('[data-a11y-pick="a11yMotion"]').click()
  await tick(40)
  ok('再开减少动效 → 两个值用空格分隔（多值属性）',
    d.documentElement.getAttribute('data-a11y') === 'contrast motion',
    d.documentElement.getAttribute('data-a11y'))

  $('[data-a11y-pick="a11yContrast"]').click()
  await tick(40)
  ok('关掉高对比后属性只剩 motion', d.documentElement.getAttribute('data-a11y') === 'motion',
    d.documentElement.getAttribute('data-a11y'))
  $('[data-a11y-pick="a11yMotion"]').click()
  await tick(40)
  ok('全关 → 属性被摘掉（不留空属性）', !d.documentElement.hasAttribute('data-a11y'))

  // CSS 规则是否真的写了（jsdom 不算样式，只能查文本 + 选择器存在性）
  const css = fs.readFileSync(path.join(HERE, 'styles.css'), 'utf8')
  ok(':focus-visible 有焦点环', /:focus-visible\s*\{[^}]*outline\s*:/.test(css))
  ok('高对比下把 --dim / --dim-2 提到正文色',
    /html\[data-a11y~="contrast"\]\s*\{[^}]*--dim\s*:\s*var\(--text\)[^}]*--dim-2\s*:\s*var\(--text\)/.test(
      css.replace(/\s+/g, ' ').replace(/;/g, ';')) ||
    (/html\[data-a11y~="contrast"\]\{--dim:var\(--text\);--dim-2:var\(--text\)\}/.test(css.replace(/\s+/g, ''))))
  ok('减少动效关掉 transition/animation',
    /html\[data-a11y~="motion"\][\s\S]{0,400}transition-duration:\s*\.001ms\s*!important/.test(css))
  ok('尊重系统 prefers-reduced-motion', /@media\s*\(prefers-reduced-motion:\s*reduce\)/.test(css))

  // SW 版本号：app.js 里显示的和 service-worker.js 的 CACHE 必须一致
  const appJs = fs.readFileSync(path.join(HERE, 'src', 'app.js'), 'utf8')
  const swJs = fs.readFileSync(path.join(HERE, 'service-worker.js'), 'utf8')
  const sv = /const SW_VER = '([^']+)'/.exec(appJs)
  const cv = /const CACHE = 'hlb-shell-([^']+)'/.exec(swJs)
  ok('「关于」里的 SW 版本 = service-worker 的 CACHE', sv && cv && sv[1] === cv[1],
    `${sv && sv[1]} vs ${cv && cv[1]}`)
  ok('SW 预缓存清单里有 review.js', /'\.\/src\/review\.js'/.test(swJs))

  head('四、运行期错误')
  ok('全程无未捕获错误', errors.length === 0, errors.slice(0, 3).join(' | '))

  console.log(out.join('\n'))
  console.log(`\n—— 结果：**${pass} 通过 / ${fail} 失败**`)
  process.exit(fail ? 1 : 0)
})()
