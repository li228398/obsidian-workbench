#!/usr/bin/env node
/**
 * P1 回复草稿专项回归（2026-11-04 · CodeBuddy 临时接管）
 *
 * 覆盖《13-临时接管说明》§3 给 WorkBuddy 的核实要点：
 *   一、契约：sha256 口径未变 / draftsHash / cardSetFp / 宽容校验（缺失跳过、不一致只警告）
 *   二、store：draftId 生命周期 / 使用事件幂等 / 事件不带正文与聚合值
 *   三、App：drafts 索引展示 / 复制成稿才提醒且同指纹只一次 / 导出离线信封
 *
 * 用法：NODE_PATH=<node workspace/node_modules> node verify/p1_reply_draft.cjs
 */
'use strict'

const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')

const HERE = path.join(__dirname, '..')
const SNAP_LEGACY = path.join(HERE, 'sample', 'snapshot.json')
const SNAP_DRAFTS = path.join(HERE, 'sample', 'snapshot.plugin.json')

let jsdom
try { jsdom = require('jsdom') } catch (e) {
  console.error('需要 jsdom：NODE_PATH 指向 node workspace/node_modules')
  process.exit(2)
}
const { JSDOM } = jsdom

let pass = 0, fail = 0
const out = []
const ok = (name, cond, extra) => {
  if (cond) { pass++; out.push(`  ✅ ${name}${extra ? '  ' + extra : ''}`) }
  else { fail++; out.push(`  ❌ ${name}${extra ? '  ' + extra : ''}`) }
}
const head = (t) => out.push('', `## ${t}`)

/* ============================================= 一、契约层（纯 Node） */
head('一、contract：哈希口径与宽容校验')
const contract = (require(path.join(HERE, 'src', 'contract.js')), globalThis.HL.contract)
const sampleText = fs.readFileSync(SNAP_DRAFTS, 'utf8')
const sample = JSON.parse(sampleText)

ok('sha256Hex 与 node crypto 一致（ASCII）',
  contract.sha256Hex('abc') === crypto.createHash('sha256').update('abc').digest('hex'))
ok('sha256Hex 与 node crypto 一致（中文）',
  contract.sha256Hex('回复草稿') === crypto.createHash('sha256').update('回复草稿', 'utf8').digest('hex'))
ok('blocks 的 sha256 口径未变（仍是原值）',
  sample.sha256 === '86f8b2b73347f439b66ca63145b939a05ebb50144b1e1e7ea5bed277591878e9')
ok('draftsDigest 与样例一致', contract.draftsDigest(sample.drafts) === sample.draftsHash)
ok('cardSetFp 与样例一致',
  contract.cardSetFp(sample.drafts[0].cardIds) === sample.drafts[0].cardSetFp)
ok('集合指纹忽略勾选顺序',
  contract.cardSetFp(['b', 'a']) === contract.cardSetFp(['a', 'b', 'a']))

let r = contract.validateText(sampleText)
ok('带 drafts 的新快照 ok=true', r.ok === true)
ok('完好索引不产生 warnings', (r.warnings || []).length === 0)

const bad = JSON.parse(sampleText)
bad.draftsCount = 99
r = contract.validate(bad, sampleText.length)
ok('draftsCount 不符只加 warnings，不判致命', r.ok === true && r.warnings.length === 1, JSON.stringify(r.warnings))
ok('警告文案按口径给出去重不可用提示', /去重提醒暂不可用/.test(r.warnings[0]))

const badHash = JSON.parse(sampleText)
badHash.draftsHash = '0'.repeat(64)
r = contract.validate(badHash, sampleText.length)
ok('draftsHash 不符只加 warnings', r.ok === true && r.warnings.length === 1)

const legacy = JSON.parse(sampleText)
delete legacy.drafts; delete legacy.draftsCount; delete legacy.draftsHash
r = contract.validate(legacy, sampleText.length)
ok('老快照缺 drafts 字段 → 整段跳过、无警告、不算错',
  r.ok === true && (r.warnings || []).length === 0)
r = contract.validateText('这不是 JSON')
ok('坏 JSON 仍返回 warnings:[]（形状统一）', Array.isArray(r.warnings) && r.warnings.length === 0)

/* ============================================= 二、store 层（最小桩） */
head('二、store：draftId 与使用事件')
function mkStore() {
  const mem = new Map()
  const ls = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v)),
    removeItem: (k) => mem.delete(k),
    clear: () => mem.clear(),
    key: (i) => Array.from(mem.keys())[i] || null,
    get length() { return mem.size },
  }
  const win = { localStorage: ls, addEventListener() { }, removeEventListener() { } }
  const mod = { exports: {} }
  const fn = new Function('window', 'localStorage', 'module', 'exports', 'document',
    fs.readFileSync(path.join(HERE, 'src', 'store.js'), 'utf8'))
  fn(win, ls, mod, mod.exports, { addEventListener() { }, readyState: 'complete' })
  return mod.exports
}
const st = mkStore()
const id0 = st.loadDraft().draftId
ok('draftId 由 App 生成（app- 前缀）', /^app-/.test(id0), id0)
ok('同一生命周期内 draftId 不变', st.loadDraft().draftId === id0)
const id1 = st.draftClear().draftId
ok('清空写作区后换新 draftId', id1 !== id0 && st.loadDraft().draftId === id1)

st.pushUsageEvent({ draftId: id1, cardIds: ['hl-b', 'hl-a'], mode: 'draft', ts: 1 })
st.pushUsageEvent({ draftId: id1, cardIds: ['hl-a', 'hl-b'], mode: 'draft', ts: 2 })
let evs = st.loadUsageEvents()
ok('同一 (draftId, 卡集合, mode) 只记一次', evs.length === 1, String(evs.length))
ok('cardIds 排序去重', evs[0].cardIds.join(',') === 'hl-a,hl-b')
ok('事件不带正文、不带聚合值',
  !('text' in evs[0]) && !('excerpt' in evs[0]) && !('usageCount' in evs[0]))
st.pushUsageEvent({ draftId: id1, cardIds: ['hl-c'], mode: 'copy', ts: 3 })
ok('不同 mode 算不同事件', st.loadUsageEvents().length === 2)
st.pushCite({ id: 'hl-d', ts: 4, mode: 'quote', chars: 10, excerpt: '原文片段' })
evs = st.loadUsageEvents()
ok('单卡引用自动产出使用事件', evs.length === 3 && evs[0].cardIds[0] === 'hl-d')
ok('自动事件不含 excerpt（正文不写回）', !('excerpt' in evs[0]))

/* ============================================= 三、App 层（jsdom） */
head('三、App：草稿索引 / 查重提醒 / 离线信封')

let html = fs.readFileSync(path.join(HERE, 'highlight-app.html'), 'utf8')
html = html.replace(/<script src="(src\/[^"]+)"[^>]*><\/script>/g, (_, p) =>
  `<script>\n${fs.readFileSync(path.join(HERE, p), 'utf8')}\n</script>`)
html = html.replace(/<script>\s*if \('serviceWorker'[\s\S]*?<\/script>/, '')

const errors = []
const dom = new JSDOM(html, { url: 'https://hlb.test/?nodemo=1', runScripts: 'dangerously', pretendToBeVisual: true })
const w = dom.window
const d = w.document
w.Element.prototype.scrollIntoView = function () { }
w.scrollTo = function () { }
w.HTMLElement.prototype.scrollTo = function () { }
if (!w.URL.createObjectURL) w.URL.createObjectURL = () => 'blob:stub'
if (!w.URL.revokeObjectURL) w.URL.revokeObjectURL = () => { }
Object.defineProperty(w.navigator, 'clipboard', {
  value: { writeText: () => Promise.resolve() }, configurable: true,
})
let lastDownload = ''
w.HTMLAnchorElement.prototype.click = function () { lastDownload = this.download || lastDownload }
w.addEventListener('error', (e) => errors.push(String(e.message || e.error)))
const $ = (s) => d.querySelector(s)
const $$ = (s) => Array.from(d.querySelectorAll(s))
const tick = (ms) => new Promise((r) => setTimeout(r, ms || 0))
const goHash = async (h) => { w.location.hash = h; await tick(40) }

;(async () => {
  await new Promise((r) => { if (d.readyState === 'complete') r(); else w.addEventListener('load', r) })
  await tick(20)
  const S = w.__HLB.S
  const store = w.HL.store

  // 先灌一份无 drafts 的老快照，确认没有多余提示；再灌带 drafts 的新快照
  w.__HLB.ingestText(fs.readFileSync(SNAP_LEGACY, 'utf8'), 'snapshot.json')
  await tick(60)
  await goHash('#/draft')
  ok('老快照显示 0 篇与空态说明（不假装已有草稿）',
    /插件里已有的回复草稿 · 0 篇/.test($('#main').textContent) &&
    /镜像里还没有草稿索引/.test($('#main').textContent))

  w.__HLB.ingestText(sampleText, 'snapshot.plugin.json')
  await tick(80)
  await goHash('#/draft')
  ok('镜像 drafts 索引进了 S.snap', Array.isArray(S.snap.drafts) && S.snap.drafts.length === 2)
  ok('完好索引不显示警告', (S.draftWarnings || []).length === 0)
  ok('写作区显示「插件里已有的回复草稿 · 2 篇」',
    /插件里已有的回复草稿 · 2 篇/.test($('#main').textContent))
  ok('有「导出使用记录」按钮', !!$('#dw-usage'))

  // 宽容校验：半截索引只提示，不挡住 App
  const partial = JSON.parse(sampleText)
  partial.drafts = partial.drafts.slice(0, 1)
  w.__HLB.ingestText(JSON.stringify(partial), 'snapshot.partial.json')
  await tick(60)
  await goHash('#/draft')
  ok('draftsCount 不符 → S.draftWarnings 有提示且 ok 未破坏',
    (S.draftWarnings || []).length === 1 && !S.snapBroken)
  ok('写作区把警告显示出来', /去重提醒暂不可用/.test($('#main').textContent))
  w.__HLB.ingestText(sampleText, 'snapshot.plugin.json')
  await tick(60)
  await goHash('#/draft')

  // 挑两张不在样例 drafts 里的卡，保证第一次复制不触发查重
  const usedInSample = new Set(sample.drafts.flatMap((x) => x.cardIds || []))
  const picked = (S.snap.blocks || []).filter((b) => !usedInSample.has(b.id)).slice(0, 2)
  ok('找到两张不与样例草稿重合的卡', picked.length === 2)
  store.draftClear()
  for (const b of picked) store.draftAppend(b, b.content)
  w.__HLB.render()
  await tick(40)
  const ids = picked.map((b) => b.id).sort()
  ok('写作区有两张来源', store.loadDraft().src.length === 2)

  $('#dw-copy').click()
  await tick(100)
  evs = store.loadUsageEvents()
  ok('复制成稿写了一条批量事件', evs.length === 1, JSON.stringify(evs.map((e) => e.mode)))
  ok('事件带完整 cardIds（不是逐卡拆开）', evs[0].cardIds.join(',') === ids.join(','))
  ok('事件 mode=draft 且 draftId 是当前生命周期',
    evs[0].mode === 'draft' && evs[0].draftId === store.loadDraft().draftId)
  ok('没有弹查重抽屉', $('#drawer').hidden === true)

  // 制造「已有同款草稿」：往本机事件里塞一条同集合、不同 draftId 的记录
  store.pushUsageEvent({ draftId: 'app-other', cardIds: ids, mode: 'draft', ts: Date.now() - 10000 })
  store.draftClear()
  for (const b of picked) store.draftAppend(b, b.content)
  w.__HLB.render()
  await tick(40)
  $('#dw-copy').click()
  await tick(60)
  ok('同款卡片触发强提醒抽屉', $('#drawer').hidden === false && /是不是写过了/.test($('#drawer-title').textContent))
  ok('提醒给「仍要复制」的可点入口', !!$('#dw-dup-copy'))
  ok('强提醒里写明完全相同', /完全相同/.test($('#drawer-body').textContent))
  const before = store.loadUsageEvents().length
  $('#dw-dup-copy').click()
  await tick(100)
  // 用户明确「仍要复制」= 新草稿生命周期，算新的一次使用；但同一生命周期内重复复制不加
  ok('仍要复制记为新草稿的一次使用', store.loadUsageEvents().length === before + 1)
  const afterCopy = store.loadUsageEvents().length
  $('#dw-copy').click()
  await tick(60)
  ok('同一指纹本次生命周期不再重复提醒', $('#drawer').hidden === true)
  ok('改了再复制不重复计数', store.loadUsageEvents().length === afterCopy)

  // 导出离线信封
  $('#dw-usage').click()
  await tick(40)
  ok('导出文件名符合 hlb-usage-<日期>-<8位hash>.json',
    /^hlb-usage-\d{8}-[0-9a-f]{8}\.json$/.test(lastDownload), lastDownload)
  const payload = { schemaVersion: 1, exportedAt: Date.now(), source: 'app', events: store.loadUsageEvents() }
  ok('导出载荷不含正文 / 聚合值字段',
    !/excerpt|usageCount|"text"/.test(JSON.stringify(payload)))

  const realErrors = errors.filter((e) => !/Not implemented/.test(e))
  ok('运行期没有未捕获错误', realErrors.length === 0, realErrors.slice(0, 2).join(' | '))

  out.push('', `---`, '', `- 结果：**${pass} 通过 / ${fail} 失败**`, '')
  console.log(out.join('\n'))
  process.exit(fail ? 1 : 0)
})().catch((e) => {
  console.error(out.join('\n'))
  console.error('脚本异常：', e)
  process.exit(1)
})
