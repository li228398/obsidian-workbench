/* v1_4_polish_esc.cjs —— 2027-01-01 App v1.4 移动端图例压缩 + 草稿原文内联卡片转义回归 */
const path = require('path')
const fs = require('fs')
const base = path.resolve(__dirname, '..')
const { JSDOM } = require('jsdom')
let pass = 0, fail = 0
const ok = (name, cond, extra) => { if (cond) { pass++ } else { fail++; console.error('FAIL', name, extra || '') } }
const tick = (ms) => new Promise((r) => setTimeout(r, ms))

;(async () => {
  const appSrc = fs.readFileSync(path.join(base, 'src', 'app.js'), 'utf8')
  const css = fs.readFileSync(path.join(base, 'redesign.css'), 'utf8')
  const cssSeg = css.slice(css.indexOf('v1.4 移动端收尾'))
  ok('样式段追加了 v1.4 移动端图例压缩块', cssSeg.length > 0)
  ok('移动端主题图例压成两列且保持 28px 触控高度', /\.dt-theme-legend\{display:grid;grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/.test(cssSeg) && /\.dt-theme-leg\{[^}]*min-height:28px/.test(cssSeg))
  ok('移动端收掉增长图图例里的重复口径长句', /\.dt-grow-legend small\{display:none\}/.test(cssSeg))
  ok('新增样式不使用 !important', !cssSeg.includes('!important'))
  ok('草稿内联引用卡对标题 / 摘要 / 块号 / 悬停全文全部走 esc()', /data-rich-goto="\$\{esc\(p\.id\)\}"/.test(appSrc) && /title="\$\{esc\('《' \+ title \+ '》\\n' \+ full\)\}"/.test(appSrc) && /class="dw-ric-x">\$\{esc\(excerpt\)\}/.test(appSrc) && /class="dw-rich-gone">〔引用缺失 · \$\{esc\(p\.id\)\}〕/.test(appSrc))

  const htmlRaw = fs.readFileSync(path.join(base, 'highlight-app.html'), 'utf8')
  const inlineHtml = htmlRaw.replace(/<script src="([^"]+)" defer><\/script>/g, (_m, src) => {
    return '<script>\n' + fs.readFileSync(path.join(base, src), 'utf8').replace(/<\/script/gi, '<\\/script') + '\n</script>'
  }).replace(/<script>\s*if \('serviceWorker' in navigator[\s\S]*?<\/script>/, '')

  const dom = new JSDOM(inlineHtml, { url: 'https://hlb.test/#/draft', runScripts: 'dangerously', pretendToBeVisual: true })
  const w = dom.window
  const errs = []
  w.addEventListener('error', (e) => errs.push(e.message || String(e.error || e)))
  w.HTMLElement.prototype.scrollIntoView = function () {}
  w.matchMedia = w.matchMedia || function (q) { return { matches: q.includes('max-width'), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} } }
  w.URL.createObjectURL = () => 'blob:mock'
  w.URL.revokeObjectURL = () => {}

  await tick(350)
  const H = w.__HLB
  const doc = w.document
  const blocks = H && H.S && H.S.snap && H.S.snap.blocks || []
  ok('应用加载成功并进入写作区', !!H && blocks.length > 0 && !!doc.querySelector('#dw-text'))

  const b = blocks[0]
  b.title = '<img src=x onerror="window.__xss=1">标题'
  b.content = '<script>window.__xss=2<\/script>正文摘要琥珀色晨光'
  blocks.forEach((x) => { x.theme = '<img src=x onerror="window.__xss=3">主题' })
  H.addToDraftRef(b)
  await tick(120)

  const rich = doc.querySelector('#dw-rich')
  const inline = rich && rich.querySelector('.dw-ric')
  ok('恶意内容插入草稿后仍渲染内联引用卡片', !!inline && inline.textContent.includes('正文摘要琥珀色晨光'))
  ok('内联引用卡片不注入 img/script，onerror 不执行', !rich.querySelector('img') && !rich.querySelector('script') && w.__xss === undefined)
  ok('内联卡片悬停 title 保留转义后的原文', (inline.getAttribute('title') || '').includes('<script>window.__xss=2'))
  const card = doc.querySelector('#dw-refbox .dw-ref-card')
  ok('引用条卡片同样不注入恶意标签', !!card && !card.querySelector('img') && !card.querySelector('script') && w.__xss === undefined)
  const ta = doc.querySelector('#dw-text')
  ok('草稿存储仍只存块号 token', ta.value.includes('〔引:') && !ta.value.includes('琥珀色'))

  if (typeof H.go === 'function') H.go('#/data')
  else w.location.hash = '#/data'
  await tick(260)
  const legend = doc.querySelector('.dt-theme-legend')
  ok('数据页主题图例渲染并转义恶意主题名', !!legend && !legend.querySelector('img') && !legend.querySelector('script') && w.__xss === undefined && legend.textContent.includes('<img'))
  ok('整个走查过程无未捕获页面异常', errs.length === 0, errs.join(' | '))

  console.log(`v1_4_polish_esc: ${pass} pass / ${fail} fail`)
  process.exit(fail ? 1 : 0)
})().catch((e) => { console.error(e); process.exit(1) })
