/**
 * E-1c：量「应用卡片风格」里 JS 侧能算清的那一半——CSS 文本多长、拼多久。
 *
 * 用法（build-config 目录）：node perf/bench-skins-css.cjs perf/out/cardSkins.cjs
 */
const path = require('path')
const mod = require(path.resolve(process.argv[2] || 'perf/out/cardSkins.cjs'))
const { generateSkinsCSS, generateThemeSkinCSS, generateDefaultSkinCSS, CARD_SKINS } = mod

function timeIt(label, fn, iters) {
  const v = fn() // warmup
  const t0 = performance.now()
  for (let i = 0; i < iters; i++) fn()
  const ms = performance.now() - t0
  console.log(`${label} ${iters} 次 → ${ms.toFixed(2)}ms（${(ms / iters).toFixed(2)}ms/次）`)
  return v
}

const base = timeIt('generateSkinsCSS()', () => generateSkinsCSS(), 200)
console.log(`  静态部分长度 = ${base.length} 字符 ≈ ${(base.length / 1024).toFixed(1)}KB，覆盖 ${CARD_SKINS.length} 个 skin`)

// 真实主题配置的量级：取前 20 个 skin 当主题的 view/doc 覆盖
const themes = []
for (let i = 0; i < 20; i++) {
  const skin = CARD_SKINS[i % CARD_SKINS.length]
  themes.push({ name: `主题${i}`, viewSkinId: skin.id, docSkinId: skin.id })
}

function buildAll(withThemes) {
  let css = generateSkinsCSS()
  for (const t of withThemes) {
    const viewSkin = CARD_SKINS.find(s => s.id === t.viewSkinId)
    if (viewSkin) css += generateThemeSkinCSS(viewSkin, 'view')
    const docSkin = CARD_SKINS.find(s => s.id === t.docSkinId)
    if (docSkin) css += generateThemeSkinCSS(docSkin, 'doc', 'theme' + t.name)
  }
  return css
}

for (const n of [0, 5, 20, 60]) {
  const css = timeIt(`拼完整 CSS（${n} 个主题覆盖）`, () => buildAll(themes.slice(0, n)), 100)
  console.log(`  总长度 = ${(css.length / 1024).toFixed(1)}KB`)
}
console.log('\n注：以上是 JS 侧「生成 + 拼接」；把这段文本写回 <style>.textContent 会让浏览器重解析整段并重算样式，')
console.log('    这部分浏览器内量不到（02 的 jest/jsdom 也不模拟样式计算），只能按「该不该写」来判断：')
console.log('    全局皮肤 id 只影响 body class，不影响这段 CSS 文本 → 切换皮肤时写回 100% 是白写。')
