'use strict'
/* v2.3 数据页实拍（零依赖）：Edge headless + 原生 CDP，演示快照（含 library）整页截屏。
   用法：node tools/shot-v23.cjs */
const fs = require('node:fs')
const path = require('node:path')
const { spawn } = require('node:child_process')

const ROOT = path.join(__dirname, '..')
const OUT = path.join(ROOT, '预览')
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
    close() { try { ws.close() } catch (e) { } },
  }
}

async function launch() {
  const port = 9300 + Math.floor(Math.random() * 300)
  const prof = path.join(require('node:os').tmpdir(), 'edge-shot-' + Date.now())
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
    } catch (e) { /* not ready */ }
  }
  try { proc.kill() } catch (e) { }
  throw new Error('Edge CDP 未就绪：' + err.slice(-300))
}

async function capture(cdp, opts) {
  const { width, height, dsf, mobile, file, clipSel, padTop, hash, waitSel, evalJs, viewportOnly } = opts
  const pageUrl = BASE + '&_=' + Date.now() + (hash || '#/data')
  const waitFor = waitSel || '.dt-overview'
  await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: dsf || 1, mobile: !!mobile })
  await cdp.send('Page.navigate', { url: pageUrl })
  for (let i = 0; i < 50; i++) {
    await sleep(150)
    const r = await cdp.send('Runtime.evaluate', {
      expression: `!!(window.__HLB && window.__HLB.S && window.__HLB.S.snap && document.querySelector(${JSON.stringify(waitFor)}))`,
      returnByValue: true,
    }).catch(() => null)
    if (r && r.result && r.result.value) break
  }
  await sleep(evalJs ? 250 : 500)
  if (evalJs) {
    await cdp.send('Runtime.evaluate', { expression: evalJs }).catch(() => { })
    await sleep(450)
  }
  await cdp.send('Runtime.evaluate', { expression: `document.querySelectorAll('#toast,[class*="toast"]').forEach((t) => { t.style.visibility = 'hidden' })` }).catch(() => { })
  const m = await cdp.send('Runtime.evaluate', {
    expression: `(() => {
      const de = document.documentElement
      const lib = (window.__HLB.S.snap.library || {})
      const sel = ${JSON.stringify(clipSel || '')}
      const el = sel ? document.querySelector(sel) : null
      let rect = null
      if (el) { const b = el.getBoundingClientRect(); rect = { x: b.left + scrollX, y: b.top + scrollY, w: b.width, h: b.height } }
      return { scrollH: de.scrollHeight, scrollW: de.scrollWidth, clientW: de.clientWidth, rect,
        library: { total: lib.totalDocs || 0, fav: (lib.favoriteDocs || []).length, ol: (lib.outlineBookmarks || []).length } }
    })()`,
    returnByValue: true,
  })
  const info = m.result.value
  if (!info.library.total) throw new Error('演示快照未带 library：' + JSON.stringify(info))
  const clip = viewportOnly
    ? { x: 0, y: 0, width, height, scale: 1 }
    : info.rect
      ? { x: 0, y: Math.max(0, info.rect.y - (padTop == null ? 70 : padTop)), width, height: Math.round(info.rect.h + 120), scale: 1 }
      : { x: 0, y: 0, width, height: info.scrollH, scale: 1 }
  const png = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: true, clip })
  fs.writeFileSync(path.join(OUT, file), Buffer.from(png.data, 'base64'))
  console.log('shot', file, JSON.stringify({ ...info, clip }))
}

;(async () => {
  fs.mkdirSync(OUT, { recursive: true })
  const { proc, prof, wsUrl } = await launch()
  const cdp = connect(wsUrl)
  await cdp.ready
  try {
    await cdp.send('Page.enable')
    await cdp.send('Runtime.enable')
    await capture(cdp, { width: 1280, height: 1000, dsf: 1, mobile: false, file: '01-数据页-桌面.png' })
    await capture(cdp, { width: 390, height: 844, dsf: 1, mobile: true, file: '02-数据页-移动端.png' })
    await capture(cdp, { width: 1280, height: 1000, dsf: 1, mobile: false, file: '19-喜欢与大纲-桌面.png', hash: '#/library', waitSel: '.lib-page .dt-prefs' })
    await capture(cdp, { width: 390, height: 844, dsf: 1, mobile: true, file: '20-喜欢与大纲-移动端.png', hash: '#/library', waitSel: '.lib-page .dt-prefs' })
    // v2.6：养成页（创作树）与双源热力
    await capture(cdp, { width: 1280, height: 1000, dsf: 1, mobile: false, file: '21-养成-桌面.png', hash: '#/grow', waitSel: '#gh-avatar .tree-svg' })
    await capture(cdp, { width: 390, height: 844, dsf: 1, mobile: true, file: '22-养成-移动端.png', hash: '#/grow', waitSel: '#gh-avatar .tree-svg' })
    await capture(cdp, { width: 1280, height: 1000, dsf: 1, mobile: false, file: '23-日历-摘录热力-桌面.png', hash: '#/calendar', waitSel: '.cal-head', evalJs: `window.__HLB.S.calMode='heat'; window.__HLB.S.heatSource='read'; window.__HLB.S.calDay=''; window.__HLB.render()` })
    await capture(cdp, { width: 1280, height: 1000, dsf: 1, mobile: false, file: '24-日历-创作热力-桌面.png', hash: '#/calendar', waitSel: '.cal-head', evalJs: `window.__HLB.S.calMode='heat'; window.__HLB.S.heatSource='create'; window.__HLB.S.calDay=''; window.__HLB.render()` })
    await capture(cdp, { width: 1280, height: 1000, dsf: 1, mobile: false, file: '25-日历-创作热力-当日面板.png', hash: '#/calendar', waitSel: '.cal-head', evalJs: `window.__HLB.S.calMode='heat'; window.__HLB.S.heatSource='create'; window.__HLB.S.calDay=''; window.__HLB.render(); const c=document.querySelector('.hm-cell.hm-c1,.hm-cell.hm-c2,.hm-cell.hm-c3,.hm-cell.hm-c4'); if(c) c.click()` })
    // v2.7 / v2.8：五套主题（纸页 / 日报 / 墨夜 / 玻璃 / 奶油）、侧栏活跃节律、移动端抽屉保持打开
    await capture(cdp, { width: 1280, height: 1000, dsf: 1, mobile: false, file: '26-设置-五主题-桌面.png', hash: '#/settings', waitSel: '.theme-cards', clipSel: '.theme-cards', padTop: 96 })
    await capture(cdp, { width: 1280, height: 1000, dsf: 1, mobile: false, file: '27-时间流-玻璃-桌面.png', hash: '#/timeline', waitSel: '.card.kcard', viewportOnly: true, evalJs: `document.querySelector('[data-theme-quick="glass"]').click(); if(document.querySelector('.rh-mode')) document.querySelector('.rh-mode').click()` })
    await capture(cdp, { width: 1280, height: 1000, dsf: 1, mobile: false, file: '28-时间流-奶油-桌面.png', hash: '#/timeline', waitSel: '.card.kcard', viewportOnly: true, evalJs: `document.querySelector('[data-theme-quick="cream"]').click(); if(document.querySelector('.rh-mode')) document.querySelector('.rh-mode').click()` })
    await capture(cdp, { width: 390, height: 844, dsf: 1, mobile: true, file: '29-移动端-玻璃-抽屉导航.png', hash: '#/timeline', waitSel: '.card.kcard', viewportOnly: true, evalJs: `document.querySelector('[data-theme-quick="glass"]').click(); if(document.getElementById('tagdrawer').hidden) document.getElementById('mob-nav-btn').click()` })
    await capture(cdp, { width: 390, height: 844, dsf: 1, mobile: true, file: '30-移动端-奶油-抽屉标签.png', hash: '#/timeline', waitSel: '.card.kcard', viewportOnly: true, evalJs: `document.querySelector('[data-theme-quick="cream"]').click(); if(document.getElementById('tagdrawer').hidden) document.getElementById('mob-nav-btn').click(); const s=document.querySelector('[data-mseg="tags"]'); if(s) s.click()` })
    await capture(cdp, { width: 1280, height: 1000, dsf: 1, mobile: false, file: '31-日历-玻璃-桌面.png', hash: '#/calendar', waitSel: '.cal-head', viewportOnly: true, evalJs: `document.querySelector('[data-theme-quick="glass"]').click()` })
    await capture(cdp, { width: 390, height: 844, dsf: 1, mobile: true, file: '32-时间流-奶油-移动端.png', hash: '#/timeline', waitSel: '.card.kcard', viewportOnly: true, evalJs: `document.querySelector('[data-theme-quick="cream"]').click()` })
    // v2.8：日报主题（原雾岚）、数据页可视化重构（增长图 / 摘录钟 / 星期气泡 / 名次榜 / 面积折线 / 日历热力格 / 甜甜圈 / 词云）、文档与喜欢/大纲搜索
    await capture(cdp, { width: 1280, height: 1000, dsf: 1, mobile: false, file: '33-数据页-日报-增长与可视化-桌面.png', hash: '#/data', waitSel: '.dt-bento', clipSel: '.dt-bento', padTop: 44, evalJs: `document.querySelector('[data-theme-quick="news"]').click()` })
    await capture(cdp, { width: 1280, height: 1000, dsf: 1, mobile: false, file: '34-数据页-增长图-桌面.png', hash: '#/data', waitSel: '.dt-grow-card', clipSel: '.dt-grow-card', padTop: 30, evalJs: `document.querySelector('[data-theme-quick="news"]').click()` })
    await capture(cdp, { width: 390, height: 844, dsf: 1, mobile: true, file: '35-数据页-日报-移动端.png', hash: '#/data', waitSel: '.dt-bento', evalJs: `document.querySelector('[data-theme-quick="news"]').click(); (() => { const td=document.getElementById('tagdrawer'); const c=td && td.querySelector('[data-close]'); if(td && !td.hidden && c) c.click(); })()` })
    await capture(cdp, { width: 1280, height: 1000, dsf: 1, mobile: false, file: '36-时间流-日报-桌面.png', hash: '#/timeline', waitSel: '.card.kcard', viewportOnly: true, evalJs: `document.querySelector('[data-theme-quick="news"]').click()` })
    await capture(cdp, { width: 1280, height: 1000, dsf: 1, mobile: false, file: '37-文档-搜索-桌面.png', hash: '#/docs', waitSel: '.doccard', viewportOnly: true, evalJs: `(() => { const i=document.querySelector('[data-doc-search]'); if(i){ i.value='城市'; i.dispatchEvent(new Event('input',{bubbles:true})); } })()` })
    await capture(cdp, { width: 1280, height: 1000, dsf: 1, mobile: false, file: '38-喜欢与大纲-搜索-桌面.png', hash: '#/library', waitSel: '.lib-search', viewportOnly: true, evalJs: `(() => { const a=document.querySelector('[data-lib-search="fav"]'); if(a){ a.value='读书'; a.dispatchEvent(new Event('input',{bubbles:true})); } const b=document.querySelector('[data-lib-search="ol"]'); if(b){ b.value='闪念-06'; b.dispatchEvent(new Event('input',{bubbles:true})); } })()` })
    await capture(cdp, { width: 390, height: 844, dsf: 1, mobile: true, file: '39-喜欢与大纲-搜索-移动端.png', hash: '#/library', waitSel: '.lib-search', viewportOnly: true, evalJs: `(() => { const a=document.querySelector('[data-lib-search="fav"]'); if(a){ a.value='读书'; a.dispatchEvent(new Event('input',{bubbles:true})); } })()` })
    // v2.8.1：墨夜下的平滑趋势图 + 1040 以下双列 Bento（逐行填满、无半幅空位）
    await capture(cdp, { width: 1280, height: 1000, dsf: 1, mobile: false, file: '40-近六个月趋势-墨夜-桌面.png', hash: '#/data', waitSel: '.dt-line-card', clipSel: '.dt-line-card', padTop: 24, evalJs: `document.querySelector('[data-theme-quick="night"]').click()` })
    await capture(cdp, { width: 1024, height: 1000, dsf: 1, mobile: false, file: '41-数据页-窄屏双列-日报.png', hash: '#/data', waitSel: '.dt-bento', clipSel: '.dt-bento', padTop: 24, evalJs: `document.querySelector('[data-theme-quick="news"]').click()` })
    // v3.0：统一文件流（按文档 / 按增量：年 / 月切换 + 日 → 文档两级）
    await capture(cdp, { width: 1280, height: 1000, dsf: 1, mobile: false, file: '42-文件流-按文档-日报-桌面.png', hash: '#/files?mode=doc', waitSel: '.flow-doc .fileitem', viewportOnly: true, evalJs: `document.querySelector('[data-theme-quick="news"]').click(); (() => { const b = document.querySelector('.flow-doc .fi-toggle'); if (b) b.click(); })()` })
    await capture(cdp, { width: 1280, height: 1000, dsf: 1, mobile: false, file: '43-文件流-按增量-日报-桌面.png', hash: '#/files?mode=incr', waitSel: '.flow-incr .incr-layout', evalJs: `document.querySelector('[data-theme-quick="news"]').click(); (() => { const m = document.querySelector('[data-incr-month="2026-09"]'); if (m) m.click(); })()` })
    await capture(cdp, { width: 1280, height: 1000, dsf: 1, mobile: false, file: '44-文件流-按增量-墨夜-桌面.png', hash: '#/files?mode=incr', waitSel: '.flow-incr .incr-layout', evalJs: `document.querySelector('[data-theme-quick="night"]').click(); (() => { const m = document.querySelector('[data-incr-month="2026-09"]'); if (m) m.click(); const g = document.querySelector('.incgroup .ig-toggle'); if (g) g.click(); })()` })
    await capture(cdp, { width: 390, height: 844, dsf: 1, mobile: true, file: '45-文件流-按增量-日报-移动端.png', hash: '#/files?mode=incr', waitSel: '.flow-incr .incr-layout', viewportOnly: true, evalJs: `document.querySelector('[data-theme-quick="news"]').click(); (() => { const m = document.querySelector('[data-incr-month="2026-09"]'); if (m) m.click(); const td = document.getElementById('tagdrawer'); const c = td && td.querySelector('[data-close]'); if (td && !td.hidden && c) c.click(); })()` })
    await capture(cdp, { width: 390, height: 844, dsf: 1, mobile: true, file: '46-文件流-按文档-日报-移动端.png', hash: '#/files?mode=doc', waitSel: '.flow-doc .fileitem', viewportOnly: true, evalJs: `document.querySelector('[data-theme-quick="news"]').click(); (() => { const td = document.getElementById('tagdrawer'); const c = td && td.querySelector('[data-close]'); if (td && !td.hidden && c) c.click(); })()` })
    await capture(cdp, { width: 1280, height: 1000, dsf: 1, mobile: false, file: '47-文件流-按增量-玻璃-桌面.png', hash: '#/files?mode=incr', waitSel: '.flow-incr .incr-layout', evalJs: `document.querySelector('[data-theme-quick="glass"]').click(); (() => { const m = document.querySelector('[data-incr-month="2026-09"]'); if (m) m.click(); })()` })
    // v3.1：移动端 App 壳层（顶栏 / 底部导航 / 搜索覆盖层 / 抽屉分页 / 五主题 / 窄屏 / 更多）
    await capture(cdp, { width: 390, height: 844, dsf: 1, mobile: true, file: '48-移动端-时间流-日报-顶栏与底部导航.png', hash: '#/timeline', waitSel: '.card.kcard', viewportOnly: true, evalJs: `document.querySelector('[data-theme-quick="news"]').click()` })
    await capture(cdp, { width: 390, height: 844, dsf: 1, mobile: true, file: '49-移动端-数据页首屏-日报.png', hash: '#/data', waitSel: '.dt-bento', viewportOnly: true, evalJs: `document.querySelector('[data-theme-quick="news"]').click()` })
    await capture(cdp, { width: 390, height: 844, dsf: 1, mobile: true, file: '50-移动端-搜索覆盖层-日报.png', hash: '#/search', waitSel: '#q', viewportOnly: true, evalJs: `document.querySelector('[data-theme-quick="news"]').click(); (() => { const q=document.getElementById('q'); if(q && !document.body.classList.contains('msearch-open')) document.getElementById('mh-search').click(); })()` })
    await capture(cdp, { width: 390, height: 844, dsf: 1, mobile: true, file: '51-移动端-抽屉导航-日报.png', hash: '#/data', waitSel: '.dt-kpis', viewportOnly: true, evalJs: `document.querySelector('[data-theme-quick="news"]').click(); document.getElementById('mob-nav-btn').click()` })
    await capture(cdp, { width: 390, height: 844, dsf: 1, mobile: true, file: '52-移动端-抽屉标签筛选-玻璃.png', hash: '#/data', waitSel: '.dt-kpis', viewportOnly: true, evalJs: `document.querySelector('[data-theme-quick="glass"]').click(); document.getElementById('mob-nav-btn').click(); const s=document.querySelector('[data-mseg="tags"]'); if(s) s.click()` })
    await capture(cdp, { width: 390, height: 844, dsf: 1, mobile: true, file: '53-移动端-数据页首屏-玻璃.png', hash: '#/data', waitSel: '.dt-bento', viewportOnly: true, evalJs: `document.querySelector('[data-theme-quick="glass"]').click()` })
    await capture(cdp, { width: 390, height: 844, dsf: 1, mobile: true, file: '54-移动端-文件流按增量-墨夜.png', hash: '#/files?mode=incr', waitSel: '.flow-incr .incr-layout', viewportOnly: true, evalJs: `document.querySelector('[data-theme-quick="night"]').click(); (() => { const m = document.querySelector('[data-incr-month="2026-09"]'); if (m) m.click(); })()` })
    await capture(cdp, { width: 390, height: 844, dsf: 1, mobile: true, file: '55-移动端-日历-日报.png', hash: '#/calendar', waitSel: '.cal-head', viewportOnly: true, evalJs: `document.querySelector('[data-theme-quick="news"]').click()` })
    await capture(cdp, { width: 390, height: 844, dsf: 1, mobile: true, file: '56-移动端-全部视图-更多-日报.png', hash: '#/timeline', waitSel: '.card.kcard', viewportOnly: true, evalJs: `document.querySelector('[data-theme-quick="news"]').click(); document.getElementById('mn-more').click()` })
    await capture(cdp, { width: 390, height: 844, dsf: 1, mobile: true, file: '57-移动端-设置-日报.png', hash: '#/settings', waitSel: '.theme-cards', viewportOnly: true, evalJs: `document.querySelector('[data-theme-quick="news"]').click()` })
    await capture(cdp, { width: 320, height: 640, dsf: 1, mobile: true, file: '58-移动端-窄屏320-时间流.png', hash: '#/timeline', waitSel: '.card.kcard', viewportOnly: true, evalJs: `document.querySelector('[data-theme-quick="news"]').click()` })
  } finally {
    cdp.close()
    try { proc.kill() } catch (e) { }
    await sleep(300)
    try { fs.rmSync(prof, { recursive: true, force: true }) } catch (e) { }
  }
  console.log('done')
})().catch((e) => { console.error(e && e.stack || e); process.exit(1) })