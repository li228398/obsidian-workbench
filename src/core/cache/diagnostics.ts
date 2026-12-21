// 缓存诊断快照（2026-12-21 · C-06）
// 供设置页/命令行/基准脚本统一读取：体积、文件数、孤儿区、搜索 v2、字数索引、usage 状态。
import { changelogCachePath } from "../paths/changelog-cache.ts";

export interface CacheDiagnostics {
  scannedAt: number;
  cache: {
    files: number;
    bytes: number;
    dirs: number;
    truncated: boolean;
  };
  orphans: { files: number; bytes: number; dir: string };
  searchV2: { manifestExists: boolean; shards: number; docs: number; indexTerms: number };
  wordIndex: { exists: boolean; bytes: number };
  usage: { exists: boolean; bytes: number };
}

interface DiagAdapter {
  exists(path: string): Promise<boolean>;
  read?(path: string): Promise<string>;
  list(path: string): Promise<{ files: string[]; folders: string[] }>;
  stat?(path: string): Promise<{ size?: number } | null>;
}

const MAX_FILES_SCAN = 60_000;

export async function collectCacheDiagnostics(
  adapter: DiagAdapter,
  opts: { cacheRoot?: string; maxFiles?: number } = {},
): Promise<CacheDiagnostics> {
  const root = (opts.cacheRoot ?? changelogCachePath("")).replace(/[\\/]+$/, "");
  const limit = opts.maxFiles ?? MAX_FILES_SCAN;
  let files = 0;
  let bytes = 0;
  let dirs = 0;
  let truncated = false;
  let orphanFiles = 0;
  let orphanBytes = 0;
  const allFiles: string[] = [];
  const queue: string[] = [root];
  const visited = new Set<string>();

  const statSize = async (p: string): Promise<number> => {
    try {
      const st = adapter.stat ? await adapter.stat(p) : null;
      return typeof st?.size === "number" ? st.size : 0;
    } catch {
      return 0;
    }
  };

  while (queue.length) {
    const dir = queue.shift()!;
    if (visited.has(dir)) continue;
    visited.add(dir);
    let listed: { files: string[]; folders: string[] };
    try {
      listed = await adapter.list(dir);
    } catch {
      continue;
    }
    dirs++;
    for (const f of listed.files ?? []) {
      const p = f.includes("/") || f.includes("\\") ? f : `${dir}/${f}`;
      if (files >= limit) { truncated = true; break; }
      files++;
      allFiles.push(p);
      const sz = await statSize(p);
      bytes += sz;
      if (p.includes("/_orphans/") || p.includes("\\_orphans\\")) {
        orphanFiles++;
        orphanBytes += sz;
      }
    }
    if (truncated) break;
    for (const sub of listed.folders ?? []) {
      const p = sub.includes("/") || sub.includes("\\") ? sub : `${dir}/${sub}`;
      queue.push(p);
    }
  }

  // 搜索 v2 manifest
  let manifestExists = false;
  let shards = 0;
  let docs = 0;
  let indexTerms = 0;
  try {
    const mp = `${root}/search-cache/v2/manifest.json`;
    if (adapter.exists && (await adapter.exists(mp)) && adapter.read) {
      manifestExists = true;
      const m = JSON.parse(await adapter.read(mp)) as { shards?: string[]; docCount?: number; indexTerms?: number };
      shards = Array.isArray(m.shards) ? m.shards.length : 0;
      docs = typeof m.docCount === "number" ? m.docCount : 0;
      indexTerms = typeof m.indexTerms === "number" ? m.indexTerms : 0;
    }
  } catch { /* ignore */ }

  let wordIdx = { exists: false, bytes: 0 };
  try {
    const wp = `${root}/word-index.v2.json`;
    if (adapter.exists && (await adapter.exists(wp))) {
      wordIdx = { exists: true, bytes: await statSize(wp) };
    }
  } catch { /* ignore */ }
  let usage = { exists: false, bytes: 0 };
  try {
    const dataRoot = root.replace(/[\\/]cache[\\/]changelog$/, "");
    const up = `${dataRoot}/data/changelog/usage.json`;
    if (adapter.exists && (await adapter.exists(up))) {
      usage = { exists: true, bytes: await statSize(up) };
    }
  } catch { /* ignore */ }

  return {
    scannedAt: Date.now(),
    cache: { files, bytes, dirs, truncated },
    orphans: { files: orphanFiles, bytes: orphanBytes, dir: `${root}/snapshots/_orphans` },
    searchV2: { manifestExists, shards, docs, indexTerms },
    wordIndex: wordIdx,
    usage,
  };
}

/** 单行摘要（日志/状态栏用）。 */
export function formatCacheDiagnostics(d: CacheDiagnostics): string {
  const mb = (n: number) => (n / 1024 / 1024).toFixed(1) + "MB";
  return `缓存 ${d.cache.files} 文件/${mb(d.cache.bytes)} · 孤儿 ${d.orphans.files}/${mb(d.orphans.bytes)} · 搜索 ${d.searchV2.docs}篇/${d.searchV2.shards}片 · 字数索引 ${d.wordIndex.exists ? mb(d.wordIndex.bytes) : "无"}`;
}