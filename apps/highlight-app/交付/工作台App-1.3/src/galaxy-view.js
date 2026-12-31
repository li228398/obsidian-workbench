/* 工作台 · 星系星图视图与交互（App 1.2）——Canvas 2D 分层渲染 + 原生 DOM 浮层，按需开启、离开即卸载。 */
(function (root) {
  'use strict'

  const DOC = () => (typeof document !== 'undefined' ? document : null)
  const WIN = () => (typeof window !== 'undefined' ? window : null)
  const BM_KEY = 'hlb:galaxy:bookmarks'
  const PREF_KEY = 'hlb:galaxy:prefs'
  const MAX_BOOKMARKS = 24

  let active = null

  function gm() { return root.HL && root.HL.galaxyModel }
  function icons() { return root.HL && root.HL.icons }

  function iconHtml(key, cls) {
    const ic = icons()
    if (ic && typeof ic.ic === 'function') return ic.ic(key, cls || '')
    return ''
  }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;')
  }

  function hexToRgba(hex, a) {
    const h = String(hex || '').replace('#', '')
    if (h.length !== 6) return 'rgba(242,182,109,' + a + ')'
    const r = parseInt(h.slice(0, 2), 16), g = parseInt(h.slice(2, 4), 16), b = parseInt(h.slice(4, 6), 16)
    return 'rgba(' + r + ',' + g + ',' + b + ',' + a + ')'
  }

  function fmtDate(ms) {
    if (!ms) return '—'
    const d = new Date(ms)
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
  }

  function easeInOut(t) { return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2 }

  function loadBookmarks() {
    try {
      const w = WIN()
      if (!w || !w.localStorage) return []
      const raw = JSON.parse(w.localStorage.getItem(BM_KEY) || '[]')
      return Array.isArray(raw) ? raw.filter((x) => x && x.id && x.cam) : []
    } catch (e) { return [] }
  }

  function saveBookmarks(list) {
    try {
      const w = WIN()
      if (w && w.localStorage) w.localStorage.setItem(BM_KEY, JSON.stringify(list.slice(0, MAX_BOOKMARKS)))
    } catch (e) { /* 存储满时静默降级 */ }
  }

  function loadPrefs() {
    try {
      const w = WIN()
      if (!w || !w.localStorage) return {}
      return JSON.parse(w.localStorage.getItem(PREF_KEY) || '{}') || {}
    } catch (e) { return {} }
  }

  function savePrefs(p) {
    try {
      const w = WIN()
      if (w && w.localStorage) w.localStorage.setItem(PREF_KEY, JSON.stringify(p))
    } catch (e) { /* ignore */ }
  }

  function getContext2d(canvas) {
    try { return canvas && canvas.getContext ? canvas.getContext('2d') : null } catch (e) { return null }
  }

  class GalaxyInstance {
    constructor(container, ctx, M) {
      this.container = container
      this.ctx = ctx || {}
      this.model = M
      this.destroyed = false
      this.listeners = []
      this.timers = new Set()
      this.rafId = 0
      this.needsDraw = true
      this.drawCount = 0

      const prefs = loadPrefs()
      this.state = {
        layout: prefs.layout && gm().LAYOUTS.includes(prefs.layout) ? prefs.layout : 'orbit',
        themeLinks: false, // 常态零连线：主题与标签连线默认都关闭
        tagLinks: false,
        halo: false,
        selectedId: null,
        hoverId: null,
        drilledStarId: null,
        focus: null, // { centerIds: [...], hops, set: Set }
        path: null, // { fromId, toId, ids, hops, stepIndex, neededHint }
        pathTarget: 'from', // 路径面板当前点选填充起点还是终点
        pathPanelOpen: false,
        boxMode: false,
        boxRect: null, // 屏幕坐标框
        boxIds: null, // 框选命中节点 Set（高亮/只看框内共用）
        boxOnly: false, // 只看框内
        boxSummary: null,
        timeOpen: false,
        timePlaying: false,
        timeT: M.time.max || 0,
        activeTagFilter: null,
        query: '',
        sugg: [],
        suggIndex: -1,
        minimapMini: false,
        fullscreen: false,
        toolsCollapsed: true, // 默认只留一行主控条，把视野还给星空；「工具」按钮随时展开完整开关
      }
      if (M.time.max && this.state.timeT === 0) this.state.timeT = M.time.max

      this.cam = { x: M.bounds[this.state.layout].cx, y: M.bounds[this.state.layout].cy, scale: 1 }
      this.camAnim = null
      this.curStarPos = new Map()
      for (const s of M.stars) this.curStarPos.set(s.id, { x: s.pos[this.state.layout].x, y: s.pos[this.state.layout].y })
      this.layoutAnim = null
      this.dragStarCache = null

      this.pointers = new Map()
      this.panMoved = false
      this.downPos = null
      this.pinchDist = 0
      this.longPressTimer = null
      this.menuOpen = false

      // 背景静态层缓存（网格与深空星点，按画布尺寸缓存）
      this.bgCanvas = null
      this.bgCtx = null
      this.sprites = new Map()

      this.buildDOM()
      this.bindEvents()
      this.resize(true)
      this.fitAll(true)
      this.updateSubCount()
      this.syncHud()
      this.draw()
    }

    on(target, ev, fn, opts) {
      if (!target || !target.addEventListener) return
      target.addEventListener(ev, fn, opts)
      this.listeners.push({ target, ev, fn, opts })
    }

    later(fn, ms) {
      const id = setTimeout(() => { this.timers.delete(id); if (!this.destroyed) fn() }, ms)
      this.timers.add(id)
      return id
    }

    buildDOM() {
      const ic = (k, c) => iconHtml(k, c)
      this.root = DOC().createElement('div')
      this.root.className = 'gx-page'
      this.root.setAttribute('data-layout', this.state.layout)
      this.root.innerHTML = `
        <div class="gx-top">
          <div class="gx-title"><h2>星系星图</h2><span class="gx-sub" data-gx-sub></span></div>
          <div class="gx-top-acts">
            <button type="button" class="mini ghost gx-top-btn" data-gx-bm aria-label="视角书签">${ic('star')}<span>书签</span></button>
            <button type="button" class="mini ghost gx-top-btn" data-gx-help aria-label="图例与玩法说明">${ic('info')}<span>说明</span></button>
          </div>
        </div>
        <div class="gx-stage" data-gx-stage tabindex="0" role="application" aria-label="星系星图画布：方向键切换邻居，Enter 打开，Esc 返回上一层">
          <canvas class="gx-canvas" data-gx-canvas tabindex="-1" aria-label="星系星图"></canvas>
          <div class="gx-hud gx-hud-top">
            <div class="gx-row">
              <div class="gx-crumb" data-gx-crumb><span>全部星系</span></div>
              <div class="gx-vsep" aria-hidden="true"></div>
              <div class="gx-search">
                <input type="search" data-gx-search placeholder="找文档 / 行星 / 标签" aria-label="搜索星系星图" autocomplete="off" />
                <div class="gx-sugg" data-gx-sugg hidden></div>
              </div>
              <button type="button" class="gx-btn" data-gx-fit title="回到全景（快捷键 0）">${ic('compass')}<span>全景</span></button>
              <button type="button" class="gx-btn" data-gx-tools-toggle aria-expanded="false" title="展开或收起关联、布局与工具开关">${ic('layers')}<span>工具</span></button>
              <button type="button" class="gx-btn" data-gx-fs aria-pressed="false" title="全屏星图" aria-label="进入全屏星图"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg><span data-gx-fs-label>全屏</span></button>
            </div>
            <div class="gx-row gx-row-tools">
              <button type="button" class="gx-btn ghost-off" data-gx-toggle="themeLinks" data-on="false" aria-pressed="false">${ic('link')}<span>主题关联</span></button>
              <button type="button" class="gx-btn ghost-off" data-gx-toggle="tagLinks" data-on="false" aria-pressed="false">${ic('tag')}<span>标签关联</span></button>
              <button type="button" class="gx-btn ghost-off" data-gx-toggle="halo" data-on="false" aria-pressed="false">${ic('spark')}<span>文档分区</span></button>
              <div class="gx-vsep" aria-hidden="true"></div>
              <button type="button" class="gx-btn" data-gx-layout-btn aria-haspopup="menu" aria-expanded="false">${ic('layers')}<span data-gx-layout-name>${esc(gm().LAYOUT_NAMES[this.state.layout])}</span></button>
            </div>
            <div class="gx-row gx-row-tools">
              <button type="button" class="gx-btn ghost-off" data-gx-mode="path" data-on="false" aria-pressed="false">${ic('target')}<span>路径</span></button>
              <button type="button" class="gx-btn ghost-off" data-gx-mode="box" data-on="false" aria-pressed="false">${ic('grid')}<span>框选</span></button>
              <button type="button" class="gx-btn ghost-off" data-gx-mode="time" data-on="false" aria-pressed="false">${ic('clock')}<span>时间轴</span></button>
            </div>
          </div>

          <div class="gx-minimap" data-gx-minimap>
            <div class="gx-minimap-head"><button type="button" class="gx-btn" data-gx-minimap-mini aria-label="收起或展开小地图">—</button></div>
            <canvas data-gx-minimap-canvas width="120" height="76" aria-label="星图小地图"></canvas>
          </div>

          <div class="gx-bottom-right" data-gx-zoom-box>
            <div class="gx-hud gx-zoom">
              <button type="button" class="gx-btn" data-gx-zoom="in" aria-label="放大">${ic('plus')}</button>
              <button type="button" class="gx-btn" data-gx-zoom="out" aria-label="缩小">${ic('minus')}</button>
              <button type="button" class="gx-btn" data-gx-fs aria-pressed="false" aria-label="进入全屏星图" title="全屏星图"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg></button>
            </div>
          </div>

          <div class="gx-capsule" data-gx-capsule hidden></div>

          <div class="gx-hud gx-detail" data-gx-detail hidden></div>

          <div class="gx-hud gx-timebar" data-gx-timebar hidden>
            <button type="button" class="gx-btn" data-gx-play aria-label="播放或暂停时间轴">${ic('clock')}<span data-gx-play-txt>播放</span></button>
            <input type="range" data-gx-time-range aria-label="时间回放位置" />
            <span class="gx-time-date" data-gx-time-date></span>
            <button type="button" class="gx-btn" data-gx-time-close aria-label="收起时间轴">${ic('close')}</button>
          </div>

          <div class="gx-hud gx-panel-float" data-gx-path-panel hidden></div>
          <div class="gx-hud gx-panel-float" data-gx-box-panel hidden></div>
          <div class="gx-menu" data-gx-menu hidden></div>
          <div class="gx-empty" data-gx-empty hidden></div>
        </div>
      `
      // 挂载前先清掉容器里可能残留的旧视图/空态节点（如未导入数据时的 renderEmpty 空卡）
      this.container.innerHTML = ''
      this.container.appendChild(this.root)
      this.stage = this.root.querySelector('[data-gx-stage]')
      this.canvas = this.root.querySelector('[data-gx-canvas]')
      this.ctx2d = getContext2d(this.canvas)
      this.mmEl = this.root.querySelector('[data-gx-minimap]')
      this.mmCanvas = this.root.querySelector('[data-gx-minimap-canvas]')
      this.mmCtx = getContext2d(this.mmCanvas)
      this.el = (sel) => this.root.querySelector(sel)
    }

    /* ─────────────────────────── 几何 / 相机 / 坐标 ─────────────────────────── */

    metrics() {
      const r = this.stage.getBoundingClientRect ? this.stage.getBoundingClientRect() : { width: 0, height: 0 }
      const w = Math.max(160, this.stage.clientWidth || r.width || (WIN() && WIN().innerWidth) || 360)
      const h = Math.max(240, this.stage.clientHeight || r.height || 480)
      return { w, h }
    }

    resize(first) {
      if (this.destroyed) return
      const { w, h } = this.metrics()
      const dpr = Math.min(2, (WIN() && WIN().devicePixelRatio) || 1)
      const pw = Math.round(w * dpr), ph = Math.round(h * dpr)
      if (this.canvas.width !== pw || this.canvas.height !== ph) {
        this.canvas.width = pw; this.canvas.height = ph
      }
      this.viewW = w; this.viewH = h; this.dpr = dpr
      this.buildBgCache()
      if (!first) this.requestDraw()
    }

    buildBgCache() {
      const d = DOC()
      if (!d) return
      const dpr = this.dpr || 1
      if (!this.bgCanvas || this.bgW !== this.viewW || this.bgH !== this.viewH) {
        this.bgCanvas = d.createElement('canvas')
        this.bgCanvas.width = Math.round(this.viewW * dpr)
        this.bgCanvas.height = Math.round(this.viewH * dpr)
        this.bgW = this.viewW; this.bgH = this.viewH
      }
      const bctx = getContext2d(this.bgCanvas)
      this.bgCtx = bctx
      if (!bctx) return
      bctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      const g = bctx.createRadialGradient(this.viewW * 0.5, this.viewH * 0.36, 20, this.viewW * 0.5, this.viewH * 0.45, Math.max(this.viewW, this.viewH) * 0.85)
      g.addColorStop(0, '#142035'); g.addColorStop(1, '#080d19')
      bctx.fillStyle = g
      bctx.fillRect(0, 0, this.viewW, this.viewH)
      // 固定伪随机深空背景星点（确定性，不随帧闪动）
      let seed = 20261230
      const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296 }
      const nStars = Math.min(280, Math.round((this.viewW * this.viewH) / 3600))
      for (let i = 0; i < nStars; i++) {
        const x = rnd() * this.viewW, y = rnd() * this.viewH
        const r = 0.4 + rnd() * 1.1
        const a = 0.12 + rnd() * 0.38
        bctx.fillStyle = 'rgba(210, 226, 255, ' + a.toFixed(3) + ')'
        bctx.beginPath(); bctx.arc(x, y, r, 0, Math.PI * 2); bctx.fill()
      }
    }

    glowSprite(color) {
      if (this.sprites.has(color)) return this.sprites.get(color)
      const d = DOC()
      const cv = d.createElement('canvas')
      cv.width = 64; cv.height = 64
      const c = getContext2d(cv)
      if (c) {
        const g = c.createRadialGradient(32, 32, 1, 32, 32, 32)
        g.addColorStop(0, hexToRgba(color, 0.5))
        g.addColorStop(0.35, hexToRgba(color, 0.22))
        g.addColorStop(1, hexToRgba(color, 0))
        c.fillStyle = g
        c.fillRect(0, 0, 64, 64)
      }
      this.sprites.set(color, cv)
      return cv
    }

    toScreen(wx, wy) {
      return { x: (wx - this.cam.x) * this.cam.scale + this.viewW / 2, y: (wy - this.cam.y) * this.cam.scale + this.viewH / 2 }
    }

    toWorld(sx, sy) {
      return { x: (sx - this.viewW / 2) / this.cam.scale + this.cam.x, y: (sy - this.viewH / 2) / this.cam.scale + this.cam.y }
    }

    localPoint(e) {
      const r = this.canvas.getBoundingClientRect()
      return { x: e.clientX - (r.left || 0), y: e.clientY - (r.top || 0) }
    }

    fitAll(instant) {
      if (this.state.drilledStarId) {
        const s = this.model.starById.get(this.state.drilledStarId)
        if (s) {
          const p = this.curStarPos.get(s.id) || s.pos[this.state.layout]
          const target = { x: p.x, y: p.y, scale: Math.min(2.2, Math.max(0.8, Math.min(this.viewW, this.viewH) / (s.outerR * 2.7))) }
          if (instant) { this.cam = Object.assign({}, target); this.camAnim = null; this.requestDraw(); return }
          return this.tweenCam(target)
        }
      }
      const b = this.model.bounds[this.state.layout]
      const padX = 36, topPad = this.stageHReserved().top, botPad = 96
      const availW = Math.max(120, this.viewW - padX * 2)
      const availH = Math.max(120, this.viewH - topPad - botPad)
      const bw = Math.max(200, b.maxX - b.minX), bh = Math.max(200, b.maxY - b.minY)
      const scale = Math.max(0.08, Math.min(2.4, Math.min(availW / bw, availH / bh)))
      // 相机中心略微上移，让星系群落在顶部 HUD 之下的视觉中心
      const cyShift = (botPad - topPad) / 2 / scale
      const target = { x: b.cx, y: b.cy + cyShift, scale }
      if (instant) { this.cam = Object.assign({}, target); this.camAnim = null; this.requestDraw() }
      else this.tweenCam(target)
    }

    stageHReserved() {
      // 根据真实顶部 HUD 高度动态预留（收起工具后只占一行约 52px），避免星空主体钻进顶栏底下
      try {
        const hud = this.el('.gx-hud-top')
        const r = hud && hud.getBoundingClientRect ? hud.getBoundingClientRect() : null
        if (r && r.height > 20) return { top: Math.min(180, Math.max(48, Math.round(r.height + 14))), bottom: 64 }
      } catch (e) {}
      return { top: this.state.toolsCollapsed ? 60 : 116, bottom: 64 }
    }

    tweenCam(target) {
      this.camAnim = { from: { x: this.cam.x, y: this.cam.y, scale: this.cam.scale }, to: target, t0: nowMs(), dur: 350 }
      this.requestDraw()
    }

    centerOnNode(id, zoomAlso) {
      const p = this.nodeWorldPos(id)
      if (!p) return
      const targetScale = zoomAlso ? Math.max(this.cam.scale, 1.5) : this.cam.scale
      this.tweenCam({ x: p.x, y: p.y, scale: targetScale })
    }

    zoomBy(factor, sx, sy) {
      const ax = sx == null ? this.viewW / 2 : sx
      const ay = sy == null ? this.viewH / 2 : sy
      const before = this.toWorld(ax, ay)
      const nextScale = Math.max(0.08, Math.min(8, this.cam.scale * factor))
      this.camAnim = null
      this.cam.scale = nextScale
      const after = this.toWorld(ax, ay)
      this.cam.x += before.x - after.x
      this.cam.y += before.y - after.y
      this.requestDraw()
    }

    nodeWorldPos(id) {
      const s = this.model.starById.get(id)
      if (s) return this.curStarPos.get(s.id) || s.pos[this.state.layout]
      const p = this.model.planetById.get(id)
      if (p) {
        const sp = this.curStarPos.get(p.starId)
        if (sp) return { x: sp.x + p.localX, y: sp.y + p.localY }
      }
      return null
    }

    /* ─────────────────────────── 状态与数据更新 ─────────────────────────── */

    updateBlocks(blocks) {
      const M = gm().buildModel(blocks)
      this.model = M
      this.state.drilledStarId = null
      this.state.selectedId = null
      this.state.focus = null
      this.state.path = null
      this.state.boxIds = null
      this.state.boxOnly = false
      this.state.boxSummary = null
      this.curStarPos = new Map()
      for (const s of M.stars) this.curStarPos.set(s.id, { x: s.pos[this.state.layout].x, y: s.pos[this.state.layout].y })
      this.state.timeT = M.time.max || 0
      this.updateSubCount()
      this.renderDetail()
      this.renderPathPanel()
      this.renderBoxPanel()
      this.syncHud()
      this.fitAll(true)
    }

    updateSubCount() {
      const sub = this.el('[data-gx-sub]')
      if (sub) {
        const c = this.model.counts
        sub.textContent = c.stars + ' 个恒星系 · ' + c.planets + ' 颗行星'
      }
      const empty = this.el('[data-gx-empty]')
      if (empty) {
        if (!this.model.counts.stars) {
          empty.hidden = false
          empty.innerHTML = '<b>这片星空还没有星系</b><span>先在数据页导入高亮块镜像，星系就会长出来</span>'
        } else empty.hidden = true
      }
    }

    persistPrefs() { savePrefs({ layout: this.state.layout }) }

    setToggle(key, val) {
      const map = { themeLinks: 'themeLinks', tagLinks: 'tagLinks', halo: 'halo' }
      if (!map[key]) return
      this.state[key] = val == null ? !this.state[key] : !!val
      this.syncHud()
      this.requestDraw()
    }

    setMode(mode, on) {
      if (mode === 'path') {
        const next = on == null ? !this.state.pathPanelOpen : !!on
        this.state.pathPanelOpen = next
        if (next) { this.closeBoxLayers(false); this.state.boxMode = false }
        else this.state.path = null // 收起路径面板即结束路径模式，不留残留高亮路径干扰后续返回层级
        this.renderPathPanel()
        this.syncHud()
        this.requestDraw()
      } else if (mode === 'box') {
        const next = on == null ? !this.state.boxMode : !!on
        this.state.boxMode = next
        if (next) { this.state.pathPanelOpen = false; this.clearPath(false); this.renderPathPanel() }
        this.canvas.classList.toggle('is-box', next)
        this.renderBoxPanel()
        this.syncHud()
        this.requestDraw()
      } else if (mode === 'time') {
        const next = on == null ? !this.state.timeOpen : !!on
        this.state.timeOpen = next
        if (!next) { this.state.timePlaying = false; this.state.timeT = this.model.time.max || 0 }
        this.syncTimebar()
        this.syncHud()
        this.requestDraw()
      }
    }

    clearPath(sync) {
      this.state.path = null
      if (sync !== false) { this.renderPathPanel(); this.syncHud(); this.requestDraw() }
    }

    closeBoxLayers(clearMode) {
      this.state.boxRect = null
      this.state.boxIds = null
      this.state.boxOnly = false
      this.state.boxSummary = null
      if (clearMode) this.state.boxMode = false
      this.renderBoxPanel()
      this.syncHud()
      this.requestDraw()
    }

    setLayout(layout) {
      if (!gm().LAYOUTS.includes(layout) || layout === this.state.layout) { this.closeMenu(); return }
      // 起点取当前插值位置，终点取新布局坐标，350ms 平滑过渡
      const fromPos = new Map()
      for (const s of this.model.stars) {
        const p = this.curStarPos.get(s.id) || s.pos[this.state.layout]
        fromPos.set(s.id, { x: p.x, y: p.y })
      }
      this.layoutAnim = { from: fromPos, layout, t0: nowMs(), dur: 350 }
      this.state.layout = layout
      this.root.setAttribute('data-layout', layout)
      this.persistPrefs()
      this.closeMenu()
      this.syncHud()
      if (!this.state.drilledStarId) this.fitAll(false)
      this.requestDraw()
    }

    /* ─────────────────────────── 钻取 / 选中 / 聚焦 / 路径 ─────────────────────────── */

    drill(starId) {
      const s = this.model.starById.get(starId)
      if (!s) return false
      this.preDrillCam = { x: this.cam.x, y: this.cam.y, scale: this.cam.scale }
      this.state.drilledStarId = starId
      this.state.selectedId = starId
      this.state.focus = null
      this.state.path = null
      this.closeMenu()
      this.hideSugg()
      this.renderDetail()
      this.renderPathPanel()
      this.syncHud()
      this.fitAll(false)
      return true
    }

    unDrill() {
      if (!this.state.drilledStarId) return false
      this.state.drilledStarId = null
      this.state.selectedId = null
      this.renderDetail()
      if (this.preDrillCam) this.tweenCam(this.preDrillCam)
      else this.fitAll(false)
      this.syncHud()
      this.requestDraw()
      return true
    }

    selectNode(id, opts) {
      opts = opts || {}
      if (id && !this.model.starById.has(id) && !this.model.planetById.has(id)) return false
      this.state.selectedId = id || null
      this.renderDetail()
      this.syncHud()
      this.requestDraw()
      if (id && opts.center) this.centerOnNode(id, opts.zoom)
      return true
    }

    openSelectedBlock(id) {
      const pid = id || this.state.selectedId
      const p = pid && this.model.planetById.get(pid)
      const s = pid && this.model.starById.get(pid)
      if (p) {
        if (this.ctx.openBlock) this.ctx.openBlock(p.blockId)
        else if (this.ctx.toast) this.ctx.toast('当前环境不支持跳转原块')
      } else if (s) {
        this.drill(s.id)
      }
    }

    focusNode(centerIds, hops) {
      const ids = (Array.isArray(centerIds) ? centerIds : [centerIds]).filter(Boolean)
      if (!ids.length) return
      const set = gm().focusSet(this.model, ids, hops, { showTheme: this.state.themeLinks, showTags: this.state.tagLinks })
      this.state.focus = { centerIds: ids, hops: Math.max(1, Math.min(3, hops || 1)), set }
      // 如果聚焦中心在其它星系且当前钻取中，自动退出钻取以便看全子图
      if (this.state.drilledStarId && !ids.includes(this.state.drilledStarId)) this.state.drilledStarId = null
      this.renderDetail()
      this.syncHud()
      this.requestDraw()
    }

    clearFocus() {
      if (!this.state.focus) return false
      this.state.focus = null
      this.renderDetail()
      this.syncHud()
      this.requestDraw()
      return true
    }

    setPathEnd(which, nodeId) {
      if (!nodeId) return
      let path = this.state.path || { fromId: null, toId: null, ids: null, hops: 0, stepIndex: 0 }
      if (which === 'from') { path.fromId = nodeId; if (path.toId === nodeId) path.toId = null; this.state.pathTarget = 'to' }
      else { path.toId = nodeId; if (path.fromId === nodeId) path.fromId = null; this.state.pathTarget = 'from' }
      path.ids = null; path.stepIndex = 0
      if (path.fromId && path.toId) {
        let res = gm().shortestPath(this.model, path.fromId, path.toId, { showTheme: this.state.themeLinks, showTags: this.state.tagLinks })
        if (!res) {
          // 当前连线开关下未连通时，在完整图谱上找最短路径，并自动打开需要的连线开关让弧线可见
          const full = gm().shortestPath(this.model, path.fromId, path.toId, { showTheme: true, showTags: true })
          if (full) {
            path.autoOpened = []
            if (!this.state.themeLinks && full.kinds.includes('theme')) { this.state.themeLinks = true; path.autoOpened.push('主题连线') }
            if (!this.state.tagLinks && full.kinds.includes('tag')) { this.state.tagLinks = true; path.autoOpened.push('标签连线') }
            res = gm().shortestPath(this.model, path.fromId, path.toId, { showTheme: this.state.themeLinks, showTags: this.state.tagLinks }) || full
          }
        }
        if (res) {
          path.ids = res.ids; path.hops = res.hops
          // 确保路径节点不被钻取视图藏住：退出钻取看全路径
          if (this.state.drilledStarId && !path.ids.every((id) => id === this.state.drilledStarId || (this.model.planetById.get(id) && this.model.planetById.get(id).starId === this.state.drilledStarId))) {
            this.state.drilledStarId = null
          }
          this.centerOnNode(path.ids[0], false)
        }
      }
      this.state.path = path
      this.state.pathPanelOpen = true
      this.renderPathPanel()
      this.renderDetail()
      this.syncHud()
      this.requestDraw()
    }

    setPathFromTap(nodeId) {
      if (!this.state.pathPanelOpen) return
      const p = this.state.path || { fromId: null, toId: null }
      const which = p.fromId && (this.state.pathTarget === 'to' || p.toId) ? 'to' : 'from'
      this.setPathEnd(which, nodeId)
    }

    pathStep(delta) {
      const p = this.state.path
      if (!p || !p.ids || !p.ids.length) return
      const n = p.ids.length
      p.stepIndex = ((p.stepIndex + delta) % n + n) % n
      this.selectNode(p.ids[p.stepIndex], { center: true, zoom: true })
      this.renderPathPanel()
    }

    /* ─────────────────────────── 渲染：DOM 浮层同步 ─────────────────────────── */

    syncHud() {
      const s = this.state
      const setBtn = (sel, on) => {
        const b = this.el(sel)
        if (!b) return
        b.setAttribute('data-on', on ? 'true' : 'false')
        b.setAttribute('aria-pressed', on ? 'true' : 'false')
        b.classList.toggle('ghost-off', !on)
      }
      setBtn('[data-gx-toggle="themeLinks"]', s.themeLinks)
      setBtn('[data-gx-toggle="tagLinks"]', s.tagLinks)
      setBtn('[data-gx-toggle="halo"]', s.halo)
      setBtn('[data-gx-mode="path"]', s.pathPanelOpen)
      setBtn('[data-gx-mode="box"]', s.boxMode)
      setBtn('[data-gx-mode="time"]', s.timeOpen)
      const topHud = this.el('.gx-hud-top')
      if (topHud) topHud.setAttribute('data-tools-collapsed', s.toolsCollapsed ? 'true' : 'false')
      const ttBtn = this.el('[data-gx-tools-toggle]')
      if (ttBtn) {
        ttBtn.setAttribute('aria-expanded', s.toolsCollapsed ? 'false' : 'true')
        ttBtn.classList.toggle('ghost-off', !!s.toolsCollapsed)
      }
      this.root.querySelectorAll('[data-gx-fs]').forEach((b) => {
        b.setAttribute('aria-pressed', s.fullscreen ? 'true' : 'false')
        b.setAttribute('aria-label', s.fullscreen ? '退出全屏星图' : '进入全屏星图')
        const sp = b.querySelector('[data-gx-fs-label]')
        if (sp) sp.textContent = s.fullscreen ? '退出' : '全屏'
      })
      this.canvas.classList.toggle('is-box', s.boxMode)
      this.stage.classList.toggle('gx-time-open', s.timeOpen)
      const lname = this.el('[data-gx-layout-name]')
      if (lname) lname.textContent = gm().LAYOUT_NAMES[s.layout]

      // 面包屑（钻取时显示返回按钮）
      const crumb = this.el('[data-gx-crumb]')
      if (crumb) {
        const st = s.drilledStarId && this.model.starById.get(s.drilledStarId)
        crumb.classList.toggle('has-back', !!st)
        crumb.innerHTML = st
          ? '<button type="button" data-gx-undrill>全部星系</button><span>/</span><span>' + esc(gm().shortText(st.name, 14)) + '</span>'
          : '<span>全部星系</span>'
        const back = crumb.querySelector('[data-gx-undrill]')
        if (back) back.onclick = () => this.unDrill()
      }

      // 顶部胶囊（聚焦提示 / 标签筛选提示）
      const cap = this.el('[data-gx-capsule]')
      if (cap) {
        if (s.focus) {
          cap.hidden = false
          cap.innerHTML = '<span>聚焦 · ' + s.focus.hops + ' 跳 · ' + s.focus.set.size + ' 节点</span><button type="button" class="gx-btn" data-gx-cap-clear>退出</button>'
          cap.querySelector('[data-gx-cap-clear]').onclick = () => this.clearFocus()
        } else if (s.activeTagFilter) {
          cap.hidden = false
          cap.innerHTML = '<span>标签：#' + esc(s.activeTagFilter) + '</span><button type="button" class="gx-btn" data-gx-cap-clear>清除</button>'
          cap.querySelector('[data-gx-cap-clear]').onclick = () => { s.activeTagFilter = null; this.syncHud(); this.requestDraw() }
        } else cap.hidden = true
      }
      this.syncMinimapSize()
    }

    nodeTitle(id) {
      const s = this.model.starById.get(id)
      if (s) return s.name
      const p = this.model.planetById.get(id)
      return p ? p.label : ''
    }

    renderDetail() {
      const box = this.el('[data-gx-detail]')
      if (!box) return
      const id = this.state.selectedId
      if (!id) { box.hidden = true; box.innerHTML = ''; this.syncOverlayClasses(); return }
      const s = this.model.starById.get(id)
      const p = !s && this.model.planetById.get(id)
      if (!s && !p) { box.hidden = true; return }
      box.hidden = false
      const ic = (k) => iconHtml(k)
      if (s) {
        const sec = this.model.sectors.find((x) => x.key === s.sectorKey)
        const themeDist = (s.themes || []).slice(0, 3).map((t) => t.name + ' ' + t.count).join(' · ')
        box.innerHTML = `
          <div class="gx-detail-h"><h3 class="gx-detail-title">${esc(s.name)}</h3><button type="button" class="gx-btn" data-gx-close aria-label="关闭详情">${ic('close')}</button></div>
          <div class="gx-detail-meta">${s.count} 颗行星（高亮块） · 文档夹：${esc(sec ? sec.name : (s.folder || '根目录'))}${themeDist ? ' · 主题：' + esc(themeDist) + ((s.themes && s.themes.length > 3) ? ' 等' : '') : ''}</div>
          <div class="gx-acts">
            <button type="button" class="gx-btn" data-gx-drill="1">${ic('compass')}<span>进入星系</span></button>
            <button type="button" class="gx-btn" data-gx-open-doc>${ic('doc')}<span>文档全文</span></button>
            <button type="button" class="gx-btn" data-gx-obsidian>${ic('bolt')}<span>Obsidian</span></button>
            <button type="button" class="gx-btn" data-gx-pfrom>设起点</button>
            <button type="button" class="gx-btn" data-gx-pto>设终点</button>
          </div>
          <div class="gx-seg" aria-label="聚焦跳数">
            <button type="button" class="gx-btn" data-gx-focus="1">1跳聚焦</button>
            <button type="button" class="gx-btn" data-gx-focus="2">2跳聚焦</button>
            <button type="button" class="gx-btn" data-gx-focus="3">3跳聚焦</button>
          </div>
        `
        box.querySelector('[data-gx-drill]').onclick = () => this.drill(s.id)
        box.querySelector('[data-gx-open-doc]').onclick = () => { if (this.ctx.openDocFile) this.ctx.openDocFile(s.filePath) }
        box.querySelector('[data-gx-obsidian]').onclick = () => { if (this.ctx.openInObsidian) this.ctx.openInObsidian(s.filePath, null) }
      } else {
        const parentStar = this.model.starById.get(p.starId)
        box.innerHTML = `
          <div class="gx-detail-h"><h3 class="gx-detail-title">${esc(p.label)}</h3><button type="button" class="gx-btn" data-gx-close aria-label="关闭详情">${ic('close')}</button></div>
          <div class="gx-detail-meta">${parentStar ? '所属文档《' + esc(parentStar.name) + '》' : ''}${p.theme ? ' · 主题：' + esc(p.theme) : ''}${p.createdAt ? ' · ' + esc(fmtDate(p.createdAt)) : ''}</div>
          <div class="gx-detail-body">${esc(p.snippet)}</div>
          ${p.tags.length ? '<div class="gx-chips">' + p.tags.slice(0, 8).map((t) => '<button type="button" class="gx-chip" data-gx-tag="' + esc(t) + '" data-on="' + (this.state.activeTagFilter === t) + '">#' + esc(t) + '</button>').join('') + '</div>' : ''}
          <div class="gx-acts">
            <button type="button" class="gx-btn" data-gx-open-block>${ic('block')}<span>原块详情</span></button>
            <button type="button" class="gx-btn" data-gx-open-doc>${ic('doc')}<span>文档全文</span></button>
            <button type="button" class="gx-btn" data-gx-obsidian>${ic('bolt')}<span>Obsidian</span></button>
            <button type="button" class="gx-btn" data-gx-copy>${ic('copy')}<span>复制</span></button>
            <button type="button" class="gx-btn" data-gx-pfrom>设起点</button>
            <button type="button" class="gx-btn" data-gx-pto>设终点</button>
          </div>
          <div class="gx-seg" aria-label="聚焦跳数">
            <button type="button" class="gx-btn" data-gx-focus="1">1跳聚焦</button>
            <button type="button" class="gx-btn" data-gx-focus="2">2跳聚焦</button>
            <button type="button" class="gx-btn" data-gx-focus="3">3跳聚焦</button>
          </div>
        `
        box.querySelector('[data-gx-open-block]').onclick = () => this.openSelectedBlock(p.id)
        box.querySelector('[data-gx-open-doc]').onclick = () => { if (this.ctx.openDocFile) this.ctx.openDocFile(p.filePath) }
        box.querySelector('[data-gx-copy]').onclick = () => { if (this.ctx.copyBlock) this.ctx.copyBlock(p.blockId, p.content) }
        box.querySelector('[data-gx-obsidian]').onclick = () => { if (this.ctx.openInObsidian) this.ctx.openInObsidian(p.filePath, p.lineNumber) }
        box.querySelectorAll('[data-gx-tag]').forEach((b) => {
          b.onclick = () => {
            const t = b.getAttribute('data-gx-tag')
            this.state.activeTagFilter = this.state.activeTagFilter === t ? null : t
            this.renderDetail()
            this.syncHud()
            this.requestDraw()
          }
        })
      }
      box.querySelector('[data-gx-close]').onclick = () => this.selectNode(null)
      box.querySelectorAll('[data-gx-pfrom]').forEach((b) => { b.onclick = () => this.setPathEnd('from', id) })
      box.querySelectorAll('[data-gx-pto]').forEach((b) => { b.onclick = () => this.setPathEnd('to', id) })
      box.querySelectorAll('[data-gx-focus]').forEach((b) => { b.onclick = () => this.focusNode([id], Number(b.getAttribute('data-gx-focus'))) })
      this.syncOverlayClasses()
    }

    renderPathPanel() {
      const box = this.el('[data-gx-path-panel]')
      if (!box) return
      box.hidden = !this.state.pathPanelOpen
      if (!this.state.pathPanelOpen) return
      const p = this.state.path || { fromId: null, toId: null }
      const chip = (id) => '<button type="button" class="gx-chip" data-gx-pnode="' + esc(id) + '">' + esc(this.nodeTitle(id) || id) + '</button>'
      let body = ''
      if (p.ids && p.ids.length) {
        body += `<div class="gx-detail-meta">最短路径 · 共 ${p.hops} 跳${p.autoOpened && p.autoOpened.length ? '（已自动打开' + esc(p.autoOpened.join('、')) + '）' : ''} · 下方点节点逐跳查看</div>`
        body += '<div class="gx-path-list">' + p.ids.map((id, i) => (i ? '<span class="gx-path-arrow">→</span>' : '') + '<button type="button" class="gx-chip" data-on="' + (p.stepIndex === i) + '" data-gx-pstep="' + i + '">' + (i + 1) + '. ' + esc(gm().shortText(this.nodeTitle(id), 12)) + '</button>').join('') + '</div>'
      } else if (p.fromId || p.toId) {
        body += '<div class="gx-detail-meta">点选画布上的恒星或行星补全另一端；也可以点「设起点 / 设终点」。</div>'
      } else {
        body += '<div class="gx-detail-meta">直接点选画布上的起点，再点终点；会沿知识关系找最短跳数。</div>'
      }
      box.innerHTML = `
        <div class="gx-panel-h"><span>路径规划</span><button type="button" class="gx-btn" data-gx-path-close aria-label="关闭路径">${iconHtml('close')}</button></div>
        <div class="gx-field-row">
          <button type="button" class="gx-field ${this.state.pathTarget === 'from' ? 'is-target' : ''}" data-gx-pick="from">起点：${p.fromId ? esc(this.nodeTitle(p.fromId)) : '点选'}</button>
          <button type="button" class="gx-field ${this.state.pathTarget === 'to' ? 'is-target' : ''}" data-gx-pick="to">终点：${p.toId ? esc(this.nodeTitle(p.toId)) : '点选'}</button>
        </div>
        ${body}
        <div class="gx-acts">
          <button type="button" class="gx-btn" data-gx-pstep-btn="-1">上一跳</button>
          <button type="button" class="gx-btn" data-gx-pstep-btn="1">下一跳</button>
          <button type="button" class="gx-btn" data-gx-p-clear>清空</button>
        </div>
      `
      box.querySelector('[data-gx-path-close]').onclick = () => this.setMode('path', false)
      box.querySelectorAll('[data-gx-pick]').forEach((b) => { b.onclick = () => { this.state.pathTarget = b.getAttribute('data-gx-pick'); this.renderPathPanel() } })
      box.querySelectorAll('[data-gx-pnode]').forEach((b) => { b.onclick = () => this.selectNode(b.getAttribute('data-gx-pnode'), { center: true, zoom: true }) })
      box.querySelectorAll('[data-gx-pstep]').forEach((b) => { b.onclick = () => { const i = Number(b.getAttribute('data-gx-pstep')); const pp = this.state.path; if (pp) { pp.stepIndex = i; this.selectNode(pp.ids[i], { center: true, zoom: true }); this.renderPathPanel() } } })
      box.querySelectorAll('[data-gx-pstep-btn]').forEach((b) => { b.onclick = () => this.pathStep(Number(b.getAttribute('data-gx-pstep-btn'))) })
      box.querySelector('[data-gx-p-clear]').onclick = () => { this.state.path = { fromId: null, toId: null, ids: null, hops: 0, stepIndex: 0 }; this.renderPathPanel(); this.requestDraw() }
      this.syncOverlayClasses()
    }

    renderBoxPanel() {
      const box = this.el('[data-gx-box-panel]')
      if (!box) return
      const sum = this.state.boxSummary
      box.hidden = !sum
      if (!sum) { box.innerHTML = ''; this.syncOverlayClasses(); return }
      box.innerHTML = `
        <div class="gx-panel-h"><span>框选结果</span><button type="button" class="gx-btn" data-gx-box-close aria-label="退出框选">${iconHtml('close')}</button></div>
        <div class="gx-detail-meta">框中 ${sum.starCount} 个恒星系 · ${sum.planetCount} 颗行星${this.state.boxOnly ? ' · 正在只看框内' : ''}</div>
        ${sum.topTags.length ? '<div class="gx-chips">' + sum.topTags.map((t) => '<span class="gx-chip">#' + esc(t.tag) + ' ×' + t.count + '</span>').join('') + '</div>' : ''}
        <div class="gx-acts">
          <button type="button" class="gx-btn ${this.state.boxOnly ? 'is-on' : ''}" data-gx-box-only>${this.state.boxOnly ? '取消只看框内' : '只看框内'}</button>
          <button type="button" class="gx-btn" data-gx-box-copy>${iconHtml('copy')}<span>复制清单</span></button>
          <button type="button" class="gx-btn" data-gx-box-exit>退出框选</button>
        </div>
      `
      box.querySelector('[data-gx-box-close]').onclick = () => this.closeBoxLayers(true)
      box.querySelector('[data-gx-box-exit]').onclick = () => this.closeBoxLayers(true)
      box.querySelector('[data-gx-box-only]').onclick = () => { this.state.boxOnly = !this.state.boxOnly; this.renderBoxPanel(); this.requestDraw() }
      box.querySelector('[data-gx-box-copy]').onclick = () => {
        const lines = []
        for (const id of (this.state.boxIds || [])) {
          const p = this.model.planetById.get(id)
          if (p) lines.push('- ' + p.content.replace(/\s+/g, ' ').trim() + '（《' + p.filePath.replace(/\.md$/i, '') + '》）')
        }
        if (this.ctx.copyText) this.ctx.copyText(lines.join('\n') || '（未框中行星）')
      }
      this.syncOverlayClasses()
    }

    syncOverlayClasses() {
      const anyFloat = this.state.timeOpen
      this.stage.classList.toggle('gx-time-open', !!anyFloat)
      // 底部浮卡（详情 / 路径 / 框选结果）打开时暂隐小地图与缩放框，杜绝上下叠盖
      const sheetOpen = !!(this.state.selectedId || this.state.pathPanelOpen || (this.state.boxIds && this.state.boxIds.size))
      this.stage.classList.toggle('gx-sheet-open', sheetOpen)
    }

    syncTimebar() {
      const bar = this.el('[data-gx-timebar]')
      if (!bar) return
      bar.hidden = !this.state.timeOpen
      if (!this.state.timeOpen) return
      const range = bar.querySelector('[data-gx-time-range]')
      const min = this.model.time.min || 0, max = this.model.time.max || 0
      range.min = String(min); range.max = String(Math.max(min, max))
      if (document.activeElement !== range) range.value = String(Math.round(this.state.timeT))
      const dt = bar.querySelector('[data-gx-time-date]')
      if (dt) dt.textContent = this.model.time.min && this.state.timeT < max ? fmtDate(this.state.timeT) : fmtDate(max)
      const ptxt = bar.querySelector('[data-gx-play-txt]')
      if (ptxt) ptxt.textContent = this.state.timePlaying ? '暂停' : '播放'
      this.syncOverlayClasses()
    }

    syncMinimapSize() {
      const mm = this.mmEl
      if (!mm) return
      mm.classList.toggle('is-mini', this.state.minimapMini)
      const btn = mm.querySelector('[data-gx-minimap-mini]')
      if (btn) btn.textContent = this.state.minimapMini ? '地图' : '—'
      const zbox = this.el('[data-gx-zoom-box]')
      if (zbox) zbox.style.bottom = this.state.timeOpen && !this.state.pathPanelOpen && !this.state.boxSummary ? '62px' : ''
    }

    /* ─────────────────────────── 菜单 / 搜索 / 抽屉 ─────────────────────────── */

    closeMenu() {
      const m = this.el('[data-gx-menu]')
      if (m) { m.hidden = true; m.innerHTML = '' }
      this.menuOpen = false
      const lb = this.el('[data-gx-layout-btn]')
      if (lb) lb.setAttribute('aria-expanded', 'false')
    }

    showContextMenu(sx, sy, nodeId) {
      const m = this.el('[data-gx-menu]')
      if (!m) return
      const items = []
      const mk = (label, fn, icKey) => items.push({ label, fn, icKey })
      if (nodeId) {
        const s = this.model.starById.get(nodeId), p = !s && this.model.planetById.get(nodeId)
        const filePath = s ? s.filePath : p.filePath
        const line = p ? p.lineNumber : null
        mk('聚焦此处（1跳）', () => this.focusNode([nodeId], 1), 'target')
        mk('设为路径起点', () => this.setPathEnd('from', nodeId), 'compass')
        mk('设为路径终点', () => this.setPathEnd('to', nodeId), 'compass')
        if (s) mk('进入这个星系', () => this.drill(s.id), 'spark')
        if (p) mk('打开原块详情', () => this.openSelectedBlock(nodeId), 'block')
        mk('文档全文', () => { if (this.ctx.openDocFile) this.ctx.openDocFile(filePath) }, 'doc')
        mk('在 Obsidian 打开', () => { if (this.ctx.openInObsidian) this.ctx.openInObsidian(filePath, line) }, 'bolt')
        if (p) mk('复制高亮文本', () => { if (this.ctx.copyBlock) this.ctx.copyBlock(p.blockId, p.content) }, 'copy')
      } else {
        mk('回到全景', () => this.fitAll(false), 'compass')
        mk('保存当前视角为书签', () => this.openBookmarkDrawer(true), 'star')
        mk('管理视角书签', () => this.openBookmarkDrawer(false), 'list')
      }
      m.innerHTML = items.map((it, i) => '<button type="button" class="gx-btn" data-menu-i="' + i + '">' + iconHtml(it.icKey || 'dot') + '<span>' + esc(it.label) + '</span></button>').join('')
      m.hidden = false
      const mw = 184, mh = items.length * 34 + 8
      m.style.left = Math.max(8, Math.min(this.viewW - mw - 8, sx)) + 'px'
      m.style.top = Math.max(8, Math.min(this.viewH - mh - 8, sy)) + 'px'
      m.querySelectorAll('[data-menu-i]').forEach((b) => {
        b.onclick = () => { const it = items[Number(b.getAttribute('data-menu-i'))]; this.closeMenu(); if (it) it.fn() }
      })
      this.menuOpen = true
    }

    openLayoutMenu() {
      const m = this.el('[data-gx-menu]')
      const lb = this.el('[data-gx-layout-btn]')
      if (!m || !lb) return
      const isOpen = this.menuOpen && m.getAttribute('data-kind') === 'layout'
      this.closeMenu()
      if (isOpen) return
      const items = gm().LAYOUTS.map((k) => ({ k, label: gm().LAYOUT_NAMES[k] }))
      m.setAttribute('data-kind', 'layout')
      m.innerHTML = items.map((it) => '<button type="button" class="gx-btn" data-layout-opt="' + it.k + '" data-on="' + (it.k === this.state.layout) + '">' + iconHtml('layers') + '<span>' + esc(it.label) + '</span></button>').join('')
      m.hidden = false
      const r = lb.getBoundingClientRect(), sr = this.stage.getBoundingClientRect()
      const lx = Math.max(8, Math.min(this.viewW - 190, (r.left || 0) - (sr.left || 0)))
      const ly = Math.max(8, (r.bottom || 0) - (sr.top || 0) + 4)
      m.style.left = lx + 'px'; m.style.top = ly + 'px'
      lb.setAttribute('aria-expanded', 'true')
      m.querySelectorAll('[data-layout-opt]').forEach((b) => { b.onclick = () => this.setLayout(b.getAttribute('data-layout-opt')) })
      this.menuOpen = true
    }

    runSearch(q, fromEnter) {
      const query = String(q || '').trim().toLowerCase()
      this.state.query = q || ''
      const matches = []
      if (query) {
        for (const s of this.model.stars) {
          const hitTheme = s.theme.toLowerCase().includes(query) || (s.themes || []).some((t) => t.name.toLowerCase().includes(query))
          if (s.name.toLowerCase().includes(query) || (s.folder || '').toLowerCase().includes(query) || hitTheme) {
            matches.push({ id: s.id, title: s.name, sub: '文档 · ' + (s.folder || '根目录') + ' · ' + s.count + ' 块', isStar: true })
          }
        }
        for (const p of this.model.planets) {
          if (matches.length >= 80) break
          const hitTag = p.tags.some((t) => t.toLowerCase().includes(query))
          if (hitTag || p.content.toLowerCase().includes(query) || p.label.toLowerCase().includes(query) || (p.theme || '').toLowerCase().includes(query)) {
            const st = this.model.starById.get(p.starId)
            matches.push({ id: p.id, title: p.label || (st ? st.name : ''), sub: (st ? '《' + st.name + '》' : '') + (p.theme ? ' · 主题 ' + p.theme : '') + (hitTag ? ' · 标签命中' : ''), isStar: false })
          }
        }
      }
      this.state.sugg = matches.slice(0, 6)
      this.state.suggIndex = matches.length ? 0 : -1
      this.renderSugg()
      if (fromEnter && matches.length) this.pickSuggestion(matches[0].id)
      this.requestDraw()
    }

    renderSugg() {
      const el = this.el('[data-gx-sugg]')
      if (!el) return
      const q = this.state.query.trim()
      if (!q || !this.state.sugg.length) { el.hidden = true; el.innerHTML = ''; return }
      el.hidden = false
      el.innerHTML = this.state.sugg.map((m, i) => '<button type="button" data-sugg-id="' + esc(m.id) + '" class="' + (i === this.state.suggIndex ? 'is-active' : '') + '"><span>' + esc(m.title) + '</span><small>' + esc(m.sub) + '</small></button>').join('')
      el.querySelectorAll('[data-sugg-id]').forEach((b) => {
        b.onclick = () => this.pickSuggestion(b.getAttribute('data-sugg-id'))
      })
    }

    hideSugg() {
      this.state.sugg = []
      this.state.suggIndex = -1
      const el = this.el('[data-gx-sugg]')
      if (el) { el.hidden = true; el.innerHTML = '' }
    }

    pickSuggestion(id) {
      this.hideSugg()
      const p = this.model.planetById.get(id)
      if (p && this.state.drilledStarId && this.state.drilledStarId !== p.starId) this.state.drilledStarId = null
      this.selectNode(id, { center: true, zoom: true })
    }

    helpHtml() {
      const sec = (title, text) => `<div class="gx-help-sec"><b>${esc(title)}</b><p>${esc(text)}</p></div>`
      return `<div class="gx-help-grid">
        ${sec('文档优先的星图', '恒星＝一篇文档（光球 13–20），行星＝这篇文档里的高亮块（3.8–6.5，约 3:1 半径差）；行星环绕所属恒星，默认就能一眼看出「块属于哪篇文档」。≤6 块单圈轨道，7–10 块双圈，10 块以上三圈；行星按文档顺序顺时针落位。同文件夹的文档聚成一个「文档星区」，根目录文档归「根目录」排最后。')}
        ${sec('主题与标签是次要信息', '同一篇文档可以同时有多个主题：主题只作行星/详情里的次要标记，不再决定星区；详情卡会显示该文档的主题分布（如「宇宙 12 · 认知 3」）。「主题关联」和「标签关联」是默认关闭的次级连线：主题关联按共享主题连接不同文档恒星，标签关联用冷青虚线连接共享标签的行星（自动过滤「笔记/高亮/摘录」等通用标签）。选中或悬停时只强亮直接邻居，其余降透明度；单节点跨系连线最多 12、全图最多 800 条防蜘蛛网。')}
        ${sec('11 项交互怎么呼出', '① 右下小地图：点/拖瞬移，「—」收起；② 钻取：双击恒星或详情卡「进入星系」，面包屑返回；③ 文档分区包络：顶栏「文档分区」开关打开星域色晕；④ 聚焦子图：详情卡 1–3 跳，非相关节点降到 15% 透明；⑤ 路径规划：「路径」按钮或直接点详情卡设起点/终点，BFS 找最短跳数并支持逐跳定位；⑥ 框选：点「框选」拖框（或按住 Shift 拖框），看 Top5 标签、只看框内、复制清单；⑦ 时间轴：底部滑块与播放按创建时间点亮星系；⑧ 布局切换：同心轨道 / 自由星座 / 星区矩阵，350ms 过渡；⑨ 视角书签：顶部「书签」保存视角+筛选+开关+布局；⑩ 语义缩放：远看文档星区名、中距看《文档名》、近距看高亮块名称——文档名统一带《》且用暖金色加粗，高亮块是冷白小字，一眼分得清；标签自动避开节点、工具栏、小地图与详情卡，不叠字不遮挡；⑪ 键盘与菜单：点选节点后方向键切邻居、Enter 打开原块、Esc 逐层退出；右键或长按弹出快捷菜单。')}
        ${sec('分层返回顺序', '关闭菜单/下拉 → 清框选 → 退路径 → 退聚焦 → 收起时间轴 → 关详情卡 → 退出星系钻取 → 离开星系星图页。手机实体返回键与 Esc 同一顺序，不会直接退出 App。')}
      </div>`
    }

    openHelp() {
      if (this.ctx.openInfo) this.ctx.openInfo('星系星图 · 图例与玩法', this.helpHtml())
    }

    openBookmarkDrawer(focusInput) {
      if (!this.ctx.openInfo) return
      const list = loadBookmarks()
      const layoutName = gm().LAYOUT_NAMES[this.state.layout]
      const html = `
        <div class="rt-day-detail">
          <div class="gx-bm-item" style="align-items:flex-end">
            <div class="gx-bm-item-main" style="flex:1">
              <small>保存当前视角（相机、开关、搜索、布局一起存）</small>
              <input type="text" data-gx-bm-name class="input" style="width:100%;margin-top:4px" value="视角 ${list.length + 1}" aria-label="书签名称" maxlength="24" />
            </div>
            <button type="button" class="gx-top-btn mini" data-gx-bm-save>保存</button>
          </div>
          <div data-gx-bm-list style="margin-top:8px">
            ${list.length ? list.map((b) => `
              <div class="gx-bm-item">
                <div class="gx-bm-item-main"><b>${esc(b.name)}</b><small>${esc(gm().LAYOUT_NAMES[b.layout] || '')} · 缩放 ${Number(b.cam.scale).toFixed(2)}x${b.query ? ' · 筛选「' + esc(b.query) + '」' : ''}</small></div>
                <div class="gx-acts" style="margin:0">
                  <button type="button" class="mini ghost" data-gx-bm-apply="${esc(b.id)}">应用</button>
                  <button type="button" class="mini ghost" data-gx-bm-del="${esc(b.id)}" aria-label="删除书签">×</button>
                </div>
              </div>`).join('') : '<p class="rt-note">还没有保存过书签。调好角度、开关或搜索后点上方「保存」。</p>'}
          </div>
        </div>`
      this.ctx.openInfo('观测视角书签 · ' + layoutName, html)
      const d = DOC()
      const bind = () => {
        const nameEl = d.querySelector('[data-gx-bm-name]')
        const saveBtn = d.querySelector('[data-gx-bm-save]')
        const doSave = () => {
          const name = (nameEl && nameEl.value.trim()) || ('视角 ' + (loadBookmarks().length + 1))
          const item = {
            id: 'bm' + Date.now().toString(36),
            name, createdAt: Date.now(),
            layout: this.state.layout,
            cam: { x: this.cam.x, y: this.cam.y, scale: this.cam.scale },
            toggles: { themeLinks: this.state.themeLinks, tagLinks: this.state.tagLinks, halo: this.state.halo },
            query: this.state.query,
            activeTagFilter: this.state.activeTagFilter,
            drilledStarId: this.state.drilledStarId,
          }
          const next = [item, ...loadBookmarks()].slice(0, MAX_BOOKMARKS)
          saveBookmarks(next)
          this.openBookmarkDrawer(false)
          if (this.ctx.toast) this.ctx.toast('已保存视角「' + name + '」')
        }
        if (saveBtn) saveBtn.onclick = doSave
        d.querySelectorAll('[data-gx-bm-apply]').forEach((b) => {
          b.onclick = () => {
            const id = b.getAttribute('data-gx-bm-apply')
            const bm = loadBookmarks().find((x) => x.id === id)
            if (!bm) return
            this.applyBookmark(bm)
            if (this.ctx.closeDrawer) this.ctx.closeDrawer()
          }
        })
        d.querySelectorAll('[data-gx-bm-del]').forEach((b) => {
          b.onclick = () => {
            const id = b.getAttribute('data-gx-bm-del')
            saveBookmarks(loadBookmarks().filter((x) => x.id !== id))
            this.openBookmarkDrawer(false)
          }
        })
        if (focusInput && nameEl && nameEl.focus) nameEl.focus()
      }
      const tryBind = () => {
        if (!d.querySelector('[data-gx-bm-name]')) { this.later(bind, 0); return }
        bind()
      }
      tryBind()
    }

    applyBookmark(bm) {
      if (!bm) return
      if (bm.layout && gm().LAYOUTS.includes(bm.layout)) this.setLayout(bm.layout)
      this.state.themeLinks = !!(bm.toggles && bm.toggles.themeLinks)
      this.state.tagLinks = !!(bm.toggles && bm.toggles.tagLinks)
      this.state.halo = !!(bm.toggles && bm.toggles.halo)
      this.state.activeTagFilter = bm.activeTagFilter || null
      this.state.drilledStarId = bm.drilledStarId && this.model.starById.has(bm.drilledStarId) ? bm.drilledStarId : null
      const q = bm.query || ''
      this.state.query = q
      const inp = this.el('[data-gx-search]')
      if (inp && document.activeElement !== inp) inp.value = q
      if (q) this.runSearch(q, false)
      if (bm.cam && Number.isFinite(bm.cam.x)) {
        this.layoutAnim = null
        for (const s of this.model.stars) this.curStarPos.set(s.id, { x: s.pos[this.state.layout].x, y: s.pos[this.state.layout].y })
        this.tweenCam({ x: bm.cam.x, y: bm.cam.y, scale: Math.max(0.08, Math.min(8, bm.cam.scale || 1)) })
      }
      this.renderDetail()
      this.syncHud()
      this.requestDraw()
    }

    /* ─────────────────────────── 分层返回（安卓实体返回 / Esc 共用） ─────────────────────────── */

    setToolsCollapsed(v) {
      this.state.toolsCollapsed = !!v
      this.syncHud()
      this.requestDraw()
    }

    setFullscreen(v) {
      const on = !!v
      if (this.state.fullscreen === on || this.destroyed) return
      this.state.fullscreen = on
      if (on) {
        this.state.toolsCollapsed = true
        try { this.closeMenu(); this.hideSugg() } catch (e) {}
      }
      if (this.stage) this.stage.classList.toggle('gx-fs', on)
      if (this.root) this.root.classList.toggle('gx-fs-on', on)
      const d = DOC()
      if (d && d.body) d.body.classList.toggle('gx-fs-lock', on)
      this.syncHud()
      this.resize(false)
      this.fitAll(false)
      // 布局稳定后再校一次画布像素与全景取景（兼容 WebView 系统栏 inset）
      this.later(() => { this.resize(false); this.fitAll(false) }, 120)
    }

    handleBack() {
      if (this.destroyed) return false
      if (this.menuOpen) { this.closeMenu(); return true }
      const sugg = this.el('[data-gx-sugg]')
      if (sugg && !sugg.hidden) { this.hideSugg(); return true }
      if (this.state.fullscreen) { this.setFullscreen(false); return true }
      if (this.state.boxIds || this.state.boxSummary || this.state.boxRect || this.state.boxMode) { this.closeBoxLayers(true); return true }
      if (this.state.pathPanelOpen || this.state.path) {
        this.state.path = null
        this.state.pathPanelOpen = false
        this.renderPathPanel(); this.syncHud(); this.requestDraw()
        return true
      }
      if (this.clearFocus()) return true
      if (this.state.timeOpen) { this.setMode('time', false); return true }
      if (this.state.selectedId) { this.selectNode(null); return true }
      if (this.unDrill()) return true
      return false
    }

    /* ─────────────────────────── 事件绑定（全部登记以便卸载清理） ─────────────────────────── */

    bindEvents() {
      const s = this.state
      // 顶栏开关与按钮
      this.root.querySelectorAll('[data-gx-toggle]').forEach((b) => {
        b.onclick = () => this.setToggle(b.getAttribute('data-gx-toggle'), null)
      })
      this.root.querySelectorAll('[data-gx-mode]').forEach((b) => {
        b.onclick = () => this.setMode(b.getAttribute('data-gx-mode'), null)
      })
      this.el('[data-gx-fit]').onclick = () => { this.state.drilledStarId = null; this.fitAll(false); this.syncHud(); this.renderDetail() }
      this.root.querySelectorAll('[data-gx-tools-toggle]').forEach((b) => {
        b.onclick = () => this.setToolsCollapsed(!s.toolsCollapsed)
      })
      this.root.querySelectorAll('[data-gx-fs]').forEach((b) => {
        b.onclick = () => this.setFullscreen(!s.fullscreen)
      })
      this.el('[data-gx-layout-btn]').onclick = () => this.openLayoutMenu()
      this.el('[data-gx-help]').onclick = () => this.openHelp()
      this.el('[data-gx-bm]').onclick = () => this.openBookmarkDrawer(false)
      this.root.querySelectorAll('[data-gx-zoom]').forEach((b) => {
        b.onclick = () => this.zoomBy(b.getAttribute('data-gx-zoom') === 'in' ? 1.25 : 0.8)
      })
      this.el('[data-gx-minimap-mini]').onclick = () => { s.minimapMini = !s.minimapMini; this.syncMinimapSize(); this.requestDraw() }

      // 时间轴
      const range = this.el('[data-gx-time-range]')
      range.addEventListener('input', () => {
        s.timePlaying = false
        s.timeT = Number(range.value) || 0
        this.syncTimebar()
        this.requestDraw()
      })
      this.el('[data-gx-play]').onclick = () => {
        if (!s.timePlaying && s.timeT >= (this.model.time.max || 0)) s.timeT = this.model.time.min || 0
        s.timePlaying = !s.timePlaying
        this.lastFrameT = nowMs()
        this.syncTimebar()
        this.requestDraw()
      }
      this.el('[data-gx-time-close]').onclick = () => this.setMode('time', false)

      // 搜索框（IME 守卫 + 不重建 input 本身，光标与焦点永不丢）
      const search = this.el('[data-gx-search]')
      search.addEventListener('input', () => {
        const q = search.value
        if (this._suggDeb) { clearTimeout(this._suggDeb); this.timers.delete(this._suggDeb) }
        const tid = setTimeout(() => { this.timers.delete(tid); this.runSearch(q, false) }, 90)
        this._suggDeb = tid
        this.timers.add(tid)
      })
      search.addEventListener('keydown', (e) => {
        if (e.isComposing || e.keyCode === 229) return
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          if (!this.state.sugg.length) return
          e.preventDefault()
          const n = this.state.sugg.length
          this.state.suggIndex = ((this.state.suggIndex + (e.key === 'ArrowDown' ? 1 : -1)) % n + n) % n
          this.renderSugg() // 只更新下拉按钮 active 态，不动 input
          return
        }
        if (e.key === 'Enter') {
          e.preventDefault()
          if (this.state.sugg.length) {
            const pick = this.state.sugg[Math.max(0, this.state.suggIndex)]
            if (pick) this.pickSuggestion(pick.id)
          } else {
            this.runSearch(search.value, true)
          }
          return
        }
        if (e.key === 'Escape') {
          e.stopPropagation()
          if (search.value) {
            search.value = ''
            this.state.query = ''
            this.hideSugg()
            this.requestDraw()
          } else search.blur()
        }
      })
      search.addEventListener('blur', () => { this.later(() => this.hideSugg(), 180) })

      // 画布指针：拖拽平移 / 捏合缩放 / 框选 / 长按菜单 / 点击选中 / 双击钻取 / 右键菜单
      const cv = this.canvas
      this.on(cv, 'wheel', (e) => {
        e.preventDefault()
        const p = this.localPoint(e)
        this.zoomBy(e.deltaY < 0 ? 1.12 : 0.89, p.x, p.y)
      }, { passive: false })

      this.on(cv, 'pointerdown', (e) => {
        this.closeMenu()
        if (this.stage.focus) this.stage.focus()
        const p = this.localPoint(e)
        this.pointers.set(e.pointerId, { x: p.x, y: p.y })
        this.downPos = { x: p.x, y: p.y, t: nowMs(), button: e.button, shift: e.shiftKey, box: s.boxMode || e.shiftKey }
        this.panMoved = false
        if (cv.setPointerCapture) { try { cv.setPointerCapture(e.pointerId) } catch (err) {} }
        if (this.pointers.size === 2) {
          const pts = [...this.pointers.values()]
          this.pinchDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y)
          this.clearLongPress()
          return
        }
        if (!this.downPos.box && (e.button || 0) === 0) {
          this.clearLongPress()
          const hitId = this.hitTest(p.x, p.y)
          this.longPressTimer = setTimeout(() => {
            this.timers.delete(this.longPressTimer); this.longPressTimer = null
            if (!this.panMoved) { this.longPressed = true; this.showContextMenu(p.x, p.y, hitId) }
          }, 520)
          this.timers.add(this.longPressTimer)
        }
      })

      this.on(cv, 'pointermove', (e) => {
        const p = this.localPoint(e)
        const prev = this.pointers.get(e.pointerId)
        if (prev) this.pointers.set(e.pointerId, { x: p.x, y: p.y })
        if (this.pointers.size === 2) {
          const pts = [...this.pointers.values()]
          const d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y)
          if (this.pinchDist > 0 && d > 0) {
            const mid = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 }
            this.zoomBy(d / this.pinchDist, mid.x, mid.y)
          }
          this.pinchDist = d
          return
        }
        if (prev && this.downPos) {
          const totalMove = this.downPos ? Math.hypot(p.x - this.downPos.x, p.y - this.downPos.y) : 0
          if (totalMove > 6) { this.panMoved = true; this.clearLongPress() }
          if (this.downPos.box || s.boxMode) {
            s.boxRect = { x0: this.downPos.x, y0: this.downPos.y, x1: p.x, y1: p.y }
            cv.classList.add('is-drag')
            this.requestDraw()
          } else if (this.panMoved) {
            this.camAnim = null
            this.cam.x -= (p.x - prev.x) / this.cam.scale
            this.cam.y -= (p.y - prev.y) / this.cam.scale
            cv.classList.add('is-drag')
            this.requestDraw()
          }
          return
        }
        // 悬停反馈（触屏 pointermove 不触发）
        if (e.pointerType !== 'touch') {
          const h = this.hitTest(p.x, p.y)
          if (h !== s.hoverId) { s.hoverId = h; this.requestDraw() }
          cv.style.cursor = h ? 'pointer' : (s.boxMode ? 'crosshair' : 'grab')
        }
      })

      const endPointer = (e) => {
        const p = this.localPoint(e)
        this.clearLongPress()
        const wasDrag = this.panMoved
        const wasLong = this.longPressed
        this.longPressed = false
        this.pointers.delete(e.pointerId)
        if (this.pointers.size < 2) this.pinchDist = 0
        cv.classList.remove('is-drag')
        if (s.boxRect && (this.downPos && (this.downPos.box || s.boxMode))) {
          const r = s.boxRect
          this.finishBox(Math.min(r.x0, r.x1), Math.min(r.y0, r.y1), Math.max(r.x0, r.x1), Math.max(r.y0, r.y1))
        } else if (!wasDrag && !wasLong && this.downPos && (this.downPos.button || 0) === 0) {
          const hit = this.hitTest(p.x, p.y)
          if (s.pathPanelOpen && hit) this.setPathFromTap(hit)
          else if (hit) this.selectNode(hit)
          else this.selectNode(null)
        }
        s.boxRect = null
        this.downPos = null
        this.panMoved = false
        this.requestDraw()
      }
      this.on(cv, 'pointerup', endPointer)
      this.on(cv, 'pointercancel', () => { this.clearLongPress(); this.pointers.clear(); s.boxRect = null; this.downPos = null; cv.classList.remove('is-drag'); this.requestDraw() })

      this.on(cv, 'dblclick', (e) => {
        const p = this.localPoint(e)
        const hit = this.hitTest(p.x, p.y)
        if (!hit) return
        const s = this.model.starById.get(hit)
        if (s) this.drill(s.id)
        else {
          const pl = this.model.planetById.get(hit)
          if (pl) {
            // 双击行星：优先在应用内定位原文（有文档全文时），否则打开块详情
            if (this.ctx.openDocFile) this.ctx.openDocFile(pl.filePath, pl.blockId)
            else this.openSelectedBlock(pl.id)
          }
        }
      })

      this.on(cv, 'contextmenu', (e) => {
        e.preventDefault()
        const p = this.localPoint(e)
        this.showContextMenu(p.x, p.y, this.hitTest(p.x, p.y))
      })

      // 小地图点击/拖动瞬移视口
      const mmJump = (e) => {
        const r = this.mmCanvas.getBoundingClientRect()
        const mx = e.clientX - (r.left || 0), my = e.clientY - (r.top || 0)
        const b = this.model.bounds[this.state.layout]
        const scale = Math.min(120 / Math.max(1, b.maxX - b.minX), 76 / Math.max(1, b.maxY - b.minY))
        const ox = (120 - (b.maxX - b.minX) * scale) / 2, oy = (76 - (b.maxY - b.minY) * scale) / 2
        this.camAnim = null
        this.cam.x = b.minX + (mx - ox) / scale
        this.cam.y = b.minY + (my - oy) / scale
        this.requestDraw()
      }
      let mmDragging = false
      this.on(this.mmCanvas, 'pointerdown', (e) => { mmDragging = true; mmJump(e); e.stopPropagation() })
      this.on(this.mmCanvas, 'pointermove', (e) => { if (mmDragging) mmJump(e) })
      this.on(this.mmCanvas, 'pointerup', () => { mmDragging = false })
      this.on(this.mmCanvas, 'pointerleave', () => { mmDragging = false })

      // 全局监听（离开页面必须全部解绑）
      const w = WIN()
      if (w) {
        this.on(w, 'resize', () => this.resize(false))
        this.on(w, 'keydown', (e) => this.onKeydown(e))
      }
    }

    clearLongPress() {
      if (this.longPressTimer) { clearTimeout(this.longPressTimer); this.timers.delete(this.longPressTimer); this.longPressTimer = null }
    }

    finishBox(x0, y0, x1, y1) {
      if (Math.hypot(x1 - x0, y1 - y0) < 8) return
      const hits = []
      // 用当前可见坐标做屏幕空间框选
      for (const p of this.model.planets) {
        const wp = this.nodeWorldPos(p.id)
        const sp = this.toScreen(wp.x, wp.y)
        if (sp.x >= x0 && sp.x <= x1 && sp.y >= y0 && sp.y <= y1) hits.push(p.id)
      }
      for (const st of this.model.stars) {
        const sp = this.toScreen(st.pos[this.state.layout].x, st.pos[this.state.layout].y)
        if (sp.x >= x0 && sp.x <= x1 && sp.y >= y0 && sp.y <= y1) hits.push(st.id)
      }
      this.state.boxIds = new Set(hits)
      this.state.boxOnly = false
      this.state.boxSummary = gm().summarizeSelection(this.model, hits)
      this.renderBoxPanel()
      this.syncHud()
      this.requestDraw()
    }

    onKeydown(e) {
      if (this.destroyed) return
      const w = WIN()
      const h = (w && w.location && w.location.hash) || ''
      if (h && h.indexOf('#/galaxy') !== 0) return
      if (e.isComposing || e.keyCode === 229 || e.ctrlKey || e.metaKey || e.altKey) return
      const t = e.target
      const tag = t && t.tagName ? t.tagName.toUpperCase() : ''
      const isInput = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (t && t.isContentEditable)
      if (e.key === 'Escape') {
        if (this.handleBack()) { e.preventDefault(); e.stopPropagation() }
        return
      }
      if (isInput) return
      if (e.key === 'Tab') {
        // 只在画布获得焦点时把 Tab 当邻居切换；从其它按钮焦点按下 Tab 保持原生无障碍移动
        if (DOC().activeElement !== this.canvas && DOC().activeElement !== this.stage) return
        e.preventDefault()
        this.cycleNeighbor(e.shiftKey ? -1 : 1)
        return
      }
      if (e.key.indexOf('Arrow') === 0) {
        e.preventDefault()
        this.moveDirectional(e.key)
        return
      }
      if (e.key === 'Enter') {
        if (this.state.selectedId) { e.preventDefault(); this.openSelectedBlock(this.state.selectedId) }
        return
      }
      if (e.key === '+' || e.key === '=') { e.preventDefault(); this.zoomBy(1.2) }
      else if (e.key === '-') { e.preventDefault(); this.zoomBy(0.83) }
      else if (e.key === '0') { e.preventDefault(); this.state.drilledStarId = null; this.fitAll(false); this.syncHud() }
      else if (e.key === 'f' || e.key === 'F') { if (this.state.selectedId) { e.preventDefault(); this.focusNode([this.state.selectedId], 1) } }
    }

    cycleNeighbor(dir) {
      const cur = this.state.selectedId
      if (!cur) {
        if (this.model.stars.length) this.selectNode(this.model.stars[0].id, { center: true })
        return
      }
      const nb = gm().getNeighbors(this.model, cur, { showTheme: this.state.themeLinks, showTags: this.state.tagLinks })
      if (!nb.length) return
      const idx = nb.findIndex((n) => n.id === cur)
      const next = nb[(Math.max(0, idx) + dir + nb.length) % nb.length]
      this.selectNode(next.id, { center: true })
    }

    moveDirectional(key) {
      const dirV = key === 'ArrowLeft' ? [-1, 0] : key === 'ArrowRight' ? [1, 0] : key === 'ArrowUp' ? [0, -1] : [0, 1]
      let nbIds = []
      if (this.state.selectedId) {
        nbIds = gm().getNeighbors(this.model, this.state.selectedId, { showTheme: this.state.themeLinks, showTags: this.state.tagLinks }).map((x) => x.id)
      }
      if (!nbIds.length) nbIds = this.model.stars.map((s) => s.id)
      const fromId = this.state.selectedId || nbIds[0]
      const fp = this.nodeWorldPos(fromId)
      if (!fp || !nbIds.length) return
      const findIn = (pool) => {
        let best = null, bestScore = -Infinity
        for (const id of pool) {
          if (id === fromId) continue
          const p = this.nodeWorldPos(id)
          if (!p) continue
          const dx = p.x - fp.x, dy = p.y - fp.y
          const d = Math.hypot(dx, dy) || 1
          const dot = (dx * dirV[0] + dy * dirV[1]) / d
          if (dot < 0.2) continue
          const score = dot * 2 - d / 2000
          if (score > bestScore) { bestScore = score; best = id }
        }
        return best
      }
      // 1) 优先沿方向找图谱邻居；2) 该方向无邻居时找视野内其它恒星；3) 走到最边缘时循环到下一个邻居
      let best = findIn(nbIds)
      if (!best) best = findIn(this.model.stars.map((s) => s.id))
      if (!best && nbIds.length > 1) {
        const curIdx = Math.max(0, nbIds.indexOf(fromId))
        best = nbIds[(curIdx + (key === 'ArrowLeft' || key === 'ArrowUp' ? -1 : 1) + nbIds.length) % nbIds.length]
      }
      if (best) this.selectNode(best, { center: true })
    }

    /* ─────────────────────────── 命中测试 ─────────────────────────── */

    visibleStarSet() {
      if (!this.state.drilledStarId) return null
      return new Set([this.state.drilledStarId])
    }

    isLit(node) {
      if (!this.state.timeOpen || this.state.timeT >= (this.model.time.max || 0)) return true
      return (node.createdAt || 0) <= this.state.timeT
    }

    hitTest(sx, sy) {
      const vs = this.visibleStarSet()
      // 统一按「点到中心距离 ÷ 视觉命中半径」归一化打分（谁中心更接近谁赢），
      // 避免远缩放时内圈行星 10px 固定半径吞掉邻近恒星（点恒星中心误跳行星）。
      let bestId = null, bestScore = Infinity
      for (const p of this.model.planets) {
        if (vs && !vs.has(p.starId)) continue
        const wp = this.nodeWorldPos(p.id)
        if (!wp) continue
        const sp = this.toScreen(wp.x, wp.y)
        const d = Math.hypot(sp.x - sx, sp.y - sy)
        const pr = Math.max(2.2, p.pr * this.cam.scale)
        const hitR = Math.max(6, pr + 2)
        if (d <= hitR) {
          const sc = d / hitR
          if (sc < bestScore) { bestScore = sc; bestId = p.id }
        }
      }
      for (const s of this.model.stars) {
        if (vs && !vs.has(s.id)) continue
        const wp = this.curStarPos.get(s.id) || s.pos[this.state.layout]
        const sp = this.toScreen(wp.x, wp.y)
        const d = Math.hypot(sp.x - sx, sp.y - sy)
        const sr = Math.max(2.8, s.starR * this.cam.scale)
        const hitR = Math.max(8, sr + 3)
        if (d <= hitR) {
          // 点进恒星亮核（d < sr）优先判给恒星本体
          const sc = d < sr ? (d / sr) * 0.5 : d / hitR
          if (sc < bestScore) { bestScore = sc; bestId = s.id }
        }
      }
      return bestId
    }

    /* ─────────────────────────── 主绘制循环（按需调度，静止零 rAF 耗电） ─────────────────────────── */

    requestDraw() {
      if (this.destroyed) return
      this.needsDraw = true
      if (this.rafId) return
      const w = WIN()
      const raf = (w && w.requestAnimationFrame) || (typeof requestAnimationFrame !== 'undefined' ? requestAnimationFrame : null)
      if (raf) this.rafId = raf.call(w, (t) => { this.rafId = 0; this.frame(t || nowMs()) })
    }

    frame(t) {
      if (this.destroyed) return
      this.needsDraw = false
      let keepGoing = false
      const now = t || nowMs()

      // 布局 350ms 插值
      if (this.layoutAnim) {
        const a = this.layoutAnim
        const k = Math.min(1, (now - a.t0) / a.dur)
        const e = easeInOut(k)
        for (const s of this.model.stars) {
          const fp = a.from.get(s.id) || s.pos[a.layout]
          const tp = s.pos[a.layout]
          this.curStarPos.set(s.id, { x: fp.x + (tp.x - fp.x) * e, y: fp.y + (tp.y - fp.y) * e })
        }
        if (k >= 1) this.layoutAnim = null
        else keepGoing = true
      }

      // 相机 350ms 补间
      if (this.camAnim) {
        const a = this.camAnim
        const k = Math.min(1, (now - a.t0) / a.dur)
        const e = easeInOut(k)
        this.cam.x = a.from.x + (a.to.x - a.from.x) * e
        this.cam.y = a.from.y + (a.to.y - a.from.y) * e
        this.cam.scale = a.from.scale + (a.to.scale - a.from.scale) * e
        if (k >= 1) this.camAnim = null
        else keepGoing = true
      }

      // 时间轴播放
      if (this.state.timePlaying) {
        const dt = Math.max(0, Math.min(200, now - (this.lastFrameT || now)))
        this.lastFrameT = now
        const span = Math.max(1, (this.model.time.max || 0) - (this.model.time.min || 0))
        this.state.timeT += (dt / 18000) * span
        if (this.state.timeT >= (this.model.time.max || 0)) {
          this.state.timeT = this.model.time.max || 0
          this.state.timePlaying = false
        }
        this.syncTimebar()
        keepGoing = keepGoing || this.state.timePlaying
      }

      this.draw()
      if (keepGoing) this.requestDraw()
    }

    sectorColorOfStar(s) {
      const sec = this.model.sectors.find((x) => x.key === s.sectorKey)
      return sec ? sec.color : '#F2B66D'
    }

    draw() {
      this.drawCount++
      const ctx = this.ctx2d
      if (!ctx) return
      const dpr = this.dpr || 1
      const w = this.viewW, h = this.viewH
      const scale = this.cam.scale
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, w, h)

      // 背景缓存（带轻微视差）+ 深空渐变兜底
      if (this.bgCanvas) {
        const ox = (-(this.cam.x * 0.08 * scale) % 40), oy = (-(this.cam.y * 0.08 * scale) % 40)
        ctx.drawImage(this.bgCanvas, ox, oy, w, h)
        ctx.fillStyle = 'rgba(8, 13, 25, 0.16)'
        ctx.fillRect(0, 0, w, h)
      } else {
        ctx.fillStyle = '#0b1322'; ctx.fillRect(0, 0, w, h)
      }

      // 可见恒星集合
      const vs = this.visibleStarSet()
      const drilledOnly = vs !== null
      const inScopeStar = (s) => {
        if (vs && !vs.has(s.id)) return false
        if (s.boxOnlySkip) return false
        return true
      }

      // 预计算恒星屏幕坐标
      const starScreen = new Map()
      for (const s of this.model.stars) {
        if (vs && !vs.has(s.id)) continue
        const wp = this.curStarPos.get(s.id) || s.pos[this.state.layout]
        const sp = this.toScreen(wp.x, wp.y)
        starScreen.set(s.id, { x: sp.x, y: sp.y, w: wp })
      }

      // 网格坐标线（极淡，只在近景/钻取可见，营造坐标系感）
      if (scale >= 0.7) {
        ctx.strokeStyle = 'rgba(140, 170, 220, 0.055)'
        ctx.lineWidth = 1
        const step = 160
        const tl = this.toWorld(0, 0), br = this.toWorld(w, h)
        ctx.beginPath()
        for (let gx = Math.floor(tl.x / step) * step; gx <= br.x; gx += step) {
          const sx = this.toScreen(gx, 0).x
          ctx.moveTo(sx, 0); ctx.lineTo(sx, h)
        }
        for (let gy = Math.floor(tl.y / step) * step; gy <= br.y; gy += step) {
          const sy = this.toScreen(0, gy).y
          ctx.moveTo(0, sy); ctx.lineTo(w, sy)
        }
        ctx.stroke()
      }

      // 星域势力包络（开关打开时：按当前恒星位置包络圆半径绘制 6–10% 极淡色晕）
      if (this.state.halo) {
        for (const sec of this.model.sectors) {
          let sumX = 0, sumY = 0, cnt = 0, maxR = 0
          for (const s of sec.stars) {
            const sp = starScreen.get(s.id)
            if (!sp) continue
            sumX += sp.x; sumY += sp.y; cnt++
          }
          if (!cnt) continue
          const cx = sumX / cnt, cy = sumY / cnt
          for (const s of sec.stars) {
            const sp = starScreen.get(s.id)
            if (sp) maxR = Math.max(maxR, Math.hypot(sp.x - cx, sp.y - cy) + s.outerR * scale)
          }
          const rr = Math.max(40, maxR + 24)
          const g = ctx.createRadialGradient(cx, cy, rr * 0.2, cx, cy, rr)
          g.addColorStop(0, hexToRgba(sec.color, 0.09))
          g.addColorStop(0.7, hexToRgba(sec.color, 0.05))
          g.addColorStop(1, hexToRgba(sec.color, 0))
          ctx.fillStyle = g
          ctx.beginPath(); ctx.arc(cx, cy, rr, 0, Math.PI * 2); ctx.fill()
        }
      }

      // 强调与过滤集合
      const s = this.state
      const focusSet = s.focus ? s.focus.set : null
      const focusCenters = s.focus ? new Set(s.focus.centerIds) : null
      const pathSet = s.path && s.path.ids ? new Set(s.path.ids) : null
      const pathIdx = s.path && s.path.ids ? new Map(s.path.ids.map((id, i) => [id, i])) : null
      const activeId = s.hoverId || s.selectedId
      let activeNb = null
      if (activeId) {
        activeNb = new Set(gm().getNeighbors(this.model, activeId, { showTheme: s.themeLinks, showTags: s.tagLinks }).map((e) => e.id))
        activeNb.add(activeId)
      }
      const query = s.query.trim().toLowerCase()
      const matchSet = query ? new Set() : null
      if (matchSet) {
        for (const st of this.model.stars) {
          const hitTheme = st.theme.toLowerCase().includes(query) || (st.themes || []).some((t) => t.name.toLowerCase().includes(query))
          if (st.name.toLowerCase().includes(query) || (st.folder || '').toLowerCase().includes(query) || hitTheme) matchSet.add(st.id)
        }
        for (const p of this.model.planets) {
          if (p.label.toLowerCase().includes(query) || p.content.toLowerCase().includes(query) || p.tags.some((t) => t.toLowerCase().includes(query))) matchSet.add(p.id)
        }
      }

      const nodeAlpha = (id) => {
        if (focusSet && !focusSet.has(id)) return 0.15
        if (matchSet && !matchSet.has(id)) return 0.3
        if (s.activeTagFilter) {
          const p = this.model.planetById.get(id)
          const st = this.model.starById.get(id)
          if (p && !p.tags.includes(s.activeTagFilter)) return 0.2
          if (st) {
            const any = st.planetIds.some((pid) => { const pp = this.model.planetById.get(pid); return pp && pp.tags.includes(s.activeTagFilter) })
            if (!any) return 0.25
          }
        }
        return 1
      }

      // 轨道圈（远星距或框选过滤时适度精简；钻取/选中/悬停恒显）
      for (const st of this.model.stars) {
        const sp = starScreen.get(st.id)
        if (!sp) continue
        const lit = this.isLit(st)
        const emphasize = st.id === activeId || (s.selectedId && this.model.planetById.get(s.selectedId) && this.model.planetById.get(s.selectedId).starId === st.id)
        if (!lit && !emphasize) continue
        if (!drilledOnly && scale < 0.35 && !emphasize) continue // 远星区隐藏轨道圈，只看星点与星区标签
        ctx.strokeStyle = emphasize ? 'rgba(214, 228, 255, 0.34)' : 'rgba(188, 208, 240, 0.12)'
        ctx.lineWidth = 1
        for (const r of st.rings) {
          const rr = r.r * scale
          if (rr < 14) continue
          ctx.beginPath(); ctx.arc(sp.x, sp.y, rr, 0, Math.PI * 2); ctx.stroke()
        }
      }

      // 行星屏幕坐标缓存
      const planetScreen = new Map()
      for (const p of this.model.planets) {
        if (vs && !vs.has(p.starId)) continue
        const wp = this.nodeWorldPos(p.id)
        if (!wp) continue
        const sp = this.toScreen(wp.x, wp.y)
        if (sp.x < -40 || sp.x > w + 40 || sp.y < -40 || sp.y > h + 40) continue
        planetScreen.set(p.id, { x: sp.x, y: sp.y, r: Math.max(1.6, p.pr * scale), p })
      }

      // 连线：常态零连线，开启开关后防蜘蛛网过滤与 800 条硬上限
      if (s.themeLinks || s.tagLinks) {
        const drawList = []
        if (s.themeLinks) {
          for (const e of this.model.edges.theme) {
            if (starScreen.has(e.a) && starScreen.has(e.b)) drawList.push({ e, pa: starScreen.get(e.a), pb: starScreen.get(e.b) })
          }
        }
        if (s.tagLinks) {
          for (const e of this.model.edges.tag) {
            if (planetScreen.has(e.a) && planetScreen.has(e.b)) drawList.push({ e, pa: planetScreen.get(e.a), pb: planetScreen.get(e.b) })
          }
        }
        const pri = (it) => {
          const { e } = it
          if (pathSet && pathSet.has(e.a) && pathSet.has(e.b)) return 4
          if (focusSet && focusSet.has(e.a) && focusSet.has(e.b)) return 3
          if (activeNb && activeNb.has(e.a) && activeNb.has(e.b) && (e.a === activeId || e.b === activeId)) return 2
          if (s.boxOnly && s.boxIds && s.boxIds.has(e.a) && s.boxIds.has(e.b)) return 3
          return 1
        }
        // 弱关系优先画（在底层），强关系后画（在上层）
        drawList.sort((a, b) => pri(a) - pri(b))
        let drawn = 0
        const drawOne = (it, pRank) => {
          const { e, pa, pb } = it
          // 时间回放未点亮、钻取外、只看框外的不画
          const endNodeA = this.model.starById.get(e.a) || this.model.planetById.get(e.a)
          const endNodeB = this.model.starById.get(e.b) || this.model.planetById.get(e.b)
          if (!endNodeA || !endNodeB) return
          if (s.timeOpen && s.timeT < (this.model.time.max || 0) && (!this.isLit(endNodeA) || !this.isLit(endNodeB))) return
          if (focusSet && !(focusSet.has(e.a) && focusSet.has(e.b))) return
          if (s.boxOnly && s.boxIds && !(s.boxIds.has(e.a) && s.boxIds.has(e.b))) return

          const touchingActive = activeId && (e.a === activeId || e.b === activeId)
          const inPath = pathIdx && pathIdx.has(e.a) && pathIdx.has(e.b) && Math.abs(pathIdx.get(e.a) - pathIdx.get(e.b)) === 1
          const hasActive = !!(activeNb || (pathSet && pathSet.size) || focusSet)
          let alpha = e.kind === 'theme' ? 0.14 : 0.2
          let width = 1
          if (inPath || pRank >= 4) { alpha = 0.9; width = 2.4 }
          else if (touchingActive || pRank === 2) { alpha = 0.85; width = 1.8 }
          else if (hasActive) { alpha *= 0.25 }
          if (s.boxOnly && pRank === 1) alpha *= 0.2
          if (alpha < 0.015) return

          const mx = (pa.x + pb.x) / 2, my = (pa.y + pb.y) / 2
          const dx = pb.x - pa.x, dy = pb.y - pa.y
          const sign = (gm().stableHash(e.id) % 2) ? 1 : -1
          const cx = mx - dy * 0.16 * sign, cy = my + dx * 0.16 * sign
          ctx.save()
          ctx.strokeStyle = e.kind === 'theme'
            ? hexToRgba(this.sectorColorOfStar(this.model.starById.get(e.a) || this.model.stars[0]), alpha)
            : 'rgba(111, 211, 232,' + alpha.toFixed(3) + ')'
          ctx.lineWidth = width
          if (e.kind === 'tag') ctx.setLineDash([4, 5])
          ctx.beginPath()
          ctx.moveTo(pa.x, pa.y)
          ctx.quadraticCurveTo(cx, cy, pb.x, pb.y)
          ctx.stroke()
          ctx.restore()
          drawn++
        }
        // 先画 rank 1，再画 2/3，最后 4
        for (let r = 1; r <= 4 && drawn < 800; r++) {
          for (const it of drawList) {
            if (pri(it) !== r || drawn >= 800) continue
            drawOne(it, r)
          }
        }
      }

      // 先画恒星背景光晕（柔和星雾铺在行星下方，不与行星抢锐度）
      for (const st of this.model.stars) {
        const sp = starScreen.get(st.id)
        if (!sp) continue
        const baseA = this.isLit(st) ? nodeAlpha(st.id) : 0.08
        if (baseA <= 0.01) continue
        const color = this.sectorColorOfStar(st)
        const r = Math.max(4.2, st.starR * scale)
        const glowR = r * (scale < 0.6 ? 2.3 : 2.8)
        const spImg = this.glowSprite(color)
        ctx.globalAlpha = baseA * (scale < 0.6 ? 0.62 : 0.85)
        if (spImg && spImg.width) ctx.drawImage(spImg, sp.x - glowR, sp.y - glowR, glowR * 2, glowR * 2)
        ctx.globalAlpha = 1
      }

      // 绘制行星
      for (const [pid, item] of planetScreen) {
        const p = item.p
        const st = this.model.starById.get(p.starId)
        const color = st ? this.sectorColorOfStar(st) : '#F2B66D'
        const lit = this.isLit(p)
        const baseA = lit ? nodeAlpha(pid) : 0.06
        if (baseA <= 0.01) continue
        const r = item.r
        ctx.globalAlpha = baseA
        ctx.fillStyle = color
        ctx.beginPath(); ctx.arc(item.x, item.y, r, 0, Math.PI * 2); ctx.fill()
        if (r >= 3) {
          ctx.lineWidth = 0.8
          ctx.strokeStyle = 'rgba(12, 20, 36, 0.55)'
          ctx.stroke()
        }
        if (s.activeTagFilter && p.tags.includes(s.activeTagFilter)) {
          ctx.strokeStyle = 'rgba(111, 211, 232, 0.9)'
          ctx.lineWidth = 1.6
          ctx.beginPath(); ctx.arc(item.x, item.y, r + 3, 0, Math.PI * 2); ctx.stroke()
        }
        if (s.boxIds && s.boxIds.has(pid) && !s.boxOnly) {
          ctx.strokeStyle = 'rgba(255, 209, 102, 0.85)'
          ctx.lineWidth = 1.5
          ctx.beginPath(); ctx.arc(item.x, item.y, r + 2.5, 0, Math.PI * 2); ctx.stroke()
        }
        ctx.globalAlpha = 1
      }

      // 恒星亮核（光晕已在行星之前画作背景星雾，亮核压在行星之上，主角更清晰）
      for (const st of this.model.stars) {
        const sp = starScreen.get(st.id)
        if (!sp) continue
        const lit = this.isLit(st)
        const baseA = lit ? nodeAlpha(st.id) : 0.1
        if (baseA <= 0.01) continue
        const color = this.sectorColorOfStar(st)
        const r = Math.max(4.2, st.starR * scale)
        ctx.globalAlpha = baseA
        const g = ctx.createRadialGradient(sp.x, sp.y, r * 0.1, sp.x, sp.y, r)
        g.addColorStop(0, '#FFF9EA')
        g.addColorStop(0.5, color)
        g.addColorStop(1, hexToRgba(color, 0.7))
        ctx.fillStyle = g
        ctx.beginPath(); ctx.arc(sp.x, sp.y, r, 0, Math.PI * 2); ctx.fill()
        ctx.fillStyle = 'rgba(255, 248, 224, 0.85)'
        ctx.beginPath(); ctx.arc(sp.x, sp.y, Math.max(1.6, r * 0.38), 0, Math.PI * 2); ctx.fill()
        ctx.globalAlpha = 1
      }

      // 选中环（暖金双环）与悬停环（冷青单环）——视觉严格区分
      const drawRing = (id, color, width, pad, dash) => {
        const sp = starScreen.get(id) || planetScreen.get(id)
        if (!sp) return
        const isStar = starScreen.has(id)
        const r = isStar ? Math.max(2.8, this.model.starById.get(id).starR * scale) : (planetScreen.get(id) ? planetScreen.get(id).r : 5)
        ctx.save()
        ctx.strokeStyle = color
        ctx.lineWidth = width
        if (dash) ctx.setLineDash(dash)
        ctx.beginPath(); ctx.arc(sp.x, sp.y, r + pad, 0, Math.PI * 2); ctx.stroke()
        ctx.restore()
      }
      if (s.selectedId) drawRing(s.selectedId, 'rgba(255, 230, 167, 0.95)', 2, 6)
      if (s.selectedId) drawRing(s.selectedId, 'rgba(255, 230, 167, 0.35)', 1, 11)
      if (s.hoverId && s.hoverId !== s.selectedId) drawRing(s.hoverId, 'rgba(139, 228, 245, 0.9)', 1.6, 5, [3, 3])

      // 路径高亮线（即使连线开关关也沿路径点亮段）+ 跳数序号徽标
      if (s.path && s.path.ids && s.path.ids.length) {
        const pts = s.path.ids.map((id) => starScreen.get(id) || planetScreen.get(id) || (this.nodeWorldPos(id) && this.toScreen(this.nodeWorldPos(id).x, this.nodeWorldPos(id).y))).filter(Boolean)
        if (pts.length > 1) {
          ctx.save()
          ctx.strokeStyle = 'rgba(255, 209, 102, 0.9)'
          ctx.lineWidth = 2.6
          ctx.lineJoin = 'round'
          ctx.beginPath()
          pts.forEach((p, i) => { if (i) ctx.lineTo(p.x, p.y); else ctx.moveTo(p.x, p.y) })
          ctx.stroke()
          ctx.restore()
        }
      }

      // 标签：屏幕空间碰撞避让（避开全部节点、HUD、小地图、详情卡与已经放下的标签）
      // 文档/高亮块只显示名称；名称过长时按像素宽度省略，绝不压住星点或行星。
      const placed = []
      const cr = this.canvas.getBoundingClientRect ? this.canvas.getBoundingClientRect() : { left: 0, top: 0 }
      const reserveEl = (sel, pad) => {
        try {
          const el = this.el(sel)
          if (!el || !el.getBoundingClientRect) return
          const r = el.getBoundingClientRect()
          if (r.width < 2 || r.height < 2) return
          placed.push({ x: r.left - cr.left - (pad || 0), y: r.top - cr.top - (pad || 0), w: r.width + (pad || 0) * 2, h: r.height + (pad || 0) * 2 })
        } catch (e) {}
      }
      reserveEl('.gx-hud-top', 2)
      reserveEl('[data-gx-minimap]', 4)
      reserveEl('[data-gx-zoom-box]', 4)
      reserveEl('[data-gx-capsule]', 4)
      reserveEl('[data-gx-detail]', 4)
      reserveEl('[data-gx-timebar]', 4)
      reserveEl('[data-gx-path-panel]', 4)
      reserveEl('[data-gx-box-panel]', 4)
      reserveEl('[data-gx-menu]', 4)

      // 节点障碍：所有当前可见恒星与行星都登记为矩形，标签不得遮挡它们
      const nodeRects = []
      for (const [id, sp] of starScreen) {
        const st = this.model.starById.get(id)
        if (!st) continue
        const r = Math.max(4.2, st.starR * scale) + 4
        nodeRects.push({ x: sp.x - r, y: sp.y - r, w: r * 2, h: r * 2 })
      }
      for (const [id, it] of planetScreen) {
        const r = Math.max(1.6, it.r) + 4
        nodeRects.push({ x: it.x - r, y: it.y - r, w: r * 2, h: r * 2 })
      }
      const rectsOverlap = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y
      const measureLabel = (text, opts) => {
        const size = opts.size || 11
        const font = (opts.bold ? '600 ' : '') + size + 'px system-ui, -apple-system, "PingFang SC", sans-serif'
        ctx.font = font
        let out = String(text || '')
        const maxW = opts.maxW || 168
        let tw = ctx.measureText(out).width
        if (tw > maxW) {
          while (out.length > 1 && ctx.measureText(out + '…').width > maxW) out = out.slice(0, -1)
          out += '…'
          tw = ctx.measureText(out).width
        }
        return { out, tw, lh: size + 8, size, font }
      }
      const validRect = (rect) => {
        if (rect.x < 4 || rect.x + rect.w > w - 4 || rect.y < 4 || rect.y + rect.h > h - 4) return false
        for (const r of placed) if (rectsOverlap(rect, r)) return false
        for (const nr of nodeRects) if (rectsOverlap(rect, nr)) return false
        return true
      }
      const drawLabelAt = (text, m, cx, cy, opts) => {
        const rect = { x: cx - m.tw / 2 - 5, y: cy - m.lh / 2, w: m.tw + 10, h: m.lh }
        if (!validRect(rect)) return false
        placed.push(rect)
        ctx.save()
        ctx.font = m.font
        ctx.fillStyle = opts.bg || 'rgba(8, 13, 24, 0.72)'
        roundRectPath(ctx, rect.x, rect.y, rect.w, rect.h, 5)
        ctx.fill()
        ctx.fillStyle = opts.color || 'rgba(238, 243, 255, 0.94)'
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillText(m.out, cx, cy + 0.5)
        ctx.restore()
        return true
      }
      const tryLabel = (id, text, x, y, opts) => {
        if (!text) return false
        opts = opts || {}
        const m = measureLabel(text, opts)
        return drawLabelAt(text, m, x, y, opts)
      }
      // 围绕节点按「下→上→右→左→右下→左下→右上→左上」寻找不遮挡的空间
      const placeAround = (text, ax, ay, radius, opts) => {
        if (!text) return false
        opts = opts || {}
        const m = measureLabel(text, opts)
        const gap = Math.max(4, radius) + 7
        const hw = m.tw / 2 + 5, hh = m.lh / 2
        const cands = [
          { x: ax, y: ay + gap + hh },
          { x: ax, y: ay - gap - hh },
          { x: ax + gap + hw, y: ay },
          { x: ax - gap - hw, y: ay },
          { x: ax + gap * 0.7 + hw * 0.6, y: ay + gap * 0.7 + hh },
          { x: ax - gap * 0.7 - hw * 0.6, y: ay + gap * 0.7 + hh },
          { x: ax + gap * 0.7 + hw * 0.6, y: ay - gap * 0.7 - hh },
          { x: ax - gap * 0.7 - hw * 0.6, y: ay - gap * 0.7 - hh },
        ]
        for (const c of cands) if (drawLabelAt(text, m, c.x, c.y, opts)) return true
        return false
      }

      // 2026-12-31：文档（恒星）名与高亮块（行星）名分层——文档名加《书名号》+ 暖金色加粗，高亮块用小一号冷白。
      // 用户反馈「分不清哪个才是文档名字」，只靠字号/颜色太像；《》是中文里最直白的「这是一篇文档」。
      const starLabel = (name) => '《' + String(name || '') + '》'
      const STAR_LABEL = { bold: true, size: 11.5, color: 'rgba(255, 224, 164, 0.97)' }
      const PLANET_LABEL = { size: 10, color: 'rgba(208, 223, 250, 0.84)' }
      const nodeLabel = (id) => (starScreen.has(id) ? starLabel(this.nodeTitle(id)) : this.nodeTitle(id))

      // 钻取时在上方画所属恒星标题（只显示文档名）
      if (drilledOnly) {
        const st = this.model.starById.get(s.drilledStarId)
        const sp = st && starScreen.get(st.id)
        if (sp) placeAround(starLabel(st.name), sp.x, sp.y, Math.max(18, st.starR * scale + 10), { bold: true, size: 13, color: '#ffe1a6' })
      }

      if (s.selectedId) {
        const sp = starScreen.get(s.selectedId) || planetScreen.get(s.selectedId)
        const r = starScreen.has(s.selectedId)
          ? Math.max(4.2, (this.model.starById.get(s.selectedId) || {}).starR * scale)
          : (planetScreen.get(s.selectedId) ? planetScreen.get(s.selectedId).r : 6)
        if (sp) placeAround(nodeLabel(s.selectedId), sp.x, sp.y, r, { bold: true, size: 12, color: '#ffe1a6' })
      }
      if (s.hoverId && s.hoverId !== s.selectedId) {
        const sp = starScreen.get(s.hoverId) || planetScreen.get(s.hoverId)
        const r = starScreen.has(s.hoverId)
          ? Math.max(4.2, (this.model.starById.get(s.hoverId) || {}).starR * scale)
          : (planetScreen.get(s.hoverId) ? planetScreen.get(s.hoverId).r : 6)
        if (sp) placeAround(nodeLabel(s.hoverId), sp.x, sp.y, r, { bold: true, size: 12, color: '#8be4f5' })
      }
      if (pathIdx && pathIdx.size) {
        for (const [id, i] of pathIdx) {
          const sp = starScreen.get(id) || planetScreen.get(id)
          if (!sp) continue
          const r = starScreen.has(id)
            ? Math.max(4.2, (this.model.starById.get(id) || {}).starR * scale)
            : (planetScreen.get(id) ? planetScreen.get(id).r : 6)
          placeAround((i + 1) + '. ' + nodeLabel(id), sp.x, sp.y, r, { size: 11, color: '#ffd166' })
        }
      }

      // 中/近景恒星名与远星区星区名（只显示名称，不带块数/主题等附加文字）
      if (!drilledOnly) {
        const showStarNames = scale >= 0.42
        const starList = [...this.model.stars].sort((a, b) => b.count - a.count)
        if (showStarNames) {
          let budget = 80
          for (const st of starList) {
            if (budget <= 0) break
            const sp = starScreen.get(st.id)
            if (!sp) continue
            const sr = Math.max(3, st.starR * scale)
            if (placeAround(starLabel(st.name), sp.x, sp.y, sr, STAR_LABEL)) budget--
          }
        } else {
          // 远星区：只显示文件夹星区名，放在整片星区外围空白处，避开所有恒星与行星
          for (const sec of this.model.sectors) {
            let sx = 0, sy = 0, minY = Infinity, maxY = -Infinity, minX = Infinity, maxX = -Infinity, n = 0
            for (const st of sec.stars) {
              const sp = starScreen.get(st.id)
              if (!sp) continue
              sx += sp.x; sy += sp.y; n++
              const r = Math.max(4.2, st.starR * scale)
              if (sp.y - r < minY) minY = sp.y - r
              if (sp.y + r > maxY) maxY = sp.y + r
              if (sp.x - r < minX) minX = sp.x - r
              if (sp.x + r > maxX) maxX = sp.x + r
            }
            if (!n) continue
            const label = sec.shortName || sec.name
            const cx = (minX + maxX) / 2
            // 依次尝试：星团上方、下方、右侧、左侧、中心（被节点占用时会自动跳过）
            const ok = placeAround(label, cx, minY - 16, 0, { bold: true, size: 12, color: hexToRgba(sec.color, 0.98) })
              || placeAround(label, cx, maxY + 16, 0, { bold: true, size: 12, color: hexToRgba(sec.color, 0.98) })
              || placeAround(label, maxX + 18, sy / n, 0, { bold: true, size: 12, color: hexToRgba(sec.color, 0.98) })
              || placeAround(label, minX - 18, sy / n, 0, { bold: true, size: 12, color: hexToRgba(sec.color, 0.98) })
              || placeAround(label, sx / n, sy / n, 0, { bold: true, size: 12, color: hexToRgba(sec.color, 0.98) })
            if (ok) continue
          }
        }
      }

      // 近景/钻取高亮块名称标签（只显示名称，碰撞避让防叠字/遮挡）
      if (scale >= 1.15 || drilledOnly) {
        let pbudget = drilledOnly ? 40 : 18
        for (const st of this.model.stars) {
          if (pbudget <= 0) break
          if (vs && !vs.has(st.id)) continue
          // 选中或悬停某颗恒星时优先展示它的行星标签
          if (!drilledOnly && activeId && st.id !== activeId && !(planetScreen.get(activeId) && planetScreen.get(activeId).p.starId === st.id)) continue
          for (const pid of st.planetIds) {
            if (pbudget <= 0) break
            const it = planetScreen.get(pid)
            if (!it || pid === s.selectedId || pid === s.hoverId) continue
            if (!this.isLit(it.p)) continue
            if (placeAround(it.p.label, it.x, it.y, it.r, PLANET_LABEL)) pbudget--
          }
        }
      }

      // 框选矩形框
      if (s.boxRect) {
        const r = s.boxRect
        const x = Math.min(r.x0, r.x1), y = Math.min(r.y0, r.y1), rw = Math.abs(r.x1 - r.x0), rh = Math.abs(r.y1 - r.y0)
        ctx.save()
        ctx.fillStyle = 'rgba(111, 211, 232, 0.12)'
        ctx.strokeStyle = 'rgba(111, 211, 232, 0.85)'
        ctx.lineWidth = 1.4
        ctx.setLineDash([5, 4])
        ctx.fillRect(x, y, rw, rh)
        ctx.strokeRect(x, y, rw, rh)
        ctx.restore()
      }

      this.drawMinimap()
    }

    drawMinimap() {
      const ctx = this.mmCtx
      if (!ctx || this.state.minimapMini) return
      ctx.clearRect(0, 0, 120, 76)
      ctx.fillStyle = 'rgba(10, 16, 28, 0.95)'
      ctx.fillRect(0, 0, 120, 76)
      const b = this.model.bounds[this.state.layout]
      const spanW = Math.max(1, b.maxX - b.minX), spanH = Math.max(1, b.maxY - b.minY)
      const sc = Math.min(112 / spanW, 68 / spanH)
      const ox = (120 - spanW * sc) / 2, oy = (76 - spanH * sc) / 2
      for (const st of this.model.stars) {
        const sp = this.curStarPos.get(st.id) || st.pos[this.state.layout]
        ctx.fillStyle = this.sectorColorOfStar(st)
        ctx.globalAlpha = 0.85
        ctx.fillRect(ox + (sp.x - b.minX) * sc - 1.2, oy + (sp.y - b.minY) * sc - 1.2, 2.4, 2.4)
      }
      ctx.globalAlpha = 1
      // 当前视口框
      const tl = this.toWorld(0, 0), br = this.toWorld(this.viewW, this.viewH)
      const vx = ox + (tl.x - b.minX) * sc, vy = oy + (tl.y - b.minY) * sc
      const vw = Math.max(6, (br.x - tl.x) * sc), vh = Math.max(6, (br.y - tl.y) * sc)
      ctx.strokeStyle = 'rgba(255, 230, 167, 0.85)'
      ctx.lineWidth = 1
      ctx.strokeRect(Math.max(0, vx), Math.max(0, vy), Math.min(120, vw), Math.min(76, vh))
    }

    /* ─────────────────────────── 卸载：释放全部资源与监听 ─────────────────────────── */

    destroy() {
      if (this.destroyed) return
      this.destroyed = true
      try { const d = DOC(); if (d && d.body) d.body.classList.remove('gx-fs-lock') } catch (e) {}
      const w = WIN()
      const caf = (w && w.cancelAnimationFrame) || (typeof cancelAnimationFrame !== 'undefined' ? cancelAnimationFrame : null)
      if (this.rafId && caf) caf.call(w, this.rafId)
      this.rafId = 0
      clearTimeout(this._suggDeb)
      this.timers.delete(this._suggDeb)
      this.clearLongPress()
      for (const t of this.timers) clearTimeout(t)
      this.timers.clear()
      for (const l of this.listeners) {
        try { l.target.removeEventListener(l.ev, l.fn, l.opts) } catch (e) {}
      }
      this.listeners = []
      this.pointers.clear()
      this.sprites.clear()
      this.bgCanvas = null; this.bgCtx = null
      if (this.root && this.root.parentNode) this.root.parentNode.removeChild(this.root)
    }

    getState() {
      return {
        layout: this.state.layout,
        fullscreen: this.state.fullscreen,
        themeLinks: this.state.themeLinks,
        tagLinks: this.state.tagLinks,
        halo: this.state.halo,
        selectedId: this.state.selectedId,
        hoverId: this.state.hoverId,
        drilledStarId: this.state.drilledStarId,
        focusHops: this.state.focus ? this.state.focus.hops : 0,
        focusSize: this.state.focus ? this.state.focus.set.size : 0,
        pathFrom: this.state.path ? this.state.path.fromId : null,
        pathTo: this.state.path ? this.state.path.toId : null,
        pathIds: this.state.path && this.state.path.ids ? this.state.path.ids.slice() : [],
        pathHops: this.state.path && this.state.path.ids ? this.state.path.hops : null,
        pathStep: this.state.path ? this.state.path.stepIndex : 0,
        pathPanelOpen: this.state.pathPanelOpen,
        boxMode: this.state.boxMode,
        boxOnly: this.state.boxOnly,
        boxSummary: this.state.boxSummary,
        timeOpen: this.state.timeOpen,
        timePlaying: this.state.timePlaying,
        timeT: this.state.timeT,
        query: this.state.query,
        minimapMini: this.state.minimapMini,
        cam: { x: this.cam.x, y: this.cam.y, scale: this.cam.scale },
        menuOpen: this.menuOpen,
        drawCount: this.drawCount,
        counts: this.model.counts,
      }
    }
  }

  function roundRectPath(ctx, x, y, w, h, r) {
    // 必须先 beginPath：否则上一轮填充过的标签矩形留在当前路径里，下一次 fill 会把旧标签重画在新文字上面
    ctx.beginPath()
    if (typeof ctx.roundRect === 'function') { ctx.roundRect(x, y, w, h, r); return }
    ctx.moveTo(x + r, y)
    ctx.lineTo(x + w - r, y)
    ctx.quadraticCurveTo(x + w, y, x + w, y + r)
    ctx.lineTo(x + w, y + h - r)
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h)
    ctx.lineTo(x + r, y + h)
    ctx.quadraticCurveTo(x, y + h, x, y + h - r)
    ctx.lineTo(x, y + r)
    ctx.quadraticCurveTo(x, y, x + r, y)
  }

  function nowMs() {
    return (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now()
  }

  const api = {
    mount(container, ctx, blocks) {
      if (!container || !gm()) return null
      const model = gm().buildModel(blocks || [])
      // 如果同一容器已有活跃实例且 DOM 还在，复用实例只更新数据（保住焦点与视角）
      if (active && !active.destroyed && active.container === container && active.root.parentNode === container) {
        active.ctx = Object.assign(active.ctx, ctx || {})
        active.updateBlocks(blocks || [])
        active.container.__gxInstance = active
        return active
      }
      if (active) active.destroy()
      active = new GalaxyInstance(container, ctx, model)
      container.__gxInstance = active
      return active
    },
    unmount() {
      if (active) { active.destroy(); active = null }
    },
    isMounted() {
      return !!(active && !active.destroyed && active.root && active.root.parentNode)
    },
    handleBack() {
      if (active && !active.destroyed) return active.handleBack()
      return false
    },
    getState() {
      return active && !active.destroyed ? active.getState() : null
    },
    instance() { return active && !active.destroyed ? active : null },
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = api
  root.HL = root.HL || {}
  root.HL.galaxyView = api
})(typeof globalThis !== 'undefined' ? globalThis : typeof self !== 'undefined' ? self : this)
