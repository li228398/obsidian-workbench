'use strict'
/* 真实浏览器性能基线：冷启动首屏 / 解析 / render / 切统计页。3 次中位。 */
const http = require('node:http')
const fs = require('node:fs')
const path = require('node:path')
const ROOT = path.join(__dirname, '..')
const OUT = path.join(ROOT, '.shots-v39')
const REAL = path.join(OUT, 'real-snapshot.json')
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8' }
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0])
  if (p === '/') p = '/highlight-app.html'
  const f = path.join(ROOT, p)
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end('nf') }
  res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' })
  fs.createReadStream(f).pipe(res)
})
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const median = (a) => { const s = a.slice().sort((x, y) => x - y); return s[Math.floor(s.length / 2)] }
const r1 = (n) => Math.round(n * 10) / 10

;(async () => {
  await new Promise((r) => server.listen(8233, r))
  const chromium = require('playwright-core').chromium
  const browser = await chromium.launch({ executablePath: EDGE })
  const base = 'http://127.0.0.1:8233/highlight-app.html?nodemo=1&noguide=1'
  const txt = fs.readFileSync(REAL, 'utf8')
  const res = { cold: [], ingest: [], reingest: [], render: [], stats: [] }

  for (let k = 0; k < 3; k++) {
    const page = await browser.newPage({ viewport: { width: 412, height: 900 }, deviceScaleFactor: 1 })
    await page.addInitScript(() => { try { localStorage.clear(); localStorage.setItem('hlb-guide:v1', '1') } catch (e) { } })
    const t0 = Date.now()
    await page.goto(base, { waitUntil: 'load' })
    await page.waitForTimeout(200)
    // 冷启动到「首屏有卡片」：把真实快照灌进去，等第一张卡进 DOM
    const cold = await page.evaluate(async (t) => {
      const a = performance.now()
      window.__HLB.ingestText(t, 'snapshot.json', false)
      const b = performance.now()
      return { parse: b - a, at: b }
    }, txt)
    await page.waitForSelector('.card', { timeout: 15000 })
    const coldMs = Date.now() - t0
    res.cold.push(coldMs)
    res.ingest.push(cold.parse)
    // 第二次读同一份（切回前台 / 点刷新 / 重选同一文件的代理指标）
    res.reingest.push(await page.evaluate((t) => {
      const a = performance.now()
      window.__HLB.ingestText(t, 'snapshot.json', false)
      return performance.now() - a
    }, txt))

    // 同一页内量 render() 与切统计页（10 次 / 3 次取中位）
    const rr = await page.evaluate(() => {
      const out = []
      for (let i = 0; i < 10; i++) {
        const a = performance.now(); window.__HLB.render(); out.push(performance.now() - a)
      }
      return out
    })
    res.render.push(median(rr))

    const st = []
    for (let i = 0; i < 3; i++) {
      const a = Date.now()
      await page.evaluate((j) => { location.hash = j % 2 ? '#/timeline' : '#/stats' }, i)
      await page.waitForTimeout(60)
      st.push(Date.now() - a)
    }
    res.stats.push(median(st))
    await page.close()
  }

  const summary = {}
  for (const k of Object.keys(res)) summary[k] = r1(median(res[k]))
  summary._raw = Object.fromEntries(Object.entries(res).map(([k, v]) => [k, v.map(r1)]))
  summary._snapshotBytes = Buffer.byteLength(txt)
  console.log(JSON.stringify(summary, null, 2))
  await browser.close(); server.close()
})().catch((e) => { console.error(e); process.exit(1) })
