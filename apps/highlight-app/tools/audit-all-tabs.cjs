'use strict'
/* 全 App 移动端走查（豆包工作）：390×844 视口下遍历全部导航路由 + 详情页，
   采集横向溢出、平铺按钮行、小字(<11px)数量、超高卡、空白页、渲染耗时与控制台异常。 */
const fs = require('node:fs')
const path = require('node:path')
const { spawn } = require('node:child_process')

const ROOT = path.join(__dirname, '..')
const OUT = process.argv[2] || path.join(require('node:os').tmpdir(), 'audit-all-tabs-v12')
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const BASE = 'file:///' + path.join(ROOT, 'highlight-app.html').replace(/\\/g, '/').replace(/[^\x00-\x7F]/g, (c) => encodeURIComponent(c)) + '?noguide=1'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function connect(wsUrl) {
  const ws = new WebSocket(wsUrl)
  let seq = 0
  const pending = new Map()
  const errors = []
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(String(ev.data))
    if (msg.method === 'Runtime.exceptionThrown') {
      errors.push((msg.params.exceptionDetails && (msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text)) || 'exception')
    }
    if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
      errors.push((msg.params.args || []).map((a) => a.value || a.description || '').join(' ').slice(0, 200))
    }
    if (msg.id && pending.has(msg.id)) {
      const { res, rej } = pending.get(msg.id)
      pending.delete(msg.id)
      if (msg.error) rej(new Error(msg.error.message)); else res(msg.result)
    }
  })
  const ready = new Promise((res, rej) => {
    ws.addEventListener('open', res)
    ws.addEventListener('error', () => rej(new Error('ws error')))
  })
  return {
    ready, errors,
    send(method, params) {
      return new Promise((res, rej) => {
        const id = ++seq
        pending.set(id, { res, rej })
        ws.send(JSON.stringify({ id, method, params: params || {} }))
      })
    },
    close() { try { ws.close() } catch (e) {} },
  }
}

async function launch() {
  const port = 16400 + Math.floor(Math.random() * 400)
  const prof = path.join(require('node:os').tmpdir(), 'edge-audit-' + Date.now())
  const proc = spawn(EDGE, [
    '--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check',
    '--remote-debugging-port=' + port, '--user-data-dir=' + prof, '--window-size=1280,1200', 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] })
  for (let i = 0; i < 60; i++) {
    await sleep(150)
    try {
      const r = await fetch(`http://127.0.0.1:${port}/json/list`)
      const list = await r.json()
      const page = list.find((t) => t.type === 'page')
      if (page && page.webSocketDebuggerUrl) return { proc, wsUrl: page.webSocketDebuggerUrl }
    } catch (e) {}
  }
  try { proc.kill() } catch (e) {}
  throw new Error('Edge CDP 未就绪')
}

async function evalJs(cdp, expression) {
  const r = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
  if (r.exceptionDetails) throw new Error('页面脚本异常: ' + JSON.stringify(r.exceptionDetails.exception || r.exceptionDetails.text))
  return r.result ? r.result.value : undefined
}

const PROBE = `(() => {
  const vw = window.innerWidth
  const main = document.getElementById('main') || document.querySelector('main') || document.body
  const hOverflow = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - vw
  const isVis = (el) => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return r.width > 0 && r.height > 0 && cs.display !== 'none' && cs.visibility !== 'hidden' }
  // 1. 小字统计（fontSize < 11px 的直接文本节点所属元素）
  const tinyByCls = {}
  let tinyCount = 0
  main.querySelectorAll('*').forEach((el) => {
    if (el.closest('.drawer, .modal, [hidden], svg, .gx-hud')) return
    const ownText = Array.from(el.childNodes).filter((n) => n.nodeType === 3).map((n) => n.textContent.trim()).join('')
    if (!ownText) return
    if (!isVis(el)) return
    const fs = parseFloat(getComputedStyle(el).fontSize)
    if (fs > 0 && fs < 11) {
      tinyCount++
      const k = el.tagName.toLowerCase() + '.' + String(el.className || '').trim().split(/\\s+/)[0] + '(' + fs + 'px)'
      tinyByCls[k] = (tinyByCls[k] || 0) + 1
    }
  })
  const topTiny = Object.entries(tinyByCls).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k, n]) => k + '×' + n)
  // 2. 平铺小按钮行：≥4 个短文案直接 button 子元素且折行（top 值 ≥2 个）
  const flatRows = []
  main.querySelectorAll('div, section, header').forEach((el) => {
    const btns = Array.from(el.children).filter((c) => c.tagName === 'BUTTON')
    if (btns.length < 4) return
    const visBtns = btns.filter(isVis)
    if (visBtns.length < 4) return
    const shortBtns = visBtns.filter((b) => b.textContent.trim().length <= 8)
    if (shortBtns.length < 4) return
    const maxH = Math.max(...shortBtns.map((b) => b.getBoundingClientRect().height))
    if (maxH > 34) return
    const tops = new Set(shortBtns.map((b) => Math.round(b.getBoundingClientRect().top / 4)))
    if (tops.size >= 2) flatRows.push(el.className + '[' + shortBtns.length + '个/' + tops.size + '行/' + Math.round(maxH) + 'px高]: ' + shortBtns.slice(0, 8).map((b) => b.textContent.trim()).join(' '))
  })
  // 3. 超高主卡/分区（>900px）
  const tallCards = []
  main.querySelectorAll('article, section, .card, [class$="-card"]').forEach((el) => {
    if (el.parentElement && el.parentElement.closest('article, section')) return
    if (!isVis(el)) return
    const h = el.getBoundingClientRect().height
    if (h > 900) tallCards.push((el.className || el.tagName).toString().slice(0, 50) + ':' + Math.round(h) + 'px')
  })
  const h1 = main.querySelector('h1, h2, .dn, .rt-card-t, .me-t, .t1')
  return {
    hash: location.hash,
    overflow: Math.round(hOverflow),
    tinyCount, topTiny,
    flatRows: flatRows.slice(0, 4),
    tallCards: tallCards.slice(0, 4),
    mainTextLen: (main.innerText || '').trim().length,
    heading: h1 ? h1.textContent.trim().slice(0, 30) : '',
    bodyH: document.body.scrollHeight,
  }
})()`

;(async () => {
  fs.mkdirSync(OUT, { recursive: true })
  const { proc, wsUrl } = await launch()
  const cdp = connect(wsUrl)
  await cdp.ready
  const results = []
  try {
    await cdp.send('Page.enable')
    await cdp.send('Runtime.enable')
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true })
    await cdp.send('Page.navigate', { url: BASE + '#/timeline' })
    await sleep(2200)
    // 确保有演示数据（file:// 下 fetch JSON 可能失败，用 window.__HLB_DEMO_SNAPSHOT__ 兜底）
    await evalJs(cdp, `(async () => {
      const HL = window.HL || window.__HLB
      if (!document.querySelector('main .empty, #main .empty') || true) {
        const snap = window.__HLB_DEMO_SNAPSHOT__
        if (snap) localStorage.setItem('hlb:lastGood', JSON.stringify(snap))
      }
      return !!localStorage.getItem('hlb:lastGood')
    })()`)
    await sleep(400)
    const firstIds = await evalJs(cdp, `(() => {
      const st = window.HL && HL.store ? HL.store.loadSnapshot() : { text: null }
      let s = null
      try { s = JSON.parse(st.text || '{}') } catch (e) {}
      if (!s || !s.blocks || !s.blocks.length) {
        try { s = JSON.parse(localStorage.getItem('hlb:snap') || '{}') } catch (e) {}
      }
      const b = s && s.blocks && s.blocks[0]
      const d = s && s.docs && (s.docs.find((x) => x.text && x.text.split('\\n').length > 40) || s.docs[0])
      return { blockId: b ? b.id : '', docPath: d ? d.path : (b ? b.filePath : '') }
    })()`)
    const routes = [
      'timeline', 'data', 'library', 'files', 'docs', 'flip', 'like', 'calendar', 'review', 'stats',
      'search', 'grow', 'updates', 'archive', 'reply', 'note', 'draft', 'health', 'home', 'channel',
      'galaxy', 'rhythm', 'plugin-usage', 'me', 'settings',
    ]
    if (firstIds.docPath) routes.push('doc/' + encodeURIComponent(firstIds.docPath))
    if (firstIds.blockId) routes.push('block/' + encodeURIComponent(firstIds.blockId))

    for (const r of routes) {
      const beforeErr = cdp.errors.length
      const t0 = Date.now()
      await evalJs(cdp, `(() => { location.hash = '#/${r}'; return true })()`)
      await sleep(r === 'galaxy' ? 900 : 520)
      const ms = Date.now() - t0
      const info = await evalJs(cdp, PROBE)
      results.push(Object.assign({ route: r, navMs: ms, errors: cdp.errors.slice(beforeErr).slice(0, 2) }, info))
    }
    fs.writeFileSync(path.join(OUT, 'audit-report.json'), JSON.stringify(results, null, 2), 'utf8')
    for (const x of results) {
      console.log(`${x.route.padEnd(34)} over=${x.overflow} tiny=${x.tinyCount} txt=${x.mainTextLen} h=${x.bodyH} ms=${x.navMs} err=${x.errors.length} | flat=${x.flatRows.length} tall=${x.tallCards.length} ${x.flatRows.length ? ' | ' + x.flatRows[0] : ''}`)
    }
  } finally {
    cdp.close()
    try { proc.kill() } catch (e) {}
  }
})().catch((e) => { console.error(e); process.exit(1) })
