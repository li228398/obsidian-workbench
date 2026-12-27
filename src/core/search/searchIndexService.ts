// 共享检索内核（2026-12-21 · S-02）
// ------------------------------------------------------------------
// ai-search / 检索台 / 高级搜索共用同一份「正文缓存 + 倒排索引 + 落盘写入器」：
//   · 任一视图载入过的正文，另一视图直接命中内存，不再重复读盘
//   · v2 落盘（分片 + manifest + 倒排索引）由本服务统一防抖写入，onClose/unload 只 flush 脏数据
//   · 倒排索引只做查询预筛；缺失/损坏时自动退化为全量扫描，不影响正确性
import type { DataAdapter } from "obsidian";
import { swallow } from "../cache/swallow.ts";
import {
  CacheRecords,
  SearchCacheWriterV2,
  SearchIndexFile,
  buildSearchIndex,
  loadSearchCacheV2,
  loadSearchIndexV2,
  tokenizeForIndex,
} from "./searchCacheStoreV2.ts";

export interface SharedSearchIndexSnapshot {
  records: CacheRecords;
  /** 与 records 插入顺序一致的路径表（倒排索引里的 docIdx 指向它） */
  paths: string[];
  index: SearchIndexFile | null;
  loadedAt: number;
  fromV2: boolean;
  corruptedShards: number;
}

class SharedSearchIndexService {
  private adapter: DataAdapter | null = null;
  private snapshot: SharedSearchIndexSnapshot | null = null;
  private loading: Promise<SharedSearchIndexSnapshot> | null = null;
  private writer: SearchCacheWriterV2 | null = null;
  private indexDirty = false;
  /** 内存倒排与 records 不一致（put/seed/remove 之后）：prefilter 前需重建。 */
  private indexStale = false;

  /** 重建内存倒排并标记需要落盘；无文档或无变化返回 false。 */
  private ensureIndex(snap: SharedSearchIndexSnapshot | null): boolean {
    if (!snap || !snap.paths.length) return false;
    if (snap.index && !this.indexStale) return false;
    snap.index = buildSearchIndex(snap.records);
    this.indexDirty = true;
    this.indexStale = false;
    return true;
  }

  /** 载入共享索引（去重并发；adapter 变化时重载）。 */
  async load(adapter: DataAdapter): Promise<SharedSearchIndexSnapshot> {
    if (this.snapshot && this.adapter === adapter) {
      // 快照可能来自 seed/put（index 为 null）：补齐倒排，状态行不再显示「索引 0 词」
      if (this.ensureIndex(this.snapshot)) this.schedulePersist();
      return this.snapshot;
    }
    if (this.loading && this.adapter === adapter) return this.loading;
    this.adapter = adapter;
    this.writer = new SearchCacheWriterV2(adapter);
    const run = (async () => {
      const res = await loadSearchCacheV2(adapter);
      const index = res.fromV2 ? await loadSearchIndexV2(adapter) : null;
      const snap: SharedSearchIndexSnapshot = {
        records: res.records,
        paths: Object.keys(res.records),
        index,
        loadedAt: Date.now(),
        fromV2: res.fromV2,
        corruptedShards: res.corruptedShards,
      };
      // 旧格式缓存 / 缺索引：先在内存补建倒排（状态行不再恒为「索引 0 词」），
      // 并安排一次 v2 落盘迁移（写成功后自动清理旧 content.json.gz）。
      // 分片损坏时 records 少了一部分，磁盘上的倒排序号已与 records 错位，必须强制重建
      this.indexStale = !snap.index || res.corruptedShards > 0;
      const rebuilt = this.ensureIndex(snap);
      this.snapshot = snap;
      if (rebuilt) this.schedulePersist();
      this.loading = null;
      return snap;
    })();
    this.loading = run;
    try {
      return await run;
    } catch (e) {
      swallow("core/search-index:load", e);
      this.loading = null;
      const empty: SharedSearchIndexSnapshot = {
        records: {}, paths: [], index: null, loadedAt: Date.now(), fromV2: false, corruptedShards: 0,
      };
      this.snapshot = empty;
      return empty;
    }
  }

  hasSnapshot(): boolean { return this.snapshot !== null; }
  current(): SharedSearchIndexSnapshot | null { return this.snapshot; }

  /** 读取某篇正文（mtime 一致才命中）。 */
  get(path: string, mtime: number): string | null {
    const entry = this.snapshot?.records[path];
    if (!entry) return null;
    return entry[0] === mtime ? entry[1] : null;
  }

  /** 写入/更新一篇正文，并安排防抖落盘。 */
  put(adapter: DataAdapter, path: string, mtime: number, content: string): void {
    if (this.adapter !== adapter || !this.snapshot) {
      // 还没 load 过：先建空快照，后续视图/落盘都能用
      this.adapter = adapter;
      this.writer = this.writer ?? new SearchCacheWriterV2(adapter);
      if (!this.snapshot) this.snapshot = { records: {}, paths: [], index: null, loadedAt: Date.now(), fromV2: false, corruptedShards: 0 };
    }
    const snap = this.snapshot;
    const prev = snap.records[path];
    if (prev && prev[0] === mtime && prev[1] === content) return;
    snap.records[path] = [mtime, content];
    if (!prev) snap.paths.push(path);
    this.indexDirty = true;
    this.indexStale = true;
    this.schedulePersist();
  }

  remove(adapter: DataAdapter, path: string): void {
    if (this.adapter !== adapter || !this.snapshot) return;
    if (!(path in this.snapshot.records)) return;
    delete this.snapshot.records[path];
    const i = this.snapshot.paths.indexOf(path);
    if (i >= 0) this.snapshot.paths.splice(i, 1);
    this.indexDirty = true;
    this.indexStale = true;
    this.schedulePersist();
  }

  /** 从已有缓存批量导入（例如视图内部的 ContentCache 增量）。 */
  seed(adapter: DataAdapter, entries: Iterable<{ path: string; mtime: number; content: string }>): void {
    if (this.adapter !== adapter || !this.snapshot) {
      this.adapter = adapter;
      this.writer = this.writer ?? new SearchCacheWriterV2(adapter);
      if (!this.snapshot) this.snapshot = { records: {}, paths: [], index: null, loadedAt: Date.now(), fromV2: false, corruptedShards: 0 };
    }
    let changed = false;
    for (const e of entries) {
      const prev = this.snapshot.records[e.path];
      if (prev && prev[0] === e.mtime && prev[1] === e.content) continue;
      this.snapshot.records[e.path] = [e.mtime, e.content];
      if (!prev) this.snapshot.paths.push(e.path);
      changed = true;
    }
    if (!changed) return;
    this.indexDirty = true;
    this.indexStale = true;
    this.schedulePersist();
  }

  private schedulePersist(): void {
    if (!this.writer || !this.adapter) return;
    const adapter = this.adapter;
    this.writer.schedule(() => this.snapshot?.records ?? {});
  }

  /** 立即落盘（只写脏数据；onClose / onunload 调用）。 */
  async flush(): Promise<boolean> {
    if (!this.snapshot) return true;
    if (!this.writer) return true;
    // 如果只改了索引标记而 writer 不脏（例如 load 后未变更），无需写
    if (!this.writer.isDirty()) return true;
    const ok = await this.writer.flush();
    if (ok) this.indexDirty = false;
    return ok;
  }

  /**
   * 查询预筛：用倒排索引把候选路径缩到「包含所有正向 token」的文档。
   * 返回 null 表示索引不可用/查询不适合预筛（调用方应全量扫描）。
   */
  prefilter(query: string): Set<string> | null {
    const snap = this.snapshot;
    if (!snap || !snap.paths.length) return null;
    this.ensureIndex(snap);
    if (!snap.index) return null;
    const tokens = tokenizeForIndex(query);
    if (!tokens.length) return null;
    // 只取长度 ≥2 的中文 2-gram 或英文词；取第一个 token 预筛（AND 语义全部 token 都需出现）
    let candidates: Set<number> | null = null;
    for (const tok of tokens.slice(0, 12)) {
      const arr = snap.index.terms[tok];
      if (!arr) return new Set();
      const cur = new Set<number>(arr);
      if (!candidates) candidates = cur;
      else {
        for (const x of [...candidates]) if (!cur.has(x)) candidates.delete(x);
        if (!candidates.size) break;
      }
    }
    if (!candidates) return null;
    const out = new Set<string>();
    for (const idx of candidates) {
      const p = snap.paths[idx];
      if (p) out.add(p);
    }
    return out;
  }

  /** 统计信息（状态行显示缓存篇数/索引大小）。 */
  stats(): { docs: number; terms: number; fromV2: boolean; indexDirty: boolean } {
    const snap = this.snapshot;
    if (!snap) return { docs: 0, terms: 0, fromV2: false, indexDirty: false };
    this.ensureIndex(snap);
    return {
      docs: Object.keys(snap.records).length,
      terms: snap.index ? Object.keys(snap.index.terms).length : 0,
      fromV2: snap.fromV2,
      indexDirty: this.indexDirty,
    };
  }

  /** 清空内存与落盘写入队列（清缓存后调用）。 */
  reset(): void {
    this.writer?.dispose();
    this.writer = null;
    this.snapshot = null;
    this.loading = null;
    this.adapter = null;
    this.indexDirty = false;
    this.indexStale = false;
  }
}

export const sharedSearchIndex = new SharedSearchIndexService();

/** onunload 时由 main 调用：把各视图未落盘的搜索缓存收尾。 */
export async function flushSharedSearchCache(): Promise<void> {
  await sharedSearchIndex.flush();
}