// M3-84 · 01 诊断与使用日志 3 条 + 异常清理 2 条里的 4 条。
//
// 这一批不是"打开某个视图"，而是**三类不同的动作**，所以守点各不一样：
//   · `view-usage-frequency`：只读面板。真正的坑是 `usage-log.json` 写在哪 —— 旧件按
//     `plugin.manifest.dir`（插件目录）拼路径，合一里没有 manifest 句柄，改落 `cache/changelog/`（M3-44 起的缓存根）。
//   · `clean-anomalous-tags` / `-props`：**会真删用户笔记里的内容**（正文 #标签 / frontmatter 键）。
//     旧件靠 `metadataCache.getTags()` 拿全库标签表 —— 那是内部 API，门面缺了它不报错、只返回 `{}`，
//     面板会永远显示"暂无可疑项"（假功能）。M3-84 把 `getTags` 真开了。
//   · `copy-diagnostics-bundle`：纯只读拼文本 + 剪贴板。环境/规模/脱敏设置/最近错误四段，
//     不含笔记正文（这一条是"报障用"，写盘/改库都不做）。
//
// **没接的 `diagnose-view-switcher`**：它的实现是 `side-switcher.ts` 里的
// `registerSidebarViewSwitcher` + `diagnoseSwitcher`，而 side-switcher 静态 import `FunctionMenuModal`
// （38.8KB，依赖 modal-catalog / usage-log / menu-usage-order）。本仓明确把它排在 M3 收尾，
// 且它的产出（每个视图的「☰」头部卡条）正是 P3 统一头部外壳要重做的东西 —— 现在搬等于做两遍。
// 所以这条命令**不注册**，不造假入口；等 P3 一并接（台账已记）。

import { Notice, Platform } from "obsidian";
import { copyToClipboard } from "../../core/ui/clipboard.ts";
import type { ModuleContext } from "../../core/modules/contract.ts";
import type { LegacyChangelogHost } from "./host/types.ts";
import type { ChangelogEditorPort } from "./public.ts";
import { changelogCacheDir } from "../../core/paths/changelog-cache.ts";
import { ErrorLogManager } from "./ports/01/core/log.ts";
import { buildDiagnosticsReport } from "./ports/01/core/diagnostics.ts";

export interface ChangelogDiagnosticCommandSpec {
  id: string;
  name: string;
  run(host: LegacyChangelogHost, ctx: ModuleContext, editor?: ChangelogEditorPort): unknown;
}

/**
 * 使用频次的"伪插件"：旧件只读 `plugin.app.vault.adapter` 与 `plugin.manifest.dir`。
 * 路径语义要把住 —— `usageLogPath()` 拼 `${dir}/${USAGE_LOG_FILE}`，而 `changelogCacheDir()`
 * 返回的是库内相对路径，门面 adapter 也是直通原生（相对路径可用）。
 * **不传 `manifest.id` 也不会落错地方**，但留着便于日志里看出是哪个插件写的。
 */
function usagePlugin(host: LegacyChangelogHost) {
  return {
    app: host.app,
    manifest: { dir: changelogCacheDir(), id: "obsidian-workbench" },
  };
}

/** 诊断包里的平台串：旧件的四行三元表达式，原样搬语义 */
function platformLabel(): string {
  if (Platform.isMobile) {
    return Platform.isIosApp ? "ios / 移动端" : Platform.isAndroidApp ? "android / 移动端" : "mobile / 移动端";
  }
  return Platform.isMacOS
    ? "macos / 桌面端"
    : Platform.isWin
      ? "windows / 桌面端"
      : Platform.isLinux
        ? "linux / 桌面端"
        : "未知 / 桌面端";
}

export const CHANGELOG_DIAGNOSTIC_COMMANDS: readonly ChangelogDiagnosticCommandSpec[] = [
  {
    id: "view-usage-frequency",
    name: "更好的仓库：查看使用频次",
    async run(host) {
      // UI 件一律命令体内动态 import（.tsx / 依赖 DOM 的件静态导入会在 node 测试期炸）
      const { UsageLogModal } = await import("./ports/01/ui/usage-log-modal.ts");
      new UsageLogModal(host.app as never, usagePlugin(host) as never).open();
    },
  },
  {
    id: "copy-diagnostics-bundle",
    name: "更好的仓库：复制诊断包（报障用）",
    async run(host) {
      try {
        const all = host.app.vault.getAllLoadedFiles();
        let totalBytes = 0;
        for (const f of all) {
          const size = (f as { stat?: { size?: number } }).stat?.size;
          if (typeof size === "number") totalBytes += size;
        }
        const folders = all.filter((f) => (f as { children?: unknown }).children !== undefined).length;
        const report = buildDiagnosticsReport({
          env: {
            pluginId: host.manifest?.id ?? "unknown",
            pluginVersion: host.manifest?.version ?? "unknown",
            obsidianVersion: String((host.app as { apiVersion?: string | number }).apiVersion ?? ""),
            platform: platformLabel(),
            isMobile: Platform.isMobile,
            vaultName: host.app.vault.getName(),
          },
          scale: {
            markdownFiles: host.app.vault.getMarkdownFiles().length,
            folders,
            totalBytes,
          },
          // 脱敏口径沿用旧件：整份 settings 交给生成器，由它只挑白名单字段（见 docs/104 引用）
          settings: host.settings as unknown as Record<string, unknown>,
          errors: ErrorLogManager.getInstance().getAll(),
          now: new Date().toLocaleString(),
        });
        await copyToClipboard(report);
        new Notice(`诊断包已复制（${report.length} 字符，不含笔记正文）。直接粘贴给作者即可。`, 8000);
      } catch (e) {
        console.error("[diagnostics] 生成诊断包失败:", e);
        new Notice("生成诊断包失败，详情见控制台。");
      }
    },
  },
  {
    id: "clean-anomalous-tags",
    name: "更好的仓库：清理异常标签（过长 / 含标点 / 只出现一次）",
    async run(host) {
      const { TagCleanModal } = await import("./ports/01/ui/tag-clean-modal.ts");
      new TagCleanModal(host.app as never, host as never, "tag").open();
    },
  },
  {
    id: "clean-anomalous-props",
    name: "更好的仓库：清理异常属性（过长 / 含标点 / 疑似自动生成 / 只出现一次）",
    async run(host) {
      const { TagCleanModal } = await import("./ports/01/ui/tag-clean-modal.ts");
      new TagCleanModal(host.app as never, host as never, "property").open();
    },
  },
];

/**
 * 注册进插件生命周期。走 `editor.registerCommand` 通道（M3-50 起它就是"插件级注册动作的唯一出口"）。
 * 通道缺失时**不静默跳过**：记一条日志说明少了几条，否则"命令面板里搜不到"无从查起。
 */
export function registerChangelogDiagnosticCommands(
  host: LegacyChangelogHost,
  ctx: ModuleContext,
  editor?: ChangelogEditorPort,
): void {
  if (!editor) {
    ctx.log(`诊断与清理命令未注册（编辑器通道缺失，${CHANGELOG_DIAGNOSTIC_COMMANDS.length} 条）`);
    return;
  }
  for (const spec of CHANGELOG_DIAGNOSTIC_COMMANDS) {
    editor.registerCommand({
      id: spec.id,
      name: spec.name,
      callback: () => {
        void Promise.resolve(spec.run(host, ctx, editor)).catch((e) => {
          console.error(`[changelog] ${spec.id} 失败:`, e);
          new Notice(`执行失败：${spec.id}（详情见控制台）`);
        });
      },
    });
  }
}
