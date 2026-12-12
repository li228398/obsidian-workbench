// 导出域（M3-17B）：导出记录存储 + 增量导出暂存区 + "最近导出时间"解析。
//
// 旧主类出处（逐句照抄，只换拿依赖的方式）：
//   · `main.ts:359`  `this.exportHistory = new ExportHistoryStore(this)` + `await load()`
//   · `main.ts:402`  `this.staging = new ExportStagingStore(adapter, settings.storageDir, () => this.resolveLastExportTime())`
//   · `main.ts:1438` `recordExport(rec)` → `exportHistory.addRecord` + `void writeExportBatchField(rec)`
//   · `main.ts:1523` `resolveLastExportTime()` → 导出记录最新一条 ?? 导出日志顶部 `## 时间`
//
// 为什么整域独立成文件：暂存区视图（`views/staging-view.ts`）对这四个成员全是**硬调用**
// （`plugin.staging`、`plugin.recordExport`、`plugin.resolveLastExportTime` 都没有 `?.`），
// 少一个就是整屏空白，且视图自己 try/catch 会把异常吞成"空态"（冒烟第七类坑）。集中在一处好核对。
//
// 存储目录用常量 `.repo-dashboard`（= 旧默认 `settings.storageDir`），与 `host/index.ts` 里
// `EventsStore` 的取值保持一致：两处若各取各的，用户的 events.json 与 export-history.json 会分家。
// 读设置面板的 storageDir 得等设置面板搬进来，届时两处一起改。

import { TFile } from "obsidian";
import type { DataAdapter } from "obsidian";
import type { ChangelogAppPort } from "../public.ts";
import { applyExportBatch, type ExportBatchItem } from "../ports/01/commands/export-batch-write.ts";
import { ExportHistoryStore } from "../ports/01/core/export-history-store.ts";
import { getNoteWordCount } from "../ports/01/reading-status.ts";
import { ExportStagingStore } from "../ports/01/ui/export-staging.ts";
import {
  DEFAULT_EXPORT_DIR,
  resolveExportLogPath,
  type ExportRecord,
} from "../ports/01/ui/export.ts";
import { dateKey } from "../ports/01/utils/date.ts";
import type VaultChangelog from "../ports/01/main.ts";
import type { LegacyChangelogHost } from "./types.ts";
import { changelogCacheDir } from "../../../core/paths/changelog-cache.ts";

/**
 * 旧默认 `settings.storageDir` 已作废（M3-44）：01 的缓存根搬到插件目录
 * `cache/changelog/`，根由 `core/paths/changelog-cache.ts` 在 onload 时写定。
 * 这里**必须惰性取**（函数体内），模块顶层的常量会在 bundle 初始化时求值，早于 onload。
 */

export interface ExportApi {
  readonly exportHistory: ExportHistoryStore;
  readonly staging: ExportStagingStore;
  recordExport(rec: ExportRecord): Promise<void>;
  resolveLastExportTime(): Promise<string | null>;
}

/**
 * 造导出域。**必须传入已构造好的宿主**（同 `docDup`/`fragIndex` 的理由）：
 * 两个 store 的构造器都要"差不多整个插件"（`plugin.app.vault.adapter`、`plugin.settings`），
 * 写在宿主字面量里就是循环引用。
 */
export function createExportApi(host: LegacyChangelogHost, app: ChangelogAppPort): ExportApi {
  const settings = host.settings;
  const storageDir = changelogCacheDir();

  // 旧 `main.ts:359`：构造时只存引用、读盘在 `load()`。这里照抄两步，读盘不 await（onload 不阻塞）。
  const exportHistory = new ExportHistoryStore(host as unknown as VaultChangelog);
  void exportHistory.load();

  // 旧 `main.ts:402`：第三参是 `() => this.resolveLastExportTime()` —— 传函数而不是值，
  // 因为首启播种基线时要拿"此刻"的最新记录，构造时的值会过期。
  const staging = new ExportStagingStore(
    app.vault.adapter as unknown as DataAdapter,
    storageDir,
    () => resolveLastExportTime(),
  );

  /**
   * 旧 `main.ts:1523`：先取导出记录最新一条；没有再回退解析导出日志顶部 `## 日期`。
   * 注意日志时间是**本地时间无时区**（旧注释原话），按本地解析后转 ISO。
   */
  async function resolveLastExportTime(): Promise<string | null> {
    const recs = exportHistory.getAll();
    if (recs.length) return recs[0].at;
    try {
      const logPath = resolveExportLogPath(settings.exportDir as string | undefined);
      if (await app.vault.adapter.exists(logPath)) {
        const raw = await app.vault.adapter.read(logPath);
        const m = raw.match(/^##\s+(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2})/m);
        if (m) {
          const d = new Date(`${m[1].replace(" ", "T")}:00`);
          if (!Number.isNaN(d.getTime())) return d.toISOString();
        }
      }
    } catch {
      // 回退失败交给调用方（旧实现同样只吞不抛）
    }
    return null;
  }

  /**
   * 旧 `main.ts:1447` `writeExportBatchField`：给本次导出的每篇笔记写「导出批次」受管字段。
   * 语义要点（都是旧注释里的契约，别改）：
   *   · 只在设置开启、且 `rec.files` 非空时写（CSV/JSON/ICS/HTML 这类聚合导出没有逐文件快照）；
   *   · 版本号/字数取导出时末态，日期取导出记录时间；
   *   · 整体 try/catch：写字段失败只告警，**不能让导出结果变失败**。
   */
  async function writeExportBatchField(rec: ExportRecord): Promise<void> {
    try {
      if (settings.exportBatchFieldEnabled !== true) return;
      const files = (rec.files ?? []).filter((f) => f && f.path);
      if (!files.length) return;
      const date = dateKey(new Date(rec.at || Date.now()));
      const items: ExportBatchItem[] = [];
      for (const f of files) {
        const file = app.vault.getAbstractFileByPath(f.path);
        if (!(file instanceof TFile)) continue;
        items.push({ file, versionNo: f.versionNo, words: getNoteWordCount(app as unknown as VaultChangelog["app"], file) });
      }
      if (!items.length) return;
      await applyExportBatch(app as unknown as VaultChangelog["app"], items, {
        field: settings.exportBatchFieldName as string | undefined,
        keep: settings.exportBatchFieldKeep as number | undefined,
        date,
      });
    } catch (e) {
      console.warn("[VaultChangelog] 导出批次字段写入失败", e instanceof Error ? e.message : String(e));
    }
  }

  /**
   * 旧 `main.ts:1438`：记录一次成功导出。
   * 2026-11-10 的旧契约必须保留：**任何出口的导出都不推进暂存基线**
   * （基线只由暂存区导出 / 清空按"已成功导出的文件"推进逐文件指纹），否则会吞掉未勾选项。
   */
  async function recordExport(rec: ExportRecord): Promise<void> {
    await exportHistory.addRecord(rec);
    void writeExportBatchField(rec);
  }

  return { exportHistory, staging, recordExport, resolveLastExportTime };
}

export { DEFAULT_EXPORT_DIR };
