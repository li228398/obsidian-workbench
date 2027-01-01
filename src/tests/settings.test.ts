// M0-3 设置框架单测：只测纯逻辑（校验 / 注册表 / store / 迁移），不碰 DOM 与 Obsidian。
// 运行：npm test（node --experimental-strip-types --test）

import { test } from "node:test";
import assert from "node:assert/strict";

import { validateSection, SettingsRegistry, setByPath, getByPath } from "../core/settings/registry.ts";
import {
  SettingsStore,
  emptySettings,
  normalize,
  sanitizeSettingValue,
  validateSettingsBackup,
  SETTINGS_BACKUP_FORMAT,
  SETTINGS_BACKUP_VERSION,
} from "../core/settings/store.ts";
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

test("store.isModified / resetKey：只复位单项、落盘一次，已是默认返回 null", async () => {
  const reg = new SettingsRegistry();
  reg.register(
    section("outline", [
      toggle("a", true),
      toggle("b", false),
      { kind: "number", key: "limit", label: "上限", default: 20, min: 5, max: 50, step: 5 },
    ]),
  );
  let writes = 0;
  const store = new SettingsStore(emptySettings(), reg.list(), async () => {
    writes += 1;
  });
  await store.set("outline", "a", false);
  await store.set("outline", "b", true);
  await store.set("outline", "limit", 30);
  assert.equal(writes, 3);
  assert.equal(store.isModified("outline", "a"), true);
  assert.deepEqual(store.modifiedKeys("outline").sort(), ["a", "b", "limit"]);

  const first = await store.resetKey("outline", "a");
  assert.deepEqual(first, { key: "a", value: true });
  assert.equal(writes, 4, "单项复位只落盘一次");
  assert.equal(store.get<boolean>("outline", "a"), true);
  assert.equal(store.isModified("outline", "a"), false);
  assert.equal(store.get<boolean>("outline", "b"), true, "其他已改项不能被动");
  assert.equal(store.get<number>("outline", "limit"), 30);

  assert.equal(await store.resetKey("outline", "a"), null, "已是默认值时 no-op");
  assert.equal(writes, 4, "no-op 不写盘");
  await assert.rejects(() => store.resetKey("outline", "missing"), /未声明/);
  await assert.rejects(() => store.resetKey("outline", "a-button"), /未声明/);
});

test("store.exportBackup：导出全部声明项的有效值，不含界面状态与旧数据，且彼此隔离", async () => {
  const reg = new SettingsRegistry();
  reg.register(
    section("outline", [
      toggle("a", true),
      {
        kind: "multiselect",
        key: "picks",
        label: "多选",
        default: ["a"],
        options: [
          { value: "a", label: "A" },
          { value: "b", label: "B" },
        ],
      },
      { kind: "color", key: "ink", label: "墨色", default: "#112233" },
      { kind: "button", key: "act", label: "动作", buttonText: "执行", action: () => undefined },
    ]),
  );
  reg.register(section("core", [toggle("module-outline", true)]));
  const store = new SettingsStore(
    {
      schemaVersion: 1,
      modules: { outline: { a: false, picks: ["b", "bad", "b"], ink: "not-color" }, core: { "module-outline": false } },
      state: { outline: { recent: "x" } },
      _legacy: { "01": { old: 1 } },
    },
    reg.list(),
    async () => undefined,
  );
  const backup = store.exportBackup(new Date("2027-01-01T08:09:10.000Z"));
  assert.equal(backup.format, SETTINGS_BACKUP_FORMAT);
  assert.equal(backup.version, SETTINGS_BACKUP_VERSION);
  assert.equal(backup.exportedAt, "2027-01-01T08:09:10.000Z");
  assert.deepEqual(backup.modules, {
    outline: { a: false, picks: ["b"], ink: "#112233" },
    core: { "module-outline": false },
  });
  assert.equal("state" in backup, false);
  assert.equal("_legacy" in backup, false);
  assert.equal("modules" in backup.modules, false);
  assert.equal(Object.keys(backup.modules.outline ?? {}).includes("act"), false, "按钮不导出");

  // 改备份对象不能反向污染 store
  backup.modules.outline!.picks = ["a"];
  assert.deepEqual(store.get<string[]>("outline", "picks"), ["b"]);
  // 导出内容再过一遍校验壳应通过
  assert.doesNotThrow(() => validateSettingsBackup(backup));
});

test("validateSettingsBackup：拒绝坏壳、坏版本与坏 modules 桶", () => {
  assert.throws(() => validateSettingsBackup(null), /不是对象/);
  assert.throws(() => validateSettingsBackup([]), /不是对象/);
  assert.throws(() => validateSettingsBackup({ format: "other", version: 1, modules: {} }), /format/);
  assert.throws(() => validateSettingsBackup({ format: SETTINGS_BACKUP_FORMAT, version: 2, modules: {} }), /版本/);
  assert.throws(() => validateSettingsBackup({ format: SETTINGS_BACKUP_FORMAT, version: 1 }), /缺少 modules/);
  assert.throws(
    () => validateSettingsBackup({ format: SETTINGS_BACKUP_FORMAT, version: 1, modules: { outline: [] } }),
    /modules\.outline/,
  );
  assert.deepEqual(
    validateSettingsBackup({ format: SETTINGS_BACKUP_FORMAT, version: 1, modules: { outline: { a: true } } }),
    { outline: { a: true } },
  );
});

test("store.previewBackup / importBackup：整套覆盖恢复、清洗坏值、缺失项回默认、未知键忽略，写盘一次", async () => {
  const reg = new SettingsRegistry();
  reg.register(
    section("outline", [
      toggle("a", true),
      toggle("b", true),
      toggle("c", true),
      { kind: "number", key: "limit", label: "上限", default: 20, min: 5, max: 50, step: 5 },
    ]),
  );
  reg.register(section("core", [toggle("module-outline", true)]));
  let writes = 0;
  const initial = {
    schemaVersion: 1,
    modules: {
      outline: { a: false, c: false, limit: 30 },
      core: { "module-outline": false },
    },
    state: { outline: { recent: "keep" } },
    _legacy: { "01": { old: 1 } },
  };
  const store = new SettingsStore(initial, reg.list(), async () => {
    writes += 1;
  });
  const raw = {
    format: SETTINGS_BACKUP_FORMAT,
    version: SETTINGS_BACKUP_VERSION,
    exportedAt: "2027-01-01T00:00:00.000Z",
    modules: {
      outline: { a: "bad-bool", b: false, limit: "35", removedKey: 1 },
      core: { "module-outline": false },
      unknown: { x: 1 },
    },
  };
  const preview = store.previewBackup(raw);
  assert.equal(preview.total, 5);
  assert.equal(preview.ignored, 2, "outline.removedKey + unknown.x");
  assert.equal(preview.unchanged, 1, "core 开关 false 与导入值相同");
  assert.deepEqual(
    preview.changed.map((c) => `${c.moduleId}.${c.key}`).sort(),
    ["outline.a", "outline.b", "outline.c", "outline.limit"],
    "a 坏值清洗回默认 true；b 由未显式设置(默认 true)改为 false；c 缺失回默认 true；limit 30→35",
  );
  assert.equal(writes, 0, "预演不能写盘");
  assert.equal(store.get<boolean>("outline", "a"), false, "预演不能改内存");

  const applied = await store.importBackup(raw);
  assert.equal(writes, 1, "整套导入只落盘一次");
  assert.equal(applied.changed.length, 4);
  assert.equal(store.get<boolean>("outline", "a"), true);
  assert.equal(store.get<boolean>("outline", "b"), false);
  assert.equal(store.get<boolean>("outline", "c"), true, "备份里缺失的新版本项按默认恢复");
  assert.equal(store.get<number>("outline", "limit"), 35);
  assert.equal(store.get<boolean>("core", "module-outline"), false);
  assert.equal(store.getState("outline", "recent", ""), "keep", "界面状态不动");
  assert.deepEqual(store.snapshot()._legacy, { "01": { old: 1 } }, "_legacy 留档不动");
  assert.equal(store.previewBackup(raw).changed.length, 0, "再次导入应无变化");

  const second = await store.importBackup(raw);
  assert.equal(second.changed.length, 0);
  assert.equal(writes, 1, "无变化不重复写盘");
});

test("store.exportBackup → importBackup：备份往返能恢复用户配置", async () => {
  const reg = new SettingsRegistry();
  reg.register(
    section("outline", [
      toggle("home", true),
      { kind: "dropdown", key: "density", label: "密度", default: "normal", options: [{ value: "normal", label: "常规" }, { value: "tight", label: "紧凑" }] },
    ]),
  );
  const src = new SettingsStore(emptySettings(), reg.list(), async () => undefined);
  await src.set("outline", "home", false);
  await src.set("outline", "density", "tight");
  const backup = src.exportBackup();

  const dst = new SettingsStore(emptySettings(), reg.list(), async () => undefined);
  await dst.set("outline", "home", false);
  const res = await dst.importBackup(JSON.parse(JSON.stringify(backup)));
  assert.deepEqual(res.changed.map((c) => c.key), ["density"]);
  assert.equal(dst.get<boolean>("outline", "home"), false);
  assert.equal(dst.get<string>("outline", "density"), "tight");
  assert.deepEqual(dst.modifiedKeys("outline").sort(), ["density", "home"]);
  await assert.rejects(() => dst.importBackup({ format: "wrong" }), /format/);
});
