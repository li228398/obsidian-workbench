// M2-2 单测：搬迁桥
//
// 钉三件事：
//   1. 旧键名（authorSummarySort 等）读写都落到 modules.outline.<新键>，一个不漏；
//   2. 连写四个字段只落盘一次（saveSettings 等的是同一条链）；
//   3. 设置区的声明与映射表一致 —— 少声明一个键，视图一读写就会撞"未声明"的抛错。

import { test } from "node:test";
import assert from "node:assert/strict";

import { createLegacyBridge, LEGACY_SETTING_KEYS, outlineSettingsItems } from "../modules/outline/legacy-bridge.ts";
import { toCanonicalKey } from "../core/migrate/classify.ts";
import { validateSection } from "../core/settings/registry.ts";
import { PLUGIN_ID } from "../core/identity.ts";

function fakeDeps(initial: Record<string, unknown> = {}) {
  const bag = { ...initial };
  const writes: Array<{ key: string; value: unknown }> = [];
  const state: Record<string, unknown> = {};
  return {
    bag,
    writes,
    state,
    deps: {
      get: <T,>(key: string) => bag[key] as T,
      set: async (key: string, value: unknown) => {
        writes.push({ key, value });
        bag[key] = value;
      },
      getState: <T,>(key: string, fallback: T) => (key in state ? (state[key] as T) : fallback),
      setState: async (key: string, value: unknown) => {
        state[key] = value;
      },
      openAt: async () => {},
    },
  };
}

test("搬迁桥：旧键读到的是新键里的值", () => {
  const { deps } = fakeDeps({ [LEGACY_SETTING_KEYS.authorSummarySort!]: "count" });
  const bridge = createLegacyBridge(deps);
  assert.equal(bridge.settings.authorSummarySort, "count");
});

test("搬迁桥：写旧键会落到新键上，键名一个不差", async () => {
  const { deps, bag } = fakeDeps();
  const bridge = createLegacyBridge(deps);
  bridge.settings.authorSummarySort = "name";
  bridge.settings.authorSummaryOnlyCo = true;
  bridge.settings.authorSummaryOnlyFav = false;
  bridge.settings.authorSummaryGroup = "domain";
  await bridge.saveSettings();
  assert.deepEqual(bag, {
    "author-summary-sort": "name",
    "author-summary-only-co": true,
    "author-summary-only-fav": false,
    "author-summary-group": "domain",
  });
});

test("搬迁桥：一次 saveSettings 只等一条链，顺序保持写入顺序", async () => {
  const { deps, writes } = fakeDeps();
  const bridge = createLegacyBridge(deps);
  bridge.settings.authorSummaryGroup = "date";
  bridge.settings.authorSummaryGroup = "author";
  await bridge.saveSettings();
  assert.deepEqual(
    writes.map((w) => w.value),
    ["date", "author"],
  );
});

test("搬迁桥：跳转原样转给核心的 navigate", async () => {
  const seen: Array<[string, number | undefined]> = [];
  const bridge = createLegacyBridge({
    get: <T,>() => undefined as T,
    set: async () => {},
    getState: <T,>(_key: string, fallback: T) => fallback,
    setState: async () => {},
    openAt: async (path, line) => {
      seen.push([path, line]);
    },
  });
  await bridge.jumpToHeading("书/某篇.md", 42);
  assert.deepEqual(seen, [["书/某篇.md", 42]]);
});

test("搬迁桥：头卡折叠态走界面状态桶，不写进设置", async () => {
  const { deps, state, writes } = fakeDeps();
  const bridge = createLegacyBridge(deps);
  assert.deepEqual(bridge.settings.headCollapsed, {}, "初始应为空映射，不是 undefined");
  bridge.settings.headCollapsed = { meaninglessLink: true };
  await bridge.saveSettings();
  assert.deepEqual(state["head-collapsed"], { meaninglessLink: true });
  assert.deepEqual(writes, [], "折叠态不该落到设置桶");
});

test("搬迁桥：manifest.id 给的是新插件 id（备份目录据此分家）", () => {
  const { deps } = fakeDeps();
  assert.equal(createLegacyBridge(deps).manifest.id, PLUGIN_ID);
});

test("搬迁桥：短书籍的折叠组键走界面状态桶，且只留字符串", async () => {
  const { deps, state, writes } = fakeDeps();
  const bridge = createLegacyBridge(deps);
  assert.deepEqual(bridge.settings.bookEntryCollapsedGroups, [], "初始应为空数组");
  bridge.settings.bookEntryCollapsedGroups = ["书/A.md", 3, null, "书/B.md"];
  await bridge.saveSettings();
  assert.deepEqual(state["book-entry-collapsed-groups"], ["书/A.md", "书/B.md"]);
  assert.deepEqual(writes, []);
});

test("搬迁桥：注入的服务与只读 adapter 原样转手，没注入就没有", () => {
  const { deps } = fakeDeps();
  const bare = createLegacyBridge(deps);
  assert.equal("headingIndex" in bare, false, "没注入就不该有 key，别给假对象");
  assert.equal(bare.app, undefined);

  const headingIndex = { getAllHeadings: () => [] };
  const bookEntryIgnores = { has: () => false };
  const adapter = {
    exists: async () => true,
    read: async () => "{}",
  };
  const full = createLegacyBridge({ ...deps, services: { headingIndex, bookEntryIgnores }, adapter });
  assert.equal(full.headingIndex, headingIndex);
  assert.equal(full.bookEntryIgnores, bookEntryIgnores);
  assert.equal(full.app?.vault.adapter, adapter);
});

test("搬迁桥：收藏库与书库都原样转手（两个视图都直接把库当 this.store 用）", () => {
  const { deps } = fakeDeps();
  assert.equal("bookmarkStore" in createLegacyBridge(deps), false, "没注入就别给假对象");
  assert.equal("folderBookStore" in createLegacyBridge(deps), false, "没注入就别给假对象");

  const bookmarkStore = { onDidChange: () => () => {}, getRoot: () => ({ type: "group", children: [] }) };
  const folderBookStore = { onDidChange: () => () => {}, list: () => [] };
  const bridge = createLegacyBridge({ ...deps, services: { bookmarkStore, folderBookStore } });
  assert.equal(bridge.bookmarkStore, bookmarkStore);
  assert.equal(bridge.folderBookStore, folderBookStore);
});

test("搬迁桥：映射表的新键必须等于迁移器换算出来的键（否则迁移等于白搬）", () => {
  for (const [legacy, key] of Object.entries(LEGACY_SETTING_KEYS)) {
    assert.equal(
      toCanonicalKey(legacy),
      key,
      `旧键 ${legacy} 迁移后是 ${toCanonicalKey(legacy)}，桥读的却是 ${key} —— 用户的旧偏好在迁移后会静默退回默认值`,
    );
  }
  assert.equal(toCanonicalKey("headCollapsed"), "head-collapsed");
  assert.equal(toCanonicalKey("bookEntryCollapsedGroups"), "book-entry-collapsed-groups");
});

test("搬迁桥：设置区声明覆盖映射表的所有键", () => {  const declared = outlineSettingsItems().map((item) => item.key);
  for (const key of Object.values(LEGACY_SETTING_KEYS)) {
    assert.ok(declared.includes(key), `设置区没声明 ${key}，搬迁件一写就会抛错`);
  }
  assert.equal(declared.length, Object.keys(LEGACY_SETTING_KEYS).length);
});

test("搬迁桥：设置区能过注册表校验（默认值、选项、键名都要合法）", () => {
  const issues = validateSection({
    id: "outline",
    title: "大纲与质量",
    items: outlineSettingsItems(),
  });
  assert.deepEqual(issues, []);
});
