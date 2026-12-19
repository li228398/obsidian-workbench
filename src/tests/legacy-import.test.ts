// P6-4 从旧插件一键导入：发现（按 manifest id）+ 读取 + 并入当前配置（幂等、不覆盖已有值）。
// 只测纯逻辑，不碰磁盘。运行：npm test

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  discoverLegacyDataFiles,
  readLegacySnapshots,
  type LegacyFsPort,
} from "../core/migrate/legacy-import.ts";
import { SettingsStore, type SettingsData } from "../core/settings/store.ts";

/** 假 adapter：给一张 文件→内容 的表，路径前缀匹配 plugins 目录 */
function fakeFs(files: Record<string, string>): LegacyFsPort {
  return {
    async list(path: string) {
      const folders = new Set<string>();
      const outFiles: string[] = [];
      for (const key of Object.keys(files)) {
        if (!key.startsWith(path + "/")) continue;
        const rest = key.slice(path.length + 1);
        const seg = rest.split("/")[0];
        if (rest.includes("/")) folders.add(`${path}/${seg}`);
        else outFiles.push(key);
      }
      return { files: outFiles, folders: [...folders] };
    },
    async read(path: string) {
      const v = files[path];
      if (v === undefined) throw new Error("ENOENT " + path);
      return v;
    },
    async exists(path: string) {
      return path in files;
    },
  };
}

const DIR = "cfg/plugins";
const MANI = (id: string) => JSON.stringify({ id });

test("discoverLegacyDataFiles：目录名任意，按 manifest id 归类", async () => {
  const fs = fakeFs({
    [`${DIR}/随便一个目录/manifest.json`]: MANI("vault-changelog"),
    [`${DIR}/随便一个目录/data.json`]: JSON.stringify({ a: 1 }),
    [`${DIR}/别的名字/manifest.json`]: MANI("obsidian-highlight-blocks"),
    [`${DIR}/别的名字/data.json`]: JSON.stringify({ b: 2 }),
    [`${DIR}/无关插件/manifest.json`]: MANI("some-other-plugin"),
    [`${DIR}/无关插件/data.json`]: JSON.stringify({ c: 3 }),
  });
  const { paths, missing } = await discoverLegacyDataFiles(fs, DIR);
  assert.equal(paths["01"], `${DIR}/随便一个目录/data.json`);
  assert.equal(paths["02"], `${DIR}/别的名字/data.json`);
  assert.equal(paths["03"], undefined);
  assert.deepEqual(missing, ["03"]); // 无关插件不认，03 没装
});

test("discoverLegacyDataFiles：有 manifest 无 data.json 也算缺失", async () => {
  const fs = fakeFs({
    [`${DIR}/x/manifest.json`]: MANI("heading-duplicate-detector"),
  });
  const { paths, missing } = await discoverLegacyDataFiles(fs, DIR);
  assert.equal(paths["03"], undefined);
  assert.ok(missing.includes("03"));
});

test("readLegacySnapshots：读到的进 snapshots，坏 JSON 进 missing", async () => {
  const fs = fakeFs({
    [`${DIR}/a/manifest.json`]: MANI("vault-changelog"),
    [`${DIR}/a/data.json`]: JSON.stringify({ hello: "world" }),
    [`${DIR}/b/manifest.json`]: MANI("obsidian-highlight-blocks"),
    [`${DIR}/b/data.json`]: "{ 不是合法 JSON",
    [`${DIR}/c/manifest.json`]: MANI("heading-duplicate-detector"),
    [`${DIR}/c/data.json`]: JSON.stringify({ x: 1 }),
  });
  const { snapshots, missing } = await readLegacySnapshots(fs, DIR);
  assert.deepEqual(snapshots["01"], { hello: "world" });
  assert.deepEqual(snapshots["03"], { x: 1 });
  assert.equal(snapshots["02"], undefined);
  assert.equal(missing.length, 1);
  assert.match(missing[0], /高亮块/);
});

test("importMigration：只补空缺、不覆盖已有值，写 _legacy 并落盘", async () => {
  const persisted: SettingsData[] = [];
  const store = new SettingsStore(undefined, [], async (d) => {
    persisted.push(structuredClone(d));
  });
  // 预置一项已改过的界面状态，验证不被覆盖
  await store.setState("changelog", "keepMe", "mine");

  const imported: SettingsData = {
    schemaVersion: 1,
    modules: { changelog: { keepMe: "theirs", fresh: 42 }, knowledge: { added: true } },
    state: { changelog: { keepMe: "theirs", stateFresh: 7 } },
    _legacy: { note: "留档", values: {}, legacyFiles: [] },
  } as unknown as SettingsData;

  const r = await store.importMigration(imported);
  // 空缺被补上
  assert.ok(r.imported.includes("modules.changelog.fresh"));
  assert.ok(r.imported.includes("modules.changelog.keepMe")); // modules 里没预置，属于空缺
  assert.ok(r.imported.includes("state.changelog.stateFresh"));
  // 已有值不覆盖
  assert.ok(r.skipped.includes("state.changelog.keepMe"));

  assert.equal(store.getState("changelog", "keepMe", ""), "mine"); // state 保留 "mine"
  assert.equal(store.getState("changelog", "stateFresh", 0), 7);
  assert.equal(store.module("changelog").keepMe, "theirs"); // modules 空缺被填
  assert.ok(persisted.length >= 1);
});

test("importMigration：再导一次全幂等（都已有值，不改结果）", async () => {
  const store = new SettingsStore(undefined, [], async () => {});
  const imported = {
    schemaVersion: 1,
    modules: { changelog: { a: 1 } },
  } as unknown as SettingsData;
  await store.importMigration(imported);
  const second = await store.importMigration({
    schemaVersion: 1,
    modules: { changelog: { a: 999 } },
  } as unknown as SettingsData);
  assert.deepEqual(second.imported, []);
  assert.deepEqual(second.skipped, ["modules.changelog.a"]);
  assert.equal(store.module("changelog").a, 1);
});
