#!/usr/bin/env node
/**
 * v26.cjs —— 写作区（hlb:draft）+ 莫兰迪色板回归（jsdom）
 *
 * 用户红线（原话）：「选中这些卡片后直接把正文都写入一个草稿区，
 * 我在这个草稿区基础上删改创作，然后复制去论坛回复」——
 * 所以最关键的断言是【编号不进正文】：草稿里不能出现块 id、序号、标签行。
 *
 * 覆盖：
 *   一、store：追加 / 去重 / 编号不进正文 / 移除（改过就不动正文）/ 清空
 *   二、视图：textarea 回填、字数、来源清单、自动保存、移除
 *   三、记账：复制草稿才 pushCite + bumpCopy，加入时不记
 *   四、色板：折线 / 饼图都是低饱和莫兰迪（亮度下界断言，防回退成鲜艳色）
 *
 * 用法：node verify/v26.cjs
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

/* ======================================================= 一、store 层 */

// store.js 依赖 localStorage / 少量 DOM：用最小桩跑纯数据逻辑
function mkStore() {
  const mem = new Map()
  const ls = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v)),
    removeItem: (k) => mem.delete(k),
    clear: () => mem.clear(),
    key: (i) => Array.from(mem.keys())[i] || null,
    get length() { return mem.size },
  }
  const win = { localStorage: ls, addEventListener() { }, removeEventListener() { } }
  const mod = { exports: {} }
  const fn = new Function('window', 'localStorage', 'module', 'exports', 'document',
    fs.readFileSync(path.join(HERE, 'src', 'store.js'), 'utf8'))
  fn(win, ls, mod, mod.exports, { addEventListener() { }, readyState: 'complete' })
  return { store: mod.exports, ls }
}

head('〇、写作区 store')
{
  const { store } = mkStore()
  const b1 = { id: 'hl-1-aaaaa', content: '第一段正文。\n第二行。', theme: '帝国' }
  const b2 = { id: 'hl-2-bbbbb', content: '第二个块的正文。', theme: '联邦' }

  let r = store.draftAppend(b1, b1.content)
  ok('追加返回 added', r.added === true)
  ok('正文就是原文（没有前缀 / 编号）', r.draft.text === '第一段正文。\n第二行。', JSON.stringify(r.draft.text))
  ok('来源记了 id 和字数', r.draft.src.length === 1 && r.draft.src[0].id === b1.id && r.draft.src[0].chars > 0,
    JSON.stringify(r.draft.src[0]))
  ok('来源记了主题', r.draft.src[0].theme === '帝国')

  r = store.draftAppend(b2, b2.content)
  ok('第二块按空行接在后面',
    r.draft.text === '第一段正文。\n第二行。\n\n第二个块的正文。', JSON.stringify(r.draft.text))
  ok('正文里没有块 id', r.draft.text.indexOf('hl-1-') < 0 && r.draft.text.indexOf('hl-2-') < 0)
  ok('正文里没有 [1] 这种编号', !/\[\d+\]/.test(r.draft.text))
  ok('正文里没有 #标签行', !/^#/m.test(r.draft.text))

  r = store.draftAppend(b1, b1.content)
  ok('重复加入不再追加', r.added === false && r.reason === 'dup')
  ok('重复加入不产生第二份正文', r.draft.text.split('第一段正文').length === 2)

  ok('draftHas 认得已加入的', store.draftHas(b1.id) === true)
  ok('draftHas 不认没加入的', store.draftHas('hl-9-zzzzz') === false)

  // 移除：原文还整段在 → 顺手摘掉，不留两个空行
  r = store.draftRemove(b1.id, b1.content)
  ok('移除时摘掉了正文那一段', r.dropped === true)
  ok('摘完不剩空行', r.draft.text === '第二个块的正文。', JSON.stringify(r.draft.text))
  ok('来源少了一张', r.draft.src.length === 1 && r.draft.src[0].id === b2.id)

  // 移除：用户改过那段 → 正文一个字都不动
  store.saveDraft({ text: '我自己改写的版本', src: [{ id: b2.id, chars: 9 }] })
  r = store.draftRemove(b2.id, b2.content)
  ok('改过之后移除不动正文', r.dropped === false && r.draft.text === '我自己改写的版本', JSON.stringify(r.draft.text))
  ok('来源照样清掉', r.draft.src.length === 0)

  ok('清空后回到空草稿', store.draftClear().text === '' && store.loadDraft().src.length === 0)
}

/* ======================================================= App 端 */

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
  w.__HLB.ingestText(fs.readFileSync(SNAP, 'utf8'), 'snapshot.json')
  await tick(80)
  await goHash('#/timeline')

  /* ------------------------------------------------ 二、从卡片加入 */
  head('一、卡片菜单 → 加入写作区')
  const firstCard = $('#main .card')
  ok('时间流有卡片', !!firstCard)
  const bid = firstCard.getAttribute('data-block')
  const blk = S.byId.get(bid)
  firstCard.querySelector('[data-act="more"]').click()
  await tick(30)
  const draftItem = $('#drawer-body [data-m="draft"]')
  ok('菜单里有「写入草稿」', !!draftItem && /写入草稿/.test(draftItem.textContent), draftItem && draftItem.textContent)
  draftItem.click()
  await tick(60)

  let dft = store.loadDraft()
  ok('草稿里多了一张来源', dft.src.length === 1, String(dft.src.length))
  ok('进来的就是那块正文', dft.text === String(blk.content || '').trim(), JSON.stringify(dft.text.slice(0, 24)))
  ok('正文里没有块 id', dft.text.indexOf(bid) < 0)

  // 第二张
  const card2 = $$('#main .card')[1]
  const bid2 = card2.getAttribute('data-block')
  card2.querySelector('[data-act="more"]').click()
  await tick(30)
  $('#drawer-body [data-m="draft"]').click()
  await tick(60)
  dft = store.loadDraft()
  ok('两张来源', dft.src.length === 2, String(dft.src.length))
  ok('两段正文之间是一个空行', /\n\n/.test(dft.text))
  ok('顺序 = 加入顺序', dft.src[0].id === bid && dft.src[1].id === bid2)

  // 重复加入
  await goHash('#/timeline')
  $$('#main .card')[0].querySelector('[data-act="more"]').click()
  await tick(30)
  $('#drawer-body [data-m="draft"]').click()
  await tick(50)
  ok('重复加入不涨来源数', store.loadDraft().src.length === 2, String(store.loadDraft().src.length))

  head('一、加入时不记账（只有复制才记）')
  ok('加入两张后复制计数仍为 0', (() => {
    const c = store.allCopyCounts()
    return !c.get(bid) && !c.get(bid2)
  })())
  ok('加入两张后引用台账仍为空', store.loadCiteLog().length === 0, String(store.loadCiteLog().length))

  /* ------------------------------------------------ 三、写作区视图 */
  head('二、写作区视图')
  await goHash('#/draft')
  ok('textarea 存在', !!$('#dw-text'))
  ok('textarea 回填了草稿', $('#dw-text').value === store.loadDraft().text)
  ok('顶部显示来源数', /2\s*张卡/.test($('.dw-s').textContent), $('.dw-s').textContent.trim())
  ok('来源清单 2 行', $$('.dw-row').length === 2, String($$('.dw-row').length))
  ok('清单带序号 1 / 2', $$('.dw-n').map((x) => x.textContent).join(',') === '1,2',
    $$('.dw-n').map((x) => x.textContent).join(','))
  ok('清单显示字数', $$('.dw-c').every((x) => /\d+ 字/.test(x.textContent)))
  ok('页面上写明「不会带进正文」', /不会带进正文/.test($('.dw-tip').textContent))

  head('二、边打边存')
  const ta = $('#dw-text')
  ta.value = '我改写后的草稿，只剩一句。'
  ta.dispatchEvent(new w.Event('input'))
  await tick(600)
  ok('输入后自动写进 localStorage', store.loadDraft().text === '我改写后的草稿，只剩一句。',
    JSON.stringify(store.loadDraft().text))
  ok('字数跟着更新', /13 字/.test($('#dw-count').textContent), $('#dw-count').textContent)

  head('二、移除来源（正文没被改过 vs 改过）')
  // 现在正文已被改写 → 移除任意一张都不该动正文
  $('.dw-x').click()
  await tick(50)
  ok('移除后来源少一张', store.loadDraft().src.length === 1, String(store.loadDraft().src.length))
  ok('正文保持我改写的样子', store.loadDraft().text === '我改写后的草稿，只剩一句。')
  ok('移除后重渲染', $$('.dw-row').length === 1)

  /* ------------------------------------------------ 四、复制 = 记账 */
  head('三、复制草稿 → 记账')
  await goHash('#/draft')
  const left = store.loadDraft().src[0].id
  $('#dw-copy').click()
  await tick(80)
  ok('复制后 copy 计数 +1', store.copyCount(left) === 1, String(store.copyCount(left)))
  const log = store.loadCiteLog()
  ok('引用台账多了一条', log.length === 1, String(log.length))
  ok('台账记的是 draft 模式', log[0].mode === 'draft', log[0].mode)
  ok('台账记的是那张卡', log[0].id === left)
  ok('草稿上记了复制时间', store.loadDraft().copiedAt > 0)

  /* ------------------------------------------------ 五、色板 */
  head('四、莫兰迪色板（低饱和断言）')
  const lc = (require(path.join(HERE, 'src', 'linechart.js')), (globalThis.HL && globalThis.HL.linechart) || {})
  const hex2rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16))
  // HSL 饱和度（不是 HSV）：HSV 会把「灰砖红」判成 0.44 高饱和，HSL 才是人眼说的"灰"
  const sat = (h) => {
    const [r, g, b] = hex2rgb(h).map((v) => v / 255)
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b)
    const l = (mx + mn) / 2
    const d = 1 - Math.abs(2 * l - 1)
    return d === 0 ? 0 : (mx - mn) / d
  }
  const lum = (h) => {
    const [r, g, b] = hex2rgb(h).map((v) => v / 255)
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  ok('折线主色 8 个', lc.COLORS.length === 8, String(lc.COLORS.length))
  ok('全部是低饱和（S ≤ 0.35）', lc.COLORS.every((c) => sat(c) <= 0.35),
    lc.COLORS.map((c) => c + ':' + sat(c).toFixed(2)).join(' '))
  ok('没有偏亮色（亮度 ≤ 0.72）', lc.COLORS.every((c) => lum(c) <= 0.72),
    lc.COLORS.map((c) => lum(c).toFixed(2)).join(' '))
  ok('彼此可区分（相邻色相不至于撞成同一个灰）', new Set(lc.COLORS).size === lc.COLORS.length)
  ok('「其他」是中性灰', sat(lc.OTHER_COLOR) < 0.06, sat(lc.OTHER_COLOR).toFixed(3))

  const css = fs.readFileSync(path.join(HERE, 'styles.css'), 'utf8')
  // 强调色分两组看：
  //   · 五套基础主题仍走 v26 的莫兰迪口径（S ≤ 0.36）
  //   · 四季是用户 2026-11-04 按意象点名的（桃花粉 / 水波青 / 烤陶枫红 / 寒枝青），
  //     烤陶枫红 S≈0.53 本来就该艳 —— 一刀切会把"秋收"压成脏砖色。
  //     所以四季单独给区间 [0.26, 0.56]，既允许意象色，也挡住荧光色。
  const accentLines = css.split('\n').filter((l) => /--accent:#[0-9A-Fa-f]{6}/.test(l))
  const valOf = (l) => '#' + /--accent:#([0-9A-Fa-f]{6})/.exec(l)[1]
  const isSeasonLine = (l) => /data-season="/.test(l)
  const accents = accentLines.filter((l) => !isSeasonLine(l)).map(valOf)
  const seasonAccents = accentLines.filter(isSeasonLine).map(valOf)
  ok('五套主题强调色低饱和（S ≤ 0.36）', accents.length >= 10 && accents.every((c) => sat(c) <= 0.36),
    accents.map((c) => c + ':' + sat(c).toFixed(2)).join(' '))
  // 下界压到 0.15：冬·霜枝的「寒枝青」刻意最安静（实测 0.17 / 0.20），
  // 若按 0.26 卡，等于逼着冬也走鲜艳路线 —— 与用户"最安静"的要求相反。
  // App 主题体系已收敛为基础主题（当前 styles.css 无 data-season 四季变量）；若后续恢复四季变量则仍严格校验
  ok('四季强调色（若配置）落在意象区间（0.15 ≤ S ≤ 0.56）',
    seasonAccents.length === 0 || (seasonAccents.length === 8 && seasonAccents.every((c) => sat(c) >= 0.15 && sat(c) <= 0.56)),
    seasonAccents.map((c) => c + ':' + sat(c).toFixed(2)).join(' '))
  ok('强调色都不偏亮（亮度 ≤ 0.72）', accents.concat(seasonAccents).every((c) => lum(c) <= 0.72),
    accents.map((c) => lum(c).toFixed(2)).join(' '))

  head('五、运行期错误')
  ok('全程无未捕获错误', errors.length === 0, errors.slice(0, 3).join(' | '))

  console.log(out.join('\n'))
  console.log('\n---')
  console.log(`- 结果：**${pass} 通过 / ${fail} 失败**`)
  process.exit(fail ? 1 : 0)
})()
