// 孤儿隔离区治理（2026-12-21 · C-02）——不依赖 obsidian 的纯逻辑，便于单测与复用。
// 默认保留最近 7 天、最多 200 个文件 / 32MB；超期或超配额的旧孤儿物理删除并写 `_manifest.json` 摘要。

export interface OrphanAdapter {
  exists(path: string): Promise<boolean>;
  list(dir: string): Promise<{ files: string[]; folders: string[] }>;
  stat(path: string): Promise<{ size?: number; mtime?: number }>;
  remove(path: string): Promise<void>;
  write(path: string, data: string): Promise<void>;
}

export interface OrphanCleanupOptions {
  ttlMs?: number;
  maxFiles?: number;
  maxBytes?: number;
  now?: number;
  batchSize?: number;
}

export interface OrphanCleanupResult {
  removedFiles: number;
  removedBytes: number;
  keptFiles: number;
  keptBytes: number;
  scannedFiles: number;
}

export const ORPHAN_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const ORPHAN_MAX_FILES = 200;
export const ORPHAN_MAX_BYTES = 32 * 1024 * 1024;
export const ORPHAN_DIR_NAME = "_orphans";
export const ORPHAN_MANIFEST = "_manifest.json";

export async function cleanupOrphansInDir(
  adapter: OrphanAdapter,
  orphanDir: string,
  opts: OrphanCleanupOptions = {},
): Promise<OrphanCleanupResult> {
  const ttlMs = opts.ttlMs ?? ORPHAN_TTL_MS;
  const maxFiles = opts.maxFiles ?? ORPHAN_MAX_FILES;
  const maxBytes = opts.maxBytes ?? ORPHAN_MAX_BYTES;
  const now = opts.now ?? Date.now();
  const batchSize = Math.max(1, opts.batchSize ?? 1000);
  const result: OrphanCleanupResult = {
    removedFiles: 0,
    removedBytes: 0,
    keptFiles: 0,
    keptBytes: 0,
    scannedFiles: 0,
  };
  if (!(await adapter.exists(orphanDir))) return result;

  type Item = { path: string; name: string; size: number; mtime: number };
  const items: Item[] = [];
  try {
    const listed = await adapter.list(orphanDir);
    const files = listed.files.filter((f) => f.split("/").pop() !== ORPHAN_MANIFEST);
    let cursor = 0;
    const worker = async (): Promise<void> => {
      for (;;) {
        const idx = cursor++;
        if (idx >= files.length) return;
        const full = files[idx];
        const name = full.split("/").pop() ?? full;
        let size = 0;
        let mtime = 0;
        try {
          const st = await adapter.stat(full);
          size = st && typeof st.size === "number" ? st.size : 0;
          mtime = st && typeof st.mtime === "number" ? st.mtime : 0;
        } catch {
          /* stat 失败按 0 处理，仍可进入清理判断 */
        }
        items.push({ path: full, name, size, mtime });
      }
    };
    await Promise.all(Array.from({ length: Math.min(16, Math.max(1, files.length)) }, () => worker()));
  } catch {
    return result;
  }
  result.scannedFiles = items.length;
  // 新→旧：保留最新且总大小/数量在配额内的；超期或超配额删除
  items.sort((a, b) => b.mtime - a.mtime || b.name.localeCompare(a.name));
  const cutoff = now - ttlMs;
  const toRemove: Item[] = [];
  for (const it of items) {
    const expired = it.mtime > 0 && it.mtime < cutoff;
    const fits = result.keptFiles < maxFiles && result.keptBytes + it.size <= maxBytes;
    if (!expired && fits) {
      result.keptFiles++;
      result.keptBytes += it.size;
    } else {
      toRemove.push(it);
    }
  }
  let batch = 0;
  for (const it of toRemove) {
    try {
      if (await adapter.exists(it.path)) await adapter.remove(it.path);
      result.removedFiles++;
      result.removedBytes += it.size;
    } catch {
      /* 单个删除失败继续下一个 */
    }
    batch++;
    if (batch >= batchSize) {
      batch = 0;
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  }
  try {
    await adapter.write(
      `${orphanDir}/${ORPHAN_MANIFEST}`,
      JSON.stringify(
        {
          cleanedAt: new Date(now).toISOString(),
          ttlDays: Math.round(ttlMs / 86400000),
          maxFiles,
          maxBytes,
          scannedFiles: result.scannedFiles,
          removedFiles: result.removedFiles,
          removedBytes: result.removedBytes,
          keptFiles: result.keptFiles,
          keptBytes: result.keptBytes,
        },
        null,
        2,
      ),
    );
  } catch {
    /* 摘要写失败不影响清理结果 */
  }
  return result;
}