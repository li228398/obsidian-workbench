'use strict'
/* 工作台 1.0 集中打磨实拍与窄屏走查（豆包工作）：Edge headless + 原生 CDP。
   编号 26–32 不覆盖既有 16–25。注入仿真 __HLBNative（带真实 30 天屏幕事件、30 天日聚合与蜂窝流量），
   使健康页走真实 native-bridge → rhythm-store / net-stats 入库管道后再截图。
   用法：node tools/shot-polish.cjs [输出目录] */
const fs = require('node:fs')
const path = require('node:path')
const { spawn } = require('node:child_process')

const ROOT = path.join(__dirname, '..')
const OUT = process.argv[2] || path.join(ROOT, '交付', '工作台App-1.0', '预览')
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const BASE = 'file:///' + path.join(ROOT, 'highlight-app.html').replace(/\\/g, '/').replace(/[^\x00-\x7F]/g, (c) => encodeURIComponent(c)) + '?noguide=1'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function mockBridgeSource() {
  return `(function(){
    if (window.__HLBNative) return;
    var DAY = 86400000, MIN = 60000, now = Date.now();
    function startOfDay(t){ var d = new Date(t); d.setHours(0,0,0,0); return d.getTime(); }
    var t0 = startOfDay(now);
    var pkgs = [['com.tencent.mm','微信'],['com.ss.android.ugc.aweme','抖音'],['tv.danmaku.bili','哔哩哔哩'],['com.android.chrome','Chrome'],['com.sina.weibo','微博'],['com.autonavi.minimap','高德地图'],['com.tencent.qqmusic','QQ音乐']];
    var labels = { 'com.highlightblock.reader':'工作台' };
    pkgs.forEach(function(p){ labels[p[0]] = p[1]; });
    var allEvents = [];
    var dailyTotals = {};
    var mobileNet = {}, wifiNet = {};
    for (var i = 29; i >= 0; i--) {
      var s = t0 - i * DAY;
      var dKey = new Date(s).toISOString().slice(0,10);
      // 用本地日期 key（避免 toISOString 时区偏差，下方统一用 Date 字段格式化）
      var dObj = new Date(s);
      dKey = dObj.getFullYear() + '-' + String(dObj.getMonth()+1).padStart(2,'0') + '-' + String(dObj.getDate()).padStart(2,'0');
      var totalMs = (i === 0 ? 3.4 : (i % 7 === 2 ? 7.6 : (i % 5 === 1 ? 4.1 : 5.8 + ((i * 37) % 90) / 30))) * 3600000;
      if (i === 0) totalMs = Math.min(totalMs, now - s - 1200000);
      dailyTotals[dKey] = Math.round(totalMs);
      mobileNet[dKey] = Math.round((i % 7 === 3 ? 3.5 : 1.4 + ((i * 53) % 18) / 10) * 1073741824);
      wifiNet[dKey] = Math.round((2.5 + ((i * 19) % 25) / 10) * 1073741824);
      // 事件按自然日分段：SCREEN_ON(15)+RESUMED(1)…PAUSED(2)+SCREEN_OFF(16)
      var cur = s + 7 * 3600000, endCur = Math.min(now - 600000, s + 22 * 3600000), pIdx = i % pkgs.length, acc = 0;
      while (cur + 20 * MIN < endCur && acc < totalMs * 1.35) {
        var dur = Math.min((25 + ((pIdx * 17 + i) % 45)) * MIN, totalMs - acc);
        if (dur < 10 * MIN) break;
        allEvents.push([cur, 15, ''], [cur + 2000, 1, pkgs[pIdx][0]], [cur + dur, 2, pkgs[pIdx][0]], [cur + dur + 60000, 16, '']);
        cur += dur + 90000; pIdx = (pIdx + 1) % pkgs.length; acc += dur;
      }
    }
    window.__HLBNative = {
      call: function(method, paramsJson, id) {
        setTimeout(function(){
          var p = {}; try { p = JSON.parse(paramsJson || '{}'); } catch(e) {}
          var meta = {};
          if (method === 'usagePermission') meta = { supported:true, granted:true, manufacturer:'Xiaomi', model:'2304FPN6DC', xiaomi:true };
          else if (method === 'openUsagePermission' || method === 'openXiaomiScreenTime' || method === 'openNetworkUsage') meta = { opened:true };
          else if (method === 'queryUsageEvents') {
            var evs = allEvents.filter(function(e){ return e[0] >= p.startMs && e[0] < p.endMs; });
            meta = { found:true, granted:true, token:'mock-'+p.startMs, body: { events: evs, labels: labels } };
          } else if (method === 'queryDailyUsage') meta = { found:true, granted:true, token:'mock-d', body: { days: dailyTotals } };
          else if (method === 'queryNetworkStats') meta = { found:true, granted:true, token:'mock-n', body: { days: mobileNet, wifiDays: wifiNet } };
          else if (method === 'getState') meta = { authorized:false, dirName:'' };
          if (window.__HLBBridge && window.__HLBBridge.resolve) window.__HLBBridge.resolve(String(id), true, JSON.stringify(meta));
        }, 12);
      }
    };
  })();`
}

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
  const port = 14100 + Math.floor(Math.random() * 600)
  const prof = path.join(require('node:os').tmpdir(), 'edge-shot-polish-' + Date.now())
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

async function savePng(cdp, file, clip) {
  const params = { format: 'png', fromSurface: true, captureBeyondViewport: true }
  if (clip) { params.captureBeyondViewport = true; params.clip = clip }
  const png = await cdp.send('Page.captureScreenshot', params)
  fs.mkdirSync(OUT, { recursive: true })
  fs.writeFileSync(path.join(OUT, file), Buffer.from(png.data, 'base64'))
  console.log('shot', file)
}

async function shootEl(cdp, file, sel) {
  await cleanToasts(cdp)
  const info = await evalJs(cdp, `(() => {
    const el = document.querySelector(${JSON.stringify(sel)});
    if (!el) return null;
    el.scrollIntoView({ block: 'start' });
    window.scrollBy(0, -12);
    return true;
  })()`)
  if (!info) throw new Error('找不到截图目标 ' + sel)
  await sleep(260)
  const clip = await evalJs(cdp, `(() => {
    const el = document.querySelector(${JSON.stringify(sel)});
    const r = el.getBoundingClientRect();
    return { x: Math.max(0, r.left + scrollX - 6), y: Math.max(0, r.top + scrollY - 6), width: r.width + 12, height: r.height + 12, scale: 2 };
  })()`)
  await savePng(cdp, file, clip)
}

async function cleanToasts(cdp) {
  await evalJs(cdp, `(() => {
    document.querySelectorAll('#toast, .toast, [class*="toast"], [class*="Toast"]').forEach(n => {
      n.textContent = ''; n.className = n.id === 'toast' ? '' : n.className;
      n.style.setProperty('visibility', 'hidden', 'important');
      n.style.setProperty('opacity', '0', 'important');
      n.style.setProperty('display', 'none', 'important');
    });
    return true;
  })()`)
}

async function shootRange(cdp, file, selStart, selEnd) {
  await cleanToasts(cdp)
  const okRange = await evalJs(cdp, `(() => {
    const a = document.querySelector(${JSON.stringify(selStart)}), b = document.querySelector(${JSON.stringify(selEnd)});
    if (!a || !b) return false;
    window.scrollTo(0, 0);
    return true;
  })()`)
  if (!okRange) throw new Error('range 选择器缺失: ' + selStart + ' / ' + selEnd)
  await sleep(220)
  const clip = await evalJs(cdp, `(() => {
    const a = document.querySelector(${JSON.stringify(selStart)}), b = document.querySelector(${JSON.stringify(selEnd)});
    const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect();
    const x = Math.min(ra.left, rb.left) + scrollX - 8, y = ra.top + scrollY - 8;
    return { x: Math.max(0, x), y: Math.max(0, y), width: Math.max(ra.width, rb.width) + 16, height: (rb.bottom - ra.top) + 16, scale: 2 };
  })()`)
  await savePng(cdp, file, clip)
}

async function hideChrome(cdp) {
  await evalJs(cdp, `(() => {
    ['mobnav','tagdrawer'].forEach(function(id){ var el = document.getElementById(id); if (el) el.style.setProperty('display','none','important'); });
    var q = document.querySelector('.mobnav, #mobnav'); if (q) q.style.setProperty('display','none','important');
    return true;
  })()`)
}

;(async () => {
  const { proc, wsUrl } = await launch()
  const cdp = connect(wsUrl)
  await cdp.ready
  try {
    await cdp.send('Page.enable')
    await cdp.send('Runtime.enable')
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: mockBridgeSource() })
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true })

    // ── 健康管理：授权态 + 立即同步（真实管道入库 7 天精细事件 + 30 天日汇总 + 30 天流量） ──
    await cdp.send('Page.navigate', { url: BASE + '#/rhythm' })
    await sleep(1000)
    await evalJs(cdp, `(() => { HL.store.saveSettings({ theme: 'page' }); return true; })()`)
    await cdp.send('Page.reload')
    await sleep(1200)
    await evalJs(cdp, `(() => { const b = document.querySelector('.rt-srcbar [data-rt-sync]'); if (b) b.click(); return true; })()`)
    await sleep(1800)
    const syncStat = await evalJs(cdp, `(() => {
      const days = Object.keys(HL.rhythmStore.createStore(localStorage).days() || {}).length;
      const netDays = Object.keys(HL.netStats.createNetStore(localStorage).days() || {}).length;
      return { pill: (document.querySelector('.rt-src-pill')||{}).textContent, days, netDays, apps: document.querySelectorAll('.rt-apps .rt-app-row').length };
    })()`)
    console.log('sync status:', JSON.stringify(syncStat))
    await hideChrome(cdp)
    await shootRange(cdp, '26-移动端-健康管理顶部系统数据同步条与目标卡-纸页.png', '.rt-srcbar', '.rt-goal-card')

    // 流量卡：切到近 30 天趋势后拍双卡
    await evalJs(cdp, `(() => { const b = document.querySelector('[data-net-range="30"]'); if (b) b.click(); return true; })()`)
    await sleep(300)
    await shootEl(cdp, '27-移动端-流量日报与30天趋势双卡-纸页.png', '[data-net-cards]')

    // 悬浮胶囊展开态（视口截图，展示小圆钮展开为菜单且不挡底部导航逻辑）
    await evalJs(cdp, `(() => {
      const fb = document.querySelector('.rt-sync-fab');
      window.scrollTo(0, Math.max(0, fb.getBoundingClientRect().top + scrollY - 560));
      const t = document.querySelector('[data-rt-fab-toggle]'); if (t) t.click();
      return true;
    })()`)
    await sleep(260)
    const vpClip = await evalJs(cdp, `({ x: 0, y: window.scrollY, width: window.innerWidth, height: window.innerHeight, scale: 2 })`)
    await cleanToasts(cdp)
    await savePng(cdp, '28-移动端-健康管理悬浮同步胶囊展开-纸页.png', vpClip)
    await evalJs(cdp, `(() => { const t = document.querySelector('[data-rt-fab-toggle]'); if (t) t.click(); return true; })()`)

    // 加载真实样例快照到文档与大纲
    const snapText = fs.readFileSync(path.join(ROOT, 'sample', 'snapshot.json'), 'utf8')
    await evalJs(cdp, `window.__HLB.ingestText(${JSON.stringify(snapText)}, 'snapshot.json')`)
    await evalJs(cdp, `(() => {
      // 演示长文档/长标题名称在内存中展示 2/3 行截断效果（不修改 sample 文件）
      const lib = window.__HLB.S.snap.library || {};
      const fd = lib.favoriteDocs || [];
      if (fd[0]) fd[0].name = '央地财政关系与转移支付激励相容问题研究报告（2026 年修订稿）.md';
      if (fd[1]) fd[1].name = '数字基础设施投资对区域经济韧性影响的实证分析笔记.md';
      const ob = lib.outlineBookmarks || [];
      if (ob[0]) { ob[0].title = '第四章 地方财政自主权扩张与经济增长激励的边界条件'; ob[0].displayName = ob[0].title; }
      if (ob[1]) { ob[1].title = '二、注意力配置机制在移动端阅读场景中的实证检验与讨论'; ob[1].displayName = ob[1].title; }
      return true;
    })()`)
    await sleep(250)
    await evalJs(cdp, `(() => { location.hash = '#/library'; window.scrollTo(0,0); window.__HLB.render(); return true; })()`)
    await sleep(600)
    await cleanToasts(cdp)
    await hideChrome(cdp)
    // 2 行默认展示（滚动到喜欢与大纲区域）
    await evalJs(cdp, `(() => {
      const el = document.querySelector('[data-lb-jump="fav"]');
      if (el) { const y = el.getBoundingClientRect().top + scrollY - 110; window.scrollTo(0, y); }
      return true;
    })()`)
    await sleep(240)
    await savePng(cdp, '29-移动端-文档与大纲2行默认名称与行数切换-纸页.png', await evalJs(cdp, `(() => {
      const c = document.querySelector('.dt-prefs') || document.querySelector('[data-lb-col="fav"]');
      const r = c.getBoundingClientRect();
      return { x: 0, y: Math.max(0, r.top + scrollY - 8), width: 390, height: 780, scale: 2 };
    })()`))

    // 随身草稿抽屉：留在 #/library 页面打开并快编
    await evalJs(cdp, `(() => {
      const bs = window.__HLB.S.snap.blocks || [];
      if (bs[0]) HL.store.draftAppend(bs[0]);
      if (bs[2]) HL.store.draftAppend(bs[2]);
      HL.store.saveDraft({ text: '把高亮块先汇成观点骨架，再在这里接着改自己的话：\\n\\n第一，保留原文最锋利的那句判断，但删掉重复铺垫。\\n第二，把两块材料串成同一条论证线，回到论坛回复时直接复制，不带走内部编号。' });
      window.__HLB.render();
      return true;
    })()`)
    await sleep(300)
    await evalJs(cdp, `(() => { const b = document.getElementById('mh-draft-peek'); if (b) b.click(); return true; })()`)
    await sleep(300)
    await evalJs(cdp, `(() => {
      const ta = document.getElementById('dp-text');
      ta.value += '\\n\\n刚才想到的一句补充：先在当前页快编，不必来回切页打断思路。';
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`)
    await sleep(420)
    await evalJs(cdp, `(() => {
      const box = document.getElementById('drawer');
      // 抽屉 sheet 截图：关闭隐藏底层小字干扰，保留半透遮罩上方 sheet
      return true;
    })()`)
    await savePng(cdp, '30-移动端-随身草稿快编抽屉-留在文档页编辑.png', await evalJs(cdp, `(() => {
      const sheet = document.querySelector('#drawer .drawer-sheet') || document.getElementById('drawer');
      const r = sheet.getBoundingClientRect();
      return { x: Math.max(0, r.left + scrollX), y: Math.max(0, r.top + scrollY - 6), width: Math.min(390, r.width), height: r.height + 8, scale: 2 };
    })()`))

    // 墨夜主题 + 切到 3 行名称（文档页）
    await evalJs(cdp, `(() => {
      if (window.__HLB.closeDrawer) window.__HLB.closeDrawer();
      HL.store.saveSettings({ theme: 'night' });
      return true;
    })()`)
    await cdp.send('Page.reload')
    await sleep(1000)
    await evalJs(cdp, `window.__HLB.ingestText(${JSON.stringify(snapText)}, 'snapshot.json')`)
    await evalJs(cdp, `(() => {
      const lib = window.__HLB.S.snap.library || {};
      const fd = lib.favoriteDocs || [];
      if (fd[0]) fd[0].name = '央地财政关系与转移支付激励相容问题研究报告（2026 年修订稿）.md';
      if (fd[1]) fd[1].name = '数字基础设施投资对区域经济韧性影响的实证分析笔记.md';
      const ob = lib.outlineBookmarks || [];
      if (ob[0]) { ob[0].title = '第四章 地方财政自主权扩张与经济增长激励的边界条件'; ob[0].displayName = ob[0].title; }
      if (ob[1]) { ob[1].title = '二、注意力配置机制在移动端阅读场景中的实证检验与讨论'; ob[1].displayName = ob[1].title; }
      return true;
    })()`)
    await sleep(200)
    await evalJs(cdp, `(() => {
      location.hash = '#/library'; window.__HLB.render();
      return true;
    })()`)
    await sleep(500)
    await cleanToasts(cdp)
    await evalJs(cdp, `(() => {
      const b3 = document.querySelector('[data-lb-lines="3"]'); if (b3) b3.click();
      return true;
    })()`)
    await sleep(350)
    await hideChrome(cdp)
    await evalJs(cdp, `(() => {
      const el = document.querySelector('[data-lb-jump="fav"]');
      if (el) window.scrollTo(0, el.getBoundingClientRect().top + scrollY - 95);
      return true;
    })()`)
    await sleep(200)
    await savePng(cdp, '31-窄屏暗色-文档与大纲3行完整名称-墨夜.png', await evalJs(cdp, `(() => {
      const c = document.querySelector('.dt-prefs');
      const r = c.getBoundingClientRect();
      return { x: 0, y: Math.max(0, r.top + scrollY - 6), width: 390, height: 800, scale: 2 };
    })()`))

    // ── 窄屏 320px 走查：水平溢出、FAB 边界、触控热区 + 32 截图 ──
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 320, height: 720, deviceScaleFactor: 2, mobile: true })
    await evalJs(cdp, `(() => { HL.store.saveSettings({ theme: 'page' }); return true; })()`)
    await cdp.send('Page.reload')
    await sleep(900)
    await evalJs(cdp, `(() => {
      location.hash = '#/rhythm'; window.scrollTo(0, 0);
      const b = document.querySelector('.rt-srcbar [data-rt-sync]'); if (b) b.click();
      return true;
    })()`)
    await sleep(1500)
    const audit320 = await evalJs(cdp, `(() => {
      const docW = document.documentElement.scrollWidth, winW = window.innerWidth;
      const fab = document.querySelector('.rt-sync-fab');
      const fr = fab ? fab.getBoundingClientRect() : null;
      const t = document.querySelector('[data-rt-fab-toggle]'); if (t) t.click();
      const menu = document.querySelector('.rt-fab-menu');
      const mr = menu ? menu.getBoundingClientRect() : null;
      return { docW, winW, overflowX: docW > winW + 1, fabRight: fr ? fr.right : 0, fabLeft: fr ? fr.left : 0, menuLeft: mr ? mr.left : 0, menuRight: mr ? mr.right : 0 };
    })()`)
    console.log('320 audit:', JSON.stringify(audit320))
    if (audit320.overflowX || audit320.menuLeft < -1 || audit320.menuRight > 321) {
      throw new Error('320 窄屏横向溢出或悬浮菜单越界: ' + JSON.stringify(audit320))
    }
    await evalJs(cdp, `(() => { const t = document.querySelector('[data-rt-fab-toggle]'); if (t) t.click(); return true; })()`)
    await hideChrome(cdp)
    await cleanToasts(cdp)
    await shootRange(cdp, '32-窄屏320-健康管理目标与流量预算排布-纸页.png', '.rt-srcbar', '.rt-goal-card')
    await evalJs(cdp, `(() => {
      // 追加一张 320px 下流量双卡完整排布特写（不叠 FAB 遮挡标题）
      const fb = document.querySelector('.rt-sync-fab'); if (fb) fb.style.setProperty('display','none');
      return true;
    })()`)
  } finally {
    cdp.close()
    try { proc.kill() } catch (e) {}
  }
})().catch((e) => { console.error(e); process.exit(1) })
