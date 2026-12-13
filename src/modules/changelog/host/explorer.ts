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

import type { ModuleContext } from "../../../core/modules/contract.ts";
import type { LegacyChangelogHost } from "./types.ts";
import type { ChangelogAppPort } from "../public.ts";
import { ExplorerWordScanner } from "../ports/01/core/explorer-wordcount.ts";
import { UsageTracker } from "../ports/01/core/usage-tracker.ts";
import { ExplorerEnhance } from "../ports/01/ui/file-explorer-enhance.ts";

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
  void scanner.loadCache();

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
  });
  offs.push(() => app.vault.offref(renamed));
  const deleted = app.vault.on("delete", (file) => {
    if (file?.path?.endsWith(".md")) usage.remove(file.path);
  });
  offs.push(() => app.vault.offref(deleted));

  /** 增强开 → ensure + 首扫；关 → disable 并清实例。与旧 `applyExplorerEnhance()` 等价，但可随时调。 */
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
    // 逐文件回调必须去抖：scanAll 对每篇笔记回调一次，直接接 refresh 会把主线程冻住（旧注释原话）
    void scanner
      .scanAll(() => host.explorerEnhance?.scheduleRefresh())
      .then(() => host.explorerEnhance?.refresh())
      .catch((e: unknown) => {
        ctx.log(`文件浏览器字数扫描失败（装饰保留缓存值）：${e instanceof Error ? e.message : String(e)}`);
      });
  };

  apply();

  return {
    apply,
    dispose(): void {
      host.explorerEnhance?.disable();
      host.explorerEnhance = undefined;
      for (const off of offs) {
        try {
          off();
        } catch {
          /* 退出阶段忽略 */
        }
      }
      void usage.flush?.();
    },
  };
}
