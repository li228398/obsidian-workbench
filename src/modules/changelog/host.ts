// 01 搬迁件的"假插件"（M3-2 起）：形状对齐旧 `VaultChangelog`，成员全来自新内核。
//
// 为什么要这一层：01 的视图签名是 `constructor(leaf, plugin: VaultChangelog)`，正文写
// `this.plugin.settings.xxx` / `this.plugin.saveSettings()` / `this.plugin.app…`。
// "只换壳子"不许改它们，所以给一个**长得像旧插件**的对象：`app` 走装配根的白名单门面，
// 其余字段一律映射到内核的桶里。
//
// 落桶口径（重要）：
//   · 折叠态这类界面状态 → `state.changelog.*`（不进设置注册表，不给默认值）
//   · 频道目录 / 静音表 / 访问计数 → 暂落 `state.changelog.*`。
//     它们其实是"数据"（频道列表、计数），01 当年塞在 settings 里是因为只有一个插件。
//     新内核的设置控件只有 8 种（toggle/text/number/slider/dropdown/color/button），装不下结构化对象，
//     硬塞要么给框架加类型、要么把对象序列化成字符串 —— 两件都该单独立项，先落状态桶保功能，记缺口。

import type { ModuleContext } from "../../core/modules/contract.ts";
import type { ChangelogAppPort } from "./public.ts";

/** 01 视图读写的字段 → 状态桶键（加字段就在这张表上加一行，别在视图里各写各的） */
const STATE_FIELDS: Record<string, { key: string; fallback: unknown }> = {
  headCollapsed: { key: "changelog.head-collapsed", fallback: {} },
  channels: { key: "changelog.channels", fallback: [] },
  channelPrefs: { key: "changelog.channel-prefs", fallback: {} },
  channelMuted: { key: "changelog.channel-muted", fallback: {} },
  channelViewCounts: { key: "changelog.channel-view-counts", fallback: {} },
  channelPeekCounts: { key: "changelog.channel-peek-counts", fallback: {} },
  channelLastId: { key: "changelog.channel-last-id", fallback: "" },
  kmTagRoots: { key: "changelog.km-tag-roots", fallback: ["关键词"] },
};

/** 搬迁件眼里的"插件"：`app` 是门面，其余字段都在 `settings` 上，写回走 `saveSettings` */
export interface LegacyChangelogHost {
  readonly app: ChangelogAppPort;
  settings: Record<string, unknown> & {
    completion?: { blockRefRender?: boolean };
  };
  saveSettings(): void;
  [key: string]: unknown;
}

export function createLegacyChangelogHost(ctx: ModuleContext, app: ChangelogAppPort): LegacyChangelogHost {
  const settings: LegacyChangelogHost["settings"] = {
    // 旧设置项：块引用内联渲染，默认开（与 01 的默认一致）
    completion: { blockRefRender: true },
  };
  for (const [field, { key, fallback }] of Object.entries(STATE_FIELDS)) {
    settings[field] = ctx.settings.state.get(key, fallback);
  }

  return {
    app,
    settings,
    /**
     * 一次性把整张表写回状态桶。
     * 旧代码的写法是"换对象再 save"（`settings.channelViewCounts = counts`），
     * 所以这里不能记"哪个字段脏了"，只能整表覆盖 —— 逐字段写会漏掉被替换掉的引用。
     */
    saveSettings: () => {
      for (const [field, { key }] of Object.entries(STATE_FIELDS)) {
        void ctx.settings.state.set(key, settings[field]);
      }
    },
  };
}
