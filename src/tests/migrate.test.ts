// M0-4 迁移器单测：只测纯逻辑（分类 / 拍平 / 计划 / 组装 / 校验），不碰磁盘。
// 运行：npm test

import { test } from "node:test";
import assert from "node:assert/strict";

import { classifyKey, expandLegacy } from "../core/migrate/classify.ts";
import { buildPlan, compose, verify, digestOf, PLUGIN_TO_MODULE } from "../core/migrate/plan.ts";

test("classifyKey：点名的界面状态进 state", () => {
  assert.equal(classifyKey("01", "cwCollapsed", [1, 2]).kind, "state");
  assert.equal(classifyKey("01", "lastOpenAt", "2026-12-11").kind, "state");
});

test("classifyKey：名字模式认得折叠/展开/历史/计数", () => {
  assert.equal(classifyKey("03", "floatingTocCollapsedByFile", {}).kind, "state");
  assert.equal(classifyKey("02", "whateverSeen", {}).kind, "state");
  assert.equal(classifyKey("01", "xxViewCounts", {}).kind, "state");
});

test("classifyKey：数组清单默认按设置，不因类型被打成状态", () => {
  const r = classifyKey("01", "ignoreFolders", [".obsidian"]);
  assert.equal(r.kind, "setting");
  assert.match(r.reason, /清单/);
});

test("classifyKey：大数据按数据处理，并说明体量", () => {
  const big = { blob: "x".repeat(30_000) };
  const r = classifyKey("01", "someUnnamedBlob", big);
  assert.equal(r.kind, "data");
  assert.match(r.reason, /\d{5}/);
});

test("classifyKey：名字带 records/logs 的一律当数据", () => {
  assert.equal(classifyKey("02", "highlight-blocks-scan-records", {}).kind, "data");
  assert.equal(classifyKey("02", "highlight-blocks-logs", "text").kind, "data");
});

test("expandLegacy：02 的设置包被展开成扁平子键，其余键原样", () => {
  const flat = expandLegacy("02", {
    "highlight-blocks-settings": { theme: "paper", showSidebar: true },
    healthCenter: { a: 1 },
  });
  assert.deepEqual(
    flat.map((f) => [f.path, f.key, f.forcedSetting]),
    [
      ["highlight-blocks-settings.theme", "theme", true],
      ["highlight-blocks-settings.showSidebar", "showSidebar", true],
      ["healthCenter", "healthCenter", false],
    ],
  );
});

test("expandLegacy：01 不展开同名对象（只有 02 有设置包）", () => {
  const flat = expandLegacy("01", { linter: { a: 1 } });
  assert.equal(flat.length, 1);
  assert.equal(flat[0]?.key, "linter");
});

test("buildPlan：三插件各自映射到模块，02 子键落在 knowledge 且不带前缀", () => {
  const plan = buildPlan({
    "01": { monthlyWordGoal: 10000 },
    "02": { "highlight-blocks-settings": { theme: "paper" } },
    "03": { minTitleLength: 5 },
  });
  const targets = plan.entries.map((e) => e.to);
  assert.ok(targets.includes("modules.changelog.monthly-word-goal"));
  assert.ok(targets.includes("modules.knowledge.theme"));
  assert.ok(targets.includes("modules.outline.min-title-length"));
  assert.equal(plan.counts.setting, 3);
});

test("buildPlan：counts 与 entries 对得上", () => {
  const plan = buildPlan({
    "01": { a: 1, cwCollapsed: [], crossDocBaselines: [] },
  });
  assert.equal(plan.entries.length, 3);
  assert.equal(plan.counts.setting, 1);
  assert.equal(plan.counts.state, 1);
  assert.equal(plan.counts.data, 1);
  assert.equal(plan.byPlugin["01"], 3);
});

test("compose：设置进 modules、状态进 state、数据不复制内容", () => {
  const snapshots = {
    "02": {
      "highlight-blocks-settings": { theme: "paper" },
      healthCenter: { big: "x".repeat(25_000) },
    },
  };
  const plan = buildPlan(snapshots);
  const { data, issues } = compose(snapshots, plan);
  assert.deepEqual(issues, []);
  assert.equal(data.modules.knowledge?.theme, "paper");
  const raw = data as unknown as Record<string, any>;
  assert.equal(raw.state, undefined, "02 没有界面状态键时不该凭空造 state");
  const legacy = data._legacy as any;
  assert.equal(legacy.values["02"]["highlight-blocks-settings.theme"], "paper");
  const note = legacy.legacyFiles.find((f: any) => f.plugin === "02");
  assert.deepEqual(
    note.dataKeys.map((d: any) => d.key),
    ["healthCenter"],
  );
  // 大块内容不得被复制进新设置文件
  assert.ok(!JSON.stringify(legacy.values).includes("xxxx"));
});

test("compose：目标键重复保留先到的，并报出来", () => {
  const snapshots = { "01": { dup: 1, other: 2 } };
  const plan = buildPlan(snapshots);
  const forged = {
    ...plan,
    entries: [
      { plugin: "01" as const, from: "dup", kind: "setting" as const, to: "modules.changelog.dup", reason: "" },
      { plugin: "01" as const, from: "other", kind: "setting" as const, to: "modules.changelog.dup", reason: "" },
    ],
  };
  const { data, issues } = compose(snapshots, forged);
  assert.equal(data.modules.changelog?.dup, 1);
  assert.ok(issues.some((i) => i.includes("重复")));
});

test("compose：文件级账目记下键数、体量、摘要", () => {
  const snapshots = { "03": { minTitleLength: 5, schemaVersion: 1 } };
  const { data } = compose(snapshots, buildPlan(snapshots));
  const note = (data._legacy as any).legacyFiles.find((f: any) => f.plugin === "03");
  assert.equal(note.keys, 2);
  assert.ok(note.chars > 0);
  assert.match(note.digest, /^[0-9a-f]{8}:\d+$/);
});

test("digestOf：同内容同摘要、内容变了摘要变", () => {
  assert.equal(digestOf({ a: 1 }), digestOf({ a: 1 }));
  assert.notEqual(digestOf({ a: 1 }), digestOf({ a: 2 }));
});

test("verify：模块 id 越界与 undefined 值会被抓出来", () => {
  const bad = {
    schemaVersion: 1,
    modules: { changelog: {}, ghost: { a: 1 }, outline: { x: undefined } },
  } as any;
  const issues = verify(bad);
  assert.ok(issues.some((i) => i.includes("ghost")));
  assert.ok(issues.some((i) => i.includes("undefined")));
});

test("verify：正常产物无问题", () => {
  assert.deepEqual(verify({ schemaVersion: 1, modules: { changelog: { a: true } } }), []);
});

test("PLUGIN_TO_MODULE：三个插件与三个模块一一对应，没有第四项", () => {
  assert.deepEqual(PLUGIN_TO_MODULE, { "01": "changelog", "02": "knowledge", "03": "outline" });
});

test("旧 02 六个大块数据键：即使很小也只记账不迁移，不伪造设置项", () => {
  const six = { index: { a: 1 }, "scan-records": { b: 2 }, data: { c: 3 }, "memory-eco": { d: 4 }, pasture: { e: 5 }, healthCenter: { f: 6 } };
  const snapshots = { "02": { ...six, "highlight-blocks-settings": { theme: "paper" } } };
  const plan = buildPlan(snapshots);
  const dataKeys = plan.entries.filter((e) => e.kind === "data").map((e) => e.from).sort();
  assert.deepEqual(dataKeys, Object.keys(six).sort());
  const { data } = compose(snapshots, plan);
  assert.deepEqual(data.modules.knowledge, { theme: "paper" });
  assert.equal(JSON.stringify(data.modules).includes("memory-eco"), false, "大块数据内容不得复制进新设置");
  assert.deepEqual(Object.keys((data._legacy as any).values["02"] || {}), ["highlight-blocks-settings.theme"]);
  const note = (data._legacy as any).legacyFiles.find((f: any) => f.plugin === "02");
  assert.equal(note.dataKeys.length, 6, "只留账目：记录六个数据键与体量");
});
