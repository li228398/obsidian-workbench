/**
 * v1_home.cjs —— 今日工作台 #/home 防回归（v1.0）
 * 覆盖：导航唯一数据源 / 真实数字 / 跳转交互 / 启动页设置 / 静态样式与红线
 */
'use strict'

const fs = require('node:fs')
const path = require('node:path')
const HERE = path.join(__dirname, '..')
const SNAP = path.join(HERE, 'sample', 'snapshot.json')
let pass = 0, fail = 0
const out = []
const ok = (name, cond, extra) => {
  if (cond) { pass++; out.push(`  ✅ ${name}${extra ? '  ' + extra : ''}`) }
  else { fail++; out.push(`  ❌ ${name}${extra ? '  ' + extra : ''}`) }
}
const head = (t) => out.push('', `## ${t}`)
const tick = (ms) => new Promise((r) => setTimeout(r, ms || 0))

let JSDOM
try { JSDOM = require('jsdom').JSDOM } catch (e) {
  console.error('需要 jsdom'); process.exit(2)
}

let html = fs.readFileSync(path.join(HERE, 'highlight-app.html'), 'utf8')
html = html.replace(/<script src="(src\/[^"]+)"[^>]*><\/script>/g, (_, p) =>
  `<script>\n${fs.readFileSync(path.join(HERE, p), 'utf8')}\n</script>`)
html = html.replace(/<script>\s*if \('serviceWorker'[\s\S]*?<\/script>/, '')
const snapText = fs.readFileSync(SNAP, 'utf8')
const appSrc = fs.readFileSync(path.join(HERE, 'src', 'app.js'), 'utf8')
const settingsSrc = fs.readFileSync(path.join(HERE, 'src', 'app-settings.js'), 'utf8')
const css = fs.readFileSync(path.join(HERE, 'styles.css'), 'utf8')
const storeSrc = fs.readFileSync(path.join(HERE, 'src', 'store.js'), 'utf8')

function makeDom(extra) {
  const dom = new JSDOM(html, {
    url: 'https://hlb.test/?nodemo=1',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    beforeParse(window) {
      window.Element.prototype.scrollIntoView = function () { }
      if (!window.URL.createObjectURL) window.URL.createObjectURL = () => 'blob:stub'
      if (!window.URL.revokeObjectURL) window.URL.revokeObjectURL = () => { }
      if (extra) extra(window)
    },
  })
  return dom
}

;(async () => {
  head('① 静态结构：导航唯一源、样式、红线')
  ok('NAV_GROUPS 里有今日工作台', /key: 'home', icon:/.test(appSrc))
  ok('renderTab 有 home 分发', /tab === 'home'\) return renderHome\(\)/.test(appSrc))
  // v1.1 起 TABS 末尾追加了 'channel'，这里只确认 home 仍在唯一清单里，不锁死数组结尾
  ok('TABS 含 home（侧栏高亮不会错位）', /const TABS = \[[^\]]*'health', 'home'/.test(appSrc))
  ok('所有视图入口仍由 NAV_GROUPS 生成', /NAV_GROUPS\.reduce/.test(appSrc) && /NAV_GROUPS\.map/.test(appSrc))
  ok('homeData 用 filteredBlocks 现算', /for \(const b of filteredBlocks\(\)\)/.test(appSrc))
  ok('与日历共用 calMonthStats 口径', /calMonthStats\(byDay, ymOf\(now\)\)/.test(appSrc))
  ok('没有落盘 / 写回镜像', !/homeData[\s\S]{0,800}saveSnapshot|homeData[\s\S]{0,800}localStorage\.setItem/.test(appSrc))
  // 只切「今日工作台」这一段；v1.1 频道样式接在后面，注释里的「无 position:fixed」不能误伤
  const hmStart = css.indexOf('今日工作台 · v1.0')
  const hmEnd = css.indexOf('频道视图 · v1.1')
  const cssSeg = css.slice(hmStart, hmEnd > hmStart ? hmEnd : undefined)
  ok('工作台 HTML 是静态字符串、无浮层', !/position\s*:\s*fixed\s*[;}]/.test(cssSeg))
  ok('新增样式全走主题变量', /var\(--panel\)/.test(cssSeg) && /var\(--text\)/.test(cssSeg) && !/#[0-9a-fA-F]{6}/.test(cssSeg))
  ok('小字用 --text 压 --accent-soft（不是 accent 字）', /\.hm-judge\{[^}]*color:var\(--text\)/.test(cssSeg))
  for (const [name, sel] of [
    ['hero', '.hm-hero{'], ['KPI', '.hm-kpis{'], ['活跃条', '.hm-pace-bar{'],
    ['判断句', '.hm-judge{'], ['最近落笔', '.hm-quote{'], ['待办', '.hm-todo{'],
    ['回顾', '.hm-review{'], ['搜索 chip', '.hm-chip{'], ['快捷入口', '.hm-links{'], ['窄屏', '@media(max-width:420px)'],
  ]) ok(`新 class 有 CSS：${name}`, cssSeg.includes(sel))
  ok('触摸目标 ≥34px', /\.hm-go\{[^}]*min-height:34px/.test(cssSeg) && /\.hm-chip\{[^}]*min-height:34px/.test(cssSeg))
  ok('启动页设置默认值是 data（v2.0 起默认进数据页）', /startView: 'data'/.test(storeSrc))
  ok('设置页有启动页开关', /data-startview-pick/.test(appSrc + settingsSrc))
  ok('命令面板仍由 NAV_ALL 自动带出 home', /id: 'view-' \+ v\.key/.test(appSrc))

  head('② jsdom 集成：数字真实、交互能跳')
  const dom = makeDom()
  const w = dom.window, d = w.document
  const errors = []
  w.addEventListener('error', (e) => errors.push(String(e.message || e.error)))
  await new Promise((r) => { if (d.readyState === 'complete') r(); else w.addEventListener('load', r) })
  await tick(60)
  ok('boot 完成', !!w.__HLB && !!w.__HLB.S)
  w.__HLB.ingestText(snapText, 'snapshot.json')
  await tick(80)
  w.location.hash = '#/home'
  await tick(60)
  const $ = (s) => d.querySelector(s)
  const $$ = (s) => Array.from(d.querySelectorAll(s))
  ok('工作台根节点渲染', !!$('.home'))
  ok('日期头带星期', /星期/.test($('.hm-date').textContent))
  ok('三张 KPI 卡', $$('.hm-kpi').length === 3)
  const kpiVals = $$('.hm-kpi b').map((el) => el.textContent.trim())
  // 用页面自己的 views 现算「本月块数」，与 KPI 对上
  const expected = w.HL.views && w.HL.views.blockCreatedAt
    ? (() => {
      const now = new Date()
      const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
      return w.__HLB.S.snap.blocks.filter((b) => w.HL.views.dayKey(w.HL.views.blockCreatedAt(b)).slice(0, 7) === ym).length
    })() : null
  ok('本月 KPI = 快照按日现算值', expected === null || Number(kpiVals[1]) === expected, `页面 ${kpiVals[1]} / 现算 ${expected}`)
  ok('活跃天占比条有宽度', !!$('.hm-pace-bar i') && /width:\d+%/.test($('.hm-pace-bar i').getAttribute('style') || ''))
  ok('底部有带判断的总结句', ($('.hm-judge').textContent || '').length > 8)
  ok('最近落笔卡或空态存在', !!$('.hm-card'))
  ok('有待办区', !!$('.hm-todos'))
  ok('有快捷入口', $$('.hm-link').length >= 6)
  ok('写明不写回镜像', /不写回/.test($('.home').textContent))

  // 最近搜索：注入历史后重渲染，chip 应出现且点击带词跳搜索
  w.localStorage.setItem('hlb:searchHist', JSON.stringify(['复利', '读书']))
  w.__HLB.render(); await tick(30)
  ok('最近搜索渲染 chip', $$('.hm-chip').length === 2)
  $$('.hm-chip')[0].click(); await tick(30)
  ok('点搜索词跳搜索页并带上词', /#\/search/.test(w.location.hash) && w.__HLB.S.q === '复利', w.__HLB.S.q)
  w.location.hash = '#/home'; await tick(40)

  // 「看那天」→ 日历并选中那天
  const dayBtn = $('[data-hmday]')
  if (dayBtn) {
    const k = dayBtn.getAttribute('data-hmday')
    dayBtn.click(); await tick(30)
    ok('「看那天」跳日历并选中该日', /#\/calendar/.test(w.location.hash) && w.__HLB.S.calDay === k, k)
  } else {
    ok('「看那天」存在（无落笔时允许缺席）', !!$('.hm-quiet'))
  }
  w.location.hash = '#/home'; await tick(40)
  $$('.hm-link')[0].click(); await tick(30)
  ok('快捷入口能跳日历', /#\/calendar/.test(w.location.hash))
  ok('集成层没有未捕获错误', errors.length === 0, errors.slice(0, 2).join(' | '))
  dom.window.close()

  head('③ 启动页设置：设成工作台后一打开就是 #/home')
  const dom2 = makeDom((win) => {
    win.localStorage.setItem('hlb:settings', JSON.stringify({ startView: 'home' }))
    win.localStorage.setItem('hlb:snap:cur', snapText)
  })
  const w2 = dom2.window, d2 = w2.document
  await new Promise((r) => { if (d2.readyState === 'complete') r(); else w2.addEventListener('load', r) })
  await tick(120)
  ok('启动时 S.tab = home', w2.__HLB && w2.__HLB.S.tab === 'home', w2.__HLB && w2.__HLB.S.tab)
  ok('启动就渲染出今日工作台', !!d2.querySelector('.home'))
  ok('不会误写 hash（仍由 S.tab 决定）', !w2.location.hash, w2.location.hash)
  dom2.window.close()

  console.log(out.join('\n'))
  console.log(`\n—— 结果：**${pass} 通过 / ${fail} 失败**`)
  process.exit(fail ? 1 : 0)
})().catch((e) => { console.error(e); process.exit(2) })
