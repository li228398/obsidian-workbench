#!/usr/bin/env node
'use strict'
/**
 * design_tokens.cjs —— 设计令牌收口护栏（App 1.4 P1 · 2027-01-02）
 * 约定：
 *   1) 五套主题（page / news / night / glass / cream）在 redesign.css 的令牌块必须定义完全一致的语义令牌键集；
 *   2) 核心语义令牌（背景/卡面/文字/强调/高亮/状态/圆角/阴影等）每套主题都必须有；
 *   3) 各样式文件的 !important 数量不得超过当前基线（只减不增）；纯页面样式表保持 0 !important。
 * 用法：node verify/design_tokens.cjs
 */
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.join(__dirname, '..')
let pass = 0
let fail = 0
const ok = (name, cond, extra) => {
  if (cond) pass++
  else {
    fail++
    console.error('FAIL', name, extra || '')
  }
}

const css = fs.readFileSync(path.join(ROOT, 'redesign.css'), 'utf8')
const themes = ['page', 'news', 'night', 'glass', 'cream']
const sets = {}
const counts = {}
for (const t of themes) {
  const re = new RegExp(`html\\[data-theme="${t}"\\]\\s*\\{([\\s\\S]*?)\\n\\}`, 'm')
  const m = re.exec(css)
  ok(`主题 ${t} 在 redesign.css 有令牌块`, !!m)
  if (!m) continue
  const keys = [...m[1].matchAll(/(--[\w-]+)\s*:/g)].map((x) => x[1])
  sets[t] = new Set(keys)
  counts[t] = keys.length
  ok(`主题 ${t} 令牌不重复定义`, new Set(keys).size === keys.length, `${keys.length} vs ${new Set(keys).size}`)
}
const present = themes.filter((t) => sets[t])
if (present.length > 0) {
  const base = present[0]
  const allKeys = [...sets[base]]
  ok(`五套主题令牌数量一致（${allKeys.length} 项）`, present.every((t) => sets[t].size === allKeys.length), present.map((t) => `${t}:${sets[t].size}`).join(' / '))
  ok('五套主题令牌键集完全一致', present.every((t) => allKeys.every((k) => sets[t].has(k))))
  const core = [
    '--bg', '--panel', '--panel-2', '--text', '--dim', '--dim-2', '--accent', '--on-accent', '--accent-soft',
    '--hl', '--line', '--warn-bg', '--err-bg', '--ok', '--radius', '--radius-s', '--title-font',
    '--card-bg', '--card-bd', '--card-radius', '--card-shadow', '--chip-bg', '--chip-bd', '--bg-art',
  ]
  for (const t of present) {
    const missing = core.filter((k) => !sets[t].has(k))
    ok(`主题 ${t} 核心语义令牌齐全`, missing.length === 0, missing.join(', '))
  }
}

// !important 基线：只减不增
const baseline = {
  'styles.css': 27,
  'redesign.css': 5,
  'usage-pages.css': 2,
  'galaxy.css': 0,
  'library-hub.css': 0,
}
for (const [file, max] of Object.entries(baseline)) {
  const src = fs.readFileSync(path.join(ROOT, file), 'utf8')
  const n = (src.match(/!important/g) || []).length
  ok(`${file} !important 不超基线（${max}）`, n <= max, `当前 ${n}`)
}
ok('新增页面样式表 galaxy.css / library-hub.css 保持 0 !important',
  ['galaxy.css', 'library-hub.css'].every((f) => !/!important/.test(fs.readFileSync(path.join(ROOT, f), 'utf8'))))

// 新拆分出的页面模块不夹带内联样式/硬编码主题色（页面结构仍由语义令牌与既有组件样式承载）
for (const mod of ['app-rhythm.js', 'app-pages.js', 'app-stats.js', 'app-settings.js', 'app-calendar.js', 'app-flip.js']) {
  const modSrc = fs.readFileSync(path.join(ROOT, 'src', mod), 'utf8')
  ok(`${mod} 不引入 !important`, !/!important/.test(modSrc))
  ok(`${mod} 不写死主题色（无 hex 颜色）`, !/#[0-9a-fA-F]{3,8}\b/.test(modSrc))
}
const html15 = fs.readFileSync(path.join(ROOT, 'highlight-app.html'), 'utf8')
const sw15 = fs.readFileSync(path.join(ROOT, 'service-worker.js'), 'utf8')
ok('app-pages.js 在 app.js 前加载且已加入 SW SHELL',
  html15.indexOf('src="src/app-pages.js"') > 0 && html15.indexOf('src="src/app-pages.js"') < html15.indexOf('src="src/app.js"') && sw15.includes("'./src/app-pages.js'"))
for (const mod of ['app-stats.js', 'app-settings.js', 'app-calendar.js', 'app-flip.js']) {
  const tag = `src="src/${mod}"`
  ok(`${mod} 在 app.js 前加载且已加入 SW SHELL`,
    html15.indexOf(tag) > 0 && html15.indexOf(tag) < html15.indexOf('src="src/app.js"') && sw15.includes(`'./src/${mod}'`))
}

console.log(`design_tokens: ${pass} pass / ${fail} fail`)
process.exit(fail ? 1 : 0)
