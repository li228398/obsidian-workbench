// 2026-12-21 · C-02 回归：孤儿隔离区按 TTL/数量/体积清理，并写入清理摘要。
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  cleanupOrphansInDir,
  ORPHAN_MAX_FILES,
  type OrphanAdapter,
} from "../modules/changelog/ports/01/backends/orphan-cleanup.ts";

function makeAdapter(files: Map<string, { data: string; mtime: number }>): OrphanAdapter {
  return {
    async exists(p: string) {
      if (files.has(p)) return true;
      const prefix = p.endsWith("/") ? p : p + "/";
      for (const k of files.keys()) if (k.startsWith(prefix)) return true;
      return false;
    },
    async list(dir: string) {
      const filesOut: string[] = [];
      const foldersOut: string[] = [];
      const prefix = dir.endsWith("/") ? dir : dir + "/";
      for (const k of files.keys()) {
        if (!k.startsWith(prefix)) continue;
        const rest = k.slice(prefix.length);
        if (rest.includes("/")) foldersOut.push(prefix + rest.split("/")[0]);
        else filesOut.push(k);
      }
      return { files: filesOut, folders: [...new Set(foldersOut)] };
    },
    async stat(p: string) {
      const f = files.get(p);
      if (!f) throw new Error("not found");
      return { size: f.data.length, mtime: f.mtime };
    },
    async remove(p: string) {
      files.delete(p);
    },
    async write(p: string, data: string) {
      files.set(p, { data, mtime: Date.now() });
    },
  };
}

test("cleanupOrphansInDir 删除超期与超额孤儿，保留最新且不越界，并写入摘要", async () => {
  const orphanDir = "cache/changelog/snapshots/_orphans";
  const now = 1_800_000_000_000;
  const day = 86_400_000;
  const files = new Map<string, { data: string; mtime: number }>();
  // 5 个超期（8 天前）+ 3 个新文件，上限 2 个
  for (let i = 0; i < 5; i++) {
    files.set(`${orphanDir}/old${i}.gz`, { data: "x".repeat(100), mtime: now - 8 * day - i });
  }
  files.set(`${orphanDir}/new1.gz`, { data: "a".repeat(1000), mtime: now - 1000 });
  files.set(`${orphanDir}/new2.gz`, { data: "b".repeat(1000), mtime: now - 2000 });
  files.set(`${orphanDir}/new3.gz`, { data: "c".repeat(1000), mtime: now - 3000 });

  const adapter = makeAdapter(files);
  const res = await cleanupOrphansInDir(adapter, orphanDir, { maxFiles: 2, maxBytes: 10_000, ttlMs: 7 * day, now });
  assert.equal(res.removedFiles, 6);
  assert.equal(res.keptFiles, 2);
  const left = [...files.keys()].filter((k) => k.startsWith(orphanDir + "/") && !k.endsWith("_manifest.json"));
  assert.deepEqual(left.sort(), [`${orphanDir}/new1.gz`, `${orphanDir}/new2.gz`]);
  assert.ok(files.has(`${orphanDir}/_manifest.json`), "应写清理摘要");
  const manifest = JSON.parse(files.get(`${orphanDir}/_manifest.json`)!.data);
  assert.equal(manifest.removedFiles, 6);
  assert.equal(manifest.keptFiles, 2);
});

test("cleanupOrphansInDir 体积上限同样生效（保留最新且不超字节）", async () => {
  const orphanDir = "cache/changelog/snapshots/_orphans";
  const now = 1_800_000_000_000;
  const files = new Map<string, { data: string; mtime: number }>();
  files.set(`${orphanDir}/big-new.gz`, { data: "n".repeat(700), mtime: now - 10 });
  files.set(`${orphanDir}/small-old.gz`, { data: "o".repeat(400), mtime: now - 20 });
  files.set(`${orphanDir}/tiny-older.gz`, { data: "t".repeat(100), mtime: now - 30 });
  const adapter = makeAdapter(files);
  const res = await cleanupOrphansInDir(adapter, orphanDir, { maxFiles: 10, maxBytes: 800, ttlMs: 7 * 86_400_000, now });
  assert.equal(res.keptBytes, 800);
  assert.equal(res.keptFiles, 2);
  assert.equal(res.removedFiles, 1);
  assert.equal(ORPHAN_MAX_FILES, 200);
});