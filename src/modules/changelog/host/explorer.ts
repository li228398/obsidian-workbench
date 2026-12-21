// M3-89 · 01 的原生文件浏览器增强 + 使用轨迹采集（合一版接线）。
//
// 旧主类里这三件是 at onload 造、onunload 收的（`main.ts:229-232` 声明、`336-355` 造与事件、
// `505` 开增强、`2856-2876` enable/apply）。搬迁件 `ui/file-explorer-enhance.ts` 是**字节一致**的，
// 它直接读 `plugin.wordScanner` / `plugin.usage` / `plugin.settings.explorerXxx`，
// 所以这里只做"接线"，一行都不改搬迁件：
//   · 两件依赖挂到宿主上（`host.wordScanner` / `host.usage`），生命周期由本文件收；
//   · 八个设置键的读时现算投影在 `settings-section.bindSettingsProjection`（改设置立刻生效）；
//   · 设置变更由 `apply()` 处理：总开关关→disable 并清实例；开→首建并扫全库，已建→refresh。
//
// 与旧实现的一处**有意差异**：旧代码把"增强开不开"在启动时判一次就定死；这里 `apply()` 可以随时被设置页调用，
// 用户不必重载插件。
//
// 启动性能（2026-12-21 · C-03）：字数缓存先 await 读完再决定是否扫描；扫描延迟到 1.2s 后空闲执行，
// 不等 vault ready（0 篇）时绝不扫描/写回；同一时刻只允许一轮扫描/重试，取消逐篇 refresh 与重复 5s 预热。

import type { ModuleContext } from "../../../core/modules/contract.ts";
import type { LegacyChangelogHost } from "./types.ts";
import type { ChangelogAppPort } from "../public.ts";
import { ExplorerWordScanner } from "./explorer-wordcount-scanner.ts";
import { UsageTracker } from "../ports/01/core/usage-tracker.ts";
import { ExplorerEnhance } from "../ports/01/ui/file-explorer-enhance.ts";
import {
  syncTrueWords,
  setTrueWords,
  removeTrueWords,
} from "../../../core/util/word-count.ts";

export interface ExplorerController {
  /** 设置页改了这组里的任意键：重判开关（关→销毁、开→首建/刷新） */
  apply(): void;
  /** 卸载：停增强、退订三条 usage 事件、把 usage 的内存落盘 */
  dispose(): void;
}

/**
 * 装配并返回控制器。**调用点必须在 `bindSettingsProjection` 之后**：
 * 增强的 `enable()` 一进去就 `recompute()`，读的是投影后的 `settings.explorerEnhance`。
 */
export function installExplorer(
  host: LegacyChangelogHost,
  ctx: ModuleContext,
  app: ChangelogAppPort,
): ExplorerController {
  // ── 依赖两件 ──
  const scanner = new ExplorerWordScanner(app as never);
  host.wordScanner = scanner;
  // 字数缓存就绪后同步进真字数 registry（core/util/word-count），全插件同步调用面同源
  const cacheReady = scanner
    .loadCache()
    .then(() => {
      syncTrueWords(scanner.getMap());
      host.explorerEnhance?.refresh();
    })
    .catch(() => undefined);

  const usage = new UsageTracker(app as never);
  host.usage = usage;
  // 开关先按当前设置定，再 load（load 只读盘，不依赖 enabled；先定是为了加载期间的事件也不白记）
  usage.setEnabled(host.settings.usageTrack !== false);
  void usage.load().then(() => usage.setEnabled(host.settings.usageTrack !== false));

  // usage 的三条事件（旧 `main.ts:343-356`）：file-open 记一次、rename 迁移、delete 删
  const offs: Array<() => void> = [];
  const opened = app.workspace.on("file-open", (file) => {
    const f = file as { path?: string; extension?: string } | null;
    if (f?.path && f.extension === "md") usage.record(f.path);
  });
  offs.push(() => app.workspace.offref(opened));
  const renamed = app.vault.on("rename", (file, oldPath) => {
    if (file?.path?.endsWith(".md") && oldPath) usage.rename(oldPath, file.path);
    // 字数缓存随路径迁移（2026-12-15 口径统一）：旧路径作废，新路径增量补扫
    if (oldPath) {
      scanner.remove(oldPath);
      removeTrueWords(oldPath);
    }
    if (file?.path?.endsWith(".md")) void updateOneOf(file as never);
  });
  offs.push(() => app.vault.offref(renamed));
  const deleted = app.vault.on("delete", (file) => {
    if (file?.path?.endsWith(".md")) usage.remove(file.path);
    scanner.remove(file.path);
    removeTrueWords(file.path);
  });
  offs.push(() => app.vault.offref(deleted));
  // 编辑后字数保鲜（2026-12-15 口径统一）：debounce 增量重算，只动被编辑的那一篇
  const modTimers = new Map<string, number>();
  const modified = app.vault.on("modify", (file) => {
    const f = file as { path?: string; extension?: string } | null;
    const p = f?.path;
    if (!p || f?.extension !== "md") return;
    const prev = modTimers.get(p);
    if (prev) window.clearTimeout(prev);
    modTimers.set(
      p,
      window.setTimeout(() => {
        modTimers.delete(p);
        void updateOneOf(file as never);
      }, 800),
    );
  });
  offs.push(() => app.vault.offref(modified));

  /** 单文件增量重算并同步 registry。 */
  const updateOneOf = async (file: { path: string; stat?: { mtime?: number } }): Promise<void> => {
    try {
      await cacheReady;
      const tfile = app.vault.getAbstractFileByPath(file.path) as { stat?: { mtime?: number } } | null;
      const content = await (app.vault as { cachedRead?: (f: unknown) => Promise<string> }).cachedRead?.(
        app.vault.getAbstractFileByPath(file.path),
      );
      if (content === undefined) return;
      await scanner.updateOne(file.path, content, file.stat?.mtime ?? tfile?.stat?.mtime ?? Date.now());
      setTrueWords(file.path, scanner.get(file.path));
    } catch {
      /* 缓存保鲜失败不致命，下次 scanAll 归真 */
    }
  };

  /** 全库扫描是否已发起（apply 首扫与开机预热二选一，别重复扫） */
  let scanStarted = false;
  let scanScheduled = false;
  let disposed = false;
  let scanTimer: number | null = null;
  let retryTimer: number | null = null;
  let retries = 0;

  const countMd = (): number => {
    try {
      const files = (app.vault as { getFiles?: () => Array<{ extension?: string }> }).getFiles?.() ?? [];
      return files.filter((f) => f.extension === "md").length;
    } catch {
      return 0;
    }
  };

  /** 启动/首建扫描：等缓存读完 + 延迟空闲；vault 未就绪（0 篇）时短退避重试，不写空缓存。 */
  const scheduleScan = (delay: number): void => {
    if (disposed || scanStarted || scanScheduled) return;
    scanScheduled = true;
    scanTimer = window.setTimeout(() => {
      scanTimer = null;
      scanScheduled = false;
      void cacheReady
        .then(async () => {
          if (disposed || scanStarted) return;
          if (countMd() === 0 && retries < 12) {
            retries++;
            retryTimer = window.setTimeout(() => {
              retryTimer = null;
              scheduleScan(0);
            }, 1200);
            return;
          }
          if (countMd() === 0) return;
          scanStarted = true;
          try {
            const n = await scanner.scanAll();
            if (n > 0 && !disposed) {
              syncTrueWords(scanner.getMap());
              host.explorerEnhance?.refresh();
            }
          } catch (e) {
            ctx.log(`文件浏览器字数扫描失败（装饰保留缓存值）：${e instanceof Error ? e.message : String(e)}`);
          }
        })
        .catch(() => undefined);
    }, delay);
  };

  /** 增强开 → ensure + 延迟空闲首扫；关 → disable 并清实例。与旧 `applyExplorerEnhance()` 等价，但可随时调。 */
  const apply = (): void => {
    const on = host.settings.explorerEnhance !== false;
    usage.setEnabled(host.settings.usageTrack !== false);
    if (!on) {
      host.explorerEnhance?.disable();
      host.explorerEnhance = undefined;
      return;
    }
    if (host.explorerEnhance) {
      host.explorerEnhance.refresh();
      return;
    }
    const enh = new ExplorerEnhance(host as never);
    host.explorerEnhance = enh;
    enh.enable();
    scheduleScan(1200);
  };

  apply();

  // 开机预热：增强关闭时也让书架/标签树/知识地图等同步调用面命中真字数；
  // 与 apply 共用 scanStarted/scanScheduled，不会重复扫。
  window.setTimeout(() => scheduleScan(0), 5000);

  return {
    apply,
    dispose(): void {
      disposed = true;
      if (scanTimer !== null) window.clearTimeout(scanTimer);
      if (retryTimer !== null) window.clearTimeout(retryTimer);
      scanTimer = null;
      retryTimer = null;
      host.explorerEnhance?.disable();
      host.explorerEnhance = undefined;
      for (const t of modTimers.values()) window.clearTimeout(t);
      modTimers.clear();
      for (const off of offs) {
        try {
          off();
        } catch {
          /* 退出阶段忽略 */
        }
      }
      void scanner.flush?.().catch(() => undefined);
      void usage.flush?.();
    },
  };
}