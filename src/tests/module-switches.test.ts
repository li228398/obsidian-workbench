// P2 单测：模块开关（core/modules/switches.ts）
//
// 守三条性质，都是"开关一旦误判，用户会以为插件坏了"的地方：
//   ① 只认字面 false —— 坏值、字符串 "false"、0 都按开（宁可多开，不可误关）；
//   ② core 设置区是合法 SettingsSection（3 项 toggle、默认 true、键与 contract 的模块 id 对齐）；
//   ③ 关掉一个模块不改动别的模块的落盘数据（store 整份写回，旧 bag 一个都不丢）。

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  CORE_SECTION_ID,
  MODULE_SWITCH_KEY,
  allModulesEnabled,
  coreSettingsSection,
  disabledModules,
  readModuleSwitches,
} from "../core/modules/switches.ts";
import { MODULE_IDS } from "../core/modules/contract.ts";
import { SettingsStore } from "../core/settings/store.ts";
import type { SettingsData } from "../core/settings/store.ts";

test("缺省与坏值一律按开；只有字面 false 才关", () => {
  assert.deepEqual(readModuleSwitches(undefined), allModulesEnabled());
  assert.deepEqual(readModuleSwitches(null), allModulesEnabled());
  assert.deepEqual(readModuleSwitches({}), allModulesEnabled());
  assert.deepEqual(readModuleSwitches({ modules: {} }), allModulesEnabled());
  assert.deepEqual(readModuleSwitches({ modules: { core: "不是对象" } }), allModulesEnabled());
  // 这些"看起来像关"的值都不算关
  assert.deepEqual(
    readModuleSwitches({ modules: { core: { "module-outline": "false", "module-knowledge": 0 } } }),
    allModulesEnabled(),
  );

  assert.deepEqual(
    readModuleSwitches({
      modules: { core: { "module-changelog": false, "module-outline": true, "module-knowledge": false } },
    }),
    { changelog: false, outline: true, knowledge: false },
  );
});

test("disabledModules 按 contract 顺序列出关掉的模块", () => {
  assert.deepEqual(disabledModules(allModulesEnabled()), []);
  assert.deepEqual(
    disabledModules({ changelog: false, outline: true, knowledge: false }),
    ["changelog", "knowledge"],
  );
});

test("core 设置区：id/order 固定，三项 toggle 默认全开，键与模块 id 对齐", () => {
  const section = coreSettingsSection();
  assert.equal(section.id, CORE_SECTION_ID);
  assert.equal(section.order, 0);
  assert.equal(section.items.length, MODULE_IDS.length);

  const keys = section.items.map((item) => item.key);
  assert.deepEqual(keys, MODULE_IDS.map((id) => MODULE_SWITCH_KEY[id]));

  for (const item of section.items) {
    assert.equal(item.kind, "toggle");
    assert.equal(item.kind === "toggle" ? item.default : undefined, true);
    assert.ok(item.label.trim().length > 0);
    assert.ok((item.desc ?? "").trim().length > 0);
  }
});

test("开关能落盘并被读回；写 core 不改动别的模块的旧数据", async () => {
  const initial: SettingsData = {
    schemaVersion: 1,
    modules: { changelog: { "numbering-max-segment": 99 }, knowledge: { "mirror-enabled": true } },
  };
  const store = new SettingsStore(initial, [coreSettingsSection()], async () => {});

  assert.equal(store.get<boolean>("core", MODULE_SWITCH_KEY.outline), true);
  await store.set("core", MODULE_SWITCH_KEY.outline, false);
  assert.equal(store.get<boolean>("core", MODULE_SWITCH_KEY.outline), false);

  const snap = store.snapshot();
  assert.deepEqual(snap.modules.changelog, { "numbering-max-segment": 99 });
  assert.deepEqual(snap.modules.knowledge, { "mirror-enabled": true });

  // 未声明的键仍然当场抛（开关不能变成"随便存"的后门）
  await assert.rejects(() => store.set("core", "module-unknown", false));
});
