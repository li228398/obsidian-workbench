// 搬迁件的插件桥（M2-2）
//
// 搬迁件里偶尔要点两样旧插件的东西：`plugin.settings`（读写自己的偏好）与
// `plugin.jumpToHeading(path, line)`（跳到某篇的第几行）。旧插件里这两样随手可得，
// 新架构里模块拿不到 app、也不许自己读 data.json —— 所以在这里开一个**显式**的窄口子：
//
//   · 设置：搬迁件眼里的 `settings.authorSummarySort` 这类旧键，映射到
//     `modules.outline.<新键>`；写入走 SettingsStore（未声明的键会直接抛错，这是故意的）。
//   · 跳转：走核心给的 navigate.openAt，模块自己不碰 workspace/editor。
//
// 桥只允许出现在视图注册处，搬迁件本身不许 import 这里 —— 它只认构造器第二个参数。

import type { SettingItem } from "../../core/settings/types.ts";
import { PLUGIN_ID } from "../../core/identity.ts";

/** 旧键（03 settings.ts 里的字段名）→ 新键（modules.outline.<key>） */
export const LEGACY_SETTING_KEYS: Readonly<Record<string, string>> = {
  authorSummarySort: "author-summary-sort",
  authorSummaryOnlyCo: "author-summary-only-co",
  authorSummaryOnlyFav: "author-summary-only-fav",
  authorSummaryGroup: "author-summary-group",
};

/**
 * 头卡折叠态走**界面状态**桶，不走设置：它不算用户偏好，只是"上次收没收起来"。
 * 旧插件塞在 settings.headCollapsed 里；新世界放 `state.outline.head-collapsed`。
 */
export const HEAD_COLLAPSED_KEY = "head-collapsed";

export interface LegacyBridgeDeps {
  get<T>(key: string): T;
  set(key: string, value: unknown): Promise<void>;
  openAt(path: string, line?: number): Promise<void>;
  getState<T>(key: string, fallback: T): T;
  setState(key: string, value: unknown): Promise<void>;
}

export interface LegacyBridge {
  /** 搬迁件读写的那个"设置对象"，键名仍是旧的（含 headCollapsed） */
  readonly settings: Record<string, unknown>;
  /** 搬迁件问 plugin.manifest.id 时拿到的是新插件 id */
  readonly manifest: { readonly id: string };
  saveSettings(): Promise<void>;
  jumpToHeading(path: string, line: number): Promise<void>;
}

/**
 * 造一个桥。
 *
 * 写入是"先记账再落盘"：搬迁件常常连写四个字段才调一次 saveSettings，
 * 逐个落盘会连写四遍 data.json。这里把写入串成一条链，saveSettings 只是等这条链走完。
 */
export function createLegacyBridge(deps: LegacyBridgeDeps): LegacyBridge {
  let pending: Promise<void> = Promise.resolve();
  const settings: Record<string, unknown> = {};

  for (const [legacyKey, key] of Object.entries(LEGACY_SETTING_KEYS)) {
    Object.defineProperty(settings, legacyKey, {
      enumerable: true,
      configurable: false,
      get: () => deps.get(key),
      set: (value: unknown) => {
        pending = pending.then(() => deps.set(key, value)).catch(() => undefined);
      },
    });
  }

  // header-card 会整块读、整块写 settings.headCollapsed（{key: boolean} 映射）
  Object.defineProperty(settings, "headCollapsed", {
    enumerable: true,
    configurable: false,
    get: () => deps.getState<Record<string, boolean>>(HEAD_COLLAPSED_KEY, {}),
    set: (value: unknown) => {
      const next = value && typeof value === "object" ? (value as Record<string, boolean>) : {};
      pending = pending.then(() => deps.setState(HEAD_COLLAPSED_KEY, next)).catch(() => undefined);
    },
  });

  return {
    settings,
    manifest: { id: PLUGIN_ID },
    saveSettings: () => pending,
    jumpToHeading: (path, line) => deps.openAt(path, line),
  };
}

/** 大纲模块的设置区：只声明搬迁件真的会读写的键，键名与新口径一一对应 */
export function outlineSettingsItems(): SettingItem[] {
  return [
    {
      kind: "dropdown",
      key: LEGACY_SETTING_KEYS.authorSummarySort!,
      label: "作者汇总 · 排序",
      desc: "按作者名，还是按篇数。",
      group: "作者汇总",
      default: "name",
      options: [
        { value: "name", label: "按作者名" },
        { value: "count", label: "按篇数" },
      ],
    },
    {
      kind: "dropdown",
      key: LEGACY_SETTING_KEYS.authorSummaryGroup!,
      label: "作者汇总 · 分组",
      desc: "重开视图时恢复到这一维度。",
      group: "作者汇总",
      default: "author",
      options: [
        { value: "author", label: "按作者" },
        { value: "domain", label: "按领域" },
        { value: "date", label: "按时间" },
      ],
    },
    {
      kind: "toggle",
      key: LEGACY_SETTING_KEYS.authorSummaryOnlyCo!,
      label: "作者汇总 · 只看合著",
      group: "作者汇总",
      default: false,
    },
    {
      kind: "toggle",
      key: LEGACY_SETTING_KEYS.authorSummaryOnlyFav!,
      label: "作者汇总 · 只看收藏",
      group: "作者汇总",
      default: false,
    },
  ];
}
