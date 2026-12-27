'use strict'
/* v1.0 视觉抽查：今日工作台 + 数据健康 + 差异预览，真镜像 + 真 Edge。
   用法：node tools/shot-v1.cjs */
const http = require('node:http')
const fs = require('node:fs')
const path = require('node:path')
const ROOT = path.join(__dirname, '..')
const OUT = path.join(ROOT, '.shots-v1')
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
  await new Promise((r) => server.listen(8237, r))
  const chromium = require('playwright-core').chromium
  const browser = await chromium.launch({ executablePath: EDGE })
  const base = 'http://127.0.0.1:8237/highlight-app.html?nodemo=1&noguide=1'
  // views.blockCreatedAt 有按对象引用的缓存，不能在页面里改内存对象；
  // 这里先在 Node 侧改好 JSON 再 ingest，缓存自然就是新值。
  const raw = JSON.parse(fs.readFileSync(REAL, 'utf8'))
  const nowMs = Date.now(), nd = new Date(nowMs)
  const maxDay = Math.min(15, nd.getDate())
  ;(raw.blocks || []).forEach((b, i) => {
    if (i < 3) b.createdAt = nowMs - i * 3600000
    else if (i < 24) b.createdAt = new Date(nd.getFullYear(), nd.getMonth(), 1 + (i % maxDay), 9 + (i % 9)).getTime()
  })
  const txt = JSON.stringify(raw)

  // 真镜像里的落笔日期集中在 2026-10；把一部分块挪到本月/今天，
  // 才能在截图里看到「今日 N 块 / 本月 N 块」的非空形态。只改内存对象，不动文件。
  async function prep(page, view) {
    await page.addInitScript(() => {
      try { localStorage.clear(); localStorage.setItem('hlb-guide:v1', '1') } catch (e) { }
    })
    await page.goto(base, { waitUntil: 'load' })
    await page.waitForTimeout(250)
    await page.evaluate(async (t) => { window.__HLB.ingestText(t, 'snapshot.json', false) }, txt)
    await page.waitForTimeout(550)
    return page.evaluate((v) => {
      const blocks = window.__HLB.S.snap.blocks || []
      window.localStorage.setItem('hlb:searchHist', JSON.stringify(['复利', '读书', '写作']))
      location.hash = '#/' + (v || 'home')
      window.__HLB.render()
      return { blocks: blocks.length, todayKpi: (document.querySelectorAll('.hm-kpi b')[0] || {}).textContent || '' }
    }, view || 'home')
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
    const minH = (s) => {
      const a = Array.from(document.querySelectorAll(s)).map((e) => e.getBoundingClientRect().height)
      return a.length ? Math.round(Math.min(...a)) : 0
    }
    return {
      hero: r('.hm-hero'), kpi: r('.hm-kpi'), judge: r('.hm-judge'),
      kpiN: document.querySelectorAll('.hm-kpi').length,
      todoN: document.querySelectorAll('.hm-todo').length,
      linkMinH: minH('.hm-link'), chipMinH: minH('.hm-chip'), goMinH: minH('.hm-go'),
      hScroll: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      heroBg: getComputedStyle(document.querySelector('.hm-hero') || document.body).backgroundColor,
      judgeColor: getComputedStyle(document.querySelector('.hm-judge') || document.body).color,
    }
  })

  // 1) 移动端 · 今日工作台（浅色）
  {
    const page = await browser.newPage({ viewport: { width: 412, height: 900 }, deviceScaleFactor: 2 })
    const info = await prep(page, 'home')
    await page.waitForTimeout(350)
    console.log('data', JSON.stringify(info))
    console.log('geom-mobile', JSON.stringify(await geom(page)))
    const perf = await page.evaluate(() => {
      const a = []
      for (let i = 0; i < 12; i++) { const t = performance.now(); window.__HLB.render(); a.push(performance.now() - t) }
      a.sort((x, y) => x - y)
      return { median: Math.round(a[6] * 10) / 10, max: Math.round(a[11] * 10) / 10 }
    })
    console.log('home-render-ms', JSON.stringify(perf))
    await shot(page, '1-home-mobile.png')
    await page.close()
  }

  // 2) 深色
  {
    const page = await browser.newPage({ viewport: { width: 412, height: 900 }, deviceScaleFactor: 2 })
    await prep(page, 'home')
    await page.evaluate(() => {
      const h = document.documentElement
      h.setAttribute('data-theme', 'forest'); h.setAttribute('data-mode', 'dark')
    })
    await page.waitForTimeout(260)
    console.log('geom-dark', JSON.stringify(await geom(page)))
    await shot(page, '2-home-dark.png')
    await page.close()
  }

  // 3) 季节主题（秋）
  {
    const page = await browser.newPage({ viewport: { width: 412, height: 900 }, deviceScaleFactor: 2 })
    await prep(page, 'home')
    await page.evaluate(() => {
      const h = document.documentElement
      h.setAttribute('data-theme', 'season'); h.setAttribute('data-season', 'autumn'); h.setAttribute('data-mode', 'light')
    })
    await page.waitForTimeout(260)
    await shot(page, '3-home-season.png')
    await page.close()
  }

  // 4) 宽屏
  {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 })
    await prep(page, 'home')
    await page.waitForTimeout(320)
    console.log('geom-wide', JSON.stringify(await geom(page)))
    await shot(page, '4-home-wide.png')
    await page.close()
  }

  // 5) 数据健康页
  {
    const page = await browser.newPage({ viewport: { width: 412, height: 900 }, deviceScaleFactor: 2 })
    await prep(page, 'health')
    await page.waitForTimeout(320)
    console.log('health-geom', JSON.stringify(await page.evaluate(() => ({
      kpiN: document.querySelectorAll('.hp-kpi').length,
      rowN: document.querySelectorAll('.hp-row').length,
      todoN: document.querySelectorAll('.hp-todo-row').length,
      hScroll: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      btnMinH: Math.round(Math.min(...Array.from(document.querySelectorAll('.health .set-btn')).map((e) => e.getBoundingClientRect().height))),
    }))))
    await shot(page, '5-health-mobile.png')
    await page.close()
  }

  // 6) 导入差异预览（含覆盖二次确认）
  {
    const page = await browser.newPage({ viewport: { width: 412, height: 900 }, deviceScaleFactor: 2 })
    await prep(page, 'health')
    await page.evaluate(() => {
      const pack = window.HL.pack
      const built = pack.build({
        'hlb:notes': JSON.stringify([{ id: 'n1' }, { id: 'n2' }]),
        'hl-like:demo-1': '2',
        'hlb:settings': '{"theme":"ink"}',
      }, { appVer: 'v1.0' })
      const parsed = pack.parse(built.text)
      window.__HLB.S.packPreview = { keys: parsed.keys, payload: parsed.payload, diff: pack.diff(parsed.keys), warnings: [] }
      window.__HLB.render()
    })
    await page.waitForTimeout(320)
    // 用 playwright 的滚动定位，别用 window.scrollTo：hashchange 的 rAF 会把它拉回顶部
    await page.locator('.hp-preview').scrollIntoViewIfNeeded()
    await page.waitForTimeout(150)
    await shot(page, '6-health-preview.png')
    await page.evaluate(() => { const b = document.querySelector('#pack-replace'); if (b) b.click() })
    await page.waitForTimeout(220)
    console.log('replace-confirm', await page.evaluate(() => (document.querySelector('#pack-replace') || {}).textContent || ''))
    await page.locator('#pack-replace').scrollIntoViewIfNeeded()
    await page.waitForTimeout(120)
    await shot(page, '7-health-preview-confirm.png')
    await page.close()
  }

  // 8) 设置页启动页开关
  {
    const page = await browser.newPage({ viewport: { width: 412, height: 900 }, deviceScaleFactor: 2 })
    await prep(page, 'settings')
    await page.waitForTimeout(320)
    await page.locator('[data-startview-pick]').first().scrollIntoViewIfNeeded()
    await page.waitForTimeout(180)
    await shot(page, '8-settings-startview.png')
    await page.close()
  }

  await browser.close()
  server.close()
  console.log('done')
})().catch((e) => { console.error(e); process.exit(1) })
