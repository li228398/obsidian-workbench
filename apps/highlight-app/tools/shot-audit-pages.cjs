'use strict'
/* 拍摄数据、文档与大纲、文件流、写作区、设置页的移动端局部实拍用于目检 */
const fs = require('node:fs')
const path = require('node:path')
const { spawn } = require('node:child_process')
const ROOT = path.join(__dirname, '..')
const OUT = path.join(require('node:os').tmpdir(), 'audit-shots-v12')
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const BASE = 'file:///' + path.join(ROOT, 'highlight-app.html').replace(/\\/g, '/').replace(/[^\x00-\x7F]/g, (c) => encodeURIComponent(c)) + '?noguide=1'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
function connect(wsUrl) {
  const ws = new WebSocket(wsUrl)
  let seq = 0
  const pending = new Map()
  ws.addEventListener('message', (ev) => {
    const m = JSON.parse(String(ev.data))
    if (m.id && pending.has(m.id)) { const { res, rej } = pending.get(m.id); pending.delete(m.id); m.error ? rej(new Error(m.error.message)) : res(m.result) }
  })
  const ready = new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', () => rej(new Error('ws'))) })
  return { ready, send: (method, params) => new Promise((res, rej) => { const id = ++seq; pending.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params: params || {} })) }), close: () => { try { ws.close() } catch (e) {} } }
}
async function launch() {
  const port = 17000 + Math.floor(Math.random() * 500)
  const proc = spawn(EDGE, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--remote-debugging-port=' + port, '--user-data-dir=' + path.join(require('node:os').tmpdir(), 'edge-sh-' + Date.now()), 'about:blank'], { stdio: 'ignore' })
  for (let i = 0; i < 60; i++) {
    await sleep(150)
    try { const l = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); const p = l.find((t) => t.type === 'page'); if (p) return { proc, wsUrl: p.webSocketDebuggerUrl } } catch (e) {}
  }
  throw new Error('no cdp')
}
async function evalJs(cdp, expression) {
  const r = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails))
  return r.result ? r.result.value : undefined
}
;(async () => {
  fs.mkdirSync(OUT, { recursive: true })
  const { proc, wsUrl } = await launch()
  const cdp = connect(wsUrl); await cdp.ready
  await cdp.send('Page.enable'); await cdp.send('Runtime.enable')
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true })
  await cdp.send('Page.navigate', { url: BASE + '#/data' })
  await sleep(2200)
  const shots = [
    { route: 'data', sel: '.dt-donut-card', name: 'audit-data-donut.png' },
    { route: 'data', sel: '.dt-bento', name: 'audit-data-bento-top.png', offset: -10 },
    { route: 'library', sel: '.dt-prefs', name: 'audit-library-prefs.png', offset: -10 },
    { route: 'files', name: 'audit-files-top.png', scroll: 0 },
    { route: 'draft', sel: '.dw-head', name: 'audit-draft-head.png', offset: -60 },
    { route: 'docs', name: 'audit-docs-top.png', scroll: 0 },
  ]
  for (const s of shots) {
    await evalJs(cdp, `location.hash = '#/${s.route}'`)
    await sleep(650)
    const clip = await evalJs(cdp, `(() => {
      window.scrollTo(0, 0)
      ${s.sel ? `const el = document.querySelector(${JSON.stringify(s.sel)}); if (el) { const r = el.getBoundingClientRect(); return { x: 0, y: Math.max(0, r.top + window.scrollY + (${s.offset || 0})), width: 390, height: Math.min(1400, r.height + Math.abs(${s.offset || 0}) + 20), scale: 2 } }` : ''}
      return { x: 0, y: 0, width: 390, height: 844, scale: 2 }
    })()`)
    await sleep(250)
    const png = await cdp.send('Page.captureScreenshot', { format: 'png', clip: Object.assign({ scale: 2 }, clip), captureBeyondViewport: true })
    fs.writeFileSync(path.join(OUT, s.name), Buffer.from(png.data, 'base64'))
    console.log('shot', s.name)
  }
  cdp.close(); try { proc.kill() } catch (e) {}
})().catch((e) => { console.error(e); process.exit(1) })
