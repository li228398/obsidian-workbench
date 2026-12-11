/**
 * 03 性能基线工具：把纯函数模块单独打成 CJS。
 * 用法（src 目录）：node perf/bundle.mjs perf/out/utils.cjs
 */
import * as esbuild from 'esbuild'

const out = process.argv[2] || 'perf/out/utils.cjs'
await esbuild.build({
	entryPoints: ['utils.ts'],
	bundle: true,
	platform: 'node',
	format: 'cjs',
	alias: { obsidian: './perf/obsidian-stub.ts' },
	outfile: out,
	logLevel: 'error',
})
console.log('bundled ->', out)