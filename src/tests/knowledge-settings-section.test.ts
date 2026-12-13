// M3-88 单测：02（知识花园）第一个设置区 + 设置变更回投通道。
//
// 守两件事：
//   ① 两个开关的**键名/默认值**必须与写入侧读的字段一致 —— 镜像默认关（legacy 也是 opt-in），
//      离线包默认开（`DEFAULT_SETTINGS.snapshotAutoExport: true`）；
//   ② `core/settings` 只管落盘，「打开开关要立刻写一次镜像」这种副作用必须能回到模块里，
//      所以宿主要有 `notifySettingsChanged`，且模块抛错不许把设置页带崩。

import { test } from "node:test";
import assert from "node:assert/strict";

import { MODULE_LABEL, MODULE_ORDER, type WorkbenchModule } from "../core/modules/contract.ts";
import { ModuleHost } from "../core/modules/host.ts";
import { SettingsStore } from "../core/settings/store.ts";
import { KNOWLEDGE_SETTINGS_SECTION } from "../modules/knowledge/settings-section.ts";

const reader = {
  get: <T,>(_moduleId: string, _key: string) => true as T,
  module: (_moduleId: string) => ({}),
  set: async (_moduleId: string, _key: string, _value: unknown) => {},
  getState: <T,>(_moduleId: string, _key: string, fallback: T) => fallback,
  setState: async (_moduleId: string, _key: string, _value: unknown) => {},
};
const stubViews = { register: () => {}, has: () => false, ids: () => [] };
const hostOptions = (log?: (m: string) => void) => ({
  settings: reader,
  views: stubViews,
  data: { wordIndex: {} as never },
  navigate: { openAt: async () => {}, openView: async () => {} },
  log,
});

test("M3-88 · 02 设置区：id/order 与契约一致，两项都是 toggle", () => {
  assert.equal(KNOWLEDGE_SETTINGS_SECTION.id, "knowledge");
  assert.equal(KNOWLEDGE_SETTINGS_SECTION.order, MODULE_ORDER.knowledge);
  assert.equal(KNOWLEDGE_SETTINGS_SECTION.items.length, 2);
  for (const item of KNOWLEDGE_SETTINGS_SECTION.items) {
    assert.equal(item.kind, "toggle", `${item.key} 应当是 toggle`);
  }
});

test("M3-88 · 键与默认值：镜像默认关、离线包默认开", () => {
  const items = KNOWLEDGE_SETTINGS_SECTION.items as readonly {
    key: string;
    kind: string;
    default?: boolean;
  }[];
  const byKey = new Map(items.map((i) => [i.key, i]));
  assert.equal(byKey.get("mirror-export")?.default, false, "镜像必须是 opt-in（legacy 同款）");
  assert.equal(
    byKey.get("snapshot-offline-auto-export")?.default,
    true,
    "离线包自动导出默认开（对齐 DEFAULT_SETTINGS.snapshotAutoExport: true）",
  );
});

test("M3-88 · 这两个键能被设置框架落盘与读回（不需要写迁移）", async () => {
  let persisted: unknown = null;
  const store = new SettingsStore(undefined, [KNOWLEDGE_SETTINGS_SECTION], async (data) => {
    persisted = data;
  });
  // 未落盘先读默认
  assert.equal(store.get<boolean>("knowledge", "mirror-export"), false);
  assert.equal(store.get<boolean>("knowledge", "snapshot-offline-auto-export"), true);

  await store.set("knowledge", "mirror-export", true);
  assert.equal(store.get<boolean>("knowledge", "mirror-export"), true);
  assert.ok(persisted, "set 必须触发落盘回调");
  const modules = (persisted as { modules: Record<string, Record<string, unknown>> }).modules;
  assert.equal(modules.knowledge["mirror-export"], true, "落盘键固定为 modules.<moduleId>.<key>");
});

test("M3-88 · 设置变更能回到模块，且模块抛错不影响设置页", async () => {
  const seen: Array<[string, unknown]> = [];
  const logs: string[] = [];
  const mod: WorkbenchModule = {
    id: "knowledge",
    label: MODULE_LABEL.knowledge,
    order: MODULE_ORDER.knowledge,
    onSettingsChanged: (key, value) => {
      if (key === "boom") throw new Error("镜像写盘失败");
      seen.push([key, value]);
    },
    onload: () => {},
    onunload: () => {},
  };
  const host = new ModuleHost(hostOptions((m) => logs.push(m)));
  host.register(mod);

  await host.notifySettingsChanged("knowledge", "mirror-export", true);
  assert.deepEqual(seen, [["mirror-export", true]]);

  // 抛错要被宿主吞掉并记日志（设置已落盘，页面不该崩）
  await host.notifySettingsChanged("knowledge", "boom", 1);
  assert.equal(JSON.stringify(seen).includes("boom"), false);
  assert.ok(logs.some((l) => l.includes("boom") && l.includes("落地动作失败")), "失败必须记日志");

  // 没有回调的模块：静默返回，不抛
  await host.notifySettingsChanged("outline", "any", 1);
});
