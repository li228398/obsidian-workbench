#!/usr/bin/env node
/**
 * v1_5_polish.cjs —— App 1.5 设置页搜索/分区跳转 + 云同步会话令牌回归（豆包工作）
 * 覆盖：
 *  1. 云同步 sessionOnly：Token 只进 sessionStorage，不落入 localStorage 持久配置；会话清空后读不到；关闭开关后迁回 localStorage
 *  2. 设置页渲染搜索框、清空按钮与分区跳转胶囊
 *  3. 输入关键词实时过滤设置分区、隐藏跳转胶囊；无结果时展示空态；清空后全部恢复
 *  4. 搜索词在设置页重渲染后保留；Esc 先清空搜索、再失焦
 * 用法：node verify/v1_5_polish.cjs
 */
'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { JSDOM } = require('jsdom')

const HERE = path.join(__dirname, '..')
let pass = 0, fail = 0
const out = []
const ok = (name, cond, extra) => {
  if (cond) { pass++; out.push(`  ✅ ${name}${extra ? '  ' + extra : ''}`) }
  else { fail++; out.push(`  ❌ ${name}${extra ? '  ' + extra : ''}`) }
}
const head = (t) => out.push('', `## ${t}`)
const tick = (ms) => new Promise((r) => setTimeout(r, ms || 0))

function memStore() {
  const m = new Map()
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)) },
    removeItem: (k) => { m.delete(k) },
    clear: () => { m.clear() },
    _dump: () => Object.fromEntries(m.entries()),
  }
}

;(async () => {
  head('一、云同步 Token 仅本次会话（Node 逻辑）')
  const LS = memStore(), SS = memStore()
  globalThis.localStorage = LS
  globalThis.sessionStorage = SS
  const csPath = require.resolve('../src/cloud-sync.js')
  delete require.cache[csPath]
  require(csPath)
  const cs = globalThis.HL.cloudSync
  const saved1 = cs.saveConfig({ token: 'github_pat_session_123', repo: 'demo/repo', sessionOnly: true })
  const raw1 = JSON.parse(LS.getItem('hlb:ghsync:cfg') || '{}')
  ok('sessionOnly 保存后返回值仍带 Token（供本次使用）', saved1.token === 'github_pat_session_123')
  ok('sessionOnly 时持久配置不落 Token', !raw1.token && raw1.sessionOnly === true, JSON.stringify(raw1))
  ok('sessionOnly 时 Token 单独写入 sessionStorage', SS.getItem('hlb:ghsync:token') === 'github_pat_session_123')
  ok('sessionOnly 读取可还原 Token', cs.loadConfig().token === 'github_pat_session_123')
  SS.clear()
  ok('会话存储清空后读取不到 Token', cs.loadConfig().token === '')
  cs.saveConfig({ token: 'github_pat_persist_456', repo: 'demo/repo', sessionOnly: true })
  cs.saveConfig({ token: 'github_pat_persist_456', repo: 'demo/repo', sessionOnly: false })
  const raw2 = JSON.parse(LS.getItem('hlb:ghsync:cfg') || '{}')
  ok('关闭 sessionOnly 后 Token 迁回 localStorage', raw2.token === 'github_pat_persist_456' && raw2.sessionOnly === false)
  ok('关闭 sessionOnly 时清理 sessionStorage Token', SS.getItem('hlb:ghsync:token') == null)
  delete globalThis.localStorage
  delete globalThis.sessionStorage

  head('二、设置页搜索与分区跳转（jsdom）')
  let html = fs.readFileSync(path.join(HERE, 'highlight-app.html'), 'utf8')
  html = html.replace(/<script src="(src\/[^"]+)"[^>]*><\/script>/g, (_, p) =>
    `<script>\n${fs.readFileSync(path.join(HERE, p), 'utf8')}\n</script>`)
  html = html.replace(/<script>\s*if \('serviceWorker'[\s\S]*?<\/script>/, '')
  const errors = []
  const dom = new JSDOM(html, { url: 'https://hlb.test/', runScripts: 'dangerously', pretendToBeVisual: true })
  const w = dom.window
  const d = w.document
  w.Element.prototype.scrollIntoView = function () { }
  w.addEventListener('error', (e) => errors.push(String(e.message || e.error)))
  const $ = (s) => d.querySelector(s)
  const $$ = (s) => Array.from(d.querySelectorAll(s))
  const wait = () => new Promise((r) => { if (d.readyState === 'complete') return r(); w.addEventListener('load', r) })
  const goHash = async (h) => { w.location.hash = h; await tick(20) }
  const setSearch = (val) => {
    const inp = $('#set-search-q')
    inp.value = val
    inp.dispatchEvent(new w.Event('input', { bubbles: true }))
  }
  const visibleSecs = () => $$('.settings .set-sec').filter((s) => !s.hidden)
  const secByTitle = (title) => $$('.settings .set-sec').find((s) =>
    Array.from(s.querySelectorAll('h3')).some((h) => h.textContent.trim() === title))

  await wait()
  await tick(20)
  const snapText = fs.readFileSync(path.join(HERE, 'sample', 'snapshot.json'), 'utf8')
  w.__HLB.ingestText(snapText, 'snapshot.json')
  await tick(20)
  await goHash('#/settings')

  const allSecs = $$('.settings .set-sec')
  ok('设置页渲染搜索框与清空按钮', !!$('#set-search-q') && !!$('#set-search-clear'))
  ok('设置页渲染分区跳转胶囊', $$('[data-set-jump-to]').length === allSecs.length && allSecs.length >= 8, `${allSecs.length} 个分区`)
  ok('未搜索时全部设置分区可见', visibleSecs().length === allSecs.length)
  ok('未搜索时空态隐藏', $('[data-set-empty]').hidden === true)
  ok('未搜索时清空按钮隐藏', $('#set-search-clear').hidden === true)

  setSearch('字体')
  await tick(5)
  const fontSec = secByTitle('字体')
  ok('搜索「字体」命中字体分区', fontSec && !fontSec.hidden)
  ok('搜索「字体」隐藏无关分区', visibleSecs().length > 0 && visibleSecs().length < allSecs.length, `可见 ${visibleSecs().length}/${allSecs.length}`)
  ok('搜索后清空按钮出现', $('#set-search-clear').hidden === false)
  const aboutChip = $$('[data-set-jump-to]').find((b) => b.textContent.trim() === '关于')
  ok('被过滤分区的跳转胶囊同步隐藏', !aboutChip || aboutChip.hidden === true)

  setSearch('zzzz不存在的设置项')
  await tick(5)
  ok('无结果时所有分区隐藏', visibleSecs().length === 0)
  ok('无结果时展示空态', $('[data-set-empty]').hidden === false)
  $('[data-set-clear]').click()
  await tick(5)
  ok('点空态「清空搜索」后输入框清空并恢复全部分区', $('#set-search-q').value === '' && visibleSecs().length === allSecs.length)
  ok('清空后空态重新隐藏', $('[data-set-empty]').hidden === true)

  setSearch('启动页')
  await tick(5)
  const beforeHidden = visibleSecs().length
  const fontPick = $('[data-font-pick]')
  ok('设置页有可点击的字体选项', !!fontPick)
  fontPick.click()
  await tick(10)
  ok('设置页重渲染后保留搜索词与过滤结果', $('#set-search-q').value === '启动页' && visibleSecs().length === beforeHidden && visibleSecs().length < allSecs.length, `${visibleSecs().length}/${allSecs.length}`)

  const searchEl = $('#set-search-q')
  searchEl.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  await tick(5)
  ok('搜索框按 Esc 先清空搜索并恢复全部分区', searchEl.value === '' && visibleSecs().length === $$('.settings .set-sec').length)
  const chip = $('[data-set-jump-to]')
  chip.click()
  await tick(5)
  ok('点击分区跳转胶囊不报错', errors.length === 0, errors.slice(0, 2).join(' | '))
  ok('全程无未捕获错误', errors.length === 0, errors.slice(0, 2).join(' | '))

  console.log(out.join('\n'))
  console.log(`\n—— v1_5_polish 结果：${pass} 通过 / ${fail} 失败`)
  process.exit(fail ? 1 : 0)
})().catch((e) => {
  console.error(e && e.stack ? e.stack : e)
  process.exit(1)
})
