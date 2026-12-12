// 装配入口：把各**域**拼成一个"长得像旧插件"的对象。
//
// 分层约定（本文件是这条约定的执行点）：
//   1. `ports/01/**` —— **冻结镜像层**：逐字节等于 legacy，路径同构，单测钉死。
//      不许在这里"顺手优化"，否则就失去"搬得对不对"的唯一判据。
//   2. `host/**`（本目录）—— **装配层**：所有"旧主类上的业务方法/实例"只在这里造。
//      每加一个域就一个文件，`index.ts` 只多一行 `...createXxxApi(deps)`；
//      不在这个文件里堆 if/else，也不在视图里 any 绕过。
//   3. `public.ts` —— **门面层**：App 能力白名单，按真实调用点逐条开。
//
// 为什么这样拆：装配层是"每个搬迁视图都要碰"的唯一热点。混在一起时，
// 每批都在同一个 441 行的文件里加字段、加方法，diff 全叠在一处，出问题也难定位到域。
// 拆开后一批只动一个域文件 + 表里几行，回滚粒度也对得上。

import type { DataAdapter } from "obsidian";
import type { ModuleContext } from "../../../core/modules/contract.ts";
import type { ChangelogAppPort, ChangelogEditorPort } from "../public.ts";
import { EventsStore } from "../ports/01/events.ts";
import type VaultChangelog from "../ports/01/main.ts";
import { ChangelogStore } from "../ports/01/store.ts";
import { DocDupManager } from "../ports/01/ui/doc-dup-decor.ts";
import { FragmentIndexManager } from "../ports/01/ui/fragment-index.ts";
import { createCollapseApi } from "./collapse.ts";
import { createExportApi } from "./export.ts";
import { createNavApi } from "./nav.ts";
import { createPhraseApi } from "./phrases.ts";
import { createSnapshotApi } from "./snapshot.ts";
import { STATE_FIELDS } from "./state-fields.ts";
import type { LegacyChangelogHost } from "./types.ts";
import { changelogCacheDir } from "../../../core/paths/changelog-cache.ts";

export type { LegacyChangelogHost } from "./types.ts";
export { STATE_FIELDS } from "./state-fields.ts";

export function createLegacyChangelogHost(
  ctx: ModuleContext,
  app: ChangelogAppPort,
  editor?: ChangelogEditorPort,
): LegacyChangelogHost {
  const settings: LegacyChangelogHost["settings"] = {
    // 旧设置项：块引用内联渲染，默认开（与 01 的默认一致）
    completion: { blockRefRender: true },
    /**
     * M3-48：判重跟踪的扩展名（旧 `settings.ts:1124` 默认 `["md"]`）。
     * `DocDupManager.schedule()` 第一行就是 `settings.trackExtensions.includes(ext)` —— **没有 `?.`**，
     * 缺了这键在真机第一次敲字就 TypeError，所以必须给默认值。
     */
    trackExtensions: ["md"],
    // 两个"目录"设置（旧 `settings.ts:1114/1220`）：
    // storageDir 已改为插件目录 `cache/changelog/`（M3-44），由 core/paths 在 onload 写定；
    // 这里每次建宿主时惰性取一次（不能放模块顶层常量——那样会在 bundle 初始化时求值，早于 onload）。
    storageDir: changelogCacheDir(),
    exportDir: "仓库变动导出",
  };
  for (const [field, { key, fallback }] of Object.entries(STATE_FIELDS)) {
    settings[field] = ctx.settings.state.get(key, fallback);
  }

  /**
   * 一次性把整张表写回状态桶。
   * 旧代码的写法是"换对象再 save"（`settings.channelViewCounts = counts`），
   * 所以这里不能记"哪个字段脏了"，只能整表覆盖 —— 逐字段写会漏掉被替换掉的引用。
   * 各域（片段 / 折叠 / …）共用这一个函数，别各写一份。
   */
  const saveSettingsNow = (): Promise<void> =>
    Promise.all(
      Object.entries(STATE_FIELDS).map(([field, { key }]) => ctx.settings.state.set(key, settings[field])),
    ).then(() => undefined);

  /**
   * 「自打开以来」基准：照旧主类的算法（上次打开 ?? 7 天前），然后把 lastOpenAt 推到现在。
   * 只写这一个键：onload 阶段整表覆盖没有意义，反而可能盖掉别处的改动。
   * 注意它存的是"上次打开插件的时间"，不是阅读会话时间（别按名字猜）。
   */
  const lastSessionAt =
    (settings.lastOpenAt as string | undefined) ?? new Date(Date.now() - 7 * 86400000).toISOString();
  settings.lastOpenAt = new Date().toISOString();
  void ctx.settings.state.set(STATE_FIELDS.lastOpenAt.key, settings.lastOpenAt);

  /**
   * 事件台账：`EventsStore` 的构造签名要 Obsidian 的 `DataAdapter`，而门面给的是**白名单** adapter
   * （exists/read/write/stat/mkdir/rename 六项，全在插件缓存目录内）。结构够用但类型不同名 ——
   * 显式窄化并写明理由，别在别处偷偷 any。
   * 目录走 `settings.storageDir`（= 插件目录 `cache/changelog/`，M3-44），条数上限仍是旧默认 500
   * （写它的是设置面板、还没搬）。
   */
  const events = new EventsStore(app.vault.adapter as unknown as DataAdapter, settings.storageDir ?? changelogCacheDir(), 500);

  const host: LegacyChangelogHost = {
    app,
    settings,
    store: new ChangelogStore(),
    events,
    // git / 快照后端未搬：照旧主类声明给 null（不是省掉键，理由见 types.ts 的注释）
    changeSource: null,
    lastSessionAt,
    saveSettings: saveSettingsNow,
    // M3-48：状态栏项由装配根注入；未注入（测试/冒烟）时给出明确错误，而不是悄悄返回假元素
    addStatusBarItem: () => {
      if (!editor) throw new Error("ChangelogEditorPort 未注入：状态栏项不可用");
      return editor.addStatusBarItem();
    },
    // M3-51：阅读模式渲染钩子，同样由装配根注入（Plugin.registerMarkdownPostProcessor）
    registerMarkdownPostProcessor: (callback) => {
      if (!editor) throw new Error("ChangelogEditorPort 未注入：阅读模式渲染不可用");
      editor.registerMarkdownPostProcessor(callback);
    },
    ...createNavApi({ ctx, app }),
    ...createPhraseApi({ app, settings, save: saveSettingsNow }),
    ...createCollapseApi({ settings }),
    // 快照后端未搬：snapshot 恒 null（不是省键，仪表盘两处 `?.` 判空、缺省走 0 降级分支）
    snapshot: null,
  };

  /**
   * 两个编辑器侧管理器（M3-14）：`docDup`（本文重复高亮）与 `fragIndex`（跨文档片段索引）。
   * 旧主类在 `main.ts:554/558` 各 `new` 一个，构造器只存 `plugin` 引用、没有副作用，照造真实例。
   *
   * 为什么**必须先有对象再赋值**：两者都吃"差不多整个宿主"（`plugin.settings` / `plugin.app` /
   * `plugin.saveSettings`），而宿主对象正是现在在拼的这一个 —— 直接写在字面量里就是循环引用。
   *
   * 未接的部分（如实记账，别当已通）：
   *   · `docDupExtension` / `fragmentBadgeExtension` 两个 CM6 扩展靠 `registerEditorExtension` 挂，属插件生命周期，
   *     **不接** → 真实库里正文不会自己出现重复高亮与 ×N 角标；视图侧扫描/统计/对比/去重仍可用。
   *   · `attachStatusBar` 未调（要 `Platform.isMobile` + `addStatusBarItem`）→ 状态栏计数不显示，
   *     `updateStatusBar` 见 `statusEl` 为空直接返回，不会崩。
   */
  host.docDup = new DocDupManager(host as unknown as VaultChangelog);
  host.fragIndex = new FragmentIndexManager(host as unknown as VaultChangelog);

  /**
   * 导出域（M3-17B）：同样"先有宿主再造"。四个成员在暂存区视图里都是硬调用。
   * 顺序注意：`staging` 的 lastExportResolver 是闭包，`resolveLastExportTime` 晚分配也不会崩
   * （闭包里读的是 `host.resolveLastExportTime`，调用发生在用户点导出之后）。
   */
  const exportApi = createExportApi(host, app);
  host.staging = exportApi.staging;
  host.exportHistory = exportApi.exportHistory;
  host.recordExport = exportApi.recordExport;
  host.resolveLastExportTime = exportApi.resolveLastExportTime;

  /**
   * 快照/缓存域（M3-18）：同样"先有宿主再造"（getCacheStats 要读 host.events.sizeBytes）。
   * 四个方法在仪表盘里是硬调用；snapshot 已在字面量里给 null（后端未搬，见上面）。
   */
  const snapshotApi = createSnapshotApi(host, app);
  host.dayKey = snapshotApi.dayKey;
  host.getCacheStats = snapshotApi.getCacheStats;
  host.pruneCache = snapshotApi.pruneCache;
  host.recordCheckpoint = snapshotApi.recordCheckpoint;

  return host;
}
