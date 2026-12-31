'use strict'
/* 豆包工作：拍摄 2026-12-31 全局打磨改后实拍（390×844 @2x），并输出新预览图 15–18 到交付目录 */
const fs = require('node:fs')
const path = require('node:path')
const { spawn } = require('node:child_process')
const ROOT = path.join(__dirname, '..')
const TMP = path.join(require('node:os').tmpdir(), 'audit-shots-v12-after')
const PREVIEW = path.join(ROOT, '交付', '工作台App-1.2', '预览')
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
  const port = 18000 + Math.floor(Math.random() * 500)
  const proc = spawn(EDGE, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--remote-debugging-port=' + port, '--user-data-dir=' + path.join(require('node:os').tmpdir(), 'edge-ps-' + Date.now()), 'about:blank'], { stdio: 'ignore' })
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
  fs.mkdirSync(TMP, { recursive: true })
  fs.mkdirSync(PREVIEW, { recursive: true })
  const { proc, wsUrl } = await launch()
  const cdp = connect(wsUrl); await cdp.ready
  await cdp.send('Page.enable'); await cdp.send('Runtime.enable')
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true })
  await cdp.send('Page.navigate', { url: BASE + '#/data' })
  await sleep(2400)

  const demoJson = fs.readFileSync(path.join(ROOT, 'sample', 'snapshot.doc-outline.json'), 'utf8')
  await evalJs(cdp, `window.__HLB.ingestText(${JSON.stringify(demoJson)}, 'snapshot.doc-outline.json', false)`)
  await sleep(500)

  async function capture(opts) {
    if (opts.route) {
      await evalJs(cdp, `location.hash = ${JSON.stringify('#/' + opts.route)}`)
      await sleep(700)
    }
    if (opts.preJs) { await evalJs(cdp, opts.preJs); await sleep(900) }
    const clip = await evalJs(cdp, `(() => {
      window.scrollTo(0, 0)
      ${opts.sel ? `const el = document.querySelector(${JSON.stringify(opts.sel)}); if (el) { el.scrollIntoView({ block: 'start' }); const r = el.getBoundingClientRect(); return { x: 0, y: Math.max(0, r.top + window.scrollY - ${opts.offset ?? 10}), width: 390, height: Math.min(1400, r.height + ${opts.offset ?? 10} + 20), scale: 2 } }` : ''}
      return { x: 0, y: 0, width: 390, height: 844, scale: 2 }
    })()`)
    await sleep(300)
    const png = await cdp.send('Page.captureScreenshot', { format: 'png', clip: Object.assign({ scale: 2 }, clip), captureBeyondViewport: true })
    const buf = Buffer.from(png.data, 'base64')
    fs.writeFileSync(path.join(TMP, opts.file), buf)
    if (opts.preview) fs.writeFileSync(path.join(PREVIEW, opts.preview), buf)
    const info = await evalJs(cdp, `JSON.stringify({ hash: location.hash, found: (document.querySelector('.dl-found') || {}).textContent || '' })`)
    console.log('shot', opts.file, clip.height + 'px', info)
  }

  await capture({ route: 'data', sel: '.dt-donut-card', file: 'after-data-donut.png', preview: '15-移动端-数据页主题版图左环右图例横排紧凑.png' })
  await capture({ route: 'library', sel: '.dt-prefs', offset: 16, file: 'after-library-prefs.png', preview: '16-移动端-文档与大纲紧凑胶囊条与模拟数据.png' })
  await capture({
    route: 'library',
    file: 'after-outline-jump.png',
    preview: '17-移动端-大纲收藏点击直达同名第二节标题标亮.png',
    preJs: `(() => {
      location.hash = '#/library'
    })()`,
  })
  await evalJs(cdp, `(() => {
    const cards = Array.from(document.querySelectorAll('.dt-ol'))
    const c = cards.find((x) => (x.textContent || '').includes('注意：这篇有两个「小结」'))
    if (c) c.click()
  })()`)
  await sleep(900)
  const clip17 = await evalJs(cdp, `(() => {
    const f = document.querySelector('.dl-found')
    if (f) f.scrollIntoView({ block: 'center' })
    const y = Math.max(0, window.scrollY - 20)
    return { x: 0, y, width: 390, height: 844, scale: 2 }
  })()`)
  await sleep(250)
  const png17 = await cdp.send('Page.captureScreenshot', { format: 'png', clip: clip17, captureBeyondViewport: true })
  const buf17 = Buffer.from(png17.data, 'base64')
  fs.writeFileSync(path.join(TMP, 'after-outline-jump.png'), buf17)
  fs.writeFileSync(path.join(PREVIEW, '17-移动端-大纲收藏点击直达同名第二节标题标亮.png'), buf17)
  console.log('shot 17 real jump', await evalJs(cdp, `JSON.stringify({ hash: decodeURIComponent(location.hash), found: (document.querySelector('.dl-found') || {}).textContent || '' })`))
  await capture({ route: 'files', file: 'after-files-top.png', preview: '18-移动端-文件流横向胶囊徽章与紧凑日期.png' })
  await capture({ route: 'docs', file: 'after-docs-top.png' })
  await capture({ route: 'draft', sel: '.dw-head', file: 'after-draft-head.png', offset: -70 })
  // 单独拍写作区 2×2 工具网格（截断到 .dw-tools-row 不含 sticky header 干扰）
  const clipDw = await evalJs(cdp, `(() => {
    const el = document.querySelector('.dw-tools-row')
    if (!el) return { x: 0, y: 0, width: 390, height: 220, scale: 2 }
    const r = el.getBoundingClientRect()
    return { x: 16, y: Math.max(0, r.top + window.scrollY - 16), width: 358, height: Math.min(180, r.height + 24), scale: 2 }
  })()`)
  const pngDw = await cdp.send('Page.captureScreenshot', { format: 'png', clip: clipDw, captureBeyondViewport: true })
  fs.writeFileSync(path.join(TMP, 'after-draft-tools-grid.png'), Buffer.from(pngDw.data, 'base64'))
  console.log('draft grid computed display:', await evalJs(cdp, `getComputedStyle(document.querySelector('.dw-tools-row')).display`))

  cdp.close(); try { proc.kill() } catch (e) {}
})().catch((e) => { console.error(e); process.exit(1) })
