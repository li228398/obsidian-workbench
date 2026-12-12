// 迁移计划与数据组装（M0-4）
// plan：把三份旧 data.json 变成一张"哪条去哪"的清单（纯函数，可单测、可评审）；
// compose：按清单拼出新的 SettingsData（不改旧文件、不碰磁盘）。

import type { SettingsData } from "../settings/store.ts";
import { SETTINGS_SCHEMA_VERSION } from "../settings/store.ts";
import { setByPath } from "../settings/registry.ts";
import {
  classifyKey,
  expandLegacy,
  toCanonicalKey,
  type KeyKind,
  type LegacyPlugin,
  type PlanEntry,
} from "./classify.ts";

/** 插件 → 模块 id。01 仓库变动 / 02 知识花园 / 03 大纲与质量 */
export const PLUGIN_TO_MODULE: Readonly<Record<LegacyPlugin, string>> = {
  "01": "changelog",
  "02": "knowledge",
  "03": "outline",
};

export const PLUGIN_LABEL: Readonly<Record<LegacyPlugin, string>> = {
  "01": "更好的仓库",
  "02": "高亮块",
  "03": "超级大纲",
};

export interface MigrationPlan {
  readonly entries: readonly PlanEntry[];
  readonly counts: Readonly<Record<KeyKind, number>>;
  readonly byPlugin: Readonly<Record<LegacyPlugin, number>>;
}

export function buildPlan(snapshots: Readonly<Partial<Record<LegacyPlugin, Record<string, unknown>>>>): MigrationPlan {
  const entries: PlanEntry[] = [];
  const counts: Record<KeyKind, number> = { setting: 0, state: 0, data: 0 };
  const byPlugin: Record<LegacyPlugin, number> = { "01": 0, "02": 0, "03": 0 };

  for (const plugin of ["01", "02", "03"] as const) {
    const data = snapshots[plugin];
    if (!data) continue;
    const moduleId = PLUGIN_TO_MODULE[plugin];
    for (const flat of expandLegacy(plugin, data)) {
      const { kind, reason } = flat.forcedSetting
        ? { kind: "setting" as const, reason: "02 设置包内子项" }
        : classifyKey(plugin, flat.key, flat.value);
      counts[kind] += 1;
      byPlugin[plugin] += 1;
      const key = flat.path;
      // 目标键统一换算成 kebab：旧键是 camelCase，新声明是 kebab，照抄旧名等于写进没人认的键
      const targetKey = toCanonicalKey(flat.key);
      if (kind === "setting") {
        entries.push({ plugin, from: key, kind, to: `modules.${moduleId}.${targetKey}`, reason });
      } else if (kind === "state") {
        entries.push({ plugin, from: key, kind, to: `state.${moduleId}.${targetKey}`, reason });
      } else {
        entries.push({ plugin, from: key, kind, reason });
      }
    }
  }
  return { entries, counts, byPlugin };
}

export interface ComposeResult {
  readonly data: SettingsData;
  /** 搬到一半发现的问题（目标键重复、值为 undefined 等） */
  readonly issues: readonly string[];
}

/** 旧文件里不搬的大块数据：只留账目（键名+体量+摘要），不把内容复制进来 */
export interface LegacyFileNote {
  readonly plugin: LegacyPlugin;
  readonly label: string;
  readonly keys: number;
  readonly chars: number;
  readonly digest: string;
  readonly dataKeys: ReadonlyArray<{ key: string; chars: number }>;
}

/** 按计划拼新数据。设置进 modules、界面状态进 state、大块数据只记账不复制。 */
export function compose(
  snapshots: Readonly<Partial<Record<LegacyPlugin, Record<string, unknown>>>>,
  plan: MigrationPlan,
): ComposeResult {
  const data: SettingsData = { schemaVersion: SETTINGS_SCHEMA_VERSION, modules: {} };
  const issues: string[] = [];
  const seen = new Set<string>();
  const legacyValues: Record<string, Record<string, unknown>> = {};

  for (const entry of plan.entries) {
    if (!entry.to) continue;
    if (seen.has(entry.to)) {
      issues.push(`目标键重复，保留先到的一条：${entry.to}（丢弃 ${entry.plugin}:${entry.from}）`);
      continue;
    }
    seen.add(entry.to);
    const value = getFrom(entry);
    if (value === undefined) {
      issues.push(`取不到值：${entry.plugin}:${entry.from}`);
      continue;
    }
    setByPath(data as unknown as Record<string, unknown>, entry.to, value);
    // 旧值只留"搬过的那些"，体积可控、可对账；大块数据不进这里
    (legacyValues[entry.plugin] ??= {})[entry.from] = value;
  }

  const notes: LegacyFileNote[] = [];
  for (const [plugin, bag] of Object.entries(snapshots) as Array<[LegacyPlugin, Record<string, unknown>]>) {
    const dataKeys = plan.entries
      .filter((e) => e.plugin === plugin && e.kind === "data")
      .map((e) => ({ key: e.from, chars: safeChars(getFrom(e)) }));
    notes.push({
      plugin,
      label: PLUGIN_LABEL[plugin],
      keys: Object.keys(bag).length,
      chars: safeChars(bag),
      digest: digestOf(bag),
      dataKeys,
    });
  }

  data._legacy = {
    note: "只存搬过的旧值（设置与界面状态）；大块用户数据仍在旧插件 data.json 里，见 legacyFiles。",
    values: legacyValues,
    legacyFiles: notes,
  };
  return { data, issues };

  function getFrom(entry: PlanEntry): unknown {
    const bag = snapshots[entry.plugin];
    if (!bag) return undefined;
    const parts = entry.from.split(".");
    let cur: unknown = bag;
    for (const p of parts) {
      if (cur === null || typeof cur !== "object") return undefined;
      cur = (cur as Record<string, unknown>)[p];
    }
    return cur;
  }
}

function safeChars(value: unknown): number {
  try {
    return JSON.stringify(value)?.length ?? 0;
  } catch {
    return 0;
  }
}

/** FNV-1a 32 位，够用来判"旧文件有没有变过"，不必是密码学哈希 */
export function digestOf(value: unknown): string {
  const text = safeChars(value) ? JSON.stringify(value) : "";
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0") + ":" + text.length;
}

/** 校验拼出来的数据：模块 id 合法、设置值类型没跑偏、state 不混进 modules */
export function verify(data: SettingsData): string[] {
  const issues: string[] = [];
  const allowed = new Set(["changelog", "outline", "knowledge"]);
  for (const id of Object.keys(data.modules)) {
    if (!allowed.has(id)) issues.push(`未知模块 id：${id}`);
  }
  for (const [id, bag] of Object.entries(data.modules)) {
    if (!bag || typeof bag !== "object") {
      issues.push(`模块 ${id} 的值不是对象`);
      continue;
    }
    for (const [k, v] of Object.entries(bag)) {
      if (v === undefined) issues.push(`模块 ${id} 的 ${k} 是 undefined`);
      if (typeof v === "function") issues.push(`模块 ${id} 的 ${k} 是函数`);
    }
  }
  const stateBag = data.state;
  if (stateBag) {
    for (const id of Object.keys(stateBag)) {
      if (!allowed.has(id)) issues.push(`state 里出现未知模块：${id}`);
    }
  }
  return issues;
}
