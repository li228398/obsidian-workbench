// 字数索引（M1-2）
// 唯一允许碰 vault 读文件的地方之一（另一个将来是变动扫描）。
// 规则：只读、按 mtime 缓存、文件变动事件到来时失效对应条目、绝不写盘。

import type { App } from "obsidian";
import { attachHeadingWords, summarize, type HeadingRow, type WordSummary } from "./headings.ts";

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

  constructor(app: App) {
    this.app = app;
  }

  /** 失效：只删该文件，不动别人 */
  invalidate(path: string): void {
    if (this.cache.delete(path)) this.snapshot = null;
  }

  invalidateAll(): void {
    this.cache.clear();
    this.seen.clear();
    this.snapshot = null;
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

    this.snapshot = { summary: summarize(rows, files.length), rows, builtAt: Date.now(), reads };
    return this.snapshot;
  }
}
