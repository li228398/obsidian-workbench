'use strict'
/* CDP 采样：首次 ingestText 的 130ms 到底花在哪个函数（不改产品代码） */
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
  await new Promise((r) => server.listen(8236, r))
  const browser = await require('playwright-core').chromium.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe' })
  const page = await browser.newPage({ viewport: { width: 412, height: 900 } })
  await page.addInitScript(() => { try { localStorage.clear(); localStorage.setItem('hlb-guide:v1', '1') } catch (e) { } })
  await page.goto('http://127.0.0.1:8236/highlight-app.html?nodemo=1&noguide=1', { waitUntil: 'load' })
  await page.waitForTimeout(250)
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Profiler.enable')
  await cdp.send('Profiler.setSamplingInterval', { interval: 100 })
  await cdp.send('Profiler.start')
  const txt = fs.readFileSync(REAL, 'utf8')
  await page.evaluate((t) => window.__HLB.ingestText(t, 'snapshot.json', false), txt)
  const { profile } = await cdp.send('Profiler.stop')
  const byId = new Map(profile.nodes.map((n) => [n.id, n]))
  const self = new Map()
  const total = profile.samples.length
  for (const id of profile.samples) {
    const n = byId.get(id); if (!n) continue
    const f = n.callFrame
    const key = (f.functionName || '(anonymous)') + ' @ ' + (f.url || '').split('/').pop() + ':' + (f.lineNumber + 1)
    self.set(key, (self.get(key) || 0) + 1)
  }
  const top = Array.from(self.entries()).sort((a, b) => b[1] - a[1]).slice(0, 18)
    .map(([k, v]) => `${String((v / total * 100).toFixed(1)).padStart(5)}%  ${k}`)
  console.log('samples=' + total + '\n' + top.join('\n'))
  await browser.close(); server.close()
})().catch((e) => { console.error(e); process.exit(1) })
