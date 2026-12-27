/**
 * linechart.js —— 统计页「主题趋势」多系列折线（v25）
 *
 * 为什么要单独成模块：这是 App 里第一张**多系列**图（此前全是单线 spark）。
 * 分桶 / 取值 / 坐标三个环节都容易出错，而它们全是纯函数，
 * 拆出来就能在回归里直接喂假数据断言，不必先渲染 DOM。
 *
 * 三条硬约定（都来自踩过的坑）：
 *   1. 0 和「没数据」不是一回事：某期一块都没有 → null（断线），
 *      某期有块但这个主题是 0 → 0（老老实实落在基线上）。
 *   2. Y 上限必须是整数刻度：step = ceil(rawMax/3)，max = step*3。
 *      直接用 niceMax 会得到 0/3.3/6.7/10 这种刻度，手机上没法读。
 *   3. 颜色不跟主题走（--accent）：多系列必须彼此可分，且三套主题下都要能看，
 *      所以用一组固定低饱和色，不参与主题换肤。
 */
;(function (root, factory) {
  const api = factory()
  if (typeof module === 'object' && module.exports) module.exports = api
  root.HL = Object.assign(root.HL || {}, { linechart: api })
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict'

  const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ESC[c])

  // 莫兰迪色板（v26 用户要求：所有主题都不用偏亮的颜色）。
  // 灰调、低饱和、彼此靠明度差而不是色相尖叫来区分；
  // 三套主题下都不刺眼，也不会把纸感的背景压垮。
  const COLORS = ['#B4807A', '#B89A73', '#7B90A6', '#948CAB', '#79977F', '#7F9DA0', '#B18D9B', '#9A8C7E']
  const OTHER = '其他'
  // 「其他」是杂项，不该跟真主题抢眼：固定中性灰，且不参与调色板轮转
  const OTHER_COLOR = '#969B96'

  const pad2 = (n) => String(n).padStart(2, '0')
  const ymd = (d) => d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate())

  /** 整数友好刻度：3 段，每段 step，上限 step*3 */
  function niceStep(rawMax) {
    const v = Math.max(1, Math.ceil(rawMax / 3))
    return v
  }

  /**
   * 按「月 / 季」分桶
   * @param {{blocks:Array, gran?:'month'|'quarter', n?:number, maxSeries?:number,
   *          tsOf?:(b:any)=>number, themeOf?:(b:any)=>string, now?:number, mode?:'count'|'ratio'}} opts
   * @returns {{periods:Array, series:Array, mode:string, gran:string, empty:boolean}}
   */
  function build(opts) {
    const o = opts || {}
    const blocks = Array.isArray(o.blocks) ? o.blocks : []
    const gran = o.gran === 'quarter' ? 'quarter' : 'month'
    const span = gran === 'quarter' ? 3 : 1
    const defN = gran === 'quarter' ? 8 : 12
    const n = Math.max(2, Math.min(24, Number(o.n) || defN))
    const maxSeries = Math.max(1, Number(o.maxSeries) || 5)
    const mode = o.mode === 'ratio' ? 'ratio' : 'count'
    const tsOf = typeof o.tsOf === 'function' ? o.tsOf : (b) => (b && Number(b.createdAt)) || 0
    const themeOf = typeof o.themeOf === 'function' ? o.themeOf : (b) => (b && b.theme) || ''

    const now = o.now != null ? new Date(o.now) : new Date()
    const base = new Date(now.getFullYear(), now.getMonth(), 1)
    // 季粒度必须先把「本期」对齐到 1/4/7/10 月，否则 new Date(y, -11, 1) 这种负数月份
    // 回退出来的起点会错开一个月，分组边界落在 2/5/8/11 月 —— 10 月的块会被算进 Q3。
    const aligned = gran === 'quarter'
      ? new Date(base.getFullYear(), Math.floor(base.getMonth() / 3) * 3, 1)
      : base
    const first = new Date(aligned.getFullYear(), aligned.getMonth() - (n - 1) * span, 1)

    const periods = []
    for (let i = 0; i < n; i++) {
      const s = new Date(first.getFullYear(), first.getMonth() + i * span, 1)
      const e = new Date(s.getFullYear(), s.getMonth() + span, 0)
      const q = Math.floor(s.getMonth() / 3) + 1
      periods.push({
        key: gran === 'quarter' ? s.getFullYear() + '-Q' + q : s.getFullYear() + '-' + pad2(s.getMonth() + 1),
        label: gran === 'quarter' ? String(s.getFullYear()).slice(2) + 'Q' + q : String(s.getFullYear()).slice(2) + '/' + pad2(s.getMonth() + 1),
        from: ymd(s), to: ymd(e),
        total: 0,
      })
    }

    const y0 = first.getFullYear()
    const m0 = first.getMonth()
    const periodOf = (ms) => {
      if (!ms) return -1
      const d = new Date(ms)
      const diff = (d.getFullYear() - y0) * 12 + (d.getMonth() - m0)
      if (diff < 0) return -1
      const i = Math.floor(diff / span)
      return i >= 0 && i < n ? i : -1
    }

    // 1) 先按主题 × 期累加（同时顺手把每期总量数出来）
    const raw = new Map()
    for (const b of blocks) {
      const i = periodOf(tsOf(b))
      if (i < 0) continue
      periods[i].total++
      const t = String(themeOf(b) || '').trim()
      if (!t) continue                       // 没写主题的块只进 total（占比分母要算它），不单独成线
      if (!raw.has(t)) raw.set(t, new Int32Array(n))
      raw.get(t)[i]++
    }

    // 2) 主题排名取 Top N，剩下的并成「其他」——宁可合并，也不要画出八条没法分辨的线
    const names = Array.from(raw.keys()).sort((a, b) => {
      const sa = sum(raw.get(a)), sb = sum(raw.get(b))
      return sb - sa || a.localeCompare(b)
    })
    const keep = names.slice(0, maxSeries)
    const rest = names.slice(maxSeries)
    const series = keep.map((name, i) => ({
      name, color: COLORS[i % COLORS.length], total: sum(raw.get(name)), vals: [],
    }))
    if (rest.length) {
      const acc = new Int32Array(n)
      for (const name of rest) { const c = raw.get(name); for (let i = 0; i < n; i++) acc[i] += c[i] }
      series.push({ name: OTHER, color: OTHER_COLOR, total: sum(acc), vals: [], merged: rest })
      raw.set(OTHER, acc)
    }

    // 3) 出值：整期无数据 → null；有数据但该主题为 0 → 0
    //    占比模式还多一条：当期总量太少时占比没有意义（1 块就是 100%，会把整张图拽到顶格），
    //    这种情况按「没数据」处理（null），并在 tiny 里把这些期标出来供说明文字用。
    const ratioMin = mode === 'ratio' ? Math.max(2, Number(o.ratioMin) || 3) : 0
    const tiny = []
    for (const s of series) {
      const cnt = raw.get(s.name)
      s.vals = periods.map((p, i) => {
        if (!p.total) return null
        if (mode === 'ratio') {
          if (p.total < ratioMin) { if (tiny.indexOf(i) < 0) tiny.push(i); return null }
          return Math.round(cnt[i] / p.total * 1000) / 10
        }
        return cnt[i]
      })
    }
    series.sort((a, b) => b.total - a.total)
    // 排序会打乱颜色与主题的绑定：重排后再按最终顺序重新分配，保证「同屏颜色稳定」
    let ci = 0
    for (const s of series) s.color = s.name === OTHER ? OTHER_COLOR : COLORS[ci++ % COLORS.length]

    const empty = !periods.some((p) => p.total > 0)
    return { periods, series, mode, gran, empty, n, tiny: tiny.sort((a, b) => a - b), ratioMin }
  }

  function sum(arr) { let n = 0; for (let i = 0; i < arr.length; i++) n += arr[i]; return n }

  /**
   * 数据 → SVG
   * @param {object} data build() 的返回
   * @param {{focus?:string, h?:number}} opt focus = 只画这一条（此时给每个点标数值）
   */
  function svgOf(data, opt) {
    const o = opt || {}
    const P = (data && data.periods) || []
    let S = (data && data.series) || []
    if (!P.length) return ''
    const focus = o.focus && S.some((s) => s.name === o.focus) ? o.focus : ''
    if (focus) S = S.filter((s) => s.name === o.focus)
    if (!S.length) return ''

    const ratio = data.mode === 'ratio'
    const n = P.length
    const W = 400
    const H = o.h || 206
    // padT 留 22：峰值点往往贴着顶格，标签往上标就会被裁掉半截
    const padL = 34, padR = 16, padT = 22, padB = 22
    const iw = W - padL - padR
    const ih = H - padT - padB

    const all = []
    for (const s of S) for (const v of s.vals) if (v != null) all.push(v)
    const rawMax = all.length ? Math.max.apply(null, all) : 1
    const step = ratio ? 25 : niceStep(rawMax)
    const max = ratio ? 100 : step * 3

    const X = (i) => padL + (n > 1 ? iw * i / (n - 1) : iw / 2)
    const Y = (v) => padT + ih - ih * Math.min(1, Math.max(0, v / max))

    // 网格 + Y 轴刻度（0 / 1/3 / 2/3 / 满格）
    let grid = ''
    for (let k = 0; k <= 3; k++) {
      const v = max * k / 3
      const y = Y(v).toFixed(1)
      grid += `<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" class="tl-grid${k === 0 ? ' tl-base' : ''}"/>`
      grid += `<text x="${padL - 6}" y="${(Number(y) + 3.2).toFixed(1)}" text-anchor="end" class="tl-yl">${ratio ? Math.round(v) + '%' : Math.round(v)}</text>`
    }

    // X 轴标签：点多时隔一个标一个，末点必标；末点靠右对齐，否则会顶出画布
    const every = n > 10 ? 2 : 1
    let xl = ''
    for (let i = 0; i < n; i++) {
      if (i % every !== 0 && i !== n - 1) continue
      if (i !== 0 && i !== n - 1 && n - 1 - i < every) continue   // 末点前留白，避免和末点标签挤
      const last = i === n - 1
      xl += `<text x="${X(i).toFixed(1)}" y="${H - 6}" text-anchor="${last ? 'end' : i === 0 ? 'start' : 'middle'}" class="tl-xl">${esc(P[i].label)}</text>`
    }

    // 折线：逐段连，null 处断开
    let paths = ''
    let dots = ''
    for (const s of S) {
      let run = []
      const dash = s.name === OTHER ? ' stroke-dasharray="6 4"' : ''
      const flush = () => {
        if (run.length > 1) paths += `<polyline points="${run.join(' ')}" class="tl-line" stroke="${s.color}"${dash}/>`
        else if (run.length === 1) {
          const [x, y] = run[0].split(',')
          dots += `<circle cx="${x}" cy="${y}" r="2.1" fill="${s.color}"/>`
        }
        run = []
      }
      s.vals.forEach((v, i) => {
        if (v == null) { flush(); return }
        run.push(X(i).toFixed(1) + ',' + Y(v).toFixed(1))
      })
      flush()
      // 点 + 手指热区（r=9 透明，手机上一根手指就是 40px 宽，2.5px 的点根本点不中）
      s.vals.forEach((v, i) => {
        if (v == null) return
        const cx = X(i).toFixed(1), cy = Y(v).toFixed(1)
        dots += `<circle cx="${cx}" cy="${cy}" r="2.7" fill="${s.color}" stroke="var(--panel)" stroke-width="1"/>`
        // data-* 是「点开气泡」的全部输入（v28）：视图层不再回头翻 data 对象，
        // 点一次就知道是哪一期、哪个主题、多少、当期总数多少 —— 也方便回归直接断言。
        dots += `<circle cx="${cx}" cy="${cy}" r="9" class="tl-hit" fill="transparent"
          data-period="${esc(P[i].from)}" data-to="${esc(P[i].to)}" data-name="${esc(s.name)}"
          data-key="${esc(P[i].key)}" data-v="${v}" data-total="${P[i].total}" data-unit="${ratio ? '%' : '块'}"><title>${esc(P[i].key)} · ${esc(s.name)}：${ratio ? v + '%' : v + ' 块'}</title></circle>`
      })
    }

    // 数值标签：聚焦时标每个点；否则只标每条线的末点（12 期 × 5 条 = 60 个标签会糊成一片）
    // 贴顶的点把标签翻到下方——峰值恰恰是最想读的那个数，被裁掉就等于没标
    const labY = (v) => {
      const up = Y(v) - 8
      return up < padT + 6 ? Y(v) + 16 : up
    }
    const endAnchor = (i, n2) => (i === n2 - 1 ? { a: 'end', dx: -3 } : i === 0 ? { a: 'start', dx: 0 } : { a: 'middle', dx: 0 })
    let labs = ''
    if (focus) {
      S.forEach((s) => {
        s.vals.forEach((v, i) => {
          if (v == null) return
          const { a, dx } = endAnchor(i, n)
          labs += `<text x="${(X(i) + dx).toFixed(1)}" y="${labY(v).toFixed(1)}" text-anchor="${a}" class="tl-lab" fill="${s.color}">${ratio ? v + '%' : v}</text>`
        })
      })
    } else if (ratio) {
      // 占比模式的末端值是「23.3%」这种长串，5–6 条线挤在同一个 x 上必然叠成一列，
      // 错开之后又离自己的点太远、反而看不出谁是谁。默认不标，改由「点图例只看一条」看精确值。
      labs = ''
    } else {
      // 末点标签会互相压：按 y 排序后，与前一个标签距离不足 11px 就往下推
      const ends = S.map((s) => {
        let li = -1
        for (let i = s.vals.length - 1; i >= 0; i--) if (s.vals[i] != null) { li = i; break }
        return li < 0 ? null : { s, i: li, v: s.vals[li], y: Y(s.vals[li]) }
      }).filter(Boolean).sort((a, b) => a.y - b.y)
      let prevY = -1e9
      for (const e of ends) {
        let y = labY(e.v)
        if (y - prevY < 11) y = prevY + 11
        if (y > H - padB - 2) y = H - padB - 2      // 不许推出绘图区压到 X 轴标签上
        prevY = y
        labs += `<text x="${(X(e.i) - 3).toFixed(1)}" y="${y.toFixed(1)}" text-anchor="end" class="tl-lab" fill="${e.s.color}">${e.v}</text>`
      }
    }

    return `<svg viewBox="0 0 ${W} ${H}" class="tline" preserveAspectRatio="xMidYMid meet" role="img"
      aria-label="主题趋势折线图：${S.length} 条线，${n} 个时间点">${grid}${xl}${paths}${dots}${labs}</svg>`
  }

  /** 图例（HTML，不是 SVG：要能点击、要能换行、要能读屏） */
  function legendHtml(data, focus) {
    const S = (data && data.series) || []
    if (!S.length) return ''
    return S.map((s) => {
      const off = focus && focus !== s.name
      const on = focus && focus === s.name
      return `<button class="tl-lg${on ? ' on' : ''}${off ? ' off' : ''}" data-focus="${esc(s.name)}" style="--c:${s.color}">
        <i></i><span class="tl-lg-n">${esc(s.name)}</span><b>${s.total}</b></button>`
    }).join('')
  }

  return { build, svgOf, legendHtml, niceStep, COLORS, OTHER, OTHER_COLOR }
})
