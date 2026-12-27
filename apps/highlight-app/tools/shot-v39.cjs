'use strict'
/* v39 视觉抽查：搜索页 / 统计页 / 侧栏热力图 / 写作区。一次跑完看全，不反复截。 */
const http = require('node:http')
const fs = require('node:fs')
const path = require('node:path')
const ROOT = path.join(__dirname, '..')
const OUT = path.join(ROOT, '.shots-v39')
if (!fs.existsSync(OUT)) fs.mkdirSync(OUT)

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
const REAL = path.join(OUT, 'real-snapshot.json')

;(async () => {
  await new Promise((r) => server.listen(8232, r))
  let chromium
  try { chromium = require('playwright-core').chromium } catch (e) { console.error('no playwright-core'); process.exit(2) }
  const browser = await chromium.launch({ executablePath: EDGE })
  const base = 'http://127.0.0.1:8232/highlight-app.html'

  async function prep(page, w, h) {
    await page.addInitScript(() => {
      try { localStorage.clear(); localStorage.setItem('hlb-guide:v1', '1') } catch (e) { }
    })
    await page.goto(base + '?nodemo=1&noguide=1', { waitUntil: 'load' })
    await page.waitForTimeout(300)
    const txt = fs.readFileSync(REAL, 'utf8')
    await page.evaluate(async (t) => { window.__HLB.ingestText(t, 'snapshot.json', false) }, txt)
    await page.waitForTimeout(600)
  }

  async function shot(page, name) {
    await page.waitForTimeout(200)
    // 归档图不该被瞬时 toast 盖住（截图里曾挡住底部总结）；只影响截图，不动 App 行为
    await page.evaluate(() => {
      document.querySelectorAll('#toast,[class*="toast"]').forEach((t) => { t.style.visibility = 'hidden' })
    })
    await page.screenshot({ path: path.join(OUT, name) })
    await page.evaluate(() => {
      document.querySelectorAll('#toast,[class*="toast"]').forEach((t) => { t.style.visibility = '' })
    })
    console.log('shot', name)
  }

  // 0) 延迟补测后「展开全文」按钮是否最终都在（defer 不能丢功能）
  {
    const page = await browser.newPage({ viewport: { width: 412, height: 900 } })
    await prep(page)
    await page.waitForTimeout(1200)
    const ov = await page.evaluate(() => {
      const cards = Array.from(document.querySelectorAll('.card[data-block]'))
      const long = cards.filter((c) => (c.querySelector('.c') || {}).textContent && c.querySelector('.c').textContent.length >= 60)
      const shown = long.filter((c) => { const b = c.querySelector('[data-cexp]'); return b && !b.hidden })
      return { mounted: cards.length, long: long.length, withBtn: shown.length }
    })
    console.log('overflow-buttons', JSON.stringify(ov))
    await page.close()
  }

  // 1) 移动端搜索页空态
  {
    const page = await browser.newPage({ viewport: { width: 412, height: 900 }, deviceScaleFactor: 2 })
    await prep(page)
    await page.evaluate(() => { location.hash = '#/search' })
    await page.waitForTimeout(450)
    await shot(page, '1-search-mobile.png')
    await page.close()
  }

  // 2) 移动端统计页（顶部 + 中部两段）
  {
    const page = await browser.newPage({ viewport: { width: 412, height: 900 }, deviceScaleFactor: 2 })
    await prep(page)
    await page.evaluate(() => { location.hash = '#/stats' })
    await page.waitForTimeout(500)
    await shot(page, '2-stats-top.png')
    await page.evaluate(() => window.scrollTo(0, 1150))
    await shot(page, '3-stats-mid.png')
    await page.evaluate(() => window.scrollTo(0, 2600))
    await shot(page, '4-stats-charts.png')
    await page.close()
  }

  // 3) 移动端侧栏热力图
  {
    const page = await browser.newPage({ viewport: { width: 412, height: 900 }, deviceScaleFactor: 2 })
    await prep(page)
    await page.click('#btn-tags')
    await page.waitForTimeout(300)
    await page.evaluate(() => {
      const h = document.querySelector('.rail-heat')
      if (h) h.scrollIntoView({ block: 'start' })
    })
    await shot(page, '5-rail-heat.png')
    await page.close()
  }

  // 4) 移动端写作区（创作数据入口）
  {
    const page = await browser.newPage({ viewport: { width: 412, height: 900 }, deviceScaleFactor: 2 })
    await prep(page)
    await page.evaluate(() => { location.hash = '#/draft' })
    await page.waitForTimeout(450)
    await shot(page, '6-write.png')
    await page.close()
  }

  // 5) 养成页：树只在页面内，没有悬浮图标
  {
    const page = await browser.newPage({ viewport: { width: 412, height: 900 }, deviceScaleFactor: 2 })
    await prep(page)
    await page.evaluate(() => { location.hash = '#/grow' })
    await page.waitForTimeout(450)
    const flo = await page.evaluate(() => ({
      tree: !!document.querySelector('#gh-avatar .tree-svg'),
      floatPet: !!document.querySelector('.pet-body, .pet-bubble, #pet-root'),
    }))
    console.log('grow-check', JSON.stringify(flo))
    await shot(page, '8-grow-tree.png')
    await page.close()
  }

  // 6) 设置页「创作数据与同步」
  {
    const page = await browser.newPage({ viewport: { width: 412, height: 900 }, deviceScaleFactor: 2 })
    await prep(page)
    await page.evaluate(() => { location.hash = '#/settings' })
    await page.waitForTimeout(450)
    await page.evaluate(() => {
      const h = Array.from(document.querySelectorAll('h3')).find((x) => /创作数据与同步/.test(x.textContent))
      if (h) { h.scrollIntoView({ block: 'start' }); window.scrollBy(0, -80) }
    })
    await shot(page, '9-settings-sync.png')
    await page.close()
  }

  // 7) 宽屏统计页
  {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 })
    await prep(page)
    await page.evaluate(() => { location.hash = '#/stats' })
    await page.waitForTimeout(500)
    await shot(page, '7-stats-wide.png')
    await page.close()
  }

  await browser.close()
  server.close()
  console.log('done')
})().catch((e) => { console.error(e); process.exit(1) })
