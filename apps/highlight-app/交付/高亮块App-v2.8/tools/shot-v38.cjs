'use strict'
/* 一次性视觉抽查（v38）：引导 / 镜像状态卡 / 侧栏展开 / 宽屏设置。跑完即删。 */
const http = require('node:http')
const fs = require('node:fs')
const path = require('node:path')
const ROOT = path.join(__dirname, '..')
const OUT = path.join(ROOT, '.shots')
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

;(async () => {
  await new Promise((r) => server.listen(8231, r))
  let chromium
  try { chromium = require('playwright-core').chromium } catch (e) { console.error('no playwright-core'); process.exit(2) }
  const browser = await chromium.launch({ executablePath: EDGE })
  const base = 'http://127.0.0.1:8231/highlight-app.html'

  async function prep(page, skipGuide) {
    await page.addInitScript((skip) => { try { localStorage.clear(); if (skip) localStorage.setItem('hlb-guide:v1', '1') } catch (e) { } }, skipGuide !== false)
    await page.goto(base + '?nodemo=1', { waitUntil: 'load' })
    await page.waitForTimeout(300)
    await page.evaluate(async () => {
      const t = await (await fetch('./sample/snapshot.json')).text()
      window.__HLB.ingestText(t, 'snapshot.json', false)
    })
    await page.waitForTimeout(500)
  }

  // 1) 移动端引导（浅色）
  {
    const page = await browser.newPage({ viewport: { width: 412, height: 900 }, deviceScaleFactor: 2 })
    await prep(page, false)
    await page.evaluate(() => { try { localStorage.removeItem('hlb-guide:v1') } catch (e) { } })
    await page.evaluate(() => window.__HLB.showGuide())
    await page.waitForTimeout(250)
    await page.screenshot({ path: path.join(OUT, 's1-guide-mobile.png') })
    // 第 3 步
    await page.click('#guide .gd-next'); await page.waitForTimeout(120)
    await page.click('#guide .gd-next'); await page.waitForTimeout(150)
    await page.screenshot({ path: path.join(OUT, 's2-guide-step3.png') })
    await page.close()
  }

  // 2) 移动端设置页镜像卡
  {
    const page = await browser.newPage({ viewport: { width: 412, height: 900 }, deviceScaleFactor: 2 })
    await prep(page, true)
    await page.evaluate(() => { try { localStorage.setItem('hlb-guide:v1', '1') } catch (e) { } })
    await page.evaluate(() => { location.hash = '#/settings' })
    await page.waitForTimeout(400)
    await page.evaluate(() => { const h = Array.from(document.querySelectorAll('h3')).find((x) => /镜像状态/.test(x.textContent)); if (h) { h.scrollIntoView({ block: 'start' }); window.scrollBy(0, -74) } })
    await page.waitForTimeout(250)
    await page.screenshot({ path: path.join(OUT, 's3-settings-mirror.png') })
    await page.close()
  }

  // 3) 移动端侧栏：展开两层
  {
    const page = await browser.newPage({ viewport: { width: 412, height: 900 }, deviceScaleFactor: 2 })
    await prep(page, true)
    await page.evaluate(() => { try { localStorage.setItem('hlb-guide:v1', '1') } catch (e) { } })
    await page.click('#btn-tags')
    await page.waitForTimeout(250)
    await page.evaluate(() => {
      const rows = Array.from(document.querySelectorAll('.tagnode-row'))
      const p = rows.find((r) => { const t = r.querySelector('.tagtri'); return t && t.textContent })
      if (p) p.click()
    })
    await page.waitForTimeout(200)
    await page.evaluate(() => {
      const sec = document.querySelector('.rail-sec-tag')
      if (sec) sec.scrollIntoView({ block: 'start' })
    })
    await page.waitForTimeout(250)
    await page.screenshot({ path: path.join(OUT, 's4-sidebar-tree.png') })
    await page.close()
  }

  // 4) 深色主题：设置页镜像卡
  {
    const page = await browser.newPage({ viewport: { width: 412, height: 900 }, deviceScaleFactor: 2 })
    await page.addInitScript(() => {
      try { localStorage.clear(); localStorage.setItem('hlb-guide:v1', '1'); localStorage.setItem('hlb:settings', JSON.stringify({ mode: 'dark', theme: 'forest' })) } catch (e) { }
    })
    await page.goto(base + '?nodemo=1', { waitUntil: 'load' })
    await page.waitForTimeout(300)
    await page.evaluate(async () => {
      const t = await (await fetch('./sample/snapshot.json')).text()
      window.__HLB.ingestText(t, 'snapshot.json', false)
    })
    await page.waitForTimeout(400)
    await page.evaluate(() => { location.hash = '#/settings' })
    await page.waitForTimeout(400)
    await page.evaluate(() => { const h = Array.from(document.querySelectorAll('h3')).find((x) => /镜像状态/.test(x.textContent)); if (h) { h.scrollIntoView({ block: 'start' }); window.scrollBy(0, -74) } })
    await page.waitForTimeout(250)
    await page.screenshot({ path: path.join(OUT, 's5-settings-dark.png') })
    await page.close()
  }

  // 5) 宽屏设置页
  {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 })
    await prep(page, true)
    await page.evaluate(() => { try { localStorage.setItem('hlb-guide:v1', '1') } catch (e) { } })
    await page.evaluate(() => { location.hash = '#/settings' })
    await page.waitForTimeout(400)
    await page.evaluate(() => { const h = Array.from(document.querySelectorAll('h3')).find((x) => /镜像状态/.test(x.textContent)); if (h) { h.scrollIntoView({ block: 'start' }); window.scrollBy(0, -74) } })
    await page.waitForTimeout(250)
    await page.screenshot({ path: path.join(OUT, 's6-desktop-settings.png') })
    await page.close()
  }

  await browser.close()
  server.close()
  console.log('done ->', OUT)
})()
