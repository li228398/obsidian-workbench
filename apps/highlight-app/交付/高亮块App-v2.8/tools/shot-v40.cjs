'use strict'
/* v40 日历升级视觉抽查：真镜像 + 真 Edge，一次跑完看全（含几何/性能断言）。
   用法：node tools/shot-v40.cjs */
const http = require('node:http')
const fs = require('node:fs')
const path = require('node:path')
const ROOT = path.join(__dirname, '..')
const OUT = path.join(ROOT, '.shots-v40')
if (!fs.existsSync(OUT)) fs.mkdirSync(OUT)
const REAL = path.join(ROOT, '.shots-v39', 'real-snapshot.json')
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png' }
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0])
  if (p === '/') p = '/highlight-app.html'
  const f = path.join(ROOT, p)
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end('nf') }
  res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' })
  fs.createReadStream(f).pipe(res)
})
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'

;(async () => {
  await new Promise((r) => server.listen(8236, r))
  const chromium = require('playwright-core').chromium
  const browser = await chromium.launch({ executablePath: EDGE })
  const base = 'http://127.0.0.1:8236/highlight-app.html?nodemo=1&noguide=1'
  const txt = fs.readFileSync(REAL, 'utf8')

  async function prep(page) {
    await page.addInitScript(() => {
      try { localStorage.clear(); localStorage.setItem('hlb-guide:v1', '1') } catch (e) { }
    })
    await page.goto(base, { waitUntil: 'load' })
    await page.waitForTimeout(250)
    await page.evaluate(async (t) => { window.__HLB.ingestText(t, 'snapshot.json', false) }, txt)
    await page.waitForTimeout(550)
    // 落到块数最多的月份，手帐才有东西可看
    return page.evaluate(() => {
      const cnt = new Map()
      for (const b of (window.__HLB.S.snap.blocks || [])) {
        const ms = b.createdAt || 0
        if (!ms) continue
        const d = new Date(ms)
        const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
        cnt.set(k, (cnt.get(k) || 0) + 1)
      }
      const top = [...cnt.entries()].sort((a, b) => b[1] - a[1])[0]
      const ym = top ? top[0] : `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}`
      window.__HLB.S.calYm = ym
      window.__HLB.S.calDay = ''
      location.hash = '#/calendar'
      window.__HLB.render()
      return { ym, n: top ? top[1] : 0 }
    })
  }
  async function shot(page, name) {
    await page.waitForTimeout(220)
    await page.evaluate(() => {
      document.querySelectorAll('#toast,[class*="toast"]').forEach((t) => { t.style.visibility = 'hidden' })
    })
    await page.screenshot({ path: path.join(OUT, name) })
    await page.evaluate(() => {
      document.querySelectorAll('#toast,[class*="toast"]').forEach((t) => { t.style.visibility = '' })
    })
    console.log('shot', name)
  }
  const geom = (page) => page.evaluate(() => {
    const r = (s) => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return { w: Math.round(b.width), h: Math.round(b.height) } }
    const cells = Array.from(document.querySelectorAll('.cal-cell:not(.out)'))
    const smallest = cells.length ? Math.round(Math.min(...cells.map((c) => Math.min(c.getBoundingClientRect().width, c.getBoundingClientRect().height)))) : 0
    return {
      hero: r('.cm-hero'), bars: r('.cm-bars'), ring: r('.cm-ring'),
      barN: document.querySelectorAll('.cm-bars .cm-bar').length,
      cellMin: smallest,
      hScroll: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ringColor: getComputedStyle(document.querySelector('.cm-ring-fg') || document.body).stroke,
      heroBg: getComputedStyle(document.querySelector('.cm-hero') || document.body).backgroundColor,
    }
  })

  // 1) 移动端：月度手帐 + 月历格子
  {
    const page = await browser.newPage({ viewport: { width: 412, height: 900 }, deviceScaleFactor: 2 })
    const info = await prep(page)
    await page.waitForTimeout(350)
    console.log('month', JSON.stringify(info))
    console.log('geom-mobile', JSON.stringify(await geom(page)))
    const perf = await page.evaluate(() => {
      const a = []
      for (let i = 0; i < 12; i++) { const t = performance.now(); window.__HLB.render(); a.push(performance.now() - t) }
      a.sort((x, y) => x - y)
      return { median: Math.round(a[6] * 10) / 10, max: Math.round(a[11] * 10) / 10 }
    })
    console.log('calendar-render-ms', JSON.stringify(perf))
    await shot(page, '1-calendar-mobile.png')
    await page.close()
  }

  // 2) 移动端：选中某天 → 当日速写
  {
    const page = await browser.newPage({ viewport: { width: 412, height: 900 }, deviceScaleFactor: 2 })
    await prep(page)
    await page.evaluate(() => {
      const b = document.querySelector('.cm-bar.on') || document.querySelector('.cal-cell.has')
      if (b) b.click()
    })
    await page.waitForTimeout(350)
    await page.evaluate(() => {
      const e = document.querySelector('.cm-day')
      if (e) window.scrollTo(0, Math.max(0, e.getBoundingClientRect().top + window.scrollY - 24))
    })
    await page.waitForTimeout(200)
    console.log('day-sketch', JSON.stringify(await page.evaluate(() => ({
      hourBars: document.querySelectorAll('.cm-hours .cm-h').length,
      quote: (document.querySelector('.cm-quote') || {}).textContent?.slice(0, 30) || '',
      tags: document.querySelectorAll('.cm-day .cm-tag').length,
      daybar: !!document.querySelector('.cal-daybar'),
    }))))
    await shot(page, '2-calendar-day.png')
    await page.close()
  }

  // 3) 移动端：空月引导
  {
    const page = await browser.newPage({ viewport: { width: 412, height: 900 }, deviceScaleFactor: 2 })
    await prep(page)
    await page.evaluate(() => { window.__HLB.S.calYm = '2027-01'; window.__HLB.S.calDay = ''; window.__HLB.render() })
    await page.waitForTimeout(300)
    await shot(page, '3-calendar-empty.png')
    await page.close()
  }

  // 4) 移动端：热力模式 + 一年足迹
  {
    const page = await browser.newPage({ viewport: { width: 412, height: 900 }, deviceScaleFactor: 2 })
    await prep(page)
    await page.evaluate(() => { const b = document.querySelector('[data-mode="heat"]'); if (b) b.click() })
    await page.waitForTimeout(350)
    await shot(page, '4-calendar-heat.png')
    await page.close()
  }

  // 5) 宽屏
  {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 })
    await prep(page)
    await page.waitForTimeout(350)
    console.log('geom-wide', JSON.stringify(await geom(page)))
    await shot(page, '5-calendar-wide.png')
    await page.close()
  }

  // 6) 深色模式（只改 html 属性，CSS 变量应自动接管）
  {
    const page = await browser.newPage({ viewport: { width: 412, height: 900 }, deviceScaleFactor: 2 })
    await prep(page)
    await page.evaluate(() => {
      const h = document.documentElement
      h.setAttribute('data-theme', 'forest'); h.setAttribute('data-mode', 'dark')
    })
    await page.waitForTimeout(250)
    console.log('geom-dark', JSON.stringify(await geom(page)))
    await shot(page, '6-calendar-dark.png')
    // 深色 + 空月：实心按钮最容易出现「白字压浅 accent」，单独留一张
    await page.evaluate(() => {
      const h = document.documentElement
      h.setAttribute('data-theme', 'forest'); h.setAttribute('data-mode', 'dark')
      window.__HLB.S.calYm = '2027-01'; window.__HLB.S.calDay = ''; window.__HLB.render()
    })
    await page.waitForTimeout(250)
    await shot(page, '8-calendar-dark-empty.png')
    await page.close()
  }

  // 7) 季节主题（验证不写死配色）
  {
    const page = await browser.newPage({ viewport: { width: 412, height: 900 }, deviceScaleFactor: 2 })
    await prep(page)
    await page.evaluate(() => {
      const h = document.documentElement
      h.setAttribute('data-theme', 'season'); h.setAttribute('data-season', 'autumn'); h.setAttribute('data-mode', 'light')
    })
    await page.waitForTimeout(250)
    await shot(page, '7-calendar-season.png')
    await page.close()
  }

  await browser.close()
  server.close()
  console.log('done')
})().catch((e) => { console.error(e); process.exit(1) })
