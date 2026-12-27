'use strict'
/* v3.2 屏幕节律 & 插件使用概况实拍（零依赖）：Edge headless + 原生 CDP。
   用法：node tools/shot-v32.cjs [输出目录] */
const fs = require('node:fs')
const path = require('node:path')
const { spawn } = require('node:child_process')

const ROOT = path.join(__dirname, '..')
const OUT = process.argv[2] || path.join(ROOT, '交付', '高亮块App-v3.2', '预览')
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
    ws.addEventListener('error', (e) => rej(new Error('ws error: ' + (e.message || 'connect failed'))))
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
  const port = 9600 + Math.floor(Math.random() * 300)
  const prof = path.join(require('node:os').tmpdir(), 'edge-shot32-' + Date.now())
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

// 在页面里生成近 16 天的真实感屏幕使用事件，并经 rhythm-store 正常入库（走真引擎算日汇总）
const SEED_JS = `(() => {
  if (localStorage.getItem('hlb:rhythm:demoSeededV32')) return true
  const st = HL.screentime
  const rs = HL.rhythmStore.createStore(localStorage)
  const now = Date.now()
  const todayKey = st.dayKeyOf(now)
  const labels = {
    'com.tencent.mm': '微信', 'com.ss.android.ugc.aweme': '抖音', 'com.xiaohongshu.main': '小红书',
    'com.android.browser': '浏览器', 'com.android.dialer': '电话', 'com.miui.notes': '小米笔记',
  }
  const keys = st.recentDayKeys(todayKey, 16)
  const evs = []
  keys.forEach((k, di) => {
    const d0 = st.dayStartMs(k)
    const seed = (di * 37 + 11) % 13
    const dayTotalH = [4.2, 5.6, 6.8, 3.4, 7.4, 4.9, 5.2, 2.8, 6.1, 4.4, 7.9, 3.6, 5.0, 4.1, 6.4, 0][di] || 4.5
    // 起床后与午后、晚间三段
    const slots = [[8.2, 1.4], [12.4, 1.5], [18.0, dayTotalH - 2.9 > 0.6 ? dayTotalH - 2.9 : 1.0]]
    if (di === keys.length - 1) slots[2][1] = 0.3 // 今天晚间还没来
    let nightExtra = di % 5 === 1 ? 40 : (di % 4 === 0 ? 18 : 4)
    // 凌晨熬夜片段
    evs.push([d0 + 0 * 3600000, 15, ''])
    evs.push([d0 + 0 * 3600000 + 60000, 18, ''])
    evs.push([d0 + 0 * 3600000 + 60000, 1, 'com.ss.android.ugc.aweme'])
    evs.push([d0 + nightExtra * 60000, 16, ''])
    slots.forEach(([startH, durH]) => {
      if (di === keys.length - 1 && d0 + startH * 3600000 > now - 600000) return
      let t = d0 + startH * 3600000
      const end = Math.min(d0 + (startH + durH) * 3600000, now - 120000)
      let seg = 0
      while (t < end - 180000) {
        const pkgs = ['com.tencent.mm', 'com.ss.android.ugc.aweme', 'com.xiaohongshu.main', 'com.android.browser', 'com.miui.notes', 'com.tencent.mm', 'com.android.dialer']
        const pkg = pkgs[(seg + seed) % pkgs.length]
        const len = (9 + ((seg * 7 + seed) % 19)) * 60000
        const e = Math.min(end, t + len)
        evs.push([t, 15, ''])
        evs.push([t, 18, ''])
        evs.push([t, 1, pkg])
        // 中途看两次通知亮屏（锁屏瞥屏）
        if (len > 14 * 60000) {
          const g = t + Math.floor(len * 0.4)
          evs.push([g, 17, ''])
          evs.push([g + 40000, 15, ''])
          evs.push([g + 40000, 17, ''])
          evs.push([g + 65000, 18, ''])
          evs.push([g + 65000, 1, pkg])
        }
        evs.push([e, 16, ''])
        t = e + (25 + ((seg * 3) % 12)) * 60000 // 息屏间隔
        seg++
      }
    })
  })
  rs.ingestEvents(evs, 'native', labels, now)
  // 前 6 天录入小米锚点（比原始物理亮屏少 60~100 分钟 → 触发「智能锚点偏移」修正演示）
  const anchors = {}
  keys.slice(0, 6).forEach((k, i) => {
    const raw = rs.days()[k]
    if (raw && raw.screenOnMs > 3600000) anchors[k] = Math.max(30, Math.round((raw.screenOnMs - (68 + i * 4) * 60000) / 60000))
  })
  rs.saveSettings({ metric: 'effective' })
  Object.keys(anchors).forEach((k) => rs.setAnchor(k, anchors[k]))
  rs.saveMeta({ lastIngestAt: now - 5 * 60000, lastSource: 'native' })
  localStorage.setItem('hlb:rhythm:demoSeededV32', '1')
  return true
})()`

const PLUGIN_USAGE_JS = `(() => {
  const S = window.__HLB && window.__HLB.S
  if (!S || !S.snap) return false
  if (!S.snap.library) S.snap.library = {}
  const daily = Array.from({ length: 14 }, (_, i) => {
    const d = new Date(Date.now() - (13 - i) * 86400000)
    const k = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
    return { date: k, sec: [1800, 3200, 2600, 4100, 1500, 900, 2800, 3600, 5200, 4400, 3100, 6200, 3800, 4500][i] }
  })
  S.snap.library.pluginUsage = {
    windowDays: 180, today: daily[daily.length - 1].date,
    totalSec: 486000, todaySec: 4500, weekSec: 28400, activeDays: 56,
    eventTotal: 1342, hotCount: 4, warmCount: 12, coldCount: 9, unusedCount: 6,
    daily,
    topViews: [
      { id: 'timeline', label: '时间流', moduleLabel: '知识库', seconds: 96000, todaySeconds: 2400, share: 0.2, temperature: 'hot' },
      { id: 'highlights', label: '高亮块检索', moduleLabel: '知识库', seconds: 68000, todaySeconds: 900, share: 0.14, temperature: 'hot' },
      { id: 'stats', label: '统计', moduleLabel: '知识库', seconds: 42000, todaySeconds: 600, share: 0.09, temperature: 'warm' },
      { id: 'outline-board', label: '大纲看板', moduleLabel: '大纲', seconds: 36000, todaySeconds: 300, share: 0.07, temperature: 'warm' },
      { id: 'card-workspace', label: '卡片工作台', moduleLabel: '卡片', seconds: 31000, todaySeconds: 300, share: 0.06, temperature: 'warm' },
      { id: 'writing-desk', label: '写作台', moduleLabel: '产出', seconds: 26000, todaySeconds: 0, share: 0.05, temperature: 'warm' },
      { id: 'health-center', label: '体检中心', moduleLabel: '维护', seconds: 2200, todaySeconds: 0, share: 0.004, temperature: 'cold' },
      { id: 'recycle-bin', label: '回收站', moduleLabel: '维护', seconds: 900, todaySeconds: 0, share: 0.002, temperature: 'cold' },
    ],
    eventKinds: [
      { kind: 'collect', label: '采集', count: 420 }, { kind: 'review', label: '复习', count: 310 },
      { kind: 'favorite', label: '收藏', count: 188 }, { kind: 'tag', label: '标签', count: 142 },
      { kind: 'reference', label: '引用', count: 130 }, { kind: 'edit', label: '修订', count: 96 },
      { kind: 'export', label: '导出', count: 56 },
    ],
  }
  return true
})()`

async function capture(cdp, opts) {
  const { file, width, height, mobile, hash, theme, viewportOnly, evalJs, waitSel, seed, pluginUsage, nativeMock, fresh } = opts
  await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: mobile ? 2 : 1, mobile: !!mobile })
  if (mobile) await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true }).catch(() => {})
  let initId = null
  if (fresh || nativeMock) {
    const r = await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: nativeMock ? NATIVE_MOCK_SRC : FRESH_SRC })
    initId = r.identifier
  }
  const url = BASE + '&_=' + Date.now() + (hash || '#/rhythm')
  await cdp.send('Page.navigate', { url })
  for (let i = 0; i < 50; i++) {
    await sleep(150)
    const r = await cdp.send('Runtime.evaluate', {
      expression: `!!(window.__HLB && document.querySelector(${JSON.stringify(waitSel || '.rt-page')}))`,
      returnByValue: true,
    }).catch(() => null)
    if (r && r.result && r.result.value) break
  }
  if (initId) { await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: initId }).catch(() => {}); initId = null }
  await sleep(350)
  if (seed) {
    await cdp.send('Runtime.evaluate', { expression: SEED_JS, returnByValue: true })
  }
  if (theme) {
    const curTheme = await cdp.send('Runtime.evaluate', { expression: `HL.store.loadSettings().theme`, returnByValue: true })
    if (curTheme.result.value !== theme) {
      await cdp.send('Runtime.evaluate', { expression: `HL.store.saveSettings({ theme: ${JSON.stringify(theme)} }); location.reload()` })
      await sleep(1200)
      for (let i = 0; i < 40; i++) {
        await sleep(120)
        const r = await cdp.send('Runtime.evaluate', { expression: `!!(window.__HLB && document.querySelector(${JSON.stringify(waitSel || '.rt-page')}))`, returnByValue: true }).catch(() => null)
        if (r && r.result && r.result.value) break
      }
    }
  }
  // 每次主题确定后强制重跑一次本页渲染（确保 hash 与种子数据就位）
  await cdp.send('Runtime.evaluate', { expression: `if (location.hash !== ${JSON.stringify(hash || '#/rhythm')}) location.hash = ${JSON.stringify(hash || '#/rhythm')}; else window.__HLB.render()` })
  await sleep(400)
  if (pluginUsage) {
    await cdp.send('Runtime.evaluate', { expression: PLUGIN_USAGE_JS })
    await cdp.send('Runtime.evaluate', { expression: `window.__HLB.render()` })
    await sleep(200)
  }
  if (evalJs) {
    await cdp.send('Runtime.evaluate', { expression: evalJs, returnByValue: true }).catch((e) => console.log('eval err', e))
    await sleep(400)
  }
  await sleep(250)
  await cdp.send('Runtime.evaluate', { expression: `document.querySelectorAll('#toast,[class*="toast"]').forEach((t) => { t.style.visibility = 'hidden' })` }).catch(() => {})
  const m = await cdp.send('Runtime.evaluate', {
    expression: `(() => { const de = document.documentElement; return { scrollH: de.scrollHeight, scrollW: de.scrollWidth, clientW: de.clientWidth, innerW: innerWidth } })()`,
    returnByValue: true,
  })
  const info = m.result.value
  const h = viewportOnly ? height : Math.min(3200, Math.max(height, info.scrollH))
  const clip = { x: 0, y: 0, width, height: h, scale: 1 }
  const png = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: true, clip })
  fs.mkdirSync(OUT, { recursive: true })
  fs.writeFileSync(path.join(OUT, file), Buffer.from(png.data, 'base64'))
  console.log('shot', file, JSON.stringify({ info, overflow: info.scrollW > info.innerW }))
}

const FRESH_SRC = `try { Object.keys(localStorage).filter(k => k.indexOf('hlb:rhythm:') === 0).forEach(k => localStorage.removeItem(k)) } catch(e) {}`
const NATIVE_MOCK_SRC = `window.HLBUsage = {
  permission: function () { return Promise.resolve({ supported: true, granted: true, manufacturer: 'Xiaomi', model: '23113RKC6C', xiaomi: true }) },
  openUsagePermission: function () { return Promise.resolve({ opened: true }) },
  openXiaomiScreenTime: function () { return Promise.resolve({ opened: true }) },
  queryRange: function () { return Promise.resolve({ supported: true, granted: true, events: [], labels: {}, count: 0 }) },
}`

;(async () => {
  fs.mkdirSync(OUT, { recursive: true })
  const { proc, wsUrl } = await launch()
  const cdp = connect(wsUrl)
  await cdp.ready
  try {
    await cdp.send('Page.enable')
    await cdp.send('Runtime.enable')

    // 1. 纯浏览器锚点态（无原生桥、只有少量锚点的干净示例）首屏与整页
    await capture(cdp, { file: '01-移动端-屏幕节律-整页-纸页.png', width: 390, height: 844, mobile: true, hash: '#/rhythm', theme: 'page', seed: true })
    await capture(cdp, { file: '02-移动端-屏幕节律-首屏-纸页.png', width: 390, height: 844, mobile: true, hash: '#/rhythm', theme: 'page', viewportOnly: true, seed: true })
    // 2. 锚点校准弹窗
    await capture(cdp, { file: '03-移动端-锚点校准弹窗.png', width: 390, height: 844, mobile: true, hash: '#/rhythm', theme: 'page', viewportOnly: true, seed: true, evalJs: `document.querySelector('.rt-hero [data-rt-open-anchor]').click()` })
    await capture(cdp, { file: '04-移动端-日详情抽屉.png', width: 390, height: 844, mobile: true, hash: '#/rhythm', theme: 'page', viewportOnly: true, seed: true, evalJs: `const c = document.querySelector('.rt-cal-cell[data-state="done"]'); if(c) c.click()` })

    // 3. 模拟 APK 已授权状态（新页面注入 window.HLBUsage 并重新播种）→ 墨夜 / 玻璃主题
    await capture(cdp, { file: '05-移动端-屏幕节律-墨夜.png', width: 390, height: 844, mobile: true, hash: '#/rhythm', theme: 'night', seed: true, nativeMock: true })
    await capture(cdp, { file: '06-移动端-屏幕节律-玻璃.png', width: 390, height: 844, mobile: true, hash: '#/rhythm', theme: 'glass', seed: true, nativeMock: true })
    await capture(cdp, { file: '07-窄屏320-屏幕节律.png', width: 320, height: 720, mobile: true, hash: '#/rhythm', theme: 'page', viewportOnly: true, seed: true })

    // 4. 桌面整页与节律设置展开
    await capture(cdp, { file: '08-桌面-屏幕节律-日报.png', width: 1280, height: 1000, mobile: false, hash: '#/rhythm', theme: 'news', seed: true })
    await capture(cdp, { file: '09-桌面-屏幕节律-自定义设置.png', width: 1280, height: 1000, mobile: false, hash: '#/rhythm', theme: 'news', seed: true, evalJs: `document.querySelector('[data-rt-set-details]').open = true; document.querySelector('[data-rt-set-details]').scrollIntoView({block:'start'}); window.scrollBy(0,-80)` })

    // 5. 空态引导（全新存储：直接清 rhythm 键后重渲染，不依赖前置脚本）
    await capture(cdp, { file: '10-移动端-屏幕节律-空态引导.png', width: 390, height: 844, mobile: true, hash: '#/rhythm', theme: 'page', fresh: true, evalJs: `Object.keys(localStorage).filter(k => k.indexOf('hlb:rhythm:') === 0).forEach(k => localStorage.removeItem(k)); location.hash='#/data'; setTimeout(() => { location.hash='#/rhythm' }, 60);` })

    // 6. 插件使用概况（移动 / 桌面 / 墨夜）
    await capture(cdp, { file: '11-移动端-插件使用概况.png', width: 390, height: 844, mobile: true, hash: '#/plugin-usage', waitSel: '.pu-page', theme: 'page', pluginUsage: true })
    await capture(cdp, { file: '12-桌面-插件使用概况.png', width: 1280, height: 1000, mobile: false, hash: '#/plugin-usage', waitSel: '.pu-page', theme: 'news', pluginUsage: true })
    await capture(cdp, { file: '13-移动端-插件使用概况-墨夜.png', width: 390, height: 844, mobile: true, hash: '#/plugin-usage', waitSel: '.pu-page', theme: 'night', pluginUsage: true, viewportOnly: true })

    // 7. 移动端「更多」抽屉入口可见性
    await capture(cdp, { file: '14-移动端-全部视图-新入口.png', width: 390, height: 844, mobile: true, hash: '#/rhythm', theme: 'page', viewportOnly: true, evalJs: `document.getElementById('mn-more').click()` })
  } finally {
    cdp.close()
    try { proc.kill() } catch (e) {}
  }
  console.log('all shots done →', OUT)
})().catch((e) => { console.error(e); process.exit(1) })
