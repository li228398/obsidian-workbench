'use strict'
/* 工作台 1.2 星系星图实拍（豆包工作）：Edge headless + 原生 CDP。
   输出到交付目录 1.2/预览，不改动 1.0 / 1.1 旧截图；含 320px 横向溢出自动门禁。
   用法：node tools/shot-1_2_galaxy.cjs [输出目录] */
const fs = require('node:fs')
const path = require('node:path')
const { spawn } = require('node:child_process')

const ROOT = path.join(__dirname, '..')
const OUT = process.argv[2] || path.join(ROOT, '交付', '工作台App-1.2', '预览')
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
  const port = 15600 + Math.floor(Math.random() * 600)
  const prof = path.join(require('node:os').tmpdir(), 'edge-shot-gx-' + Date.now())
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

// 让星系面板顶边贴近屏幕顶（露出星图标题/画布，底部避开固定底栏）
async function frameGalaxy(cdp) {
  await evalJs(cdp, `(() => {
    const page = document.querySelector('.gx-page');
    const hdr = document.querySelector('header');
    let hdrBottom = 0;
    if (hdr) { const cs = getComputedStyle(hdr); if (cs.position === 'fixed' || cs.position === 'sticky') hdrBottom = hdr.getBoundingClientRect().bottom; }
    if (page) {
      const y = page.getBoundingClientRect().top + window.scrollY - (hdrBottom > 0 ? hdrBottom + 8 : 8);
      window.scrollTo(0, Math.max(0, y));
    }
    return true;
  })()`)
  await sleep(120)
}

async function savePng(cdp, file, clip) {
  await cleanToasts(cdp)
  await sleep(220)
  const params = { format: 'png', fromSurface: true, captureBeyondViewport: false }
  if (clip) params.clip = clip
  const png = await cdp.send('Page.captureScreenshot', params)
  fs.mkdirSync(OUT, { recursive: true })
  fs.writeFileSync(path.join(OUT, file), Buffer.from(png.data, 'base64'))
  console.log('shot', file)
}

async function viewportShot(cdp, file, w, h) {
  await savePng(cdp, file, { x: 0, y: 0, width: w, height: h, scale: 2 })
}

async function setTheme(cdp, theme) {
  await evalJs(cdp, `(() => {
    window.__HLB.store.saveSettings({ theme: ${JSON.stringify(theme)} });
    document.documentElement.setAttribute('data-theme', ${JSON.stringify(theme)});
    document.body.setAttribute('data-theme', ${JSON.stringify(theme)});
    window.__HLB.render();
    return true;
  })()`)
  await sleep(300)
}

;(async () => {
  const { proc, wsUrl } = await launch()
  const cdp = connect(wsUrl)
  await cdp.ready
  try {
    await cdp.send('Page.enable')
    await cdp.send('Runtime.enable')
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true })
    const snapText = fs.readFileSync(path.join(ROOT, 'sample', 'snapshot.json'), 'utf8')
    await cdp.send('Page.navigate', { url: BASE + '#/galaxy' })
    await sleep(1400)
    await evalJs(cdp, `window.__HLB.ingestText(${JSON.stringify(snapText)}, 'snapshot.json')`)
    await sleep(300)

    // 丰富共享标签与三档轨道样本（保留真实 snapshot 333 块 + 70 篇文档，仅补跨主题标签与两篇多行星文档）
    await evalJs(cdp, `(() => {
      const H = window.__HLB;
      localStorage.removeItem('hlb:galaxy:prefs');
      localStorage.removeItem('hlb:galaxy:bookmarks');
      H.store.saveSettings({ theme: 'page' });
      const crossTags = ['跨域方法', '认知科学', '系统设计', '写作结构', '注意力管理'];
      const extraThemes = ['思考', '阅读', '产品', '方法', '技术', '社会'];
      const blocks = H.S.snap.blocks.slice();
      const origCount = blocks.length;
      for (let i = 0; i < origCount; i++) {
        const b = blocks[i];
        const tags = Array.isArray(b.tags) ? b.tags.slice() : [];
        tags.push(crossTags[i % crossTags.length]);
        b.tags = [...new Set(tags)];
        b.createdAt = b.createdAt || (1749000000000 + i * 3600000);
      }
      // 给两篇文档扩充成 >10 块（三圈轨道）与 7–10 块（双圈轨道）
      const paths = [...new Set(blocks.map(b => b.filePath))];
      const bigPath = paths.find(p => blocks.filter(b => b.filePath === p).length <= 4) || paths[0];
      const midPath = paths.filter(p => p !== bigPath).find(p => blocks.filter(b => b.filePath === p).length <= 5) || paths[1];
      const baseBig = blocks.find(b => b.filePath === bigPath);
      for (let k = 0; k < 14; k++) {
        blocks.push(Object.assign({}, baseBig, {
          id: 'gx-demo-big-' + k,
          content: '星系星图演示高亮 ' + (k + 1) + '：围绕恒星主题的轨道行星样本，验证三环轨道互不重叠与标签跨星系连线。',
          lineNumber: 100 + k,
          theme: baseBig.theme || '方法',
          tags: [crossTags[k % crossTags.length], '星系演示'],
          createdAt: 1752000000000 + k * 86400000,
        }));
      }
      const baseMid = blocks.find(b => b.filePath === midPath);
      for (let k = 0; k < 7; k++) {
        blocks.push(Object.assign({}, baseMid, {
          id: 'gx-demo-mid-' + k,
          content: '双圈轨道演示高亮 ' + (k + 1) + '：内圈四颗外圈补足，按文档行号顺时针落位。',
          lineNumber: 200 + k,
          theme: baseMid.theme || '产品',
          tags: [crossTags[(k + 2) % crossTags.length], '星系演示'],
          createdAt: 1753000000000 + k * 86400000,
        }));
      }
      H.S.snap.blocks = blocks;
      window.scrollTo(0, 0);
      location.hash = '#/galaxy';
      H.render();
      return { stars: blocks.length };
    })()`)
    await sleep(700)

    // 01 常态零连线全景（保留 App 顶栏与底部导航，看落点真实上下文）
    await frameGalaxy(cdp)
    await viewportShot(cdp, '01-移动端-星系星图常态零连线全景-纸页.png', 390, 844)

    // 02 按需开启主题连线 + 标签连线 + 势力包络
    const linkInfo = await evalJs(cdp, `(() => {
      const inst = HL.galaxyView.instance();
      inst.setToolsCollapsed(false);
      inst.setToggle('themeLinks', true);
      inst.setToggle('tagLinks', true);
      inst.setToggle('halo', true);
      inst.fitAll(true);
      const m = inst.model;
      const shared = [...m.tagIndex.entries()].filter(([t]) => !HL.galaxyModel.isGenericTag(t) && m.tagIndex.get(t).length >= 2);
      const pair = shared.length ? m.tagIndex.get(shared[0][0]).slice(0, 2) : m.edges.tag.slice(0, 2).map(e => e.a);
      return { planetA: pair[0] && pair[0].id, planetB: pair[1] && pair[1].id };
    })()`)
    await sleep(450)
    await frameGalaxy(cdp)
    await viewportShot(cdp, '02-移动端-星系星图主题与标签连线与势力包络开启.png', 390, 844)

    // 恢复默认关闭连线（常态口径干净）
    await evalJs(cdp, `(() => {
      const inst = HL.galaxyView.instance();
      inst.setToggle('themeLinks', false); inst.setToggle('tagLinks', false); inst.setToggle('halo', false);
      return true;
    })()`)

    // 03 星系钻取（选行星数最多那颗，进星系内环轨 + 选一颗行星详情卡）
    await evalJs(cdp, `(() => {
      const inst = HL.galaxyView.instance();
      const stars = inst.model.stars.slice().sort((a, b) => b.count - a.count);
      const star = stars[0];
      inst.drill(star.id);
      const planets = inst.model.planets.filter(p => p.starId === star.id);
      inst.selectNode(planets[0].id, { center: false, zoom: 0 });
      window.scrollTo(0, 0);
      return true;
    })()`)
    await sleep(650)
    await frameGalaxy(cdp)
    await viewportShot(cdp, '03-移动端-星系钻取三环行星轨道与行星详情卡.png', 390, 844)

    // 04 路径规划（找一条真实标签/主题边两端节点，走最短路径面板）
    const pathOk = await evalJs(cdp, `(() => {
      const inst = HL.galaxyView.instance();
      inst.unDrill();
      inst.selectNode(null, {});
      inst.setToggle('tagLinks', true);
      inst.setToggle('themeLinks', true);
      const m = inst.model;
      // 优先找两端属于不同恒星系的标签边，跨星系路径视觉效果更好
      const crossTagEdge = m.edges.tag.find(e => {
        const pa = m.planetById.get(e.a), pb = m.planetById.get(e.b);
        return pa && pb && pa.starId !== pb.starId;
      });
      const edge = crossTagEdge || m.edges.tag[0] || m.edges.theme[0];
      if (!edge) return false;
      inst.setMode('path', true);
      inst.setPathEnd('from', edge.a);
      inst.setPathEnd('to', edge.b);
      inst.fitAll(true);
      window.scrollTo(0, 0);
      return true;
    })()`)
    await sleep(700)
    await frameGalaxy(cdp)
    await viewportShot(cdp, '04-移动端-星系星图路径规划最短路径连线.png', 390, 844)

    // 05 框选摘要 + 只看框内与 Top5 标签面板（先清路径层）
    await evalJs(cdp, `(() => {
      const inst = HL.galaxyView.instance();
      inst.handleBack(); // 关路径面板
      inst.handleBack(); // 若还有路径残留也清掉
      HL.galaxyView.instance().setToggle('tagLinks', false);
      HL.galaxyView.instance().setToggle('themeLinks', false);
      const cur = HL.galaxyView.instance();
      cur.fitAll(true);
      cur.setMode('box', true);
      const vw = cur.viewW || 340, vh = cur.viewH || 480;
      cur.finishBox(Math.round(vw * 0.12), Math.round(vh * 0.22), Math.round(vw * 0.85), Math.round(vh * 0.72));
      window.scrollTo(0, 0);
      return true;
    })()`)
    await sleep(550)
    await frameGalaxy(cdp)
    await viewportShot(cdp, '05-移动端-星系星图框选摘要Top5标签与批量操作.png', 390, 844)

    // 06 星区矩阵布局 + 观测视角书签抽屉（用真实「保存」按钮落两条书签）
    await evalJs(cdp, `(() => {
      const cur = HL.galaxyView.instance();
      cur.handleBack(); // 关框选
      cur.setMode('box', false);
      cur.setLayout('matrix');
      cur.fitAll(true);
      window.scrollTo(0, 0);
      return true;
    })()`)
    await frameGalaxy(cdp)
    const savedCount = await evalJs(cdp, `(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      const cur = HL.galaxyView.instance();
      for (const name of ['星区矩阵总览', '帝国星区横排']) {
        cur.openBookmarkDrawer(false);
        await sleep(30);
        const input = document.querySelector('[data-gx-bm-name]');
        if (input) input.value = name;
        const save = document.querySelector('[data-gx-bm-save]');
        if (save) save.click();
        await sleep(30);
      }
      cur.openBookmarkDrawer(false);
      return document.querySelectorAll('[data-gx-bm-apply]').length;
    })()`)
    if (savedCount !== 2) throw new Error('书签保存数量异常：' + savedCount)
    await sleep(400)
    await viewportShot(cdp, '06-移动端-星系星图星区矩阵布局与观测书签抽屉.png', 390, 844)
    await evalJs(cdp, `(() => { window.__HLB.closeDrawer(); return true; })()`)
    await sleep(150)

    // 07 墨夜主题 · 自由星座布局 + 连线
    await setTheme(cdp, 'night')
    await evalJs(cdp, `(() => {
      const cur = HL.galaxyView.instance();
      cur.setLayout('constellation');
      cur.setToggle('tagLinks', true);
      cur.setToggle('themeLinks', true);
      cur.fitAll(true);
      window.scrollTo(0, 0);
      return true;
    })()`)
    await sleep(700)
    await frameGalaxy(cdp)
    await viewportShot(cdp, '07-移动端-星系星图墨夜主题自由星座连线.png', 390, 844)

    // 08 窄屏 320px 排布不横向溢出
    await setTheme(cdp, 'page')
    await evalJs(cdp, `(() => {
      const cur = HL.galaxyView.instance();
      cur.setToolsCollapsed(false);
      cur.setToggle('tagLinks', false);
      cur.setToggle('themeLinks', false);
      cur.setLayout('orbit');
      cur.fitAll(true);
      window.scrollTo(0, 0);
      return true;
    })()`)
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 320, height: 720, deviceScaleFactor: 2, mobile: true })
    await evalJs(cdp, `window.dispatchEvent(new Event('resize')); true;`)
    await sleep(500)
    const overflow = await evalJs(cdp, `document.documentElement.scrollWidth - window.innerWidth`)
    if (overflow > 1) throw new Error('320px 窄屏横向溢出 ' + overflow + 'px')
    await frameGalaxy(cdp)
    await viewportShot(cdp, '08-窄屏320-星系星图工具栏与排布不溢出.png', 320, 720)

    // 桌面宽屏全景一张（适配宽屏检查）
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 980, deviceScaleFactor: 1.5, mobile: false })
    await evalJs(cdp, `window.dispatchEvent(new Event('resize')); true;`)
    await evalJs(cdp, `HL.galaxyView.instance().setToolsCollapsed(false); true;`)
    await frameGalaxy(cdp)
    await viewportShot(cdp, '09-桌面端-星系星图宽屏全景与11项交互工具栏.png', 1280, 980)

    // 10 移动端全屏沉浸模式：画布铺满整屏、顶部只留一行紧凑主控、返回键可退出
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true })
    await setTheme(cdp, 'night')
    const fsCheck = await evalJs(cdp, `(() => {
      const inst = HL.galaxyView.instance();
      inst.setToggle('tagLinks', false); inst.setToggle('themeLinks', false);
      inst.setLayout('orbit');
      inst.setFullscreen(true);
      return { fs: inst.getState().fullscreen, w: inst.stage.getBoundingClientRect().width, h: inst.stage.getBoundingClientRect().height, vw: window.innerWidth, vh: window.innerHeight };
    })()`)
    await sleep(650)
    if (!fsCheck.fs || fsCheck.w < fsCheck.vw - 1 || fsCheck.h < fsCheck.vh - 1) throw new Error('全屏星图画布未铺满屏幕：' + JSON.stringify(fsCheck))
    await viewportShot(cdp, '10-移动端-星系星图全屏沉浸模式.png', 390, 844)
    await evalJs(cdp, `HL.galaxyView.handleBack(); true;`)
    await sleep(250)
    const exited = await evalJs(cdp, `!HL.galaxyView.getState().fullscreen && !document.body.classList.contains('gx-fs-lock')`)
    if (!exited) throw new Error('全屏星图返回键退出后未清理滚动锁')

    console.log('ALL SHOTS DONE →', OUT, 'pathOk=', pathOk, 'linkInfo=', JSON.stringify(linkInfo))
  } finally {
    cdp.close()
    try { proc.kill() } catch (e) {}
  }
})().catch((e) => {
  console.error('SHOT FAILED:', e && e.stack || e)
  process.exit(1)
})
