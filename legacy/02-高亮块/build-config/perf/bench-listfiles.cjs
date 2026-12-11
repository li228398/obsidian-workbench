/**
 * E-1e 先量（2026-12-06）：02 里 25 处 `vault.getMarkdownFiles()` 到底值不值得收敛成共享快照？
 *
 * getMarkdownFiles 的真实成本 = 复制一份「全部 md 文件」的引用数组（O(n)，无 IO、无 stat）。
 * 这里用一个 1 万文件的假 vault 量这个复制本身：如果单次是几十微秒级，
 * 25 次/扫描加起来不到 1ms，就不值得为它引入「共享快照 + TTL + 失效事件」这套复杂度与「刚建的文件找不到」的风险。
 *
 * 用法（build-config 目录）：node perf/bench-listfiles.cjs
 */
function makeVault(n) {
  const files = []
  for (let i = 0; i < n; i++) {
    files.push({ path: `notes/f${i}.md`, basename: `f${i}`, extension: 'md', stat: { mtime: 0, ctime: 0, size: 1 } })
  }
  return files
}

function timeIt(label, fn, iters) {
  fn() // warmup
  const t0 = performance.now()
  for (let i = 0; i < iters; i++) fn()
  const ms = performance.now() - t0
  console.log(`${label} ${iters} 次 → ${ms.toFixed(2)}ms（${((ms / iters) * 1000).toFixed(1)}µs/次）`)
  return ms / iters
}

for (const n of [2000, 10000, 30000]) {
  const files = makeVault(n)
  // 真实 getMarkdownFiles 的行为：从内部集合生成一个新数组返回
  const per = timeIt(`文件=${n} 复制引用数组`, () => files.slice(), 1000)
  console.log(`  → 25 处各调一次 ≈ ${(per * 25).toFixed(2)}ms`)
}
