#!/usr/bin/env node
/**
 * cite_doc.cjs —— 写作区「找素材」文档段落模式端到端测试（2026-12-31）
 *
 * 覆盖：
 *  1. 找素材抽屉顶部有「高亮块 / 文档段落」两态切换；切到文档段落：空搜索展示最近文档，搜索命中片段带 <mark>
 *  2. 点命中片段 → 进入「文档内选择」（返回按钮 + 段落列表），不离开写作区（#dw-text 仍在）
 *  3. 文档内勾选多段 → 底部条计数 → 插入：按文档顺序插入到原光标处、关闭抽屉、正文落盘、不登记卡片来源
 *
 * 用法：node verify/cite_doc.cjs（需在 apps/highlight-app 目录下）
 */
'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { JSDOM } = require('jsdom')
const HERE = path.resolve(__dirname, '..')
const out = []
let pass = 0, fail = 0
const ok = (name, cond, extra) => {
  if (cond) { pass++; out.push(`  ✅ ${name}${extra ? '  ' + extra : ''}`) }
  else { fail++; out.push(`  ❌ ${name}${extra ? '  ' + extra : ''}`) }
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

class FakeLS {
  constructor() { this.m = new Map() }
  get length() { return this.m.size }
  key(i) { const a = Array.from(this.m.keys()); return i < a.length ? a[i] : null }
  getItem(k) { return this.m.has(k) ? this.m.get(k) : null }
  setItem(k, v) { this.m.set(k, String(v)) }
  removeItem(k) { this.m.delete(k) }
  clear() { this.m.clear() }
}

async function main() {
  globalThis.localStorage = new FakeLS()
  globalThis.window = globalThis
  const htmlRaw = fs.readFileSync(path.join(HERE, 'highlight-app.html'), 'utf8')
  const inlineHtml = htmlRaw.replace(/<script src="([^"]+)" defer><\/script>/g, (m, src) => {
    return '<script>\n' + fs.readFileSync(path.join(HERE, src), 'utf8').replace(/<\/script/gi, '<\\/script') + '\n</script>'
  }).replace(/<script>\s*if \('serviceWorker' in navigator[\s\S]*?<\/script>/, '')
  const dom = new JSDOM(inlineHtml, { url: 'https://hlb.test/#/draft', runScripts: 'dangerously', pretendToBeVisual: true })
  const w = dom.window
  const errs = []
  w.addEventListener('error', (e) => errs.push(e.message || String(e.error || e)))
  w.HTMLElement.prototype.scrollIntoView = function () {}
  w.matchMedia = w.matchMedia || function (q) { return { matches: q.includes('max-width'), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} } }
  w.URL.createObjectURL = () => 'blob:mock'
  w.URL.revokeObjectURL = () => {}
  await wait(300)
  const H = w.__HLB
  const $ = (s) => w.document.querySelector(s)
  const $$ = (s) => Array.from(w.document.querySelectorAll(s))
  ok('应用加载成功', !!H && typeof H.openCiteSheet === 'function')
  if (!$('#dw-text')) { w.location.hash = '#/draft'; H.render(); await wait(100) }
  ok('写作区正文框存在', !!$('#dw-text'))

  // 注入一篇可控文档（段落化：标题自成一段、空行分段）
  H.S.snap.docs = H.S.snap.docs || []
  H.S.snap.docs.push({
    path: '测试目录/复利与写作.md', name: '复利与写作.md', mtime: Date.now(), mode: 'full',
    text: '# 复利与写作\n\n复利来自长期不间断的小额积累，写作也一样。\n\n量子纠缠只是干扰段落，不含关键词。\n\n## 每日练习\n\n每天写三百字，坚持一年就是十万字，这是复利的另一种形式。\n',
  })
  H.store.saveDraft({ text: '开头结尾', src: [] })
  H.render()
  await wait(40)
  const ta = $('#dw-text')
  ta.focus()
  ta.setSelectionRange(2, 2)
  ta.dispatchEvent(new w.Event('pointerdown'))
  ta.dispatchEvent(new w.Event('select'))
  $('#dw-find').click()
  await wait(60)
  ok('找素材面板打开且为右侧抽屉样式（含两态切换）', !!$('#cite-sheet') && !$('#cite-sheet').hidden && $$('#cite-sheet [data-cs-kind]').length === 2)
  ok('抽屉宽度为右侧抽屉口径（≤440px 而非整屏）', /width:\s*min\(440px/.test(fs.readFileSync(path.join(HERE, 'library-hub.css'), 'utf8')))

  // 切到「文档段落」：空搜索展示最近文档
  $$('#cite-sheet [data-cs-kind]')[1].click()
  await wait(30)
  ok('切到文档段落：工具条/标签条隐藏，首屏展示最近文档', $('#cs-blocktools').hidden && $('#cs-tags').hidden && $('#cs-list [data-cs-doc]'))
  ok('最近文档包含注入的文档', $('#cs-list').textContent.includes('复利与写作'))

  // 搜索命中片段
  const q = $('#cs-q')
  q.value = '复利'
  q.dispatchEvent(new w.Event('input'))
  await wait(30)
  const hitRows = $$('#cs-list [data-cs-doc]')
  ok('搜索命中文档片段并带 <mark> 高亮', hitRows.length >= 1 && $('#cs-list').innerHTML.includes('<mark>复利</mark>'))
  ok('命中片段只展示命中的段落（不含无关段落）', !$('#cs-list').textContent.includes('量子纠缠'))

  // 点命中片段进入文档内选择
  hitRows[0].click()
  await wait(30)
  ok('进入文档内选择：出现返回按钮与段落列表', !$('#cs-dochead').hidden && $('#cs-dochead [data-cs-docback]') && $$('#cs-list [data-cs-para]').length >= 3)
  ok('仍在写作区（未离开页面：#dw-text 仍在）', !!$('#dw-text'))
  const paras = $$('#cs-list [data-cs-para]')
  ok('段落带行号提示与复选框', paras[0].querySelector('.cite-item-sub') && paras[0].querySelector('.cite-chk'))

  // 勾选两段（第 2 段与标题之后顺序：paras[1]、paras[2]），验证按文档顺序插入
  paras[2].click()
  await wait(10)
  paras[1].click()
  await wait(10)
  ok('勾选段落底部条实时计数并显示插入按钮', !$('#cs-foot').hidden && /已选 2 段/.test($('#cs-sel-info').textContent) && /插入 2 段/.test($('#cs-batch-btn').textContent))
  $('#cs-batch-btn').click()
  await wait(40)
  const d = H.store.loadDraft()
  ok('插入后抽屉关闭、焦点回到写作区', $('#cite-sheet').hidden === true && !!$('#dw-text'))
  ok('两段按文档顺序插到原光标处（第 2 字后、「结尾」之前）', d.text.indexOf('复利来自') > 0 && d.text.indexOf('复利来自') < d.text.indexOf('量子纠缠') && d.text.indexOf('量子纠缠') < d.text.indexOf('结尾') && d.text.startsWith('开头'), JSON.stringify(d.text))
  ok('文档段落不登记卡片来源（src 仍为空）', d.src.length === 0)

  // 返回按钮回到搜索态
  $('#dw-find').click()
  await wait(40)
  $$('#cite-sheet [data-cs-kind]')[1].click()
  await wait(20)
  q.value = '复利'
  q.dispatchEvent(new w.Event('input'))
  await wait(20)
  $('#cs-list [data-cs-doc]').click()
  await wait(20)
  $('#cs-dochead [data-cs-docback]').click()
  await wait(20)
  ok('返回按钮回到搜索态（文档头隐藏、命中列表恢复）', $('#cs-dochead').hidden && !!$('#cs-list [data-cs-doc]'))
  H.closeCiteSheet()

  // 切回高亮块态仍可用
  $('#dw-find').click()
  await wait(40)
  $$('#cite-sheet [data-cs-kind]')[1].click()
  await wait(20)
  $$('#cite-sheet [data-cs-kind]')[0].click()
  await wait(20)
  ok('切回高亮块态：工具条与标签条恢复', !$('#cs-blocktools').hidden && $('#cs-list').textContent.length > 0)
  H.closeCiteSheet()

  ok('全程无未捕获页面 JS 异常', errs.length === 0, errs.join(' | '))
  console.log(out.join('\n'))
  console.log(`\n—— cite_doc 结果：**${pass} 通过 / ${fail} 失败**`)
  process.exit(fail ? 1 : 0)
}
main().catch((e) => { console.error(e); process.exit(1) })
