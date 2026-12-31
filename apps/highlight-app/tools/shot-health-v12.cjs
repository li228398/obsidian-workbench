'use strict'
/* 工作台 1.2 健康管理打磨实拍（豆包工作）：Edge headless + 原生 CDP。
   模拟真实「清晨 1h16m 原始有效 + 全月按日汇总 + 部分小米锚点」管道，验证不再显示 0、
   今日不提前盖绿章、绿框与长小字收敛，以及星图全屏预览。
   用法：node tools/shot-health-v12.cjs [输出目录] */
const fs = require('node:fs')
const path = require('node:path')
const { spawn } = require('node:child_process')

const ROOT = path.join(__dirname, '..')
const OUT = process.argv[2] || path.join(ROOT, '交付', '工作台App-1.2', '预览')
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const BASE = 'file:///' + path.join(ROOT, 'highlight-app.html').replace(/\\/g, '/').replace(/[^\x00-\x7F]/g, (c) => encodeURIComponent(c)) + '?noguide=1'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function mockBridgeSource() {
  return `(function(){
    var DAY = 86400000, MIN = 60000, now = Date.now();
    function startOfDay(t){ var d = new Date(t); d.setHours(0,0,0,0); return d.getTime(); }
    function keyOf(s){ var d = new Date(s); return d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0'); }
    var t0 = startOfDay(now);
    var pkgs = [['com.tencent.mm','微信'],['com.ss.android.ugc.aweme','抖音'],['tv.danmaku.bili','哔哩哔哩'],['com.android.chrome','Chrome'],['com.sina.weibo','微博'],['com.autonavi.minimap','高德地图'],['com.tencent.qqmusic','QQ音乐']];
    var labels = { 'com.highlightblock.reader':'工作台' };
    pkgs.forEach(function(p){ labels[p[0]] = p[1]; });
    var allEvents = [];
    var dailyTotals = {};
    var mobileNet = {}, wifiNet = {};
    for (var i = 30; i >= 1; i--) {
      var s = t0 - i * DAY;
      var dKey = keyOf(s);
      var mins = [265, 310, 420, 230, 385, 455, 290, 250, 330, 275, 610, 295, 340, 255, 440, 280, 305, 390, 260, 350, 430, 245, 375, 295, 410, 270, 335, 460, 285, 350][(30 - i) % 30];
      dailyTotals[dKey] = Math.round(mins * MIN);
      mobileNet[dKey] = Math.round((1.2 + ((i * 7) % 20) / 10) * 1073741824);
      wifiNet[dKey] = Math.round((2.2 + ((i * 3) % 15) / 10) * 1073741824);
      // 近 14 天生成较完整的事件明细（含睡前 22:30 后与 23:30 后夜间片段），更早日只靠系统按日汇总补齐
      if (i <= 14) {
        var cur = s + 8 * 3600000, pIdx = i % pkgs.length, acc = 0;
        while (cur + 25 * MIN < s + 21 * 3600000 && acc < mins * MIN * 0.75) {
          var dur = (28 + ((pIdx * 13 + i) % 30)) * MIN;
          allEvents.push([cur, 15, ''], [cur + 1500, 1, pkgs[pIdx][0]], [cur + dur, 2, pkgs[pIdx][0]], [cur + dur + 90000, 16, '']);
          cur += dur + 6 * MIN; pIdx = (pIdx + 1) % pkgs.length; acc += dur;
        }
        // 睡前 20:00–23:20 时段（近 7 天抖音多刷、前 7 天微信/哔站偏多，让周环比「变化最多」有区分度）
        var eveStart = s + (20 * 60 + 15) * MIN;
        var evePkgs = i <= 7 ? ['com.ss.android.ugc.aweme', 'com.tencent.mm', 'com.ss.android.ugc.aweme'] : ['tv.danmaku.bili', 'com.tencent.mm', 'tv.danmaku.bili'];
        var cE = eveStart;
        for (var j = 0; j < 3; j++) {
          var dE = (38 + ((i * 11 + j * 9) % 26)) * MIN;
          allEvents.push([cE, 15, ''], [cE + 1000, 1, evePkgs[j]], [cE + dE, 2, evePkgs[j]], [cE + dE + 60000, 16, '']);
          cE += dE + 4 * MIN;
        }
        // 睡眠窗口（23:30 后）片段：一部分天数超 30m 上限
        var nStart = s + (23 * 60 + 35) * MIN, nDur = (12 + ((i * 17) % 62)) * MIN;
        allEvents.push([nStart, 15, ''], [nStart + 1000, 1, 'com.ss.android.ugc.aweme'], [nStart + nDur, 2, 'com.ss.android.ugc.aweme'], [nStart + nDur + 120000, 16, '']);
      }
    }
    // 今天：从 now-82 分钟开始的一段使用，亮屏约 78 分、有效约 74 分（不把屏幕关掉的凌晨事件，也不会被校准成 0）
    var tStart = now - 80 * MIN;
    var segs = [[0, 26], [30, 54], [58, 79]];
    allEvents.push([tStart, 15, '']);
    segs.forEach(function(sg, idx){
      var p = pkgs[(idx + 1) % pkgs.length][0];
      allEvents.push([tStart + sg[0] * MIN, 1, p], [tStart + sg[1] * MIN, 2, p]);
    });
    allEvents.push([Math.min(now - 30000, tStart + 80 * MIN), 16, '']);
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
        }, 10);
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
  const port = 15900 + Math.floor(Math.random() * 400)
  const prof = path.join(require('node:os').tmpdir(), 'edge-shot-rt-' + Date.now())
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
  await sleep(260)
  const params = { format: 'png', fromSurface: true, captureBeyondViewport: false }
  if (clip) { params.clip = clip; params.captureBeyondViewport = true }
  const png = await cdp.send('Page.captureScreenshot', params)
  fs.mkdirSync(OUT, { recursive: true })
  fs.writeFileSync(path.join(OUT, file), Buffer.from(png.data, 'base64'))
  console.log('shot', file)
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
    await cdp.send('Page.navigate', { url: BASE + '#/rhythm' })
    await sleep(1400)
    await evalJs(cdp, `(() => {
      localStorage.removeItem('hlb:rhythm:days');
      localStorage.removeItem('hlb:rhythm:anchors');
      localStorage.removeItem('hlb:rhythm:checkins');
      window.__HLB.store.saveSettings({ theme: 'page' });
      document.documentElement.setAttribute('data-theme', 'page');
      document.body.setAttribute('data-theme', 'page');
      location.hash = '#/rhythm';
      window.__HLB.render();
      return true;
    })()`)
    await sleep(2500)
    // 再手动触发一次近 7 天同步确保事件与 30 天日汇总都已落库并刷新界面
    await evalJs(cdp, `(() => { const b = document.querySelector('[data-rt-sync]'); if (b) b.click(); return true; })()`)
    await sleep(2500)

    const facts = await evalJs(cdp, `(() => {
      const big = document.querySelector('.rt-big') ? document.querySelector('.rt-big').textContent.trim() : '';
      const status = document.querySelector('.rt-status') ? document.querySelector('.rt-status').textContent.trim() : '';
      const todayCell = document.querySelector('.rt-cal-cell[data-state^="today"]');
      return {
        big, status,
        todayState: todayCell ? todayCell.getAttribute('data-state') : 'missing',
        greenBoxes: document.querySelectorAll('.rt-calib-line, .rt-mcal-rule').length,
        fixedFab: !!document.querySelector('.rt-sync-fab.rt-fab-btn, body > .rt-sync-fab'),
        todayCellBg: todayCell ? getComputedStyle(todayCell).backgroundColor : '',
      };
    })()`)
    console.log('HEALTH FACTS:', JSON.stringify(facts))
    // 触发一次「同步近 30 天」拉齐前一周 App 明细（与真机用户点 ⋯→同步近 30 天一致）
    await evalJs(cdp, `(() => {
      const menuBtn = document.querySelector('[data-rt-fab-toggle]'); if (menuBtn) menuBtn.click();
      const b30 = document.querySelector('[data-rt-fab-menu] [data-rt-sync-30]'); if (b30) b30.click();
      return true;
    })()`)
    await sleep(2600)
    if (facts.big.includes('0分') || facts.big === '0 分钟' || facts.big === '0') throw new Error('今日主卡仍显示 0：' + facts.big)
    if (facts.todayState.startsWith('done')) throw new Error('今天被提前盖了绿章：' + facts.todayState)
    if (facts.greenBoxes > 0) throw new Error('页面仍存在绿框或规则长框')

    // 隐藏底部固定导航并滚到顶，截健康首屏（主卡 + 打卡月历顶部）
    await evalJs(cdp, `(() => {
      document.querySelectorAll('nav, .tabbar, [class*="bottom-nav"], footer').forEach(n => { n.style.display = 'none'; });
      window.scrollTo(0, 0);
      return true;
    })()`)
    await sleep(200)
    await savePng(cdp, '11-移动端-健康管理首屏时长与进行中状态.png', { x: 0, y: 0, width: 390, height: 844, scale: 2 })

    // 第二张：滚到打卡月历，临时隐藏固定顶栏后拍当前视口（不传 clip，避免 fixed 元素错位）
    await evalJs(cdp, `(() => {
      const card = document.querySelector('.rt-mcal-card');
      if (!card) return false;
      window.scrollTo(0, 0);
      const y = card.getBoundingClientRect().top + (window.scrollY || window.pageYOffset || 0) - 10;
      window.scrollTo(0, Math.max(0, y));
      document.querySelectorAll('header').forEach(h => { h.style.visibility = 'hidden'; });
      return { y, winY: window.scrollY };
    })()`)
    await sleep(250)
    await savePng(cdp, '12-移动端-健康管理打卡月历与无小字卡片.png', null)

    // 实测每张卡的渲染高度与首屏折叠态（390px 宽）
    const heights = await evalJs(cdp, `(() => {
      const names = (el) => {
        const h = el.querySelector('h3, summary b, summary');
        return (h ? h.textContent.trim() : el.className).slice(0, 28);
      };
      const cards = [...document.querySelectorAll('#rt-root > section, #rt-root > div > section')].map(el => ({
        name: names(el), height: Math.round(el.getBoundingClientRect().height),
        detailsOpenCount: [...el.querySelectorAll('details')].filter(d => d.open).length,
        detailsTotal: el.querySelectorAll('details').length,
      }));
      const order = [...document.querySelectorAll('#rt-root > section, #rt-root > div.rt-duo > section')].map(names);
      return { cards, order, goalInLast3: order.slice(-3) };
    })()`)
    console.log('CARD HEIGHTS:', JSON.stringify(heights, null, 1))

    // 第三张：紧凑生态沙盘（下半段已默认折叠）与下方趋势
    await evalJs(cdp, `(() => {
      const card = document.querySelector('[data-pool-card]');
      window.scrollTo(0, 0);
      window.scrollTo(0, card.getBoundingClientRect().top + window.scrollY - 10);
      return true;
    })()`)
    await sleep(250)
    await savePng(cdp, '13-移动端-健康管理紧凑生态沙盘与趋势排行.png', null)

    // 第四张：把视口临时调为 1080 高，一次看清「热力+作息节律」与「每周节奏对比」新模块
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 1080, deviceScaleFactor: 2, mobile: true })
    await sleep(150)
    await evalJs(cdp, `(() => {
      const card = document.querySelector('.rt-heat-card');
      window.scrollTo(0, 0);
      window.scrollTo(0, card.getBoundingClientRect().top + window.scrollY - 10);
      return true;
    })()`)
    await sleep(250)
    await savePng(cdp, '14-移动端-健康管理作息节律与每周对比小结.png', null)
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true })
    console.log('HEALTH SHOTS DONE →', OUT)
  } finally {
    cdp.close()
    try { proc.kill() } catch (e) {}
  }
})().catch((e) => {
  console.error('SHOT FAILED:', e && e.stack || e)
  process.exit(1)
})
