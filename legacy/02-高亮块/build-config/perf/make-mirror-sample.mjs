/**
 * 用测试库真实的 block-store 生成一份镜像样例，验证「投影后是什么样」。
 * 跑法：node perf/make-mirror-sample.mjs <block-store 目录> <输出目录>
 */
import esbuild from 'esbuild'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const srcDir = path.join(here, '..', '..', 'src')
const outDir = path.join(here, 'out')
fs.mkdirSync(outDir, { recursive: true })
const bundlePath = path.join(outDir, 'mirrorExport.cjs')

await esbuild.build({
  entryPoints: [path.join(srcDir, 'services', 'mirrorExport.ts')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  outfile: bundlePath,
  logLevel: 'warning',
  alias: { obsidian: path.join(here, 'obsidian-stub.ts') },
})

const mod = await import(new URL('file:///' + bundlePath.replace(/\\/g, '/')).href)
const buildMirror = mod.buildMirror || mod.default?.buildMirror

const storeDir = process.argv[2]
const destDir = process.argv[3]
if (!storeDir || !destDir) {
  console.error('usage: node perf/make-mirror-sample.mjs <block-store dir> <out dir>')
  process.exit(1)
}

const allBlocks = []
let rawBytes = 0
for (const f of fs.readdirSync(storeDir)) {
  if (!f.endsWith('.json')) continue
  const p = path.join(storeDir, f)
  rawBytes += fs.statSync(p).size
  const obj = JSON.parse(fs.readFileSync(p, 'utf8'))
  const blocks = obj.blocks || {}
  for (const [id, b] of Object.entries(blocks)) allBlocks.push({ id, ...b })
}

const snap = buildMirror(allBlocks)
fs.rmSync(destDir, { recursive: true, force: true })
fs.mkdirSync(path.join(destDir, 'shards'), { recursive: true })
let shardBytes = 0
for (const [name, arr] of Object.entries(snap.shards)) {
  const json = JSON.stringify(arr)
  shardBytes += json.length
  fs.writeFileSync(path.join(destDir, 'shards', name), json, 'utf8')
}
const index = { schemaVersion: 1, generatedAt: Date.now(), ...snap.index }
fs.writeFileSync(path.join(destDir, 'index.json'), JSON.stringify(index, null, 2), 'utf8')

const withContent = allBlocks.filter(b => typeof b.content === 'string' && b.content.length > 0).length
console.log(`源 block-store：${rawBytes} B，${allBlocks.length} 块（含正文的 ${withContent} 块）`)
console.log(`镜像：${shardBytes} B 分片 + index，${snap.index.blockCount} 块 / ${snap.index.fileCount} 文件，${Object.keys(snap.shards).length} 个分片`)
console.log(`体积比：${((shardBytes / rawBytes) * 100).toFixed(1)}%`)
console.log(`sourceHash=${snap.index.sourceHash}`)
