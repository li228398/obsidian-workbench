'use strict'
/* v2.7 真浏览器性能基准（零依赖）：Edge headless + 原生 CDP。
   指标：首次就绪 / 五主题切换 / 主要视图切换 / 时间流滚动帧间隔 / 2× 快照窗口化渲染。
   用法：node tools/perf-v27.cjs [--json]
   结果同时写入 reports/perf-v27.json。 */
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { spawn } = require('node:child_process')

const ROOT = path.join(__dirname, '..')
const OUT = path.join(ROOT, 'reports', 'perf-v27.json')
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const BASE = 'file:///' + path.join(ROOT, 'highlight-app.html').replace(/\\/g, '/').replace(/[^\x00-\x7F]/g, (c) => encodeURIComponent(c)) + '?noguide=1#/timeline'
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
    ws.addEventListener('error', (e) => rej(new Error('ws error: ' + (e.message || 'connect failed'))))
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
    close() { try { ws.close() } catch (e) { } },
  }
}

async function launch() {
  const port = 9500 + Math.floor(Math.random() * 300)
  const prof = path.join(os.tmpdir(), 'edge-perf-' + Date.now())
  const proc = spawn(EDGE, [
    '--headless=new', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check',
    '--remote-debugging-port=' + port, '--user-data-dir=' + prof, '--window-size=1280,900', 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] })
  let err = ''
  proc.stderr.on('data', (b) => { err += String(b) })
  for (let i = 0; i < 60; i++) {
    await sleep(150)
    try {
      const r = await fetch(`http://127.0.0.1:${port}/json/list`)
      const list = await r.json()
      const page = list.find((t) => t.type === 'page')
      if (page && page.webSocketDebuggerUrl) return { proc, prof, wsUrl: page.webSocketDebuggerUrl }
    } catch (e) { /* not ready */ }
  }
  try { proc.kill() } catch (e) { }
  throw new Error('Edge CDP 未就绪：' + err.slice(-300))
}

const PAGE_SCRIPT = `(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const raf2 = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  const now = () => performance.now();
  const round = (n) => Math.round(n * 10) / 10;
  const q = (s) => document.querySelector(s);
  const out = {};

  // 1) 五套主题切换：同步 applySettings + 两帧上屏
  out.themeSwitch = {};
  const themeTimes = async (key) => {
    const btn = q('[data-theme-quick="' + key + '"]');
    const t0 = now(); btn.click(); const sync = now() - t0; await raf2();
    await sleep(40);
    return { sync: round(sync), paint: round(now() - t0) };
  };
  for (const key of ['page', 'news', 'night', 'glass', 'cream']) out.themeSwitch[key] = await themeTimes(key);
  // 第二轮复测（排除首次样式解析/光栅缓存影响）
  out.themeSwitch2 = {};
  for (const key of ['cream', 'glass', 'page', 'cream']) {
    out.themeSwitch2[key + (out.themeSwitch2[key] ? '_2' : '')] = await themeTimes(key);
  }
  q('[data-theme-quick="page"]').click(); await raf2();

  // 2) 主要视图切换（等目标骨架出现 + 两帧）
  async function route(hash, sel) {
    const t0 = now();
    location.hash = hash;
    for (let i = 0; i < 400; i++) { if (q(sel)) break; await sleep(3); }
    await raf2();
    return now() - t0;
  }
  const routes = [['data', '#/data', '.dt'], ['library', '#/library', '.lib-page'], ['calendar', '#/calendar', '.cal-head'], ['grow', '#/grow', '#gh-avatar .tree-svg'], ['timeline', '#/timeline', '.card.kcard']];
  out.routes = {};
  for (const [name, hash, sel] of routes) {
    const runs = [];
    for (let i = 0; i < 3; i++) { runs.push(await route(hash, sel)); await sleep(80); }
    runs.sort((a, b) => a - b);
    out.routes[name] = { min: round(runs[0]), med: round(runs[1]), max: round(runs[2]) };
  }
  await route('#/timeline', '.card.kcard');

  // 3) 时间流滚动帧间隔（60 帧，每帧向下 90px；p50 / p95 / max）
  window.scrollTo(0, 0); await raf2();
  const deltas = [];
  let last = now();
  for (let i = 0; i < 60; i++) {
    await new Promise((r) => requestAnimationFrame(r));
    const t = now(); deltas.push(t - last); last = t;
    window.scrollBy(0, 90);
  }
  deltas.sort((a, b) => a - b);
  const pct = (p) => deltas[Math.min(deltas.length - 1, Math.floor(deltas.length * p))];
  out.scroll = { p50: round(pct(0.5)), p95: round(pct(0.95)), max: round(deltas[deltas.length - 1]), frames: deltas.length };
  const mounted0 = document.querySelectorAll('.card[data-block]').length;
  out.timeline = { blocks: window.__HLB.S.snap.blocks.length, mounted: mounted0 };

  // 4) 2× 合成快照（666 块）：直接换 S.snap + rebuildOrder + render，测窗口化首屏与统计刷新
  const snap = JSON.parse(JSON.stringify(window.__HLB.S.snap));
  const base = snap.blocks || [];
  const big = [];
  for (let k = 0; k < 2; k++) for (const b of base) big.push(Object.assign({}, b, { id: b.id + '_p' + k }));
  snap.blocks = big;
  const tBig = now();
  window.__HLB.S.snap = snap;
  window.__HLB.rebuildOrder();
  window.__HLB.render();
  await raf2();
  out.bigRenderMs = round(now() - tBig);
  out.bigTimeline = {
    blocks: window.__HLB.S.snap.blocks.length,
    mounted: document.querySelectorAll('.card[data-block]').length,
    units: window.__HLB.winState ? window.__HLB.winState().units : null,
    shown: window.__HLB.winState ? window.__HLB.winState().shown : null,
  };
  // 666 块下的数据页刷新（重算 KPI / 分布 / 节奏）
  const tData = now();
  location.hash = '#/data';
  for (let i = 0; i < 300; i++) { if (q('.dt')) break; await sleep(3); }
  await raf2();
  out.bigDataRouteMs = round(now() - tData);

  // 5) v3.0 文件流：按文档 / 按增量首屏（666 块）、切日（局部重绘）、展开文档（就地插删）
  const waitSel = async (sel) => { for (let i = 0; i < 400; i++) { if (q(sel)) break; await sleep(3); } await raf2(); };
  let tFlow = now(); location.hash = '#/files?mode=doc';
  await waitSel('.flow-doc .fileitem');
  out.flowDocRouteMs = round(now() - tFlow);
  tFlow = now(); location.hash = '#/files?mode=incr';
  await waitSel('.flow-incr .incgroup');
  out.flowIncrRouteMs = round(now() - tFlow);
  const mSep = q('[data-incr-month="2026-09"]');
  if (mSep) { mSep.click(); await raf2(); }
  const dayBtns = document.querySelectorAll('[data-incr-day]');
  if (dayBtns.length > 1) { const tDay = now(); dayBtns[1].click(); await raf2(); out.flowDaySwitchMs = round(now() - tDay); }
  const ig = q('.incgroup .ig-toggle');
  if (ig) { const tOpen = now(); ig.click(); await raf2(); out.flowFileExpandMs = round(now() - tOpen); ig.click(); await raf2(); }
  out.flowIncr = { days: document.querySelectorAll('[data-incr-day]').length, files: document.querySelectorAll('.incgroup').length };
  return out;
})()`

;(async () => {
  fs.mkdirSync(path.dirname(OUT), { recursive: true })
  const { proc, prof, wsUrl } = await launch()
  const cdp = connect(wsUrl)
  await cdp.ready
  try {
    await cdp.send('Page.enable')
    await cdp.send('Runtime.enable')
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false })
    const t0 = Date.now()
    await cdp.send('Page.navigate', { url: BASE })
    let bootMs = null
    for (let i = 0; i < 100; i++) {
      await sleep(80)
      const r = await cdp.send('Runtime.evaluate', {
        expression: `!!(window.__HLB && window.__HLB.S && window.__HLB.S.snap && window.__HLB.S.snap.blocks && document.querySelector('.card'))`,
        returnByValue: true,
      }).catch(() => null)
      if (r && r.result && r.result.value) { bootMs = Date.now() - t0; break }
    }
    await sleep(350)
    const res = await cdp.send('Runtime.evaluate', { expression: PAGE_SCRIPT, awaitPromise: true, returnByValue: true })
    if (res.exceptionDetails) throw new Error('PAGE_SCRIPT 异常：' + JSON.stringify(res.exceptionDetails.exception && res.exceptionDetails.exception.description || res.exceptionDetails))
    const out = Object.assign({ bootReadyMs: bootMs }, res.result.value)
    fs.writeFileSync(OUT, JSON.stringify(out, null, 2))
    if (!process.argv.includes('--json')) {
      console.log('真浏览器基准（Edge headless · 1280×900 · 演示快照 333 块 → 666 块）')
      console.log(`首屏就绪             ${out.bootReadyMs} ms`)
      console.log('主题切换(ms)        ', Object.entries(out.themeSwitch).map(([k, v]) => `${k}=sync ${v.sync}/paint ${v.paint}`).join('  '))
      console.log('主题切换复测(ms)    ', Object.entries(out.themeSwitch2).map(([k, v]) => `${k}=sync ${v.sync}/paint ${v.paint}`).join('  '))
      console.log('视图切换中位(ms)    ', Object.entries(out.routes).map(([k, v]) => `${k}=${v.med}`).join('  '))
      console.log(`滚动帧间隔(ms)      p50=${out.scroll.p50}  p95=${out.scroll.p95}  max=${out.scroll.max}`)
      console.log(`时间流首屏挂载      ${out.timeline.mounted}/${out.timeline.blocks} 张（窗口化）`)
      console.log(`666 块窗口化渲染     ${out.bigRenderMs} ms / 挂载 ${out.bigTimeline.mounted}/${out.bigTimeline.blocks} 张 / 数据页 ${out.bigDataRouteMs} ms`)
      console.log(`666 块文件流(ms)     按文档=${out.flowDocRouteMs}  按增量=${out.flowIncrRouteMs}  切日=${out.flowDaySwitchMs}  展开文档=${out.flowFileExpandMs}（${out.flowIncr.days} 天 / ${out.flowIncr.files} 文档）`)
      console.log('写入', path.relative(process.cwd(), OUT))
    } else console.log(JSON.stringify(out))
  } finally {
    cdp.close()
    try { proc.kill() } catch (e) { }
    await sleep(250)
    try { fs.rmSync(prof, { recursive: true, force: true }) } catch (e) { }
  }
})().catch((e) => { console.error(e && e.stack || e); process.exit(1) })