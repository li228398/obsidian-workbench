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
import { DEFAULT_CAPTURE_SETTINGS } from "./ports/01/capture-inbox.ts";
import { ChangelogStore } from "./ports/01/store.ts";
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

  // 任务中心 / 全局中枢（M3-4）。默认值一律抄 01 的 DEFAULT_SETTINGS，不自己发明：
  // 比如 taskCenterShowDone 旧默认是 true、taskCenterDonePerFile 是 20，写错就会让用户"完成为什么不见了"。
  taskCenterGroupMode: { key: "changelog.task-center-group-mode", fallback: "date" },
  taskCenterInlineDateProps: {
    key: "changelog.task-center-inline-date-props",
    fallback: ["due", "scheduled", "start", "created"],
  },
  taskCenterShowDone: { key: "changelog.task-center-show-done", fallback: true },
  taskCenterDonePerFile: { key: "changelog.task-center-done-per-file", fallback: 20 },
  taskCenterCollapsedKeys: { key: "changelog.task-center-collapsed-keys", fallback: [] },
  taskCenterExpandedKeys: { key: "changelog.task-center-expanded-keys", fallback: [] },
  hubOverviewExpanded: { key: "changelog.hub-overview-expanded", fallback: false },

  // 阅读计划 / 划线样式（M3-4；reading-plan.ts 与 mark-progress.ts 要用）
  readingPlans: { key: "changelog.reading-plans", fallback: [] },
  activePlanId: { key: "changelog.active-plan-id", fallback: undefined },
  readingMarkStyle: { key: "changelog.reading-mark-style", fallback: "callout" },

  // 收件箱：默认值直接引搬进来的常量（一处定义，别抄第二份）
  capture: { key: "changelog.capture", fallback: { ...DEFAULT_CAPTURE_SETTINGS } },
};

/** 搬迁件眼里的"插件"：`app` 是门面，其余字段都在 `settings` 上，写回走 `saveSettings` */
export interface LegacyChangelogHost {
  readonly app: ChangelogAppPort;
  settings: Record<string, unknown> & {
    completion?: { blockRefRender?: boolean };
  };
  /**
   * 旧主类的 `saveSettings` 是 async：搬迁件会写 `void this.plugin.saveSettings().then(() => this.render())`。
   * 所以这里必须真的返回 Promise（状态桶的 set 本身就是异步的），别退化成同步函数。
   */
  saveSettings(): Promise<void>;
  /**
   * 01 的"打开某个视图"：旧名 `activateView`，映射到内核的 `navigate.openView`（未注册的 id 只记日志）。
   * 旧主类签名是 `async activateView(type, sidebar?): Promise<void>`，而阅读日历写
   * `void this.plugin.activateView(X).catch(() => {})` —— **必须返回 Promise**，否则 `.catch` 直接崩。
   */
  activateView?(viewId: string): Promise<void>;
  /**
   * 阅读日历的"在书架里定位这条笔记"（旧 `main.focusBookshelfNote`）。
   * 旧实现依赖 `BookshelfView.locateNote()` 与 `getLeavesOfType`，**书架视图还没搬**，
   * 所以这里做**有据可查的降级**：直接把这条笔记打开（用户点一下至少到得了目标）。
   * 书架搬进来后要改回"定位并高亮"，别留着这个近似实现。
   */
  focusBookshelfNote?(path: string): Promise<void>;
  /**
   * 中央状态 store（M3-7 起是**真类**，不再是类型 shim）。
   * 书架 `onOpen` 里第一件事就是 `this.plugin.store.subscribe(() => this.refresh())`（没有 `?.`），
   * 所以必须给真实例；浏览器/右栏/仪表盘搬进来时也共用这一个，三处联动才有意义。
   */
  readonly store?: ChangelogStore;
  /**
   * 书架改完阅读状态后"联动刷新阅读画像"（旧 `main.readingProfileRefresh`）。
   * 旧实现是 `getLeavesOfType(READING_PROFILE_VIEW_TYPE)` 逐个 `view.refresh()`，这里照抄，
   * 但不用 `instanceof`（那个类在别的模块里）：认"有 refresh 方法"即可，避免跨模块类型耦合。
   * 书架里的调用没有 `?.`，所以这个必须有实现。
   */
  readingProfileRefresh?(): void;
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
  const store = new ChangelogStore();

  return {
    app,
    store,
    settings,
    /**
     * 一次性把整张表写回状态桶。
     * 旧代码的写法是"换对象再 save"（`settings.channelViewCounts = counts`），
     * 所以这里不能记"哪个字段脏了"，只能整表覆盖 —— 逐字段写会漏掉被替换掉的引用。
     */
    saveSettings: () =>
      Promise.all(
        Object.entries(STATE_FIELDS).map(([field, { key }]) => ctx.settings.state.set(key, settings[field])),
      ).then(() => undefined),
    // 旧名字 activateView：任务中心的"去看书架"等按钮用它。未注册的视图 navigate.openView 只记日志、不报错
    activateView: async (viewId: string): Promise<void> => {
      await ctx.navigate.openView(viewId);
    },
    // 帆布：书架没搬 → 退化成"打开这条笔记"（见接口上的说明）
    focusBookshelfNote: async (path: string): Promise<void> => {
      await app.workspace.openLinkText(path, "", false);
    },
    // 书架改状态后联动刷新阅读画像：照旧实现走 getLeavesOfType + 有 refresh 就调，找不到就是没打开
    readingProfileRefresh: (): void => {
      for (const leaf of app.workspace.getLeavesOfType("vault-changelog-reading-profile")) {
        const view = leaf.view as { refresh?: () => void } | null;
        view?.refresh?.();
      }
    },
  };
}
