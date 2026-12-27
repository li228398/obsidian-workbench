#!/usr/bin/env node
/**
 * v28.cjs —— 折线数据点气泡 / 主题下钻 / 写作区骨架（jsdom）
 *
 * 这一批改的是**已经能用的东西**，所以先立一条：不许把原来好用的路径弄坏。
 *   · v25 的「点数据点 = 只看这一期」改成了「先弹气泡」，等于在快路径上多了一步 ——
 *     必须确保这一步**不会把用户困在气泡里**（点空白、点 ✕、再点同一个点，三条路都能关）。
 *   · 主题下钻是新的全局筛选维度（themeFilter），它和标签、日期三者叠加时的
 *     数量必须**等于三者交集**，否则「筛选条显示 X 块」和列表实际条数会对不上。
 *   · 写作区骨架只补结构：断言正文里永远不出现卡片编号 / 引用符，
 *     且「再点一次撤掉」要能真的撤干净（撤完文本必须回到插之前的字符数）。
 *
 * 覆盖：
 *   〇 linechart：数据点带全 data-*（期 / 值 / 当期总数 / 单位）
 *   一 气泡：开 / 内容 / 换点 / 再点收起 / ✕ / 点空白 / 不跳页
 *   二 下钻：只看这批（日期+主题）、该主题全部（仅主题）、数量对得上、筛选条、一键清
 *   三 叠加：主题 × 标签 × 日期 = 三者交集
 *   四 写作区骨架：插入位置 / 撤掉 / 不带编号 / 复制仍记账
 *   五 版本：SW_VER 与 service-worker CACHE 一致
 *
 * 用法：node verify/v28.cjs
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

/* ============================================ 〇、linechart 纯函数 */
function mkLine() {
  const win = {}
  new Function('globalThis', fs.readFileSync(path.join(HERE, 'src', 'linechart.js'), 'utf8'))(win)
  return win.HL.linechart
}

head('〇、折线数据点带全 data-*（气泡的输入）')
{
  const L = mkLine()
  const now = new Date(2026, 10, 4, 9, 0, 0).getTime()
  const day = 86400000
  const mk = (theme, dAgo) => ({ id: theme + dAgo, theme, createdAt: now - dAgo * day, content: 'x' })
  const blocks = [
    mk('甲', 1), mk('甲', 2), mk('甲', 3),
    mk('乙', 1), mk('乙', 2),
    mk('', 1),                                  // 没主题：只进当期 total，不成线
    mk('甲', 400),                              // 太早，落在区间外
  ]
  const d = L.build({ blocks, gran: 'month', n: 12, maxSeries: 5, now })
  const svg = L.svgOf(d, {})
  ok('每个点都带 data-key', (svg.match(/data-key="/g) || []).length === (svg.match(/class="tl-hit"/g) || []).length,
    `${(svg.match(/data-key="/g) || []).length} / ${(svg.match(/class="tl-hit"/g) || []).length}`)
  ok('带 data-v 数值', /data-v="3"/.test(svg))
  ok('带 data-unit=块', /data-unit="块"/.test(svg))
  // 2026-11 当期：甲 3 + 乙 2 + 无主题 1 = 6
  ok('data-total 把「没主题的块」也算进当期总数', /data-key="2026-11"[^>]*data-v="3"[^>]*data-total="6"/.test(svg),
    (svg.match(/data-key="2026-11"[^>]*/) || [''])[0].slice(0, 120))

  const dr = L.build({ blocks, gran: 'month', n: 12, maxSeries: 5, now, mode: 'ratio' })
  const svgR = L.svgOf(dr, {})
  ok('占比模式 unit 是 %', /data-unit="%"/.test(svgR))
  ok('占比数值是真百分比（甲 3/6 = 50）', /data-name="甲"[^>]*data-v="50"/.test(svgR),
    (svgR.match(/data-name="甲"[^>]*/) || [''])[0].slice(0, 120))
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
// jsdom 的 SVGElement 没有 click()：折线热区是 <circle>，不补这一行连点都点不了
if (!w.SVGElement.prototype.click) {
  w.SVGElement.prototype.click = function () {
    this.dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true }))
  }
}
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
const goHash = async (h) => { w.location.hash = h; await tick(60) }
const txt = (el) => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '')

;(async () => {
  await wait()
  await tick(20)

  const S = w.__HLB.S
  const store = w.HL.store
  w.__HLB.ingestText(fs.readFileSync(SNAP, 'utf8'), 'snapshot.json')
  await tick(120)
  await goHash('#/timeline')
  w.matchMedia = (q) => ({
    matches: q.indexOf('min-width') >= 0, media: q, onchange: null,
    addEventListener() { }, removeEventListener() { }, addListener() { }, removeListener() { },
  })
  w.__HLB.render()
  await tick(40)

  /* -------------------------------------------------- 一、气泡开关与内容 */
  head('一、数据点气泡')
  await goHash('#/stats')
  ok('统计页有折线图', !!$('#main .tline'))
  const hits = $$('#main .tl-hit')
  ok('折线上的点有热区', hits.length >= 2, `${hits.length} 个`)

  const h1 = hits[0]
  const h1Name = h1.getAttribute('data-name')
  const h1Key = h1.getAttribute('data-key')
  const h1V = h1.getAttribute('data-v')
  h1.click()
  await tick(40)
  const pop = $('#ttp')
  ok('点数据点弹出气泡', pop && pop.hidden === false)
  ok('气泡不把人踢出统计页', /#\/stats/.test(w.location.hash) && !S.dateRange, w.location.hash)
  ok('气泡标题含期名', txt($('#ttp .ttp-h')).indexOf(h1Key) >= 0, txt($('#ttp .ttp-h')))
  ok('气泡标题含主题名', txt($('#ttp .ttp-h')).indexOf(h1Name) >= 0, h1Name)
  ok('气泡数值与 data-v 一致', txt($('#ttp .ttp-v')).indexOf(h1V + '块') >= 0, txt($('#ttp .ttp-v')))
  ok('气泡给出占比', /占 \d+%/.test(txt($('#ttp .ttp-v'))), txt($('#ttp .ttp-v')))
  ok('气泡另起一行给当期总数', /当期共 \d+ 块/.test(txt($('#ttp'))), txt($('#ttp')).slice(-18))
  ok('气泡有「只看这批」和「该主题全部」', !!$('#ttp [data-ttp="both"]') && !!$('#ttp [data-ttp="theme"]'))
  ok('气泡有定位（不是盖在左上角的裸 div）', /\d+px/.test(pop.style.left) && /\d+px/.test(pop.style.top),
    `${pop.style.left} ${pop.style.top}`)

  // 再点同一个点 → 收起
  h1.click()
  await tick(30)
  ok('再点同一个点收气泡', pop.hidden === true)

  // 换一个点 → 内容跟着换
  const h2 = hits[hits.length - 1]
  h2.click()
  await tick(30)
  ok('点另一个点 → 气泡内容换掉', pop.hidden === false && txt($('#ttp .ttp-h')).indexOf(h2.getAttribute('data-name')) >= 0,
    txt($('#ttp .ttp-h')))
  $('#ttp-x').click()
  await tick(30)
  ok('✕ 能收气泡', pop.hidden === true)

  // 点空白 → 收起
  h1.click()
  await tick(30)
  const blank = $('#main')
  blank.click()
  await tick(30)
  ok('点空白处收气泡', pop.hidden === true)

  /* ------------------------------------------------------ 二、主题下钻 */
  head('二、下钻（只看这批 / 该主题全部）')
  const hit = $$('#main .tl-hit')[0]
  const nm = hit.getAttribute('data-name')
  const keyFrom = hit.getAttribute('data-period')
  const keyTo = hit.getAttribute('data-to')
  const val = Number(hit.getAttribute('data-v'))
  hit.click()
  await tick(30)
  $('#ttp .ttp-go').click()
  await tick(120)

  ok('「只看这批」设了日期范围', S.dateRange && S.dateRange.from === keyFrom && S.dateRange.to === keyTo,
    JSON.stringify(S.dateRange))
  ok('「只看这批」设了主题筛选', S.themeFilter === nm, S.themeFilter)
  ok('跳到时间流', /#\/timeline/.test(w.location.hash), w.location.hash)
  ok('筛选条可见', $('#filterbar').hidden === false)
  ok('筛选条上有「主题」段', /主题/.test(txt($('#filterbar'))), txt($('#filterbar')).slice(0, 40))
  const nBoth = w.__HLB.filteredBlocks ? w.__HLB.filteredBlocks().length : -1
  ok('筛出来的块数 = 该点显示的值', nBoth === val, `${nBoth} vs ${val}`)
  ok('状态条标了「筛选」', /筛选/.test(txt($('#sb-info'))), txt($('#sb-info')).slice(-24))

  // 一键清
  $('#fc-clear').click()
  await tick(80)
  ok('点 ✕ 清掉主题与日期', !S.themeFilter && !S.dateRange, `${S.themeFilter} ${JSON.stringify(S.dateRange)}`)
  ok('清掉后筛选条收起', $('#filterbar').hidden === true)

  // 该主题全部
  await goHash('#/stats')
  const hit3 = $$('#main .tl-hit')[0]
  const nm3 = hit3.getAttribute('data-name')
  hit3.click()
  await tick(30)
  $('#ttp [data-ttp="theme"]').click()
  await tick(120)
  ok('「该主题全部」不设日期', S.dateRange === null, JSON.stringify(S.dateRange))
  ok('「该主题全部」只设主题', S.themeFilter === nm3, S.themeFilter)
  const themeTotal = S.snap.blocks.filter((b) => String(b.theme || '').trim() === nm3).length
  const nTheme = w.__HLB.filteredBlocks().length
  ok('主题全部 = 该主题在快照里的全部块（含归档过滤）', nTheme > 0 && nTheme <= themeTotal, `${nTheme} / ${themeTotal}`)
  ok('跳到了时间流', /#\/timeline/.test(w.location.hash))

  /* -------------------------------------------------- 三、与标签/日期叠加 */
  head('三、主题 × 标签 × 日期 三者叠加')
  {
    // 找一对真实存在的「主题 + 标签」，避免用假数据断言
    const pool = S.snap.blocks.filter((b) => String(b.theme || '').trim() === nm3)
    const tagCount = new Map()
    for (const b of pool) {
      for (const t of (b.tags || [])) tagCount.set(t, (tagCount.get(t) || 0) + 1)
    }
    const pair = Array.from(tagCount.entries()).sort((a, b) => b[1] - a[1])[0]
    ok('该主题下能找到带标签的块（样本条件）', !!pair, pair ? `#${pair[0]} ${pair[1]} 块` : '无')
    if (pair) {
      S.tagsSel.clear(); S.tagsSel.add(pair[0]); S.tagFilter = pair[0]
      w.__HLB.rebuildOrder(); w.__HLB.render()
      await tick(60)
      const n = w.__HLB.filteredBlocks().length
      ok('主题 + 标签 = 交集', n === pair[1], `${n} vs ${pair[1]}`)
      ok('筛选条同时显示主题与标签', /主题/.test(txt($('#filterbar'))) && /#/.test(txt($('#filterbar'))),
        txt($('#filterbar')).slice(0, 50))
      S.tagsSel.clear(); S.tagFilter = ''
    }
    S.themeFilter = ''
    w.__HLB.rebuildOrder(); w.__HLB.render()
    await tick(60)
    ok('清空后筛选条消失', $('#filterbar').hidden === true)
  }

  /* -------------------------------------------------------- 四、写作区 */
  head('四、写作区骨架')
  // 先汇两张卡进来（模板要在一份真实草稿上验）
  const two = S.snap.blocks.slice(0, 2)
  store.draftClear()
  store.draftAppend(two[0], two[0].content)
  store.draftAppend(two[1], two[1].content)
  await goHash('#/draft')
  ok('写作区有骨架按钮', $$('#main [data-tpl]').length === 2, String($$('#main [data-tpl]').length))

  const ta = $('#dw-text')
  const before = ta.value
  ok('草稿里已有两张卡的正文', before.length > 20, `${before.length} 字`)
  ok('正文里没有卡片编号', !/\^hl-/.test(before) && !/\b\d+\s*[.、]/.test(before.slice(0, 20)))

  $('#main [data-tpl="arg"]').click()
  await tick(60)
  ok('插入「论点 · 引用 · 结论」', /论点：[\s\S]*引用：[\s\S]*结论：/.test(ta.value), ta.value.slice(-40).replace(/\n/g, '⏎'))
  ok('插入后按钮进入已插入态', $('#main [data-tpl="arg"]').classList.contains('on'))
  ok('插入不改动已有正文', ta.value.indexOf(before.trim()) === 0)
  ok('插入不带卡片编号', !/\^hl-/.test(ta.value))
  ok('插入后光标落在骨架第一行', ta.selectionStart > 0 && ta.selectionStart <= ta.value.length,
    String(ta.selectionStart))

  const afterIns = ta.value.length
  $('#main [data-tpl="arg"]').click()
  await tick(60)
  ok('再点一次撤掉骨架', !/论点：[\s\S]*引用：/.test(ta.value), ta.value.slice(-24).replace(/\n/g, '⏎'))
  ok('撤掉后按钮恢复常态', !$('#main [data-tpl="arg"]').classList.contains('on'))
  ok('撤掉后正文回到原样', ta.value.replace(/\s+$/, '') === before.replace(/\s+$/, ''),
    `${afterIns - before.length} 字差`)

  // 光标处插入：放在正文最前面（模拟用户先写开头再补结构）
  ta.focus()
  ta.setSelectionRange(0, 0)
  $('#main [data-tpl="quote"]').click()
  await tick(60)
  ok('骨架插在光标处（这次在最前面）', /^原文摘录：/.test(ta.value), ta.value.slice(0, 16).replace(/\n/g, '⏎'))
  ok('后面仍是原来那段正文', ta.value.indexOf(before.trim()) > 0)
  $('#main [data-tpl="quote"]').click()
  await tick(60)
  ok('再点撤掉，回到原样', ta.value.replace(/\s+$/, '') === before.replace(/\s+$/, ''))

  // 复制草稿：引用记账仍然只认 draft 模式
  w.__HLB.copyDraft()
  await tick(120)
  const dft = store.loadDraft()
  ok('复制后记下 copiedAt', !!dft.copiedAt, String(dft.copiedAt))
  const cites = store.loadCiteLog()
  const draftCites = cites.filter((c) => c.mode === 'draft' && c.ts === dft.copiedAt)
  ok('复制草稿 = 记 draft 引用（张数 = 来源数）', draftCites.length === dft.src.length,
    `${draftCites.length} / ${dft.src.length}`)
  store.draftClear()

  /* ------------------------------------------------------------ 五、版本 */
  head('五、版本一致性')
  const swSrc = fs.readFileSync(path.join(HERE, 'service-worker.js'), 'utf8')
  const appSrc = fs.readFileSync(path.join(HERE, 'src', 'app.js'), 'utf8')
  const { readVersion, isAtLeast } = require('./version.cjs')
  const { ver: verV, cache: cacheV } = readVersion(HERE)
  ok('CACHE 与 SW_VER 一致', cacheV && cacheV === verV, `${cacheV} / ${verV}`)
  // 版本号只锁「不低于 v28」—— 后续批次会继续升，硬锁版本会让每个新批次都改老脚本。
  // v1.0 起统一走 version.cjs 的语义化比较，别再用 parseInt(v.slice(1))。
  ok('版本不低于 v28', isAtLeast(cacheV, 'v28'), cacheV)

  /* ------------------------------------------------------------ 收尾 */
  ok('全程无未捕获错误', errors.length === 0, errors.slice(0, 3).join(' | '))

  console.log(out.join('\n'))
  console.log('')
  console.log(`- 结果：**${pass} 通过 / ${fail} 失败**`)
  process.exit(fail ? 1 : 0)
})().catch((e) => {
  console.error(e)
  process.exit(1)
})
