/**
 * v1_pack.cjs —— 「我的数据包 v1」+ 数据健康 + 大快照存储降级（v1.0）
 *
 * 分三层取证：
 *   ① 纯数据层：build/parse/checksum/diff/apply，注入假 localStorage，验证绝不静默覆盖
 *   ② store 层：prev 写入失败的可见提示（P2-03）、大快照迁 IndexedDB 与同步读法兼容
 *   ③ jsdom 集成：#/health 真的渲染出卡片、设置页有导入入口、新脚本进了 SW 与 HTML
 */
'use strict'

const fs = require('node:fs')
const path = require('node:path')
const HERE = path.join(__dirname, '..')
let pass = 0, fail = 0
const out = []
const ok = (name, cond, extra) => {
  if (cond) { pass++; out.push(`  ✅ ${name}${extra ? '  ' + extra : ''}`) }
  else { fail++; out.push(`  ❌ ${name}${extra ? '  ' + extra : ''}`) }
}
const head = (t) => out.push('', `## ${t}`)
const tick = (ms) => new Promise((r) => setTimeout(r, ms || 0))

/* ---------------------------------------------------------- 假 localStorage */
class FakeLS {
  constructor() { this.m = new Map(); this.blockPrev = false }
  get length() { return this.m.size }
  key(i) { const a = Array.from(this.m.keys()); return i < a.length ? a[i] : null }
  getItem(k) { return this.m.has(k) ? this.m.get(k) : null }
  setItem(k, v) {
    if (this.blockPrev && k === 'hlb:snap:prev') throw new Error('QuotaExceededError')
    this.m.set(k, String(v))
  }
  removeItem(k) { this.m.delete(k) }
  clear() { this.m.clear() }
}
const L = new FakeLS()
globalThis.localStorage = L

require('../src/pack.js')
require('../src/store.js')
const { pack, store } = globalThis.HL
const { readVersion, isAtLeast } = require('./version.cjs')

/* ------------------------------------------------------------ ① 数据层 */
head('① 数据包格式、校验与差异预览')

L.setItem('hlb:snap:cur', '{"snapshot":"should-not-be-in-pack"}')
L.setItem('hlb:snap:prev', '{"snapshot":"old"}')
L.setItem('hl-like:b1', '1')
L.setItem('hl-likemeta:b1', '{"t":"读书"}')
L.setItem('hl-read:b2', String(Date.now()))
L.setItem('hlb:notes', JSON.stringify([{ id: 'n1' }, { id: 'n2' }]))
L.setItem('hlb:draft', JSON.stringify({ text: '一段草稿', src: [] }))
L.setItem('hlb:settings', '{"theme":"forest"}')
L.setItem('window.unrelated', 'ignore-me')

const keys = pack.collect()
ok('只收本机白名单键', Object.keys(keys).length === 6, `${Object.keys(keys).length} 项`)
ok('快照正文不进数据包', !('hlb:snap:cur' in keys) && !('hlb:snap:prev' in keys))
ok('非白名单键不进数据包', !('window.unrelated' in keys))
ok('分组统计：闪念按数组条数', pack.summarize(keys).notes.items === 2)
ok('分组统计：喜欢按散键计数', pack.summarize(keys).like.items === 2)

const built = pack.build(keys, { appVer: 'v1.0', snapshot: { sha256: 'abc', generatedAt: 1, blocks: 3 } })
const parsed = pack.parse(built.text)
ok('build → parse 往返成功', parsed.ok, parsed.reason || '')
ok('格式版本 = 1', parsed.ok && parsed.payload.formatVersion === 1)
ok('校验值随包带上', /"checksum"/.test(built.text))
ok('元信息带上 App 版本与快照指纹', parsed.ok && parsed.payload.appVer === 'v1.0' && parsed.payload.snapshot.blocks === 3)

const obj = JSON.parse(built.text)
obj.sections.keys['hlb:notes'] = '[{"id":"tampered"}]'
ok('改坏内容会被校验值拒绝', pack.parse(JSON.stringify(obj)).reason === 'checksum')
const reordered = JSON.parse(built.text)
const reKeys = {}
Object.keys(reordered.sections.keys).reverse().forEach((k) => { reKeys[k] = reordered.sections.keys[k] })
reordered.sections.keys = reKeys
ok('仅重排字段顺序不误判', pack.parse(JSON.stringify(reordered)).ok)
ok('非法 JSON 拒绝', pack.parse('{oops').reason === 'json-failed')
ok('别的文件拒绝', pack.parse('{"app":"other","kind":"x"}').reason === 'not-hlbpack')
const tooNew = JSON.parse(built.text); tooNew.formatVersion = 99
ok('格式过新拒绝并提示更新 App', /更新 App/.test(pack.parse(JSON.stringify(tooNew)).errors.join('')))
const noSec = JSON.parse(built.text); delete noSec.sections
ok('缺 sections 拒绝', pack.parse(JSON.stringify(noSec)).reason === 'no-sections')

const malicious = Object.assign({}, keys, { 'hlb:snap:cur': 'BAD', '../../etc/passwd': 'BAD' })
const filtered = pack.parse(JSON.stringify(Object.assign(JSON.parse(built.text), {
  sections: { keys: malicious, count: Object.keys(malicious).length },
  checksum: pack.checksum(pack.canonical(malicious)),
})))
ok('parse 过滤掉快照键与非法键', filtered.ok && !('hlb:snap:cur' in filtered.keys) && filtered.warnings.length > 0)

head('② 差异预览与两种导入策略')
const before = pack.collect()
const incoming = {
  'hlb:notes': JSON.stringify([{ id: 'n1' }, { id: 'n2' }, { id: 'n3' }]),
  'hl-like:b9': '2',
  'hlb:settings': '{"theme":"ink"}',
}
const d = pack.diff(incoming)
ok('差异：新增 / 覆盖 / 本机多出 都算出来', d.added === 1 && d.changed === 2 && d.removed > 0,
  `added=${d.added} changed=${d.changed} removed=${d.removed}`)
ok('差异：包内条数按组统计', d.incoming.notes.items === 3)
ok('差异：不写任何东西（纯预览）', JSON.stringify(pack.collect()) === JSON.stringify(before))

const r1 = pack.apply(incoming, 'merge')
ok('合并写入成功', r1.ok && r1.written === 3, JSON.stringify(r1))
ok('合并保留本机多出来的键', L.getItem('hl-like:b1') === '1')
ok('合并覆盖同名键', L.getItem('hlb:settings') === '{"theme":"ink"}')
ok('合并没有删除任何键', r1.removed === 0)

const r2 = pack.apply({ 'hlb:notes': '[]' }, 'replace')
ok('覆盖导入先清空本机白名单键', r2.ok && r2.removed > 0, JSON.stringify(r2))
ok('覆盖后本机多出的键确实没了', L.getItem('hl-like:b1') === null)
ok('覆盖后只留包里的键', L.getItem('hlb:notes') === '[]')

const snapBefore = L.getItem('hlb:snap:cur')
const r3 = pack.apply({ 'hlb:snap:cur': 'EVIL', 'hlb:snap:prev': 'EVIL', 'hlb:notes': '[1]' }, 'merge')
ok('apply 跳过快照键（绝不写副本）', r3.skipped >= 2 && L.getItem('hlb:snap:cur') === snapBefore)
ok('apply 跳过 IndexedDB 标记键', pack.apply({ 'hlb:snap:idb': '1' }, 'merge').skipped >= 1)

pack.markExported()
ok('记录上次备份时间', pack.lastExportAt() > 0)
const si = pack.snapshotInfo()
ok('快照副本信息带 cur / prev 大小', si.curBytes > 0 && si.prevBytes > 0 && si.hasPrev === true)
const su = pack.storageUsage()
ok('存储用量含全部键', su.keys >= 3 && su.bytes > 0 && su.estimatedQuota > 0)

head('③ 静态红线')
const packSrc = fs.readFileSync(path.join(HERE, 'src', 'pack.js'), 'utf8')
ok('数据包层只用本机存储，不联网不写文件',
  !/fetch\(|XMLHttpRequest|showSaveFilePicker|FileSystemWritable|writeFile/.test(packSrc))
ok('导入策略只有 merge / replace', /mode === 'replace'/.test(packSrc) && /'merge'/.test(packSrc))
const appSrc = fs.readFileSync(path.join(HERE, 'src', 'app.js'), 'utf8')
const settingsSrc = fs.readFileSync(path.join(HERE, 'src', 'app-settings.js'), 'utf8')
const css = fs.readFileSync(path.join(HERE, 'styles.css'), 'utf8')
const html = fs.readFileSync(path.join(HERE, 'highlight-app.html'), 'utf8')
const sw = fs.readFileSync(path.join(HERE, 'service-worker.js'), 'utf8')
ok('导航唯一数据源里有数据健康', /key: 'health'/.test(appSrc))
ok('有 #/health 分发与 renderHealth', /tab === 'health'\) return renderHealth\(\)/.test(appSrc) && /function renderHealth\(\)/.test(appSrc))
ok('导入必须先解析预览、确认后才 apply', /S\.packPreview = \{ keys/.test(appSrc) && /function applyPack\(mode\)/.test(appSrc))
ok('覆盖导入要二次确认', /packConfirmReplace/.test(appSrc))
ok('设置页有导入与健康入口', /id="set-pack-import"/.test(appSrc + settingsSrc) && /id="set-health"/.test(appSrc + settingsSrc))
ok('导出文件名是 .hlbpack.json', /\.hlbpack\.json/.test(appSrc))
for (const [name, sel] of [
  ['KPI 卡', '.hp-kpis{'], ['配额条', '.hp-quota-bar{'], ['明细行', '.hp-row{'],
  ['待办行', '.hp-todo-row{'], ['差异预览', '.hp-preview{'], ['窄屏', '@media(max-width:420px)'],
]) ok(`新 class 有 CSS：${name}`, css.includes(sel))
const hpS = css.indexOf('数据健康 · v1.0'), hpH = css.indexOf('*/', hpS), hpE = css.indexOf('/*', hpH + 2)
const hpCss = css.slice(hpS, hpE > hpS ? hpE : undefined)
ok('新增样式全走主题变量', /var\(--panel\)/.test(hpCss) && !/#[0-9a-fA-F]{6}/.test(hpCss))
ok('两个新脚本都进了 HTML 且带 defer', /src\/snapstore\.js" defer/.test(html) && /src\/pack\.js" defer/.test(html))
ok('两个新脚本都进了 SW 预缓存', /'\.\/src\/snapstore\.js'/.test(sw) && /'\.\/src\/pack\.js'/.test(sw))
ok('app.js 仍是最后一个脚本', /src="src\/app\.js"/.test((html.match(/<script src="src\/[^"]+"[^>]*>/g) || []).slice(-1)[0] || ''))
const { ver } = readVersion(HERE)
ok('版本不低于 v1.0', isAtLeast(ver, 'v1.0'), ver)

/* ------------------------------------------------------------ ② store 层 */
head('④ P2-03：prev 写失败不再静默')
L.clear(); L.blockPrev = false
let sv = store.saveSnapshot('SNAP-A')
ok('首次写入 backup=none', sv.persisted && sv.backup === 'none' && !sv.note)
sv = store.saveSnapshot('SNAP-B')
ok('正常换快照 backup=ok', sv.persisted && sv.backup === 'ok' && !sv.note, JSON.stringify(sv))
L.blockPrev = true
sv = store.saveSnapshot('SNAP-C')
ok('prev 写失败时返回 lost', sv.persisted && sv.backup === 'lost', JSON.stringify(sv))
ok('prev 写失败时给可见提示', /空间不足/.test(sv.note) && /备份/.test(sv.note))
L.blockPrev = false
ok('同文本重读不重复写', store.saveSnapshot('SNAP-C').backup === 'ok')

head('⑤ 大快照迁 IndexedDB 与同步读法兼容')
const fakeIdb = {
  available: () => true,
  _m: new Map(),
  put(k, v) { this._m.set(k, v); return Promise.resolve(true) },
  get(k) { return Promise.resolve(this._m.has(k) ? this._m.get(k) : null) },
  del(k) { this._m.delete(k); return Promise.resolve(true) },
  clear() { this._m.clear(); return Promise.resolve(true) },
}
globalThis.HL = globalThis.HL || {}
globalThis.HL.snapstore = fakeIdb
const big = 'X'.repeat(store.SNAP_BIG + 10)
sv = store.saveSnapshot(big)
ok('大快照返回 backup=idb', sv.persisted && sv.backup === 'idb', sv.backup)
ok('写入期间同步读法立刻可用', store.loadSnapshot().text === big)
;(async () => {
  await tick(30)
  ok('异步完成后打上 IndexedDB 标记', L.getItem(store.SNAP_IDB_FLAG) === '1')
  ok('异步完成后释放 localStorage 副本', L.getItem('hlb:snap:cur') === null)
  ok('IndexedDB 里存了 cur 与 prev', fakeIdb._m.get('hlb:snap:cur') === big && !!fakeIdb._m.get('hlb:snap:prev'))
  const asyncRead = await store.loadSnapshotAsync()
  ok('启动异步读取拿到同一份', asyncRead.text === big)
  ok('读完后同步读法仍可用', store.loadSnapshot().text === big)
  const small = store.saveSnapshot('SMALL')
  ok('换回小快照时清掉 IDB 标记', small.backup !== 'idb' && L.getItem(store.SNAP_IDB_FLAG) === null)
  ok('换回小快照时同步读法可用', store.loadSnapshot().text === 'SMALL')

  /* -------------------------------------------------------- ③ jsdom 集成 */
  head('⑥ 页面集成：#/health 真的画出来')
  let JSDOM = null
  try { JSDOM = require('jsdom').JSDOM } catch (e) { /* 环境缺 jsdom */ }
  if (!JSDOM) {
    ok('jsdom 可用', false, '缺少 jsdom，跳过集成层')
  } else {
    let page = fs.readFileSync(path.join(HERE, 'highlight-app.html'), 'utf8')
    page = page.replace(/<script src="(src\/[^"]+)"[^>]*><\/script>/g, (_, p) =>
      `<script>\n${fs.readFileSync(path.join(HERE, p), 'utf8')}\n</script>`)
    page = page.replace(/<script>\s*if \('serviceWorker'[\s\S]*?<\/script>/, '')
    const dom = new JSDOM(page, { url: 'https://hlb.test/', runScripts: 'dangerously', pretendToBeVisual: true })
    const w = dom.window
    w.Element.prototype.scrollIntoView = function () { }
    if (!w.URL.createObjectURL) w.URL.createObjectURL = () => 'blob:stub'
    if (!w.URL.revokeObjectURL) w.URL.revokeObjectURL = () => { }
    const errors = []
    w.addEventListener('error', (e) => errors.push(String(e.message || e.error)))
    await new Promise((r) => { if (w.document.readyState === 'complete') r(); else w.addEventListener('load', r) })
    await tick(60)
    ok('jsdom 里 boot 完成', !!w.__HLB && !!w.__HLB.S)
    ok('jsdom 没有 indexedDB → 自动降级', !!(w.HL && w.HL.snapstore) && w.HL.snapstore.available() === false)
    const snapText = fs.readFileSync(path.join(HERE, 'sample', 'snapshot.json'), 'utf8')
    w.__HLB.ingestText(snapText, 'snapshot.json')
    await tick(80)
    w.location.hash = '#/health'
    await tick(60)
    const d2 = w.document
    ok('健康页有备份状态 KPI', !!d2.querySelector('.hp-kpis .hp-kpi'))
    ok('健康页有配额条', !!d2.querySelector('.hp-quota-bar i'))
    ok('健康页有本机数据明细', !!d2.querySelector('.hp-rows .hp-row'))
    ok('健康页有待办', !!d2.querySelector('.hp-todo-row'))
    ok('健康页有导出 / 导入按钮', !!d2.querySelector('#hp-export') && !!d2.querySelector('#hp-import'))
    ok('健康页有隐藏文件选择器', !!d2.querySelector('#pack-file'))
    ok('健康页写明镜像只读', /只读/.test(d2.querySelector('.health').textContent))
    w.location.hash = '#/settings'
    await tick(60)
    ok('设置页有数据包导入入口', !!d2.querySelector('#set-pack-import') && !!d2.querySelector('#set-health'))
    ok('集成层没有未捕获错误', errors.length === 0, errors.slice(0, 2).join(' | '))
    dom.window.close()
  }

  console.log(out.join('\n'))
  console.log(`\n—— 结果：**${pass} 通过 / ${fail} 失败**`)
  process.exit(fail ? 1 : 0)
})().catch((e) => { console.error(e); process.exit(2) })
