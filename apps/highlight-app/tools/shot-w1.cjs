'use strict'
/* 工作台 1.0 实拍（豆包工作）：Edge headless + 原生 CDP，不依赖额外包。
   用法：node tools/shot-w1.cjs [输出目录]
   说明：演示快照库文档原始 ctime 距今几个月，直接画本周/上周新增曲线会全为 0；
        脚本仅在浏览器内存中注入本周/上周 ctime 样本与丰富收藏示例，不改 sample 磁盘文件。 */
const fs = require('node:fs')
const path = require('node:path')
const { spawn } = require('node:child_process')

const ROOT = path.join(__dirname, '..')
const OUT = process.argv[2] || path.join(ROOT, '交付', '工作台App-1.0', '预览')
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const BASE = 'file:///' + path.join(ROOT, 'highlight-app.html').replace(/\\/g, '/').replace(/[^\x00-\x7F]/g, (c) => encodeURIComponent(c)) + '?noguide=1'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function connect(wsUrl) {
  const ws = new WebSocket(wsUrl)
  let seq = 0
  const pending = new Map()
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(String(ev.data))
    if (msg.id && pending.has(msg.id)) {
      const { res, rej } = pending.get(msg.id)
      pending.delete(msg.id)
      if (msg.error) rej(new Error(msg.error.message)); else res(msg.result)
    }
  })
  const ready = new Promise((res, rej) => {
    ws.addEventListener('open', res)
    ws.addEventListener('error', () => rej(new Error('ws error: connect failed')))
  })
  return {
    ready,
    send(method, params) {
      return new Promise((res, rej) => {
        const id = ++seq
        pending.set(id, { res, rej })
        ws.send(JSON.stringify({ id, method, params: params || {} }))
      })
    },
    close() { try { ws.close() } catch (e) {} },
  }
}

async function launch() {
  const port = 10400 + Math.floor(Math.random() * 800)
  const prof = path.join(require('node:os').tmpdir(), 'edge-shot-w1-' + Date.now())
  const proc = spawn(EDGE, [
    '--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check',
    '--remote-debugging-port=' + port, '--user-data-dir=' + prof, '--window-size=1280,1000', 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] })
  let err = ''
  proc.stderr.on('data', (b) => { err += String(b) })
  for (let i = 0; i < 60; i++) {
    await sleep(150)
    try {
      const r = await fetch(`http://127.0.0.1:${port}/json/list`)
      const list = await r.json()
      const page = list.find((t) => t.type === 'page')
      if (page && page.webSocketDebuggerUrl) return { proc, wsUrl: page.webSocketDebuggerUrl }
    } catch (e) {}
  }
  try { proc.kill() } catch (e) {}
  throw new Error('Edge CDP 未就绪：' + err.slice(-300))
}

// 在浏览器内存里准备：① 确保加载演示快照；② 注入本周/上周 ctime 分布样本与文档变动样本；
// ③ 补足喜欢文档 8 条、大纲收藏 10 条（跨 3 分组 5 篇文档，含层级/进度/备注）用于展示新交互。
const LIB_DEMO_JS = `(() => {
  const H = window.__HLB
  if (!H.S.snap && window.__HLB_DEMO_SNAPSHOT__) H.ingestText(JSON.stringify(window.__HLB_DEMO_SNAPSHOT__), 'demo-snapshot.json')
  const s = H.S.snap
  if (!s) return 'no-snap'
  const DAY = 86400000
  const now = Date.now()
  const dNow = new Date(now); dNow.setHours(0,0,0,0)
  const mon0 = dNow.getTime() - ((dNow.getDay() + 6) % 7) * DAY
  const todayDow = Math.min(6, Math.max(0, Math.round((dNow.getTime() - mon0) / DAY)))
  const lastCounts = [5, 3, 7, 4, 6, 2, 4]
  const curPattern = [7, 5, 9, 6, 8, 4, 3]
  const allPool = (s.library && Array.isArray(s.library.docs) && s.library.docs.length ? s.library.docs : (s.files || []))
  const seenPath = new Set()
  const pool = []
  for (const d of allPool.concat(s.files || [])) {
    if (d && d.path && !seenPath.has(d.path)) { seenPath.add(d.path); pool.push(d) }
  }
  const mkTimes = []
  for (let d = 0; d < 7; d++) for (let n = 0; n < lastCounts[d]; n++) mkTimes.push(mon0 - 7*DAY + d*DAY + (8*60 + (n*17)%9*60 + n*13) * 60000)
  const curCnt = []
  for (let d = 0; d <= todayDow; d++) curCnt.push(curPattern[d])
  const curTimes = []
  for (let d = 0; d <= todayDow; d++) for (let n = 0; n < curCnt[d]; n++) {
    const t = mon0 + d*DAY + (7*60 + n*19 + d*11) * 60000
    curTimes.push(d === todayDow ? Math.min(t, now - 15*60000 - (curCnt[d] - n)*300000) : t)
  }
  const allC = mkTimes.concat(curTimes)
  const timeMap = new Map()
  allC.forEach((ct, idx) => {
    const src = pool[idx]
    if (!src) return
    timeMap.set(src.path, { ctime: ct, mtime: Math.min(now - 120000, ct + (idx % 3 === 0 ? DAY : 5400000)) })
  })
  const applyArr = (arr) => {
    if (!Array.isArray(arr)) return
    for (const d of arr) { if (d && timeMap.has(d.path)) { const t = timeMap.get(d.path); d.ctime = t.ctime; d.mtime = t.mtime } }
  }
  applyArr(s.files)
  if (s.library) applyArr(s.library.docs)
  if (!s.library) s.library = { docs: s.files || [] }
  return { total: pool.length, curNew: curTimes.length, lastNew: mkTimes.length }
})()`

// 收藏示例补充（仅当演示快照收藏条数偏少时补到适合展示筛选/分组的规模）
const FAV_OL_DEMO_JS = `(() => {
  const s = window.__HLB.S.snap
  if (!s || !s.library) return false
  const now = Date.now()
  const extrasFav = [
    { path: '阅读/注意力与心流研究.md', name: '注意力与心流研究.md', source: 'bookmark', readState: '未读', blockCount: 12, mtime: now - 3600000*5, excerpt: '心流体验发生时，自我意识暂时消退，注意力高度集中于当前任务本身。' },
    { path: '写作/卡片盒笔记法实践.md', name: '卡片盒笔记法实践.md', source: 'both', readState: '在读', blockCount: 8, mtime: now - 3600000*9, excerpt: '闪念笔记必须在两天内处理成永久笔记，并链接到已有的知识脉络。' },
    { path: '项目/工作台改版记录.md', name: '工作台改版记录.md', source: 'favorite-block', readState: '未读', blockCount: 21, mtime: now - 3600000*26, excerpt: '外部 App 从单高亮块阅读器升级成工作台 1.0 配套入口。' },
    { path: '阅读/习惯回路拆解.md', name: '习惯回路拆解.md', source: 'bookmark', readState: '已读', blockCount: 6, mtime: now - 3600000*50, excerpt: '提示、渴求、反应、奖赏四步回路决定了习惯的自动化程度。' },
  ]
  if (s.library.favoriteDocs.length < 5) s.library.favoriteDocs = s.library.favoriteDocs.concat(extrasFav)
  const extrasOl = [
    { id: 'ob-x1', filePath: '阅读/注意力与心流研究.md', fileName: '注意力与心流研究.md', title: '一、心流模型的九个特征', displayName: '一、心流模型的九个特征', groupPath: ['论文', '待读', '精读'], level: 2, readState: 'unread', progress: 20, wordCount: 3200, note: '重点看自主性与即时反馈两节', updatedAt: now - 7200000 },
    { id: 'ob-x2', filePath: '阅读/注意力与心流研究.md', fileName: '注意力与心流研究.md', title: '2.1 技能与挑战平衡', displayName: '2.1 技能与挑战平衡', groupPath: ['论文', '待读', '精读'], level: 3, readState: 'reading', progress: 60, wordCount: 1800, note: '', updatedAt: now - 3600000 },
    { id: 'ob-x3', filePath: '阅读/注意力与心流研究.md', fileName: '注意力与心流研究.md', title: '三、实验局限与展望', displayName: '三、实验局限与展望', groupPath: ['论文', '待读', '精读'], level: 2, readState: 'unread', progress: null, wordCount: 1400, note: '', updatedAt: now - 5400000 },
    { id: 'ob-x4', filePath: '写作/卡片盒笔记法实践.md', fileName: '卡片盒笔记法实践.md', title: '步骤三：建立反向链接', displayName: '步骤三：建立反向链接', groupPath: ['方法', '笔记系统'], level: 3, readState: 'done', progress: 100, wordCount: 2200, note: '已结合闪念实践跑通', updatedAt: now - 86400000 },
    { id: 'ob-x5', filePath: '写作/卡片盒笔记法实践.md', fileName: '卡片盒笔记法实践.md', title: '常见误区：收藏家谬误', displayName: '常见误区：收藏家谬误', groupPath: ['方法', '笔记系统'], level: 3, readState: 'reading', progress: 40, wordCount: 1600, note: '', updatedAt: now - 4000000 },
    { id: 'ob-x6', filePath: '项目/工作台改版记录.md', fileName: '工作台改版记录.md', title: '里程碑：工作台 1.0', displayName: '里程碑：工作台 1.0', groupPath: ['工作', '项目复盘'], level: 2, readState: 'done', progress: 100, wordCount: 980, note: '', updatedAt: now - 2000000 },
  ]
  if (s.library.outlineBookmarks.length < 6) s.library.outlineBookmarks = s.library.outlineBookmarks.concat(extrasOl)
  window.__HLB.render()
  return { fav: s.library.favoriteDocs.length, ol: s.library.outlineBookmarks.length }
})()`

async function capture(cdp, opts) {
  const { file, width, height, mobile, hash, theme, viewportOnly, cardSel, evalJs, seedRhythm, keepTabs } = opts
  const hsh = hash || '#/library'
  const sel = hsh.indexOf('library') >= 0 ? '.lib-page' : hsh.indexOf('/me') >= 0 ? '.me-page' : hsh.indexOf('rhythm') >= 0 ? '.rt-page' : '.dt'
  await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: mobile ? 2 : 1, mobile: !!mobile })
  if (mobile) await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true }).catch(() => {})

  await cdp.send('Page.navigate', { url: BASE + '&_=' + Date.now() + hsh })
  for (let i = 0; i < 60; i++) {
    await sleep(120)
    const r = await cdp.send('Runtime.evaluate', { expression: `!!(window.__HLB && document.querySelector(${JSON.stringify(sel)}))`, returnByValue: true }).catch(() => null)
    if (r && r.result && r.result.value) break
  }
  await sleep(350)

  const preJs = (seedRhythm ? SEED_JS + '\n' : '') +
    `HL.store.saveSettings({ theme: ${JSON.stringify(theme || 'page')} });` +
    LIB_DEMO_JS + '\n' + FAV_OL_DEMO_JS
  await cdp.send('Runtime.evaluate', { expression: preJs, returnByValue: true })
  await cdp.send('Page.reload', { ignoreCache: false })
  await sleep(450)
  for (let i = 0; i < 60; i++) {
    await sleep(120)
    const r = await cdp.send('Runtime.evaluate', { expression: `!!(window.__HLB && document.querySelector(${JSON.stringify(sel)}))`, returnByValue: true }).catch(() => null)
    if (r && r.result && r.result.value) break
  }
  await sleep(400)

  // 重载后快照回退为默认时间戳，再跑一次内存注入并强制重绘
  const inj = await cdp.send('Runtime.evaluate', {
    expression: `(() => { const r1 = ${LIB_DEMO_JS}; const r2 = ${FAV_OL_DEMO_JS}; if (location.hash !== ${JSON.stringify(hsh)}) location.hash = ${JSON.stringify(hsh)}; window.__HLB.render(); return { r1, r2 }; })()`,
    returnByValue: true,
  })
  await sleep(450)
  await cdp.send('Runtime.evaluate', {
    expression: `document.querySelectorAll('#toast,[class*="toast"]').forEach((t) => { t.style.visibility = 'hidden' });`,
  }).catch(() => {})
  if (evalJs) {
    const r = await cdp.send('Runtime.evaluate', { expression: evalJs, returnByValue: true }).catch((e) => ({ exceptionDetails: e }))
    if (r && r.exceptionDetails) console.log('eval exception', file, JSON.stringify(r.exceptionDetails).slice(0, 200))
    await sleep(450)
  }
  await cdp.send('Runtime.evaluate', {
    expression: `(function(){
      var old = document.getElementById('__shotNoTabs'); if (old) old.remove();
      ${keepTabs ? '' : "var s = document.createElement('style'); s.id = '__shotNoTabs'; s.textContent = '#tabs,#mobnav{display:none !important}" + (cardSel ? "#mobhead{display:none !important}" : '') + "'; document.head.appendChild(s); window.scrollTo(0,0);"}
      return true;
    })()`,
  }).catch(() => {})
  await sleep(220)
  const m = await cdp.send('Runtime.evaluate', {
    expression: `(() => { const de = document.documentElement; return { scrollH: de.scrollHeight, scrollW: de.scrollWidth, clientW: de.clientWidth, innerW: innerWidth, navTxt: Array.from(document.querySelectorAll('#mobnav .mnb-t')).map(e => ({ t: e.textContent, sw: e.scrollWidth, cw: e.clientWidth })) } })()`,
    returnByValue: true,
  })
  const info = m.result.value
  let clip
  if (cardSel) {
    const b = await cdp.send('Runtime.evaluate', {
      expression: `(() => { window.scrollTo(0,0); document.querySelectorAll('main,#main,.main').forEach(n => { n.scrollTop = 0 }); const el = document.querySelector(${JSON.stringify(cardSel)}); if (!el) return null; const r = el.getBoundingClientRect(); return { x: Math.max(0, r.left + scrollX), y: Math.max(0, r.top + scrollY), w: r.width, h: r.height } })()`,
      returnByValue: true,
    })
    if (!b.result.value) throw new Error('cardSel 未找到: ' + cardSel)
    await sleep(180)
    const r = b.result.value
    clip = { x: Math.max(0, r.x - 6), y: Math.max(0, r.y - 6), width: r.w + 12, height: r.h + 12, scale: 1 }
  } else {
    const hh = viewportOnly ? height : Math.min(6800, Math.max(height, info.scrollH))
    clip = { x: 0, y: 0, width, height: hh, scale: 1 }
  }
  const png = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: true, clip })
  fs.mkdirSync(OUT, { recursive: true })
  fs.writeFileSync(path.join(OUT, file), Buffer.from(png.data, 'base64'))
  const overflowInfo = (info.navTxt || []).filter((x) => x.sw > x.cw + 1).map((x) => x.t + ':' + x.sw + '/' + x.cw).join(',')
  console.log('shot', file, `w=${Math.round(clip.width)} h=${Math.round(clip.height)} pageOverflowX=${info.scrollW > info.innerW} navTextClip=[${overflowInfo}]`)
}

const SEED_JS = `(() => {
  Object.keys(localStorage).filter(k => k.indexOf('hlb:rhythm:') === 0).forEach(k => localStorage.removeItem(k))
  const st = HL.screentime
  const rs = HL.rhythmStore.createStore(localStorage)
  const now = Date.now()
  const todayKey = st.dayKeyOf(now)
  const monthKey = todayKey.slice(0, 7)
  const mi = st.monthInfo(monthKey)
  const todayDay = Number(todayKey.slice(8, 10))
  const labels = { 'com.tencent.mm': '微信', 'com.ss.android.ugc.aweme': '抖音', 'com.xiaohongshu.main': '小红书', 'com.android.browser': '浏览器', 'com.miui.notes': '小米笔记' }
  const pkgs = ['com.tencent.mm', 'com.ss.android.ugc.aweme', 'com.xiaohongshu.main', 'com.android.browser', 'com.miui.notes']
  const MIN = 60000
  const evs = []
  const mkSessions = (k, totalMin, maxEndMs) => {
    const d0 = st.dayStartMs(k)
    let t = d0 + (7 * 60 + 40) * MIN, left = totalMin, seg = 0
    while (left > 8) {
      const dur = Math.min(left, 14 + ((seg * 11 + totalMin) % 23))
      const end = Math.min(t + dur * MIN, maxEndMs)
      if (end <= t + 60000) break
      evs.push([t, 15, ''], [t, 18, ''], [t, 1, pkgs[(seg * 3) % pkgs.length]])
      const mid = Math.min(end - 60000, t + Math.floor((end - t) * 0.55))
      if (mid > t + 120000) evs.push([mid, 2, pkgs[(seg * 3) % pkgs.length]], [mid + 10000, 1, pkgs[(seg + 2) % pkgs.length]])
      evs.push([end, 2, pkgs[(seg + (mid > t + 120000 ? 2 : 0)) % pkgs.length]], [end, 16, ''])
      left -= Math.round((end - t) / MIN)
      t = end + (6 + (seg % 5)) * MIN
      seg++
      if (seg > 40) break
    }
  }
  const anchors = {}, baseU = [], st0 = st.defaultSettings(), cap = 480
  const pat = d => (d % 7 === 0 ? 450 : (d % 3 === 0 ? 385 : (d % 5 === 0 ? 325 : 225 + ((d * 19) % 40))))
  for (let d = 1; d < todayDay; d++) baseU[d] = pat(d)
  let bestDelta = 0, bestM = 6400, bestScore = 1e9
  for (const M of [4600, 5200, 5800, 6400, 7000, 7600, 8400, 9200, 10000]) {
    for (let delta = -140; delta <= 120; delta += 2) {
      let R = M, C = 0
      for (let d = 1; d < todayDay; d++) {
        const u = Math.max(60, baseU[d] + delta), g = Math.floor(R / (mi.daysInMonth - d + 1)); R -= g
        if (u <= g) { const toC = Math.min(g - u, Math.max(0, cap - C)); C += toC; R += (g - u) - toC }
        else { const over = u - g, tc = Math.min(C, over); C -= tc; R -= (over - tc) }
      }
      const gToday = Math.floor(R / Math.max(1, mi.daysInMonth - todayDay + 1)), upPct = (R / M) * 100
      const score = Math.abs(C - 290) * 1.5 + Math.abs(gToday - 370) + Math.abs(upPct - 45) * 18
      if (score < bestScore) { bestScore = score; bestDelta = delta; bestM = M }
    }
  }
  for (let d = 1; d < todayDay; d++) {
    const k = monthKey + '-' + String(d).padStart(2, '0'), u = Math.max(60, baseU[d] + bestDelta)
    anchors[k] = u
    mkSessions(k, u, st.dayStartMs(k) + 22 * 3600000)
  }
  const rsTempDays = {}
  Object.keys(anchors).forEach((k) => { rsTempDays[k] = { hasData: true, metricMs: anchors[k] * MIN } })
  const estToday = st.monthSettlement(rsTempDays, monthKey, st0, todayKey, {})
  mkSessions(todayKey, Math.min(230, Math.round((estToday.today.grantMs / MIN) * 0.5)), now - 6 * MIN)
  rs.ingestEvents(evs, 'native', labels, now)
  rs.saveSettings({ metric: 'effective', budgetWeekdayMin: 300, budgetWeekendMin: 300, poolMonthTotalMin: bestM, poolCarryCapMin: 480 })
  Object.keys(anchors).forEach((k) => rs.setAnchor(k, anchors[k]))
  rs.saveMeta({ lastIngestAt: now - 3 * 60000, lastSource: 'native' })
  rs.removePoolSnap(todayKey)
  return true
})()`

;(async () => {
  fs.mkdirSync(OUT, { recursive: true })
  const { proc, wsUrl } = await launch()
  const cdp = connect(wsUrl)
  await cdp.ready
  try {
    await cdp.send('Page.enable')
    await cdp.send('Runtime.enable')

    await capture(cdp, { file: '01-移动端-数据页与底部6项导航-纸页.png', width: 390, height: 844, mobile: true, hash: '#/data', theme: 'page', viewportOnly: true, keepTabs: true })
    await capture(cdp, { file: '02-移动端-我的个人中心首屏-纸页.png', width: 390, height: 844, mobile: true, hash: '#/me', theme: 'page', viewportOnly: true, keepTabs: true })
    await capture(cdp, { file: '03-移动端-我的个人中心整页-墨夜.png', width: 390, height: 844, mobile: true, hash: '#/me', theme: 'night', keepTabs: false })
    await capture(cdp, { file: '04-移动端-文档与大纲首屏-趋势与6项底栏.png', width: 390, height: 844, mobile: true, hash: '#/library', theme: 'page', viewportOnly: true, keepTabs: true })
    await capture(cdp, { file: '05-移动端-文档变动与本周上周新增趋势卡-近景.png', width: 390, height: 844, mobile: true, hash: '#/library', theme: 'page', cardSel: '.lib-page > .lb-card' })
    await capture(cdp, { file: '06-移动端-喜欢与大纲收藏筛选扩充-近景.png', width: 390, height: 844, mobile: true, hash: '#/library', theme: 'page', cardSel: '.dt-prefs' })
    await capture(cdp, {
      file: '07-移动端-大纲收藏按文档分组视图-近景.png', width: 390, height: 844, mobile: true, hash: '#/library', theme: 'page', cardSel: '.dt-prefcol:last-child',
      evalJs: `document.querySelector('[data-lb-ol-view="doc"]').click()`,
    })
    await capture(cdp, {
      file: '08-移动端-文档变动与收藏口径详情抽屉.png', width: 390, height: 844, mobile: true, hash: '#/library', theme: 'page', viewportOnly: true, keepTabs: true,
      evalJs: `window.scrollTo(0,0); document.querySelector('[data-lb-trend-help]').click(); const bd = document.querySelector('#drawer-body'); if (bd) bd.scrollTop = 0`,
    })
    await capture(cdp, { file: '09-窄屏320-文档与大纲趋势与6项底栏.png', width: 320, height: 760, mobile: true, hash: '#/library', theme: 'page', viewportOnly: true, keepTabs: true })
    await capture(cdp, { file: '10-窄屏320-我的个人中心.png', width: 320, height: 760, mobile: true, hash: '#/me', theme: 'page', viewportOnly: true, keepTabs: true })
    await capture(cdp, { file: '11-移动端-文档与大纲首屏-墨夜.png', width: 390, height: 844, mobile: true, hash: '#/library', theme: 'night', viewportOnly: true, keepTabs: true })
    await capture(cdp, { file: '12-移动端-文档与大纲趋势-玻璃主题.png', width: 390, height: 844, mobile: true, hash: '#/library', theme: 'glass', cardSel: '.lib-page > .lb-card' })
    await capture(cdp, { file: '13-移动端-健康管理页与底栏.png', width: 390, height: 844, mobile: true, hash: '#/rhythm', theme: 'page', viewportOnly: true, keepTabs: true, seedRhythm: true })
    await capture(cdp, { file: '14-桌面端-文档与大纲整页-日报.png', width: 1280, height: 1000, mobile: false, hash: '#/library', theme: 'news', keepTabs: false })
    await capture(cdp, { file: '15-桌面端-我的个人中心-纸页.png', width: 1280, height: 1000, mobile: false, hash: '#/me', theme: 'page', viewportOnly: true, keepTabs: false })
  } finally {
    cdp.close()
    try { proc.kill() } catch (e) {}
  }
  console.log('all shots done →', OUT)
})().catch((e) => { console.error(e); process.exit(1) })
