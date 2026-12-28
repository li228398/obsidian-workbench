'use strict'
/* v3.3 打卡月历 + 双层蓄水池 实拍（零依赖）：Edge headless + 原生 CDP。
   用法：node tools/shot-v33.cjs [输出目录] */
const fs = require('node:fs')
const path = require('node:path')
const { spawn } = require('node:child_process')

const ROOT = path.join(__dirname, '..')
const OUT = process.argv[2] || path.join(ROOT, '交付', '高亮块App-v3.3', '预览')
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
  const port = 9700 + Math.floor(Math.random() * 300)
  const prof = path.join(require('node:os').tmpdir(), 'edge-shot33-' + Date.now())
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
      if (page && page.webSocketDebuggerUrl) return { proc, prof, wsUrl: page.webSocketDebuggerUrl }
    } catch (e) {}
  }
  try { proc.kill() } catch (e) {}
  throw new Error('Edge CDP 未就绪：' + err.slice(-300))
}

// 精确事件 + 精确锚点双保险：过去日用锚点固定分钟数（自校准储蓄池约 6.5h、今日放出约 7h），
// 今天用真实事件流生成约 52% 今日水杯用量，日历 25+ 天自动盖章 + 2 天手动补签 + 少量未达标。
const SEED_JS = `(() => {
  Object.keys(localStorage).filter(k => k.indexOf('hlb:rhythm:') === 0).forEach(k => localStorage.removeItem(k))
  const st = HL.screentime
  const rs = HL.rhythmStore.createStore(localStorage)
  const now = Date.now()
  const todayKey = st.dayKeyOf(now)
  const monthKey = todayKey.slice(0, 7)
  const mi = st.monthInfo(monthKey)
  const todayDay = Number(todayKey.slice(8, 10))
  const labels = {
    'com.tencent.mm': '微信', 'com.ss.android.ugc.aweme': '抖音', 'com.xiaohongshu.main': '小红书',
    'com.android.browser': '浏览器', 'com.miui.notes': '小米笔记', 'com.google.android.apps.books': '阅读',
  }
  const pkgs = ['com.tencent.mm', 'com.ss.android.ugc.aweme', 'com.xiaohongshu.main', 'com.android.browser', 'com.miui.notes']
  const MIN = 60000
  const evs = []
  const mkSessions = (k, totalMin, maxEndMs) => {
    const d0 = st.dayStartMs(k)
    let t = d0 + (7 * 60 + 40) * MIN
    let left = totalMin
    let seg = 0
    while (left > 8) {
      const dur = Math.min(left, 14 + ((seg * 11 + totalMin) % 23))
      const end = Math.min(t + dur * MIN, maxEndMs)
      if (end <= t + 60000) break
      evs.push([t, 15, ''], [t, 18, ''], [t, 1, pkgs[(seg * 3) % pkgs.length]])
      const mid = Math.min(end - 60000, t + Math.floor((end - t) * 0.55))
      if (mid > t + 120000) {
        evs.push([mid, 2, pkgs[(seg * 3) % pkgs.length]], [mid + 10000, 1, pkgs[(seg + 2) % pkgs.length]])
      }
      evs.push([end, 2, pkgs[(seg + (mid > t + 120000 ? 2 : 0)) % pkgs.length]], [end, 16, ''])
      left -= Math.round((end - t) / MIN)
      t = end + (6 + (seg % 5)) * MIN
      seg++
      if (seg > 40) break
    }
  }
  const anchors = {}
  const baseU = []
  for (let d = 1; d < todayDay; d++) {
    const pat = d % 7 === 0 ? 470 : (d % 6 === 3 ? 370 : (d % 4 === 0 ? 320 : 250 + ((d * 19) % 45)))
    baseU[d] = pat
  }
  // 用同样的双层结算规则模拟历史重放，自校准整体偏移 delta，让结余储蓄落在 6.2~7.4h、今日放出落在 5.8~8h
  const st0 = st.defaultSettings()
  const cap = st0.poolCarryCapMin
  let bestDelta = 0, bestScore = 1e9
  for (let delta = -140; delta <= 120; delta += 2) {
    let R = st0.poolMonthTotalMin, C = 0
    for (let d = 1; d < todayDay; d++) {
      const k = monthKey + '-' + String(d).padStart(2, '0')
      const u = Math.max(60, baseU[d] + delta)
      const g = Math.floor(R / (mi.daysInMonth - d + 1))
      R -= g
      if (u <= g) { const toC = Math.min(g - u, Math.max(0, cap - C)); C += toC; R += (g - u) - toC }
      else { const over = u - g; const tc = Math.min(C, over); C -= tc; R -= (over - tc) }
    }
    const gToday = Math.floor(R / (mi.daysInMonth - todayDay + 1))
    const score = Math.abs(C - 395) * 2 + Math.abs(gToday - 420)
    if (score < bestScore) { bestScore = score; bestDelta = delta }
  }
  for (let d = 1; d < todayDay; d++) {
    const k = monthKey + '-' + String(d).padStart(2, '0')
    const u = Math.max(60, baseU[d] + bestDelta)
    anchors[k] = u
    mkSessions(k, u, st.dayStartMs(k) + 22 * 3600000)
  }
  // 今天真实事件用量：目标取稍后今日放出的 50%（先估算今日 grant 再生成事件）
  const rsTempDays = {}
  Object.keys(anchors).forEach((k) => { rsTempDays[k] = { hasData: true, metricMs: anchors[k] * MIN } })
  const estToday = st.monthSettlement(rsTempDays, monthKey, st0, todayKey, {})
  const todayTargetMin = Math.round((estToday.today.grantMs / MIN) * 0.52)
  mkSessions(todayKey, todayTargetMin, now - 6 * MIN)

  rs.ingestEvents(evs, 'native', labels, now)
  rs.saveSettings({ metric: 'effective', budgetWeekdayMin: 360, budgetWeekendMin: 360, poolMonthTotalMin: 9000, poolCarryCapMin: 480 })
  Object.keys(anchors).forEach((k) => rs.setAnchor(k, anchors[k]))
  // 两天手动补签（其中 1 天原本超预算 miss → 手动补签盖章 done-manual）
  const overKey = monthKey + '-' + String(Math.min(todayDay - 1, Math.max(2, 7))).padStart(2, '0')
  const overKey2 = monthKey + '-' + String(Math.min(todayDay - 1, Math.max(3, 14))).padStart(2, '0')
  rs.setManualCheckIn(overKey, 'done', now - 3600000)
  rs.setManualCheckIn(overKey2, 'done', now - 1800000)
  rs.saveMeta({ lastIngestAt: now - 3 * 60000, lastSource: 'native' })
  rs.removePoolSnap(todayKey)
  return { bestDelta, todayTargetMin }
})()`

async function capture(cdp, opts) {
  const { file, width, height, mobile, hash, theme, viewportOnly, cardSel, evalJs, waitSel, seed, keepTabs } = opts
  const hsh = hash || '#/rhythm'
  const sel = waitSel || '.rt-page'
  await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: mobile ? 2 : 1, mobile: !!mobile })
  if (mobile) await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true }).catch(() => {})

  const waitReady = async () => {
    for (let i = 0; i < 60; i++) {
      await sleep(120)
      const r = await cdp.send('Runtime.evaluate', {
        expression: `!!(window.__HLB && document.querySelector(${JSON.stringify(sel)}))`,
        returnByValue: true,
      }).catch(() => null)
      if (r && r.result && r.result.value) return true
    }
    return false
  }

  await cdp.send('Page.navigate', { url: BASE + '&_=' + Date.now() + hsh })
  await waitReady()
  await sleep(250)

  if (seed) {
    // 写入干净种子到 localStorage，再整页 reload 让 App 单例 rhythmStore 启动时一次性读取，保证各卡同源
    await cdp.send('Runtime.evaluate', {
      expression: SEED_JS + `; HL.store.saveSettings({ theme: ${JSON.stringify(theme || 'page')} }); true`,
      returnByValue: true,
    })
    await cdp.send('Page.reload', { ignoreCache: false })
    await sleep(400)
    await waitReady()
    await sleep(500)
  } else if (theme) {
    const curTheme = await cdp.send('Runtime.evaluate', { expression: `HL.store.loadSettings().theme`, returnByValue: true })
    if (curTheme.result.value !== theme) {
      await cdp.send('Runtime.evaluate', { expression: `HL.store.saveSettings({ theme: ${JSON.stringify(theme)} })` })
      await cdp.send('Page.reload')
      await sleep(400)
      await waitReady()
      await sleep(300)
    }
  }
  if (!seed) {
    await cdp.send('Runtime.evaluate', { expression: `if (location.hash !== ${JSON.stringify(hsh)}) location.hash = ${JSON.stringify(hsh)}; else window.__HLB.render()` })
    await sleep(350)
  }

  await cdp.send('Runtime.evaluate', {
    expression: `document.querySelectorAll('#toast,[class*="toast"]').forEach((t) => { t.style.visibility = 'hidden' });`,
  }).catch(() => {})
  if (evalJs) {
    const r = await cdp.send('Runtime.evaluate', { expression: evalJs, returnByValue: true }).catch((e) => ({ exceptionDetails: e }))
    if (r && r.exceptionDetails) console.log('eval exception', file, JSON.stringify(r.exceptionDetails).slice(0, 220))
    await sleep(420)
  }
  // 按快门前最后注入样式表，防 app 延迟重绘恢复内联样式导致 fixed 底栏串进元素裁切
  await cdp.send('Runtime.evaluate', {
    expression: `(function(){
      var old = document.getElementById('__shotNoTabs'); if (old) old.remove();
      ${keepTabs ? '' : "var s = document.createElement('style'); s.id = '__shotNoTabs'; s.textContent = '#tabs,#mobnav{display:none !important}'; document.head.appendChild(s);"}
      return true;
    })()`,
  }).catch(() => {})
  await sleep(220)
  const m = await cdp.send('Runtime.evaluate', {
    expression: `(() => { const de = document.documentElement; return { scrollH: de.scrollHeight, scrollW: de.scrollWidth, clientW: de.clientWidth, innerW: innerWidth } })()`,
    returnByValue: true,
  })
  const info = m.result.value
  let clip
  if (cardSel) {
    const b = await cdp.send('Runtime.evaluate', {
      expression: `(() => { const el = document.querySelector(${JSON.stringify(cardSel)}); if (!el) return null; const r = el.getBoundingClientRect(); return { x: Math.max(0, r.left + scrollX), y: Math.max(0, r.top + scrollY), w: r.width, h: r.height } })()`,
      returnByValue: true,
    })
    if (!b.result.value) throw new Error('cardSel 未找到: ' + cardSel)
    const r = b.result.value
    clip = { x: Math.max(0, r.x - 4), y: Math.max(0, r.y - 4), width: Math.min(width - Math.max(0, r.x - 4), r.w + 8), height: r.h + 8, scale: 1 }
  } else {
    const hh = viewportOnly ? height : Math.min(6800, Math.max(height, info.scrollH))
    clip = { x: 0, y: 0, width, height: hh, scale: 1 }
  }
  const png = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: true, clip })
  fs.mkdirSync(OUT, { recursive: true })
  fs.writeFileSync(path.join(OUT, file), Buffer.from(png.data, 'base64'))
  console.log('shot', file, JSON.stringify({ w: clip.width, h: Math.round(clip.height), overflow: info.scrollW > info.innerW }))
}

const POOL_SIM_JS = `(() => {
  const tank = document.querySelector('[data-pool-tank]')
  if (!tank) return 'no-tank'
  const r = document.querySelector('[data-rt-pool-sim]')
  const vals = [60, 120, 180, 240, 300, 360, 450, 600]
  for (const v of vals) {
    r.value = String(v)
    r.dispatchEvent(new Event('input', { bubbles: true }))
    if (tank.getAttribute('data-refilling') === '1') return 'refilling@' + v
  }
  return 'no-refill@' + r.value
})()`

;(async () => {
  fs.mkdirSync(OUT, { recursive: true })
  const { proc, wsUrl } = await launch()
  const cdp = connect(wsUrl)
  await cdp.ready
  try {
    await cdp.send('Page.enable')
    await cdp.send('Runtime.enable')

    // 01 首屏（打卡月历在顶部，第一屏可见月历与印章）
    await capture(cdp, { file: '01-移动端-首屏-打卡月历-纸页.png', width: 390, height: 844, mobile: true, theme: 'page', viewportOnly: true, seed: true, keepTabs: true })
    // 02 月历卡片近景
    await capture(cdp, { file: '02-移动端-打卡月历组件-近景.png', width: 390, height: 844, mobile: true, theme: 'page', cardSel: '.rt-mcal-card', seed: true })
    // 03 双层蓄水池完整卡近景（月总池→今日水杯+8h储蓄杯）
    await capture(cdp, { file: '03-移动端-双层蓄水池卡-完整近景.png', width: 390, height: 844, mobile: true, theme: 'page', cardSel: '[data-pool-card]', seed: true })
    // 04 超支试算触发金色补水管动画态
    const simRes = await capture(cdp, { file: '04-移动端-双层蓄水池-超支试算补水态.png', width: 390, height: 844, mobile: true, theme: 'page', cardSel: '[data-pool-card]', seed: true, evalJs: POOL_SIM_JS })
    void simRes
    // 05 墨夜主题首屏视口图
    await capture(cdp, { file: '05-移动端-首屏-墨夜.png', width: 390, height: 844, mobile: true, theme: 'night', viewportOnly: true, keepTabs: true, seed: true })
    // 06 玻璃主题蓄水池近景
    await capture(cdp, { file: '06-移动端-双层蓄水池-玻璃主题.png', width: 390, height: 844, mobile: true, theme: 'glass', cardSel: '[data-pool-card]', seed: true })
    // 07 奶油主题蓄水池近景
    await capture(cdp, { file: '07-移动端-双层蓄水池-奶油主题.png', width: 390, height: 844, mobile: true, theme: 'cream', cardSel: '[data-pool-card]', seed: true })
    // 08 窄屏 360 蓄水池近景
    await capture(cdp, { file: '08-窄屏360-双层蓄水池.png', width: 360, height: 780, mobile: true, theme: 'page', cardSel: '[data-pool-card]', seed: true })
    // 09 窄屏 320 首屏与月历
    await capture(cdp, { file: '09-窄屏320-首屏与打卡月历.png', width: 320, height: 740, mobile: true, theme: 'page', viewportOnly: true, seed: true })
    await capture(cdp, { file: '10-窄屏320-打卡月历近景.png', width: 320, height: 740, mobile: true, theme: 'page', cardSel: '.rt-mcal-card', seed: true })
    // 11 跨月浏览上月（若当前在 1 号无上月可切，退化为只校验按钮存在）
    await capture(cdp, {
      file: '11-移动端-跨月查看历史月.png', width: 390, height: 844, mobile: true, theme: 'page', cardSel: '.rt-mcal-card', seed: true,
      evalJs: `const b = document.querySelector('[data-rt-cal-month="-1"]'); if (b && !b.disabled) b.click()`,
    })
    // 12 点月历格打开日详情抽屉（恢复视口底部导航让抽屉语境完整）
    await capture(cdp, {
      file: '12-移动端-点月历格看日详情抽屉.png', width: 390, height: 844, mobile: true, theme: 'page', viewportOnly: true, seed: true, keepTabs: true,
      evalJs: `window.scrollTo(0,0); const c = document.querySelector('.rt-cal-grid .rt-cal-cell[data-state^="done-auto"]'); if (c) { c.click() }`,
    })
    // 13 APK 下载卡 + 自定义池参数展开
    await capture(cdp, { file: '13-移动端-APK下载与安装引导卡.png', width: 390, height: 844, mobile: true, theme: 'page', cardSel: '.rt-apk-card', seed: true })
    await capture(cdp, {
      file: '14-移动端-蓄水池参数设置展开.png', width: 390, height: 844, mobile: true, theme: 'page', cardSel: '[data-rt-pool-details]',
      evalJs: `const d = document.querySelector('[data-rt-pool-details]'); if (d) { d.open = true; d.dispatchEvent(new Event('toggle')) }`,
      seed: true,
    })
    // 15 桌面端整页（日报主题）
    await capture(cdp, { file: '15-桌面端-屏幕节律整页-日报.png', width: 1280, height: 1000, mobile: false, theme: 'news', seed: true })
  } finally {
    cdp.close()
    try { proc.kill() } catch (e) {}
  }
  console.log('all shots done →', OUT)
})().catch((e) => { console.error(e); process.exit(1) })
