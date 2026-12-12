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
    this.snapshot = null;
  }

  /** 取快照：已构建且没失效就直接给；并发调用合并成一次构建 */
  async get(): Promise<WordIndexSnapshot> {
    if (this.snapshot) return this.snapshot;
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

    for (const file of files) {
      alive.add(file.path);
      const mtime = file.stat?.mtime ?? 0;
      const hit = this.cache.get(file.path);
      if (hit && hit.mtime === mtime) {
        rows.push(...hit.rows);
        continue;
      }
      try {
        const text = await this.app.vault.cachedRead(file);
        const parsed = attachHeadingWords(text, file.path);
        this.cache.set(file.path, { mtime, rows: parsed.rows });
        rows.push(...parsed.rows);
        reads += 1;
      } catch {
        // 单个文件读失败不能拖垮整张表，跳过并留痕在 reads 差异里
        this.cache.delete(file.path);
      }
    }

    for (const path of [...this.cache.keys()]) if (!alive.has(path)) this.cache.delete(path);

    this.snapshot = { summary: summarize(rows, files.length), rows, builtAt: Date.now(), reads };
    return this.snapshot;
  }
}
