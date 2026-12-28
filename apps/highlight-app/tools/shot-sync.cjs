'use strict'
/* GitHub 云同步卡实拍（豆包工作）：Edge headless + 原生 CDP。
   24：纸页主题配置卡（已绑定私有仓库、密码框隐藏 Token）；
   25：墨夜主题点「从云端拉取…」（拦截页面 fetch 注入一份演示数据包），真实走通差异预览流程后拍预览卡。
   用法：node tools/shot-sync.cjs [输出目录] */
const fs = require('node:fs')
const path = require('node:path')
const { spawn } = require('node:child_process')

const ROOT = path.join(__dirname, '..')
const OUT = process.argv[2] || path.join(ROOT, '交付', '工作台App-1.0', '预览')
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const BASE = 'file:///' + path.join(ROOT, 'highlight-app.html').replace(/\\/g, '/').replace(/[^\x00-\x7F]/g, (c) => encodeURIComponent(c)) + '?noguide=1'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function connect(wsUrl) {
  const ws = new WebSocket(wsUrl)
  let seq = 0
  const pending = new Map()
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(String(ev.data))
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
    ready,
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
  const port = 13300 + Math.floor(Math.random() * 600)
  const prof = path.join(require('node:os').tmpdir(), 'edge-shot-sync-' + Date.now())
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

async function shootClip(cdp, file, sel) {
  await cdp.send('Runtime.evaluate', {
    expression: `(function(){
      ['mobnav','tabs','mobhead'].forEach(function(id){ var el = document.getElementById(id); if (el) el.style.setProperty('display','none','important'); });
      window.scrollTo(0, 0);
    })()`,
  })
  await sleep(200)
  const info = await evalJs(cdp, `(() => {
    document.querySelectorAll('#toast,[class*="toast"]').forEach(n => n.style.visibility = 'hidden');
    const el = document.querySelector(${JSON.stringify(sel)});
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: Math.max(0, r.left + scrollX), y: Math.max(0, r.top + scrollY), w: r.width, h: r.height, txt: el.querySelector('h3') && el.querySelector('h3').textContent, dark: document.documentElement.getAttribute('data-mode') };
  })()`)
  if (!info) throw new Error('找不到截图目标 ' + sel)
  await sleep(180)
  const png = await cdp.send('Page.captureScreenshot', {
    format: 'png', fromSurface: true, captureBeyondViewport: true,
    clip: { x: Math.max(0, info.x - 6), y: Math.max(0, info.y - 6), width: info.w + 12, height: info.h + 12, scale: 1 },
  })
  fs.mkdirSync(OUT, { recursive: true })
  fs.writeFileSync(path.join(OUT, file), Buffer.from(png.data, 'base64'))
  console.log('shot', file, 'title=', info.txt, 'dark=', info.dark)
}

;(async () => {
  const { proc, wsUrl } = await launch()
  const cdp = connect(wsUrl)
  await cdp.ready
  try {
    await cdp.send('Page.enable')
    await cdp.send('Runtime.enable')

    // 24 纸页配置卡
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true })
    await cdp.send('Page.navigate', { url: BASE + '#/health' })
    await sleep(700)
    await evalJs(cdp, `(() => {
      HL.store.saveSettings({ theme: 'page' });
      HL.cloudSync.saveConfig({
        token: 'github_pat_11ABCDEFGHIJ_5x9k2LmPqR',
        repo: 'li228398/workbench-backup', branch: 'main', path: HL.cloudSync.DEFAULT_PATH,
        autoPush: true, lastPushAt: Date.now() - 3 * 3600000, lastPullAt: Date.now() - 26 * 3600000,
      });
      localStorage.setItem('hlb:notes', JSON.stringify([{ t: '本机闪念甲' }]));
      window.__HLB.render();
      return true;
    })()`)
    await sleep(500)
    await shootClip(cdp, '24-移动端-GitHub云同步卡-纸页.png', '[data-ghsync-card]')

    // 25 墨夜：拦截 pull 的 fetch 返回模拟远端包，走真实「拉取 → 差异预览」流程
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true })
    await cdp.send('Page.navigate', { url: BASE + '?t=2#/health' })
    await sleep(700)
    await evalJs(cdp, `(() => {
      HL.store.saveSettings({ theme: 'night' });
      HL.cloudSync.saveConfig({ token: 'github_pat_11ABCDEFGHIJ_5x9k2LmPqR', repo: 'li228398/workbench-backup', branch: 'main', autoPush: true });
      localStorage.setItem('hlb:notes', JSON.stringify([{ t: '本机原有的闪念甲' }]));
      return true;
    })()`)
    await cdp.send('Page.reload', { ignoreCache: true })
    await sleep(900)
    await evalJs(cdp, `(() => {
      const remoteText = HL.pack.build({
        'hlb:notes': JSON.stringify([{ t: '另一台手机新增的闪念乙' }]),
        'hlb:draft': JSON.stringify({ text: '远端新同步过来的草稿段落', src: [] }),
      }, { appVer: 'v1.0' }).text;
      const realFetch = window.fetch.bind(window);
      window.fetch = (url, opts) => {
        if (String(url).indexOf('/repos/li228398/workbench-backup/contents/') >= 0) {
          const h = (opts && opts.headers) || {};
          const accept = h.Accept || h.accept || '';
          if (String(accept).indexOf('github.raw') >= 0) {
            return Promise.resolve(new Response(remoteText, { status: 200, headers: { 'Content-Type': 'text/plain' } }));
          }
          return Promise.resolve(new Response(JSON.stringify({ type: 'file', sha: 'demo_sha', content: '' }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
        }
        return realFetch(url, opts);
      };
      return true;
    })()`)
    await sleep(300)
    await evalJs(cdp, `document.querySelector('[data-gh-btn="pull"]').click(); true`)
    for (let i = 0; i < 30; i++) {
      await sleep(100)
      const okPreview = await evalJs(cdp, `!!(document.querySelector('.hp-preview') && document.querySelector('.gh-msg') && document.querySelector('.gh-msg').textContent.includes('已从云端拉取'))`)
      if (okPreview) break
    }
    await shootClip(cdp, '25-移动端-GitHub云同步差异预览-墨夜.png', '.hp-preview')
  } finally {
    cdp.close()
    try { proc.kill() } catch (e) {}
  }
  console.log('sync shots done ->', OUT)
})().catch((e) => { console.error(e); process.exit(1) })
