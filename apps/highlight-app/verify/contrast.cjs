#!/usr/bin/env node
/**
 * contrast.cjs —— 对比度自检（WCAG 2.1 AA）
 *
 * 为什么要有这个脚本：
 *   主题、配色、莫兰迪化都是「肉眼看着还行」就发车，靠截图根本查不出
 *   「深色主题下次要文字 3.8:1」这种问题——截图里看得见，但看不清，
 *   只有把数值算出来才知道。改任何 --text / --dim / --bg 都该跑一遍。
 *
 * 算法：从 styles.css 里抽出每套主题×模式的 token 块（:root 是森系浅色的兜底），
 * 按 CSS 层叠顺序合并后，用 WCAG 相对亮度公式算前景/背景比。
 *
 * 门槛（不是拍脑袋，就按 AA）：
 *   正文 4.5:1 —— --text / --dim 落在 --bg / --panel / --card-bg 上
 *   次要比 3.0:1 —— --dim-2（提示字，字号小但属装饰性辅助信息）、--accent（数字/标签）
 *   低于门槛直接红，退出码 1。
 *
 * 用法：node verify/contrast.cjs [--verbose]
 */
const fs = require('fs')
const path = require('path')

// 注释里出现 { } 会把选择器正则撕坏（:root 前面就挂着一段大注释），先整体剥掉
const CSS = fs.readFileSync(path.join(__dirname, '..', 'styles.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const VERBOSE = process.argv.includes('--verbose')

/* ---------------------------------------------------------------- 颜色解析 */

function parseColor(v) {
  if (!v) return null
  v = v.trim()
  // --card-bg 在森系/四季里是 linear-gradient(...)：卡片实际底色在两端之间，
  // 取**较亮的那个端**当背景是保守做法（深色文字在最亮处对比度最低）
  if (/gradient/i.test(v)) {
    // 渐变里可能全是 rgba()（比如天空主题的白到淡蓝），只认 hex 会判「无法计算」
    const stops = v.match(/#[0-9a-f]{3,8}|rgba?\([^)]*\)/gi) || []
    const cols = stops.map(parseColor).filter(Boolean)
    if (!cols.length) return null
    return cols.reduce((a, b) => (luminance(a) >= luminance(b) ? a : b))
  }
  let m = /^#([0-9a-f]{3})$/i.exec(v)
  if (m) {
    const s = m[1]
    return [parseInt(s[0] + s[0], 16), parseInt(s[1] + s[1], 16), parseInt(s[2] + s[2], 16), 1]
  }
  m = /^#([0-9a-f]{6})$/i.exec(v)
  if (m) {
    const n = parseInt(m[1], 16)
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 1]
  }
  m = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/i.exec(v)
  if (m) return [+m[1], +m[2], +m[3], m[4] == null ? 1 : +m[4]]
  return null
}

/** 前景带透明度时按 alpha 混合到背景上（半透明白字在深色底上不能直接当白算） */
function flatten(fg, bg) {
  const a = fg[3]
  if (a >= 1) return fg
  return [
    Math.round(fg[0] * a + bg[0] * (1 - a)),
    Math.round(fg[1] * a + bg[1] * (1 - a)),
    Math.round(fg[2] * a + bg[2] * (1 - a)),
    1,
  ]
}

function luminance(c) {
  const lin = (v) => {
    const s = v / 255
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
  }
  return 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2])
}

function contrast(fgRaw, bgRaw) {
  const bg = parseColor(bgRaw)
  const fg0 = parseColor(fgRaw)
  if (!bg || !fg0) return null
  const fg = flatten(fg0, bg)
  const L1 = luminance(fg)
  const L2 = luminance(bg)
  const hi = Math.max(L1, L2)
  const lo = Math.min(L1, L2)
  return (hi + 0.05) / (lo + 0.05)
}

/* ---------------------------------------------------- 从 CSS 抽 token 块 */

/** 抓出所有 selector{...} 块，只保留声明里有 --bg 或 --text 的（那就是主题块） */
function tokenBlocks(css) {
  const out = []
  const re = /([^{}]+)\{([^{}]*)\}/g
  let m
  while ((m = re.exec(css))) {
    const sel = m[1].trim().replace(/\s+/g, ' ')
    const body = m[2]
    if (!/--(bg|text)\s*:/.test(body)) continue
    if (/^@/.test(sel)) continue
    const vars = {}
    for (const d of body.split(';')) {
      const i = d.indexOf(':')
      if (i < 0) continue
      const k = d.slice(0, i).trim()
      if (k.indexOf('--') !== 0) continue
      vars[k] = d.slice(i + 1).trim()
    }
    out.push({ sel, vars })
  }
  return out
}

/** 从选择器里读主题与模式：html[data-theme="forest"][data-mode="dark"] */
function themeOf(sel) {
  const t = /data-theme="([^"]+)"/.exec(sel)
  const d = /data-mode="([^"]+)"/.exec(sel)
  const s = /data-season="([^"]+)"/.exec(sel)
  if (!t && !d) return null
  return { theme: t ? t[1] : null, mode: d ? d[1] : null, season: s ? s[1] : null }
}

const blocks = tokenBlocks(CSS)
const rootVars = (blocks.find((b) => b.sel === ':root') || { vars: {} }).vars

/**
 * 把一条选择器链上的变量合并出来（:root 打底 → 主题浅色 → 模式 / 季节覆盖）
 *
 * 关键点：浅色主题的变量写在 `html[data-theme="newspaper"]` 上（不带 data-mode），
 * 深色才写 `[data-mode="dark"]`。所以「块里没提到的维度」= 通配，不能当不匹配。
 * 合并顺序按**选择器里的属性个数**（≈ CSS 特异性）升序：属性多的后应用、覆盖属性少的，
 * 这样 season 主题的 dark+season 组合才能压过 dark 基础块。
 */
function collect(filters) {
  const vars = Object.assign({}, rootVars)
  const matched = []
  for (const b of blocks) {
    const t = themeOf(b.sel)
    if (!t) continue
    if (t.theme !== filters.theme) continue
    if (t.mode != null && filters.mode != null && t.mode !== filters.mode) continue
    if (t.season != null && filters.season != null && t.season !== filters.season) continue
    // 只声明了 season 的块不该套到别的季节上
    if (t.season != null && filters.season == null) continue
    matched.push({ b, spec: (b.sel.match(/\[/g) || []).length })
  }
  matched.sort((a, b) => a.spec - b.spec)
  for (const { b } of matched) Object.assign(vars, b.vars)
  return vars
}

const THEMES = ['forest', 'newspaper', 'ink', 'season', 'anime']
const MODES = ['light', 'dark']
const SEASONS = ['spring', 'summer', 'autumn', 'winter']

/* ----------------------------------------------------------------- 断言 */

let pass = 0
let fail = 0
const failures = []

function check(label, fgName, bgName, vars, min) {
  const v = contrast(vars[fgName], vars[bgName])
  if (v == null) {
    console.log(`  ? ${label} 无法计算（${fgName} 或 ${bgName} 不是纯色）`)
    return
  }
  const r = Math.round(v * 100) / 100
  if (r >= min) {
    pass++
    if (VERBOSE) console.log(`  ✅ ${label} ${r.toFixed(2)}:1 ≥ ${min}`)
  } else {
    fail++
    failures.push({ label, r, min, fg: vars[fgName], bg: vars[bgName] })
    console.log(`  ❌ ${label} ${r.toFixed(2)}:1 < ${min}   ${vars[fgName]} on ${vars[bgName]}`)
  }
}

console.log('对比度自检（WCAG AA）\n')

for (const theme of THEMES) {
  const variants = theme === 'season'
    ? SEASONS.flatMap((s) => MODES.map((m) => ({ theme, mode: m, season: s, tag: `season/${s}/${m}` })))
    : MODES.map((m) => ({ theme, mode: m, season: null, tag: `${theme}/${m}` }))

  for (const v of variants) {
    const vars = collect({ theme: v.theme, mode: v.mode, season: v.season })
    if (!vars['--text'] || !vars['--bg']) { console.log(`  ? ${v.tag} 缺 token，跳过`); continue }
    console.log(`\n${v.tag}`)
    check(`${v.tag} 正文 text/bg`, '--text', '--bg', vars, 4.5)
    check(`${v.tag} 正文 text/panel`, '--text', '--panel', vars, 4.5)
    check(`${v.tag} 正文 text/card`, '--text', '--card-bg', vars, 4.5)
    check(`${v.tag} 次要 dim/bg`, '--dim', '--bg', vars, 4.5)
    check(`${v.tag} 次要 dim/panel`, '--dim', '--panel', vars, 4.5)
    // dim-2 是「提示级」小字：AA 正文门槛对它偏严，但低于 3.0 就真的糊了
    check(`${v.tag} 提示 dim-2/bg`, '--dim-2', '--bg', vars, 3.0)
    check(`${v.tag} 提示 dim-2/panel`, '--dim-2', '--panel', vars, 3.0)
    check(`${v.tag} 强调 accent/bg`, '--accent', '--bg', vars, 3.0)
    check(`${v.tag} 强调 accent/panel`, '--accent', '--panel', vars, 3.0)

    /* 高对比档：CSS 里把 --dim / --dim-2 都设成 var(--text)，
       所以这里等价地把两级灰替换成正文色，断言它必须过 4.5 —— 那才是「给低视力用」的承诺。 */
    const hc = Object.assign({}, vars, { '--dim': vars['--text'], '--dim-2': vars['--text'] })
    check(`${v.tag} 高对比 dim/bg`, '--dim', '--bg', hc, 4.5)
    check(`${v.tag} 高对比 dim-2/panel`, '--dim-2', '--panel', hc, 4.5)
  }
}

console.log(`\n—— 结果：**${pass} 通过 / ${fail} 失败**`)
if (fail) {
  console.log('\n最低的五项：')
  failures.sort((a, b) => a.r - b.r).slice(0, 5)
    .forEach((f) => console.log(`  ${f.label}: ${f.r.toFixed(2)}:1（要 ${f.min}）`))
  process.exit(1)
}
