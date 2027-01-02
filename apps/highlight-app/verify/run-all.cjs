#!/usr/bin/env node
'use strict'
/**
 * run-all.cjs —— App 全量回归统一 runner（1.4 P0）
 *
 * 自动发现 verify/*.cjs（排除自身），逐个用当前 node 子进程执行，统一输出进度与汇总，
 * 失败时打印该脚本输出尾部并把完整日志写入 reports/verify-last-run.log（.gitignore 已忽略 *.log）。
 *
 * 用法：
 *   node verify/run-all.cjs                 # 全量
 *   node verify/run-all.cjs v3_2 draft      # 只跑文件名包含任一关键词的脚本
 *   node verify/run-all.cjs --list          # 列出将执行的脚本
 *   node verify/run-all.cjs --bail          # 遇失败立即停止
 *   node verify/run-all.cjs --verbose       # 实时透传每个脚本的输出
 *   node verify/run-all.cjs --timeout=240000
 *   node verify/run-all.cjs --log=reports/my.log
 */
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')

const APP_ROOT = path.join(__dirname, '..')
const VERIFY_DIR = __dirname

function parseArgs(argv) {
  const opts = { bail: false, verbose: false, list: false, timeout: 180000, log: path.join(APP_ROOT, 'reports', 'verify-last-run.log'), filters: [] }
  for (const a of argv) {
    if (a === '--bail') opts.bail = true
    else if (a === '--verbose' || a === '-v') opts.verbose = true
    else if (a === '--list') opts.list = true
    else if (a === '--no-log') opts.log = ''
    else if (a.startsWith('--timeout=')) {
      const n = Number(a.slice('--timeout='.length))
      if (Number.isFinite(n) && n > 0) opts.timeout = n
    } else if (a.startsWith('--log=')) {
      opts.log = a.slice('--log='.length)
    } else if (!a.startsWith('-')) {
      opts.filters.push(a.toLowerCase())
    }
  }
  return opts
}

function listScripts(filters) {
  const all = fs
    .readdirSync(VERIFY_DIR)
    .filter((f) => f.endsWith('.cjs') && f !== 'run-all.cjs')
    .sort((a, b) => {
      // 版本口径与静态护栏优先，后续脚本依赖它们先立住
      const first = ['version.cjs', 'readme_pointer.cjs', 'time_fixture.cjs']
      const ia = first.indexOf(a)
      const ib = first.indexOf(b)
      if (ia !== -1 || ib !== -1) return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib)
      return a.localeCompare(b)
    })
  if (filters.length === 0) return all
  return all.filter((f) => filters.some((k) => f.toLowerCase().includes(k)))
}

function tail(text, lines = 30) {
  const arr = String(text || '').replace(/\r\n/g, '\n').split('\n').filter((l) => l.length > 0)
  return arr.slice(-lines).join('\n')
}

function fmtSec(ms) {
  return `${(ms / 1000).toFixed(1)}s`
}

function main() {
  const opts = parseArgs(process.argv.slice(2))
  const scripts = listScripts(opts.filters)
  if (opts.list) {
    for (const s of scripts) console.log(s)
    return 0
  }
  if (scripts.length === 0) {
    console.error(`[run-all] 没有匹配的 verify 脚本：${opts.filters.join(', ') || '(全部)'}`)
    return 2
  }

  const startedAt = Date.now()
  const results = []
  const logParts = [`# verify/run-all @ ${new Date().toISOString()}`, `# node ${process.version} · cwd ${APP_ROOT}`, `# scripts ${scripts.length}`, '']
  console.log(`[run-all] 共 ${scripts.length} 套回归 · node ${process.version} · timeout ${opts.timeout}ms/套`)
  if (opts.verbose) console.log('')

  for (let i = 0; i < scripts.length; i++) {
    const name = scripts[i]
    const idx = String(i + 1).padStart(2, '0')
    const total = String(scripts.length).padStart(2, '0')
    const t0 = Date.now()
    const res = spawnSync(process.execPath, [path.join(VERIFY_DIR, name)], {
      cwd: APP_ROOT,
      encoding: 'utf8',
      timeout: opts.timeout,
      maxBuffer: 64 * 1024 * 1024,
      windowsHide: true,
      env: { ...process.env, FORCE_COLOR: '0' },
    })
    const dur = Date.now() - t0
    const timedOut = !!(res.error && res.error.code === 'ETIMEDOUT')
    const ok = res.status === 0 && !res.error
    const stdout = res.stdout || ''
    const stderr = res.stderr || ''
    results.push({ name, ok, timedOut, code: res.status, dur, stdout, stderr, signal: res.signal || '', error: res.error ? String(res.error.message || res.error) : '' })

    if (opts.verbose) {
      if (stdout.trim()) process.stdout.write(stdout.endsWith('\n') ? stdout : stdout + '\n')
      if (stderr.trim()) process.stderr.write(stderr.endsWith('\n') ? stderr : stderr + '\n')
    }
    if (ok) {
      console.log(`[${idx}/${total}] ok    ${name}  (${fmtSec(dur)})`)
    } else {
      const why = timedOut ? `超时 ${opts.timeout}ms` : res.error ? res.error.message : `退出码 ${res.status}${res.signal ? ` signal=${res.signal}` : ''}`
      console.error(`[${idx}/${total}] FAIL  ${name}  (${fmtSec(dur)}) · ${why}`)
      const outTail = tail(stdout)
      const errTail = tail(stderr)
      if (errTail) console.error(errTail.split('\n').map((l) => '    ' + l).join('\n'))
      else if (outTail) console.error(outTail.split('\n').map((l) => '    ' + l).join('\n'))
      if (opts.bail) break
    }

    logParts.push(`=== [${idx}/${total}] ${name} · ${ok ? 'ok' : 'FAIL'} · ${fmtSec(dur)} ===`)
    if (!ok && res.error) logParts.push(`# error: ${res.error.message || res.error}${timedOut ? ' (timeout)' : ''}`)
    if (stdout) logParts.push(stdout.replace(/\s+$/, ''))
    if (stderr) logParts.push('--- stderr ---', stderr.replace(/\s+$/, ''))
    logParts.push('')
  }

  const passed = results.filter((r) => r.ok)
  const failed = results.filter((r) => !r.ok)
  const totalMs = Date.now() - startedAt
  if (opts.log) {
    try {
      fs.mkdirSync(path.dirname(path.resolve(APP_ROOT, opts.log)), { recursive: true })
      logParts.push(`# 汇总：${passed.length}/${results.length} 通过，失败 ${failed.length}，耗时 ${fmtSec(totalMs)}`)
      fs.writeFileSync(path.resolve(APP_ROOT, opts.log), logParts.join('\n') + '\n', 'utf8')
    } catch (e) {
      console.warn('[run-all] 写日志失败（不影响结果）：', e && e.message ? e.message : e)
    }
  }

  console.log('')
  console.log(`[run-all] 结果：${passed.length}/${results.length} 通过 · 失败 ${failed.length} · 耗时 ${fmtSec(totalMs)}`)
  if (failed.length) {
    console.error('[run-all] 失败脚本：')
    for (const r of failed) console.error(`  - ${r.name}${r.timedOut ? '（超时）' : r.error ? `（${r.error}）` : `（退出码 ${r.code}）`}`)
  }
  if (opts.log) console.log(`[run-all] 完整日志：${path.resolve(APP_ROOT, opts.log)}`)
  return failed.length ? 1 : 0
}

process.exit(main())
