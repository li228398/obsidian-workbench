/*
 * library-hub.js —— 工作台 1.0「文档与大纲」数据与新增趋势 + 「我的」个人中心（纯函数，不碰 DOM）
 * 口径红线：
 *   - 新增文档只按文档新建时间 ctime 统计（m_time 修改时间不计入新增折线，单独进「本周有修改」卡）。
 *   - 一周从周一 00:00 开始（本地时区）；上周为完整周一～周日；本周只画到今天，未来日期不画数据点。
 *   - 全库文档优先取 library.docs（插件导出的全库文档时间戳），没有时回退快照内高亮文档 files。
 */
(function (root, factory) {
  const api = factory()
  if (typeof module !== 'undefined' && module.exports) module.exports = api
  root.HL = root.HL || {}
  root.HL.libraryHub = api
})(typeof self !== 'undefined' ? self : globalThis, function () {
  'use strict'

  const DAY = 86400000
  const DOW_LABELS = ['一', '二', '三', '四', '五', '六', '日']

  function pad2(n) { return String(n).padStart(2, '0') }
  function dayStartMs(ms) { const d = new Date(Number(ms) || Date.now()); d.setHours(0, 0, 0, 0); return d.getTime() }
  function startOfWeekMs(ms) {
    const t = dayStartMs(ms)
    const dow = (new Date(t).getDay() + 6) % 7 // 周一 = 0
    return t - dow * DAY
  }
  function dateShort(ms) { const d = new Date(ms); return `${d.getMonth() + 1}/${d.getDate()}` }
  function keyOf(ms) { const d = new Date(ms); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}` }

  /** 合并全库文档（libDocs）与快照内高亮文档（files），按 path 去重，ctime 优先取非零值 */
  function mergeDocs(libDocs, files) {
    const map = new Map()
    const put = (d, fromLib) => {
      if (!d || !d.path) return
      const p = String(d.path)
      const prev = map.get(p)
      const ctime = Number(d.ctime) || 0
      const mtime = Number(d.mtime) || 0
      if (!prev) {
        map.set(p, {
          path: p,
          name: d.name || p.split('/').pop() || p,
          ctime,
          mtime,
          blockCount: Number(d.blockCount) || 0,
          hasHighlights: !!d.hasHighlights || !fromLib,
          readState: d.readState || '',
        })
      } else {
        prev.ctime = prev.ctime || ctime
        prev.mtime = Math.max(prev.mtime || 0, mtime)
        prev.blockCount = Math.max(prev.blockCount || 0, Number(d.blockCount) || 0)
        prev.hasHighlights = prev.hasHighlights || !!d.hasHighlights
        if (!prev.readState && d.readState) prev.readState = d.readState
      }
    }
    for (const d of Array.isArray(files) ? files : []) put(d, false)
    for (const d of Array.isArray(libDocs) ? libDocs : []) put(d, true)
    return Array.from(map.values())
  }

  /** 文档变动 4 卡 + 本周/上周 7 槽序列（只按 ctime 统计新增） */
  function computeDocStats(libDocs, files, nowMs) {
    const now = Number(nowMs) || Date.now()
    const docs = mergeDocs(libDocs, files)
    const weekStart = startOfWeekMs(now)
    const lastWeekStart = weekStart - 7 * DAY
    const todayStart = dayStartMs(now)
    const todayDow = Math.min(6, Math.max(0, Math.round((todayStart - weekStart) / DAY)))
    const nowD = new Date(now)
    const monthStart = new Date(nowD.getFullYear(), nowD.getMonth(), 1).getTime()
    const elapsedDays = Math.floor((todayStart - monthStart) / DAY) + 1

    const lastWeekDays = []
    const weekDays = []
    let lastWeekTotal = 0
    let lastWeekSameDays = 0
    for (let i = 0; i < 7; i++) {
      const l0 = lastWeekStart + i * DAY
      const l1 = l0 + DAY
      const lCount = docs.filter((d) => d.ctime >= l0 && d.ctime < l1).length
      lastWeekTotal += lCount
      if (i <= todayDow) lastWeekSameDays += lCount
      lastWeekDays.push({ idx: i, key: keyOf(l0), label: DOW_LABELS[i], dateText: dateShort(l0), count: lCount })

      const w0 = weekStart + i * DAY
      const w1 = w0 + DAY
      const future = i > todayDow
      const wCount = future ? null : docs.filter((d) => d.ctime >= w0 && d.ctime < w1).length
      weekDays.push({ idx: i, key: keyOf(w0), label: DOW_LABELS[i], dateText: dateShort(w0), count: wCount, future })
    }

    const inRange = (ms, a, b) => Number(ms) >= a && Number(ms) < b
    const weekNew = weekDays.reduce((n, x) => n + (x.count || 0), 0)
    const monthNew = docs.filter((d) => inRange(d.ctime, monthStart, now + 1)).length
    const weekMod = docs.filter((d) => inRange(d.mtime, weekStart, now + 1)).length
    const hlDocs = docs.filter((d) => d.hasHighlights).length

    return {
      docs,
      totalDocs: docs.length,
      hlDocs,
      weekNew,
      lastWeekTotal,
      lastWeekSameDays,
      weekDeltaVsSame: weekNew - lastWeekSameDays,
      weekMod,
      monthNew,
      monthAvg: elapsedDays > 0 ? Math.round(monthNew * 10 / elapsedDays) / 10 : monthNew,
      todayDow,
      weekDays,
      lastWeekDays,
      weekStart,
      lastWeekStart,
    }
  }

  /** 单调三次 Hermite 插值（Fritsch–Carlson），保证曲线不越过相邻数据点、不为负过冲 */
  function smoothPath(pts) {
    const n = pts.length
    if (!n) return ''
    if (n === 1) return `M${r1(pts[0].x)},${r1(pts[0].y)} L${r1(pts[0].x + 0.4)},${r1(pts[0].y)}`
    if (n === 2) return `M${r1(pts[0].x)},${r1(pts[0].y)} L${r1(pts[1].x)},${r1(pts[1].y)}`
    const dx = [], m = new Array(n).fill(0), d = []
    for (let i = 0; i < n - 1; i++) {
      const h = pts[i + 1].x - pts[i].x
      dx.push(h)
      d.push(h > 0 ? (pts[i + 1].y - pts[i].y) / h : 0)
    }
    m[0] = d[0]
    m[n - 1] = d[n - 2]
    for (let i = 1; i < n - 1; i++) {
      m[i] = (d[i - 1] * d[i] <= 0) ? 0 : (d[i - 1] + d[i]) / 2
    }
    for (let i = 0; i < n - 1; i++) {
      if (d[i] === 0) { m[i] = 0; m[i + 1] = 0; continue }
      const a = m[i] / d[i], b = m[i + 1] / d[i]
      const s = a * a + b * b
      if (s > 9) {
        const t = 3 / Math.sqrt(s)
        m[i] = t * a * d[i]
        m[i + 1] = t * b * d[i]
      }
    }
    let out = `M${r1(pts[0].x)},${r1(pts[0].y)}`
    for (let i = 0; i < n - 1; i++) {
      const x0 = pts[i].x, y0 = pts[i].y, x1 = pts[i + 1].x, y1 = pts[i + 1].y, h = dx[i]
      out += ` C${r1(x0 + h / 3)},${r1(y0 + (h * m[i]) / 3)} ${r1(x1 - h / 3)},${r1(y1 - (h * m[i + 1]) / 3)} ${r1(x1)},${r1(y1)}`
    }
    return out
  }
  function r1(v) { return Math.round(v * 10) / 10 }

  /** 本周 vs 上周新增文档双折线（上周完整平滑曲线，本周平滑曲线 + 渐变面积到今天） */
  function weekChartSvg(stats, opt) {
    const o = opt || {}
    const uid = String(o.uid || 'lbw').replace(/[^a-zA-Z0-9_-]/g, '')
    const st = stats || computeDocStats([], [], Date.now())
    const W = 360, H = 218
    const padL = 28, padR = 16, padT = 26, padB = 38
    const iw = W - padL - padR, ih = H - padT - padB
    const rawMax = Math.max(1, ...st.lastWeekDays.map((d) => d.count), ...st.weekDays.map((d) => d.count || 0))
    const step = rawMax <= 3 ? 1 : Math.ceil(rawMax / 3)
    const max = step * 3
    const X = (i) => padL + iw * (i / 6)
    const Y = (v) => padT + ih - ih * (Math.min(max, Math.max(0, v)) / max)

    let grid = ''
    for (let k = 0; k <= 3; k++) {
      const val = step * k
      const y = Y(val).toFixed(1)
      grid += `<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" class="lb-grid${k === 0 ? ' lb-grid-0' : ''}"/>`
      grid += `<text x="${padL - 7}" y="${Number(y) + 3.5}" text-anchor="end" class="lb-ytxt">${val}</text>`
    }

    const lastPts = st.lastWeekDays.map((d, i) => ({ x: X(i), y: Y(d.count), count: d.count }))
    const curPts = st.weekDays.filter((d) => !d.future).map((d) => ({ x: X(d.idx), y: Y(d.count), count: d.count, idx: d.idx }))

    const lastPath = smoothPath(lastPts)
    const curLine = smoothPath(curPts)
    const curArea = curPts.length > 1 ? `${curLine} L${r1(curPts[curPts.length - 1].x)},${Y(0).toFixed(1)} L${r1(curPts[0].x)},${Y(0).toFixed(1)} Z` : ''

    let dots = '', labels = '', tips = ''
    st.lastWeekDays.forEach((d, i) => {
      const { x, y } = lastPts[i]
      if (d.count > 0) {
        labels += `<text x="${r1(x)}" y="${r1(y - 9)}" text-anchor="middle" class="lb-vtxt lb-vtxt-last">${d.count}</text>`
      }
      dots += `<circle cx="${r1(x)}" cy="${r1(y)}" r="3" class="lb-dot-last"/>`
    })
    curPts.forEach((p) => {
      const w = st.weekDays[p.idx]
      const ly = Y(lastPts[p.idx].count)
      const clash = Math.abs(p.y - ly) < 15
      if (w && w.count > 0) {
        const ty = clash ? p.y + 17 : p.y - 10
        labels += `<text x="${r1(p.x)}" y="${r1(Math.min(H - padB - 3, Math.max(12, ty)))}" text-anchor="middle" class="lb-vtxt lb-vtxt-cur">${w.count}</text>`
      }
      dots += `<circle cx="${r1(p.x)}" cy="${r1(p.y)}" r="4" class="lb-dot-cur"/>`
    })

    st.lastWeekDays.forEach((d, i) => {
      const wd = st.weekDays[i]
      const colX = X(i) - iw / 12
      const tip = `${wd.dateText}（周${wd.label}）：本周新增 ${wd.future ? '未到' : wd.count + ' 篇'}；上周 ${d.dateText}（周${d.label}）新增 ${d.count} 篇`
      tips += `<rect x="${r1(colX)}" y="${padT - 12}" width="${r1(iw / 6)}" height="${ih + padB - 4}" class="lb-hit" data-lb-day-tip="${tip.replace(/"/g, '&quot;')}"><title>${tip}</title></rect>`
    })

    const xLabels = st.lastWeekDays.map((d, i) => {
      const future = st.weekDays[i].future
      return `<text x="${r1(X(i))}" y="${H - 18}" text-anchor="middle" class="lb-xtxt${future ? ' lb-x-fut' : ''}">${d.label}</text>
        <text x="${r1(X(i))}" y="${H - 5}" text-anchor="middle" class="lb-xsub${future ? ' lb-x-fut' : ''}">${d.dateText}</text>`
    }).join('')

    const emptyNote = (st.weekNew === 0 && st.lastWeekTotal === 0)
      ? `<text x="${W / 2}" y="${r1(padT + ih * 0.42)}" text-anchor="middle" class="lb-empty-txt">本周和上周暂无新建文档</text>`
      : ''

    return `<svg class="lb-week-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="本周与上周新增文档趋势：本周累计 ${st.weekNew} 篇，上周全周 ${st.lastWeekTotal} 篇">
      <defs>
        <linearGradient id="${uid}-area" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" class="lb-area-stop-a"/>
          <stop offset="100%" class="lb-area-stop-b"/>
        </linearGradient>
      </defs>
      ${grid}
      ${curArea ? `<path d="${curArea}" fill="url(#${uid}-area)" class="lb-area"/>` : ''}
      ${lastPath ? `<path d="${lastPath}" class="lb-line-last" fill="none"/>` : ''}
      ${curLine ? `<path d="${curLine}" class="lb-line-cur" fill="none"/>` : ''}
      ${emptyNote}
      ${dots}
      ${labels}
      ${xLabels}
      ${tips}
    </svg>`
  }

  /** 趋势与新增统计口径说明（收进 i 详情抽屉，不铺在卡片小字里） */
  function trendGuideHtml() {
    return `<div class="lb-guide">
      <div class="lb-guide-sec">
        <h4>趋势图怎么算</h4>
        <p>折线图只统计<strong>新增文档数量</strong>：按每篇文档的<strong>新建时间（ctime）</strong>归入对应日期，修改旧文档不会算进新增。</p>
        <p>一周从<strong>周一 00:00</strong>开始。上周画完整的周一～周日平滑曲线；本周画从周一到今天的平滑曲线与面积，还没到日期不画数据点，避免把未来误读成 0。</p>
      </div>
      <div class="lb-guide-sec">
        <h4>四张数据卡的差别</h4>
        <p><strong>本周新增</strong>与<strong>本月新增</strong>看新建时间 ctime；<strong>本周有修改</strong>看最后修改时间 mtime（包含本周新建，也包含改老文档）；<strong>全库文档</strong>优先取插件镜像导出的全库文档清单，镜像未导出时回退为有高亮块/收藏的文档。</p>
      </div>
      <div class="lb-guide-sec">
        <h4>阅读状态与本机标记</h4>
        <p>喜欢文档、大纲收藏上的阅读状态按钮（未读 / 在读 / 已读）和喜欢文档的置顶星标，只保存在这台设备的浏览器 / App 存储里，不会改写 Obsidian 仓库或插件镜像。点击「导出备份」会把这些本机标记一起写进 JSON。</p>
      </div>
    </div>`
  }

  function fmtRel(ms, nowMs) {
    if (!ms) return '时间未知'
    const diff = (Number(nowMs) || Date.now()) - Number(ms)
    if (diff < 3600000 && diff >= 0) return Math.max(1, Math.round(diff / 60000)) + ' 分钟前'
    if (diff < DAY && diff >= 0) return Math.round(diff / 3600000) + ' 小时前'
    const d = new Date(Number(ms))
    return `${d.getMonth() + 1}月${d.getDate()}日`
  }

  /** 「我的」个人中心（工作台 1.0） */
  function mePageHtml(ctx, helpers) {
    const h = helpers || {}
    const esc = h.esc || ((s) => String(s == null ? '' : s))
    const ic = h.ic || (() => '')
    const c = ctx || {}
    const themes = Array.isArray(c.themes) ? c.themes : []
    const curTheme = themes.find((t) => t.key === c.theme) || themes[0] || { key: 'page', name: '纸页' }
    const grid = [
      { key: 'library', icon: 'book', title: '文档与大纲', sub: `${c.favCount || 0} 喜欢 · ${c.olCount || 0} 收藏` },
      { key: 'files', icon: 'files', title: '文件流', sub: '按文档 / 按增量浏览' },
      { key: 'plugin-usage', icon: 'stats', title: '插件使用', sub: '功能使用与调用概况' },
      { key: 'health', icon: 'health', title: '数据健康', sub: '镜像新鲜度与一致性' },
      { key: 'stats', icon: 'layers', title: '详细统计', sub: '标签 / 来源 / 时段分布' },
      { key: 'grow', icon: 'grow', title: '养成与复盘', sub: '知识小树与里程碑' },
    ]
    const listRows = [
      { key: 'like', icon: 'like', title: '喜欢（高亮块）', sub: '本机喜欢的高亮与回源' },
      { key: 'note', icon: 'note', title: '速记与闪念', sub: '随手记录灵感碎片' },
      { key: 'draft', icon: 'draft', title: '写作工作台', sub: '大纲串联成稿与草稿' },
      { key: 'flip', icon: 'flip', title: '翻阅卡片', sub: '轻量翻阅与回顾' },
      { key: 'review', icon: 'clock', title: '复习工作台', sub: '到期复习与记忆保持' },
      { key: 'settings', icon: 'settings', title: '设置', sub: '字体、启动页、同步与导入导出' },
    ]
    return `<div class="me-page">
      <section class="me-hero">
        <div class="me-hero-top">
          <div class="me-avatar"><i class="i-slot" data-icon="block"></i></div>
          <div class="me-id">
            <h2>工作台</h2>
            <p>配套 Obsidian 工作台插件 · 1.0</p>
          </div>
          <button type="button" class="me-icon-btn" data-me-go="settings" aria-label="打开设置" title="设置"><i class="i-slot" data-icon="settings"></i></button>
        </div>
        <div class="me-hero-meta">
          <span><i class="i-slot" data-icon="folder"></i>${esc(c.vault || '未连接仓库')}</span>
          <span class="me-pill ${c.hasSnap ? 'ok' : 'warn'}">${c.demo ? '演示快照' : (c.hasSnap ? '镜像已加载' : '等待镜像')}</span>
        </div>
        <div class="me-stats">
          <div><b>${Number(c.docCount || 0)}</b><span>高亮文档</span></div>
          <div><b>${Number(c.blockCount || 0)}</b><span>收录块数</span></div>
          <div><b>${Number(c.favCount || 0) + Number(c.olCount || 0)}</b><span>喜欢与收藏</span></div>
        </div>
      </section>

      <section class="me-card">
        <div class="me-card-h">
          <h3>外观主题</h3>
          <span class="me-muted">当前：${esc(curTheme.name)}</span>
        </div>
        <div class="me-themes" role="group" aria-label="切换外观主题">
          ${themes.map((t) => `<button type="button" class="me-theme${t.key === curTheme.key ? ' on' : ''}" data-me-theme="${esc(t.key)}" aria-pressed="${t.key === curTheme.key ? 'true' : 'false'}">
            <span class="me-sw me-sw-${esc(t.key)}"><i>${t.key === curTheme.key ? '✓' : ''}</i></span>
            <b>${esc(t.name)}</b>
          </button>`).join('')}
        </div>
      </section>

      <section class="me-card">
        <div class="me-card-h"><h3>常用功能</h3><span class="me-muted">主视图之外的工作台能力</span></div>
        <div class="me-grid">
          ${grid.map((g) => `<button type="button" class="me-gitem" data-me-go="${esc(g.key)}">
            <span class="me-gi"><i class="i-slot" data-icon="${esc(g.icon)}"></i></span>
            <b>${esc(g.title)}</b>
            <small>${esc(g.sub)}</small>
          </button>`).join('')}
        </div>
      </section>

      <section class="me-card">
        <div class="me-card-h"><h3>创作、回顾与设置</h3></div>
        <div class="me-list">
          ${listRows.map((r) => `<button type="button" class="me-row" data-me-go="${esc(r.key)}">
            <span class="me-ri"><i class="i-slot" data-icon="${esc(r.icon)}"></i></span>
            <span class="me-rt"><b>${esc(r.title)}</b><small>${esc(r.sub)}</small></span>
            <i class="i-slot me-chev" data-icon="chev-right"></i>
          </button>`).join('')}
          <button type="button" class="me-row" data-me-allviews="1">
            <span class="me-ri"><i class="i-slot" data-icon="grid"></i></span>
            <span class="me-rt"><b>全部视图</b><small>按分组浏览全部功能视图</small></span>
            <i class="i-slot me-chev" data-icon="chev-right"></i>
          </button>
          <button type="button" class="me-row" data-me-tagdrawer="1">
            <span class="me-ri"><i class="i-slot" data-icon="tag"></i></span>
            <span class="me-rt"><b>视图导航与标签筛选</b><small>打开侧滑导航 / 标签抽屉</small></span>
            <i class="i-slot me-chev" data-icon="chev-right"></i>
          </button>
        </div>
      </section>

      <section class="me-card">
        <div class="me-card-h"><h3>本地数据与备份</h3><span class="me-muted">本机标记 ${Number(c.localMarks || 0)} 条</span></div>
        <div class="me-acts">
          <button type="button" class="me-act" data-me-export-lib="1"><i class="i-slot" data-icon="download"></i>导出文档与大纲备份</button>
          <button type="button" class="me-act" data-me-clear-local="1"><i class="i-slot" data-icon="refresh"></i>清除本机阅读与置顶标记</button>
        </div>
      </section>

      <section class="me-card rt-apk-card" aria-label="安卓 App 安装包下载">
        <details class="rt-details rt-apk-details" open>
          <summary><b>安卓 App 安装包下载</b><span class="me-muted">覆盖安装保留本机数据</span></summary>
          <div class="rt-apk-body">
            <div class="rt-acts">
              <a class="mini primary rt-dl-link" href="./工作台App-1.7-android.apk" download="工作台-android-1.7.apk">${ic('download') || ''}<span>下载工作台 1.7 安装包</span></a>
            </div>
            <p class="rt-note">归档路径：<code>交付/apk/工作台-android-1.7.apk</code>（通过浏览器打开本目录 index.html 时可直接下载）。</p>
          </div>
        </details>
      </section>

      <section class="me-card me-about">
        <div class="me-card-h"><h3>关于工作台 App</h3><span class="me-ver-tag">1.7</span></div>
        <p>定位：Obsidian「工作台 · 三插件合一」的外部配套 App。底部 5 个主入口为 数据 / 时间流 / 文档与大纲 / 健康管理 / 我的；日历与翻阅从「数据」页与侧栏进入。</p>
        <p class="me-muted">缓存外壳 ${esc(c.ver || 'v1.0')} · 镜像只读，不回写仓库 · 数据更新于 ${esc(c.genAtText || '—')}</p>
      </section>
    </div>`
  }

  /**
   * 在大纲离线文档中定位收藏标题对应的绝对行号（0 起）。
   * 优先按「标题精确相等 + 层级一致」匹配，再用祖先标题链、同名出现序号（occurrence）消歧；
   * 文档后来被微调过标题时退到前缀/包含模糊匹配。返回 { absLine, line, text, matched } 或 null。
   */
  function findOutlineTargetLine(doc, bookmark, dv) {
    if (!doc || !bookmark || !dv || typeof dv.buildView !== 'function') return null
    const b = bookmark
    const view = dv.buildView(doc)
    if (!view || !Array.isArray(view.lines) || !view.lines.length) return null
    const rawToc = dv.buildToc(view.lines) || []
    const toc = []
    for (const t of rawToc) {
      const absLine = dv.absAt(view, t.line)
      if (absLine != null) toc.push({ level: Number(t.level) || 1, text: String(t.text || ''), line: t.line, absLine })
    }
    if (!toc.length) return null
    const norm = (s) => String(s || '').replace(/==/g, '').replace(/[*_`~]/g, '').replace(/\s+#+\s*$/, '').replace(/\s+/g, ' ').trim().toLowerCase()
    const title = String(b.title || b.displayName || '').trim()
    if (!title) return null
    const nt = norm(title)
    const exact = toc.filter((t) => norm(t.text) === nt)
    const bLv = Number(b.level) || 0
    const exactLv = bLv ? exact.filter((t) => t.level === bLv) : []
    let pool = exactLv.length ? exactLv : exact
    let matched = 'exact'
    if (!pool.length) {
      const near = toc.filter((t) => { const a = norm(t.text); return a && (a === nt || a.startsWith(nt + ' ') || a.startsWith(nt + '：') || a.startsWith(nt + ':') || a.startsWith(nt)) })
      pool = bLv && near.some((t) => t.level === bLv) ? near.filter((t) => t.level === bLv) : near
      matched = 'fuzzy'
    }
    if (!pool.length) return null
    const chainScore = (idx) => {
      const want = Array.isArray(b.ancestorTitles) ? b.ancestorTitles.map(norm).filter(Boolean) : []
      if (!want.length) return 0
      const curT = toc[idx]
      const got = []
      let maxLv = curT.level - 1
      for (let i = idx - 1; i >= 0 && maxLv >= 1; i--) {
        if (toc[i].level <= maxLv) { got.push(norm(toc[i].text)); maxLv = toc[i].level - 1 }
      }
      got.reverse()
      let s = 0
      const lim = Math.min(want.length, got.length)
      for (let k = 1; k <= lim; k++) {
        if (want[want.length - k] === got[got.length - k]) s = k
        else break // 后缀链必须连续吻合，直接父标题不匹配时不能跨过它去蹭共同祖根
      }
      return s
    }
    let pick = null
    if (pool.length > 1) {
      let bestSc = 0
      let bestItem = null
      for (const p of pool) {
        const sc = chainScore(toc.indexOf(p))
        if (sc > bestSc) { bestSc = sc; bestItem = p }
      }
      if (bestItem && bestSc >= 1) pick = bestItem
    }
    if (!pick) {
      const occ = Math.max(0, Number(b.occurrence) || 0)
      pick = pool[Math.min(occ, pool.length - 1)]
    }
    return { absLine: pick.absLine, line: pick.line, text: pick.text, matched: pool === exact || pool === exactLv ? 'exact' : matched, total: toc.length }
  }

  return {
    DOW_LABELS,
    startOfWeekMs,
    dayStartMs,
    mergeDocs,
    computeDocStats,
    smoothPath,
    weekChartSvg,
    trendGuideHtml,
    fmtRel,
    mePageHtml,
    findOutlineTargetLine,
  }
})
