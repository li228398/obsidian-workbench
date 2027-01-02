#!/usr/bin/env node
'use strict'
/**
 * readme_pointer.cjs —— README 防漂移检查（App 1.4 P0）
 * 约定：根 README 只保留「当前版本指针 + 快速开始 + 验证入口」，不再堆历史版本文档；
 * 最新交付目录与 SW_VER 同版本，交付 README 保持可打开的快速入口链接。
 * 用法：node verify/readme_pointer.cjs
 */
const fs = require('node:fs')
const path = require('node:path')
const { readVersion, parseVer } = require('./version.cjs')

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

const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8')
const deliveryRoot = path.join(ROOT, '交付')
const versions = fs
  .readdirSync(deliveryRoot, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => /^工作台App-(\d+\.\d+(?:\.\d+)?)$/.exec(d.name))
  .filter(Boolean)
  .map((m) => m[1])
  .sort((a, b) => {
    const A = parseVer('v' + a)
    const B = parseVer('v' + b)
    for (let i = 0; i < 3; i++) if (A.nums[i] !== B.nums[i]) return A.nums[i] - B.nums[i]
    return 0
  })
const latest = versions[versions.length - 1] || ''
const deliveryDir = latest ? path.join(deliveryRoot, `工作台App-${latest}`) : ''

ok('交付目录至少有一个版本', !!latest, versions.join(', '))
ok('根 README 指向最新交付说明', !!latest && readme.includes(`./交付/工作台App-${latest}/README.md`), latest)
ok('根 README 给出统一验证入口 verify/run-all.cjs', readme.includes('verify/run-all.cjs'))
ok('根 README 说明时间夹具 helper', readme.includes('verify/helpers/time.cjs'))
ok('根 README 保持精简（防历史长文回流，< 8000 字符）', readme.length < 8000, `${readme.length} 字符`)
ok('根 README 明确历史版本说明只在交付目录', readme.includes('交付/工作台App-'))

const { ver, cache } = readVersion(ROOT)
const vp = parseVer(ver)
const lp = parseVer('v' + latest)
ok('SW_VER 与最新交付目录主/次版本一致', !!vp && !!lp && vp.nums[0] === lp.nums[0] && vp.nums[1] === lp.nums[1], `${ver} vs ${latest}`)
ok('SW_VER 与缓存版本一致', !!ver && cache === ver, `${cache} / ${ver}`)

if (deliveryDir) {
  const dReadmePath = path.join(deliveryDir, 'README.md')
  ok('最新交付 README 存在', fs.existsSync(dReadmePath), dReadmePath)
  if (fs.existsSync(dReadmePath)) {
    const dReadme = fs.readFileSync(dReadmePath, 'utf8')
    ok('交付 README 保留网页入口链接', dReadme.includes('./index.html'))
    ok('交付 README 保留主应用本体链接', dReadme.includes('./highlight-app.html'))
  }
  ok('最新交付目录内包含 APK', fs.readdirSync(deliveryDir).some((f) => /\.apk$/i.test(f)))
  ok('最新交付目录内包含网页入口文件', fs.existsSync(path.join(deliveryDir, 'index.html')) && fs.existsSync(path.join(deliveryDir, 'highlight-app.html')))
}

console.log(`readme_pointer: ${pass} pass / ${fail} fail`)
process.exit(fail ? 1 : 0)
