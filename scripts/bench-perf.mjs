// 性能门禁（2026-12-21 · C-06）
// 运行：node scripts/bench-perf.mjs [--vault <测试库路径>]
// 说明：无需 Obsidian 运行时——用 esbuild 把 starMapService 打成临时 ESM（obsidian 用空桩替换），
// 合成 344 / 1385 块数据实测布局与重开（缓存克隆）耗时；核心阈值超标退出码 1（接入 verify 阻断）。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";

const ROOT = process.cwd();
const args = process.argv.slice(2);
const vaultIdx = args.indexOf("--vault");
const vaultPath = vaultIdx >= 0 ? args[vaultIdx + 1] : null;

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wb-bench-perf-"));
const stub = path.join(tmp, "obsidian-stub.mjs");
fs.writeFileSync(stub, "export class App {}; export class TFile {}; export class Notice {}; export default {};\n");
const out = path.join(tmp, "star.mjs");

const results = [];
let failed = false;
function check(name, value, threshold, unit = "ms") {
  const ok = value <= threshold;
  if (!ok) failed = true;
  results.push({ name, value, threshold, unit, ok });
  console.log(`${ok ? "✓" : "✗"} ${name}: ${value.toFixed(1)}${unit} (阈值 ≤ ${threshold}${unit})`);
}

function makeBlocks(n) {
  const themes = ["帝国", "央地", "欧盟", "共和", "联邦"];
  const tags = ["计划引用", "方法论", "摘录", "灵感", "文章", "不漫游", "联邦", "欧洲", "帝国"];
  return Array.from({ length: n }, (_, i) => ({
    id: "b" + i,
    content: "高亮块正文内容 " + i + " testing layout benchmark",
    title: "块 " + i,
    theme: themes[i % themes.length],
    tags: i % 3 === 0 ? [] : [tags[i % tags.length], tags[(i * 3 + 2) % tags.length]].filter((v, j, a) => a.indexOf(v) === j),
    createdAt: Date.now() - i * 1000,
    updateCount: i % 4,
    tagsVersion: 1,
  }));
}

try {
  await build({
    entryPoints: [path.join(ROOT, "src/modules/knowledge/ports/02/services/starMapService.ts")],
    bundle: true,
    format: "esm",
    platform: "node",
    outfile: out,
    alias: { obsidian: stub },
    logLevel: "silent",
  });
  const m = await import(pathToFileURL(out).href);

  // 预热 JIT
  const warm = m.buildStarGraph(makeBlocks(120));
  m.forceLayout(warm);

  // 344 块：同 1385 块口径先预热一次（不计时）+ 新建图连测 3 次取中位数；只改测量方法，65ms 阈值不动。
  {
    const warm344 = m.buildStarGraph(makeBlocks(344));
    m.forceLayout(warm344);
    const samples = [];
    for (let r = 0; r < 3; r++) {
      const g = m.buildStarGraph(makeBlocks(344));
      const t0 = performance.now();
      m.forceLayout(g);
      samples.push({ ms: performance.now() - t0, g });
    }
    samples.sort((a, b) => a.ms - b.ms);
    const g = samples[1].g;
    const ms = samples[1].ms;
    check("星图布局 344 块（热）", ms, 65);
    // 重开 = 克隆一份已布局图（布局缓存命中后的代价）
    const t1 = performance.now();
    const clone = {
      ...g,
      nodes: g.nodes.map((n) => ({ ...n })),
      edges: g.edges.map((e) => ({ ...e })),
      themeCenters: new Map(g.themeCenters),
      themeRadii: new Map(g.themeRadii),
      tagTargets: g.tagTargets ? new Map(g.tagTargets) : undefined,
    };
    const cloneMs = performance.now() - t1;
    check("星图重开（布局缓存克隆）", cloneMs, 5);
    // 物理动画：60 帧 forceStep
    const t2 = performance.now();
    for (let i = 0; i < 60; i++) m.forceStep(clone, { width: g.layoutWidth || 1000, height: g.layoutHeight || 720, params: {}, cooling: 0.5 });
    const fps60 = performance.now() - t2;
    check("星图物理 60 帧", fps60, 180);
  }

  // 1385 块：大图先预热一次（不计时）+ 连测 3 次取中位数；只改测量方法，150ms 阈值不动。
  {
    const warmBig = m.buildStarGraph(makeBlocks(1385));
    m.forceLayout(warmBig);
    const samples = [];
    for (let r = 0; r < 3; r++) {
      const blocks = makeBlocks(1385);
      const g = m.buildStarGraph(blocks);
      const t0 = performance.now();
      m.forceLayout(g);
      samples.push(performance.now() - t0);
    }
    samples.sort((a, b) => a - b);
    check("星图布局 1385 块（热）", samples[1], 150);
  }

  // 可选：测试库缓存文件数门槛（重载清理后应 <1000；未传 --vault 时跳过）
  if (vaultPath) {
    const cacheDir = path.join(vaultPath, ".obsidian", "plugins", "obsidian-workbench", "cache");
    if (fs.existsSync(cacheDir)) {
      let count = 0;
      let bytes = 0;
      const stack = [cacheDir];
      while (stack.length && count < 100000) {
        const dir = stack.pop();
        for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
          const p = path.join(dir, ent.name);
          if (ent.isDirectory()) stack.push(p);
          else {
            count++;
            try { bytes += fs.statSync(p).size; } catch { /* ignore */ }
          }
        }
      }
      check("缓存文件数（--vault）", count, 1000, " 个");
      console.log(`  缓存体积 ${(bytes / 1024 / 1024).toFixed(1)} MB`);
    }
  }
} catch (e) {
  failed = true;
  console.error("bench-perf 运行失败:", e);
} finally {
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* ignore */ }
}

if (failed) {
  console.error("性能门禁未通过");
  process.exit(1);
}
console.log("性能门禁通过");