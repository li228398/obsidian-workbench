/**
 * E-3c 性能工具：把 heading-index（索引 + 聚类）单独打成 CJS，好在 Node 里跑合成语料。
 * 用法（src 目录）：node perf/bundle-index.mjs perf/out/index.cjs
 */
import * as esbuild from 'esbuild'

const out = process.argv[2] || 'perf/out/index.cjs'
await esbuild.build({
	entryPoints: ['heading-index.ts'],
	bundle: true,
	platform: 'node',
	format: 'cjs',
	alias: { obsidian: './perf/obsidian-stub.ts' },
	outfile: out,
	logLevel: 'error',
})
console.log('bundled ->', out)
