'use strict'
/* 工作台 1.1 写作区 C1–C4 与 T1/T2 实拍（豆包工作）：Edge headless + 原生 CDP。
   输出到交付目录预览文件夹，不覆盖 1.0 的 26–32 截图。含 320px 窄屏横向溢出自动门禁。
   用法：node tools/shot-1_1.cjs [输出目录] */
const fs = require('node:fs')
const path = require('node:path')
const { spawn } = require('node:child_process')

const ROOT = path.join(__dirname, '..')
const OUT = process.argv[2] || path.join(ROOT, '交付', '工作台App-1.1', '预览')
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const BASE = 'file:///' + path.join(ROOT, 'highlight-app.html').replace(/\\/g, '/').replace(/[^\x00-\x7F]/g, (c) => encodeURIComponent(c)) + '?noguide=1'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function mockBridgeSource() {
  return `(function(){
    if (window.__HLBNative) return;
    var DAY = 86400000, MIN = 60000, now = Date.now();
    function startOfDay(t){ var d = new Date(t); d.setHours(0,0,0,0); return d.getTime(); }
    var t0 = startOfDay(now);
    var pkgs = [['com.tencent.mm','微信'],['com.ss.android.ugc.aweme','抖音'],['tv.danmaku.bili','哔哩哔哩'],['com.android.chrome','Chrome'],['com.sina.weibo','微博']];
    var labels = { 'com.highlightblock.reader':'工作台' };
    pkgs.forEach(function(p){ labels[p[0]] = p[1]; });
    var allEvents = [], dailyTotals = {}, mobileNet = {}, wifiNet = {};
    for (var i = 29; i >= 0; i--) {
      var s = t0 - i * DAY;
      var dObj = new Date(s);
      var dKey = dObj.getFullYear() + '-' + String(dObj.getMonth()+1).padStart(2,'0') + '-' + String(dObj.getDate()).padStart(2,'0');
      var totalMs = (i === 0 ? 3.4 : 5.4 + ((i * 31) % 50) / 20) * 3600000;
      if (i === 0) totalMs = Math.min(totalMs, Math.max(3600000, now - s - 1200000));
      dailyTotals[dKey] = Math.round(totalMs);
      mobileNet[dKey] = Math.round((i % 7 === 3 ? 3.4 : 1.6 + ((i * 53) % 14) / 10) * 1073741824);
      wifiNet[dKey] = Math.round(3.2 * 1073741824);
      var cur = s + 7 * 3600000, endCur = Math.min(now - 600000, s + 21 * 3600000), pIdx = i % pkgs.length, acc = 0;
      while (cur + 20 * MIN < endCur && acc < totalMs) {
        var dur = Math.min((25 + ((pIdx * 17 + i) % 35)) * MIN, totalMs - acc);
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
          else if (method === 'queryUsageEvents') meta = { found:true, granted:true, token:'mock-'+p.startMs, body: { events: allEvents.filter(function(e){ return e[0] >= p.startMs && e[0] < p.endMs; }), labels: labels } };
          else if (method === 'queryDailyUsage') meta = { found:true, granted:true, token:'mock-d', body: { days: dailyTotals } };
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
  const port = 14800 + Math.floor(Math.random() * 500)
  const prof = path.join(require('node:os').tmpdir(), 'edge-shot-1_1-' + Date.now())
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

async function cleanToasts(cdp) {
  await evalJs(cdp, `(() => {
    document.querySelectorAll('#toast, .toast').forEach(n => { n.textContent=''; n.style.setProperty('display','none','important'); });
    return true;
  })()`)
}

async function savePng(cdp, file, clip) {
  await cleanToasts(cdp)
  const params = { format: 'png', fromSurface: true, captureBeyondViewport: true }
  if (clip) params.clip = clip
  const png = await cdp.send('Page.captureScreenshot', params)
  fs.mkdirSync(OUT, { recursive: true })
  fs.writeFileSync(path.join(OUT, file), Buffer.from(png.data, 'base64'))
  console.log('shot', file)
}

async function shootEl(cdp, file, sel) {
  const okEl = await evalJs(cdp, `(() => {
    const el = document.querySelector(${JSON.stringify(sel)});
    if (!el) return false;
    el.scrollIntoView({ block: 'start' });
    window.scrollBy(0, -12);
    return true;
  })()`)
  if (!okEl) throw new Error('找不到截图目标 ' + sel)
  await sleep(240)
  const clip = await evalJs(cdp, `(() => {
    const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect();
    return { x: Math.max(0, r.left + scrollX - 6), y: Math.max(0, r.top + scrollY - 6), width: r.width + 12, height: r.height + 12, scale: 2 };
  })()`)
  await savePng(cdp, file, clip)
}

async function shootFixed(cdp, file, sel) {
  await sleep(260)
  const clip = await evalJs(cdp, `(() => {
    const el = document.querySelector(${JSON.stringify(sel)}) || document.body;
    const r = el.getBoundingClientRect();
    return { x: Math.max(0, r.left + scrollX - 2), y: Math.max(0, r.top + scrollY - 2), width: Math.min(innerWidth, r.width + 4), height: Math.min(innerHeight + 40, r.height + 4), scale: 2 };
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

    const snapText = fs.readFileSync(path.join(ROOT, 'sample', 'snapshot.json'), 'utf8')
    await cdp.send('Page.navigate', { url: BASE + '#/draft' })
    await sleep(1200)
    await evalJs(cdp, `window.__HLB.ingestText(${JSON.stringify(snapText)}, 'snapshot.json')`)
    await evalJs(cdp, `(() => {
      const H = window.__HLB;
      const bs = H.S.snap.blocks || [];
      localStorage.clear();
      H.store.saveSettings({ theme: 'page' });
      // 预置草稿：两段正文（其中第二段为用户改写过，体现「改过不删」与批注）
      const s0 = bs[0], s1 = bs[1], s2 = bs[2], s3 = bs[3];
      H.store.saveDraft({
        text: '写作者面对海量摘录时，真正稀缺的不是素材数量，而是把材料重新组织成论证的能力。\\n\\n跨领域阅读带来的远距离联想，往往比单点摘抄更容易触发新判断。',
        src: [
          { id: s0.id, addAt: Date.now()-60000, theme: s0.theme||'思考', chars: s0.content.length, occ:'seed-1', note:'放在开头做核心论点支撑', rawLen: s0.content.length, auto:false },
          { id: s1.id, addAt: Date.now()-50000, theme: s1.theme||'阅读', chars: s1.content.length, occ:'seed-2', note:'用来论证远距离联想的机制', rawLen: s1.content.length, auto:false }
        ],
        copiedAt: Date.now() - 3600000
      });
      H.store.recordDraftRecent([s3.id, s0.id, bs[4].id]);
      localStorage.setItem('hl-like:' + s4id(), '1');
      function s4id(){ return bs[5].id; }
      H.store.saveDraftFmtPrefs({ includeCardNote: false, mdLinks: false });
      H.render();
      location.hash = '#/draft';
      window.scrollTo(0, 0);
      H.render();
      return true;
    })()`)
    await sleep(400)
    await hideChrome(cdp)
    await cleanToasts(cdp)
    await savePng(cdp, '01-移动端-1.1写作区首屏-工具行与来源清单-纸页.png', { x: 0, y: 0, width: 390, height: 844, scale: 2 })

    // 保存到草稿库：命名抽屉（默认标题取自首行）
    await evalJs(cdp, `(() => { document.getElementById('dw-save').click(); return true; })()`)
    await sleep(360)
    await shootFixed(cdp, '16-移动端-保存到草稿库命名抽屉-默认取首行-纸页.png', '#drawer .drawer-sheet')
    await evalJs(cdp, `(() => { window.__HLB.closeDrawer(); return true; })()`)
    await sleep(120)

    // 低频的「使用记录同步」收进折叠区：展开态 + 来源清单说明位置
    await evalJs(cdp, `(() => { const d = document.querySelector('.dw-more:not(.dw-snap)'); if (d) d.open = true; d.scrollIntoView({ block: 'center' }); return true; })()`)
    await sleep(200)
    await shootEl(cdp, '17-移动端-使用记录同步收进更多折叠区-纸页.png', '.dw-more:not(.dw-snap)')
    await evalJs(cdp, `(() => { const d = document.querySelector('.dw-more:not(.dw-snap)'); if (d) d.open = false; window.scrollTo(0, 0); return true; })()`)
    await sleep(120)

    // C2 找素材：默认空搜索（最近用过 + 我收藏）
    await evalJs(cdp, `(() => { document.getElementById('dw-find').click(); return true; })()`)
    await sleep(360)
    await shootFixed(cdp, '02-移动端-找素材抽屉-最近用过与我收藏空搜索态.png', '#cite-sheet .cite-panel')

    // C2 批注命中高亮 + 多选模式
    await evalJs(cdp, `(() => {
      const q = document.getElementById('cs-q');
      q.value = '论证';
      q.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`)
    await sleep(260)
    await shootFixed(cdp, '03-移动端-找素材关键词与批注命中高亮.png', '#cite-sheet .cite-panel')
    await evalJs(cdp, `(() => {
      const q = document.getElementById('cs-q'); q.value = ''; q.dispatchEvent(new Event('input', { bubbles: true }));
      document.getElementById('cs-multi-btn').click();
      const rows = document.querySelectorAll('#cs-list [data-cs-id]');
      if (rows[1]) rows[1].click();
      if (rows[0]) rows[0].click();
      return true;
    })()`)
    await sleep(200)
    await shootFixed(cdp, '04-移动端-找素材多选按勾选顺序一次插入.png', '#cite-sheet .cite-panel')
    await evalJs(cdp, `(() => { window.__HLB.closeCiteSheet(); return true; })()`)

    // 跨页写入动作条：「打开看看 / 撤销」轻提示（在卡片流触发写入草稿而不跳页）
    await evalJs(cdp, `(() => {
      const H = window.__HLB;
      location.hash = '#/timeline'; H.render();
      const bs = H.S.snap.blocks || [];
      setTimeout(() => H.addToDraft(bs[7] || bs[0]), 50);
      return true;
    })()`)
    await sleep(500)
    const abCheck = await evalJs(cdp, `(() => { const b = document.getElementById('dw-act-bar'); return { exists: !!b, hidden: b && b.hidden, text: b ? b.textContent : '' }; })()`)
    console.log('act-bar:', JSON.stringify(abCheck))
    await shootFixed(cdp, '05-移动端-跨页写入草稿底部动作条-打开看看与撤销.png', '#dw-act-bar')

    // 随身草稿上方叠加找素材（底层随身草稿不被顶掉）
    await evalJs(cdp, `(() => { const b = document.getElementById('dw-act-bar'); if (b) b.hidden = true; window.__HLB.openDraftPeek(); return true; })()`)
    await sleep(300)
    await shootFixed(cdp, '06-移动端-随身草稿抽屉新增找素材入口-纸页.png', '#drawer .drawer-sheet')
    await evalJs(cdp, `(() => { document.getElementById('dp-find').click(); return true; })()`)
    await sleep(360)
    const peekStackOk = await evalJs(cdp, `(() => !!document.getElementById('dp-text') && !!document.getElementById('draft-peek-box') && !document.getElementById('cite-sheet').hidden)()`)
    if (!peekStackOk) throw new Error('随身草稿上方叠加找素材时底层抽屉丢失')
    await evalJs(cdp, `(() => {
      const q = document.getElementById('cs-q'); q.value = '联想'; q.dispatchEvent(new Event('input', { bubbles: true })); return true;
    })()`)
    await sleep(220)
    await shootFixed(cdp, '07-移动端-随身草稿上方叠加找素材-双目标不串台.png', '#cite-sheet .cite-panel')
    await evalJs(cdp, `(() => { window.__HLB.closeCiteSheet(); window.__HLB.closeDrawer(); return true; })()`)

    // C4 三档格式菜单（带出处 ▾）
    await evalJs(cdp, `(() => {
      location.hash = '#/draft'; window.__HLB.render(); window.scrollTo(0, 0);
      document.getElementById('dw-export-menu').click();
      return true;
    })()`)
    await sleep(300)
    await shootFixed(cdp, '08-移动端-三档复制与md导出格式菜单-纸页.png', '#drawer .drawer-sheet')
    await evalJs(cdp, `(() => { window.__HLB.closeDrawer(); return true; })()`)

    // C4 草稿库：先主动存入一篇（我的草稿），再换一篇未入库的稿新开（自动备份）
    await evalJs(cdp, `(() => {
      const H = window.__HLB;
      H.store.draftLibSave('复盘：素材如何变成论证');
      H.store.draftArchiveAndNew();
      H.store.saveDraft({ text: '第二篇还没存进草稿库的草稿，新开时自动留底。' });
      H.store.draftArchiveAndNew();
      H.openDraftLibraryDrawer();
      return true;
    })()`)
    await sleep(300)
    await shootFixed(cdp, '09-移动端-草稿库抽屉-我的草稿与自动备份两区-纸页.png', '#drawer .drawer-sheet')
    await evalJs(cdp, `(() => { window.__HLB.closeDrawer(); return true; })()`)

    // C3 写后识别来源抽屉：恢复一篇有正文的稿触发识别
    await evalJs(cdp, `(() => {
      const bs = window.__HLB.S.snap.blocks || [];
      window.__HLB.store.saveDraft({ text: bs[0].content + '\\n' + bs[1].content.slice(0, 60) + '\\n这是我自己的补充思考。' });
      location.hash = '#/draft'; window.__HLB.render();
      document.getElementById('dw-detect').click();
      return true;
    })()`)
    await sleep(420)
    await shootFixed(cdp, '10-移动端-C3识别借用的卡抽屉-只增不删来源.png', '#drawer .drawer-sheet')
    await evalJs(cdp, `(() => { window.__HLB.closeDrawer(); return true; })()`)

    // T1 云同步：最近同步日志行 + 同步记录抽屉（造成功/失败示例记录展示中文原因归类）
    await evalJs(cdp, `(() => {
      const H = window.__HLB;
      H.store.saveCloudConfig ? null : null;
      H.store.clearCloudLogs();
      H.store.recordCloudLog({ op: 'auto-push', ok: true, repoMasked: 'li***8/workbench-backup', commitShort: 'a3f91c2', reasonCode: 'ok', reasonLabel: '' });
      H.store.recordCloudLog({ op: 'push', ok: false, repoMasked: 'li***8/workbench-backup', reasonCode: 'auth-401', reasonLabel: '令牌无效或已过期（401）' });
      H.store.recordCloudLog({ op: 'test', ok: true, repoMasked: 'li***8/workbench-backup', commitShort: '', reasonCode: 'ok', reasonLabel: '' });
      location.hash = '#/health'; H.render(); window.scrollTo(0, 0);
      return true;
    })()`)
    await sleep(500)
    await evalJs(cdp, `(() => {
      const card = document.querySelector('[data-ghsync-card]');
      if (card) card.scrollIntoView({ block: 'center' });
      return true;
    })()`)
    await sleep(220)
    await shootEl(cdp, '11-移动端-GitHub云同步卡新增最近同步日志行-纸页.png', '.gh-log-line')
    await evalJs(cdp, `(() => { document.querySelector('[data-gh-logs]').click(); return true; })()`)
    await sleep(280)
    await shootFixed(cdp, '12-移动端-云同步记录抽屉-中文失败原因与脱敏仓库-纸页.png', '#drawer .drawer-sheet')

    // 墨夜主题：写作区找素材多选态实拍（验证暗色对比与卡片层次）
    await evalJs(cdp, `(() => { window.__HLB.closeDrawer(); HL.store.saveSettings({ theme: 'night' }); location.hash = '#/draft'; return true; })()`)
    await cdp.send('Page.reload')
    await sleep(1100)
    await evalJs(cdp, `window.__HLB.ingestText(${JSON.stringify(snapText)}, 'snapshot.json')`)
    await evalJs(cdp, `(() => { window.__HLB.render(); document.getElementById('dw-find').click(); return true; })()`)
    await sleep(360)
    await shootFixed(cdp, '13-移动端-找素材抽屉空搜索态-墨夜.png', '#cite-sheet .cite-panel')
    await evalJs(cdp, `(() => { window.__HLB.closeCiteSheet(); return true; })()`)

    // T2 流量账单日起算（切到 15 号展示「本期累计（15日起）」与下拉行）
    await evalJs(cdp, `(() => { HL.store.saveSettings({ theme: 'page' }); location.hash = '#/rhythm'; return true; })()`)
    await cdp.send('Page.reload')
    await sleep(1100)
    await evalJs(cdp, `(() => { const b = document.querySelector('.rt-srcbar [data-rt-sync]'); if (b) b.click(); return true; })()`)
    await sleep(1600)
    await evalJs(cdp, `(() => {
      const sel = document.querySelector('[data-net-billing]');
      if (sel) { sel.value = '15'; sel.dispatchEvent(new Event('change', { bubbles: true })); }
      const r30 = document.querySelector('[data-net-range="30"]'); if (r30) r30.click();
      return true;
    })()`)
    await sleep(360)
    await evalJs(cdp, `(() => { const fb = document.querySelector('.rt-sync-fab'); if (fb) fb.style.setProperty('display','none'); return true; })()`)
    await shootEl(cdp, '14-移动端-流量卡账单日起算与每日3G预算.png', '[data-net-cards]')

    // 320 窄屏溢出审计（写作区 + 找素材抽屉）
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 320, height: 720, deviceScaleFactor: 2, mobile: true })
    await evalJs(cdp, `(() => { location.hash = '#/draft'; window.__HLB.render(); return true; })()`)
    await sleep(400)
    const audit320 = await evalJs(cdp, `(() => {
      window.__HLB.closeCiteSheet();
      const d1 = document.documentElement.scrollWidth;
      document.getElementById('dw-find').click();
      const panel = document.querySelector('#cite-sheet .cite-panel');
      const r = panel.getBoundingClientRect();
      return { pageW: d1, winW: window.innerWidth, overflowX: d1 > window.innerWidth + 1, panelLeft: r.left, panelRight: r.right, panelW: r.width };
    })()`)
    console.log('320 audit:', JSON.stringify(audit320))
    if (audit320.overflowX || audit320.panelLeft < -1 || audit320.panelRight > 321) throw new Error('320 窄屏溢出: ' + JSON.stringify(audit320))
    await shootFixed(cdp, '15-窄屏320-找素材多选排布不溢出-纸页.png', '#cite-sheet .cite-panel')
  } finally {
    cdp.close()
    try { proc.kill() } catch (e) {}
  }
})().catch((e) => { console.error(e); process.exit(1) })
