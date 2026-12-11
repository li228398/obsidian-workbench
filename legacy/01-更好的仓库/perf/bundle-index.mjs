/**
 * 01 P1 基线：把 perf/bench-index-entry.ts 打成 CJS（obsidian 走 stub），再跑 bench-index。
 * 用法（仓库根目录）：
 *   node perf/bundle-index.mjs
 *   node perf/run-bench-index.cjs --vault="D:\...\obsidian 笔记和高亮块测试库" --synth=10000
 */
import * as esbuild from "esbuild";

await esbuild.build({
	entryPoints: ["perf/bench-index-entry.ts"],
	bundle: true,
	platform: "node",
	format: "cjs",
	alias: { obsidian: "./perf/obsidian-stub.ts" },
	outfile: "perf/out/index-bench.cjs",
	logLevel: "error",
});
console.log("bundled -> perf/out/index-bench.cjs");
