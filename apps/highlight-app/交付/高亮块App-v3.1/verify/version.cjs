/**
 * version.cjs —— 版本号的唯一比较口径（可作为回归脚本独立运行，也可被其它脚本 require）
 *
 * v1.0 之前版本都是 `vNN`（v31 / v40 …），回归脚本里到处写 `parseInt(v.slice(1)) >= NN`。
 * 第一个正式大版本改成语义化 `v1.0` 后，这类数字比较会把 1.0 当成 1，
 * 于是「版本不低于 v31」全部假失败。这里统一收口：
 *   - 解析 `vNN` / `vMAJOR.MINOR[.PATCH]`
 *   - 「带点号的语义化版本」一律视为高于任何旧式 `vNN`（v1.0 是第一次重大更新）
 *   - 同族之间按数字逐段比较
 * 断言一律写「不低于」，不锁死具体版本。
 */
'use strict'

const fs = require('node:fs')
const path = require('node:path')

function parseVer(v) {
  const s = String(v || '').replace(/^v/, '')
  const m = /^(\d+)(?:\.(\d+))?(?:\.(\d+))?$/.exec(s)
  if (!m) return null
  return {
    nums: [Number(m[1]), Number(m[2] || 0), Number(m[3] || 0)],
    dotted: m[2] !== undefined,
  }
}

/** @returns {number} 1 = a 更新，-1 = b 更新，0 = 相同，NaN = 无法解析 */
function cmpVer(a, b) {
  const A = parseVer(a), B = parseVer(b)
  if (!A || !B) return NaN
  if (A.dotted !== B.dotted) return A.dotted ? 1 : -1
  for (let i = 0; i < 3; i++) {
    if (A.nums[i] !== B.nums[i]) return A.nums[i] > B.nums[i] ? 1 : -1
  }
  return 0
}

function isAtLeast(actual, min) {
  const c = cmpVer(actual, min)
  return Number.isFinite(c) && c >= 0
}

/** 从工程目录读出两处版本常量（真源 / 交付副本都能用） */
function readVersion(root) {
  const base = root || path.join(__dirname, '..')
  const appSrc = fs.readFileSync(path.join(base, 'src', 'app.js'), 'utf8')
  const swSrc = fs.readFileSync(path.join(base, 'service-worker.js'), 'utf8')
  return {
    ver: (/const SW_VER = '([^']+)'/.exec(appSrc) || [])[1] || null,
    cache: (/const CACHE = 'hlb-shell-([^']+)'/.exec(swSrc) || [])[1] || null,
  }
}

module.exports = { parseVer, cmpVer, isAtLeast, readVersion }

if (require.main === module) {
  let pass = 0, fail = 0
  const out = []
  const ok = (name, cond, extra) => {
    if (cond) pass++; else fail++
    out.push(`${cond ? '✓' : '✗'} ${name}${extra ? '  ' + extra : ''}`)
  }
  const { ver, cache } = readVersion()
  ok('能读出 SW_VER', !!ver, ver || '')
  ok('能读出 service-worker CACHE', !!cache, cache || '')
  ok('版本号格式合法（vNN 或 vMAJOR.MINOR）', !!parseVer(ver), ver || '')
  ok('CACHE 与 SW_VER 同版本', !!ver && cache === ver, `${cache} / ${ver}`)
  ok('版本不低于 v40（不回退到上一个本地版本）', isAtLeast(ver, 'v40'), ver || '')
  ok('版本不低于 v1.0（第一次正式大版本）', isAtLeast(ver, 'v1.0'), ver || '')
  ok('语义化版本高于旧式 vNN', cmpVer('v1.0', 'v40') > 0 && cmpVer('v40', 'v1.0') < 0)
  ok('同为语义化版本时按段比较', cmpVer('v1.1', 'v1.0') > 0 && cmpVer('v1.0', 'v1.0') === 0)
  console.log(out.join('\n'))
  console.log(`\n—— 结果：**${pass} 通过 / ${fail} 失败**`)
  process.exit(fail ? 1 : 0)
}
