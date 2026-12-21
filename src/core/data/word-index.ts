// 字数索引（M1-2）
// 唯一允许碰 vault 读文件的地方之一（另一个将来是变动扫描）。
// 规则：只读、按 mtime 缓存、文件变动事件到来时失效对应条目、绝不写盘。

import type { App } from "obsidian";
import { attachHeadingWords, summarize, type HeadingRow, type WordSummary } from "./headings.ts";
import { changelogCachePath } from "../paths/changelog-cache.ts";
import { writeTextAtomic } from "../cache/atomic-write.ts";

const WORD_INDEX_CACHE_VERSION = 2;
const wordIndexCacheFile = () => changelogCachePath("word-index.v2.json");

export interface WordIndexSnapshot {
  readonly summary: WordSummary;
  readonly rows: HeadingRow[];
  readonly builtAt: number;
  /** 本次构建实际读盘的文件数（命中缓存的不计） */
  readonly reads: number;
}

interface CacheEntry {
  mtime: number;
  rows: HeadingRow[];
}

export class WordIndex {
  private readonly cache = new Map<string, CacheEntry>();
  private readonly seen = new Map<string, number>();
  private readonly app: App;
  private snapshot: WordIndexSnapshot | null = null;
  private building: Promise<WordIndexSnapshot> | null = null;
  /** C-07：落盘缓存（按 path + mtime 增量；冷启动只读变动文件） */
  private cacheLoaded = false;
  private cacheLoadPromise: Promise<void> | null = null;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private saveDirty = false;

  constructor(app: App) {
    this.app = app;
  }

  private adapter(): any {
    return (this.app?.vault as any)?.adapter ?? null;
  }

  /** 读取落盘缓存（一次；损坏/缺失忽略；只接受 mtime 仍一致的文件之外的旧条目，由 build 校验 mtime）。 */
  private async ensureCacheLoaded(): Promise<void> {
    if (this.cacheLoaded) return;
    if (this.cacheLoadPromise) { await this.cacheLoadPromise; return; }
    this.cacheLoadPromise = (async () => {
      try {
        const a = this.adapter();
        const path = wordIndexCacheFile();
        if (a && typeof a.exists === "function" && (await a.exists(path))) {
          const raw: string = typeof a.read === "function" ? await a.read(path) : "";
          if (raw) {
            const data = JSON.parse(raw) as { v?: number; files?: Record<string, { mtime: number; rows: HeadingRow[] }> };
            if (data && data.v === WORD_INDEX_CACHE_VERSION && data.files && typeof data.files === "object") {
              for (const [p, entry] of Object.entries(data.files)) {
                if (!entry || typeof entry.mtime !== "number" || !Array.isArray(entry.rows)) continue;
                this.cache.set(p, { mtime: entry.mtime, rows: entry.rows });
              }
            }
          }
        }
      } catch {
        /* 损坏/读失败：当作无缓存，下次构建结束后覆盖写 */
      }
      this.cacheLoaded = true;
      this.cacheLoadPromise = null;
    })();
    await this.cacheLoadPromise;
  }

  /** 防抖原子落盘（只写有变动的结果；onunload 可调 flushSave）。 */
  private scheduleSave(): void {
    this.saveDirty = true;
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => { void this.flushSave(); }, 600);
  }

  async flushSave(): Promise<void> {
    if (this.saveTimer) { clearTimeout(this.saveTimer); this.saveTimer = null; }
    if (!this.saveDirty) return;
    this.saveDirty = false;
    try {
      const a = this.adapter();
      if (!a || typeof a.write !== "function") return;
      const files: Record<string, { mtime: number; rows: HeadingRow[] }> = {};
      for (const [p, e] of this.cache) files[p] = { mtime: e.mtime, rows: e.rows };
      const payload = JSON.stringify({ v: WORD_INDEX_CACHE_VERSION, savedAt: Date.now(), files });
      await writeTextAtomic(a, wordIndexCacheFile(), payload);
    } catch {
      this.saveDirty = true;
    }
  }

  /** 失效：只删该文件，不动别人 */
  invalidate(path: string): void {
    if (this.cache.delete(path)) { this.snapshot = null; this.scheduleSave(); }
  }

  invalidateAll(): void {
    this.cache.clear();
    this.seen.clear();
    this.snapshot = null;
    this.scheduleSave();
  }

  /** 快照是否仍与库文件元数据一致：视图关闭期间的编辑没有走事件失效，靠这里兜底发现。 */
  private isSnapshotFresh(): boolean {
    const files = this.app.vault.getMarkdownFiles();
    if (files.length !== this.seen.size) return false;
    for (const file of files) {
      if (this.seen.get(file.path) !== (file.stat?.mtime ?? 0)) return false;
    }
    return true;
  }

  /** 取快照：已构建且文件元数据未变就直接给；并发调用合并成一次构建 */
  async get(): Promise<WordIndexSnapshot> {
    if (this.snapshot) {
      if (this.isSnapshotFresh()) return this.snapshot;
      this.snapshot = null;
    }
    if (this.building) return this.building;
    this.building = this.build().finally(() => {
      this.building = null;
    });
    return this.building;
  }

  private async build(): Promise<WordIndexSnapshot> {
    await this.ensureCacheLoaded();
    const files = this.app.vault.getMarkdownFiles();
    const rows: HeadingRow[] = [];
    let reads = 0;
    const alive = new Set<string>();
    // 分片构建：每片并发读盘后让出事件循环，大库首次构建/批量刷新时不再长时间阻塞界面；
    // 每片内部仍逐文件查 mtime 缓存，只有真正变更的文件才会读盘（增量口径不变）。
    const CHUNK = 24;
    const yieldToUi = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

    for (let start = 0; start < files.length; start += CHUNK) {
      const batch = files.slice(start, start + CHUNK);
      for (const file of batch) alive.add(file.path);
      const results = await Promise.all(batch.map(async (file) => {
        const mtime = file.stat?.mtime ?? 0;
        const hit = this.cache.get(file.path);
        if (hit && hit.mtime === mtime) return { path: file.path, rows: hit.rows, read: false };
        try {
          const text = await this.app.vault.cachedRead(file);
          const parsed = attachHeadingWords(text, file.path);
          this.cache.set(file.path, { mtime, rows: parsed.rows });
          return { path: file.path, rows: parsed.rows, read: true };
        } catch {
          // 单个文件读失败不能拖垮整张表，跳过并留痕在 reads 差异里
          this.cache.delete(file.path);
          return null;
        }
      }));
      for (const item of results) {
        if (!item) continue;
        rows.push(...item.rows);
        if (item.read) reads += 1;
      }
      if (start + CHUNK < files.length) await yieldToUi();
    }

    for (const path of [...this.cache.keys()]) if (!alive.has(path)) this.cache.delete(path);
    this.seen.clear();
    for (const file of files) this.seen.set(file.path, file.stat?.mtime ?? 0);

    // C-07：只有真正读盘（新增/变更/首次无缓存）或有失效删除时才落盘；热启动 0 读盘也不再重写
    if (reads > 0 || this.saveDirty) this.scheduleSave();
    this.snapshot = { summary: summarize(rows, files.length), rows, builtAt: Date.now(), reads };
    return this.snapshot;
  }
}
