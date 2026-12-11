/**
 * E-1 性能基线工具：把纯函数模块单独打包成 CommonJS，好在 Node 里跑合成语料计时。
 *
 * 用法（在 build-config 目录下）：
 *   node perf/bundle-scan.mjs perf/out/scanService.cjs
 *   node perf/bench-scan.cjs perf/out/scanService.cjs
 *
 * 注意：`obsidian` 走 external，跑 bench 时需要同目录 node_modules/obsidian 桩（见 README）。
 */
import * as esbuild from 'esbuild'

const out = process.argv[2] || 'perf/out/scanService.cjs'
await esbuild.build({
  entryPoints: ['../src/services/scanService.ts'],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  alias: { obsidian: './perf/obsidian-stub.ts' },
  outfile: out,
  logLevel: 'error',
})
console.log('bundled ->', out)