#!/usr/bin/env node
/**
 * v38_mirror.cjs —— 镜像读取失败的可解释性（jsdom + 假原生桥）
 *
 * 用户 2026-11-06：
 *   「如何确保与 obsidian 插件侧数据同步？如何使用镜像数据？
 *    我在移动端测试显示不存在，但实际是有的」
 *
 * 以前原生壳只会回 found=false，前端一律提示「授权目录里没找到 snapshot.json」——
 * 没授权、授权失效、真没找到、读不出来，四种情况同一句话，用户没法自查。
 *
 * 本脚本用一个假的原生桥（window.__HLBNative）跑三种情况，锁死：
 *   ① 没授权 → 说清「还没授权仓库目录」，并给诊断入口
 *   ② 授权了但没找到 → 带上「当前目录名 + 它下面有什么」，诊断面板能打开
 *   ③ 找到了 → 正常载入；设置页「镜像状态」卡显示读取方式 / 块数 / 目录
 *
 * 用法：node verify/v38_mirror.cjs
 */

'use strict'

const fs = require('node:fs')
const path = require('node:path')

const HERE = path.join(__dirname, '..')
const SNAP = path.join(HERE, 'sample', 'snapshot.json')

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

const snapText = fs.readFileSync(SNAP, 'utf8')

function makeDom(mode) {
  // 先注入假原生桥（必须在 native-bridge.js 执行前），再做「外链内联」
  let html = fs.readFileSync(path.join(HERE, 'highlight-app.html'), 'utf8')
  const fake = `<script>
    window.__MODE__ = ${JSON.stringify(mode)};
    window.__SNAP__ = ${JSON.stringify(snapText)};
    window.__HLBNative = {
      call: function (method, params, id) {
        var reply = function (payload) {
          setTimeout(function () { window.__HLBBridge.resolve(id, true, JSON.stringify(payload)) }, 0);
        };
        if (method === 'getState') return reply(window.__MODE__.state);
        if (method === 'loadSnapshot') return reply(window.__MODE__.load);
        if (method === 'loadPrev') return reply(window.__MODE__.prev || { found: false });
        return reply({});
      }
    };
    window.fetch = function (url) {
      var t = window.__SNAP__;
      return Promise.resolve({ ok: !!t, text: function () { return Promise.resolve(t) } });
    };
  </script>`
  html = html.replace('<script src="src/native-bridge.js" defer></script>', fake + '\n<script src="src/native-bridge.js" defer></script>')
  html = html.replace(/<script src="(src\/[^"]+)"[^>]*><\/script>/g, (_, p) =>
    `<script>\n${fs.readFileSync(path.join(HERE, p), 'utf8')}\n</script>`)
  html = html.replace(/<script>\s*if \('serviceWorker'[\s\S]*?<\/script>/, '')

  const errors = []
  const dom = new JSDOM(html, { url: 'https://hlb.test/?nodemo=1', runScripts: 'dangerously', pretendToBeVisual: true })
  const w = dom.window
  w.Element.prototype.scrollIntoView = function () { }
  if (!w.URL.createObjectURL) w.URL.createObjectURL = () => 'blob:stub'
  if (!w.URL.revokeObjectURL) w.URL.revokeObjectURL = () => { }
  w.addEventListener('error', (e) => errors.push(String(e.message || e.error)))
  const origErr = w.console.error
  w.console.error = function (...a) { errors.push(a.map(String).join(' ')); origErr.apply(w.console, a) }
  const d = w.document
  const $ = (s) => d.querySelector(s)
  const $$ = (s) => Array.from(d.querySelectorAll(s))
  const tick = (ms) => new Promise((r) => setTimeout(r, ms || 0))
  const wait = () => new Promise((r) => {
    if (d.readyState === 'complete') return r()
    w.addEventListener('load', r)
  })
  return { w, d, $, $$, tick, wait, errors }
}

const CASES = [
  {
    name: '① 还没授权目录',
    mode: { state: { authorized: false, dirName: '' }, load: { found: false, reason: 'no-permission' } },
    check: async (env) => {
      const { w, $, $$, tick } = env
      await tick(120)
      ok('进了空态（没有误载演示数据）', $$('.card').length === 0)
      const txt = $('#main').textContent
      ok('说清是「没授权目录」', /还没有授权仓库目录/.test(txt), txt.replace(/\s+/g, ' ').slice(0, 90))
      ok('给了「选择仓库目录」主按钮', !!$('#e-pick'))
      ok('给了诊断入口', !!$('#e-diag'))
      ok('是安卓壳形态', w.__HLB && typeof w.Capacitor.Plugins.Snapshot.loadSnapshot === 'function')
    },
  },
  {
    name: '② 授权了但没找到 snapshot.json',
    mode: {
      state: { authorized: true, dirName: 'obsidian 笔记和高亮块测试库' },
      load: {
        found: false, reason: 'not-found', dirName: 'obsidian 笔记和高亮块测试库',
        hits: 0, scanned: 7,
        dirs: ['0文件与归档', '高亮块种子数据', 'task', '收件箱', '闪念'],
      },
    },
    check: async (env) => {
      const { $, $$, tick } = env
      await tick(150)
      const txt = $('#main').textContent
      ok('说明「这个目录里没有找到」', /没有找到「高亮块镜像\/snapshot\.json」/.test(txt), txt.replace(/\s+/g, ' ').slice(0, 110))
      ok('带上当前目录名', /obsidian 笔记和高亮块测试库/.test(txt))
      ok('带上「它下面有什么」（能自查选错目录）', /它下面有：[\s\S]*高亮块种子数据/.test(txt),
        (txt.match(/它下面有：[^\n]{0,80}/) || [''])[0])
      ok('诊断按钮可点', !!$('#e-diag'))
      $('#e-diag').click()
      await tick(20)
      const dd = $('#drawer-body')
      ok('诊断抽屉打开', !!dd && $('#drawer').hidden === false)
      const dt = dd ? dd.textContent : ''
      ok('列出扫描目录数', /扫描目录[\s\S]*7 个/.test(dt), (dt.match(/扫描目录[\s\S]{0,20}/) || [''])[0])
      ok('列出目录样本', /高亮块种子数据/.test(dt))
      ok('解释数据是怎么过来的', /数据是怎么过来的/.test(dt))
      ok('解释手机为什么说「不存在」', /为什么手机上说/.test(dt))
      ok('有「复制诊断」按钮', !!$('#md-copy'))
    },
  },
  {
    name: '③ 找到并载入快照',
    mode: {
      state: { authorized: true, dirName: 'obsidian 笔记和高亮块测试库' },
      load: { found: true, name: 'snapshot.json', size: snapText.length, token: '1' },
    },
    check: async (env) => {
      const { w, $, $$, tick } = env
      await tick(200)
      w.location.hash = '#/timeline'
      await tick(30)
      ok('快照真的载入了', $$('.card').length > 0, `${$$('.card').length} 张卡`)
      ok('块数 333', w.__HLB.S.snap && w.__HLB.S.snap.blocks.length === 333, String(w.__HLB.S.snap && w.__HLB.S.snap.blocks.length))
      ok('记录了本次读入时间', !!w.__HLB.S.readAt)
      ok('失败诊断已清空', w.__HLB.S.mirrorDiag === null)
      ok('记下了授权目录名', w.__HLB.S.nativeDir === 'obsidian 笔记和高亮块测试库', w.__HLB.S.nativeDir)

      w.location.hash = '#/settings'; await tick(60)
      const st = $('#main').textContent
      ok('设置页有「镜像状态」卡', /镜像状态/.test(st))
      ok('显示已连接', /已连接/.test(st))
      ok('显示读取方式是 SAF 目录', /Android · 仓库目录（SAF）/.test(st))
      ok('显示块数与篇数', /333 块 \/ \d+ 篇/.test(st), (st.match(/\d+ 块 \/ \d+ 篇[^·]*/) || [''])[0])
      ok('显示授权目录', /obsidian 笔记和高亮块测试库/.test(st))
      ok('有「重新扫描镜像」按钮', !!$('#set-rescan'))
      ok('有「同步说明 / 诊断」按钮', !!$('#set-mirror-diag'))
      $('#set-mirror-diag').click(); await tick(20)
      const dt = $('#drawer-body') ? $('#drawer-body').textContent : ''
      ok('设置里的诊断也能打开', /数据是怎么过来的/.test(dt))
      ok('诊断里带 sha256', /指纹|sha/i.test(dt))
    },
  },
]

;(async () => {
  for (const c of CASES) {
    head(c.name)
    const env = makeDom(c.mode)
    await env.wait()
    await env.tick(30)
    await c.check(env)
    ok('无未捕获错误', env.errors.length === 0, env.errors.slice(0, 2).join(' | '))
    env.w.close()
  }

  console.log(out.join('\n'))
  console.log(`\n- 结果：**${pass} 通过 / ${fail} 失败**`)
  process.exit(fail ? 1 : 0)
})()
