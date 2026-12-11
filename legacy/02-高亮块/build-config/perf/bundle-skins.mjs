/**
 * E-1c 先量（2026-12-06）：02 每次「应用卡片风格」到底重建了多少 CSS？
 *
 * applyCardSkins 现在的写法是「生成全部 skin CSS（20 个 skin 的静态部分 + 每个主题的覆盖段）
 * → 整个写回 <style>.textContent」。切换皮肤只是改 body 上的 class，
 * CSS 文本其实一个字节都没变，却仍会重建并重解析整段样式表。
 *
 * 这里量两端里能量的一端的：CSS 文本有多大、拼起来要多久。浏览器侧重解析/重算量不到，
 * 按注入长度和「是否有必要写」判断，不假装有精确数字。
 *
 * 用法（build-config 目录）：
 *   node perf/bundle-skins.mjs perf/out/cardSkins.cjs
 *   node perf/bench-skins-css.cjs perf/out/cardSkins.cjs
 */
import * as esbuild from 'esbuild'

const out = process.argv[2] || 'perf/out/cardSkins.cjs'
await esbuild.build({
  entryPoints: ['../src/core/cardSkins.ts'],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  alias: { obsidian: './perf/obsidian-stub.ts' },
  outfile: out,
  logLevel: 'error',
})
console.log('bundled ->', out)
