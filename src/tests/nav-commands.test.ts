import { test } from "node:test";
import assert from "node:assert/strict";
import { buildNavCommandSpecs } from "../core/views/nav-commands.ts";
import { NAV } from "../core/views/nav.ts";

test("导航命令规格：每个已注册导航视图一条、id 唯一、名称带视图名与归属", () => {
  const all = buildNavCommandSpecs(NAV, () => true);
  const navCount = NAV.reduce((n, m) => n + m.groups.reduce((k, g) => k + g.views.length, 0), 0);
  assert.equal(all.length, navCount);
  assert.equal(new Set(all.map((s) => s.id)).size, all.length);
  assert.ok(all.every((s) => s.id.startsWith("workbench-goto-") && s.name.startsWith("打开工作台视图：")));
  const chronicle = all.find((s) => s.viewId === "workbench-changelog-chronicle");
  assert.ok(chronicle && chronicle.name.includes("编年史"));
});

test("导航命令规格：未注册视图跳过（模块关闭时不留死命令）", () => {
  const all = buildNavCommandSpecs(NAV, (id) => id !== "workbench-changelog-chronicle");
  assert.equal(all.some((s) => s.viewId === "workbench-changelog-chronicle"), false);
  assert.equal(all.length, buildNavCommandSpecs(NAV, () => true).length - 1);
});