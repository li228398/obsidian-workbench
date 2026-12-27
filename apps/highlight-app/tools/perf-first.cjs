'use strict'
/* 首次 ingestText 分段归因：包装可拦截的全局/对象方法，剩余算作「render + 其它」 */
const http = require('node:http'), fs = require('node:fs'), path = require('node:path')
const ROOT = path.join(__dirname, '..')
const REAL = path.join(ROOT, '.shots-v39', 'real-snapshot.json')
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8' }
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]); if (p === '/') p = '/highlight-app.html'
  const f = path.join(ROOT, p)
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end('nf') }
  res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' })
  fs.createReadStream(f).pipe(res)
})
;(async () => {
  await new Promise((r) => server.listen(8235, r))
  const browser = await require('playwright-core').chromium.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe' })
  const page = await browser.newPage({ viewport: { width: 412, height: 900 } })
  await page.addInitScript(() => { try { localStorage.clear(); localStorage.setItem('hlb-guide:v1', '1') } catch (e) { } })
  await page.goto('http://127.0.0.1:8235/highlight-app.html?nodemo=1&noguide=1', { waitUntil: 'load' })
  await page.waitForTimeout(200)
  const txt = fs.readFileSync(REAL, 'utf8')
  const out = await page.evaluate((t) => {
    const acc = {}
    const wrap = (obj, key, label) => {
      const orig = obj[key]
      if (typeof orig !== 'function') return
      obj[key] = function (...a) {
        const s = performance.now(); const r = orig.apply(this, a)
        acc[label] = (acc[label] || 0) + (performance.now() - s); return r
      }
    }
    wrap(JSON, 'parse', 'JSON.parse')
    wrap(HL.contract, 'validateText', 'validateText')
    wrap(Storage.prototype, 'setItem', 'localStorage.setItem')
    wrap(Storage.prototype, 'getItem', 'localStorage.getItem')
    const st = window.__HLB.store
    ;['saveSnapshot', 'saveMeta', 'pushUpdate', 'loadUpdates', 'pruneLikes', 'pushLog', 'loadLog', 'readCount', 'allLiked'].forEach((k) => wrap(st, k, 'store.' + k))
    const OB = window.Blob
    window.Blob = function (...a) { const s = performance.now(); const r = new OB(...a); acc.Blob = (acc.Blob || 0) + (performance.now() - s); return r }
    const a = performance.now()
    window.__HLB.ingestText(t, 'snapshot.json', false)
    const total = performance.now() - a
    const known = Object.values(acc).reduce((x, y) => x + y, 0)
    return { total, known, other: total - known, parts: acc }
  }, txt)
  const r1 = (n) => Math.round(n * 10) / 10
  const parts = Object.fromEntries(Object.entries(out.parts).map(([k, v]) => [k, r1(v)]))
  console.log(JSON.stringify({ total: r1(out.total), known: r1(out.known), other_render_and_rest: r1(out.other), parts }, null, 2))
  await browser.close(); server.close()
})().catch((e) => { console.error(e); process.exit(1) })
