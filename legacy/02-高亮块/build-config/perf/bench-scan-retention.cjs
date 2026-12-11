/**
 * E-1f 测量：scan-records 上限（默认 2000）在大于上限的库上造成「每轮重扫一批」的抖动。
 *
 * 模型直接照抄 storage.ts 的真实语义：
 *   - 增量扫描只有「没记录 / mtime 变了」的文件才会读盘重扫，并写入新 scanTime；
 *   - mtime 未变的文件**不刷新 scanTime**（storage.ts:522-532 的 else 分支）；
 *   - 保存时 cleanExpiredRecords 按 scanTime 取最新 limit 条，其余丢弃。
 *
 * 所以只要文件数 > limit，就会形成：丢掉的 → 下轮重扫 → 变成最新 → 挤掉别人 → 再重扫……
 *
 * 跑法：node perf/bench-scan-retention.cjs
 */

const limit = 2000

function clean(records, limit) {
  const entries = Object.entries(records).sort((a, b) => b[1].scanTime - a[1].scanTime)
  const out = {}
  let n = 0
  for (const [p, r] of entries) {
    if (n >= limit) break
    out[p] = r
    n++
  }
  return out
}

function simulate(fileCount, passes = 5, adaptive = false) {
  let records = {}
  const rows = []
  let t = 1_000_000
  for (let pass = 1; pass <= passes; pass++) {
    let rescanned = 0
    for (let i = 0; i < fileCount; i++) {
      const p = `note-${i}.md`
      if (!records[p]) {
        rescanned++
        records[p] = { scanTime: ++t }
      }
    }
    const effLimit = adaptive ? Math.max(limit, Math.ceil(fileCount * 1.05)) : limit
    records = clean(records, effLimit)
    rows.push({ pass, rescanned, kept: Object.keys(records).length })
  }
  return rows
}

function bytesOf(records) {
  return Buffer.byteLength(JSON.stringify(records), 'utf8')
}

console.log('fileCount | 现状（limit=2000）每轮重扫 | 自适应上限每轮重扫')
for (const n of [1500, 2200, 3000, 6000, 10000]) {
  const a = simulate(n)
  const b = simulate(n, 5, true)
  const fa = a.map(r => r.rescanned).join('/')
  const fb = b.map(r => r.rescanned).join('/')
  console.log(`${String(n).padStart(5)} | ${fa} | ${fb}`)
}

console.log('\n记录体积（JSON 字节，单条约 60B）：')
for (const n of [2000, 3000, 10000]) {
  const rec = {}
  for (let i = 0; i < n; i++) rec[`folder/sub/note-${i}.md`] = { filePath: `folder/sub/note-${i}.md`, lastModified: 1700000000000 + i, scanTime: 1700000000000 + i, ctime: 1690000000000 + i }
  console.log(`  ${String(n).padStart(5)} 条 → ${(bytesOf(rec) / 1024).toFixed(1)} KB`)
}
