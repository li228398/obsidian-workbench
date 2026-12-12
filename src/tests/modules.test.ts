// M1-1 单测：模块契约 / 宿主 / 事件总线 / 状态读写
// 只测纯逻辑，不 import obsidian。

import { test } from "node:test";
import assert from "node:assert/strict";

import { MODULE_IDS, MODULE_LABEL, MODULE_ORDER, isModuleId, type WorkbenchModule } from "../core/modules/contract.ts";
import { ModuleHost } from "../core/modules/host.ts";
import { EventBus, EVENT_TYPES } from "../core/events/bus.ts";
import { SettingsStore, normalize } from "../core/settings/store.ts";

function fakeModule(id: WorkbenchModule["id"], onload: () => void = () => {}): WorkbenchModule {
  return {
    id,
    label: MODULE_LABEL[id],
    order: MODULE_ORDER[id],
    onload,
    onunload: () => {},
  };
}

const reader = {
  get: <T,>(_moduleId: string, _key: string) => true as T,
  module: (_moduleId: string) => ({}),
  set: async (_moduleId: string, _key: string, _value: unknown) => {},
  getState: <T,>(_moduleId: string, _key: string, fallback: T) => fallback,
  setState: async (_moduleId: string, _key: string, _value: unknown) => {},
};

// HostOptions 现在还要视图表与数据源；单测里给最小替身
const stubViews = { register: () => {}, has: () => false, ids: () => [] };
const stubData = { wordIndex: {} as never };
const stubNavigate = { openAt: async () => {}, openView: async () => {} };
const hostOptions = (settings = reader) => ({ settings, views: stubViews, data: stubData, navigate: stubNavigate });

test("契约：三个模块 id 固定，没有第四个", () => {
  assert.deepEqual([...MODULE_IDS], ["changelog", "outline", "knowledge"]);
  assert.equal(isModuleId("changelog"), true);
  assert.equal(isModuleId("settings"), false);
});

test("契约：加载顺序 10/20/30，仓库先于大纲、大纲先于知识花园", () => {
  assert.ok(MODULE_ORDER.changelog < MODULE_ORDER.outline);
  assert.ok(MODULE_ORDER.outline < MODULE_ORDER.knowledge);
});

test("宿主：拒绝未知 id", () => {
  const host = new ModuleHost(hostOptions());
  assert.throws(() => host.register({ ...fakeModule("changelog"), id: "ghost" as never }), /未知模块 id/);
});

test("宿主：拒绝重复注册", () => {
  const host = new ModuleHost(hostOptions());
  host.register(fakeModule("changelog"));
  assert.throws(() => host.register(fakeModule("changelog")), /重复/);
});

test("宿主：order 与 label 必须与契约一致（顺序只在一处定义）", () => {
  const host = new ModuleHost(hostOptions());
  assert.throws(() => host.register({ ...fakeModule("outline"), order: 5 }), /order 应为 20/);
  assert.throws(() => host.register({ ...fakeModule("outline"), label: "大纲" }), /label 与契约不一致/);
});

test("宿主：按 order 串行加载，全成功才记录", async () => {
  const host = new ModuleHost(hostOptions());
  const seen: string[] = [];
  host.register(fakeModule("knowledge", () => void seen.push("knowledge")));
  host.register(fakeModule("changelog", () => void seen.push("changelog")));
  host.register(fakeModule("outline", () => void seen.push("outline")));
  const report = await host.load();
  assert.deepEqual(seen, ["changelog", "outline", "knowledge"]);
  assert.deepEqual(report.map((r) => r.id), ["changelog", "outline", "knowledge"]);
  assert.deepEqual(host.loadedIds(), ["changelog", "outline", "knowledge"]);
});

test("宿主：任一模加载失败 → 回滚已加载的，loadedIds 清空", async () => {
  const host = new ModuleHost(hostOptions());
  const unloaded: string[] = [];
  host.register(fakeModule("changelog", () => {}));
  host.register({
    ...fakeModule("outline", () => {
      throw new Error("炸了");
    }),
    onunload: () => void unloaded.push("outline"),
  });
  host.register({ ...fakeModule("knowledge"), onunload: () => void unloaded.push("knowledge") });
  await assert.rejects(() => host.load(), /模块 outline 加载失败/);
  assert.deepEqual(host.loadedIds(), []);
  assert.deepEqual(unloaded, ["outline"]);
});

test("宿主：sections 只收声明了 settingsSection 的模块", () => {
  const host = new ModuleHost(hostOptions());
  host.register(fakeModule("changelog"));
  host.register({
    ...fakeModule("outline"),
    settingsSection: () => ({ id: "outline", title: "大纲", items: [] }),
  });
  assert.deepEqual(host.sections().map((s) => s.id), ["outline"]);
});

test("宿主：模块上下文把 moduleId 绑好，模块拿不到别的模块的设置", async () => {
  const calls: string[] = [];
  const host = new ModuleHost({
    ...hostOptions(),
    settings: {
      get: <T,>(moduleId: string, key: string) => {
        calls.push(`${moduleId}.${key}`);
        return 42 as T;
      },
      module: (moduleId) => {
        calls.push(`module:${moduleId}`);
        return { a: 1 };
      },
      set: async (moduleId: string, key: string, value: unknown) => {
        calls.push(`set:${moduleId}.${key}=${String(value)}`);
      },
      getState: <T,>(_moduleId: string, _key: string, fallback: T) => fallback,
      setState: async (_moduleId: string, _key: string, _value: unknown) => {},
    },
  });
  let got: unknown;
  host.register({
    ...fakeModule("knowledge"),
    onload: (ctx) => {
      got = ctx.settings.get("heat");
      ctx.settings.module();
    },
  });
  await host.load();
  assert.equal(got, 42);
  assert.deepEqual(calls, ["knowledge.heat", "module:knowledge"]);
});

test("事件总线：订阅/派发/取消，取消后不再收到", () => {
  const bus = new EventBus();
  const got: string[] = [];
  const off = bus.on("file-changed", (e) => got.push(`${e.kind}:${e.path}`));
  bus.emit({ type: "file-changed", path: "a.md", kind: "create" });
  off();
  bus.emit({ type: "file-changed", path: "b.md", kind: "modify" });
  assert.deepEqual(got, ["create:a.md"]);
});

test("事件总线：只认三类事件，其它类型当场拒绝", () => {
  const bus = new EventBus();
  assert.deepEqual([...EVENT_TYPES], ["file-changed", "outline-changed", "highlight-changed"]);
  assert.throws(() => bus.on("settings-changed" as never, () => {}), /未声明的事件类型/);
});

test("事件总线：单个订阅者报错不影响其它订阅者", () => {
  const bus = new EventBus();
  const got: string[] = [];
  bus.on("highlight-changed", () => {
    throw new Error("坏订阅");
  });
  bus.on("highlight-changed", (e) => got.push(e.path));
  bus.emit({ type: "highlight-changed", path: "n.md", blockId: "b1" });
  assert.deepEqual(got, ["n.md"]);
});

test("事件总线：卸载后 clear，订阅数归零", () => {
  const bus = new EventBus();
  bus.on("outline-changed", () => {});
  assert.equal(bus.counts()["outline-changed"], 1);
  bus.clear();
  assert.equal(bus.counts()["outline-changed"], 0);
});

test("normalize：state 与 _legacy 都要保住，坏 state 丢弃", () => {
  const data = normalize({
    schemaVersion: 1,
    modules: { changelog: { a: 1 } },
    state: { changelog: { cwCollapsed: true }, bad: "不是对象" as never },
    _legacy: { note: "x" },
  });
  assert.deepEqual(data.state, { changelog: { cwCollapsed: true } });
  assert.ok(data._legacy);
});

test("状态读写：setState 落盘、getState 取回、缺省回落", async () => {
  let saved: unknown;
  const store = new SettingsStore(undefined, [], async (d) => {
    saved = d;
  });
  assert.equal(store.getState("changelog", "cwNavWidth", 323), 323);
  await store.setState("changelog", "cwNavWidth", 280);
  assert.equal(store.getState("changelog", "cwNavWidth", 323), 280);
  assert.deepEqual((saved as { state?: unknown }).state, { changelog: { cwNavWidth: 280 } });
});

test("设置与状态分离：state 不参与 store.get，也不给默认值", async () => {
  const store = new SettingsStore(
    { schemaVersion: 1, modules: {}, state: { outline: { floatingTocPinned: true } } },
    [],
    async () => {},
  );
  assert.throws(() => store.get("outline", "floatingTocPinned"), /未声明/);
  assert.equal(store.getState("outline", "floatingTocPinned", false), true);
});
