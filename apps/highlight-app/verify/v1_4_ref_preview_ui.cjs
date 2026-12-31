/* v1_4_ref_preview_ui.cjs —— 2026-12-31 App 草稿引用条 / 预览开关 jsdom 端到端回归 */
const path = require('path')
const fs = require('fs')
const base = path.resolve(__dirname, '..')
const { JSDOM } = require('jsdom')
let pass = 0, fail = 0
const ok = (name, cond, extra) => { if (cond) { pass++ } else { fail++; console.error('FAIL', name, extra || '') } }
const tick = (ms) => new Promise((r) => setTimeout(r, ms))

;(async () => {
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
  const blocks = H && H.S && H.S.snap && H.S.snap.blocks || []
  ok('应用加载成功并进入写作区', !!H && blocks.length > 0 && !!w.document.querySelector('#dw-text'))
  const b = blocks[0]
  b.title = '测试引用标题'
  b.content = '引用预览完整原文标识词琥珀色晨光'
  H.addToDraftRef(b)
  await tick(120)

  const doc = w.document
  const box = doc.querySelector('#dw-refbox')
  ok('写作区插入引用后显示引用条', !!box && !box.hidden)
  const card = box && box.querySelector('.dw-ref-card')
  ok('引用条卡片显示标题和原文摘要', !!card && card.textContent.includes('测试引用标题') && card.textContent.includes('琥珀色'))
  const ta = doc.querySelector('#dw-text')
  ok('草稿正文只存块号 token，不复制原文', ta.value.includes('〔引:') && !ta.value.includes('琥珀色'), ta.value)

  const toggle = box.querySelector('[data-ref-toggle]')
  toggle.click()
  await tick(50)
  const prev = box.querySelector('[data-ref-preview]')
  ok('点击预览草稿后显示行内引用样式与标题', !!prev && !prev.hidden && prev.textContent.includes('参见') && prev.textContent.includes('测试引用标题') && !!prev.querySelector('.dw-ref-inline'))
  const inline = prev && prev.querySelector('.dw-ref-inline')
  ok('预览只留标题、悬停可看完整原文', !!inline && !prev.textContent.includes('琥珀色') && (inline.getAttribute('title') || '').includes('琥珀色'))
  toggle.click()
  await tick(30)
  ok('再次点击收起预览', prev.hidden === true)

  H.openDraftPeek()
  await tick(160)
  const pbox = doc.querySelector('#dp-refbox')
  const pcard = pbox && pbox.querySelector('.dw-ref-card')
  ok('随身草稿抽屉也显示引用条与标题', !!pbox && !pbox.hidden && !!pcard && pcard.textContent.includes('测试引用标题'))
  ok('全程无未捕获页面 JS 异常', errs.length === 0, errs.join('; '))

  console.log(`v1_4_ref_preview_ui: ${pass} pass / ${fail} fail`)
  process.exit(fail ? 1 : 0)
})().catch((e) => { console.error(e); process.exit(1) })
