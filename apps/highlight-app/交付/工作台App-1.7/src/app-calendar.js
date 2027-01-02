/**
 * app-calendar.js —— 日历 / 热力页渲染层（App 1.7 P2 拆分自 app.js，2027-01-02 · 豆包工作）
 *
 * 沿用 app-pages.js / app-stats.js 的 ctx 注入范式：不直接访问 app.js 闭包，
 * 共享状态、日期助手与挂载动作全部由 app.js 注入；只导出 renderCalendar 一个入口。
 * 年度热力的滚动位置缓存 calHeatScroll 仅服务本视图，随渲染层一起迁入本模块。
 */
;(function () {
  'use strict'
  function create(ctx) {
    const {
      S, views, esc, ic, main, filteredBlocks, dataLibrary, renderHeatBody, calYearList,
      calMonthStats, calYearHeroHtml, calYearStats, ymLabel, pad2, dayBucket, calDayPanel,
      calHeroHtml, ymOf, calShift, calShiftDay, bindCalDayPanel, bindCalExtras,
      mountUnits, bindCards, openReverseCenter, render,
    } = ctx
    let calHeatScroll = null            // v2.6 年度热力滚动位置（null = 停在最右/最近）

    function renderCalendar() {
      // 按日聚合（尊重标签筛选）
      const byDay = new Map()
      for (const b of filteredBlocks()) {
        const k = views.dayKey(views.blockCreatedAt(b))
        if (!byDay.has(k)) byDay.set(k, [])
        byDay.get(k).push(b)
      }
  
      const [y, m] = S.calYm.split('-').map(Number)
      const first = new Date(y, m - 1, 1)
      const daysInMonth = new Date(y, m, 0).getDate()
      const offset = (first.getDay() + 6) % 7          // 周一开始：周日(0) → 6
      const cells = []
      const prevDays = new Date(y, m - 1, 0).getDate()
      for (let i = offset - 1; i >= 0; i--) cells.push({ d: prevDays - i, out: true })
      for (let d = 1; d <= daysInMonth; d++) cells.push({ d })
      let nd = 1
      while (cells.length % 7 !== 0) cells.push({ d: nd++, out: true })
  
      const todayKey = views.dayKey(Date.now())
      const monthN = Array.from(byDay.keys()).filter((k) => k.startsWith(S.calYm + '-'))
        .reduce((n, k) => n + byDay.get(k).length, 0)
  
      const modeSeg = `<span class="cal-mode">
          <button data-mode="grid" class="${S.calMode === 'grid' ? 'on' : ''}">月历</button>
          <button data-mode="heat" class="${S.calMode === 'heat' ? 'on' : ''}">热力</button>
        </span>`
      const y0 = Number(S.calYm.split('-')[0])
  
      // flomo 风格年度热力图（v2.6：可切换摘录热力 / 创作热力，双数据源共用同一窗口）
      if (S.calMode === 'heat') {
        const heatSource = S.heatSource === 'create' ? 'create' : 'read'
        const rcData = dataLibrary().reverseCreation
        let heatByDay = byDay
        if (heatSource === 'create') {
          const createMap = new Map()
          if (rcData) {
            for (const d of rcData.daily) {
              const n = Math.max(0, Number(d.clips) || 0) + Math.max(0, Number(d.artifacts) || 0) + Math.max(0, Number(d.used) || 0)
              if (n > 0) createMap.set(d.date, new Array(n))
            }
          }
          heatByDay = createMap
        }
        const heat = renderHeatBody(heatByDay, heatSource, rcData)
        const srcSeg = `<span class="cal-src" role="group" aria-label="热力数据源">
            <button data-heatsource="read" class="${heatSource === 'read' ? 'on' : ''}" aria-pressed="${heatSource === 'read'}">摘录热力</button>
            <button data-heatsource="create" class="${heatSource === 'create' ? 'on' : ''}" aria-pressed="${heatSource === 'create'}">创作热力</button>
          </span>`
        const rcMissing = heatSource === 'create' && !rcData
          ? `<div class="heat-rc-missing">${ic('spark')}<span>镜像里还没有反向创作数据；在 Obsidian 打开一次反向创作中心并导出镜像后，这里会出现创作热力。</span><button data-heatsource-open="1">打开反向创作中心</button></div>`
          : ''
        // v40：热力图原来只有一片小方格，补一张同窗口口径的「一年足迹」
        main().innerHTML = `<div class="cal-head cal-head-heat">
            <span class="cal-title">${heatSource === 'create' ? '近一年创作热力' : '近一年热力'}</span>
            <span class="cal-head-tools">${srcSeg}${modeSeg}</span>
          </div>` + calYearHeroHtml(calYearStats(heatByDay), heatSource) + rcMissing + heat.grid + (heat.panel ? heat.panel.bar : heat.tip)
        main().querySelectorAll('[data-mode]').forEach((b) => {
          b.onclick = () => { S.calMode = b.getAttribute('data-mode'); render() }
        })
        main().querySelectorAll('[data-heatsource]').forEach((b) => {
          b.onclick = () => { S.heatSource = b.getAttribute('data-heatsource') === 'create' ? 'create' : 'read'; S.calDay = ''; calHeatScroll = null; render() }
        })
        const hsOpen = main().querySelector('[data-heatsource-open]')
        if (hsOpen) hsOpen.onclick = openReverseCenter
        // v2.6：年度热力默认停在最右（最近一周），否则窄屏/小宽度下先看到去年的空白，
        // 会误以为没有数据；点日期重渲染时保持用户当前滚动位置。切数据源时回到最右。
        const heatScroller = main().querySelector('.heat')
        if (heatScroller) {
          heatScroller.scrollLeft = calHeatScroll == null ? heatScroller.scrollWidth : calHeatScroll
          heatScroller.addEventListener('scroll', () => { calHeatScroll = heatScroller.scrollLeft }, { passive: true })
        }
        bindCalDayPanel(heatByDay)
        bindCalExtras()
        if (heat.panel && heat.panel.units.length) mountUnits(main(), heat.panel.units)
        bindCards()
        return
      }
  
      // v30 · P3-05：年份快跳 —— 原来回到 6 月要连点 4 次 ‹，
      // 现在标题本身可点，列出「有数据的年份 + 当前年」，一步到位。
      const yearList = calYearList(byDay)
      const stats = calMonthStats(byDay, S.calYm)
      const allDayKeys = [...byDay.keys()].filter((k) => byDay.get(k) && byDay.get(k).length).sort()
      const latestKey = allDayKeys.length ? allDayKeys[allDayKeys.length - 1] : ''
      const latestBtn = latestKey
        ? `<button class="cal-latest" data-callatest="${latestKey}" title="跳到最近一次落笔：${latestKey}">最近落笔 ${latestKey.slice(5).replace('-', '/')}</button>`
        : ''
      const diffTxt = stats.diff > 0 ? ` · 比上月 <b class="up">+${stats.diff}</b> 块`
        : stats.diff < 0 ? ` · 比上月 <b class="down">-${-stats.diff}</b> 块` : ' · 与上月持平'
      const head = `<div class="cal-head">
          <button class="cal-nav" data-cal="-1" aria-label="上个月">${ic('chev-left')}</button>
          <button class="cal-title cal-title-btn" data-calpick="1" aria-haspopup="true" aria-expanded="${S.calYearPick ? 'true' : 'false'}">${ymLabel(S.calYm)}${ic('chev-down', 'cal-chev')}</button>
          <button class="cal-nav" data-cal="1" aria-label="下个月">${ic('chev-right')}</button>
          <span class="cal-head-sp"></span>
          <button class="cal-today" data-cal="0">今天</button>
          ${modeSeg}
        </div>
        ${S.calYearPick ? `<div class="cal-years">${yearList.map((y) =>
          `<button class="cal-year${y.y === y0 ? ' on' : ''}${y.n ? '' : ' empty'}" data-calyear="${y.y}" title="${y.y} 年${y.n ? ` · ${y.n} 块` : ' · 无数据'}">${y.y}${y.n ? `<i>${y.n}</i>` : ''}</button>`).join('')}</div>` : ''}
        <div class="cal-sum"><span>本月 <b>${monthN}</b> 块 · 活跃 <b>${stats.active}</b> 天${monthN ? diffTxt : ' · 点「今天」或翻月看看'}</span>${latestBtn}</div>`
  
      const wd = ['一', '二', '三', '四', '五', '六', '日']
        .map((w) => `<div class="cal-wd">${w}</div>`).join('')
      // v30 · P3-05：月历格子走跟热力图同一套 5 档色深（dayBucket），
      // 数字保留（角标形式），但底色跟着档位加深，密度一眼可读。
      const grid = cells.map((c, ci) => {
        if (c.out) return `<div class="cal-cell out" aria-hidden="true"><span class="d">${c.d}</span></div>`
        const key = `${S.calYm}-${pad2(c.d)}`
        const n = byDay.has(key) ? byDay.get(key).length : 0
        const cls = ['cal-cell']
        if (ci % 7 >= 5) cls.push('wknd')
        if (n) cls.push('has', 'cal-lv' + dayBucket(n))
        if (n && c.d === stats.peakDay) cls.push('peak')
        if (key === todayKey) cls.push('today')
        if (key === S.calDay) cls.push('sel')
        const barW = n ? Math.max(18, Math.round(n / Math.max(1, stats.maxN) * 100)) : 0
        return `<div class="${cls.join(' ')}" data-day="${key}" role="gridcell" aria-selected="${key === S.calDay}" aria-label="${c.d} 日，${n} 块${n && c.d === stats.peakDay ? '，本月最多' : ''}" title="${key} · ${n} 块">
            <span class="d">${c.d}</span>${n ? `<span class="n">${n}</span>` : ''}${n ? `<i class="cal-bar" style="width:${barW}%"></i>` : ''}
          </div>`
      }).join('')
  
      const panel = calDayPanel(byDay)   // { bar, units } | null
      const board = `<section class="cal-board" aria-label="${esc(ymLabel(S.calYm))}日期表">
          <div class="cal-grid" role="grid" tabindex="0" aria-label="${esc(ymLabel(S.calYm))}月历，方向键移动，回车查看当天">${wd}${grid}</div>
          <div class="cal-board-foot">
            <div class="cal-legend"><span>少</span>${[1, 2, 3, 4].map((i) => `<i class="cal-lg cal-lv${i}"></i>`).join('')}<span>多</span></div>
            <span class="cal-kbd-hint">方向键选日 · 回车展开</span>
          </div>
        </section>`
  
      main().innerHTML = head +
        `<div class="cal-layout">${board}<div class="cal-side">${calHeroHtml(stats, S.calYm, byDay)}</div></div>` +
        (panel ? panel.bar : `<div class="muted cal-tip">点一个日期，看那天的高亮块；${monthN ? '底色越深 = 当天块数越多' : '翻个月看看'}</div>`)
  
      // 月历/热力 切换（必须在 main().innerHTML 之后绑定，否则按钮被替换后绑定丢失）
      main().querySelectorAll('[data-mode]').forEach((b) => {
        b.onclick = () => { S.calMode = b.getAttribute('data-mode'); render() }
      })
  
      main().querySelectorAll('[data-cal]').forEach((b) => {
        b.onclick = () => {
          const v = parseInt(b.getAttribute('data-cal'), 10)
          if (v === 0) { S.calYm = ymOf(Date.now()); S.calDay = views.dayKey(Date.now()); render() }
          else calShift(v)
        }
      })
      // v2.1 · 日历键盘导航：方向键逐日 / 上下周，Home/End 月初月末，PageUp/PageDown 翻月
      const calGridEl = main().querySelector('.cal-grid')
      if (calGridEl) {
        calGridEl.onkeydown = (e) => {
          const k = e.key
          const navKeys = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown', 'Enter', ' ']
          if (!navKeys.includes(k)) return
          e.preventDefault()
          let cur = (S.calDay && S.calDay.startsWith(S.calYm + '-')) ? S.calDay
            : (todayKey.startsWith(S.calYm + '-') ? todayKey : `${S.calYm}-01`)
          let next = cur
          if (k === 'ArrowLeft') next = calShiftDay(cur, -1)
          else if (k === 'ArrowRight') next = calShiftDay(cur, 1)
          else if (k === 'ArrowUp') next = calShiftDay(cur, -7)
          else if (k === 'ArrowDown') next = calShiftDay(cur, 7)
          else if (k === 'Home') next = `${S.calYm}-01`
          else if (k === 'End') next = `${S.calYm}-${pad2(daysInMonth)}`
          else if (k === 'PageUp' || k === 'PageDown') {
            const [cy, cm] = cur.split('-').map(Number)
            const nd = new Date(cy, cm - 1 + (k === 'PageUp' ? -1 : 1), 1)
            const last = new Date(nd.getFullYear(), nd.getMonth() + 1, 0).getDate()
            next = `${ymOf(nd.getTime())}-${pad2(Math.min(Number(cur.slice(8)), last))}`
          } else if (k === 'Enter' || k === ' ') {
            if (S.calDay === cur) { S.calDay = ''; render(); return }
            next = cur
          }
          S.calDay = next
          S.calYm = next.slice(0, 7)
          render()
          const g = main().querySelector('.cal-grid')
          if (g) g.focus()
        }
      }
      // 一键跳到最近一次落笔
      main().querySelectorAll('[data-callatest]').forEach((b) => {
        b.onclick = () => {
          const k = b.getAttribute('data-callatest')
          S.calYm = k.slice(0, 7)
          S.calDay = k
          render()
          window.scrollTo(0, 0)
        }
      })
      // v30 · P3-05：年份快跳
      main().querySelectorAll('[data-calpick]').forEach((b) => {
        b.onclick = () => { S.calYearPick = !S.calYearPick; render() }
      })
      main().querySelectorAll('[data-calyear]').forEach((b) => {
        b.onclick = () => {
          const y = parseInt(b.getAttribute('data-calyear'), 10)
          if (!y) return
          // 跳到该年：保留当前月；该年该月没数据就落在该年第一个有数据的月
          const want = S.calYm.split('-')[1]
          const has = byDay.has(`${y}-${want}`)
          if (!has) {
            const months = [...byDay.keys()].filter((k) => k.startsWith(String(y) + '-')).map((k) => k.slice(5)).sort()
            S.calYm = months.length ? `${y}-${months[0]}` : `${y}-${want}`
          } else {
            S.calYm = `${y}-${want}`
          }
          S.calDay = ''
          S.calYearPick = false
          render()
        }
      })
      main().querySelectorAll('[data-calclose]').forEach((b) => {
        b.onclick = () => { S.calDay = ''; render() }
      })
      bindCalDayPanel(byDay)
      bindCalExtras()
      // 某天的块也可能很多（比如一天标了 200 条）→ 走窗口化
      if (panel && panel.units.length) mountUnits(main(), panel.units)
      bindCards()
    }
  
    return { renderCalendar }
  }
  window.HL = window.HL || {}
  window.HL.appCalendar = { create }
})()
