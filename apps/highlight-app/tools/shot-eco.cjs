'use strict'
/* 低洼积水生态沙盘多形态实拍（豆包工作）：Edge headless + 原生 CDP。
   用法：node tools/shot-eco.cjs [输出目录]
   说明：在独立浏览器配置里把真实事件、校准锚点、每日降雨快照写入 rhythm-store 后重载，
        整张卡（图内数字、模式、月度独立结算、正负柱）全部由 App 自身管线渲染，数据自洽。 */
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
    ws.addEventListener('error', () => rej(new Error('ws error')))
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
  const port = 12400 + Math.floor(Math.random() * 800)
  const prof = path.join(require('node:os').tmpdir(), 'edge-shot-eco-' + Date.now())
  const proc = spawn(EDGE, [
    '--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check',
    '--remote-debugging-port=' + port, '--user-data-dir=' + prof, '--window-size=1280,1200', 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] })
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
  throw new Error('Edge CDP 未就绪')
}

const seedJs = (theme, cfg) => `(() => {
  Object.keys(localStorage).filter(k => k.indexOf('hlb:rhythm:') === 0).forEach(k => localStorage.removeItem(k))
  const st = HL.screentime
  const rs = HL.rhythmStore.createStore(localStorage)
  const now = Date.now()
  const todayKey = st.dayKeyOf(now)
  const monthKey = todayKey.slice(0, 7)
  const todayDay = Number(todayKey.slice(8, 10))
  const MIN = 60000
  const labels = { 'com.tencent.mm': '微信', 'com.ss.android.ugc.aweme': '抖音', 'com.xiaohongshu.main': '小红书', 'com.android.browser': '浏览器' }
  const pkgs = Object.keys(labels)
  const mkSessions = (k, totalMin, maxEndMs) => {
    const evs = []
    const d0 = st.dayStartMs(k)
    let t = d0 + (7 * 60 + 30) * MIN, left = totalMin, seg = 0
    while (left > 8 && seg < 42) {
      const dur = Math.min(left, 16 + ((seg * 13 + totalMin) % 21))
      const end = Math.min(t + dur * MIN, maxEndMs)
      if (end <= t + 120000) break
      evs.push([t, 15, ''], [t, 18, ''], [t, 1, pkgs[seg % pkgs.length]])
      evs.push([end, 2, pkgs[seg % pkgs.length]], [end, 16, ''])
      left -= Math.round((end - t) / MIN)
      t = end + (7 + (seg % 6)) * MIN
      seg++
    }
    return evs
  }
  const pastGrantMin = ${cfg.pastGrantMin}
  const todayGrantMin = ${cfg.todayGrantMin}
  const uTodayMin = Math.round(todayGrantMin * ${cfg.todayRatio})
  const base = [355, 385, 340, 405, 370, 315, 280, 245, 225, 245, 215, 235, 210, 220, 200, 215, 195, 205, 190, 200, 185, 210]
  const targetCarry = ${cfg.targetCarryMin}
  const settings = st.mergeSettings({ metric: 'effective', anchorBasis: 'effective', budgetWeekdayMin: 360, budgetWeekendMin: 360, poolMonthTotalMin: ${cfg.monthMin}, poolCarryCapMin: 480, alertEnabled: false })
  const tryU = (delta) => {
    const vm = {}, snaps = {}
    for (let d = 1; d < todayDay; d++) {
      const k = monthKey + '-' + String(d).padStart(2, '0')
      const u = Math.max(60, base[(d - 1) % base.length] + delta)
      snaps[k] = { grantMs: pastGrantMin * MIN, savedAt: st.dayStartMs(k) + 7 * 3600000 }
      vm[k] = { hasData: true, metricMs: u * MIN }
    }
    snaps[todayKey] = { grantMs: todayGrantMin * MIN, savedAt: now - 3600000 }
    vm[todayKey] = { hasData: true, metricMs: uTodayMin * MIN }
    const se = st.monthSettlement(vm, monthKey, settings, todayKey, snaps)
    return { se, used: (d) => Math.max(60, base[(d - 1) % base.length] + delta) }
  }
  let best = null
  for (let delta = -210; delta <= 210; delta += 1) {
    const r = tryU(delta)
    const diff = Math.abs(r.se.carryMs / MIN - targetCarry)
    if (!best || diff < best.diff) best = { diff, delta, used: r.used }
    if (diff < 0.6) break
  }
  const evs = []
  for (let d = 1; d < todayDay; d++) {
    const k = monthKey + '-' + String(d).padStart(2, '0')
    const u = best.used(d)
    evs.push(...mkSessions(k, u, st.dayStartMs(k) + 22 * 3600000))
  }
  evs.push(...mkSessions(todayKey, uTodayMin, Math.max(st.dayStartMs(todayKey) + 3600000, now - 6 * MIN)))
  rs.ingestEvents(evs, 'native', labels, now)
  rs.saveSettings({ metric: 'effective', anchorBasis: 'effective', budgetWeekdayMin: 360, budgetWeekendMin: 360, poolMonthTotalMin: settings.poolMonthTotalMin, poolCarryCapMin: 480, alertEnabled: false })
  for (let d = 1; d < todayDay; d++) {
    const k = monthKey + '-' + String(d).padStart(2, '0')
    rs.setAnchor(k, best.used(d))
    rs.setPoolSnap(k, { grantMs: pastGrantMin * MIN, savedAt: st.dayStartMs(k) + 7 * 3600000 })
  }
  rs.setAnchor(todayKey, uTodayMin)
  rs.setPoolSnap(todayKey, { grantMs: todayGrantMin * MIN, savedAt: now - 3600000 })
  rs.saveMeta({ lastIngestAt: now - 3 * 60000, lastSource: 'native' })
  HL.store.saveSettings({ theme: ${JSON.stringify(theme)} })
  return { delta: best.delta, todayGrantMin, uTodayMin }
})()`

async function waitCard(cdp) {
  for (let i = 0; i < 70; i++) {
    await sleep(120)
    const r = await cdp.send('Runtime.evaluate', { expression: `!!(window.__HLB && window.HL && document.querySelector('[data-pool-card]') && location.hash.indexOf('rhythm') >= 0)`, returnByValue: true }).catch(() => null)
    if (r && r.result && r.result.value) return
  }
}

async function shoot(cdp, opts) {
  const { file, width, height, mobile, theme, keepTabs, seed, actions = [], sel = '[data-pool-card]' } = opts
  await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: mobile ? 2 : 1, mobile: !!mobile })
  if (mobile) await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true }).catch(() => {})
  await cdp.send('Page.navigate', { url: BASE + '&_=' + Date.now() + '#/rhythm' })
  await waitCard(cdp)
  await sleep(300)
  if (seed) {
    await cdp.send('Runtime.evaluate', { expression: seedJs(theme || 'page', seed), returnByValue: true })
    await cdp.send('Page.reload', { ignoreCache: true })
    await sleep(350)
    await waitCard(cdp)
    await sleep(450)
  } else {
    await cdp.send('Runtime.evaluate', { expression: `HL.store.saveSettings({ theme: ${JSON.stringify(theme || 'page')} })` })
  }
  // 首屏健康管理页顶栏与月历有自动定时器重绘？先执行交互动作
  for (const act of actions) {
    await cdp.send('Runtime.evaluate', { expression: act, returnByValue: true })
    await sleep(120)
  }
  await sleep(1400)
  await cdp.send('Runtime.evaluate', {
    expression: `(function(){
      var old = document.getElementById('__shotEcoCss'); if (old) old.remove();
      var s = document.createElement('style'); s.id = '__shotEcoCss';
      s.textContent = ${keepTabs ? "'#mobhead{display:none}'" : "'#tabs,#mobnav,#mobhead{display:none}'"};
      document.head.appendChild(s);
      document.querySelectorAll('#toast,[class*="toast"]').forEach(n => n.style.visibility = 'hidden');
      window.scrollTo(0,0);
      return true;
    })()`,
  })
  await sleep(300)

  const m = await cdp.send('Runtime.evaluate', {
    expression: `(() => { const de = document.documentElement; const t = document.querySelector('[data-pool-tank]'); return { scrollW: de.scrollWidth, innerW: innerWidth, land: t && t.getAttribute('data-land'), grant: t && (t.querySelector('[data-scene-rain-val]') || {}).textContent, evap: t && (t.querySelector('[data-scene-evap-val]') || {}).textContent, modeDark: document.documentElement.getAttribute('data-mode') } })()`,
    returnByValue: true,
  })
  const info = m.result.value
  const b = await cdp.send('Runtime.evaluate', {
    expression: `(() => { window.scrollTo(0,0); document.querySelectorAll('main,#main,.main').forEach(n => { n.scrollTop = 0 }); const el = document.querySelector(${JSON.stringify(sel)}); const r = el.getBoundingClientRect(); return { x: Math.max(0, r.left + scrollX), y: Math.max(0, r.top + scrollY), w: r.width, h: r.height } })()`,
    returnByValue: true,
  })
  const r = b.result.value
  const clip = sel === 'viewport' ? { x: 0, y: 0, width, height, scale: 1 } : { x: Math.max(0, r.x - 4), y: Math.max(0, r.y - 4), width: r.w + 8, height: r.h + 8, scale: 1 }
  const png = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: true, clip })
  fs.mkdirSync(OUT, { recursive: true })
  fs.writeFileSync(path.join(OUT, file), Buffer.from(png.data, 'base64'))
  console.log('shot', file, `land=${info.land} rain=${info.grant} evap=${info.evap} dark=${info.modeDark} overflowX=${info.scrollW > info.innerW}`)
}

;(async () => {
  const { proc, wsUrl } = await launch()
  const cdp = connect(wsUrl)
  await cdp.ready
  try {
    await cdp.send('Page.enable')
    await cdp.send('Runtime.enable')
    // 16 纸页 实时 · 草木葱茏 + 左坡径流入洼
    await shoot(cdp, {
      file: '16-移动端-低洼积水生态沙盘-草木葱茏实时.png', width: 390, height: 844, mobile: true, theme: 'page',
      seed: { pastGrantMin: 350, todayGrantMin: 390, todayRatio: 0.62, targetCarryMin: 255, monthMin: 11400 },
    })
    // 17 主画特写：超支调水（抽低洼池塘补雨、蒸汽浓、涌泉流动）—— 用 vessel=carry 数字牌选中
    await shoot(cdp, {
      file: '17-低洼积水生态沙盘主画特写-超支调水与涌泉.png', width: 420, height: 900, mobile: true, theme: 'page', sel: '[data-pool-tank]',
      seed: { pastGrantMin: 350, todayGrantMin: 360, todayRatio: 0.88, targetCarryMin: 300, monthMin: 11400 },
      actions: [
        `document.querySelector('[data-rt-pool-mode="over"]').click()`,
        `(() => { const r = document.querySelector('[data-rt-pool-sim]'); r.value = '210'; r.dispatchEvent(new Event('input', { bubbles: true })); })()`,
      ],
    })
    // 18 纸页 干旱龟裂（整卡）：持续大蒸发把池塘抽干、云库额外补雨、地表龟裂
    await shoot(cdp, {
      file: '18-移动端-低洼积水生态沙盘-干旱龟裂形态.png', width: 390, height: 844, mobile: true, theme: 'page',
      seed: { pastGrantMin: 280, todayGrantMin: 310, todayRatio: 1.72, targetCarryMin: 12, monthMin: 9000 },
      actions: [
        `document.querySelector('[data-rt-pool-mode="over"]').click()`,
        `(() => { const r = document.querySelector('[data-rt-pool-sim]'); r.value = '120'; r.dispatchEvent(new Event('input', { bubbles: true })); })()`,
      ],
    })
    // 19 墨夜 主画特写：偏干（草木枯黄 + 轻度裂纹）与月光水景，验证深色下无脏灰团、文字清晰
    await shoot(cdp, {
      file: '19-低洼积水生态沙盘主画特写-墨夜月光与偏干土壤.png', width: 420, height: 900, mobile: true, theme: 'night', sel: '[data-pool-tank]',
      seed: { pastGrantMin: 300, todayGrantMin: 320, todayRatio: 1.18, targetCarryMin: 155, monthMin: 10500 },
      actions: [`document.querySelector('[data-pool-vessel="carry"]') && document.querySelector('.pond-buoy-layer').dispatchEvent(new MouseEvent('click', { bubbles: true }))`],
    })
    // 20 桌面端整卡（纸页，含真实月度结算与非零正负柱）
    await shoot(cdp, {
      file: '20-桌面端-低洼积水生态沙盘全景.png', width: 1180, height: 1000, mobile: false, theme: 'page',
      seed: { pastGrantMin: 350, todayGrantMin: 390, todayRatio: 0.58, targetCarryMin: 245, monthMin: 11400 },
    })
    // 21 窄屏 320 玻璃主题首屏 + 底栏 6 项（若生态卡在下方则只截生态卡 320 宽度）
    await shoot(cdp, {
      file: '21-窄屏320-低洼积水生态沙盘.png', width: 320, height: 760, mobile: true, theme: 'glass',
      seed: { pastGrantMin: 340, todayGrantMin: 380, todayRatio: 0.55, targetCarryMin: 235, monthMin: 11400 },
    })
    // 22 雨级对比特写 A：小雨级日均可用（今日约 3 小时 10 分 → 1 颗雨级水滴 + 细雨轻丝）
    await shoot(cdp, {
      file: '22-低洼积水生态主画特写-小雨级日均可用.png', width: 420, height: 900, mobile: true, theme: 'page', sel: '[data-pool-tank]',
      seed: { pastGrantMin: 260, todayGrantMin: 190, todayRatio: 0.5, targetCarryMin: 175, monthMin: 11400 },
      actions: [`document.querySelector('[data-pool-vchip="cup"]').click()`],
    })
    // 23 雨级对比特写 B：暴雨级日均可用（今日约 9 小时 → 4 颗雨级水滴全亮 + 积雨云与雨幕倾盆 + 葱茏湿地）
    await shoot(cdp, {
      file: '23-低洼积水生态主画特写-暴雨级日均可用.png', width: 420, height: 900, mobile: true, theme: 'page', sel: '[data-pool-tank]',
      seed: { pastGrantMin: 420, todayGrantMin: 540, todayRatio: 0.62, targetCarryMin: 360, monthMin: 11400 },
      actions: [`document.querySelector('[data-pool-vchip="cup"]').click()`],
    })
  } finally {
    cdp.close()
    try { proc.kill() } catch (e) {}
  }
  console.log('eco shots done ->', OUT)
})().catch((e) => { console.error(e); process.exit(1) })

