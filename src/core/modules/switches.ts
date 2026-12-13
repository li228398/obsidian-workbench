// 模块开关（P2）
// 装配根在造模块之前读一次：决定"建不建这个模块"——不建就等于它的视图、命令、缓存加载都不发生。
// 落盘位置固定 `modules.core.module-<id>`；只认字面 `false`，缺省与坏值一律按开（宁可多开，不可误关）。
// 为什么在 main 里读盘判定、而不是等 SettingsStore：模块的 settingsSection 来自模块对象本身，
// store 要等全部模块注册完才建得起来 —— 用 store 判定会绕成鸡生蛋（见 docs/114）。

import type { SettingsSection } from "../settings/types.ts";
import { MODULE_IDS, MODULE_LABEL, type ModuleId } from "./contract.ts";

/** core 设置区的 id（与模块平级，但不参与 host.load） */
export const CORE_SECTION_ID = "core";

export const MODULE_SWITCH_KEY: Readonly<Record<ModuleId, string>> = {
  changelog: "module-changelog",
  outline: "module-outline",
  knowledge: "module-knowledge",
};

export type ModuleSwitches = Record<ModuleId, boolean>;

export function allModulesEnabled(): ModuleSwitches {
  return { changelog: true, outline: true, knowledge: true };
}

/** 从已读盘的 data.json 里取开关；只在 `modules.core.<key> === false` 时关闭 */
export function readModuleSwitches(raw: unknown): ModuleSwitches {
  const out = allModulesEnabled();
  if (!raw || typeof raw !== "object") return out;
  const modules = (raw as { modules?: unknown }).modules;
  if (!modules || typeof modules !== "object") return out;
  const core = (modules as Record<string, unknown>)[CORE_SECTION_ID];
  if (!core || typeof core !== "object") return out;
  for (const id of MODULE_IDS) {
    if ((core as Record<string, unknown>)[MODULE_SWITCH_KEY[id]] === false) out[id] = false;
  }
  return out;
}

export function disabledModules(switches: ModuleSwitches): ModuleId[] {
  return MODULE_IDS.filter((id) => !switches[id]);
}

/**
 * 开关文案：说清"关掉会发生什么、什么不会丢"。
 * 不写"是否启用"这种废话，也不承诺热生效（改完要重载插件，设置页会提示）。
 */
const SWITCH_DESC: Readonly<Record<ModuleId, string>> = {
  changelog: "文件变动、首页、卡片工作台等 01 侧视图。关掉后首页不再出它的区块。",
  outline: "大纲、字数、链接体检等 03 侧视图。收藏库仍留在磁盘，重开即回。",
  knowledge: "高亮块、闪念、星图等 02 侧视图。高亮数据与评分都保留，不再读写。",
};

export function coreSettingsSection(): SettingsSection {
  return {
    id: CORE_SECTION_ID,
    title: "工作台",
    desc: "三个模块默认全开。关掉一个后需重载插件：它的视图、命令与缓存加载都不再发生；设置、缓存与用户数据一个都不删。",
    order: 0,
    items: MODULE_IDS.map((id) => ({
      key: MODULE_SWITCH_KEY[id],
      label: MODULE_LABEL[id],
      desc: SWITCH_DESC[id],
      group: "模块启用",
      kind: "toggle" as const,
      default: true,
    })),
  };
}
