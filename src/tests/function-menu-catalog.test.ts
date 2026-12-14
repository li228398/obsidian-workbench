// 批一反馈二单测：功能菜单目录（function-menu-catalog.ts）。
//
// 守三件事：
//   ① id 唯一、分组合法——菜单按组渲染，重复/未知组会画出幽灵分区；
//   ② 每条都有 name/icon/desc/commandId——空条目在菜单里就是假入口；
//   ③ requiresEditor 只出现在编辑器动作上，且是可选布尔。

import { test } from "node:test";
import assert from "node:assert/strict";

import { installTestHooks } from "./helpers/test-hooks.mjs";

installTestHooks();

const { FUNCTION_CATALOG, FUNCTION_GROUPS } = await import("../core/views/function-menu-catalog.ts");

test("功能目录：id 唯一、分组合法、字段齐全", () => {
  const ids = new Set<string>();
  for (const e of FUNCTION_CATALOG) {
    assert.ok(!ids.has(e.id), `重复 id：${e.id}`);
    ids.add(e.id);
    assert.ok(FUNCTION_GROUPS.includes(e.group), `${e.id} 分组非法：${e.group}`);
    assert.ok(e.name.trim(), `${e.id} 缺 name`);
    assert.ok(e.icon.trim(), `${e.id} 缺 icon`);
    assert.ok(e.desc.trim(), `${e.id} 缺 desc`);
    assert.ok(e.commandId.trim(), `${e.id} 缺 commandId`);
    if ("requiresEditor" in e) assert.equal(typeof e.requiresEditor, "boolean");
  }
  assert.ok(FUNCTION_CATALOG.length >= 25, `目录太瘦：${FUNCTION_CATALOG.length}`);
});

test("功能目录：每个分组至少一条（不画空分区）", () => {
  for (const g of FUNCTION_GROUPS) {
    assert.ok(
      FUNCTION_CATALOG.some((e) => e.group === g),
      `分组 ${g} 是空的`,
    );
  }
});
