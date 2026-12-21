// 搜索缓存 v2（2026-12-21 · S-01）
// ------------------------------------------------------------------
// 目标：替代 content.json.gz 单大文件：
//   · manifest.json 记录版本 / 分片清单 / 更新时间 / 篇数 / 索引文件
//   · content-{i}.json.gz 每片 ≤200 篇，损坏只丢一片并能被增量补读自愈
//   · index.json.gz 可选倒排（中文 2-gram + 英文词项）加速重复查询预筛
//   · 全部走 core/cache/atomic-write（tmp→rename + 串行队列）
//   · 去 MAX_DOCS 静默截断；旧 content.json.gz / content.json 首次命中仍可读，成功写 v2 后清理
import type { DataAdapter } from "obsidian";
import { gzip, ungzip } from "pako";
import { swallow } from "../cache/swallow.ts";
import { changelogCachePath } from "../paths/changelog-cache.ts";
import { writeBinaryAtomic, writeTextAtomic } from "../cache/atomic-write.ts";

export const SEARCH_CACHE_V2_VERSION = 2;
const LEGACY_VERSION = 1;
export const SHARD_DOC_LIMIT = 200;

export type CacheEntry = [number, string];
export type CacheRecords = Record<string, CacheEntry>;

export interface SearchManifest {
  v: number;
  updatedAt: number;
  docCount: number;
  shards: string[];
  indexFile?: string;
  indexTerms?: number;
}

export interface SearchIndexFile {
  v: number;
  /** token → 全局文档序号数组（对应 records 展开顺序） */
  terms: Record<string, number[]>;
}

export interface SearchCacheLoadResult {
  records: CacheRecords;
  fromV2: boolean;
  corruptedShards: number;
  manifest?: SearchManifest;
}

const rootDir = () => changelogCachePath("search-cache");
const v2Dir = () => `${rootDir()}/v2`;
export const searchCacheV2ManifestFile = () => `${v2Dir()}/manifest.json`;
export const searchCacheV2IndexFile = () => `${v2Dir()}/index.json.gz`;
const shardFile = (name: string) => `${v2Dir()}/${name}`;
const legacyGz = () => `${rootDir()}/content.json.gz`;
const legacyJson = () => `${rootDir()}/content.json`;

function decodeGzip(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  if (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) {
    return new TextDecoder().decode(ungzip(bytes));
  }
  return new TextDecoder().decode(bytes);
}

async function gzipAsync(text: string): Promise<ArrayBuffer> {
  try {
    const cs = new CompressionStream("gzip");
    const stream = new Blob([text]).stream().pipeThrough(cs);
    const out = await new Response(stream).arrayBuffer();
    return out;
  } catch {
    const packed = gzip(text);
    return packed.buffer.slice(packed.byteOffset, packed.byteOffset + packed.byteLength) as ArrayBuffer;
  }
}

async function readGzipJson<T>(adapter: DataAdapter, path: string): Promise<T | null> {
  try {
    if (!(await adapter.exists(path))) return null;
    const buf = await adapter.readBinary(path);
    const raw = decodeGzip(buf);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch (e) {
    swallow("core/search-cache-v2:read", e);
    return null;
  }
}

function parseLegacy(raw: string): CacheRecords {
  try {
    const parsed = JSON.parse(raw) as { v?: number; files?: CacheRecords } | null;
    if (!parsed || typeof parsed !== "object" || !parsed.files) return {};
    if (parsed.v !== LEGACY_VERSION) return {};
    return parsed.files;
  } catch {
    return {};
  }
}

async function loadLegacy(adapter: DataAdapter): Promise<CacheRecords> {
  try {
    if (await adapter.exists(legacyGz())) {
      const raw = decodeGzip(await adapter.readBinary(legacyGz()));
      return parseLegacy(raw);
    }
    if (await adapter.exists(legacyJson())) return parseLegacy(await adapter.read(legacyJson()));
  } catch (e) {
    swallow("core/search-cache-v2:legacy", e);
  }
  return {};
}

/** 载入 v2；manifest 缺失/损坏时回退旧格式（不抛错）。分片损坏只跳过该片，由调用方补读自愈。 */
export async function loadSearchCacheV2(adapter: DataAdapter): Promise<SearchCacheLoadResult> {
  const manifest = await readGzipJson<SearchManifest>(adapter, searchCacheV2ManifestFile());
  if (!manifest || manifest.v !== SEARCH_CACHE_V2_VERSION || !Array.isArray(manifest.shards)) {
    const legacy = await loadLegacy(adapter);
    return { records: legacy, fromV2: false, corruptedShards: 0 };
  }
  const records: CacheRecords = {};
  let corruptedShards = 0;
  const shards = manifest.shards;
  for (let i = 0; i < shards.length; i += 4) {
    const batch = shards.slice(i, i + 4);
    const parsed = await Promise.all(
      batch.map(async (name) => {
        const data = await readGzipJson<{ v?: number; files?: CacheRecords }>(adapter, shardFile(name));
        if (!data || data.v !== SEARCH_CACHE_V2_VERSION || !data.files) return null;
        return data.files;
      }),
    );
    for (const files of parsed) {
      if (!files) {
        corruptedShards++;
        continue;
      }
      for (const [path, entry] of Object.entries(files)) {
        if (Array.isArray(entry) && typeof entry[0] === "number" && typeof entry[1] === "string") {
          records[path] = entry as CacheEntry;
        }
      }
    }
  }
  return { records, fromV2: true, corruptedShards, manifest };
}

/** 倒排分词：中文 2-gram + 英文/数字词项（≥2 字符）。只用于查询预筛，不追求语言学完备。 */
export function tokenizeForIndex(text: string): string[] {
  const out = new Set<string>();
  const s = text.toLowerCase();
  // 英文/数字词
  const words = s.match(/[a-z0-9_]{2,}/g);
  if (words) for (const w of words) out.add(w.length > 24 ? w.slice(0, 24) : w);
  // 连续 CJK 串取 2-gram
  const cjkRuns = s.match(/[\u3400-\u9fff]+/g);
  if (cjkRuns) {
    for (const run of cjkRuns) {
      for (let i = 0; i + 1 < run.length && i < 4000; i++) out.add(run.slice(i, i + 2));
    }
  }
  return [...out];
}

export function buildSearchIndex(records: CacheRecords): SearchIndexFile {
  const terms: Record<string, number[]> = Object.create(null);
  let docIdx = 0;
  for (const entry of Object.values(records)) {
    const text = entry[1] ?? "";
    const toks = tokenizeForIndex(text);
    for (const t of toks) {
      let arr = terms[t];
      if (!arr) { arr = []; terms[t] = arr; }
      if (arr[arr.length - 1] !== docIdx) arr.push(docIdx);
    }
    docIdx++;
  }
  return { v: SEARCH_CACHE_V2_VERSION, terms };
}

export async function loadSearchIndexV2(adapter: DataAdapter): Promise<SearchIndexFile | null> {
  const idx = await readGzipJson<SearchIndexFile>(adapter, searchCacheV2IndexFile());
  if (!idx || idx.v !== SEARCH_CACHE_V2_VERSION || !idx.terms) return null;
  return idx;
}

/**
 * 写入 v2：按 200 篇分片；每片原子写；manifest 最后原子落盘；随后清理 stale 分片与旧格式文件。
 * 篇数不设上限（不再静默截断）。
 */
export async function saveSearchCacheV2(
  adapter: DataAdapter,
  files: CacheRecords,
  opts: { buildIndex?: boolean } = {},
): Promise<boolean> {
  try {
    const dirExists = await adapter.exists(v2Dir());
    if (!dirExists) await adapter.mkdir(v2Dir());
    const prevManifest = await readGzipJson<SearchManifest>(adapter, searchCacheV2ManifestFile());
    const entries = Object.entries(files);
    const shardNames: string[] = [];
    for (let i = 0; i < entries.length; i += SHARD_DOC_LIMIT) {
      const chunk: CacheRecords = {};
      for (let k = i; k < Math.min(entries.length, i + SHARD_DOC_LIMIT); k++) {
        chunk[entries[k][0]] = entries[k][1];
      }
      const name = `content-${String(shardNames.length).padStart(4, "0")}.json.gz`;
      shardNames.push(name);
      const packed = await gzipAsync(JSON.stringify({ v: SEARCH_CACHE_V2_VERSION, files: chunk }));
      await writeBinaryAtomic(adapter as unknown as Parameters<typeof writeBinaryAtomic>[0], shardFile(name), packed);
    }
    let indexTerms = 0;
    let indexFile: string | undefined;
    if (opts.buildIndex !== false) {
      const idx = buildSearchIndex(files);
      indexTerms = Object.keys(idx.terms).length;
      const packedIdx = await gzipAsync(JSON.stringify(idx));
      await writeBinaryAtomic(adapter as unknown as Parameters<typeof writeBinaryAtomic>[0], searchCacheV2IndexFile(), packedIdx);
      indexFile = "index.json.gz";
    }
    const manifest: SearchManifest = {
      v: SEARCH_CACHE_V2_VERSION,
      updatedAt: Date.now(),
      docCount: entries.length,
      shards: shardNames,
      indexFile,
      indexTerms,
    };
    await writeTextAtomic(adapter as unknown as Parameters<typeof writeTextAtomic>[0], searchCacheV2ManifestFile(), JSON.stringify(manifest));
    // stale 裁剪：删除上一版 manifest 里已不存在的分片
    if (prevManifest?.shards) {
      for (const old of prevManifest.shards) {
        if (shardNames.includes(old)) continue;
        try { if (await adapter.exists(shardFile(old))) await adapter.remove(shardFile(old)); } catch (e) { swallow("core/search-cache-v2:stale", e); }
      }
    }
    // 旧格式文件清理（不伤 v2）
    for (const p of [legacyGz(), legacyJson()]) {
      try { if (await adapter.exists(p)) await adapter.remove(p); } catch (e) { swallow("core/search-cache-v2:legacy-clean", e); }
    }
    return true;
  } catch (e) {
    swallow("core/search-cache-v2:save", e);
    return false;
  }
}

/** 缓存占用（v2 分片 + manifest + 索引 + 旧格式残留）。 */
export async function searchCacheV2SizeBytes(adapter: DataAdapter): Promise<number> {
  let total = 0;
  const visit = async (p: string) => {
    try {
      const st = await adapter.stat(p);
      if (st && typeof st.size === "number") total += st.size;
    } catch (e) { swallow("core/search-cache-v2:stat", e); }
  };
  const manifest = await readGzipJson<SearchManifest>(adapter, searchCacheV2ManifestFile());
  if (manifest?.shards) {
    for (const s of manifest.shards) await visit(shardFile(s));
    await visit(searchCacheV2IndexFile());
  }
  await visit(searchCacheV2ManifestFile());
  await visit(legacyGz());
  await visit(legacyJson());
  return total;
}

export async function clearSearchCacheV2(adapter: DataAdapter): Promise<void> {
  const manifest = await readGzipJson<SearchManifest>(adapter, searchCacheV2ManifestFile());
  const targets = [searchCacheV2ManifestFile(), searchCacheV2IndexFile(), legacyGz(), legacyJson()];
  if (manifest?.shards) for (const s of manifest.shards) targets.push(shardFile(s));
  for (const p of targets) {
    try { if (await adapter.exists(p)) await adapter.remove(p); } catch (e) { swallow("core/search-cache-v2:clear", e); }
  }
}

/**
 * 防抖写入器：sharedCache 增删变化后 schedule()，停手 800ms 再写盘；onClose 时 flush() 仅在有脏数据时落盘。
 */
export class SearchCacheWriterV2 {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private dirty = false;
  private flushing: Promise<void> | null = null;
  private provider: (() => CacheRecords) | null = null;
  private lastOk = true;

  constructor(
    private readonly adapter: DataAdapter,
    private readonly debounceMs = 800,
  ) {}

  schedule(provider: () => CacheRecords): void {
    this.provider = provider;
    this.dirty = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.flush();
    }, this.debounceMs);
  }

  isDirty(): boolean { return this.dirty; }
  lastSaveOk(): boolean { return this.lastOk; }

  async flush(): Promise<boolean> {
    if (!this.dirty || !this.provider) {
      if (this.flushing) await this.flushing;
      return true;
    }
    if (this.flushing) { await this.flushing; }
    const provider = this.provider;
    this.dirty = false;
    const run = (async () => {
      const rec = provider();
      this.lastOk = await saveSearchCacheV2(this.adapter, rec);
      if (!this.lastOk) this.dirty = true;
    })();
    this.flushing = run.then(() => undefined, () => undefined);
    await run;
    this.flushing = null;
    return this.lastOk;
  }

  dispose(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
}