// 用真实 starMapService 力模型跑随机模拟数据，输出 SVG HTML 预览 + 量化诊断。
// 用法（在仓库根目录执行）：
//   node scripts/gen_starmap_preview.cjs
// 依赖：先由 build-config 或 esbuild 把 starMapService 打包成 tmp/starMapService.cjs
const fs = require('fs')
const path = require('path')

const root = path.resolve(__dirname, '..')
const esbuild = require(path.join(root, 'node_modules', 'esbuild'))

// 先把最新的 starMapService.ts 打包成 cjs，保证预览用真实力模型（不依赖过时缓存）
const outCjs = path.join(root, 'tmp', 'starMapService.cjs')
esbuild.buildSync({
  entryPoints: [path.join(root, 'src', 'services', 'starMapService.ts')],
  bundle: true, platform: 'node', format: 'cjs', outfile: outCjs,
})

const svc = require(outCjs)

const { buildStarGraph, forceLayout, DEFAULT_FORCE } = svc

// ---- 随机模拟数据 ----
const THEMES = ['帝国', '美食', '科技', '哲学', '自然', '艺术', '历史', '经济']
const COMMON_TAGS = ['高亮块', '待读', '重要']           // 拟通用标签（高频）
const BRIDGE_TAGS = ['宫廷饮食', '技术伦理', '自然美学']  // 拟跨主题桥接标签
const NORMAL_TAGS = ['方法', '案例', '笔记', '观点', '争议', '起源', '影响', '对比', '反思', '细节']

function pick(arr) { return arr[Math.floor(Math.random() * arr.length)] }
function randInt(a, b) { return a + Math.floor(Math.random() * (b - a + 1)) }

const blocks = []
let id = 0
for (const theme of THEMES) {
  const n = randInt(8, 20)
  for (let i = 0; i < n; i++) {
    const tags = []
    // 60% 块带 1~3 个普通标签
    if (Math.random() < 0.6) {
      const k = randInt(1, 3)
      for (let j = 0; j < k; j++) tags.push(pick(NORMAL_TAGS))
    }
    // 30% 带一个桥接标签（跨主题缝合）
    if (Math.random() < 0.3) tags.push(pick(BRIDGE_TAGS))
    // 40% 带一个通用标签
    if (Math.random() < 0.4) tags.push(pick(COMMON_TAGS))
    // 10% 完全无标签（拟测试库稀疏情况）
    // （不主动加，自然产生）
    blocks.push({
      id: 'b' + (id++),
      title: theme + '笔记' + i,
      theme,
      tags: Array.from(new Set(tags)),
    })
  }
}

const W = 1200, H = 860
const FUSE = Number(process.env.FUSE ?? 0) // 局部融合敏感度，默认 0=完全隔离
const graph = buildStarGraph(blocks, { maxCoverage: 0.85, minUses: 1, collapseLevels: true })
forceLayout(graph, { width: W, height: H, iterations: 600, params: { ...DEFAULT_FORCE, fuseForce: FUSE } })

// ---- 诊断 ----
const themeNodes = {}
for (const n of graph.nodes) {
  if (n.kind === 'block') (themeNodes[n.theme] ||= []).push(n)
}
// 星域理想半径（与 forceLayout 的 themeRadius 一致）：max(64, sqrt(块数)*48)
const themeRadius = (cnt) => Math.max(64, Math.sqrt(cnt) * 48)
const pad = DEFAULT_FORCE.domainPad ?? 0.5

let diag = []
for (const t of Object.keys(themeNodes)) {
  const ns = themeNodes[t]
  const cx = ns.reduce((s, n) => s + n.x, 0) / ns.length
  const cy = ns.reduce((s, n) => s + n.y, 0) / ns.length
  const maxR = Math.max(...ns.map(n => Math.hypot(n.x - cx, n.y - cy)))
  const R = themeRadius(ns.length)
  const inside = ns.filter(n => Math.hypot(n.x - cx, n.y - cy) <= R).length
  const pct = (inside / ns.length * 100).toFixed(0)
  diag.push(`${t}: ${ns.length}块 领土半径≈${R.toFixed(0)}px 实际最远${maxR.toFixed(0)}px 团内${pct}%`)
}

// 节点最小间距校验（硬碰撞保距是否达标：块↔块≥36 / 块↔标签≥22，与组件常量 blockGap/tagGap 一致）
const blkNodes = graph.nodes.filter(n => n.kind === 'block')
const tags = graph.nodes.filter(n => n.kind === 'tag')
let minBB = Infinity, minBT = Infinity
for (let i = 0; i < blkNodes.length; i++) {
  for (let j = i + 1; j < blkNodes.length; j++) {
    const d = Math.hypot(blkNodes[i].x - blkNodes[j].x, blkNodes[i].y - blkNodes[j].y)
    if (d < minBB) minBB = d
  }
}
for (const b of blkNodes) for (const tg of tags) {
  const d = Math.hypot(b.x - tg.x, b.y - tg.y)
  if (d < minBT) minBT = d
}
const gapLines = [
  `最少块↔块距 = ${minBB.toFixed(1)}px（要求≥36 ${minBB >= 36 ? '✅' : '⚠️贴脸'}）`,
  `最少块↔标签距 = ${minBT.toFixed(1)}px（要求≥22 ${minBT >= 22 ? '✅' : '⚠️贴脸'}）`,
]

// 星域间最小中心距 vs 理想最小间距 —— 见下方 centerLines 段统一判定（themeCenters 权威口径）。
// 注意：节点质心距会因实际铺开半径 > 预估而偏小、侵入邻居，故「是否重叠」以 themeCenters 为准。
let minPair = null, minGapOK = true
const isolated = graph.nodes.filter(n => n.kind === 'block' && n.degree === 0).length

// 主题中心两两距（验证刚性碰撞是否把中心推开，避免完全重叠）
let centerLines = []
const tcEntries = Array.from(graph.themeCenters ?? [])
for (let i = 0; i < tcEntries.length; i++) for (let j = i + 1; j < tcEntries.length; j++) {
  const [ta, ca] = tcEntries[i], [tb, cb] = tcEntries[j]
  const d = Math.hypot(ca.cx - cb.cx, ca.cy - cb.cy)
  const need = themeRadius(themeNodes[ta].length) + themeRadius(themeNodes[tb].length) + pad * Math.max(themeRadius(themeNodes[ta].length), themeRadius(themeNodes[tb].length))
  centerLines.push(`  ${ta}↔${tb} 中心距${d.toFixed(0)}px / 隔离需${need.toFixed(0)}px ${d < 1 ? '⚠️完全重叠' : d < need ? '（部分重叠）' : '✅隔离'}`)
  if (!minPair || d < minPair.d) minPair = { a: ta, b: tb, d, need }
  if (d < need - 5) minGapOK = false // themeCenters 中心距 < 刚性下限 → 真正交合
}

// 融合诊断：用 service 的 computeThemeOverlap 看哪些主题对高重合；若开了 FUSE，对比其质心距 vs 理想最小间距
const overlapDiag = []
try {
  const { computeThemeOverlap } = svc
  const overlaps = computeThemeOverlap(graph.themeTags ?? {}, 0.35)
  for (const o of overlaps) {
    const ca = centroids.find(c => c.t === o.a), cb = centroids.find(c => c.t === o.b)
    if (!ca || !cb) continue
    const d = Math.hypot(ca.x - cb.x, ca.y - cb.y)
    const need = themeRadius(themeNodes[o.a].length) + themeRadius(themeNodes[o.b].length) + pad * Math.max(themeRadius(themeNodes[o.a].length), themeRadius(themeNodes[o.b].length))
    const fused = d <= need + 1 ? '✅已贴近(局部融合)' : `距${d.toFixed(0)}px/需${need.toFixed(0)}px`
    overlapDiag.push(`  ${o.a} ↔ ${o.b} 重合度${o.score.toFixed(2)} → ${fused}`)
  }
} catch (e) { overlapDiag.push('  (computeThemeOverlap 不可用)') }

// ---- 画 SVG ----
function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') }
let svg = ''
// 星域晕染（光源）：低透明度大圆，一眼看出色块分区与范围（与组件渲染一致）
for (const [t, c] of graph.themeCenters ?? []) {
  const ns = themeNodes[t] || []
  // 与组件 StarMapCanvas 渲染一致：actualRadius = max(实测半径, themeRadius); 晕染 = actualRadius + 16
  const themeR = themeRadius(ns.length)
  const cx = ns.reduce((s, n) => s + n.x, 0) / ns.length
  const cy = ns.reduce((s, n) => s + n.y, 0) / ns.length
  const measured = ns.length ? Math.max(...ns.map(n => Math.hypot(n.x - cx, n.y - cy))) : 0
  const actualR = Math.max(measured, themeR)
  const r = actualR + 16
  const color = (graph.nodes.find(n => n.kind === 'block' && n.theme === t) || {}).color || '#888'
  svg += `<circle cx="${c.cx.toFixed(1)}" cy="${c.cy.toFixed(1)}" r="${r.toFixed(1)}" fill="${color}" opacity="0.10" style="filter:blur(6px)"/>`
}
for (const e of graph.edges) {
  const a = graph.nodes.find(n => n.id === e.source)
  const b = graph.nodes.find(n => n.id === e.target)
  if (!a || !b) continue
  svg += `<line x1="${a.x.toFixed(1)}" y1="${a.y.toFixed(1)}" x2="${b.x.toFixed(1)}" y2="${b.y.toFixed(1)}" stroke="rgba(140,147,167,0.28)" stroke-width="1"/>`
}
for (const n of graph.nodes) {
  if (n.kind === 'tag') {
    svg += `<circle cx="${n.x.toFixed(1)}" cy="${n.y.toFixed(1)}" r="6" fill="${n.color}" stroke="#fff" stroke-width="1"/>`
    svg += `<text x="${(n.x + 8).toFixed(1)}" y="${(n.y + 3).toFixed(1)}" font-size="9" fill="#8b93a7">${esc(n.label)}</text>`
  } else {
    svg += `<circle cx="${n.x.toFixed(1)}" cy="${n.y.toFixed(1)}" r="5" fill="${n.color}" stroke="rgba(0,0,0,0.25)" stroke-width="0.5"/>`
  }
}

const html = `<!doctype html><html lang="zh"><head><meta charset="utf-8">
<style>body{margin:0;background:#1e1e1e;color:#ddd;font-family:system-ui,sans-serif}
.wrap{display:flex}.side{width:320px;padding:16px;font-size:13px;line-height:1.6;overflow:auto;height:100vh}
svg{background:#161616;flex:1}</style></head>
<body><div class="wrap"><div class="side">
<h3>星图力模型预览（随机模拟）</h3>
<p>块数：${blocks.length} ｜ 标签节点：${graph.nodes.filter(n=>n.kind==='tag').length} ｜ 连接：${graph.edges.length}<br>
孤立块（无标签边）：${isolated}<br>
最少星域质心距：${minPair ? minPair.a+'↔'+minPair.b+' = '+minPair.d.toFixed(0)+'px（理想≥'+(minPair.need||0).toFixed(0)+'）' : 'N/A'}<br>
星域是否全部不重叠：${minGapOK ? '✅ 是' : '⚠️ 仍有交合（刚性碰撞未完全分离）'}</p>
<h4>各主题领土半径 vs 实际铺开</h4>
<pre>${esc(diag.join('\n'))}</pre>
<h4>节点最小间距（硬碰撞保距校验）</h4>
<pre>${esc(gapLines.join('\n'))}</pre>
<h4>主题中心两两距（完全重叠校验）</h4>
<pre>${esc(centerLines.join('\n') || 'N/A')}</pre>
${FUSE > 0 ? `<h4>局部融合（fuseForce=${FUSE}）</h4><pre>${esc(overlapDiag.join('\n') || '  无高重合主题对')}</pre>` : ''}
<p style="color:#8b93a7">默认参数：charge=${DEFAULT_FORCE.charge} clusterForce=${DEFAULT_FORCE.clusterForce} domainPad=${DEFAULT_FORCE.domainPad} tagForce=${DEFAULT_FORCE.tagForce}${FUSE > 0 ? ` fuseForce=${FUSE}` : ''}</p>
</div>
<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">${svg}</svg></div></body></html>`

const out = path.join(root, 'tmp', 'starmap_preview.html')
fs.writeFileSync(out, html)
console.log('已生成：', out)
console.log('块数', blocks.length, '标签节点', graph.nodes.filter(n=>n.kind==='tag').length, '边', graph.edges.length, '孤立', isolated)
console.log('最少星域质心距', minPair ? minPair.a+'↔'+minPair.b+'='+minPair.d.toFixed(0) : 'N/A')
console.log(diag.join('\n'))
