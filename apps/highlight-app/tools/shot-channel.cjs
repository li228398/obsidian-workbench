'use strict'
/* v1.1 频道视图视觉核对：手机 412px 为主，真镜像 + 系统 Edge。
   用法：node tools/shot-channel.cjs */
const http = require('node:http')
const fs = require('node:fs')
const path = require('node:path')
const ROOT = path.join(__dirname, '..')
const OUT = path.join(ROOT, '.shots-v1.1')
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
  await new Promise((r) => server.listen(8238, r))
  const chromium = require('playwright-core').chromium
  const browser = await chromium.launch({ executablePath: EDGE })
  const base = 'http://127.0.0.1:8238/highlight-app.html?nodemo=1&noguide=1'
  const raw = JSON.parse(fs.readFileSync(REAL, 'utf8'))
  const nowMs = Date.now()
  ;(raw.blocks || []).forEach((b, i) => { if (i < 6) b.createdAt = nowMs - i * 5400000 })
  const txt = JSON.stringify(raw)

  async function prep(page, view) {
    await page.addInitScript(() => {
      try { localStorage.clear(); localStorage.setItem('hlb-guide:v1', '1') } catch (e) { }
    })
    await page.goto(base, { waitUntil: 'load' })
    await page.waitForTimeout(250)
    await page.evaluate(async (t) => { window.__HLB.ingestText(t, 'snapshot.json', false) }, txt)
    await page.waitForTimeout(550)
    await page.evaluate((v) => { location.hash = '#/' + (v || 'channel'); window.__HLB.render() }, view || 'channel')
    await page.waitForTimeout(350)
  }
  async function shot(page, name) {
    await page.waitForTimeout(180)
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
    const minH = (s) => {
      const a = Array.from(document.querySelectorAll(s)).map((e) => e.getBoundingClientRect().height)
      return a.length ? Math.round(Math.min(...a)) : 0
    }
    return {
      rows: document.querySelectorAll('.ch-row').length,
      posts: document.querySelectorAll('.ch-post').length,
      rowMinH: minH('.ch-row'),
      actMinH: minH('.ch-act'),
      tabMinH: minH('.ch-tab'),
      hScroll: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      bodyBg: getComputedStyle(document.body).backgroundColor,
      postBg: getComputedStyle(document.querySelector('.ch-post') || document.body).backgroundColor,
    }
  })
  const renderPerf = (page) => page.evaluate(() => {
    const a = []
    for (let i = 0; i < 12; i++) { const t = performance.now(); window.__HLB.render(); a.push(performance.now() - t) }
    a.sort((x, y) => x - y)
    return { median: Math.round(a[6] * 10) / 10, max: Math.round(a[11] * 10) / 10 }
  })

  // 1) 手机 · 频道列表
  {
    const page = await browser.newPage({ viewport: { width: 412, height: 900 }, deviceScaleFactor: 2 })
    await prep(page, 'channel')
    console.log('list-geom', JSON.stringify(await geom(page)))
    console.log('list-render-ms', JSON.stringify(await renderPerf(page)))
    await shot(page, '1-channel-list.png')
    await page.close()
  }

  // 2) 手机 · 频道内帖子流
  {
    const page = await browser.newPage({ viewport: { width: 412, height: 900 }, deviceScaleFactor: 2 })
    await prep(page, 'channel')
    await page.locator('.ch-row').first().click()
    await page.waitForTimeout(420)
    console.log('inner-geom', JSON.stringify(await geom(page)))
    console.log('inner-render-ms', JSON.stringify(await renderPerf(page)))
    await shot(page, '2-channel-inner.png')
    await page.close()
  }

  // 3) 稍后 / 不再推荐：标一条、切到稍后分区
  {
    const page = await browser.newPage({ viewport: { width: 412, height: 900 }, deviceScaleFactor: 2 })
    await prep(page, 'channel')
    await page.locator('.ch-row').first().click()
    await page.waitForTimeout(380)
    await page.locator('[data-chlater]').first().click()
    await page.waitForTimeout(300)
    await page.locator('[data-chsec="later"]').click()
    await page.waitForTimeout(360)
    console.log('later-geom', JSON.stringify(await geom(page)))
    await shot(page, '3-channel-later.png')
    await page.evaluate(() => { location.hash = '#/channel'; window.__HLB.render() })
    await page.waitForTimeout(360)
    console.log('later-list', await page.evaluate(() => !!document.querySelector('[data-chlaterlist]')))
    await shot(page, '3b-channel-later-list.png')
    await page.close()
  }

  // 4) 自建分类面板
  {
    const page = await browser.newPage({ viewport: { width: 412, height: 900 }, deviceScaleFactor: 2 })
    await prep(page, 'channel')
    await page.locator('[data-cheditor]').first().click()
    await page.waitForTimeout(300)
    await page.locator('#ch-editor').scrollIntoViewIfNeeded()
    await page.evaluate(() => window.scrollBy(0, -96))
    await page.waitForTimeout(180)
    await shot(page, '4-channel-editor.png')
    await page.close()
  }

  // 5) 深色主题 · 频道内
  {
    const page = await browser.newPage({ viewport: { width: 412, height: 900 }, deviceScaleFactor: 2 })
    await prep(page, 'channel')
    await page.locator('.ch-row').first().click()
    await page.waitForTimeout(380)
    await page.evaluate(() => {
      const h = document.documentElement
      h.setAttribute('data-theme', 'forest'); h.setAttribute('data-mode', 'dark')
    })
    await page.waitForTimeout(280)
    console.log('dark-geom', JSON.stringify(await geom(page)))
    await shot(page, '5-channel-dark.png')
    await page.close()
  }

  // 6) 秋季主题 · 频道列表
  {
    const page = await browser.newPage({ viewport: { width: 412, height: 900 }, deviceScaleFactor: 2 })
    await prep(page, 'channel')
    await page.evaluate(() => {
      const h = document.documentElement
      h.setAttribute('data-theme', 'season'); h.setAttribute('data-season', 'autumn'); h.setAttribute('data-mode', 'light')
    })
    await page.waitForTimeout(280)
    await shot(page, '6-channel-season.png')
    await page.close()
  }

  // 7) 宽屏自适应（卡片两列，不是桌面文档双栏）
  {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 })
    await prep(page, 'channel')
    await page.locator('.ch-row').first().click()
    await page.waitForTimeout(420)
    console.log('wide-geom', JSON.stringify(await geom(page)))
    await shot(page, '7-channel-wide.png')
    await page.close()
  }

  await browser.close()
  server.close()
  console.log('done')
})().catch((e) => { console.error(e); process.exit(1) })
