// M0-3 设置框架单测：只测纯逻辑（校验 / 注册表 / store / 迁移），不碰 DOM 与 Obsidian。
// 运行：npm test（node --experimental-strip-types --test）

import { test } from "node:test";
import assert from "node:assert/strict";

import { validateSection, SettingsRegistry, setByPath, getByPath } from "../core/settings/registry.ts";
import { SettingsStore, emptySettings, normalize, sanitizeSettingValue } from "../core/settings/store.ts";
import type { SettingsSection, SettingItem } from "../core/settings/types.ts";

const toggle = (key: string, def = true): SettingItem => ({
  kind: "toggle",
  key,
  label: key,
  default: def,
});

function section(id: string, items: SettingItem[], order?: number): SettingsSection {
  return order === undefined ? { id, title: id, items } : { id, title: id, order, items };
}

test("validateSection：正常 section 无问题", () => {
  assert.deepEqual(validateSection(section("changelog", [toggle("home")])), []);
});

test("validateSection：同模块 key 重复报错", () => {
  const issues = validateSection(section("changelog", [toggle("home"), toggle("home")]));
  assert.ok(issues.some((i) => i.message.includes("重复")));
});

test("validateSection：dropdown 的 default 必须在选项里", () => {
  const issues = validateSection(
    section("outline", [
      {
        kind: "dropdown",
        key: "density",
        label: "密度",
        default: "loose",
        options: [
          { value: "tight", label: "紧凑" },
          { value: "normal", label: "常规" },
        ],
      },
    ]),
  );
  assert.ok(issues.some((i) => i.message.includes("不在选项里")));
});

test("validateSection：slider default 越界报错", () => {
  const issues = validateSection(
    section("outline", [
      { kind: "slider", key: "rows", label: "行数", default: 999, min: 1, max: 10, step: 1 },
    ]),
  );
  assert.ok(issues.some((i) => i.message.includes("超出范围")));
});

test("validateSection：颜色必须是十六进制", () => {
  const bad = validateSection(section("knowledge", [{ kind: "color", key: "ink", label: "墨色", default: "red" }]));
  assert.ok(bad.some((i) => i.message.includes("十六进制")));
  const good = validateSection(section("knowledge", [{ kind: "color", key: "ink", label: "墨色", default: "#6B8CA8" }]));
  assert.deepEqual(good, []);
});

test("validateSection：key 与 section id 不合规被拒", () => {
  const issues = validateSection(section("Bad Id", [toggle("has space")]));
  assert.ok(issues.some((i) => i.scope.startsWith("section:Bad Id")));
  assert.ok(issues.some((i) => i.message.includes("key 不合规")));
});

test("registry：重复 section id 直接抛错", () => {
  const reg = new SettingsRegistry();
  reg.register(section("changelog", [toggle("a")]));
  assert.throws(() => reg.register(section("changelog", [toggle("b")])), /id 重复/);
});

test("registry：坏 section 拒绝注册，且带上具体位置", () => {
  const reg = new SettingsRegistry();
  assert.throws(
    () => reg.register(section("outline", [{ kind: "color", key: "c", label: "c", default: "blue" }])),
    /outline\.c/,
  );
});

test("registry.list：order 升序，同 order 按 id 字典序", () => {
  const reg = new SettingsRegistry();
  reg.register(section("zeta", [toggle("a")], 50));
  reg.register(section("alpha", [toggle("a")], 50));
  reg.register(section("core", [toggle("a")], 1));
  assert.deepEqual(reg.list().map((s) => s.id), ["core", "alpha", "zeta"]);
});

test("registry.defaults：扁平化为 modules.<id>.<key>，跳过按钮", () => {
  const reg = new SettingsRegistry();
  reg.register(
    section("changelog", [
      toggle("home", true),
      { kind: "button", key: "reset", label: "重置", buttonText: "重置", action: () => undefined },
    ]),
  );
  assert.deepEqual(reg.defaults(), { "modules.changelog.home": true });
});

test("setByPath / getByPath：嵌套写入与读取", () => {
  const box: Record<string, unknown> = {};
  setByPath(box, "modules.outline.rows", 12);
  assert.equal(getByPath(box, "modules.outline.rows"), 12);
  assert.equal(getByPath(box, "modules.outline.missing"), undefined);
});

test("store：未落盘时回落到默认值", () => {
  const reg = new SettingsRegistry();
  reg.register(section("changelog", [toggle("home", false)]));
  const store = new SettingsStore(undefined, reg.list(), async () => undefined);
  assert.equal(store.get<boolean>("changelog", "home"), false);
});

test("store：set 会落盘并持久化", async () => {
  const reg = new SettingsRegistry();
  reg.register(section("changelog", [toggle("home", true)]));
  const writes: unknown[] = [];
  const store = new SettingsStore(emptySettings(), reg.list(), async (d) => {
    writes.push(structuredClone(d));
  });
  await store.set("changelog", "home", false);
  assert.equal(store.get<boolean>("changelog", "home"), false);
  assert.equal(writes.length, 1);
});

test("store：写未声明的键直接抛错（防手滑写垃圾）", async () => {
  const reg = new SettingsRegistry();
  reg.register(section("changelog", [toggle("home")]));
  const store = new SettingsStore(undefined, reg.list(), async () => undefined);
  await assert.rejects(() => store.set("changelog", "hme", true), /未声明/);
  assert.throws(() => store.get("changelog", "hme"), /未声明/);
});

test("store.module：整模块快照补全默认值", () => {
  const reg = new SettingsRegistry();
  reg.register(section("outline", [toggle("a", true), toggle("b", false)]));
  const store = new SettingsStore(normalize({ modules: { outline: { a: false } } }), reg.list(), async () => undefined);
  assert.deepEqual(store.module("outline"), { a: false, b: false });
});

test("importLegacy：搬值 + 留档 + 幂等", () => {
  const reg = new SettingsRegistry();
  reg.register(section("changelog", [toggle("home", true)]));
  const store = new SettingsStore(emptySettings(), reg.list(), async () => undefined);
  const legacy = { "01": { showHome: true, noise: 1 }, "02": { paper: "#fdfcf7" } };
  const maps = [
    { plugin: "01" as const, from: "showHome", to: "modules.changelog.home" },
    { plugin: "02" as const, from: "paper", to: "modules.knowledge.paper" },
  ];

  const first = store.importLegacy(legacy, maps);
  assert.deepEqual(first.imported, ["modules.changelog.home", "modules.knowledge.paper"]);
  assert.equal(store.get<boolean>("changelog", "home"), true);

  const second = store.importLegacy(legacy, maps);
  assert.equal(second.imported.length, 0);
  assert.equal(second.skipped.length, 2);

  const snap = store.snapshot();
  assert.deepEqual(snap._legacy, legacy);
});

test("importLegacy：旧插件没这个键时如实记为 missing", () => {
  const reg = new SettingsRegistry();
  reg.register(section("changelog", [toggle("home")]));
  const store = new SettingsStore(emptySettings(), reg.list(), async () => undefined);
  const res = store.importLegacy({ "01": {} }, [{ plugin: "01", from: "showHome", to: "modules.changelog.home" }]);
  assert.deepEqual(res.missing, ["01:showHome"]);
});

test("normalize：坏数据被丢弃且升到当前 schema 版本", () => {
  const dirty = { schemaVersion: 0, modules: { changelog: { a: 1 }, outline: [1, 2], knowledge: "x" } };
  const out = normalize(dirty);
  assert.equal(out.schemaVersion, 1);
  assert.deepEqual(out.modules, { changelog: { a: 1 } });
});

test("store.resetModule：只重置该模块声明过的键为默认值并落盘，其他模块不动", async () => {
  const reg = new SettingsRegistry();
  reg.register(section("changelog", [toggle("a", true), toggle("b", false)]));
  reg.register(section("outline", [toggle("c", true)]));
  const saved: Array<Record<string, Record<string, unknown>>> = [];
  const store = new SettingsStore(emptySettings(), reg.list(), async (d) => {
    saved.push(structuredClone(d.modules));
  });
  await store.set("changelog", "a", false);
  await store.set("changelog", "b", true);
  await store.set("outline", "c", false);
  const changed = await store.resetModule("changelog");
  assert.deepEqual(
    changed.map((c) => c.key).sort(),
    ["a", "b"],
  );
  assert.equal(store.get<boolean>("changelog", "a"), true);
  assert.equal(store.get<boolean>("changelog", "b"), false);
  assert.equal(store.get<boolean>("outline", "c"), false, "别的模块不许被一起重置");
  assert.equal(saved.length, 4, "两次 set + 一次 reset 各落盘一次");
});

test("normalize：完全非对象时返回空设置", () => {
  assert.deepEqual(normalize(null), emptySettings());
  assert.deepEqual(normalize("nope"), emptySettings());
});

test("store.resetModule：不改界面状态与 _legacy 留档", async () => {
  const reg = new SettingsRegistry();
  reg.register(section("changelog", [toggle("home", true)]));
  const legacy = { "01": { old: true } };
  const store = new SettingsStore(
    { schemaVersion: 1, modules: { changelog: { home: false } }, state: { changelog: { recent: "x" } }, _legacy: legacy },
    reg.list(),
    async () => undefined,
  );
  await store.resetModule("changelog");
  assert.equal(store.get<boolean>("changelog", "home"), true);
  assert.equal(store.getState("changelog", "recent", ""), "x");
  assert.deepEqual(store.snapshot()._legacy, legacy);
});

test("store.resetModule：只有真正偏离默认值的键才列入变更并落盘", async () => {
  const reg = new SettingsRegistry();
  reg.register(section("changelog", [toggle("a", true), toggle("b", true), toggle("c", true)]));
  let writes = 0;
  const store = new SettingsStore(emptySettings(), reg.list(), async () => {
    writes += 1;
  });
  await store.set("changelog", "b", false);
  assert.equal(writes, 1);
  const first = await store.resetModule("changelog");
  assert.deepEqual(first.map((c) => c.key), ["b"], "未改过的 a / c 不应被当成变更回调");
  assert.equal(writes, 2);
  const second = await store.resetModule("changelog");
  assert.deepEqual(second, []);
  assert.equal(writes, 2, "已是默认值时不应重复落盘");
});

test("store：坏类型 / 无法解析的值按声明回退默认，数字字符串归一，set 也按 schema 清洗", async () => {
  const reg = new SettingsRegistry();
  reg.register(
    section("outline", [
      toggle("flag", true),
      { kind: "number", key: "limit", label: "上限", default: 20, min: 5, max: 50, step: 5 },
      { kind: "dropdown", key: "mode", label: "模式", default: "a", options: [{ value: "a", label: "A" }, { value: "b", label: "B" }] },
      { kind: "multiselect", key: "picks", label: "多选", default: ["a"], options: [{ value: "a", label: "A" }, { value: "b", label: "B" }] },
    ]),
  );
  const dirty = {
    schemaVersion: 1,
    modules: { outline: { flag: "false", limit: 999, mode: "gone", picks: ["b", "b", "unknown", 3] } },
  };
  const store = new SettingsStore(dirty as never, reg.list(), async () => undefined);
  assert.equal(store.get<boolean>("outline", "flag"), true, "坏布尔值回退默认");
  assert.equal(store.get<number>("outline", "limit"), 999, "数值范围交给各模块投影兜底，store 不越权改语义");
  assert.equal(store.get<string>("outline", "mode"), "a", "不存在的选项回退默认");
  assert.deepEqual(store.get<string[]>("outline", "picks"), ["b"], "多选过滤未知项并去重");
  await store.set("outline", "limit", "not-number");
  assert.equal(store.get<number>("outline", "limit"), 20, "set 写入无法解析的值回退默认");
  await store.set("outline", "limit", "30");
  assert.equal(store.get<number>("outline", "limit"), 30, "合法数字字符串归一为 number");
  assert.equal(sanitizeSettingValue(toggle("x", false), true), true);
  assert.equal(sanitizeSettingValue(toggle("x", false), "true"), false);
});

test("store.modifiedKeys：只报偏离默认值的键，坏值清洗后等于默认不算已改", () => {
  const reg = new SettingsRegistry();
  reg.register(section("outline", [toggle("a", true), toggle("b", true), toggle("c", true)]));
  const store = new SettingsStore(
    { schemaVersion: 1, modules: { outline: { a: false, b: "not-bool", c: true } } },
    reg.list(),
    async () => undefined,
  );
  assert.deepEqual(store.modifiedKeys("outline"), ["a"], "a 被改成 false；b 坏值回退默认；c 等于默认");
});

test("store：并发 set 也按调用顺序串行落盘，最后一次写入不会被旧快照覆盖", async () => {
  const reg = new SettingsRegistry();
  reg.register(section("changelog", [toggle("a", true)]));
  const seen: boolean[] = [];
  let active = 0;
  let maxActive = 0;
  const store = new SettingsStore(emptySettings(), reg.list(), async (data) => {
    active += 1;
    maxActive = Math.max(maxActive, active);
    await new Promise((resolve) => setTimeout(resolve, data.modules.changelog?.a === true ? 30 : 5));
    seen.push(Boolean(data.modules.changelog?.a));
    active -= 1;
  });
  const first = store.set("changelog", "a", false);
  const second = store.set("changelog", "a", true);
  const third = store.set("changelog", "a", false);
  await Promise.all([first, second, third]);
  assert.equal(maxActive, 1, "落盘不应重叠执行");
  assert.deepEqual(seen, [false, true, false], "落盘顺序应与调用顺序一致");
});
