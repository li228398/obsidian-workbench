/**
 * app-stats.js —— 「详细统计」页渲染层（App 1.6 P2 拆分自 app.js，2027-01-02 · 豆包工作）
 *
 * 沿用 app-pages.js / app-rhythm.js 的 ctx 注入范式：不直接访问 app.js 闭包，
 * 共享状态、统计助手与导航动作全部由 app.js 注入；只导出 renderStats 一个入口。
 * 今日节奏卡的点击提示池仍由 app.js 的 rhythmCardHtml 产出，通过 getRhythmTipPool 实时取值。
 */
;(function () {
  'use strict'
  function create(ctx) {
    const { S, store, views, esc, ic, main, $, filteredBlocks, weeklyWordSeries, activityInfo, lineChartSvg, donutSvg, fmtK, trendSection, themeTrendSection, blockLabel, rhythmCardHtml, getRhythmTipPool, setDateRange, showTrendPop, go, render } = ctx

  function renderStats() {
    // 标签筛选时，统计也只看筛选后的块（文档/文件元信息仍用全局，便于对照）
    const snapForStats = S.tagFilter
      ? { blocks: filteredBlocks(), docs: S.snap.docs, files: S.snap.files }
      : S.snap
    const st = views.buildStats(snapForStats)
    const readN = store.readCount(S.order)
    const readRate = S.order.length ? Math.round(readN / S.order.length * 100) : 0
    const pct = (n, max) => (max ? Math.round(n / max * 100) : 0)

    // 周对比折线 + 活跃度分布（随标签筛选范围变化）
    const wr = weeklyWordSeries(snapForStats.blocks || [])
    const act = activityInfo(snapForStats.blocks || [])
    const lineSvg = lineChartSvg(wr)
    const pieSvg = donutSvg(act.slices)
    const pieLegend = act.slices.length
      ? `<div class="pie-legend">${act.slices.map((s) => `<span class="pie-lg"><i style="background:${s.color}"></i>${s.label} ${s.value}</span>`).join('')}</div>`
      : ''
    const lineSec = `<div class="st-sec"><div class="st-sec-h">高亮字数 · 周对比（本周 vs 上周）</div>
      ${lineSvg}
      <div class="ln-legend"><span class="lg-this">${ic('dot')} 本周</span><span class="lg-last">${ic('dot')} 上周</span><span class="lg-avg">┄ 本周日均 ≈ ${fmtK(wr.avgThis)} 字</span></div>
    </div>`
    const actSec = `<div class="st-sec"><div class="st-sec-h">活跃度分布${S.tagFilter ? '（已按标签筛选）' : ''}</div>
      <div class="st-act">
        <div class="st-act-kpis">
          <div class="st-kpi"><b>${act.monthActive}</b><span>本月活跃天数</span></div>
          <div class="st-kpi"><b>${act.streak}</b><span>连续活跃（天）</span></div>
        </div>
        <div class="st-act-pie">${pieSvg}${pieLegend}<div class="muted st-note">${esc(act.streakNote)}</div></div>
      </div></div>`

    // 总字数：与卡片角标同口径（去空白逐字计数），标签筛选时随筛选变化
    const totalChars = (snapForStats.blocks || []).reduce((n, b) => n + (b.content || '').replace(/\s/g, '').length, 0)
    const fmtBig = (n) => (n >= 10000 ? (n / 10000).toFixed(1).replace(/\.0$/, '') + ' 万' : String(n))

    // 字数分布：每块正文去空白字数分桶（与卡片角标同口径）
    const wcs = (snapForStats.blocks || []).map((b) => (b.content || '').replace(/\s/g, '').length)
    const WC_BUCKETS = [
      { label: '≤50', max: 50 },
      { label: '51–100', max: 100 },
      { label: '101–200', max: 200 },
      { label: '201–500', max: 500 },
      { label: '501–1000', max: 1000 },
      { label: '1000+', max: Infinity },
    ]
    const wcCounts = WC_BUCKETS.map(() => 0)
    for (const n of wcs) {
      let i = WC_BUCKETS.findIndex((bk) => n <= bk.max)
      if (i < 0) i = WC_BUCKETS.length - 1
      wcCounts[i]++
    }
    const wcMax = Math.max(1, ...wcCounts)
    const wcAvg = wcs.length ? Math.round(wcs.reduce((a, b) => a + b, 0) / wcs.length) : 0
    const wcSorted = wcs.slice().sort((a, b) => a - b)
    const wcMed = wcSorted.length ? wcSorted[Math.floor(wcSorted.length / 2)] : 0
    const wcBars = WC_BUCKETS.map((bk, i) => `
      <div class="stbar-row">
        <span class="stbar-label">${bk.label} 字</span>
        <div class="stbar-track"><div class="stbar-fill" style="width:${pct(wcCounts[i], wcMax)}%"></div></div>
        <span class="stbar-num">${wcCounts[i]}</span>
      </div>`).join('')
    const wcSec = `<div class="st-sec"><div class="st-sec-h">字数分布${S.tagFilter ? '（已按标签筛选）' : ''} · 平均 ${wcAvg} 字 · 中位 ${wcMed} 字</div>
      ${wcs.length ? wcBars : '<div class="muted">没有数据</div>'}
      <div class="muted st-note">按每块正文去空白后的字数分桶，用来看长块 / 短块的比例。</div></div>`

    // 增长柱状图：把中间无数据的月份补零，x 轴连续才看得出「增长」
    const monthsFull = (() => {
      const src = st.byMonth
      if (!src.length) return []
      const [y0, m0] = src[0].key.split('-').map(Number)
      const [y1, m1] = src[src.length - 1].key.split('-').map(Number)
      const byKey = new Map(src.map((x) => [x.key, x.count]))
      const out = []
      for (let y = y0, m = m0; ; m++) {
        if (m > 12) { m = 1; y++ }
        const k = `${y}-${String(m).padStart(2, '0')}`
        out.push({ key: k, count: byKey.get(k) || 0 })
        if (y === y1 && m === m1) break
        if (out.length > 600) break   // 防御：异常数据不赌命
      }
      return out
    })()
    const maxMonth = monthsFull.reduce((a, x) => Math.max(a, x.count), 1)
    const monthCols = monthsFull.map((m, i) => {
      const h = m.count ? Math.max(4, Math.round(m.count / maxMonth * 100)) : 0
      const yb = i === 0 || monthsFull[i - 1].key.slice(0, 4) !== m.key.slice(0, 4)
      const mm = Number(m.key.split('-')[1])
      // v39：18 个月全标「N月」在 412px 上会折成「6 / 月」两行还互相压。
      // 只标年份起点 + 每个季度末（3/6/9/12 月），其余留空但占位保高度。
      const showX = yb || mm % 3 === 0
      const xTxt = yb ? m.key.slice(2, 4) + '年' : mm + '月'
      return `<div class="stcol" title="${m.key}：${m.count} 块">
        <div class="stcol-bar">${m.count ? `<div class="stcol-fill" style="height:${h}%"><span class="stcol-v">${m.count}</span></div>` : ''}</div>
        <div class="stcol-x${yb ? ' yb' : ''}${showX ? '' : ' quiet'}">${showX ? xTxt : ''}</div>
      </div>`
    }).join('')
    const monthRange = monthsFull.length ? `${monthsFull[0].key} ~ ${monthsFull[monthsFull.length - 1].key}` : '—'

    const maxTag = st.topTags.reduce((a, x) => Math.max(a, x.count), 1)
    // 复制使用（纯本机 localStorage 统计，与镜像缓存无关；随标签筛选范围变化）
    const scopeIds = new Set((snapForStats.blocks || []).map((b) => b.id))
    const copyEntries = Array.from(store.allCopyCounts().entries()).filter(([id]) => scopeIds.has(id))
    const copyTotal = copyEntries.reduce((n, [, c]) => n + c, 0)
    const copyBlocks = copyEntries.length
    const byIdAll = new Map((S.snap.blocks || []).map((b) => [b.id, b]))
    const copyTop = copyEntries
      .map(([id, c]) => ({ id, c, b: byIdAll.get(id) }))
      .filter((x) => x.b)
      .sort((a, b2) => b2.c - a.c)
      .slice(0, 8)
    const maxCopy = copyTop.reduce((a, x) => Math.max(a, x.c), 1)
    const copyBars = copyTop.length
      ? copyTop.map((x) => `
        <div class="stbar-row" data-goto="${esc(x.id)}" style="cursor:pointer">
          <span class="stbar-label" title="${esc(x.b.title || x.b.fileName || x.id)}">${esc(x.b.title || x.b.theme || x.b.fileName || x.id)}</span>
          <div class="stbar-track"><div class="stbar-fill" style="width:${pct(x.c, maxCopy)}%"></div></div>
          <span class="stbar-num">${ic('copy')} ${x.c}</span>
        </div>`).join('')
      : '<div class="muted">还没有复制记录——在卡片上点「复制」后，这里会出现你的使用统计</div>'
    const tagBars = st.topTags.length
      ? st.topTags.map((t) => `
        <div class="stbar-row">
          <span class="stbar-label">${esc(t.tag)}</span>
          <div class="stbar-track"><div class="stbar-fill" style="width:${pct(t.count, maxTag)}%"></div></div>
          <span class="stbar-num">${t.count}</span>
        </div>`).join('')
      : '<div class="muted">没有标签</div>'

    const maxFile = st.topFiles.reduce((a, x) => Math.max(a, x.count), 1)
    const fileBars = st.topFiles.map((f) => `
      <div class="stbar-row">
        <span class="stbar-label" title="${esc(f.path)}">${esc(f.name)}</span>
        <div class="stbar-track"><div class="stbar-fill" style="width:${pct(f.count, maxFile)}%"></div></div>
        <span class="stbar-num">${f.count}</span>
      </div>`).join('')

    const themeBars = st.topThemes.length
      ? (() => {
          const maxT = st.topThemes.reduce((a, x) => Math.max(a, x.count), 1)
          return st.topThemes.map((t) => `
            <div class="stbar-row">
              <span class="stbar-label">${esc(t.theme)}</span>
              <div class="stbar-track"><div class="stbar-fill" style="width:${pct(t.count, maxT)}%"></div></div>
              <span class="stbar-num">${t.count}</span>
            </div>`).join('')
        })()
      : '<div class="muted">没有主题</div>'

    const STAT_ORDER = ['inbox', 'digested', 'evergreen', 'archived', 'none']
    const statBars = STAT_ORDER.map((k) => {
      const n = st.status[k] || 0
      return `<div class="ststat"><span class="ststat-l">${esc(st.STATUS_LABEL[k])}</span>
        <span class="ststat-bar"><i style="width:${pct(n, st.total)}%"></i></span>
        <span class="ststat-n">${n}</span></div>`
    }).join('')

    const trendSec = trendSection(snapForStats.blocks || [], S.trendN || 30)
    const themeSec = themeTrendSection(snapForStats.blocks || [])

    // 高频使用卡（v36）：全局 + 本机两个数并排摊开，**不做加法** ——
    // 本机事件可能已被插件合并进全局值，相加就是重复计数。
    // 排序取两者较大值：已合并的不虚高，刚复制还没合并的也不会沉底。
    const citeLog = store.loadCiteLog()
    const modeCount = (m) => citeLog.filter((x) => x.mode === m).length

    // 本机口径有两个来源，缺一个就会少算（v36 只读了事件台账，把回复借用漏了 —— v24 抓到）：
    //   ① hlb:cite 事件台账：复制正文 / 复制写作区 / 回复里点引用
    //   ② 回复分析判定的「借了谁」：存在 replies[].src 里，由 citeStats 派生
    // 同一动作可能两边都记，所以同 id 取较大值，**不相加**。
    const localStat = new Map()   // id → { n, lastTs }
    const bump = (id, ts) => {
      if (!id) return
      const cur = localStat.get(id) || { n: 0, lastTs: 0 }
      cur.n++
      const t = Number(ts) || 0
      if (t > cur.lastTs) cur.lastTs = t
      localStat.set(id, cur)
    }
    for (const x of citeLog) bump(x && x.id, x && x.ts)
    for (const c of store.topCited(9999)) {
      const cur = localStat.get(c.id) || { n: 0, lastTs: 0 }
      cur.n = Math.max(cur.n, c.n || 0)
      if ((c.lastTs || 0) > cur.lastTs) cur.lastTs = c.lastTs || 0
      localStat.set(c.id, cur)
    }
    const usedIds = new Set([...localStat.keys()].filter((id) => S.byId.has(id)))
    const usedPct = st.total ? Math.round(usedIds.size / st.total * 100) : 0
    const useRows = []
    for (const b of (S.snap.blocks || [])) {
      if (!b || !b.id) continue
      const m = b.meta || {}
      const g = Number(m.usageCount) || 0
      const gLast = Number(m.lastUsedAt) || 0
      const loc = localStat.get(b.id) || { n: 0, lastTs: 0 }
      if (!g && !loc.n) continue
      useRows.push({
        id: b.id, g, gLast, l: loc.n, lLast: loc.lastTs,
        score: Math.max(g, loc.n), last: Math.max(gLast, loc.lastTs),
      })
    }
    useRows.sort((a, b) => b.score - a.score || b.last - a.last)
    const citeList = useRows.slice(0, 10)
    const citeMax = citeList.length ? Math.max(1, citeList[0].score) : 1
    const useLabel = (c) => (c.g && c.l ? `${c.g} 全局 · ${c.l} 本机` : c.g ? `${c.g} 全局` : `${c.l} 本机`)
    const citeSec = citeList.length ? `<div class="st-sec"><div class="st-sec-h">高频使用卡 · Top ${citeList.length}</div>
      ${citeList.map((c, i) => `<div class="stbar-row stcite" data-goto="${esc(c.id)}">
        <span class="stbar-label"><i class="stcite-r">${i + 1}</i>${esc(blockLabel(c.id))}</span>
        <div class="stbar-track"><div class="stbar-fill" style="width:${Math.max(6, Math.round(c.score / citeMax * 100))}%"></div></div>
        <span class="stbar-num">${useLabel(c)}</span>
      </div>`).join('')}
      <div class="muted st-note"><b>全局</b> = 插件按（草稿 · 卡片 · 模式）重算后随快照发布，可能滞后；<b>本机</b> = 这台设备复制/引用的记录，含还没合并进插件的部分。两者不叠加，柱子按较大值排。</div>
      <div class="muted st-note">本机动作分布：复制正文 ${modeCount('copy')} 次 · 复制写作区 ${modeCount('draft')} 次 · 回复引用 ${modeCount('quote')} 次。</div></div>` : ''

    // 写作区（v26）：把「我到底用过哪些卡」变成看得见的数字，而不是凭印象
    const dft = store.loadDraft()
    const dftChars = dft.text.replace(/\s/g, '').length
    const dftSec = (dft.src.length || dftChars) ? `<div class="st-sec"><div class="st-sec-h">写作区</div>
      <div class="st-kpis st-kpis4">
        <div class="st-kpi"><b>${dft.src.length}</b><span>来源卡片</span></div>
        <div class="st-kpi"><b>${dftChars}</b><span>草稿字数</span></div>
        <div class="st-kpi"><b>${usedIds.size}</b><span>用过的卡</span></div>
        <div class="st-kpi"><b>${usedPct}%</b><span>库内使用率</span></div>
      </div>
      <div class="muted">还有 ${Math.max(0, st.total - usedIds.size)} 张卡从没被复制或引用过。${dft.copiedAt ? `上次整份复制：${esc(views.fmtDate(dft.copiedAt))}。` : ''}</div>
      <div class="st-note-row"><button class="mini" data-go-draft="1">去写作区</button></div></div>` : ''

    const rhythmHtml = rhythmCardHtml(snapForStats.blocks || [], st)
    // v1.4：首屏先给数字。原来「今日节奏」插画卡在最上面，六张 KPI 全被推到
    // 第一屏之外 —— 进来想看统计的人得先滑过一张画。节奏卡挪到 KPI 与进度条之后。
    main().innerHTML = `<div class="stats">
      <div class="st-cards">
        <div class="st-kpi"><b>${st.total}</b><span>高亮块</span></div>
        <div class="st-kpi"><b>${fmtBig(totalChars)}</b><span>总字数</span></div>
        <div class="st-kpi"><b>${st.docs}</b><span>文档</span></div>
        <div class="st-kpi"><b>${copyTotal}</b><span>复制次数</span></div>
        <div class="st-kpi"><b>${st.distinctDays}</b><span>有内容的天</span></div>
        <div class="st-kpi"><b>${st.spanDays}</b><span>跨度天</span></div>
      </div>
      <div class="st-prog">
        <div class="st-prog-head"><span>已读进度</span><b>${readN}/${S.order.length} · ${readRate}%</b></div>
        <div class="st-prog-bar"><i style="width:${readRate}%"></i></div>
      </div>
      ${rhythmHtml}
      ${trendSec}
      ${themeSec}
      <div class="st-sec"><div class="st-sec-h">复制使用 · 共 ${copyTotal} 次 / ${copyBlocks} 张卡片${S.tagFilter ? '（已按标签筛选）' : ''}</div>
        ${copyBars}
        <div class="muted st-note">只统计本机 App 内的复制，不写入「高亮块镜像」，换设备不互通。</div></div>
      ${citeSec}
      ${dftSec}
      <div class="st-sec"><div class="st-sec-h">高亮块增长 · ${esc(monthRange)}${S.tagFilter ? '（已按标签筛选）' : ''}</div>
        <div class="stcols">${monthCols || '<div class="muted">没有数据</div>'}</div></div>
      ${wcSec}
      ${lineSec}
      ${actSec}
      <div class="st-sec"><div class="st-sec-h">消化状态</div>${statBars}</div>
      <div class="st-sec"><div class="st-sec-h">热门标签 · Top ${st.topTags.length}</div>${tagBars}</div>
      ${st.topThemes.length ? `<div class="st-sec"><div class="st-sec-h">主题分布 · Top ${st.topThemes.length}</div>${themeBars}</div>` : ''}
      <div class="st-sec"><div class="st-sec-h">高产文档 · Top ${st.topFiles.length}</div>${fileBars}</div>
    </div>`
    // 今日节奏卡：点水面翻一条提示（纯本机内存，不落盘、不弹浮层）
    const rhyScene = $('rhy-scene')
    if (rhyScene) {
      let ri = 0
      const flip = () => {
        const tip = $('rhy-tip')
        const tips = getRhythmTipPool()
        if (!tip || !tips.length) return
        tip.textContent = tips[ri % tips.length]
        ri++
        tip.classList.remove('pop'); void tip.offsetWidth; tip.classList.add('pop')
      }
      rhyScene.onclick = flip
      rhyScene.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); flip() } }
    }
    // 复制 Top 行点击 → 块详情
    main().querySelectorAll('[data-goto]').forEach((r) => {
      r.onclick = () => go('#/block/' + encodeURIComponent(r.getAttribute('data-goto')))
    })
    // 趋势区间切换（30 / 90 天）
    main().querySelectorAll('[data-trend]').forEach((b) => {
      b.onclick = () => { S.trendN = Number(b.getAttribute('data-trend')) || 30; render(); }
    })
    // 点折线上的点 → 只看那天（沿用日历/热力图同一套 dateRange）
    main().querySelectorAll('.sp-hit[data-day]').forEach((c) => {
      c.onclick = () => setDateRange(c.getAttribute('data-day'), c.getAttribute('data-day'))
    })
    // 主题趋势：粒度 / 口径 / 聚焦 / 点选区间
    main().querySelectorAll('[data-gran]').forEach((b) => {
      b.onclick = () => {
        const g = b.getAttribute('data-gran') === 'quarter' ? 'quarter' : 'month'
        if (g === S.trendGran) return
        S.trendGran = g
        S.trendFocus = ''            // 粒度变了，原来聚焦的那条可能已不存在
        render()
      }
    })
    main().querySelectorAll('[data-tmode]').forEach((b) => {
      b.onclick = () => {
        const m = b.getAttribute('data-tmode') === 'ratio' ? 'ratio' : 'count'
        if (m === S.trendMode) return
        S.trendMode = m
        render()
      }
    })
    main().querySelectorAll('[data-focus]').forEach((b) => {
      b.onclick = () => {
        const name = b.getAttribute('data-focus')
        S.trendFocus = S.trendFocus === name ? '' : name
        render()
      }
    })
    main().querySelectorAll('.tl-hit[data-period]').forEach((c) => {
      c.onclick = (e) => { e.stopPropagation(); showTrendPop(c) }
    })
    // 统计页 → 写作区
    main().querySelectorAll('[data-go-draft]').forEach((b) => { b.onclick = () => go('#/draft') })
  }

    return { renderStats }
  }
  window.HL = window.HL || {}
  window.HL.appStats = { create }
})()
