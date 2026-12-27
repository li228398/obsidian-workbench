'use strict'
/* ingestText 内部分段计时（真实 Edge，3 次中位） */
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
const median = (a) => a.slice().sort((x, y) => x - y)[Math.floor(a.length / 2)]
;(async () => {
  await new Promise((r) => server.listen(8234, r))
  const browser = await require('playwright-core').chromium.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe' })
  const page = await browser.newPage({ viewport: { width: 412, height: 900 } })
  await page.goto('http://127.0.0.1:8234/highlight-app.html?nodemo=1&noguide=1', { waitUntil: 'load' })
  const txt = fs.readFileSync(REAL, 'utf8')
  const runs = []
  for (let k = 0; k < 3; k++) {
    runs.push(await page.evaluate((t) => {
      const out = {}
      let a = performance.now(); JSON.parse(t); out.parse = performance.now() - a
      a = performance.now(); HL.contract.validateText(t); out.validateText = performance.now() - a
      a = performance.now(); localStorage.setItem('__perf_a', t); localStorage.setItem('__perf_b', t); out.ls2x = performance.now() - a
      localStorage.removeItem('__perf_a'); localStorage.removeItem('__perf_b')
      a = performance.now(); new Blob([t]).size; out.blob = performance.now() - a
      a = performance.now(); window.__HLB.rebuildOrder(); out.rebuild = performance.now() - a
      a = performance.now(); window.__HLB.render(); out.render = performance.now() - a
      return out
    }, txt))
  }
  const keys = Object.keys(runs[0])
  const res = {}
  for (const k of keys) res[k] = Math.round(median(runs.map((r) => r[k])) * 10) / 10
  console.log(JSON.stringify(res, null, 2))
  await browser.close(); server.close()
})().catch((e) => { console.error(e); process.exit(1) })
