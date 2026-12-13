// 01（更好的仓库）的**后端依赖类**命令（M3-78 起）。
//
// 这批命令的共同点：执行时**必须**有 `changeSource` / `snapshot` / 存储目录里的真数据，
// 没有就只能是"点了没反应"。M3-77 把快照后端立起来之后，它们才第一次能真干活。
//
// 四条纪律：
//   1. 能调搬入件就调搬入件（`exportMonthMarkdown` / `cleanBackups` / `SnapshotStore.diagnose`…），
//      模块层只做"拿不到的能力转换"。
//   2. 后端仍未就绪时**显式 `notice("后端未就绪")`**，照抄 legacy 的降级文案 —— 不静默返回。
//   3. 文案照抄 legacy 原文，含「更好的仓库：」前缀。
//   4. **UI 件一律在命令体里动态 import**。原因不是"懒加载更快"，而是搬迁件的类型导入写成了普通
//      import（`import { ChangelogEventType } from "../events"`），打包器会擦掉、node 的原生 TS
//      转换不会 —— 静态引入会让所有加载本模块的单测在**求值期**就炸。
//      顺带的好处才是：不点命令就不把十几个模态挂进内存。
//
// 这批**不接**的（都有明确原因，不是漏）：
//   · `chronicle-stats` —— `core/chronicle.ts` 已在，但**写账本的那一侧没接**（vault 事件里没调
//     `chronicle.record`），接上去点开只会永远显示"暂无记录"，是典型假命令。
//   · `open-period-report` —— `PeriodReportModal` 没有搬入件（`ports/01/ui/` 里只有 daily-report 系）。
//   · `open-time-travel` / `time-travel-doc` / `clear-time-travel-markers` —— `TimeTravelManager`
//     （`ui/time-travel.ts`，43KB）未搬。
//   · `undo-last-outline-capture` —— `outlineCapture` 运行时未搬。
//   · `bulk-props-*` 三条 —— 撤销栈（`bulkUndoStack` / `popBulkUndo`）未搬。
//   · 编号/整理/笔记重构/领域插入/格式归一 —— 依赖各自的命令件，属后续批次。

import { MarkdownView } from "obsidian";
import type { App } from "obsidian";
import type VaultChangelog from "./ports/01/main.ts";
import type { ChangeSource, FileChange } from "./ports/01/models.ts";
import type { ChangelogActionDeps } from "./actions.ts";
import type { RegisterCommandFn } from "./commands.ts";
import { dateKey } from "./ports/01/utils/date.ts";
import { cleanBackups } from "./ports/01/core/backup-cleaner.ts";
import { buildRepoDigest } from "./ports/01/core/repo-digest.ts";

/**
 * 命令体要用到的宿主面。
 *
 * 用**结构**声明而不是 `VaultChangelog`：`ports/01/main.ts` 是"旧主类的类型 shim"，
 * 用它标 `host` 会让这层看起来像"拿到了插件实例"，实际只有下面这些字段是真值。
 * 需要把 host 塞进模态构造（模态签名写的是 `VaultChangelog`）时才在调用点强转一次。
 */
interface BackendHost {
  app: unknown;
  changeSource?: ChangeSource | null;
  snapshot?: { diagnose?: () => Promise<DiagnoseResult>; rebuildBaseline?: () => Promise<void> } | null;
  store: { getState(): ChangelogStateLike; refresh?: () => void };
  settings: {
    storageDir?: string;
    compressSnapshots?: boolean;
    exportDir?: string;
    staleThresholdDays?: number;
    detectApproxDuplicates?: boolean;
    duplicateSimilarity?: number;
    dupBucketBudgetMs?: number;
    dupCacheEnabled?: boolean;
    logExportToLog?: boolean;
    logDeletedFiles?: boolean;
  };
  staging?: unknown;
  exportHistory?: { getAll(): unknown[] };
  recordExport?: (rec: { operator?: string }) => Promise<void>;
}

interface DiagnoseResult {
  healthy: boolean;
  corruptBuckets: number;
  recoveredCount: number;
  fileCount: number;
  journalLines: number;
}

/**
 * `ChangelogStore.getState()` 的最小面。`exportMonthMarkdown` 的签名要求完整 `ChangelogState`，
 * 所以调用点会 `as never` 过闸 —— 那层签名里的 `backend` / `refreshSignal` 本函数一个都不读。
 */
interface ChangelogStateLike {
  selectedMonth: string;
  dayFilter?: string;
  statusFilter?: string[];
}

export interface ChangelogBackendCommandSpec {
  id: string;
  name: string;
  run(deps: ChangelogActionDeps): void | Promise<void>;
}

const asHost = (deps: ChangelogActionDeps): BackendHost => deps.host as BackendHost;
const asApp = (deps: ChangelogActionDeps): App => asHost(deps).app as App;
const asPlugin = (deps: ChangelogActionDeps): VaultChangelog => deps.host as unknown as VaultChangelog;
const srcOf = (deps: ChangelogActionDeps): ChangeSource | null => asHost(deps).changeSource ?? null;

/** 当前活动的 Markdown 文件路径（旧命令用 `getActiveViewOfType(MarkdownView)?.file`，照抄） */
function activeMarkdownPath(deps: ChangelogActionDeps): string | undefined {
  const ws = (asHost(deps).app as { workspace?: { getActiveViewOfType?: (t: unknown) => unknown } })
    ?.workspace;
  const view = ws?.getActiveViewOfType?.(MarkdownView) as { file?: { path?: string } } | null;
  return view?.file?.path;
}

/**
 * 「每日变动日志」弹窗。legacy 是主类方法 `openChangelogLog()`（`main.ts:2346`）：
 * 取当前月 `getFileChanges` → 交给 `ChangelogLogModal`。命令面板与 ribbon 共用它。
 */
async function openChangelogLog(deps: ChangelogActionDeps): Promise<void> {
  const host = asHost(deps);
  const src = host.changeSource;
  if (!src) {
    deps.notice("后端未就绪");
    return;
  }
  try {
    const { ChangelogLogModal } = await import("./ports/01/ui/changelog-log-modal.ts");
    const month = dateKey(new Date()).slice(0, 7);
    const changes = await src.getFileChanges({ month });
    new ChangelogLogModal(asApp(deps), src, host.store as never, changes).open();
  } catch (e) {
    deps.notice("读取变动日志失败：" + (e instanceof Error ? e.message : String(e)));
  }
}

export const CHANGELOG_BACKEND_COMMANDS: ChangelogBackendCommandSpec[] = [
  // legacy `register.ts:448` 生成变动日报
  {
    id: "open-daily-report",
    name: "更好的仓库：生成变动日报（今日小结）",
    run: async (deps) => {
      if (!srcOf(deps)) {
        deps.notice("后端未就绪");
        return;
      }
      const { DailyReportModal } = await import("./ports/01/ui/daily-report-modal.ts");
      new DailyReportModal(asApp(deps), asPlugin(deps), dateKey(new Date())).open();
    },
  },
  // `:464` 每日变动日志
  {
    id: "open-changelog-log",
    name: "更好的仓库：打开变动日志（每日变动记录）",
    run: (deps) => openChangelogLog(deps),
  },
  // `:855` 同一条的旧热键别名 —— 旧插件里是两个 id，保留两个，热键不失效
  {
    id: "open-changelog-log-legacy",
    name: "更好的仓库：打开变动日志（兼容旧热键）",
    run: (deps) => openChangelogLog(deps),
  },
  // `:480` 导出本月变动 Markdown
  {
    id: "export-changelog",
    name: "更好的仓库：导出变动文档（Markdown）",
    run: async (deps) => {
      const host = asHost(deps);
      const src = host.changeSource;
      if (!src) return;
      const { exportMonthMarkdown } = await import("./ports/01/ui/export.ts");
      await exportMonthMarkdown(
        src,
        host.store.getState() as never,
        asApp(deps),
        host.settings.exportDir,
        (rec) => {
          rec.operator = "命令";
          void host.recordExport?.(rec);
        },
      );
      deps.notice("仓库仪表盘：已导出本月变动");
    },
  },
  // `:499` 导出 ZIP
  {
    id: "export-changelog-zip",
    name: "更好的仓库：导出变动文档（ZIP，按日期区间）",
    run: async (deps) => {
      const host = asHost(deps);
      const src = host.changeSource;
      if (!src) return;
      const { ExportZipDialog } = await import("./ports/01/ui/export-zip.ts");
      new ExportZipDialog(
        asApp(deps),
        src,
        host.store.getState().selectedMonth,
        (host.exportHistory?.getAll() ?? []) as never[],
        (rec) => {
          rec.operator = "命令";
          void host.recordExport?.(rec);
        },
        {
          logExportToLog: host.settings.logExportToLog ?? false,
          logDeletedFiles: host.settings.logDeletedFiles ?? false,
        },
      ).open();
    },
  },
  // `:522` 增量导出（暂存区）
  {
    id: "export-incremental-staging",
    name: "更好的仓库：增量导出（暂存区）",
    run: async (deps) => {
      const host = asHost(deps);
      const src = host.changeSource;
      if (!src) {
        deps.notice("后端未就绪");
        return;
      }
      const { ExportStagingModal } = await import("./ports/01/ui/export-staging-modal.ts");
      new ExportStagingModal(asApp(deps), asPlugin(deps), src, host.staging as never).open();
    },
  },
  // `:537` 当前文件版本历史
  {
    id: "open-file-history",
    name: "更好的仓库：打开当前文件版本历史与 Diff",
    run: async (deps) => {
      const path = activeMarkdownPath(deps);
      if (!path) {
        deps.notice("请先打开一个 Markdown 文件");
        return;
      }
      const src = srcOf(deps);
      if (!src) {
        deps.notice("后端未就绪");
        return;
      }
      const { FileHistoryModal } = await import("./ports/01/ui/file-history-modal.ts");
      new FileHistoryModal(asApp(deps), src, path, asHost(deps).store as never).open();
    },
  },
  // `:548` 仓库级 Diff 总览
  {
    id: "open-repo-diff",
    name: "更好的仓库：打开仓库级变动列表（Diff 总览）",
    run: async (deps) => {
      const src = srcOf(deps);
      if (!src) {
        deps.notice("后端未就绪");
        return;
      }
      const { ScopeDiffModal } = await import("./ports/01/ui/scope-diff-modal.ts");
      new ScopeDiffModal(asApp(deps), src, asHost(deps).store as never, "").open();
    },
  },
  // `:589` 陈旧笔记
  {
    id: "check-stale-notes",
    name: "更好的仓库：检查陈旧笔记",
    run: async (deps) => {
      const src = srcOf(deps);
      if (!src) {
        deps.notice("后端未就绪");
        return;
      }
      const { StaleNotesModal } = await import("./ports/01/ui/stale-notes-modal.ts");
      new StaleNotesModal(asApp(deps), src, asHost(deps).settings.staleThresholdDays ?? 90).open();
    },
  },
  // `:599` 索引体检：只读诊断，不写盘
  {
    id: "index-health-check",
    name: "更好的仓库：索引体检（检查自愈状态与冗余备份）",
    run: async (deps) => {
      const host = asHost(deps);
      const adapter = (host.app as { vault?: { adapter?: unknown } }).vault?.adapter;
      // 与 legacy 同款：快照后端没接上时按需 new 一个只读 store。
      // **动态 import**：`snapshot-store.ts` 从 `./snapshot-index` 值导入了 `IndexFileEntry`
      // （旧代码里是纯类型却写成普通 import），静态引入会让单测在求值期炸。旧命令本来也是动态 import。
      let store = host.snapshot as { diagnose?: () => Promise<unknown> } | null | undefined;
      if (!store) {
        const mod = await import("./ports/01/backends/snapshot-store.ts");
        store = new mod.SnapshotStore(
          adapter as never,
          host.settings.storageDir ?? "",
          host.settings.compressSnapshots ?? true,
        ) as unknown as { diagnose?: () => Promise<unknown> };
      }
      try {
        const d = (await store.diagnose?.()) as DiagnoseResult | undefined;
        if (!d) {
          deps.notice("仓库仪表盘：索引体检没有返回结果");
          return;
        }
        const status = d.healthy
          ? "索引健康 ✅"
          : d.corruptBuckets > 0
            ? `${d.corruptBuckets} 个分片桶损坏（无 journal 可恢复）⚠️`
            : `索引经自愈重建 ${d.recoveredCount} 个文件（数据可能不完整）⚠️`;
        deps.notice(
          `仓库仪表盘：${status}\n已索引文件 ${d.fileCount} · 增量 journal ${d.journalLines} 行` +
            (d.corruptBuckets > 0 ? `\n损坏桶：${d.corruptBuckets} 个（相关文件历史已丢失）` : ""),
          8000,
        );
      } catch (e) {
        deps.notice(`仓库仪表盘：索引体检失败 — ${String(e)}`);
      }
    },
  },
  // `:625` 重建基线：会清空版本索引，必须先确认
  {
    id: "rebuild-baseline",
    name: "更好的仓库：重建基线快照（重新扫描所有文件）",
    run: async (deps) => {
      const host = asHost(deps);
      const { confirmAction } = await import("./ports/01/ui/confirm.ts");
      const ok = await confirmAction(
        asApp(deps),
        "确定重建基线快照？这会清除当前版本索引并重新扫描全库，旧快照条目将不再被引用。",
        { confirmText: "重建基线", cancelText: "取消" },
      );
      if (!ok) return;
      if (host.snapshot?.rebuildBaseline) {
        await host.snapshot.rebuildBaseline();
        host.store.refresh?.();
        deps.notice("仓库仪表盘：已重建基线快照");
      }
    },
  },
  // `:645` 重复/相似文件检测
  {
    id: "detect-duplicate-files",
    name: "更好的仓库：检测重复/相似文件",
    run: async (deps) => {
      const s = asHost(deps).settings;
      const { DuplicateFilesModal } = await import("./ports/01/ui/duplicate-files-modal.ts");
      new DuplicateFilesModal(asApp(deps), {
        includeApproximate: s.detectApproxDuplicates ?? true,
        similarityThreshold: s.duplicateSimilarity ?? 0.8,
        timeBudgetMs: s.dupBucketBudgetMs,
        cacheEnabled: s.dupCacheEnabled,
      }).open();
    },
  },
  // `:657` 错误与运行日志
  {
    id: "open-error-log",
    name: "更好的仓库：打开错误与运行日志",
    run: async (deps) => {
      const { ErrorLogPanel } = await import("./ports/01/ui/error-log-panel.ts");
      new ErrorLogPanel(asApp(deps)).open();
    },
  },
  // `:865` 操作审计日志
  {
    id: "open-audit-log",
    name: "更好的仓库：查看操作审计日志",
    run: async (deps) => {
      const { AuditLogModal } = await import("./ports/01/ui/audit-log-modal.ts");
      new AuditLogModal(asApp(deps)).open();
    },
  },
  // `:908` 清理冗余备份
  {
    id: "clean-redundant-backups",
    name: "更好的仓库：清理冗余备份",
    run: async (deps) => {
      const host = asHost(deps);
      try {
        const removed = await cleanBackups(
          (host.app as { vault?: { adapter?: unknown } }).vault?.adapter,
          host.settings.storageDir ?? "",
        );
        deps.notice(
          removed > 0
            ? `已清理 ${removed} 份过期备份（保留每个目录最近 3 份）`
            : "没有需要清理的过期备份",
        );
      } catch (e) {
        deps.notice("清理备份失败：" + (e instanceof Error ? e.message : String(e)));
      }
    },
  },
  // `:421` 变更图例（纯静态说明页，零依赖）
  {
    id: "change-legend",
    name: "更好的仓库：变更高亮 · 图例与帮助",
    run: async (deps) => {
      const { ChangeLegendModal } = await import("./ports/01/ui/change-legend-modal.ts");
      new ChangeLegendModal(asApp(deps)).open();
    },
  },
  // `:1026` 复制仓库脉搏摘要
  {
    id: "copy-repo-digest",
    name: "更好的仓库：复制仓库脉搏摘要（本月仓库变化一句话）",
    run: async (deps) => {
      const src = srcOf(deps);
      try {
        const month = dateKey(new Date()).slice(0, 7);
        // 旧实现走 `plugin.getApi().getFileChanges({ month })`，而 `getApi()` 的该方法就是
        // 透传 `changeSource.getFileChanges` —— 这里直取同源，不为了对齐一层包装再造一层。
        const changes = ((await src?.getFileChanges({ month })) ?? []) as FileChange[];
        const digest = buildRepoDigest({ changes, month, todayISO: dateKey(new Date()) });
        const { copyTextToClipboard } = await import("./ports/01/ui/underline-menu.ts");
        const ok = await copyTextToClipboard(digest.text);
        deps.notice(ok ? "仓库脉搏摘要已复制到剪贴板" : "复制失败，请检查浏览器剪贴板权限", 5000);
      } catch (e) {
        deps.notice("复制仓库脉搏失败：" + (e instanceof Error ? e.message : String(e)), 5000);
      }
    },
  },
];

/** 注册全部后端依赖命令。返回实际注册条数（单测/冒烟据此对账） */
export function registerChangelogBackendCommands(
  register: RegisterCommandFn,
  deps: ChangelogActionDeps,
): number {
  let count = 0;
  for (const spec of CHANGELOG_BACKEND_COMMANDS) {
    register({ id: spec.id, name: spec.name, callback: () => spec.run(deps) });
    count += 1;
  }
  return count;
}
