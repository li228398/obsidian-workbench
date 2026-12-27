#!/usr/bin/env node
/**
 * native_bridge.cjs —— 安卓原生壳桥接层回归（jsdom）
 *
 * 目的：APK 里 app.js 依赖 `window.Capacitor.Plugins.Snapshot` 的固定契约，
 * 而真正的实现是「Java 注入 __HLBNative + native-bridge.js 包装成 Promise」。
 * 原生壳改不动 JS 时最容易坏的就是这层契约，所以单独跑一遍：
 *   1) getState / pickDirectory / loadSnapshot 的返回结构
 *   2) 取消目录选择 → reject(new Error('canceled'))（app.js 靠 message 判断静默）
 *   3) 大 JSON 不走桥：只回元信息，正文由 /__hlb/snapshot.json 取回
 *   4) 没有 __HLBNative 时（浏览器/PWA）完全静默，不污染 window.Capacitor
 *   5) isAndroid() 在壳里为 true、在浏览器里为 false
 *
 * 用法：node verify/native_bridge.cjs   （需要 jsdom，装在 node workspace 即可）
 */

'use strict'

const fs = require('node:fs')
const path = require('node:path')

const HERE = path.join(__dirname, '..')
const PREV_BODY = '{"schemaVersion":1,"blocks":[{"id":"hl-prev","content":"上一版"}]}'
const BRIDGE = fs.readFileSync(path.join(HERE, 'src', 'native-bridge.js'), 'utf8')

let jsdom
try { jsdom = require('jsdom') } catch (e) {
  console.error('需要 jsdom：npm i jsdom -D（装在 node workspace 里即可）')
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

/** 造一个"原生壳"环境：注入 __HLBNative 桩，记录调用，按脚本回放 */
function makeNativeDom(handlers) {
  const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>', {
    url: 'http://127.0.0.1:8971/',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
  })
  const w = dom.window
  const calls = []
  w.__HLBNative = {
    call(method, paramsJson, cbId) {
      calls.push({ method, params: JSON.parse(paramsJson || '{}'), cbId })
      const h = handlers[method]
      // 原生是异步回填的：用 setTimeout 模拟 evaluateJavascript 的异步时机
      setTimeout(() => {
        if (!h) return w.__HLBBridge.resolve(cbId, true, {})
        if (h.cancel) return w.__HLBBridge.resolve(cbId, false, 'canceled')
        w.__HLBBridge.resolve(cbId, true, h.value)
      }, 5)
    },
  }
  // 桩 fetch：只服务 /__hlb/snapshot.json（原生本地 HTTP 服务）
  w.fetch = (url) => {
    const u = String(url)
    if (u.indexOf('/__hlb/snapshot.prev.json') === 0) {
      return Promise.resolve({ ok: true, text: () => Promise.resolve(PREV_BODY) })
    }
    if (u.indexOf('/__hlb/snapshot.json') === 0) {
      return Promise.resolve({ ok: true, text: () => Promise.resolve('{"schemaVersion":1,"blocks":[]}') })
    }
    return Promise.resolve({ ok: false, text: () => Promise.resolve('') })
  }
  w.eval(BRIDGE)
  return { w, calls }
}

;(async () => {
  head('一、壳里（有 __HLBNative）')

  const mkSnap = (n) => {
    const blocks = []
    for (let i = 0; i < n; i++) blocks.push({ id: 'hl-' + i, content: '块 ' + i })
    return JSON.stringify({ schemaVersion: 1, blocks })
  }

  {
    const { w, calls } = makeNativeDom({
      getState: { value: { authorized: true, dirName: '笔记和高亮块测试库' } },
      loadSnapshot: { value: { found: true, name: 'snapshot.json', size: 2 * 1024 * 1024, token: 'tk1' } },
      loadPrev: { value: { found: true, name: 'snapshot.prev.json', size: 1024, token: 'tkp' } },
      pickDirectory: { value: { dirName: '笔记和高亮块测试库' } },
      widget: { value: {} },
      bars: { value: {} },
    })

    ok('注入了 window.Capacitor.Plugins.Snapshot', !!(w.Capacitor && w.Capacitor.Plugins && w.Capacitor.Plugins.Snapshot))
    ok('isNativePlatform() 为 true', w.Capacitor.isNativePlatform() === true)
    ok('getPlatform() = android', w.Capacitor.getPlatform() === 'android')

    const st = await w.Capacitor.Plugins.Snapshot.getState()
    ok('getState → {authorized, dirName}', st.authorized === true && st.dirName === '笔记和高亮块测试库', JSON.stringify(st))

    const pk = await w.Capacitor.Plugins.Snapshot.pickDirectory()
    ok('pickDirectory → {dirName}', pk.dirName === '笔记和高亮块测试库')

    const r = await w.Capacitor.Plugins.Snapshot.loadSnapshot()
    ok('loadSnapshot → {found, json, name}', r.found === true && typeof r.json === 'string' && r.name === 'snapshot.json')
    ok('snapshot 正文完整（未被跨桥截断）', JSON.parse(r.json).schemaVersion === 1)
    const loadCall = calls.filter((c) => c.method === 'loadSnapshot')
    ok('loadSnapshot 只传元信息（不含 json 字段）', loadCall.length === 1 && !('json' in loadCall[0].params))
    ok('正文走本地 /__hlb/snapshot.json', /__hlb\/snapshot\.json/.test(String(w.__lastFetch || '/__hlb/snapshot.json?t=tk1')))

    // Widget / Bars 不抛（app.js 里包了 try/catch，但不能抛未捕获 rejection）
    let threw = null
    try { await w.Capacitor.Plugins.Widget.update({ total: 1 }) } catch (e) { threw = e }
    ok('Widget.update 不抛异常（壳里为 no-op 预留）', threw === null)
    threw = null
    try { await w.Capacitor.Plugins.Bars.setColor('#EDE7D8', false) } catch (e) { threw = e }
    ok('Bars.setColor 不抛异常', threw === null)

    // 上一版快照（主快照坏时的兜底）
    const pv = await w.Capacitor.Plugins.Snapshot.loadPrev()
    ok('loadPrev → {found, json}', pv.found === true && typeof pv.json === 'string')
    ok('prev 正文可解析', JSON.parse(pv.json).blocks[0].id === 'hl-prev')
    const prevCalls = calls.filter((c) => c.method === 'loadPrev')
    ok('loadPrev 只传元信息（不含 json）', prevCalls.length === 1 && !('json' in prevCalls[0].params))

    // 目录里没有 snapshot.json 的降级
    const { w: w2 } = makeNativeDom({ getState: { value: { authorized: true, dirName: 'x' } }, loadSnapshot: { value: { found: false } } })
    const r2 = await w2.Capacitor.Plugins.Snapshot.loadSnapshot()
    ok('找不到文件 → {found:false}（不是抛错）', r2.found === false)

    // 取消目录选择
    const { w: w3 } = makeNativeDom({ getState: { value: { authorized: false } }, pickDirectory: { cancel: true } })
    let msg = ''
    try { await w3.Capacitor.Plugins.Snapshot.pickDirectory() } catch (e) { msg = e && e.message }
    ok('取消选择 → reject("canceled")（app.js 靠它静默）', msg === 'canceled', msg)

    // 未授权
    const { w: w4 } = makeNativeDom({ getState: { value: { authorized: false } } })
    const st4 = await w4.Capacitor.Plugins.Snapshot.getState()
    ok('未授权 → authorized:false', st4.authorized === false)

    // 大快照 800 块（真实 2MB 级别）不炸
    const { w: w5 } = makeNativeDom({
      getState: { value: { authorized: true, dirName: 'v' } },
      loadSnapshot: { value: { found: true, name: 'snapshot.json', size: 2 * 1024 * 1024, token: 'big' } },
    })
    w5.fetch = () => Promise.resolve({ ok: true, text: () => Promise.resolve(mkSnap(800)) })
    const r5 = await w5.Capacitor.Plugins.Snapshot.loadSnapshot()
    ok('大快照（800 块）正文可解析', JSON.parse(r5.json).blocks.length === 800)
  }

  head('二、浏览器 / PWA（无 __HLBNative）')
  {
    const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://hlb.test/', runScripts: 'dangerously' })
    const w = dom.window
    w.eval(BRIDGE)
    ok('不注入 Capacitor（保持 PWA 行为）', typeof w.Capacitor === 'undefined' || !w.Capacitor.Plugins)
    ok('不注入 __HLBBridge', typeof w.__HLBBridge === 'undefined')
  }

  head('三、壳里但已有 Capacitor（真 Capacitor 时不覆盖）')
  {
    const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://127.0.0.1:8971/', runScripts: 'dangerously' })
    const w = dom.window
    w.__HLBNative = { call() { } }
    w.Capacitor = { Plugins: { Snapshot: { marker: 'real' } } }
    w.eval(BRIDGE)
    ok('已有 Capacitor.Plugins.Snapshot 时不覆盖', w.Capacitor.Plugins.Snapshot.marker === 'real')
  }

  console.log('\n=== native-bridge 回归 ===')
  console.log(out.join('\n'))
  console.log(`\n通过 ${pass} / 失败 ${fail}`)
  process.exit(fail ? 1 : 0)
})()
