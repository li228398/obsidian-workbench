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
import {
  KNOWLEDGE_SETTINGS_SECTION,
  KNOWLEDGE_SETTING_PROJECTIONS,
} from "../modules/knowledge/settings-section.ts";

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

test("2026-12-27 · 02 设置区：补回常用项与主题管理入口，且投影键全部有声明", () => {
  assert.equal(KNOWLEDGE_SETTINGS_SECTION.id, "knowledge");
  assert.equal(KNOWLEDGE_SETTINGS_SECTION.order, MODULE_ORDER.knowledge);
  assert.ok(KNOWLEDGE_SETTINGS_SECTION.items.length >= 25, "旧版 02 设置页的常用项应已补回");
  const keys = new Set(KNOWLEDGE_SETTINGS_SECTION.items.map((it) => it.key));
  assert.ok(keys.has("theme-management"), "设置页必须提供主题与样式管理入口");
  const themeItem = KNOWLEDGE_SETTINGS_SECTION.items.find((it) => it.key === "theme-management");
  assert.equal(themeItem?.kind, "button");
  for (const [key, spec] of Object.entries(KNOWLEDGE_SETTING_PROJECTIONS)) {
    assert.ok(keys.has(key), `投影键 ${key} 必须在设置区中声明`);
    assert.ok(["boolean", "number", "string", "list"].includes(spec.kind));
  }
  // 其余非 button 项都必须是合法控件类型
  for (const item of KNOWLEDGE_SETTINGS_SECTION.items) {
    assert.ok(["toggle", "text", "textarea", "number", "slider", "dropdown", "multiselect", "color", "button"].includes(item.kind));
  }
});

test("M3-88 · 键与默认值：镜像默认关、离线包默认开", () => {
  const items = KNOWLEDGE_SETTINGS_SECTION.items as readonly {
    key: string;
    kind: string;
    default?: boolean;
    options?: readonly { value: string }[];
  }[];
  const byKey = new Map(items.map((i) => [i.key, i]));
  assert.equal(byKey.get("mirror-export")?.default, false, "镜像必须是 opt-in（legacy 同款）");
  assert.equal(
    byKey.get("snapshot-offline-auto-export")?.default,
    true,
    "离线包自动导出默认开（对齐 DEFAULT_SETTINGS.snapshotAutoExport: true）",
  );
  // 常用项默认值对齐 02 DEFAULT_SETTINGS
  assert.equal(byKey.get("stream-count")?.default, 10);
  assert.equal(byKey.get("daily-review-count")?.default, 3);
  assert.equal(byKey.get("show-relative-time")?.default, true);
  // 回收站清理下拉 value 是字符串，切回数字后落到 02 的 recycleCleanupDays（0 = 不清理）
  const cleanup = byKey.get("recycle-cleanup-days");
  assert.equal(cleanup?.default, "0");
  assert.ok(cleanup?.options?.some((o) => o.value === "0"));
});

test("v0.9.1 · 高亮块 App 镜像设置：精简正文默认开、延迟 10 分钟、两个动作按钮与投影表对齐", () => {
  const items = KNOWLEDGE_SETTINGS_SECTION.items as readonly {
    key: string;
    kind: string;
    label: string;
    group?: string;
    default?: unknown;
    min?: number;
    max?: number;
    action?: () => unknown;
  }[];
  const byKey = new Map(items.map((i) => [i.key, i]));
  const docs = byKey.get("snapshot-include-docs");
  assert.equal(docs?.kind, "toggle");
  assert.equal(docs?.default, true, "默认包含精简正文（对齐 DEFAULT_SETTINGS.snapshotIncludeDocs: true）");
  assert.equal(docs?.group, "高亮块 App");
  assert.equal(KNOWLEDGE_SETTING_PROJECTIONS["snapshot-include-docs"]?.field, "snapshotIncludeDocs");

  const idle = byKey.get("snapshot-idle-minutes");
  assert.equal(idle?.kind, "number");
  assert.equal(idle?.default, 10, "默认 10 分钟（对齐 DEFAULT_SETTINGS.snapshotIdleMinutes: 10）");
  assert.equal(idle?.min, 1);
  assert.equal(idle?.max, 120);
  assert.equal(idle?.group, "高亮块 App");
  assert.equal(KNOWLEDGE_SETTING_PROJECTIONS["snapshot-idle-minutes"]?.field, "snapshotIdleMinutes");

  const exportBtn = byKey.get("snapshot-export-now");
  assert.equal(exportBtn?.kind, "button");
  assert.equal(exportBtn?.group, "高亮块 App");
  assert.equal(typeof exportBtn?.action, "function");
  const checkBtn = byKey.get("snapshot-check-now");
  assert.equal(checkBtn?.kind, "button");
  assert.equal(typeof checkBtn?.action, "function");
  // 单测未注入触发器：调用动作必须是静默空操作，不抛、不碰磁盘
  assert.doesNotThrow(() => exportBtn?.action?.());
  assert.doesNotThrow(() => checkBtn?.action?.());

  // 旧 .hb-mirror 必须明确与 App 解耦：不再写「供手机端读取」
  const legacy = byKey.get("mirror-export");
  assert.equal(legacy?.default, false);
  assert.ok(legacy?.label.includes("旧版"));
  assert.ok(!/供手机端/.test(String((legacy as { desc?: string })?.desc || "")), "旧 .hb-mirror 不能再宣称给手机端/App 使用")
  assert.ok(/App 不读/.test(String((legacy as { desc?: string })?.desc || "")));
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
