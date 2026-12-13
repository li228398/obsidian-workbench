// P0 · 02 数据键落盘单测（knowledge/host-data.ts）
//
// 这一批修的正是"看着跑通、其实写丢"的缺口，所以断言直接钉在文件上：
//   ① 六个数键分别落成独立文件，settings 仍走统一设置库（不产生第二份设置）；
//   ② 回读时把 settings + 六键拼成 02 视角的顶层对象；
//   ③ 值没变就不重写（否则点一次评分会重写所有文件）；
//   ④ missing / corrupt 不回填空值（坏文件留给下一次保存覆盖）。

import { test } from "node:test";
import assert from "node:assert/strict";
import { FakeCacheFs } from "./helpers/fake-cache-fs.ts";
import { CacheStore } from "../core/cache/store.ts";
import { KnowledgeLegacyDataStore, KNOWLEDGE_DATA_FILES } from "../modules/knowledge/host-data.ts";

const DIR = ".obsidian/plugins/obsidian-workbench/cache/knowledge/legacy-data";

function build(initialSettings: Record<string, unknown> = { theme: "warm" }) {
  const fs = new FakeCacheFs();
  const store = new CacheStore(fs, DIR);
  let settings: unknown = initialSettings;
  const settingsWrites: unknown[] = [];
  const data = new KnowledgeLegacyDataStore({
    store,
    readSettings: () => settings,
    writeSettings: async (next) => {
      settings = next;
      settingsWrites.push(next);
    },
  });
  return { fs, store, data, settingsWrites, settingsNow: () => settings };
}

test("loadData：settings + 六键拼成 02 视角；缺失键不伪造空值", async () => {
  const { fs, data } = build();
  fs.files.set(`${DIR}/index.json`, JSON.stringify([{ id: "b1" }]));
  fs.files.set(`${DIR}/health-center.json`, JSON.stringify({ cache: { residents: 3 } }));

  const loaded = await data.loadData();

  assert.deepEqual(loaded["highlight-blocks-settings"], { theme: "warm" });
  assert.deepEqual(loaded["highlight-blocks-index"], [{ id: "b1" }]);
  assert.deepEqual(loaded.healthCenter, { cache: { residents: 3 } });
  assert.equal("highlight-blocks-data" in loaded, false, "缺失的数据键不应出现（02 读法是 ?? 默认）");
});

test("saveData：六键各落一个文件，路径在 legacy-data 下", async () => {
  const { fs, data } = build();
  await data.loadData();

  const payload: Record<string, unknown> = { "highlight-blocks-settings": { theme: "warm" } };
  for (const key of Object.keys(KNOWLEDGE_DATA_FILES)) payload[key] = { [key]: "v1" };
  await data.saveData(payload);

  for (const [key, file] of Object.entries(KNOWLEDGE_DATA_FILES)) {
    const path = `${DIR}/${file}`;
    assert.ok(fs.files.has(path), `${key} 应落 ${file}`);
    assert.deepEqual(JSON.parse(fs.files.get(path) ?? "null"), { [key]: "v1" });
  }
});

test("saveData：值没变不重写；settings 没变不写设置库", async () => {
  const { fs, data, settingsWrites } = build();
  await data.loadData();

  const payload = {
    "highlight-blocks-settings": { theme: "warm" },
    "highlight-blocks-index": [{ id: "b1" }],
  };
  await data.saveData(payload);
  const indexPath = `${DIR}/index.json`;
  const firstWrite = fs.writeCount.get(`${indexPath}.tmp`) ?? 0;
  assert.equal(firstWrite, 1);

  await data.saveData(payload);
  assert.equal(fs.writeCount.get(`${indexPath}.tmp`) ?? 0, 1, "内容未变不应再写");
  assert.equal(settingsWrites.length, 0, "settings 未变不应写设置库");

  await data.saveData({ ...payload, "highlight-blocks-settings": { theme: "dark" } });
  assert.equal(settingsWrites.length, 1, "settings 变了才写");
});

test("saveData：只写出现的键（不回写缺失键），坏文件下次保存被覆盖", async () => {
  const { fs, data } = build();
  fs.files.set(`${DIR}/index.json`, "{ corrupt");
  await data.loadData(); // corrupt → 不进内存、也不当"已写"

  await data.saveData({ "highlight-blocks-index": [{ id: "b2" }] });

  assert.deepEqual(JSON.parse(fs.files.get(`${DIR}/index.json`) ?? "null"), [{ id: "b2" }]);
  assert.equal(fs.files.has(`${DIR}/block-data.json`), false, "没出现的键不落盘");
});
