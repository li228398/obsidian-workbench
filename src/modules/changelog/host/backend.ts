// 快照后端装配（M3-77）。
//
// 这一层做的事，就是把旧主类里 `reconcileBackend()` + `registerVaultEvents()` 的**快照分支**接到合一里。
// 为什么值得单独一个文件：这两段是"整个 01 的数据地基"，出错的形态不是崩，而是**静默写坏索引**
// （库没就绪就读、把不在索引里的文件当新建覆盖历史）。所以每个决定都在下面写了原因。
//
// 本批只接快照后端（SnapshotBackend）。git 后端（GitBackend，31KB + GitRunner 需要子进程）
// 没搬，`changeSource` 恒为快照实例，`backendType` 恒 "snapshot"。

import type { App, TAbstractFile } from "obsidian";
import { TFile } from "obsidian";
import { resolveBackendType } from "../ports/01/backends/detect.ts";
import { SnapshotBackend } from "../ports/01/backends/snapshot-backend.ts";
import { changelogCacheDir } from "../../../core/paths/changelog-cache.ts";
import { auditLog } from "../ports/01/core/audit-log.ts";
import { chronicle } from "../ports/01/core/chronicle.ts";
import { getReadingSessionService, initReadingSessionService } from "../ports/01/core/reading-session.ts";
import type { VaultChangelogSettings } from "../ports/01/settings.ts";
import type { LegacyChangelogHost } from "./types.ts";

export interface ChangelogBackendApi {
  snapshot: SnapshotBackend;
  changeSource: SnapshotBackend;
  backendType: "snapshot";
  /** 让 store/视图重新取数（后端自愈完成后调，旧代码就是 `onHealed = () => store.refresh()`） */
  refresh(): void;
  dispose(): void;
}

/**
 * 造快照后端并把 vault 事件接上。
 *
 * @param registerVaultEvent 装配根提供的 `app.vault.on` 订阅（返回退订函数）；模块层不持 EventRef
 * @param onFirstReady 首次"索引加载完 + 基线就绪"后调一次（旧代码在这里 `store.refresh() + updateStatusBar()`）
 */
export function attachChangelogBackend(
  host: LegacyChangelogHost,
  app: App,
  registerVaultEvent: (name: string, handler: (...args: unknown[]) => unknown) => () => void,
  onFirstReady: () => void,
  onDataChanged?: () => void,
): ChangelogBackendApi {
  /**
   * 策略解析走旧函数，但**只判 snapshot**：git 后端没搬。
   * 第二参传 `gitAvailable = false`，就是"即使用户强制 git 也降级快照"，
   * 与旧代码在无 git 仓库时的行为一致（旧代码此时会弹一句"已降级为快照模式"）。
   */
  const type = resolveBackendType(
    (host.settings as unknown as { backendStrategy?: "auto" | "git" | "snapshot" }).backendStrategy ?? "snapshot",
    false,
    true,
  );
  void type; // 目前恒为 "snapshot"；保留这行是为了让"只搬了一半"在代码里可见

  const snapshot = new SnapshotBackend(app, host.settings as unknown as VaultChangelogSettings);
  const refresh = (): void => {
    (host.store as unknown as { refresh?: () => void }).refresh?.();
    // 冷启动竞态（2026-12-17 真机）：视图先打开时快照索引还没就绪，读到 0 条；
    // 索引加载完/自愈后必须通知视图重新取数，否则停在「本月还没有变动」直到手动刷新。
    onDataChanged?.();
  };
  snapshot.onHealed = refresh;

  /**
   * 编年史账本（M3-87）：`core/chronicle.ts` 早在 M3-77 前后就搬好了，但**写入侧一直没接** ——
   * 旧 `main.ts:413-418` 在 onload 里 `chronicle.init(adapter, storageDir)` + `configure({...})`，
   * 四个 vault 事件里各挂一行 `fileCreated/fileEdited/fileDeleted/fileRenamed`。
   * 不接的后果不是崩，而是「时光回廊与读日历永远空」+ `chronicle-stats` 永远说"暂无记录"。
   *
   * 目录口径：`settings.storageDir` 在合一里已改成插件目录 `cache/changelog/`（M3-44）；
   * `init` 内部自己 mkdir `chronicle/` 子目录（DataAdapter.write 不会建父目录，这是旧 bug 的真因，
   * 见 `core/chronicle.ts:118-135` 的注释）。
   *
   * 开关：`chronicleEnabled` 默认 true（`state-fields.ts:83`），关掉时 `shouldTrack` 直接返回 false，
   * 四个钩子变成空跑，不写盘。
   */
  const chronicleSettings = host.settings as unknown as {
    storageDir?: string;
    chronicleEnabled?: boolean;
    trackExtensions?: string[];
    ignoreFolders?: string[];
  };
  chronicle.init(app.vault.adapter, chronicleSettings.storageDir ?? "");
  // 写操作审计日志：与编年史同根存储（cache/changelog/audit.json）。
  // 旧 main.ts 在 onload 里 auditLog.init；合一漏接时 record() 只进 pending、永不落盘，
  // 审计日志弹窗也会因为 location 为空而显示空路径且永远查不到记录。
  // DataAdapter.write 不自动建父目录：先确保根目录存在再加载历史。
  const auditStorageDir = chronicleSettings.storageDir || changelogCacheDir();
  void (async () => {
    try {
      if (!(await app.vault.adapter.exists(auditStorageDir))) {
        await app.vault.adapter.mkdir(auditStorageDir);
      }
    } catch {
      /* 目录已存在或并发创建：不阻塞日志初始化 */
    }
    auditLog.init(app.vault.adapter, chronicleSettings.storageDir ?? "");
  })();
  chronicle.configure({
    enabled: chronicleSettings.chronicleEnabled,
    trackExtensions: chronicleSettings.trackExtensions,
    ignoreFolders: chronicleSettings.ignoreFolders,
  });

  /**
   * 阅读会话采集（2026-12-31 补接，豆包工作）：旧 main.ts:421-423 在 onload 里
   * `initReadingSessionService(app, adapter, storageDir)` + `configure(...)` + `start()`，
   * 合一把 01 搬过来时和 chronicle 一样漏掉了接线。后果不是崩，而是
   * `getReadingSessionService()` 恒为 null —— 读书日历 / 书架时长 / 今日面板里的阅读时长
   * 永远是 0，卡片还写着「可在设置 → 书架与阅读里开启自动采集」，可合一根本没有这项设置。
   * 存储与账本同根（`<storageDir>/reading-sessions/YYYY-MM-DD.json`，只写缓存、不碰笔记）；
   * 开关与空闲封顶先用服务默认（启用 / 空闲 5 分钟封顶 / 保留 180 天）。
   */
  initReadingSessionService(app, app.vault.adapter, chronicleSettings.storageDir || changelogCacheDir());
  getReadingSessionService()?.configure({ enabled: true });
  getReadingSessionService()?.start();

  /**
   * 后台初始化：init（loadIndex + 自愈）与 ensureBaseline 都是重活，**不能 await 在 onload 里**。
   * 旧代码的注释写得很直白：大库时同步等会让 Obsidian 报「插件加载慢 / 卡死」。
   * 顺序不能换：init 里才有 `this.ready = doInit()`，而 doInit 会 `await waitVaultReady()`
   * —— 必须等布局就绪，否则 adapter.list 读到空目录、索引被写成残缺（详见 public.ts 里 layoutReady 的注释）。
   */
  void snapshot
    .init()
    .then(() => snapshot.ensureBaseline())
    .then(() => {
      refresh();
      onFirstReady();
    })
    .catch(() => {
      /* 后端初始化失败不该把插件拖崩：store 会停在空态，视图按"无数据"降级 */
    });

  /**
   * 四个 vault 事件的接法照旧 `registerVaultEvents`：
   *   create → handleCreate（新建文件入库 + 可能打时间戳）
   *   modify → handleModify（内部按文件防抖，连续保存不风暴）
   *   delete → handleDelete（保留历史，标记 deleted）
   *   rename → handleRename(file, oldPath)（旧路径迁到新路径，共享版本引用）
   *
   * 旧代码在 create 里还挂了 outlineCapture / chronicle / git 打戳 / refreshStoreIfNote；
   * 其中 **chronicle 已在 M3-87 接上**（账本是纯本地追加写，不依赖任何未搬件），
   * `OutlineCaptureRuntime` 与 `GitBackend` 仍未搬，这两类钩子继续不写（空函数会让后来的人以为"已经处理了"）。
   */
  const disposes: Array<() => void> = [];
  // Obsidian 在插件重载 / 库重新同步时会对既有文件重放 create；用文件 ctime 拦住这批旧文件，
  // 只有「插件挂载之后才出现」的文件才算真正的新建（配合 chronicle 的 livePaths 去重）。
  const attachedAt = Date.now();
  const isFreshlyCreated = (f: TFile): boolean => {
    const ctime = (f as TFile & { stat?: { ctime?: number } }).stat?.ctime;
    if (typeof ctime !== "number") return true; // 个别移动端拿不到 ctime：交给 chronicle 去重兜底
    return ctime >= attachedAt - 15000;
  };
  disposes.push(
    registerVaultEvent("create", (file) => {
      const f = file as TAbstractFile;
      if (f instanceof TFile && isFreshlyCreated(f)) chronicle.fileCreated(f.path);
      void snapshot.handleCreate(f);
    }),
  );
  disposes.push(
    registerVaultEvent("modify", (file) => {
      const f = file as TAbstractFile;
      if (f instanceof TFile) chronicle.fileEdited(f.path);
      snapshot.handleModify(f);
    }),
  );
  disposes.push(
    registerVaultEvent("delete", (file) => {
      const f = file as TAbstractFile;
      if (f instanceof TFile) chronicle.fileDeleted(f.path);
      void snapshot.handleDelete(f);
    }),
  );
  disposes.push(
    registerVaultEvent("rename", (file, oldPath) => {
      const f = file as TAbstractFile;
      if (f instanceof TFile) chronicle.fileRenamed(f.path, String(oldPath ?? ""));
      void snapshot.handleRename(f, String(oldPath ?? ""));
    }),
  );

  return {
    snapshot,
    changeSource: snapshot,
    backendType: "snapshot",
    refresh,
    dispose: () => {
      for (const off of disposes) {
        try {
          off();
        } catch {
          /* 退订本身失败不该阻断其它收尾 */
        }
      }
      // dispose 内部会清防抖计时器、自愈计时器并置 disposed 标志，阻止卸载后的迟到写入
      snapshot.dispose();
      // 编年史：与旧 `main.ts:2820` 同口径 —— 卸载时 flush 未落盘的尾批再关账本
      void chronicle.dispose();
      // 审计日志：与旧 `main.ts:2815` 同口径，卸载时取消防抖并立即落盘
      void auditLog.dispose();
      // 阅读会话：与旧 `main.ts:2820` 一带同口径 —— 卸载时结算进行中会话、清定时器并落盘
      getReadingSessionService()?.stop();
    },
  };
}
