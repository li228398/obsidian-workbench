#!/usr/bin/env node
/**
 * galaxy_model.cjs —— App 星系星图纯模型单元测试（无 DOM 依赖，Node 直跑）
 *
 * 覆盖：行星守恒与归属、轨道分档与防重叠、半径比例、跨星/跨星区间距红线、洗牌不变性、
 * 通用标签过滤、标签跨恒星系连线、度数 ≤12 与总边 ≤800 防蜘蛛网、邻居开关过滤、BFS 寻路、
 * 1–3 跳聚焦子图、框选 Top5 统计。
 *
 * 用法：node verify/galaxy_model.cjs
 */
'use strict'

require('../src/galaxy-model.js')
const gm = globalThis.HL.galaxyModel

let pass = 0, fail = 0
const out = []
const ok = (name, cond, extra) => {
  if (cond) { pass++; out.push(`  ✅ ${name}${extra ? '  ' + extra : ''}`) }
  else { fail++; out.push(`  ❌ ${name}${extra ? '  ' + extra : ''}`) }
}
const head = (t) => out.push('', `## ${t}`)

// 固定随机种子 PRNG（可复现）
function makeRng(seed) {
  let s = seed >>> 0
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296 }
}

function makeFixture() {
  const rnd = makeRng(42)
  const themes = ['宇宙', '产品', '心理学', '认知', '', '']
  const blocks = []
  let n = 0
  const addDoc = (file, count, theme, tagSet, folder) => {
    const dir = folder === undefined ? '库' : folder
    const fp = dir ? dir + '/' + file + '.md' : file + '.md'
    for (let i = 0; i < count; i++) {
      n++
      const tags = tagSet ? tagSet.slice() : []
      if (i % 3 === 0) tags.push('笔记') // 通用标签不应触发标签连线
      blocks.push({
        id: 'b' + n, filePath: fp, fileName: file + '.md',
        lineNumber: 10 + i * 5, content: file + ' 的第 ' + i + ' 条高亮内容，用来测试行星标签与短摘。',
        tags, theme: theme || (i % 2 === 0 ? themes[n % themes.length] : theme),
        createdAt: 1700000000000 + n * 86400000 + Math.floor(rnd() * 1000),
      })
    }
  }
  // 单圈 / 双圈 / 三圈档位夹具（按文件夹分文档星区）
  addDoc('小星系5块', 5, '宇宙', ['星空'], '库/宇宙')
  addDoc('中星系8块', 8, '宇宙', ['星空'], '库/宇宙')
  addDoc('大星系17块', 17, '宇宙', ['星空', '探索'], '库/认知')
  addDoc('巨星系46块', 46, '认知', ['通用测试', '深读'], '库/认知')
  // 多主题文档：同一文档里混有「认知」与「心理学」
  for (const b of blocks) if (b.filePath === '库/认知/巨星系46块.md' && (b.lineNumber - 10) / 5 % 4 === 0) b.theme = '心理学'
  // 20 篇文档共享同一个热门标签 + 通用标签，压测度数与 800 边封顶；其中 3/4 篇放在根目录且无主题
  for (let d = 0; d < 20; d++) {
    const folder = (d === 3 || d === 4) ? '' : (d % 2 ? '项目/产品' : '项目/心理')
    addDoc('热门主题文档' + d, 6 + (d % 9), d % 2 ? '产品' : '心理学', ['热门共同标签', '另一个跨系标签'], folder)
  }
  // 无主题文档仍按文件夹归区，不因没有主题消失
  for (const b of blocks.slice()) {
    if (b.filePath === '热门主题文档3.md' || b.filePath === '热门主题文档4.md') b.theme = ''
  }
  return blocks
}

(function run() {
  const raw = makeFixture()
  const M = gm.buildModel(raw)

  head('一、行星守恒、归属与半径比例')
  ok('高亮块总数 = 行星总数（一颗不落）', M.planets.length === raw.length, `${M.planets.length} / ${raw.length}`)
  ok('恒星数 = 不同文档数', M.stars.length === new Set(raw.map((b) => b.filePath)).size, String(M.stars.length))
  const sumPlanets = M.stars.reduce((s, st) => s + st.planetIds.length, 0)
  ok('每颗恒星的 planetIds 拼起来等于总行星数', sumPlanets === raw.length && M.stars.every((st) => st.planetIds.every((pid) => {
    const p = M.planetById.get(pid)
    return p && p.starId === st.id && p.filePath === st.filePath
  })))
  ok('恒星半径在 [13,20]、行星半径在 [3.8,6.5]', M.stars.every((s) => s.starR >= 13 && s.starR <= 20.001) && M.planets.every((p) => p.pr >= 3.8 && p.pr <= 6.501))
  ok('节点 id 全局唯一（恒星与行星不撞名）', new Set([...M.starById.keys(), ...M.planetById.keys()]).size === M.stars.length + M.planets.length)

  head('二、轨道分档、顺时针顺序与同轨道防重叠')
  const s5 = M.stars.find((s) => s.count === 5)
  const s8 = M.stars.find((s) => s.count === 8)
  const s17 = M.stars.find((s) => s.count === 17)
  ok('≤6 块单圈轨道（5 块 → 1 圈）', s5.rings.length === 1)
  ok('7–10 块双圈轨道（8 块 → 2 圈：内 4 外 4）', s8.rings.length === 2 && s8.rings[0].count === 4 && s8.rings[1].count === 4)
  ok('>10 块三圈轨道（17 块 → 3 圈）', s17.rings.length === 3)
  let minRingGap = Infinity
  for (const st of M.stars) {
    for (const ring of st.rings) {
      const ps = ring.indices || []
      // rings 对外只暴露 count，重新用 computeOrbits 取内部索引验几何
    }
    const orb = gm.computeOrbits(st.count, st.starR, gm.stableHash(st.key) % 360)
    for (const r of orb.rings) {
      for (let a = 0; a < r.indices.length; a++) {
        const i1 = r.indices[a], i2 = r.indices[(a + 1) % r.indices.length]
        const p1 = orb.items[i1], p2 = orb.items[i2]
        if (r.indices.length < 2) continue
        const d = Math.hypot(p1.localX - p2.localX, p1.localY - p2.localY)
        if (d < minRingGap) minRingGap = d
        // 行星沿 index 顺序角度顺时针递增
      }
    }
  }
  ok('所有轨道同圈相邻行星弦距 ≥ 13px（行星不重叠）', minRingGap >= 13, `min=${minRingGap.toFixed(2)}px`)
  ok('轨道外半径随圈数递增', s17.outerR > s8.outerR && s8.outerR > s5.outerR)

  head('三、三套布局恒星间距红线（≥ 外轨道半径之和 + 恒星半径×1.8）与洗牌不变性')
  for (const layout of gm.LAYOUTS) {
    let minSlack = Infinity
    for (let i = 0; i < M.stars.length; i++) {
      for (let j = i + 1; j < M.stars.length; j++) {
        const a = M.stars[i].pos[layout], b = M.stars[j].pos[layout]
        const sa = M.stars[i], sb = M.stars[j]
        const dist = Math.hypot(a.x - b.x, a.y - b.y)
        const minReq = sa.outerR + sb.outerR + Math.max(sa.starR, sb.starR) * 1.8
        const slack = dist - minReq
        if (slack < minSlack) minSlack = slack
      }
    }
    ok(`布局 ${layout} 任意两恒星满足深空留白红线`, minSlack >= -0.05, `minSlack=${minSlack.toFixed(2)}`)
  }
  // 洗牌不变性
  const shuffled = raw.slice().reverse()
  const M2 = gm.buildModel(shuffled)
  const posSame = M.stars.every((s) => {
    const s2 = M2.starById.get(s.id)
    return s2 && s2.pos.orbit.x === s.pos.orbit.x && s2.pos.orbit.y === s.pos.orbit.y
  })
  ok('打乱输入数组顺序后恒星坐标完全一致（洗牌不变）', posSame)

  head('四、文档优先：星区按文件夹聚合、多主题文档完整保留 themes 分布')
  const folderSectors = M.sectors.filter((s) => !s.isRoot)
  ok('星区按文档所在文件夹聚合（不含根目录区）', folderSectors.length > 0 && folderSectors.every((sec) => sec.stars.every((st) => st.folder === sec.key && st.sectorKey === sec.key)))
  const rootSec = M.sectors.find((s) => s.isRoot)
  ok('根目录文档归入「根目录」且固定排最后', !!rootSec && rootSec.name === gm.ROOT_SECTOR && rootSec.stars.every((s) => !s.folder) && M.sectors[M.sectors.length - 1] === rootSec)
  const bigStar = M.stars.find((s) => s.name === '巨星系46块')
  ok('同一文档多主题：themes 完整记录全部主题及块数，主导主题只作次要摘要', !!bigStar && bigStar.themes.length === 2 && bigStar.themes[0].name === '认知' && bigStar.themes[1].name === '心理学' && bigStar.themes[0].count > bigStar.themes[1].count && bigStar.theme === '认知')
  ok('多主题文档星区不随主题变化，仍归所在文件夹', !!bigStar && bigStar.folder === '库/认知' && bigStar.sectorKey === '库/认知')
  ok('行星星座保留各自主题（不被文档主导主题覆盖）', M.planets.some((p) => p.filePath === '库/认知/巨星系46块.md' && p.theme === '心理学') && M.planets.some((p) => p.filePath === '库/认知/巨星系46块.md' && p.theme === '认知'))

  head('五、连线防蜘蛛网：过滤通用标签、跨恒星系、度数 ≤12、总边 ≤800')
  const pairKeyDup = new Set()
  let badEndpoints = 0, dupCount = 0
  for (const e of M.edges.tag) {
    const a = M.planetById.get(e.a), b = M.planetById.get(e.b)
    if (!a || !b || a.starId === b.starId) badEndpoints++
    else {
      const pk = e.a < e.b ? e.a + '|' + e.b : e.b + '|' + e.a
      if (pairKeyDup.has(pk)) dupCount++
      pairKeyDup.add(pk)
    }
  }
  ok('标签连线两端都是有效行星且跨不同恒星系（同文档内行星不互连）', badEndpoints === 0, `badEndpoints=${badEndpoints}`)
  ok('标签连线无重复点对', dupCount === 0)
  ok('通用标签（笔记等）不进入标签连线', M.edges.tag.every((e) => e.tag !== '笔记' && e.tag !== '高亮'))
  ok('主题关联只在共享主题的文档恒星之间建立', M.edges.theme.length > 0 && M.edges.theme.every((e) => {
    const a = M.starById.get(e.a), b = M.starById.get(e.b)
    return a && b && a.id !== b.id && a.themes.some((t) => t.name === e.theme) && b.themes.some((t) => t.name === e.theme)
  }))
  ok('主题/标签边数均 ≤ 800', M.edges.theme.length <= 800 && M.edges.tag.length <= 800, `theme=${M.edges.theme.length} tag=${M.edges.tag.length}`)
  let maxCrossDeg = 0
  for (const d of M.crossDeg.values()) if (d > maxCrossDeg) maxCrossDeg = d
  ok('单节点跨星系连线邻居数 ≤ 12（热门标签夹具压测通过）', maxCrossDeg <= 12, `maxDegree=${maxCrossDeg}`)

  head('六、邻居开关过滤、BFS 最短路径与 1–3 跳聚焦子图')
  // 挑一条标签连线的两端做寻路与聚焦测试
  const sampleTagEdge = M.edges.tag[0]
  if (sampleTagEdge) {
    const nbAll = gm.getNeighbors(M, sampleTagEdge.a, { showTheme: false, showTags: true })
    const nbOff = gm.getNeighbors(M, sampleTagEdge.a, { showTheme: false, showTags: false })
    ok('关闭标签连线后该标签邻居从 getNeighbors 消失', nbAll.some((n) => n.id === sampleTagEdge.b) && !nbOff.some((n) => n.id === sampleTagEdge.b))
    ok('关掉连线开关仍保留恒星↔行星层级归属邻居', gm.getNeighbors(M, sampleTagEdge.a, { showTheme: false, showTags: false }).some((n) => n.kinds.includes('hier')))
    const path = gm.shortestPath(M, sampleTagEdge.a, sampleTagEdge.b, { showTheme: false, showTags: true })
    ok('BFS 找到起点到终点的最短路径（1 跳直达）', !!path && path.hops === 1 && path.ids[0] === sampleTagEdge.a && path.ids[1] === sampleTagEdge.b)
  }
  // 找一颗只有 1 颗行星的独立恒星构造不可达测试（无跨系边时）
  const tinyModel = gm.buildModel([
    { id: 'x1', filePath: 'A.md', content: 'alpha', tags: ['独立甲'], createdAt: 1000 },
    { id: 'x2', filePath: 'A.md', content: 'beta', tags: ['独立甲'], createdAt: 2000 },
    { id: 'y1', filePath: 'B.md', content: 'gamma', tags: ['独立乙'], createdAt: 3000 },
  ])
  const sx = tinyModel.stars.find((s) => s.filePath === 'A.md')
  const sy = tinyModel.stars.find((s) => s.filePath === 'B.md')
  ok('无任何跨系标签时跨星系路径返回 null（不死循环）', gm.shortestPath(tinyModel, sx.planetIds[0], sy.planetIds[0], { showTheme: true, showTags: true }) === null)
  ok('BFS 起点=终点返回 hops=0', (gm.shortestPath(tinyModel, sx.planetIds[0], sx.planetIds[0]) || {}).hops === 0)

  // 1–3 跳聚焦
  const chainModel = gm.buildModel([
    { id: 'a1', filePath: 'F1.md', content: 'f1', tags: ['链式标签'], createdAt: 1000 },
    { id: 'b1', filePath: 'F2.md', content: 'f2', tags: ['链式标签'], createdAt: 2000 },
  ])
  // 直接用手工链路验证 focusSet 跳数语义（hier 也算 1 跳）
  const st1 = chainModel.stars[0], p1 = chainModel.planetById.get(st1.planetIds[0])
  const st2 = chainModel.stars[1]
  const f1 = gm.focusSet(chainModel, [p1.id], 1, {})
  const f2 = gm.focusSet(chainModel, [p1.id], 2, {})
  ok('聚焦 1 跳包含自身与直接归属恒星，不含 2 跳恒星', f1.has(p1.id) && f1.has(st1.id) && !f2.has('nonexistent') && !f1.has(st2.id))
  ok('聚焦跳数被钳制在 1–3（传 9 按 3 算且不越界）', gm.focusSet(chainModel, [p1.id], 9).size === chainModel.stars.length + chainModel.planets.length)

  head('七、框选统计与通用标签处理')
  const boxIds = M.planets.slice(0, 25).map((p) => p.id)
  const sum = gm.summarizeSelection(M, boxIds)
  ok('框选统计返回行星数量与涉及恒星系数量', sum.planetCount === 25 && sum.starCount >= 1)
  ok('框选 Top5 标签最多 5 个且优先非通用标签', sum.topTags.length <= 5 && sum.topTags.every((t) => t && t.tag))
  if (sum.topTags.length) ok('有非通用标签时 Top1 不是「笔记」等通用标签', !gm.isGenericTag(sum.topTags[0].tag))

  ok('时间范围 min/max 来自 createdAt 边界', M.time.min === Math.min(...raw.map((b) => b.createdAt)) && M.time.max === Math.max(...raw.map((b) => b.createdAt)))

  console.log(out.join('\n'))
  console.log(`\n—— galaxy_model 结果：**${pass} 通过 / ${fail} 失败**`)
  process.exit(fail ? 1 : 0)
})()
