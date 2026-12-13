// P1 · 清缓存白名单单测（core/cache/clear.ts）
//
// 这一条最重要：缓存根里混着用户数据。测试直接摆一份"混装目录"，
// 断言只有白名单文件被清，用户资产一个都不能少（且汇报里也不该出现）。

import { test } from "node:test";
import assert from "node:assert/strict";
import { FakeCacheFs } from "./helpers/fake-cache-fs.ts";
import { CACHE_CLEAR_PROTECTED_NOTE, planCacheClear, runCacheClear } from "../core/cache/clear.ts";

const BASE = ".obsidian/plugins/obsidian-workbench";

function seed(fs: FakeCacheFs, path: string, content = "{}") {
  fs.files.set(path, content);
}

test("白名单只收可重建件；用户数据既不进清单也不被删", async () => {
  const fs = new FakeCacheFs();
  // 01：可重建
  seed(fs, `${BASE}/cache/changelog/events.json`);
  seed(fs, `${BASE}/cache/changelog/fragment-index.json`);
  seed(fs, `${BASE}/cache/changelog/search-cache/a.json`);
  seed(fs, `${BASE}/cache/changelog/search-cache/b.json`);
  // 01：用户资产
  seed(fs, `${BASE}/cache/changelog/domains.json`);
  seed(fs, `${BASE}/cache/changelog/outline-capture-history.json`);
  seed(fs, `${BASE}/cache/changelog/reading-sessions/2026-12-13.json`);
  seed(fs, `${BASE}/cache/changelog/time-travel/backup-1.json`);
  seed(fs, `${BASE}/cache/changelog/audit.json`);
  // 02：可重建
  seed(fs, `${BASE}/cache/knowledge/blocks-cache.json`);
  seed(fs, `${BASE}/cache/knowledge/block-store/f_1.json`);
  // 02：用户资产
  seed(fs, `${BASE}/cache/knowledge/dynamic-data.json`);
  seed(fs, `${BASE}/cache/knowledge/recycle-bin.json`);
  seed(fs, `${BASE}/cache/knowledge/legacy-data/block-data.json`);
  seed(fs, `${BASE}/cache/knowledge/snapshot.json`);

  const plan = await planCacheClear(fs, BASE);
  const planned = plan.groups.flatMap((g) => g.files);

  assert.deepEqual(
    planned.sort(),
    [
      `${BASE}/cache/changelog/events.json`,
      `${BASE}/cache/changelog/fragment-index.json`,
      `${BASE}/cache/changelog/search-cache/a.json`,
      `${BASE}/cache/changelog/search-cache/b.json`,
      `${BASE}/cache/knowledge/blocks-cache.json`,
      `${BASE}/cache/knowledge/block-store/f_1.json`,
    ].sort(),
  );
  assert.equal(plan.totalFiles, 6);

  const protectedPaths = [
    `${BASE}/cache/changelog/domains.json`,
    `${BASE}/cache/changelog/outline-capture-history.json`,
    `${BASE}/cache/changelog/reading-sessions/2026-12-13.json`,
    `${BASE}/cache/changelog/time-travel/backup-1.json`,
    `${BASE}/cache/changelog/audit.json`,
    `${BASE}/cache/knowledge/dynamic-data.json`,
    `${BASE}/cache/knowledge/recycle-bin.json`,
    `${BASE}/cache/knowledge/legacy-data/block-data.json`,
    `${BASE}/cache/knowledge/snapshot.json`,
  ];
  for (const p of protectedPaths) {
    assert.equal(planned.includes(p), false, `${p} 不应进清单`);
  }

  const result = await runCacheClear(fs, plan);
  assert.equal(result.removed, 6);
  assert.equal(result.failed.length, 0);

  for (const p of protectedPaths) assert.ok(fs.files.has(p), `${p} 必须保留`);
  assert.equal(fs.files.has(`${BASE}/cache/knowledge/blocks-cache.json`), false);
  assert.equal(fs.files.has(`${BASE}/cache/knowledge/block-store/f_1.json`), false);
  assert.equal(fs.files.has(`${BASE}/cache/changelog/search-cache/a.json`), false);
});

test("没有可清项时不报数：totalFiles = 0（命令据此给「已经是干净的」）", async () => {
  const fs = new FakeCacheFs();
  seed(fs, `${BASE}/cache/knowledge/dynamic-data.json`);
  const plan = await planCacheClear(fs, BASE);
  assert.equal(plan.totalFiles, 0);
});

test("保护口径文案覆盖三个模块的用户资产（防止将来有人把清缓存写成删目录）", () => {
  for (const word of ["领域词表", "收录台账", "阅读进度", "时间旅行", "dynamic-data", "回收站", "镜像快照"]) {
    assert.ok(CACHE_CLEAR_PROTECTED_NOTE.includes(word), `保护口径应提到「${word}」`);
  }
});
