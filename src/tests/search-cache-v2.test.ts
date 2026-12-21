// 搜索缓存 v2 回归（2026-12-21 · S-05）
// 覆盖：分片读写/无截断、stale 清理、旧格式回退、损坏分片跳过并计数、原子写覆盖、防抖写入器 flush。
import { test } from "node:test";
import assert from "node:assert/strict";
import { gzipSync } from "node:zlib";
import {
  SEARCH_CACHE_V2_VERSION,
  buildSearchIndex,
  loadSearchCacheV2,
  saveSearchCacheV2,
  clearSearchCacheV2,
  searchCacheV2ManifestFile,
  searchCacheV2IndexFile,
  SearchCacheWriterV2,
} from "../core/search/searchCacheStoreV2.ts";

class MemAdapter {
  files = new Map<string, string | Uint8Array>();
  async exists(p: string) { return this.files.has(p) || [...this.files.keys()].some((k) => k.startsWith(p + "/")); }
  async mkdir(_p: string) {}
  async read(p: string) {
    const v = this.files.get(p);
    if (typeof v === "string") return v;
    throw new Error("missing " + p);
  }
  async readBinary(p: string) {
    const v = this.files.get(p);
    if (v instanceof Uint8Array) return v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength);
    if (typeof v === "string") { const b = new TextEncoder().encode(v); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); }
    throw new Error("missing " + p);
  }
  async write(p: string, data: string) { this.files.set(p, data); }
  async writeBinary(p: string, data: ArrayBuffer) { this.files.set(p, new Uint8Array(data.slice(0))); }
  async remove(p: string) { this.files.delete(p); }
  async rename(from: string, to: string) { const v = this.files.get(from); if (v === undefined) throw new Error("no " + from); this.files.set(to, v); this.files.delete(from); }
  async stat(p: string) { const v = this.files.get(p); if (v === undefined) throw new Error("no"); return { size: typeof v === "string" ? v.length : v.byteLength }; }
}

function makeFiles(n: number) {
  const out: Record<string, [number, string]> = {};
  for (let i = 0; i < n; i++) out[`note-${i}.md`] = [1700000000000 + i, `正文${i} 记忆森林 测试 hello world`];
  return out;
}

test("v2 保存/载入：超过 200 篇自动分片且不截断，索引词项可读", async () => {
  const a = new MemAdapter();
  const files = makeFiles(450);
  const ok = await saveSearchCacheV2(a as any, files, { buildIndex: true });
  assert.equal(ok, true);
  const manifest = JSON.parse(await a.read(searchCacheV2ManifestFile()));
  assert.equal(manifest.v, SEARCH_CACHE_V2_VERSION);
  assert.equal(manifest.docCount, 450);
  assert.equal(manifest.shards.length, 3);
  const loaded = await loadSearchCacheV2(a as any);
  assert.equal(loaded.fromV2, true);
  assert.equal(loaded.corruptedShards, 0);
  assert.equal(Object.keys(loaded.records).length, 450);
  assert.ok(a.files.has(searchCacheV2IndexFile()));
  const idxRaw = a.files.get(searchCacheV2IndexFile());
  assert.ok(idxRaw instanceof Uint8Array);
  assert.ok((idxRaw as Uint8Array).byteLength > 0);
});

const V2_DIR = searchCacheV2ManifestFile().replace(/\/manifest\.json$/, "");
const ROOT_DIR = V2_DIR.replace(/\/v2$/, "");
const shardPath = (name: string) => `${V2_DIR}/${name}`;
const legacyGzPath = `${ROOT_DIR}/content.json.gz`;

test("v2 增量保存会裁剪 stale 分片并清理旧格式文件", async () => {
  const a = new MemAdapter();
  await saveSearchCacheV2(a as any, makeFiles(450));
  assert.equal(a.files.has(shardPath("content-0002.json.gz")), true);
  a.files.set(legacyGzPath, new Uint8Array([1, 2, 3]));
  await saveSearchCacheV2(a as any, makeFiles(30));
  const manifest = JSON.parse(await a.read(searchCacheV2ManifestFile()));
  assert.equal(manifest.shards.length, 1);
  assert.equal(a.files.has(shardPath("content-0001.json.gz")), false);
  assert.equal(a.files.has(shardPath("content-0002.json.gz")), false);
  assert.equal(a.files.has(legacyGzPath), false);
});

test("损坏分片只跳过该片并计数，其他分片正常载入", async () => {
  const a = new MemAdapter();
  await saveSearchCacheV2(a as any, makeFiles(450));
  a.files.set(shardPath("content-0001.json.gz"), new Uint8Array([1, 2, 3]));
  const loaded = await loadSearchCacheV2(a as any);
  assert.equal(loaded.fromV2, true);
  assert.equal(loaded.corruptedShards, 1);
  assert.equal(Object.keys(loaded.records).length, 250);
});

test("manifest 缺失/损坏回退旧 content.json.gz；清缓存清掉分片和旧格式", async () => {
  const a = new MemAdapter();
  a.files.set(legacyGzPath, gzipSync(JSON.stringify({ v: 1, files: { "old.md": [1, "旧缓存正文"] } })));
  const loaded = await loadSearchCacheV2(a as any);
  assert.equal(loaded.fromV2, false);
  assert.equal(Object.keys(loaded.records).length, 1);
  await saveSearchCacheV2(a as any, makeFiles(10));
  await clearSearchCacheV2(a as any);
  assert.equal(a.files.has(searchCacheV2ManifestFile()), false);
  assert.equal([...a.files.keys()].some((k) => k.includes("content-0000")), false);
});

test("倒排索引：中文 2-gram 与英文词项可生成", () => {
  const idx = buildSearchIndex({ "a.md": [1, "记忆森林 memory forest 123"] });
  assert.ok(idx.terms["记忆"]?.length === 1);
  assert.ok(idx.terms["森林"]?.length === 1);
  assert.ok(idx.terms["memory"]?.length === 1);
  assert.ok(idx.terms["123"]?.length === 1);
});

test("SearchCacheWriterV2：防抖写入只在 flush 后落盘、dirty 正确复位", async () => {
  const a = new MemAdapter();
  const w = new SearchCacheWriterV2(a as any, 10);
  let data = makeFiles(5);
  w.schedule(() => data);
  assert.equal(w.isDirty(), true);
  assert.equal(a.files.size, 0);
  assert.equal(await w.flush(), true);
  assert.equal(w.isDirty(), false);
  assert.equal(a.files.has(searchCacheV2ManifestFile()), true);
  data = makeFiles(6);
  w.schedule(() => data);
  w.dispose();
  assert.equal(await w.flush(), true);
  const loaded = await loadSearchCacheV2(a as any);
  assert.equal(Object.keys(loaded.records).length, 6);
});