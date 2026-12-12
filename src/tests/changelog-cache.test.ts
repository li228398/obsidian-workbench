// 01 缓存根与一次性搬迁的单测（M3-44）。
// 两个纯模块都不认 Obsidian，所以用一个内存 adapter 就能把「定根 / 拼路径 / 搬迁 / 跳过 / 容错」全跑完。
import assert from "node:assert/strict";
import test from "node:test";

import {
  CHANGELOG_CACHE_MODULE,
  LEGACY_STORAGE_DIR,
  changelogCacheDir,
  changelogCachePath,
  legacyChangelogPath,
  resetChangelogCacheDir,
  setChangelogCacheDir,
} from "../core/paths/changelog-cache.ts";
import { migrateChangelogCache, type CacheMoveAdapter } from "../core/migrate/changelog-cache.ts";

/** 内存 adapter：路径一律当作 posix 相对路径。 */
class MemAdapter implements CacheMoveAdapter {
  readonly files = new Map<string, ArrayBuffer>();
  readonly dirs = new Set<string>();
  failOn = new Set<string>();
  /** 模拟真实 adapter：父目录没建就写 → ENOENT（默认关，老用例不必关心） */
  strictDirs = false;

  async exists(path: string): Promise<boolean> {
    return this.files.has(path) || this.dirs.has(path);
  }

  async list(path: string): Promise<{ files: string[]; folders: string[] }> {
    const prefix = `${path}/`;
    const files: string[] = [];
    const folders = new Set<string>();
    for (const key of this.files.keys()) {
      if (!key.startsWith(prefix)) continue;
      const rest = key.slice(prefix.length);
      if (rest.includes("/")) folders.add(`${path}/${rest.split("/")[0]}`);
      else files.push(key);
    }
    // 显式建过但空的目录也要能被列出
    for (const dir of this.dirs) {
      if (dir.startsWith(prefix) && !dir.slice(prefix.length).includes("/")) folders.add(dir);
    }
    return { files, folders: [...folders] };
  }

  async mkdir(path: string): Promise<void> {
    this.dirs.add(path);
  }

  async readBinary(path: string): Promise<ArrayBuffer> {
    if (this.failOn.has(path)) throw new Error("模拟读失败");
    const buf = this.files.get(path);
    if (!buf) throw new Error(`ENOENT: ${path}`);
    return buf;
  }

  async writeBinary(path: string, data: ArrayBuffer): Promise<void> {
    if (this.strictDirs) {
      const idx = path.lastIndexOf("/");
      if (idx > 0 && !this.dirs.has(path.slice(0, idx))) throw new Error(`ENOENT: ${path}`);
    }
    this.files.set(path, data);
  }

  put(path: string, text: string): void {
    this.files.set(path, new TextEncoder().encode(text).buffer);
    // 真实 vault.adapter 对已存在文件的父目录必然 exists=true；这里同步登记，测试才贴近实况
    const parts = path.split("/");
    for (let i = 1; i < parts.length; i++) this.dirs.add(parts.slice(0, i).join("/"));
  }

  text(path: string): string | null {
    const buf = this.files.get(path);
    return buf ? new TextDecoder().decode(buf) : null;
  }
}

test("默认根指向插件目录的 cache/changelog", () => {
  resetChangelogCacheDir();
  assert.equal(changelogCacheDir(), `.obsidian/plugins/obsidian-workbench/cache/${CHANGELOG_CACHE_MODULE}`);
  assert.equal(changelogCachePath("events.json"), changelogCacheDir() + "/events.json");
  assert.equal(legacyChangelogPath("events.json"), `${LEGACY_STORAGE_DIR}/events.json`);
});

test("装配根写根：尾斜杠归一，空值不覆盖", () => {
  resetChangelogCacheDir();
  setChangelogCacheDir(".obsidian2/plugins/obsidian-workbench/cache/changelog/");
  assert.equal(changelogCacheDir(), ".obsidian2/plugins/obsidian-workbench/cache/changelog");
  assert.equal(changelogCachePath("/nested/a.json"), ".obsidian2/plugins/obsidian-workbench/cache/changelog/nested/a.json");
  setChangelogCacheDir("   ");
  assert.equal(changelogCacheDir(), ".obsidian2/plugins/obsidian-workbench/cache/changelog");
  resetChangelogCacheDir();
});

test("搬迁：旧目录不存在 → empty，不建目标目录", async () => {
  const ad = new MemAdapter();
  const r = await migrateChangelogCache(ad, ".repo-dashboard", "cache/changelog");
  assert.equal(r.status, "empty");
  assert.equal(r.files, 0);
  assert.equal(ad.dirs.size, 0);
});

test("搬迁：嵌套目录整树复制，字节一致，旧目录保留", async () => {
  const ad = new MemAdapter();
  ad.put(".repo-dashboard/events.json", '{"events":[]}');
  ad.put(".repo-dashboard/search-cache/content.json.gz", "GZIP-BYTES");
  ad.put(".repo-dashboard/chronicle/2026-12.json", "[]");

  const r = await migrateChangelogCache(ad, ".repo-dashboard", "cache/changelog", [], ["search-cache", "chronicle"]);
  assert.equal(r.status, "migrated");
  assert.equal(r.files, 3);
  assert.equal(r.errors.length, 0);
  assert.equal(ad.text("cache/changelog/events.json"), '{"events":[]}');
  assert.equal(ad.text("cache/changelog/search-cache/content.json.gz"), "GZIP-BYTES");
  assert.equal(ad.text("cache/changelog/chronicle/2026-12.json"), "[]");
  // 只复制不删
  assert.equal(ad.text(".repo-dashboard/events.json"), '{"events":[]}');
});

test("搬迁：目标已有内容 → skipped（不重复拷 11MB）", async () => {
  const ad = new MemAdapter();
  ad.put(".repo-dashboard/events.json", "old");
  ad.put("cache/changelog/events.json", "new");
  const r = await migrateChangelogCache(ad, ".repo-dashboard", "cache/changelog");
  assert.equal(r.status, "skipped");
  assert.equal(r.files, 0);
  assert.equal(ad.text("cache/changelog/events.json"), "new");
});

test("搬迁：exclude 命中的顶层目录整棵跳过（快照后端 / 导出产物不跟迁）", async () => {
  const ad = new MemAdapter();
  ad.put(".repo-dashboard/events.json", "{}");
  ad.put(".repo-dashboard/snapshots/a.json", "SNAP");
  ad.put(".repo-dashboard/files/b.json", "FILES");
  ad.put(".repo-dashboard/exports/out.md", "EXPORT");
  const r = await migrateChangelogCache(ad, ".repo-dashboard", "cache/changelog", ["snapshots", "files", "exports"]);
  assert.equal(r.status, "migrated");
  assert.equal(r.files, 1);
  assert.equal(ad.text("cache/changelog/events.json"), "{}");
  assert.equal(ad.text("cache/changelog/snapshots/a.json"), null);
  assert.equal(ad.text("cache/changelog/files/b.json"), null);
  assert.equal(ad.text("cache/changelog/exports/out.md"), null);
});

test("搬迁：老版本只搬了根文件（目标半迁）→ 重跑补齐子目录，不重复拷已有文件", async () => {
  const ad = new MemAdapter();
  ad.put(".repo-dashboard/events.json", "E");
  ad.put(".repo-dashboard/chronicle/2026-12.json", "C");
  ad.put(".repo-dashboard/reading-sessions/2026-12-12.json", "R");
  ad.put("cache/changelog/events.json", "E"); // 上一轮搬到一半的结果

  const r = await migrateChangelogCache(ad, ".repo-dashboard", "cache/changelog", [], ["chronicle", "reading-sessions"]);
  assert.equal(r.status, "migrated");
  assert.equal(r.files, 2);
  assert.equal(ad.text("cache/changelog/chronicle/2026-12.json"), "C");
  assert.equal(ad.text("cache/changelog/reading-sessions/2026-12-12.json"), "R");
});

test("搬迁：目标子目录没建也要自动逐级 mkdir（真实 adapter.write 不会替你建）", async () => {
  const ad = new MemAdapter();
  ad.strictDirs = true;
  ad.put(".repo-dashboard/chronicle/2026-12.json", "C");
  const r = await migrateChangelogCache(ad, ".repo-dashboard", "cache/changelog", [], ["chronicle"]);
  assert.equal(r.status, "migrated");
  assert.equal(r.files, 1);
  assert.equal(ad.text("cache/changelog/chronicle/2026-12.json"), "C");
});

test("搬迁：一个都没拷成 → failed（不许混进「已迁过」）", async () => {
  const ad = new MemAdapter();
  ad.put(".repo-dashboard/a.json", "A");
  ad.failOn.add(".repo-dashboard/a.json");
  const r = await migrateChangelogCache(ad, ".repo-dashboard", "cache/changelog");
  assert.equal(r.status, "failed");
  assert.equal(r.files, 0);
  assert.equal(r.errors.length, 1);
});

test("搬迁：单文件失败只记账，其余照常搬完", async () => {
  const ad = new MemAdapter();
  ad.put(".repo-dashboard/a.json", "A");
  ad.put(".repo-dashboard/b.json", "B");
  ad.failOn.add(".repo-dashboard/b.json");
  const r = await migrateChangelogCache(ad, ".repo-dashboard", "cache/changelog");
  assert.equal(r.status, "migrated");
  assert.equal(r.files, 1);
  assert.equal(r.errors.length, 1);
  assert.match(r.errors[0]!, /b\.json/);
  assert.equal(ad.text("cache/changelog/a.json"), "A");
  assert.equal(ad.text("cache/changelog/b.json"), null);
});
