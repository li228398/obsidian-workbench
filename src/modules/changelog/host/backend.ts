// 快照后端装配（M3-77）。
//
// 这一层做的事，就是把旧主类里 `reconcileBackend()` + `registerVaultEvents()` 的**快照分支**接到合一里。
// 为什么值得单独一个文件：这两段是"整个 01 的数据地基"，出错的形态不是崩，而是**静默写坏索引**
// （库没就绪就读、把不在索引里的文件当新建覆盖历史）。所以每个决定都在下面写了原因。
//
// 本批只接快照后端（SnapshotBackend）。git 后端（GitBackend，31KB + GitRunner 需要子进程）
// 没搬，`changeSource` 恒为快照实例，`backendType` 恒 "snapshot"。

import type { App, TAbstractFile } from "obsidian";
import { resolveBackendType } from "../ports/01/backends/detect.ts";
import { SnapshotBackend } from "../ports/01/backends/snapshot-backend.ts";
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
  };
  snapshot.onHealed = refresh;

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
   * 这些依赖（OutlineCaptureRuntime、chronicle、GitBackend）都没搬，本批**只接快照**，
   * 别在这里写空函数假装接上了 —— 空函数会让后来的人以为"已经处理了"。
   */
  const disposes: Array<() => void> = [];
  disposes.push(
    registerVaultEvent("create", (file) => void snapshot.handleCreate(file as TAbstractFile)),
  );
  disposes.push(
    registerVaultEvent("modify", (file) => snapshot.handleModify(file as TAbstractFile)),
  );
  disposes.push(
    registerVaultEvent("delete", (file) => void snapshot.handleDelete(file as TAbstractFile)),
  );
  disposes.push(
    registerVaultEvent("rename", (file, oldPath) =>
      void snapshot.handleRename(file as TAbstractFile, String(oldPath ?? "")),
    ),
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
    },
  };
}
