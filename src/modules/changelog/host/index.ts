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

import type { App, DataAdapter } from "obsidian";
import type { ModuleContext } from "../../../core/modules/contract.ts";
import type { ChangelogAppPort, ChangelogEditorPort } from "../public.ts";
import { EventsStore } from "../ports/01/events.ts";
import type VaultChangelog from "../ports/01/main.ts";
import { ChangelogStore } from "../ports/01/store.ts";
import { DocDupManager } from "../ports/01/ui/doc-dup-decor.ts";
import { FragmentIndexManager } from "../ports/01/ui/fragment-index.ts";
import { LinterManager } from "../ports/01/commands/linter.ts";
import { VaultCompletionSuggest } from "../ports/01/ui/completion-suggest.ts";
import {
  normalizeCompletion,
  normalizeLinterSettings,
  normalizeUnderlineSettings,
  DEFAULT_COMPLETION,
} from "../ports/01/settings.ts";
import { createCollapseApi } from "./collapse.ts";
import { createExportApi } from "./export.ts";
import { createNavApi } from "./nav.ts";
import { createPhraseApi } from "./phrases.ts";
import { createSnapshotApi } from "./snapshot.ts";
import { attachChangelogBackend, type ChangelogBackendApi } from "./backend.ts";
import { attachOutlineCapture, type OutlineCaptureApi } from "./outline-capture.ts";
import { TimeTravelManager } from "../ports/01/ui/time-travel.ts";
import { ChangeRulerManager, changeRulerExtension } from "../ports/01/ui/change-ruler.ts";
import { DomainStore } from "../ports/01/core/domain-store.ts";
import type VaultChangelogLike from "../ports/01/main.ts";
import { STATE_FIELDS } from "./state-fields.ts";
import type { LegacyChangelogHost } from "./types.ts";
import { changelogCacheDir } from "../../../core/paths/changelog-cache.ts";

export type { LegacyChangelogHost } from "./types.ts";
export { STATE_FIELDS } from "./state-fields.ts";

export function createLegacyChangelogHost(
  ctx: ModuleContext,
  app: ChangelogAppPort,
  editor?: ChangelogEditorPort,
  /** M3-84：诊断包要的 pluginId / version，由装配根从 Obsidian 的 manifest 转交两个字符串 */
  manifest?: { readonly id: string; readonly version: string },
): { host: LegacyChangelogHost; backend: ChangelogBackendApi; outlineCapture: OutlineCaptureApi } {
  const settings: LegacyChangelogHost["settings"] = {
    /**
     * 旧设置项：块引用内联渲染，默认开（与 01 的默认一致）。
     * M3-54 起 `completion` 整份来自 STATE_FIELDS（`DEFAULT_COMPLETION`），下面循环会覆盖这一行；
     * 留在这里只为让"字面量里一眼看得到 completion 存在"，真值以表为准。
     */
    completion: DEFAULT_COMPLETION,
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
   * 两组结构化设置再过一遍归一化（M3-54）：旧 data.json 里可能是**半截**对象
   * （比如只有 `{enabled:true}` 没有 `autoMode`，或 completion 只有 `blockRefRender`）。
   * 少了这步，`LinterManager` 读到 `cfg.autoMode === undefined` 就两种模式都不触发，
   * 现象是"开关明明开着却从不整理"—— 不报错、最难查的那类。
   */
  settings.linter = normalizeLinterSettings(settings.linter);
  settings.completion = normalizeCompletion(settings.completion);
  /**
   * 正文划线样式三键（M3-55）：旧 data.json 里可能是缺项，也可能是飘值
   *（`underlineClampRows` 旧设置页只认 3/5，其余一律 2）。归一化后写回三个平铺字段，
   * 搬迁件与 `applyUnderlineStyle()` 读的就是这三个（旧代码是 `settings.underlineStyle` 平铺，不要改成嵌套对象）。
   */
  {
    const u = normalizeUnderlineSettings({
      underlineStyle: settings.underlineStyle,
      underlineFontSize: settings.underlineFontSize,
      underlineClampRows: settings.underlineClampRows,
    });
    settings.underlineStyle = u.underlineStyle;
    settings.underlineFontSize = u.underlineFontSize;
    settings.underlineClampRows = u.underlineClampRows;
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
    // M3-84：诊断包的 pluginId / version（旧件读 `this.manifest`，合一里由装配根转交两个字符串）
    manifest,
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
    /**
     * 两件编辑器侧实例在下面「先有宿主再造」（构造器吃宿主自身，写进字面量就是循环引用）。
     * 这里先占位：**不是恒 null**，紧接的几行就换成真实例；类型断言只为过字面量检查。
     * `lastLintUndo` 按旧声明的初值就是 null。
     */
    linter: null as unknown as LegacyChangelogHost["linter"],
    completionSuggest: null as unknown as LegacyChangelogHost["completionSuggest"],
    lastLintUndo: null,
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
   * 编辑器侧两件（M3-54）：
   *   · `LinterManager` 构造器会读一次当前活动笔记路径（`app.workspace.getActiveViewOfType`），
   *     门面已含该方法，构造期安全；真正"会不会改文件"取决于 `settings.linter.enabled`（默认 false）。
   *   · `VaultCompletionSuggest` 是 `EditorSuggest` 子类，`super(app)` 需要 App。门面给的是**白名单** app
   *     （vault/metadataCache/workspace 的窄面），而本件实测只用 `metadataCache.fileToLinktext/getFileCache`、
   *     `vault.adapter/cachedRead/getAbstractFileByPath/getMarkdownFiles` 六个成员 —— 全在白名单内。
   *     仍然显式窄化 `as unknown as App` 并写在这里：**这是类型谎的唯一一处**，不许在别处复制。
   *     注册（`registerEditorSuggest`）不在这里做，属插件生命周期，由模块经 ChangelogEditorPort 发起。
   */
  host.linter = new LinterManager(host as unknown as VaultChangelog);
  host.completionSuggest = new VaultCompletionSuggest(app as unknown as App, host as unknown as VaultChangelog);
  host.lastLintUndo = null;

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

  /**
   * M3-77：快照后端就位。
   *
   * 到这一步才有 `changeSource` 真值 —— 此前 01 侧所有"变动/历史/日报/导出"类命令与视图
   * 都靠 `if (!plugin.changeSource) return` 走降级，命令面板里那些项根本不该注册。
   * 现在接上，`changeSource` / `snapshot` 同时指向同一个实例（旧主类也是同一个 `this.snapshot`），
   * 事件订阅与 `snapshot.dispose()` 由 backendApi 管，模块 onunload 时调 `backendApi.dispose()`。
   *
   * 注意 `snapshot` 不能写在上面那个字面量里：`SnapshotBackend` 构造要读完 settings，
   * 而 settings 刚在上面对齐过；放这里只是为了让"后端最后接"这件事在文件里看得见。
   */
  const backendApi = attachChangelogBackend(
    host,
    app as unknown as App,
    (name, handler) => {
      const ref = (
        app.vault as unknown as {
          on(event: string, cb: (...args: unknown[]) => unknown): unknown;
        }
      ).on(name, handler);
      return () => {
        (
          app.vault as unknown as {
            offref(ref: unknown): void;
          }
        ).offref(ref);
      };
    },
    () => {
      /* 基线就绪后的动作：旧代码在这里 store.refresh() + updateStatusBar()。refresh 已由 refresh() 做过，
         状态栏项在合一里由 02 侧统一管，01 不另立一个。 */
    },
    () => {
      /* 后端就绪/自愈后敲一下视图：复用 file-changed 通道（path 为空 = 全局刷新提示），
         让冷启动时先打开的变动长卷/看板重新取数，不再停在「0 条」空态。 */
      ctx.events.emit({ type: "file-changed", path: "", kind: "modify" });
    },
  );
  host.changeSource = backendApi.changeSource;
  host.snapshot = backendApi.snapshot;

  /**
   * 2026-12-21 · C-02：把缓存统计/清理接到真实 SnapshotBackend（之前 createSnapshotApi 恒返回 0，
   * 设置页与仪表盘看不到搜索缓存、有效快照与 1.65GB 孤儿隔离区）。事件台账仍并入 totalBytes。
   */
  host.getCacheStats = async () => {
    const base = await backendApi.snapshot.getCacheStats();
    let eventsBytes = 0;
    if (host.events?.sizeBytes) {
      try { eventsBytes = await host.events.sizeBytes(); } catch { /* 事件统计失败不影响缓存统计 */ }
    }
    return {
      ...base,
      eventsBytes,
      totalBytes: base.totalBytes + eventsBytes,
    };
  };
  host.pruneCache = async () => {
    const removed = await backendApi.snapshot.cleanupOrphanCache();
    return removed;
  };
  host.cleanupOrphanCache = async () => backendApi.snapshot.cleanupOrphanCache();

  /**
   * M3-90：大纲自动收录运行时（旧 `main.ts:214/392`）。
   *
   * 位置理由：它要 `host.events`（事件台账）与 `host.settings`（两个收录开关），
   * 只有把上面那批字面量 + 编辑器实例都装完后才能造。四条入口的订阅与退订在
   * `host/outline-capture.ts`，模块 onunload 时由 `index.ts` 调 `dispose()`。
   */
  const outlineCaptureApi = attachOutlineCapture(host, app);
  host.outlineCapture = outlineCaptureApi.runtime;

  /**
   * M3-81：大纲领域词表 + 整理台的两个运行期字段。
   *
   * `domain-store` 落 `cache/changelog/domains.json`（与 data.json 隔离，旧 `main.ts:382` 同构）。
   * **不在 onload 里 await**（M3-77 起的三条装配纪律之一）：`load()` 失败/为空时
   * 领域模态显示 0 个领域，用户仍可新建；await 会把整个模块启动挂在磁盘 IO 上。
   *
   * `suppressRenameRenumber` / `lastOrganizeRecord` 是旧主类上的普通字段：
   * 前者是整理期间"重命名不要再触发编号"的闸门，后者是"撤销整理"读的最近一次记录。
   */
  host.domains = new DomainStore(app.vault.adapter as unknown as DataAdapter, host.settings.storageDir ?? changelogCacheDir());
  void host.domains
    .load()
    .catch((e: unknown) => ctx.log(`01 领域词表加载失败（不影响其他功能）：${String(e)}`));
  host.suppressRenameRenumber = false;
  host.lastOrganizeRecord = null;

  /**
   * M3-79：批量属性撤销栈（照抄旧主类 `main.ts:253-281`）。
   *
   * 只存内存、绝不落盘：撤销记录里是**文件全文快照**，落进 data.json 会污染设置桶。
   * 深度取 `settings.bulkUndoDepth`（1–10，非法值回退 5），与旧实现同口径。
   * `lastBulkRecord` / `lastBulkReq` 是栈顶的镜像 —— 旧代码里 dashboard 与模态读这两个字段。
   */
  host.bulkUndoStack = [];
  const bulkUndoDepth = (): number => {
    const s = (host.settings ?? {}) as { bulkUndoDepth?: unknown };
    const n = Number(s.bulkUndoDepth);
    if (!Number.isFinite(n)) return 5;
    return Math.max(1, Math.min(10, Math.round(n)));
  };
  host.bulkUndoDepth = bulkUndoDepth;
  const syncBulkTop = (): void => {
    const top = host.bulkUndoStack?.[(host.bulkUndoStack?.length ?? 0) - 1];
    host.lastBulkRecord = top ? top.record : null;
    host.lastBulkReq = top ? top.req : null;
  };
  host.pushBulkUndo = (record, req) => {
    const stack = host.bulkUndoStack ?? (host.bulkUndoStack = []);
    stack.push({ record: record as never, req: req as never });
    while (stack.length > bulkUndoDepth()) stack.shift();
    syncBulkTop();
  };
  host.popBulkUndo = () => {
    const top = host.bulkUndoStack?.pop() ?? null;
    syncBulkTop();
    return top ?? null;
  };

  /**
   * M3-79：文档内时间旅行管理器（旧 `main.ts:573` `new TimeTravelManager(this)`）。
   *
   * 它读 `plugin.app` / `settings.editorTimeTravel*` / `changeSource` / `snapshot` 与
   * `saveSettings()`，这些在 host 上都已是真值，所以直接把 host 当"长得像旧插件"的装配体传进去。
   *
   * **本批不注册 `timeTravelExtension`**（编辑器内的行内标记装饰）：那是编辑器通道的活，
   * 与 01 的 doc-dup 扩展同一类。命令（打开模态 / 清除标记）不依赖装饰也能用。
   */
  host.timeTravel = new TimeTravelManager(host as unknown as VaultChangelogLike);

  /**
   * M3-85：编辑器右侧「变更总览条」（旧 `main.ts:569-570`）。
   *
   * 旧主类是两行：`new ChangeRulerManager(this)` + `registerEditorExtension(changeRulerExtension(mgr))`。
   * 这里只造实例；**扩展注册留给模块 onload**（模块看不见 Plugin），
   * 由 `index.ts` 经 `ChangelogEditorPort.registerExtension` 注册 —— 同 M3-48 的 doc-dup 口径。
   *
   * 构造器读 `plugin.changeSource`（可能为 null，管理器自己判空降级）、
   * `plugin.settings.changeRuler*`（已进 STATE_FIELDS）与 `plugin.app.workspace`（门面已含）。
   */
  host.changeRuler = new ChangeRulerManager(host as unknown as VaultChangelogLike);

  return { host, backend: backendApi, outlineCapture: outlineCaptureApi };
}

/**
 * 编辑器扩展工厂转出口（M3-85）：模块 onload 拿到 host.changeRuler 后，
 * 用本函数造 CM6 扩展再交给 `editor.registerExtension`。
 * 搬件原样导出，不在装配层重写（任何包装都会让"字节一致"失去意义）。
 */
export { changeRulerExtension };
