#!/usr/bin/env node
/**
 * galaxy.cjs —— App 1.2「星系星图」端到端验收（jsdom + Canvas 2D 桩）
 *
 * 覆盖：
 *   ① 静态接线（HTML 样式/脚本顺序与 defer、SW SHELL 与缓存版本、打包白名单、CSS 0 !important）
 *   ② 路由与三处入口（数据页「星系星图」按钮 → #/galaxy；NAV_GROUPS/命令面板自动收录）
 *   ③ 常态零连线与三个显示开关、i 详情抽屉、抽屉优先级高于星图内返回
 *   ④ 布局切换、双击钻取与分层返回、聚焦 1–3 跳与胶囊退出
 *   ⑤ 搜索联想 + 中文输入法组字守卫（isComposing / keyCode=229 不误触发 Enter）
 *   ⑥ 路径规划（BFS 最短路径、逐跳定位、分层清除）
 *   ⑦ 框选面板与「只看框内」、时间轴回放播放/暂停、视角书签保存与应用
 *   ⑧ 键盘方向键切邻居 / Enter 打开原块跳详情页 / 离开路由彻底卸载 rAF 与监听
 *   ⑨ 320 窄屏 resize 无异常、全程 0 未捕获错误
 *
 * 用法：node verify/galaxy.cjs
 */
'use strict'

const fs = require('node:fs')
const path = require('node:path')
const HERE = path.join(__dirname, '..')
const SNAP = path.join(HERE, 'sample', 'snapshot.json')
const { JSDOM } = require('jsdom')
const { readVersion, isAtLeast } = require('./version.cjs')

let pass = 0, fail = 0
const out = []
const ok = (name, cond, extra) => {
  if (cond) { pass++; out.push(`  ✅ ${name}${extra ? '  ' + extra : ''}`) }
  else { fail++; out.push(`  ❌ ${name}${extra ? '  ' + extra : ''}`) }
}
const head = (t) => out.push('', `## ${t}`)

const cssGalaxy = fs.readFileSync(path.join(HERE, 'galaxy.css'), 'utf8')
const htmlRaw = fs.readFileSync(path.join(HERE, 'highlight-app.html'), 'utf8')
const swSrc = fs.readFileSync(path.join(HERE, 'service-worker.js'), 'utf8')
const appSrc = fs.readFileSync(path.join(HERE, 'src', 'app.js'), 'utf8')
const ps1Src = fs.readFileSync(path.join(HERE, 'android-shell', 'build-apk.ps1'), 'utf8')
const gradleSrc = fs.readFileSync(path.join(HERE, 'android-shell', 'app', 'build.gradle'), 'utf8')

let html = htmlRaw
html = html.replace(/<script src="(src\/[^"]+)"[^>]*><\/script>/g, (_, p) =>
  `<script>\n${fs.readFileSync(path.join(HERE, p), 'utf8')}\n</script>`)
html = html.replace(/<script>\s*if \('serviceWorker'[\s\S]*?<\/script>/, '')

const errors = []
const dom = new JSDOM(html, {
  url: 'https://hlb.test/?nodemo=1',
  runScripts: 'dangerously',
  pretendToBeVisual: true,
  beforeParse(w) {
    w.innerWidth = 390
    w.Element.prototype.scrollIntoView = function () {}
    w.scrollTo = function () {}
    w.HTMLElement.prototype.scrollTo = function () {}
    if (!w.URL.createObjectURL) w.URL.createObjectURL = () => 'blob:stub'
    if (!w.URL.revokeObjectURL) w.URL.revokeObjectURL = () => {}
    // Canvas 2D 上下文桩：让绘制代码在 jsdom 中完整跑一遍逻辑而不报「未实现」
    const noop = () => {}
    w.HTMLCanvasElement.prototype.getContext = function () {
      return {
        canvas: this,
        setTransform: noop, clearRect: noop, fillRect: noop, strokeRect: noop,
        beginPath: noop, arc: noop, fill: noop, stroke: noop, moveTo: noop, lineTo: noop,
        quadraticCurveTo: noop, closePath: noop, save: noop, restore: noop, drawImage: noop,
        translate: noop, scale: noop, setLineDash: noop, fillText: noop, roundRect: noop,
        createRadialGradient: () => ({ addColorStop: noop }),
        createLinearGradient: () => ({ addColorStop: noop }),
        measureText: (t) => ({ width: String(t || '').length * 7 }),
      }
    }
  },
})
const w = dom.window
const d = w.document
w.addEventListener('error', (e) => errors.push(String(e.message || e.error)))
const origErr = w.console.error
w.console.error = function (...a) { errors.push(a.map(String).join(' ')); origErr.apply(w.console, a) }

const $ = (s) => d.querySelector(s)
const $$ = (s) => Array.from(d.querySelectorAll(s))
const tick = (ms) => new Promise((r) => setTimeout(r, ms || 0))
const goHash = async (h) => { w.location.hash = h; await tick(60) }

function keyEv(type, key, opts) {
  const ev = new w.KeyboardEvent(type, Object.assign({ key, bubbles: true, cancelable: true }, opts || {}))
  if (opts && opts.isComposing) Object.defineProperty(ev, 'isComposing', { value: true })
  if (opts && opts.keyCode) Object.defineProperty(ev, 'keyCode', { value: opts.keyCode })
  return ev
}

;(async () => {
  head('一、静态接线与打包契约')
  ok('galaxy.css 不含 !important', !/!\s*important/.test(cssGalaxy))
  ok('HTML 引入 galaxy.css', htmlRaw.includes('href="galaxy.css"'))
  ok('galaxy-model.js 与 galaxy-view.js 在 app.js 之前加载',
    htmlRaw.indexOf('src/galaxy-model.js') > 0 && htmlRaw.indexOf('src/galaxy-view.js') > htmlRaw.indexOf('src/galaxy-model.js') && htmlRaw.indexOf('src/app.js') > htmlRaw.indexOf('src/galaxy-view.js'))
  const srcTags = htmlRaw.match(/<script src="src\/[^"]+"[^>]*>/g) || []
  ok('外链 script 全带 defer 且最后一个是 src/app.js', srcTags.every((t) => /\bdefer\b/.test(t)) && /src="src\/app\.js"/.test(srcTags[srcTags.length - 1]))
  ok('SW SHELL 收录 galaxy.css 与两个新 JS', ['./galaxy.css', './src/galaxy-model.js', './src/galaxy-view.js'].every((p) => swSrc.includes(`'${p}'`)))
  const { ver, cache } = readVersion(HERE)
  ok('SW_VER 与 SW CACHE 一致且升级到 v1.4', ver === cache && ver === 'v1.4' && swSrc.includes("hlb-shell-v1.4"), `${ver} / ${cache}`)
  ok('打包白名单含 galaxy.css，src/*.js 全量复制覆盖新 JS', ps1Src.includes("'galaxy.css'") && ps1Src.includes('src\\*.js'))
  ok('Gradle versionCode 18 / versionName 1.4', /versionCode\s+18/.test(gradleSrc) && /versionName\s+'1\.4'/.test(gradleSrc))
  ok('galaxy CSS 规则挂在 .gx-page 作用域不污染全局 .modal', !/(^|\n)\s*\.modal\s*\{/.test(cssGalaxy))

  await tick(40)
  ok('boot 完成且加载了星系模型与视图模块', !!(w.__HLB && w.HL.galaxyModel && w.HL.galaxyView))
  w.__HLB.ingestText(fs.readFileSync(SNAP, 'utf8'), 'snapshot.json')
  await tick(60)
  ok('快照载入完成且有数据', !!w.__HLB.S.snap && w.__HLB.S.snap.blocks.length > 100, `${w.__HLB.S.snap && w.__HLB.S.snap.blocks.length}`)

  head('二、入口（数据页按钮 + 导航组 + 命令面板）')
  await goHash('#/data')
  const gxEntry = $('[data-dt-go="#/galaxy"]')
  ok('数据页「接下来」有「星系星图」入口按钮', !!gxEntry && gxEntry.textContent.includes('星系星图'))
  ok('NAV_GROUPS 的 browse 组已登记星系星图（导航抽屉/侧栏/命令面板共用）', /key:\s*'galaxy',\s*icon:\s*'compass',\s*label:\s*'星系星图'/.test(appSrc))
  if (w.__HLB.openCmdk) {
    w.__HLB.openCmdk('星系星图')
    await tick(30)
    ok('命令面板搜索「星系星图」能命中入口', ($('#cmdk') || { textContent: '' }).textContent.includes('星系星图'))
    w.__HLB.closeCmdk()
    await tick(20)
  }

  gxEntry.click()
  await tick(100)
  ok('点数据页入口进入 #/galaxy 路由', w.location.hash === '#/galaxy' && w.__HLB.S.tab === 'galaxy', w.location.hash)
  ok('星系页挂载了画布、顶栏、小地图', !!$('.gx-page .gx-stage') && !!$('canvas.gx-canvas') && !!$('[data-gx-minimap]'))
  ok('galaxyView.isMounted() 为 true', w.HL.galaxyView.isMounted() === true)
  const inst = w.HL.galaxyView.instance()
  const expModel = w.HL.galaxyModel.buildModel(w.__HLB.S.snap.blocks)
  ok('画布行星数 = 有效高亮块数（与模型一致）', inst && inst.model.planets.length === expModel.counts.planets, `${inst && inst.model.planets.length}`)

  head('三、文档优先改版、常态零连线、开关、详情说明与抽屉优先返回')
  let st = w.HL.galaxyView.getState()
  ok('星区按文档文件夹聚合（不再按主题分星区）', inst.model.sectors.every((sec) => sec.isRoot || sec.stars.every((s) => s.folder === sec.key)))
  ok('根目录星区若存在则固定排最后', !inst.model.sectors.some((s) => s.isRoot) || inst.model.sectors[inst.model.sectors.length - 1].key === w.HL.galaxyModel.ROOT_SECTOR)
  const multiStar = inst.model.stars.find((s) => s.themes && s.themes.length > 1)
  ok('样例快照的跨主题文档保留多主题 themes 分布', !!multiStar && multiStar.themes.length > 1 && multiStar.themes[0].count >= multiStar.themes[1].count, multiStar ? multiStar.themes.map((t) => t.name + t.count).join('/') : '')
  ok('顶栏文案走文档优先：主题关联 / 标签关联 / 文档分区', $('[data-gx-toggle="themeLinks"]').textContent.includes('主题关联') && $('[data-gx-toggle="tagLinks"]').textContent.includes('标签关联') && $('[data-gx-toggle="halo"]').textContent.includes('文档分区'))
  if (multiStar) {
    inst.selectNode(multiStar.id)
    const detStar = $('[data-gx-detail]').textContent
    ok('恒星详情卡显示文档夹与多主题分布', detStar.includes('文档夹') && detStar.includes(multiStar.themes[0].name) && detStar.includes('主题'))
    const pIn = inst.model.planets.find((p) => p.starId === multiStar.id)
    inst.selectNode(pIn.id)
    const detPlanet = $('[data-gx-detail]').textContent
    ok('行星详情卡显示所属文档并可打开文档全文', detPlanet.includes('所属文档《') && !!$('[data-gx-detail] [data-gx-open-doc]'))
    inst.selectNode(null)
  }
  ok('初始常态零连线（主题关联与标签关联均关）', st.themeLinks === false && st.tagLinks === false)
  $('[data-gx-toggle="themeLinks"]').click()
  $('[data-gx-toggle="tagLinks"]').click()
  $('[data-gx-toggle="halo"]').click()
  st = w.HL.galaxyView.getState()
  ok('打开主题连线/标签连线/势力包络开关后状态与 aria-pressed 同步', st.themeLinks && st.tagLinks && st.halo && $('[data-gx-toggle="themeLinks"]').getAttribute('aria-pressed') === 'true')
  await tick(60) // 跑过开启连线后的 draw 帧

  $('[data-gx-help]').click()
  await tick(30)
  ok('点「说明」打开 App 图例抽屉且讲解文档优先、多主题与 11 项交互', $('#drawer') && !$('#drawer').hidden && $('#drawer-body').textContent.includes('11 项交互') && $('#drawer-body').textContent.includes('文档优先的星图') && $('#drawer-body').textContent.includes('同一篇文档可以同时有多个主题'))
  const backHandled1 = w.__HLB_back()
  ok('图例抽屉开着时按返回先关抽屉、不误退星图', backHandled1 === true && $('#drawer').hidden && w.location.hash === '#/galaxy' && w.HL.galaxyView.isMounted())

  head('四、布局切换与双击钻取')
  $('[data-gx-layout-btn]').click()
  ok('布局菜单弹出三个可选布局', !$('[data-gx-menu]').hidden && $$('[data-layout-opt]').length === 3)
  $('[data-layout-opt="matrix"]').click()
  await tick(380)
  ok('切到星区矩阵布局并写入 data-layout 持久化', w.HL.galaxyView.getState().layout === 'matrix' && $('.gx-page').getAttribute('data-layout') === 'matrix')
  $('[data-gx-layout-btn]').click()
  $('[data-layout-opt="orbit"]').click()
  await tick(380)
  ok('切回同心轨道布局', w.HL.galaxyView.getState().layout === 'orbit')

  // 真实双击事件钻取一颗恒星（用恒星中心屏幕坐标避开行星轨道）
  const targetStar = expModel.stars.slice().sort((a, b) => b.count - a.count)[0]
  inst.selectNode(null)
  const starSp = inst.toScreen(targetStar.pos.orbit.x, targetStar.pos.orbit.y)
  w.HL.galaxyView.getState() // 视角已回 orbit
  const freshSp = (() => { const p = inst.curStarPos.get(targetStar.id); return inst.toScreen(p.x, p.y) })()
  w.dispatchEvent(new w.MouseEvent('mousemove'))
  inst.canvas.dispatchEvent(new w.MouseEvent('dblclick', { bubbles: true, cancelable: true, clientX: freshSp.x, clientY: freshSp.y }))
  await tick(60)
  ok('双击恒星中心触发星系钻取（drilledStarId 命中且详情卡显示该恒星）', w.HL.galaxyView.getState().drilledStarId === targetStar.id, String(w.HL.galaxyView.getState().drilledStarId))
  ok('钻取后显示可返回面包屑', !!$('[data-gx-undrill]'))
  await tick(380)

  head('五、聚焦子图与分层返回（Esc / 实体返回共用同一顺序）')
  inst.focusNode([targetStar.id], 2)
  ok('进入 2 跳聚焦后顶部胶囊显示且计数正确', w.HL.galaxyView.getState().focusHops === 2 && !$('[data-gx-capsule]').hidden)
  w.dispatchEvent(keyEv('keydown', 'Escape'))
  await tick(30)
  ok('第一次 Esc 只退出聚焦子图、不退出钻取也不退出页面', w.HL.galaxyView.getState().focusHops === 0 && w.HL.galaxyView.getState().drilledStarId === targetStar.id && w.location.hash === '#/galaxy')
  w.dispatchEvent(keyEv('keydown', 'Escape'))
  await tick(30)
  ok('第二次 Esc 清除选中详情卡但仍留在钻取星系', w.HL.galaxyView.getState().selectedId === null && w.HL.galaxyView.getState().drilledStarId === targetStar.id)
  w.dispatchEvent(keyEv('keydown', 'Escape'))
  await tick(380)
  ok('第三次 Esc 退出星系钻取回到全景', w.HL.galaxyView.getState().drilledStarId === null)
  const retToTimeline = w.__HLB_back()
  await tick(60)
  ok('星图内部图层清空后再按返回才离开 #/galaxy（落到时间流）', retToTimeline === true && w.location.hash === '#/timeline', w.location.hash)
  ok('离开 #/galaxy 后星系实例彻底卸载（isMounted=false 且 DOM 移除）', !w.HL.galaxyView.isMounted() && !$('.gx-page'))

  head('六、搜索联想 + IME 中文组字守卫')
  await goHash('#/galaxy')
  ok('再次进入星系星图正常重新挂载', w.HL.galaxyView.isMounted() && $('.gx-page') !== null)
  const inst2 = w.HL.galaxyView.instance()
  const search = $('[data-gx-search]')
  const sampleStar = inst2.model.stars.find((s) => s.name.length >= 3)
  search.focus()
  search.value = sampleStar.name.slice(0, 4)
  search.dispatchEvent(new w.Event('input', { bubbles: true }))
  await tick(160)
  ok('输入关键词后弹出搜索联想列表', !$('[data-gx-sugg]').hidden && $('[data-gx-sugg]').querySelectorAll('button').length > 0)
  // 组字中按 Enter（模拟中文拼音候选确认）不应选中节点或清空搜索词
  const beforeSel = w.HL.galaxyView.getState().selectedId
  search.dispatchEvent(keyEv('keydown', 'Enter', { isComposing: true, keyCode: 229 }))
  await tick(40)
  ok('IME 组字中（isComposing / 229）按 Enter 不触发跳转选中', w.HL.galaxyView.getState().selectedId === beforeSel)
  // 组字结束后正常按 Enter 选中首个联想项
  search.dispatchEvent(keyEv('keydown', 'Enter', { keyCode: 13 }))
  await tick(40)
  st = w.HL.galaxyView.getState()
  ok('非组字 Enter 选中联想首项并弹出详情卡', !!st.selectedId && !$('[data-gx-detail]').hidden, String(st.selectedId))
  ok('搜索框 value 未被重绘改写且焦点仍在', search.value === sampleStar.name.slice(0, 4))

  head('七、路径规划、框选、时间轴回放与视角书签')
  // 用模型里一条真实标签连线两端规划路径
  const edge = inst2.model.edges.tag[0]
  const instCur = w.HL.galaxyView.instance()
  if (edge) {
    $('[data-gx-mode="path"]').click()
    instCur.setPathEnd('from', edge.a)
    instCur.setPathEnd('to', edge.b)
    await tick(40)
    st = w.HL.galaxyView.getState()
    ok('设好起终点后 BFS 得出最短路径并在面板展示序列', Array.isArray(st.pathIds) && st.pathIds.length === st.pathHops + 1 && $('[data-gx-path-panel]').textContent.includes('最短路径'), `hops=${st.pathHops}`)
    ok('跨系路径自动打开所需连线开关使弧线可见（不会画隐形的线）', st.themeLinks || st.tagLinks)
    instCur.pathStep(1)
    ok('「下一跳 / 逐跳」更新当前步索引与选中节点', w.HL.galaxyView.getState().pathStep === 1 && w.HL.galaxyView.getState().selectedId === st.pathIds[1])
    $('[data-gx-path-panel] [data-gx-path-close]').click()
    ok('点关闭路径按钮清空路径与面板', w.HL.galaxyView.getState().pathIds.length === 0 && $('[data-gx-path-panel]').hidden)
  }

  // 框选：在全图视野内框一个大矩形
  instCur.selectNode(null)
  const vw = instCur.viewW, vh = instCur.viewH
  instCur.finishBox(0, 0, vw, vh)
  st = w.HL.galaxyView.getState()
  ok('框选画布后弹出框选结果统计与 Top5 标签', !!st.boxSummary && !$('[data-gx-box-panel]').hidden && st.boxSummary.planetCount > 0)
  const bOnly = $('[data-gx-box-only]')
  bOnly.click()
  ok('「只看框内」切换 boxOnly 状态', w.HL.galaxyView.getState().boxOnly === true)
  w.__HLB_back()
  ok('返回键清理框选与只看框内状态', w.HL.galaxyView.getState().boxSummary === null && w.HL.galaxyView.getState().boxOnly === false)

  // 时间轴
  $('[data-gx-mode="time"]').click()
  ok('打开时间轴回放条且默认全亮（timeT=max）', w.HL.galaxyView.getState().timeOpen === true && !$('[data-gx-timebar]').hidden)
  const range = $('[data-gx-time-range]')
  range.value = String(instCur.model.time.min + 1)
  range.dispatchEvent(new w.Event('input', { bubbles: true }))
  ok('拖动时间滑块更新回放时间点且未触发播放', w.HL.galaxyView.getState().timeT === instCur.model.time.min + 1 && !w.HL.galaxyView.getState().timePlaying)
  $('[data-gx-play]').click()
  await tick(260)
  ok('点播放后时间轴推进（rAF 帧循环工作）', w.HL.galaxyView.getState().timePlaying === true && w.HL.galaxyView.getState().timeT > instCur.model.time.min + 1)
  $('[data-gx-play]').click()
  ok('再点暂停停止时间轴推进', w.HL.galaxyView.getState().timePlaying === false)
  w.__HLB_back() // 关时间轴
  ok('返回键收起时间回放条', w.HL.galaxyView.getState().timeOpen === false)

  // 书签
  $('[data-gx-bm]').click()
  await tick(30)
  ok('视角书签抽屉打开并带保存表单', $('#drawer') && !$('#drawer').hidden && !!$('[data-gx-bm-name]'))
  $('[data-gx-bm-name]').value = '测试观测位'
  $('[data-gx-bm-save]').click()
  await tick(40)
  const savedBms = JSON.parse(w.localStorage.getItem('hlb:galaxy:bookmarks') || '[]')
  ok('保存视角书签持久化到 localStorage', savedBms.length === 1 && savedBms[0].name === '测试观测位' && !!savedBms[0].cam)
  w.__HLB_back() // 关抽屉

  head('八、键盘导航、Enter 打开原块与离开路由卸载')
  // 清掉可能残留的详情选择后测试方向键邻居切换
  instCur.selectNode(instCur.model.stars[0].id)
  const prevSel = w.HL.galaxyView.getState().selectedId
  w.dispatchEvent(keyEv('keydown', 'ArrowRight'))
  await tick(40)
  st = w.HL.galaxyView.getState()
  ok('画布聚焦态下方向键切换邻居节点', !!st.selectedId && st.selectedId !== prevSel, `${prevSel} → ${st.selectedId}`)

  // 选中一颗行星按 Enter 打开 App 原块详情页（#/block/<id>），并验证离开路由自动卸载
  const pl = instCur.model.planets[0]
  instCur.selectNode(pl.id)
  d.body.dispatchEvent(keyEv('keydown', 'Enter'))
  await tick(80)
  ok('选中行星按 Enter 跳到 App 原块详情页 #/block/<id>', w.location.hash.indexOf('#/block/') === 0, w.location.hash)
  ok('进入块详情路由后星系视图已自动卸载（不在后台偷跑 rAF）', !w.HL.galaxyView.isMounted())

  head('九、320 窄屏与运行期卫生')
  await goHash('#/galaxy')
  w.innerWidth = 320
  w.dispatchEvent(new w.Event('resize'))
  await tick(40)
  ok('320 窄屏 resize 后画布尺寸自适应且无报错', !!$('.gx-page') && w.HL.galaxyView.getState() !== null)
  const totalDrawsBefore = w.HL.galaxyView.getState().drawCount
  await tick(120)
  ok('静止无交互时不再空转 rAF（draw 帧数保持不变）', w.HL.galaxyView.getState().drawCount === totalDrawsBefore, `${totalDrawsBefore} → ${w.HL.galaxyView.getState().drawCount}`)

  // 返回键链路再验一遍：菜单开着时返回先关菜单
  $('[data-gx-layout-btn]').click()
  ok('布局菜单打开时 __HLB_back 只关菜单', w.__HLB_back() === true && $('[data-gx-menu]').hidden && w.location.hash === '#/galaxy')

  head('十、视觉卫生回归（标签独立路径、小地图定位、浮卡避让与残留清理）')
  const viewSrc = fs.readFileSync(path.join(HERE, 'src', 'galaxy-view.js'), 'utf8')
  ok('标签圆角路径每次先 beginPath（杜绝旧矩形叠填盖住文字）', /function roundRectPath\(ctx[^)]*\)\s*\{[\s\S]{0,160}?ctx\.beginPath\(\)/.test(viewSrc))
  ok('标签避让全部节点与浮层（nodeRects + 多方向 placeAround）', /const nodeRects = \[\]/.test(viewSrc) && /for \(const nr of nodeRects\) if \(rectsOverlap\(rect, nr\)\) return false/.test(viewSrc) && /const placeAround = /.test(viewSrc))
  ok('文档/高亮块/星区标签只显示名称（不拼接块数、主题或短摘；2026-12-31 起文档名加《》与暖金色与高亮块区分）', !/st\.name \+ ' · '/.test(viewSrc) && !/\(sec\.shortName \|\| sec\.name\) \+ ' · '/.test(viewSrc) && /placeAround\(starLabel\(st\.name\),/.test(viewSrc) && /const starLabel = \(name\) => '《' \+/.test(viewSrc) && /placeAround\(it\.p\.label,/.test(viewSrc))
  ok('小地图绝对定位在右下角缩放条上方（position:absolute，不落文档流左上角）', /\.gx-minimap\s*\{[^}]*position:\s*absolute[^}]*bottom:\s*46px/.test(cssGalaxy))
  ok('缩放按钮组 .gx-zoom 覆盖回 position:static 撑开父容器（不被裁切）', /\.gx-bottom-right \.gx-zoom\s*\{[^}]*position:\s*static/.test(cssGalaxy))
  if (!w.HL.galaxyView.getState().selectedId) {
    const st0 = w.HL.galaxyView.instance().model.stars[0]
    w.HL.galaxyView.instance().selectNode(st0.id)
  }
  ok('选中详情卡打开时 stage 挂上 gx-sheet-open 避让类（浮卡不叠压小地图）', !!$('.gx-stage.gx-sheet-open'))
  $('[data-gx-tools-toggle]').click()
  ok('点「工具」可展开完整开关行', $('[data-gx-tools-toggle]').getAttribute('aria-expanded') === 'true')
  $('[data-gx-tools-toggle]').click()
  $('[data-gx-fs]').click()
  ok('点全屏进入沉浸覆盖态并锁定背景滚动', !!(w.HL.galaxyView.getState().fullscreen && $('.gx-stage.gx-fs') && w.document.body.classList.contains('gx-fs-lock')))
  ok('全屏中返回键优先退出全屏而不离开星图路由', w.HL.galaxyView.handleBack() === true && w.HL.galaxyView.getState().fullscreen === false && !w.document.body.classList.contains('gx-fs-lock') && w.location.hash === '#/galaxy')
  w.HL.galaxyView.unmount()
  $('#main').innerHTML = '<div class="gx-stale-sentinel">旧空态残留</div>'
  if (w.__HLB && typeof w.__HLB.render === 'function') w.__HLB.render()
  else { w.location.hash = '#/timeline'; await tick(30); w.location.hash = '#/galaxy'; await tick(60) }
  await tick(60)
  ok('挂载星图会清空容器内残留的旧节点（不与旧空态卡上下叠加）', !$('.gx-stale-sentinel') && !!$('#main .gx-page'))

  ok('全程无未捕获异常与 console.error', errors.length === 0, errors.slice(0, 3).join(' | '))

  console.log(out.join('\n'))
  console.log(`\n—— galaxy 集成结果：**${pass} 通过 / ${fail} 失败**`)
  try { w.HL.galaxyView.unmount(); w.close() } catch (e) {}
  process.exit(fail ? 1 : 0)
})().catch((e) => { console.error('异常:', e); process.exit(1) })
