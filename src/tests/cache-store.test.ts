// P1 · 统一缓存件单测（core/cache/store.ts）
//
// 钉住四件最容易在真机上出问题的事：
//   ① 原子写收尾：写完后只留目标文件，`.tmp` 不残留；
//   ② 同路径并发写严格串行（LAST-WRITE-WINS，不会出现"早写覆盖晚写"）；
//   ③ 缺失 / 损坏 / `.tmp` 残留三种读态分得开（坏文件不能被当成"没有数据"静默回填空）；
//   ④ 父目录缺失时写入能自建目录（Obsidian adapter.write 不会自动建中间目录）。

import { test } from "node:test";
import assert from "node:assert/strict";
import { FakeCacheFs } from "./helpers/fake-cache-fs.ts";
import { CacheStore } from "../core/cache/store.ts";

const DIR = ".obsidian/plugins/obsidian-workbench/cache/knowledge/legacy-data";

test("写入是原子的：目标在、.tmp 不在，内容可回读", async () => {
  const fs = new FakeCacheFs();
  const store = new CacheStore(fs, DIR);

  await store.writeJson("index.json", { a: 1 });

  const path = `${DIR}/index.json`;
  assert.ok(fs.files.has(path), "目标文件应存在");
  assert.equal(fs.files.has(`${path}.tmp`), false, ".tmp 不应残留");
  const back = await store.readJson("index.json");
  assert.equal(back.status, "ok");
  assert.deepEqual(back.status === "ok" ? back.data : null, { a: 1 });
});

test("同路径并发写串行：最终落盘的是最后一次", async () => {
  const fs = new FakeCacheFs();
  const store = new CacheStore(fs, DIR);

  const w1 = store.writeJson("block-data.json", { v: 1 });
  const w2 = store.writeJson("block-data.json", { v: 2 });
  const w3 = store.writeJson("block-data.json", { v: 3 });
  await Promise.all([w1, w2, w3]);

  const raw = await fs.read(`${DIR}/block-data.json`);
  assert.equal(JSON.parse(raw).v, 3);
  assert.equal(fs.writeCount.get(`${DIR}/block-data.json.tmp`), 3, "三次写各写一次 tmp（不合并、不吞写）");
});

test("读态三分：缺失 / 损坏 / 合法", async () => {
  const fs = new FakeCacheFs();
  const store = new CacheStore(fs, DIR);

  assert.equal((await store.readJson("none.json")).status, "missing");

  fs.files.set(`${DIR}/bad.json`, "{ not json");
  assert.equal((await store.readJson("bad.json")).status, "corrupt");

  fs.files.set(`${DIR}/empty.json`, "");
  assert.equal((await store.readJson("empty.json")).status, "corrupt");

  fs.files.set(`${DIR}/ok.json`, JSON.stringify({ n: 7 }));
  const ok = await store.readJson("ok.json");
  assert.equal(ok.status, "ok");
  assert.equal(ok.status === "ok" ? (ok.data as { n: number }).n : 0, 7);
});

test("目标缺失但 .tmp 完整：读时接管；.tmp 损坏：清掉且不误报", async () => {
  const fs = new FakeCacheFs();
  const store = new CacheStore(fs, DIR);

  fs.files.set(`${DIR}/rescued.json.tmp`, JSON.stringify({ rescued: true }));
  const rescued = await store.readJson("rescued.json");
  assert.equal(rescued.status, "ok");
  assert.ok(fs.files.has(`${DIR}/rescued.json`), ".tmp 应已 rename 成目标");
  assert.equal(fs.files.has(`${DIR}/rescued.json.tmp`), false);

  fs.files.set(`${DIR}/broken.json.tmp`, "{ broken");
  assert.equal((await store.readJson("broken.json")).status, "missing");
  assert.equal(fs.files.has(`${DIR}/broken.json.tmp`), false, "坏 .tmp 应被清掉");
});

test("父目录不存在时能自建（adapter.write 不建中间目录）", async () => {
  const fs = new FakeCacheFs();
  const store = new CacheStore(fs, `${DIR}/nested/deeper`);

  await store.writeJson("x.json", { ok: true });

  assert.ok(fs.files.has(`${DIR}/nested/deeper/x.json`));
});
