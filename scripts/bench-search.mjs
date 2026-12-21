// 搜索缓存基准与门禁（2026-12-21 · S-05）
// 运行：node scripts/bench-search.mjs
// 用 esbuild 打包搜索缓存 v2 → 内存 DataAdapter 写 2000 篇 → 实测保存/载入/清空耗时与完整性。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";

const ROOT = process.cwd();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wb-bench-search-"));
const out = path.join(tmp, "search.mjs");
let failed = false;

function check(name, ms, threshold) {
  const ok = ms <= threshold;
  if (!ok) failed = true;
  console.log(`${ok ? "✓" : "✗"} ${name}: ${ms.toFixed(1)}ms (阈值 ≤ ${threshold}ms)`);
}

class MemAdapter {
  files = new Map();
  async exists(p) { return this.files.has(p) || [...this.files.keys()].some((k) => k.startsWith(p + "/")); }
  async mkdir(_p) {}
  async read(p) { const v = this.files.get(p); if (typeof v === "string") return v; throw new Error("missing"); }
  async readBinary(p) {
    const v = this.files.get(p);
    if (v instanceof Uint8Array) return v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength);
    if (typeof v === "string") { const b = new TextEncoder().encode(v); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); }
    throw new Error("missing");
  }
  async write(p, data) { this.files.set(p, data); }
  async writeBinary(p, data) { this.files.set(p, new Uint8Array(data.slice(0))); }
  async remove(p) { this.files.delete(p); }
  async rename(from, to) { const v = this.files.get(from); if (v === undefined) throw new Error("no"); this.files.set(to, v); this.files.delete(from); }
  async stat(p) { const v = this.files.get(p); if (v === undefined) throw new Error("no"); return { size: typeof v === "string" ? v.length : v.byteLength }; }
}

try {
  await build({
    entryPoints: [path.join(ROOT, "src/core/search/searchCacheStoreV2.ts")],
    bundle: true,
    format: "esm",
    platform: "node",
    outfile: out,
    alias: { obsidian: path.join(tmp, "stub.mjs") },
    logLevel: "silent",
  });
} catch (e) {
  // alias 目标必须先存在
  fs.writeFileSync(path.join(tmp, "stub.mjs"), "export class App {}; export default {};\n");
  await build({
    entryPoints: [path.join(ROOT, "src/core/search/searchCacheStoreV2.ts")],
    bundle: true,
    format: "esm",
    platform: "node",
    outfile: out,
    alias: { obsidian: path.join(tmp, "stub.mjs") },
    logLevel: "silent",
  });
}

try {
  const m = await import(pathToFileURL(out).href);
  const N = 2000;
  const files = {};
  for (let i = 0; i < N; i++) files[`笔记/第${i}篇.md`] = [1700000000000 + i, `记忆森林 冻土 大河田野 关于复习节奏的第 ${i} 篇正文 memory forest ${i}`];
  const a = new MemAdapter();
  const t0 = performance.now();
  const ok = await m.saveSearchCacheV2(a, files, { buildIndex: true });
  const saveMs = performance.now() - t0;
  if (!ok) throw new Error("saveSearchCacheV2 返回 false");
  const manifest = JSON.parse(await a.read(m.searchCacheV2ManifestFile()));
  if (manifest.docCount !== N) throw new Error("docCount 不符: " + manifest.docCount);
  if (manifest.shards.length !== Math.ceil(N / m.SHARD_DOC_LIMIT)) throw new Error("分片数不符");
  const t1 = performance.now();
  const loaded = await m.loadSearchCacheV2(a);
  const loadMs = performance.now() - t1;
  if (Object.keys(loaded.records).length !== N) throw new Error("载入篇数不符");
  if (loaded.corruptedShards !== 0) throw new Error("不应有损坏分片");
  console.log(`保存 ${N} 篇：${saveMs.toFixed(1)}ms（${manifest.shards.length} 分片，${(m.tokenizeForIndex ? manifest.indexTerms : manifest.indexTerms)} 词项）`);
  check("搜索缓存 v2 载入 2000 篇", loadMs, 300);
  const t2 = performance.now();
  await m.loadSearchIndexV2(a);
  check("倒排索引载入", performance.now() - t2, 150);
  await m.clearSearchCacheV2(a);
  if (a.files.has(m.searchCacheV2ManifestFile())) throw new Error("清缓存后 manifest 仍在");
  console.log("搜索基准通过");
} catch (e) {
  failed = true;
  console.error("bench-search 失败:", e);
} finally {
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* ignore */ }
}
if (failed) process.exit(1);