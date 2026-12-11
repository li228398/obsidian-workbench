/**
 * 01 性能基线工具：把纯函数模块单独打成 CJS，好在 Node 里对合成语料计时。
 * 用法（在仓库根目录）：node perf/bundle.mjs perf/out/diff.cjs
 */
import * as esbuild from 'esbuild'

const out = process.argv[2] || 'perf/out/diff.cjs'
await esbuild.build({
	entryPoints: ['src/backends/diff.ts'],
	bundle: true,
	platform: 'node',
	format: 'cjs',
	alias: { obsidian: './perf/obsidian-stub.ts' },
	outfile: out,
	logLevel: 'error',
})
console.log('bundled ->', out)