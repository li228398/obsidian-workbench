#!/usr/bin/env node
/**
 * v39_polish.cjs —— 搜索页 / 侧栏热力图 / 统计可视化 / 养成树 / 创作数据同步
 *
 * 用户 2026-11-06：
 *   「打磨搜索页面」「导航页面的热力图不太对不是当月的热力图」
 *   「打磨优化统计视图的可视化」「养成增强改为一颗树…都放到养成页面里」
 *   「创作相关的是双向同步的…目前是否安全」
 *
 * 锁死：
 *   ① 搜索落地页：技巧条不拆字、范围与筛选器对齐、触摸目标 ≥34px
 *   ② 热力图：默认当月 + 写清年月 + 可切近 12 周 + 切换不重建侧栏
 *   ③ 统计：KPI 列数整齐 / 月柱 x 轴不折行 / 累计折线标出截断纵轴
 *   ④ 养成：树在页面内、无任何浮层、反馈不弹全局 toast
 *   ⑤ 创作数据：批次台账幂等、ack 回执可对账、清空前显示未确认风险、只读承诺
 *
 * 用法：node verify/v39_polish.cjs
 */
'use strict'

const fs = require('node:fs')
const path = require('node:path')
const HERE = path.join(__dirname, '..')
const SNAP = path.join(HERE, 'sample', 'snapshot.json')
let jsdom
try { jsdom = require('jsdom') } catch (e) {
  console.error('需要 jsdom'); process.exit(2)
}
const { JSDOM } = jsdom

let pass = 0, fail = 0
const out = []
const ok = (name, cond, extra) => {
  if (cond) { pass++; out.push(`  ✅ ${name}${extra ? '  ' + extra : ''}`) }
  else { fail++; out.push(`  ❌ ${name}${extra ? '  ' + extra : ''}`) }
}
const head = (t) => out.push('', `## ${t}`)
const snapText = fs.readFileSync(SNAP, 'utf8')
const cssText = fs.readFileSync(path.join(HERE, 'styles.css'), 'utf8')
const appText = fs.readFileSync(path.join(HERE, 'src', 'app.js'), 'utf8')
const storeText = fs.readFileSync(path.join(HERE, 'src', 'store.js'), 'utf8')
const swText = fs.readFileSync(path.join(HERE, 'service-worker.js'), 'utf8')
const bridgeText = fs.readFileSync(path.join(HERE, 'src', 'native-bridge.js'), 'utf8')
// 真源在 app/verify（上一级就是 apk-src），交付副本在 交付/高亮块App-Web/verify（要上两级）。
// 两个位置都支持，副本才能独立跑同一套回归；找不到要显式失败，别让空串把「只读」断言混过去。
const SCANNER_REL = path.join('app', 'src', 'main', 'java', 'com', 'highlightblock', 'reader', 'VaultScanner.java')
let scannerText = ''
// APK 工程已收进 apps/highlight-app/android-shell/（旧 apk-src 布局仅作兼容）
for (const base of [path.join(HERE, 'android-shell'), path.join(HERE, 'apk-src'), path.join(HERE, '..', 'android-shell'), path.join(HERE, '..', 'apk-src')]) {
  const p = path.join(base, SCANNER_REL)
  if (fs.existsSync(p)) { scannerText = fs.readFileSync(p, 'utf8'); break }
}

function makeDom(query) {
  let html = fs.readFileSync(path.join(HERE, 'highlight-app.html'), 'utf8')
  html = html.replace(/<script src="(src\/[^"]+)"[^>]*><\/script>/g, (_, p) =>
    `<script>\n${fs.readFileSync(path.join(HERE, p), 'utf8')}\n</script>`)
  html = html.replace(/<script>\s*if \('serviceWorker'[\s\S]*?<\/script>/, '')
  const errors = []
  const dom = new JSDOM(html, {
    url: 'https://hlb.test/' + (query || '?nodemo=1&noguide=1'),
    runScripts: 'dangerously', pretendToBeVisual: true,
  })
  const w = dom.window, d = w.document
  w.Element.prototype.scrollIntoView = function () { }
  if (!w.URL.createObjectURL) w.URL.createObjectURL = () => 'blob:stub'
  if (!w.URL.revokeObjectURL) w.URL.revokeObjectURL = () => { }
  w.addEventListener('error', (e) => errors.push(String(e.message || e.error)))
  const origErr = w.console.error
  w.console.error = function (...a) { errors.push(a.map(String).join(' ')); origErr.apply(w.console, a) }
  return {
    w, d, errors,
    $: (s) => d.querySelector(s),
    $$: (s) => Array.from(d.querySelectorAll(s)),
    tick: (ms) => new Promise((r) => setTimeout(r, ms || 0)),
    wait: () => new Promise((r) => { if (d.readyState === 'complete') r(); else w.addEventListener('load', r) }),
    go: async (h, ms) => { w.location.hash = h; await new Promise((r) => setTimeout(r, ms || 60)) },
  }
}

;(async () => {
  const env = makeDom()
  await env.wait(); await env.tick(40)
  env.w.__HLB.ingestText(snapText, 'snapshot.json')
  await env.tick(650)
  const { w, $, $$, tick, go } = env

  head('① 搜索落地页')
  await go('#/search', 120)
  ok('左对齐 hero 存在', !!$('.sland-hero') && /text-align:left/.test(cssText.match(/\.sland\{[^}]*\}/)[0]))
  const tips = $$('.sland-tip')
  ok('技巧条 3 条', tips.length === 3, `${tips.length} 条`)
  const codes = $$('.sland-tip code').map((c) => c.textContent)
  ok('tag:读书 没被拆字', codes.includes('tag:读书'), codes.join(' / '))
  ok('is:liked / 拼音首字母都在', codes.includes('is:liked') && codes.includes('js'))
  ok('<code> 强制不换行', /\.sland-tip code\{[^}]*white-space:nowrap/.test(cssText))
  ok('筛选器文案不与范围按钮重复', /限定标签/.test($('.sfilters').textContent) && /限定主题/.test($('.sfilters').textContent))
  ok('常用标签 chip ≥34px', /\.sland-tags \.tag\{[^}]*min-height:34px/.test(cssText))
  ok('范围按钮 ≥34px', /\.sland \.sc-chip\{min-height:34px/.test(cssText))
  ok('常用标签仍可点', $$('[data-hot]').length > 0, `${$$('[data-hot]').length} 个`)

  head('② 侧栏热力图：当月口径')
  const btn = $('#btn-tags')
  if (btn) btn.click()
  await tick(80)
  ok('热力图已渲染', !!$('.rail-heat'))
  const now = new Date()
  const ym = `${now.getFullYear()} 年 ${now.getMonth() + 1} 月`
  ok('标题写清年月', ($('.rh-head') || {}).textContent?.includes(ym), ($('.rh-head') || {}).textContent)
  ok('有口径说明与 v2.7 四格指标', /按块创建时间/.test(($('.rh-sum') || {}).textContent || '') && $$('.rh-metric').length === 4)
  const daysInNowMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate()
  ok('当月用脉冲柱并标稀疏日期刻度（只画到今天，未来日期占位）', $$('.rh-cell.rh-bar[data-day]').length === now.getDate() && $$('.rh-axis span').length === daysInNowMonth,
    `${$$('.rh-cell.rh-bar[data-day]').length}/${now.getDate()} 柱，${$$('.rh-axis span').length}/${daysInNowMonth} 刻度`)
  ok('有切到近 12 周的入口', !!$('[data-heatmode="12w"]'))
  const railRef = $('.rail')
  const heatRef = $('.rail-heat')
  $('[data-heatmode="12w"]').click()
  await tick(60)
  ok('切换后标题变近 12 周', /近 12 周/.test(($('.rh-head') || {}).textContent || ''))
  ok('12 周有 12 列', $$('.rh-wn').length === 12, `${$$('.rh-wn').length} 列`)
  ok('12 周模式标了月份', $$('.rh-wn').some((x) => /月$/.test(x.textContent)), $$('.rh-wn').map((x) => x.textContent).join(','))
  ok('切换后侧栏主容器还是同一个（不闪）', $('.rail') === railRef)
  ok('只替换了热力图这一块', $('.rail-heat') !== heatRef)
  ok('切回本月入口存在', !!$('[data-heatmode="month"]'))
  $('[data-heatmode="month"]').click(); await tick(50)
  ok('切回标题恢复年月', ($('.rh-head') || {}).textContent?.includes(ym))
  ok('切换按钮有 ≥28px 触摸目标（v2.7 样式在 redesign.css）', /\.rail-heat \.rh-mode\{[^}]*min-height:28px/.test(fs.readFileSync(path.join(HERE, 'redesign.css'), 'utf8')))
  const closeBtn = $('#tagdrawer [data-close], #tagdrawer .close, #tagdrawer button')
  if (closeBtn && /关闭/.test(closeBtn.textContent)) closeBtn.click()

  head('③ 统计可视化')
  await go('#/stats', 140)
  ok('KPI 固定 3 列（窄屏）', /\.st-cards\{display:grid;grid-template-columns:repeat\(3/.test(cssText))
  ok('宽屏改 6 列（消灭 5+1）', /@media\(min-width:760px\)\{\.st-cards\{grid-template-columns:repeat\(6/.test(cssText))
  ok('6 张 KPI 都在', $$('.st-cards .st-kpi').length === 6, `${$$('.st-cards .st-kpi').length} 张`)
  ok('月度柱 x 轴不折行', /\.stcol-x\{[^}]*white-space:nowrap/.test(cssText))
  ok('月度柱隔季标注（有留空列）', $$('.stcol-x.quiet').length > 0, `${$$('.stcol-x.quiet').length} 列留空`)
  ok('x 轴出现年份标记', $$('.stcol-x.yb').some((x) => /年$/.test(x.textContent)))
  const accCard = $$('.sp-card')[0]
  ok('累计折线写明截断纵轴', accCard && /纵轴自/.test(accCard.querySelector('.sp-s').textContent), accCard && accCard.querySelector('.sp-s').textContent)
  ok('累计折线标出上下界两个数值', accCard && accCard.querySelectorAll('.sp-max').length === 2, accCard && `${accCard.querySelectorAll('.sp-max').length} 个`)
  ok('条形标签宽度自适应', /\.stbar-label\{flex:0 0 clamp\(/.test(cssText))
  ok('数值用等宽数字', /\.st-kpi b\{[^}]*font-variant-numeric:tabular-nums/.test(cssText))

  head('③b 今日节奏卡形状（对照「我的节流河」参考图）')
  const rhy = $('.rhy-card')
  ok('节奏卡排在 KPI 与已读进度之后（v1.3 的阅读顺序：先数再看节奏）',
    !!rhy && !!$('.stats') && $('.stats').children[0].classList.contains('st-cards')
    && $('.stats').children[2] === rhy)
  ok('标题左侧有圆角小 logo', !!$('.rhy-title .rhy-logo'))
  ok('标题右侧是基准值、不是状态徽章', /近 7 天日均/.test(($('.rhy-cap') || {}).textContent || '') && !$('.rhy-head .rhy-badge'))
  ok('河面有天空/水面/水草/水面线（日月已下架，见 v2.9 说明）',
    ['.rhy-sky', '.rhy-water', '.rhy-weed', '.rhy-top'].every((s) => !!$(s))
    && !$('.rhy-sun') && !$('.rhy-halo'))
  ok('补上了水下横波纹', $$('.rhy-ripple').length >= 1, `${$$('.rhy-ripple').length} 条`)
  ok('24 小时活动柱仍保留（没为了像参考图删数据）', /class="rhy-bar"/.test(appText))
  ok('提示行写「点点河面」', /点点河面/.test(($('.rhy-tip') || {}).textContent || ''))
  const stateCss = cssText.match(/\.rhy-state b\{[^}]*\}/)
  ok('状态是图下方的大字行', !!$('.rhy-state b') && !!stateCss && /font-size:18px/.test(stateCss[0]))
  ok('状态行右侧有今日 / 目标数值', /今日 \d+ 次 \/ 目标 \d+ 次/.test(($('.rhy-state') || {}).textContent || ''))
  ok('进度条有真实百分比宽度', /width:\d+%/.test($('.rhy-meter-bar i').getAttribute('style') || ''))
  const lists = $$('.rhy-list')
  ok('智能建议恰好 3 张卡', !!lists[0] && lists[0].querySelectorAll('.rhy-row').length === 3,
    lists[0] ? `${lists[0].querySelectorAll('.rhy-row').length} 张` : '无')
  ok('建议卡是独立白底圆角卡', /\.rhy-row\{[^}]*background:var\(--panel\)/.test(cssText) && /\.rhy-row\{[^}]*box-shadow/.test(cssText))
  ok('异常报告区块仍在', !!lists[1] && lists[1].querySelectorAll('.rhy-row').length >= 1
    && $$('.rhy-sec-t').some((e) => /异常报告/.test(e.textContent)))
  const footTxt = ($('.rhy-foot') || {}).textContent || ''
  ok('底部是给判断的一句话、不是算法口径', /保持|涨水|抬起来|还没落笔/.test(footTxt) && !/折算|按最低位显示/.test(footTxt), footTxt.slice(0, 40))
  const tip0 = $('.rhy-tip').textContent
  const sceneRef = $('#rhy-scene')
  sceneRef.click(); await tick(20)
  ok('点河面翻出一条提示', $('.rhy-tip').textContent !== tip0 && $('.rhy-tip').textContent.length > 4, $('.rhy-tip').textContent.slice(0, 30))
  ok('翻提示不整页重绘（河面还是同一个元素）', $('#rhy-scene') === sceneRef)
  ok('配色全走主题变量（rhy 段无硬编码 hex）',
    !/#([0-9a-f]{3,8})\b/i.test(cssText.slice(cssText.indexOf('.rhy-card{'), cssText.indexOf('html[data-a11y~="motion"] .rhy-tip.pop'))))

  head('④ 养成树（全部收进养成页）')
  await go('#/grow', 120)
  ok('养成页是树 SVG', $$('#gh-avatar .tree-svg').length === 1 && !$('#gh-avatar .pet-svg'))
  ok('树有叶簇', $$('#gh-avatar .tree-leaf').length >= 2, `${$$('#gh-avatar .tree-leaf').length} 簇`)
  ok('标题改成我的创作树', /我的创作树/.test(($('.gh-main h2') || {}).textContent || ''))
  ok('阶段名是生长阶段', /种子|初芽|嫩苗|小树|抽枝|茂叶|花苞|开花|结果|成荫/.test(($('.gh-eyebrow') || {}).textContent || ''))
  ok('v2.6 已收掉浇水按钮', !$('#gh-touch'))
  ok('有打开反向创作中心入口', $$('[data-grow-rc-open]').length >= 2 && /打开反向创作中心/.test($('.gz-actions') ? $('.gz-actions').textContent : ''))
  ok('创作链路四段 + 精简里程碑 6 条', $$('.gz-step').length === 4 && $$('.ach-card').length === 6, `${$$('.gz-step').length} 段 / ${$$('.ach-card').length} 条`)
  ok('全局没有悬浮宠物', !$('#pet') && !$('#pet-body') && !$('#pet-bubble'))
  ok('CSS 里已无 fixed 桌宠', !/\.pet\{position:fixed/.test(cssText))
  ok('源码里已无 paintPet 浮层函数', !/function paintPet\(/.test(appText))
  ok('v2.6 已无浇水函数', !/function treeWater\(/.test(appText) && !/function treeLine\(/.test(appText))
  ok('养成页树结构完整（未因重构丢失）', $$('#gh-avatar .tree-svg').length === 1)

  head('⑤ 创作数据同步（只读 + 批次对账）')
  await go('#/settings', 140)
  const hs = $$('h3').map((h) => h.textContent)
  ok('设置页有「创作数据与同步」卡', hs.some((t) => /创作数据与同步/.test(t)))
  ok('有导入合并回执入口', !!$('#set-ack-import') && !!$('#set-ack-file'))
  const cardTxt = $$('.set-sec').find((s) => /创作数据与同步/.test(s.textContent))?.textContent || ''
  ok('写明只读 / 非实时双向', /只读/.test(cardTxt) && /不是实时双向同步/.test(cardTxt))
  ok('写明安卓自动扫 usage-ack、扫不到可手选（只读目录扫不到回执的盲区靠导入补上）', /自动扫/.test(cardTxt) && /usage-ack/.test(cardTxt) && /手选/.test(cardTxt))
  ok('写明事件不带正文不带次数', /不带正文、不带次数/.test(cardTxt))
  const st = w.__HLB.store
  const file = 'hlb-usage-20261106-ab12cd34.json'
  st.recordUsageBatch({ file, count: 3, hash: 'ab12cd34', at: Date.now(), maxTs: 12345 })
  st.recordUsageBatch({ file, count: 3, hash: 'ab12cd34', at: Date.now(), maxTs: 12345 })
  ok('同文件名重复导出不制造假批次', st.usageBatchSummary().total === 1, `${st.usageBatchSummary().total} 批`)
  ok('新批次默认待确认', st.usageBatchSummary().pending === 1)
  const ack = { file, status: 'ok', appliedAt: Date.now(), accepted: 3, skipped: 0, conflicts: [] }
  const r1 = w.__HLB.importUsageAckText(JSON.stringify(ack))
  ok('回执能对上同名批次', r1.ok && r1.matched)
  ok('回执后状态变已合并', st.usageBatchSummary().acked === 1 && st.usageBatchSummary().pending === 0)

  // v1.1：回执带 hash / received 时要和本机批次对账，不能拿错回执也标已合并
  const badHash = w.__HLB.importUsageAckText(JSON.stringify({ file, status: 'ok', accepted: 3, hash: 'ffffffff', received: 3 }))
  ok('hash 对不上 → 退回待确认', badHash.ok && badHash.row.status === 'warn' && st.usageBatchSummary().acked === 0, badHash.mismatch)
  const badN = w.__HLB.importUsageAckText(JSON.stringify({ file, status: 'ok', accepted: 3, hash: 'ab12cd34', received: 2 }))
  ok('条数对不上 → 退回待确认', badN.ok && badN.row.status === 'warn' && st.usageBatchSummary().acked === 0, badN.mismatch)
  const good = w.__HLB.importUsageAckText(JSON.stringify({ file, status: 'ok', accepted: 3, hash: 'ab12cd34', received: 3 }))
  ok('hash + 条数都对上才标已合并', good.ok && good.verified && st.usageBatchSummary().acked === 1)

  ok('重复导入同一回执不新增批次', (w.__HLB.importUsageAckText(JSON.stringify(ack)), st.usageBatchSummary().total === 1))
  const r2 = w.__HLB.importUsageAckText(JSON.stringify({ file: 'usage-ack/unknown.json', status: 'ok', accepted: 1 }))
  ok('陌生回执补记而不假装匹配', r2.ok && !r2.matched)
  ok('坏 JSON 不抛异常', w.__HLB.importUsageAckText('{oops').ok === false)
  ok('使用事件幂等（同键不重复）', (() => {
    const ev = { draftId: 'd-test', cardIds: ['b', 'a'], mode: 'copy', ts: 1000 }
    st.pushUsageEvent(ev); st.pushUsageEvent(ev)
    return st.loadUsageEvents().filter((x) => x.draftId === 'd-test').length === 1
  })())
  ok('cardIds 去重且字典序', (() => {
    const e = st.loadUsageEvents().find((x) => x.draftId === 'd-test')
    return e && e.cardIds.join(',') === 'a,b'
  })())
  ok('清空只删导出时刻之前的', (() => {
    const before = st.loadUsageEvents().length
    st.clearUsageEvents(1001)
    return st.loadUsageEvents().length === before - 1
  })())
  ok('导出信封只带事件不带正文/聚合值', (() => {
    const seg = appText.slice(appText.indexOf('function exportUsageEvents'), appText.indexOf('function confirmClearUsageQueue'))
    return /source: 'app'/.test(seg) && !/usageCount|content:/.test(seg)
  })())
  ok('能读到原生扫描器源码（真源 / 交付副本两种布局）', scannerText.length > 0)
  ok('原生层没有写文件通道（SAF 只读）',
    !/openOutputStream|createDocument|deleteDocument/.test(scannerText) && !/openOutputStream/.test(bridgeText))
  ok('桥里不写镜像目录', !/writeSnapshot|saveSnapshot/.test(bridgeText))

  head('⑥ 清空已导出的风险提示')
  st.pushUsageEvent({ draftId: 'd-risk', cardIds: ['x'], mode: 'copy', ts: Date.now() })
  st.markUsageExported(Date.now() + 1)
  st.recordUsageBatch({ file: 'hlb-usage-20261106-ffff0000.json', count: 1, hash: 'ffff0000', at: Date.now(), maxTs: Date.now() })
  await go('#/draft', 140)
  const clr = $('#dw-usage-clear')
  ok('清空按钮在有已导出记录时可用', !!clr && !clr.disabled)
  if (clr && !clr.disabled) {
    clr.click(); await tick(40)
    ok('确认框点出未确认批次风险', /没导入过合并回执|待确认/.test(($('.dw-warn') || {}).textContent || ''), (($('.dw-warn') || {}).textContent || '').slice(0, 60))
    ok('确认框仍保留「算了」', /算了/.test((w.document.querySelector('.dw-confirm-ops') || {}).textContent || ''))
  }
  head('⑦ 缓存 P1：演示不落盘 / IDB 失败回退 / 喜欢不再误删 / SW 清单')
  ok('SW 外壳含 icons.js', /'\.\/src\/icons\.js'/.test(swText))
  ok('演示样例不写本机副本', (() => {
    const seg = appText.slice(appText.indexOf('const sv = isDemo'), appText.indexOf('S.persisted = sv.persisted'))
    return /\? \{ persisted: false/.test(seg) && /: store\.saveSnapshot\(text,/.test(seg)
  })())
  ok('IDB 写失败会回退 localStorage 并回执真实结果',
    /fallbackLS/.test(storeText) && /pending: true/.test(storeText) && /persisted: false,[\s\S]{0,120}localStorage/.test(storeText))
  ok('换快照只淘汰孤儿上限，不再按本轮 blocks 删喜欢',
    (() => {
      const seg = appText.slice(appText.indexOf('function pruneLikes'), appText.indexOf('function readFile'))
      return /store\.pruneLikes\(snap\)/.test(seg) && !/setLike\(id, 0\)/.test(seg)
    })())
  // 行为验证：一份不含该 id 的新快照进来，喜欢应保留（以前会被 setLike(id,0) 清掉）
  st.setLike('ghost-keep-1', 1)
  w.__HLB.ingestText(snapText, 'verify.json', false)
  ok('换快照后孤儿喜欢仍保留', st.likeLevel('ghost-keep-1') === 1)

  head('⑧ 缓存 P2/P3：前台重读 / 待授权 / 清除含 IDB / 队列丢弃计数')
  ok('切回前台自动重扫（20s 节流）',
    /function foregroundRescan/.test(appText) && /document\.hidden\) \{ store\.flushCiteLog\(\); return \}[\s\S]{0,80}foregroundRescan\(\)/.test(appText))
  ok('权限 prompt 不再伪装已连接', /authPending/.test(appText) && /待授权 · 仓库目录/.test(appText))
  ok('清除本机数据连 IndexedDB 一起清',
    /await store\.clearAll\(\)/.test(appText) && /deleteDatabase\(IDB_NAME\)/.test(appText))
  ok('队列挤掉事件有计数与可见提示',
    /USAGE_DROP_KEY/.test(storeText) && /loadUsageDropped/.test(appText) && /条最早事件被挤掉/.test(appText))
  ok('手机回执可多选批量导入',
    /id="set-ack-file"[^>]*multiple/.test(appText) && /const files = Array\.from/.test(appText))

  ok('无未捕获错误', env.errors.length === 0, env.errors.slice(0, 2).join(' | '))

  out.push('', `—— 结果：**${pass} 通过 / ${fail} 失败**`)
  console.log(out.join('\n'))
  env.w.close()
  process.exit(fail ? 1 : 0)
})().catch((e) => { console.error(e); process.exit(1) })
