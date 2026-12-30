/* 工作台 · 星系星图纯模型（App 1.2）——不依赖 DOM / Obsidian，可在浏览器与 Node 直接运行。 */
(function (root) {
  'use strict'

  // 文档优先：星区按文档所在文件夹划分，主题/标签仅作次要属性与按需连线
  const ROOT_SECTOR = '根目录'
  const UNTAGGED_SECTOR = ROOT_SECTOR
  const LAYOUTS = ['orbit', 'constellation', 'matrix']
  const LAYOUT_NAMES = { orbit: '同心轨道', constellation: '自由星座', matrix: '星区矩阵' }
  const MAX_DEGREE = 12
  const MAX_THEME_EDGES = 800
  const MAX_TAG_EDGES = 800
  const MAX_TAG_EDGES_PER_TAG = 24
  const MAX_THEME_EDGES_PER_THEME = 12

  function folderOfPath(filePath) {
    const s = String(filePath || '').replace(/\\/g, '/').replace(/^\/+/, '')
    const i = s.lastIndexOf('/')
    if (i <= 0) return ROOT_SECTOR
    return s.slice(0, i) || ROOT_SECTOR
  }

  const GENERIC_TAGS = new Set([
    '笔记', '高亮', '摘录', '收藏', '待读', '整理', '日常', '摘抄', '卡片', '记录', '闪念', '想法', '原文', '素材', '未分类',
    'inbox', 'untagged', 'note', 'notes', 'highlight', 'reading',
  ])

  // 12 个柔和星区色（用于深空画布上的星区光晕与恒星色调，外围面板仍走 App 主题中性色）
  const SECTOR_PALETTE = [
    '#F2B66D', '#7CC6C2', '#9DB8F5', '#D9A0C8', '#A9CE8C', '#E8947D',
    '#8AD0EA', '#E8CE7B', '#B5A6EC', '#7DC4A2', '#D89B6A', '#94AEE8',
  ]

  function isGenericTag(tag) {
    const t = String(tag || '').trim().replace(/^#/, '')
    return !t || GENERIC_TAGS.has(t.toLowerCase()) || GENERIC_TAGS.has(t)
  }

  function stableHash(str) {
    let h = 0x811c9dc5
    const s = String(str || '')
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i)
      h = Math.imul(h, 0x01000193)
    }
    return h >>> 0
  }

  function shortText(text, n) {
    const t = String(text || '').replace(/\s+/g, ' ').trim()
    return t.length > n ? t.slice(0, n - 1) + '…' : t
  }

  function cleanTagList(b) {
    const raw = b && b.tags
    if (!Array.isArray(raw)) return []
    const out = []
    const seen = new Set()
    for (const item of raw) {
      const t = String(item || '').trim().replace(/^#/, '')
      if (t && !seen.has(t)) { seen.add(t); out.push(t) }
    }
    return out
  }

  function toTime(v) {
    const n = Number(v)
    if (Number.isFinite(n) && n > 0) return n
    return 0
  }

  /**
   * 轨道分配：保证同轨道相邻行星弧间距 ≥ 13.5px（行星直径最大 13px，故行星之间永不重叠）。
   * ≤6 单圈；7–10 双圈（内 4 外 3–6）；>10 三圈（内 4、中 6、外其余）。
   * 返回 { rings: [{ r, indices }], items: [{ ring, orbitR, angle, localX, localY }] }（按传入 index 顺序给轨道位置）。
   */
  function computeOrbits(count, starR, phaseSeed) {
    const n = Math.max(0, count | 0)
    const sr = starR || 15
    const ringSizes = []
    if (n > 0) {
      if (n <= 6) ringSizes.push(n)
      else if (n <= 10) { ringSizes.push(4); ringSizes.push(n - 4) }
      else { ringSizes.push(4); ringSizes.push(6); ringSizes.push(n - 10) }
    }
    const rings = []
    const items = new Array(n)
    const basePhase = -Math.PI / 2 + ((phaseSeed || 0) % 360) * (Math.PI / 180) * 0.15
    let cursor = 0
    for (let r = 0; r < ringSizes.length; r++) {
      const cnt = ringSizes[r]
      const baseR = sr + 24 + r * 24
      const minGapR = (cnt * 13.5) / (2 * Math.PI)
      const orbitR = Math.max(baseR, minGapR)
      const indices = []
      const phase = basePhase + r * 0.47
      for (let j = 0; j < cnt; j++) {
        const angle = phase + (j * 2 * Math.PI) / cnt
        items[cursor] = { ring: r, orbitR, angle, localX: Math.cos(angle) * orbitR, localY: Math.sin(angle) * orbitR }
        indices.push(cursor)
        cursor++
      }
      rings.push({ r: orbitR, indices })
    }
    return { rings, items }
  }

  /** 用空间哈希网格做确定性斥力松弛，保证同簇内任意两点满足 pairMinDist(i, j)。 */
  function relaxCluster(points, pairMinDist, iterations, cellSize) {
    const n = points.length
    if (n < 2) return points
    const iters = iterations || 60
    const cell = cellSize || 200
    for (let it = 0; it < iters; it++) {
      const buckets = new Map()
      for (let i = 0; i < n; i++) {
        const kx = Math.floor(points[i].x / cell)
        const ky = Math.floor(points[i].y / cell)
        const key = kx + ',' + ky
        if (!buckets.has(key)) buckets.set(key, [])
        buckets.get(key).push(i)
      }
      let moved = 0
      for (let i = 0; i < n; i++) {
        const pi = points[i]
        const kx = Math.floor(pi.x / cell)
        const ky = Math.floor(pi.y / cell)
        for (let dx = -1; dx <= 1; dx++) {
          for (let dy = -1; dy <= 1; dy++) {
            const arr = buckets.get((kx + dx) + ',' + (ky + dy))
            if (!arr) continue
            for (const j of arr) {
              if (j <= i) continue
              const pj = points[j]
              let vx = pj.x - pi.x
              let vy = pj.y - pi.y
              let d = Math.hypot(vx, vy)
              const minD = pairMinDist(i, j)
              if (d >= minD) continue
              if (d < 0.001) {
                const a = ((i * 73 + j * 37) % 360) * (Math.PI / 180)
                vx = Math.cos(a); vy = Math.sin(a); d = 1
              }
              const push = (minD - d) * 0.52
              const ux = (vx / d) * push
              const uy = (vy / d) * push
              pi.x -= ux; pi.y -= uy
              pj.x += ux; pj.y += uy
              moved++
            }
          }
        }
      }
      if (!moved) break
    }
    return points
  }

  function buildStarPositionsLocal(stars, layout) {
    const n = stars.length
    if (!n) return { locals: [], rLocal: 0, cell: 0 }
    let locals = []
    let maxOuter = 0
    for (const s of stars) if (s.outerR > maxOuter) maxOuter = s.outerR
    let cell = 0

    if (layout === 'matrix') {
      const cols = Math.ceil(Math.sqrt(n))
      cell = maxOuter * 2 + 56
      const rows = Math.ceil(n / cols)
      locals = stars.map((_, i) => {
        const col = i % cols
        const row = Math.floor(i / cols)
        return { x: (col - (cols - 1) / 2) * cell, y: (row - (rows - 1) / 2) * cell }
      })
    } else {
      // 向日葵螺旋初值（按 outerR 缩放），再做最小间距松弛
      const avgOuter = stars.reduce((s, x) => s + x.outerR, 0) / n
      const spread = avgOuter * 2.35
      locals = stars.map((s, i) => {
        const r = spread * Math.sqrt(i + 0.35)
        const th = i * 2.399963 + (stableHash(s.key) % 628) / 1000
        return { x: Math.cos(th) * r, y: Math.sin(th) * r }
      })
      if (layout === 'constellation') {
        locals = locals.map((p, i) => {
          const h = stableHash(stars[i].id)
          const jitter = 1 + ((h % 1000) / 1000 - 0.3) * 0.36
          const rot = (((h >>> 10) % 1000) / 1000 - 0.5) * 0.28
          const cs = Math.cos(rot), sn = Math.sin(rot)
          return { x: (p.x * cs - p.y * sn) * jitter, y: (p.x * sn + p.y * cs) * jitter }
        })
      }
      const pad = layout === 'constellation' ? 52 : 28
      const minDistFn = (i, j) => {
        const a = stars[i], b = stars[j]
        return a.outerR + b.outerR + Math.max(pad, Math.max(a.starR, b.starR) * 1.8)
      }
      relaxCluster(locals, minDistFn, 70, maxOuter * 2.4 + 90)
    }

    let rLocal = 0
    for (let i = 0; i < n; i++) {
      const d = Math.hypot(locals[i].x, locals[i].y) + stars[i].outerR
      if (d > rLocal) rLocal = d
    }
    return { locals, rLocal, cell }
  }

  function buildPositions(stars, sectors) {
    const out = {}
    for (const layout of LAYOUTS) {
      const corridor = layout === 'constellation' ? 220 : layout === 'orbit' ? 180 : 140
      // 1) 每个星区先算内部相对坐标与局部外接半径
      const secLocal = sectors.map((sec) => buildStarPositionsLocal(sec.stars, layout))
      // 2) 星区之间按 rLocal 之和 + 宽走廊排布（黄金角螺旋 + 松弛），保证跨星区恒星间距也满足红线
      const centers = sectors.map((_, i) => {
        const r = Math.sqrt(i + 0.5) * 600
        const th = i * 2.399963 + 0.6
        return { x: Math.cos(th) * r, y: Math.sin(th) * r }
      })
      const maxRL = Math.max(200, ...secLocal.map((s) => s.rLocal))
      relaxCluster(
        centers,
        (i, j) => secLocal[i].rLocal + secLocal[j].rLocal + corridor,
        60,
        maxRL * 2.2 + corridor,
      )
      sectors.forEach((sec, si) => {
        const cx = centers[si].x, cy = centers[si].y
        const locs = secLocal[si].locals
        sec.stars.forEach((s, i) => {
          s.pos[layout] = { x: +(cx + locs[i].x).toFixed(2), y: +(cy + locs[i].y).toFixed(2) }
        })
        sec.pos = sec.pos || {}
        sec.pos[layout] = { cx: +cx.toFixed(2), cy: +cy.toFixed(2), r: +(secLocal[si].rLocal + 26).toFixed(2) }
      })
    }
  }

  function computeBounds(stars, layout) {
    if (!stars.length) return { minX: -500, minY: -350, maxX: 500, maxY: 350, cx: 0, cy: 0, span: 1000 }
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
    for (const s of stars) {
      const p = s.pos[layout]
      const r = s.outerR + 70
      if (p.x - r < minX) minX = p.x - r
      if (p.y - r < minY) minY = p.y - r
      if (p.x + r > maxX) maxX = p.x + r
      if (p.y + r > maxY) maxY = p.y + r
    }
    return { minX, minY, maxX, maxY, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2, span: Math.max(maxX - minX, maxY - minY, 600) }
  }

  function buildModel(rawBlocks, opts) {
    opts = opts || {}
    const list = (Array.isArray(rawBlocks) ? rawBlocks : []).filter((b) => {
      if (!b || !b.filePath) return false
      if (b.archived === true || (b.meta && (b.meta.archived || b.meta.isArchived))) return false
      return true
    })
    // 先按确定顺序排序：模型坐标与边不随输入数组顺序变化（洗牌不变性）
    const sorted = list.slice().sort((a, b) => {
      const fa = String(a.filePath).localeCompare(String(b.filePath))
      if (fa) return fa
      const la = a.lineNumber == null ? 1e9 : Number(a.lineNumber)
      const lb = b.lineNumber == null ? 1e9 : Number(b.lineNumber)
      if (la !== lb) return la - lb
      const ta = toTime(a.createdAt), tb = toTime(b.createdAt)
      if (ta !== tb) return ta - tb
      return String(a.id || '').localeCompare(String(b.id || ''))
    })

    const byPath = new Map()
    for (const b of sorted) {
      const p = String(b.filePath)
      if (!byPath.has(p)) byPath.set(p, [])
      byPath.get(p).push(b)
    }
    const paths = [...byPath.keys()].sort((a, b) => a.localeCompare(b))

    const stars = []
    const planets = []
    const starById = new Map()
    const starByKey = new Map()
    const planetById = new Map()
    const usedIds = new Set()
    const uniqueId = (base) => {
      let id = base
      let k = 2
      while (usedIds.has(id)) id = base + '-' + k++
      usedIds.add(id)
      return id
    }

    let minCreated = Infinity, maxCreated = 0
    const themeOrder = []

    for (const p of paths) {
      const bs = byPath.get(p)
      const fileName = String((bs[0] && bs[0].fileName) || p.split('/').pop() || p)
      const name = fileName.replace(/\.md$/i, '') || p
      const themeCount = new Map()
      let starCreated = Infinity, starLatest = 0
      for (const b of bs) {
        const th = String(b.theme || '').trim()
        if (th) themeCount.set(th, (themeCount.get(th) || 0) + 1)
        const t = toTime(b.createdAt)
        if (t) {
          if (t < starCreated) starCreated = t
          if (t > starLatest) starLatest = t
          if (t < minCreated) minCreated = t
          if (t > maxCreated) maxCreated = t
        }
      }
      // 多主题聚合：一份文档可以同时带多个主题，按块数降序记录完整分布；主导主题只作次要着色/摘要
      const themes = [...themeCount.entries()]
        .map(([name, count]) => ({ name, count }))
        .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
      const theme = themes.length ? themes[0].name : ''
      const folder = folderOfPath(p)
      const folderRel = folder === ROOT_SECTOR ? '' : folder
      const count = bs.length
      const starR = Math.min(20, 13 + Math.sqrt(count) * 1.45)
      const sid = uniqueId('s:' + (stableHash(p) >>> 0).toString(36))
      const star = {
        id: sid, key: p, filePath: p, fileName, name,
        theme, themes, folder: folderRel, sectorKey: folderRel || ROOT_SECTOR,
        count, starR: +starR.toFixed(2),
        createdAt: Number.isFinite(starCreated) ? starCreated : 0,
        latestAt: starLatest,
        planetIds: [], rings: [], outerR: starR + 40,
        pos: {},
      }
      const orb = computeOrbits(count, starR, stableHash(p) % 360)
      star.rings = orb.rings.map((r) => ({ r: +r.r.toFixed(2), count: r.indices.length }))
      star.outerR = +(Math.max(...orb.rings.map((r) => r.r), starR + 24) + 12).toFixed(2)

      for (let i = 0; i < count; i++) {
        const b = bs[i]
        const o = orb.items[i]
        const content = String(b.content || '').replace(/\s+/g, ' ').trim()
        const title = String(b.title || '').trim()
        const labelSrc = title || content
        const pr = Math.min(6.5, 3.8 + Math.sqrt(content.length || 1) / 6)
        const pid = uniqueId('p:' + (stableHash(String(b.id || p + ':' + i)) >>> 0).toString(36))
        const planet = {
          id: pid, blockId: b.id != null ? String(b.id) : '', starId: sid, starKey: p, index: i,
          filePath: p, lineNumber: b.lineNumber != null ? Number(b.lineNumber) : null,
          label: shortText(labelSrc || name, 16) || name,
          snippet: shortText(b.content || '', 72),
          content: b.content || '',
          tags: cleanTagList(b), theme: String(b.theme || '').trim(),
          createdAt: toTime(b.createdAt), pr: +pr.toFixed(2),
          ring: o.ring, orbitR: +o.orbitR.toFixed(2), angle: +o.angle.toFixed(4),
          localX: +o.localX.toFixed(2), localY: +o.localY.toFixed(2),
        }
        star.planetIds.push(pid)
        planets.push(planet)
        planetById.set(pid, planet)
      }
      stars.push(star)
      starById.set(sid, star)
      starByKey.set(p, star)
      if (!themeOrder.includes(star.sectorKey)) themeOrder.push(star.sectorKey)
    }

    // 星区：按文档文件夹聚合（根目录固定排最后），色板循环取色
    const secMap = new Map()
    for (const s of stars) {
      if (!secMap.has(s.sectorKey)) {
        const baseName = s.sectorKey === ROOT_SECTOR ? ROOT_SECTOR : (s.sectorKey.split('/').filter(Boolean).pop() || s.sectorKey)
        secMap.set(s.sectorKey, {
          key: s.sectorKey, name: s.sectorKey, shortName: baseName, kind: 'folder',
          isRoot: s.sectorKey === ROOT_SECTOR, isUntagged: s.sectorKey === ROOT_SECTOR,
          stars: [], color: '', colorIdx: 0, pos: {},
        })
      }
      secMap.get(s.sectorKey).stars.push(s)
    }
    const sectors = [...secMap.values()].sort((a, b) => {
      if (a.isRoot !== b.isRoot) return a.isRoot ? 1 : -1
      if (a.stars.length !== b.stars.length) return b.stars.length - a.stars.length
      return a.name.localeCompare(b.name)
    })
    sectors.forEach((sec, i) => {
      sec.colorIdx = i % SECTOR_PALETTE.length
      sec.color = SECTOR_PALETTE[sec.colorIdx]
      sec.starIds = sec.stars.map((s) => s.id)
    })

    // 三套布局坐标（直接写入 star.pos[layout] 与 sec.pos[layout]）
    buildPositions(stars, sectors)

    // 标签倒排索引（排除通用标签用于连线；标签统计仍可在框选里看）
    const tagIndex = new Map()
    for (const pl of planets) {
      for (const t of pl.tags) {
        if (!tagIndex.has(t)) tagIndex.set(t, [])
        tagIndex.get(t).push(pl)
      }
    }
    const tagList = [...tagIndex.entries()]
      .map(([tag, arr]) => ({ tag, count: arr.length }))
      .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag))

    // ── 连线边（常态不画，开关打开才画；构建期即执行度数与总数上限） ──
    const crossDeg = new Map()
    const incDeg = (id) => crossDeg.set(id, (crossDeg.get(id) || 0) + 1)
    const canLink = (a, b) => a !== b && (crossDeg.get(a) || 0) < MAX_DEGREE && (crossDeg.get(b) || 0) < MAX_DEGREE

    const themeEdges = []
    // 主题关联（次要、默认关闭）：按「共享主题」连接不同文档恒星，不按星区强行串链
    const themeIndex = new Map()
    for (const st of stars) {
      for (const th of st.themes) {
        if (!themeIndex.has(th.name)) themeIndex.set(th.name, [])
        themeIndex.get(th.name).push(st)
      }
    }
    let bcx = 0, bcy = 0
    for (const st of stars) { bcx += st.pos.orbit.x; bcy += st.pos.orbit.y }
    if (stars.length) { bcx /= stars.length; bcy /= stars.length }
    for (const [themeName, group] of [...themeIndex.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      if (group.length < 2) continue
      const ordered = group.slice().sort((a, b) => {
        const aa = Math.atan2(a.pos.orbit.y - bcy, a.pos.orbit.x - bcx)
        const ab = Math.atan2(b.pos.orbit.y - bcy, b.pos.orbit.x - bcx)
        return aa - ab || a.id.localeCompare(b.id)
      })
      let themeCountEdges = 0
      for (let i = 0; i + 1 < ordered.length; i++) {
        const a = ordered[i], b = ordered[i + 1]
        if (themeEdges.length >= MAX_THEME_EDGES || themeCountEdges >= MAX_THEME_EDGES_PER_THEME) break
        if (!canLink(a.id, b.id)) continue
        incDeg(a.id); incDeg(b.id)
        themeCountEdges++
        themeEdges.push({ id: 'te' + themeEdges.length, kind: 'theme', a: a.id, b: b.id, label: themeName, theme: themeName })
      }
    }

    const tagEdges = []
    const seenPairs = new Set()
    // 稀有且有区分度的标签优先占用度数与 800 条总额度
    const linkableTags = [...tagIndex.entries()]
      .filter(([t, arr]) => !isGenericTag(t) && new Set(arr.map((p) => p.starId)).size >= 2)
      .sort((a, b) => a[1].length - b[1].length || a[0].localeCompare(b[0]))
    for (const [tag, arr] of linkableTags) {
      if (tagEdges.length >= MAX_TAG_EDGES) break
      let tagCount = 0
      // 大标签抽样最多 360 个节点参与配对，控制 O(N*8) 而非 O(N²)
      const step = Math.max(1, Math.ceil(arr.length / 360))
      for (let i = 0; i < arr.length; i += step) {
        const pa = arr[i]
        if ((crossDeg.get(pa.id) || 0) >= MAX_DEGREE) continue
        let addedForNode = 0
        for (let d = 1; d <= 12 && addedForNode < 2; d++) {
          const pb = arr[(i + d) % arr.length]
          if (pb.starId === pa.starId) continue
          const key = pa.id < pb.id ? pa.id + '|' + pb.id : pb.id + '|' + pa.id
          if (seenPairs.has(key)) continue
          if (tagEdges.length >= MAX_TAG_EDGES || tagCount >= MAX_TAG_EDGES_PER_TAG) break
          if (!canLink(pa.id, pb.id)) continue
          seenPairs.add(key)
          incDeg(pa.id); incDeg(pb.id)
          tagCount++; addedForNode++
          tagEdges.push({ id: 'ge' + tagEdges.length, kind: 'tag', a: pa.id, b: pb.id, tag })
        }
      }
    }

    // 邻接表：层级（恒星↔行星，不画线，仅用于寻路/聚焦跳数）+ 主题 + 标签
    const adj = new Map()
    const pushAdj = (from, to, kind, extra) => {
      if (!adj.has(from)) adj.set(from, [])
      adj.get(from).push(Object.assign({ id: to, kind }, extra || {}))
    }
    for (const s of stars) {
      for (const pid of s.planetIds) { pushAdj(s.id, pid, 'hier'); pushAdj(pid, s.id, 'hier') }
    }
    for (const e of themeEdges) { pushAdj(e.a, e.b, 'theme'); pushAdj(e.b, e.a, 'theme') }
    for (const e of tagEdges) { pushAdj(e.a, e.b, 'tag', { tag: e.tag }); pushAdj(e.b, e.a, 'tag', { tag: e.tag }) }

    const timeMin = Number.isFinite(minCreated) && minCreated !== Infinity ? minCreated : 0
    const timeMax = maxCreated || timeMin

    return {
      stars, planets, starById, starByKey, planetById,
      sectors, tagIndex, tagList, adj, crossDeg,
      edges: { theme: themeEdges, tag: tagEdges },
      limits: { maxDegree: MAX_DEGREE, maxThemeEdges: MAX_THEME_EDGES, maxTagEdges: MAX_TAG_EDGES },
      time: { min: timeMin, max: timeMax },
      bounds: { orbit: computeBounds(stars, 'orbit'), constellation: computeBounds(stars, 'constellation'), matrix: computeBounds(stars, 'matrix') },
      palette: SECTOR_PALETTE,
      counts: { stars: stars.length, planets: planets.length, sectors: sectors.length, themeEdges: themeEdges.length, tagEdges: tagEdges.length },
    }
  }

  /** 节点邻居（自动去重；showTheme / showTags 控制跨星系关系，includeHierarchy 默认开启）。 */
  function getNeighbors(model, id, opts) {
    opts = opts || {}
    const showTheme = opts.showTheme !== false
    const showTags = opts.showTags !== false
    const includeHierarchy = opts.includeHierarchy !== false
    const raw = (model.adj && model.adj.get(id)) || []
    const map = new Map()
    for (const e of raw) {
      if (e.kind === 'theme' && !showTheme) continue
      if (e.kind === 'tag' && !showTags) continue
      if (e.kind === 'hier' && !includeHierarchy) continue
      if (!map.has(e.id)) map.set(e.id, { id: e.id, kinds: [e.kind], tags: e.tag ? [e.tag] : [] })
      else {
        const m = map.get(e.id)
        if (!m.kinds.includes(e.kind)) m.kinds.push(e.kind)
        if (e.tag && !m.tags.includes(e.tag)) m.tags.push(e.tag)
      }
    }
    return [...map.values()]
  }

  /** BFS 最短路径：返回 { ids: [起点...终点], hops, kinds }；不可达返回 null。 */
  function shortestPath(model, fromId, toId, opts) {
    if (!fromId || !toId || !model.starById) return null
    const exists = (id) => model.starById.has(id) || model.planetById.has(id)
    if (!exists(fromId) || !exists(toId)) return null
    if (fromId === toId) return { ids: [fromId], hops: 0 }
    const prev = new Map([[fromId, null]])
    const q = [fromId]
    let head = 0
    while (head < q.length) {
      const cur = q[head++]
      const nb = getNeighbors(model, cur, opts)
      for (const e of nb) {
        if (prev.has(e.id)) continue
        prev.set(e.id, { from: cur, kinds: e.kinds })
        if (e.id === toId) {
          const ids = []
          let k = toId
          while (k != null) { ids.push(k); const entry = prev.get(k); k = entry ? entry.from : null }
          ids.reverse()
          const kinds = []
          for (let i = 1; i < ids.length; i++) {
            const pk = prev.get(ids[i])
            kinds.push(pk && pk.kinds ? pk.kinds[0] : 'hier')
          }
          return { ids, hops: ids.length - 1, kinds }
        }
        q.push(e.id)
      }
    }
    return null
  }

  /** 聚焦子图：从 1..N 个中心向外扩 1–3 跳，返回节点 id Set（含中心本身）。 */
  function focusSet(model, centerIds, hops, opts) {
    const maxHop = Math.max(1, Math.min(3, Number(hops) || 1))
    const seen = new Set()
    let frontier = []
    for (const c of (Array.isArray(centerIds) ? centerIds : [centerIds])) {
      if (c && (model.starById.has(c) || model.planetById.has(c)) && !seen.has(c)) { seen.add(c); frontier.push(c) }
    }
    for (let h = 0; h < maxHop && frontier.length; h++) {
      const next = []
      for (const cur of frontier) {
        for (const nb of getNeighbors(model, cur, opts)) {
          if (!seen.has(nb.id)) { seen.add(nb.id); next.push(nb.id) }
        }
      }
      frontier = next
    }
    return seen
  }

  /** 框选统计：传入命中的节点 id 数组，返回行星/恒星数量与 Top5 标签。 */
  function summarizeSelection(model, nodeIds) {
    const ids = Array.isArray(nodeIds) ? nodeIds : []
    const starIds = new Set()
    const planets = []
    for (const id of ids) {
      const s = model.starById.get(id)
      if (s) starIds.add(s.id)
      const p = model.planetById.get(id)
      if (p) { planets.push(p); starIds.add(p.starId) }
    }
    const tc = new Map()
    for (const p of planets) for (const t of p.tags) tc.set(t, (tc.get(t) || 0) + 1)
    const sortedTags = [...tc.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    const nonGeneric = sortedTags.filter(([t]) => !isGenericTag(t))
    const pick = (nonGeneric.length ? nonGeneric : sortedTags).slice(0, 5).map(([tag, count]) => ({ tag, count }))
    return { planetCount: planets.length, starCount: starIds.size, topTags: pick, planetIds: planets.map((p) => p.id) }
  }

  const api = {
    ROOT_SECTOR, UNTAGGED_SECTOR, LAYOUTS, LAYOUT_NAMES, GENERIC_TAGS, SECTOR_PALETTE,
    MAX_DEGREE, MAX_THEME_EDGES, MAX_TAG_EDGES,
    isGenericTag, stableHash, shortText, folderOfPath, computeOrbits,
    buildModel, getNeighbors, shortestPath, focusSet, summarizeSelection,
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = api
  root.HL = root.HL || {}
  root.HL.galaxyModel = api
})(typeof globalThis !== 'undefined' ? globalThis : typeof self !== 'undefined' ? self : this)
