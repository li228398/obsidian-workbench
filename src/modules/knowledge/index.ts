// 知识花园模块 · 模块壳（M1-1 / M3-23 起接 02 的 React 搬迁件）
// 业务代码逐字节复制进 ports/02/，这里只做三件事：造假插件（host.ts）、注册视图、记账。
// React 根只在视图 onOpen 里创建（LighthouseSidebarViewWrapper.render），
// 别在 onload 里提前 createRoot —— 那是 02 原仓的纪律，照旧。

import type { WorkspaceLeaf } from "obsidian";
import { Notice } from "obsidian";
// ---- 卸载期要收的东西（M3-74）：全部沿用 legacy 的服务入口，不自造清理顺序 ----
import { getDwellService, initDwellService } from "./ports/02/core/dwell.ts";
import { getMemoryService, initMemoryService } from "./ports/02/services/memoryService.ts";
import { getCacheManager } from "./ports/02/core/storage.ts";
import { forceSave } from "./ports/02/core/memory/analyticsStorage.ts";
import { onHighlightChange } from "./ports/02/services/changeBus.ts";
import { getStyleManager } from "./ports/02/services/styleManager.ts";
import { removeCardLayout } from "./ports/02/services/cardLayoutStyles.ts";
import { cancelScheduledMirror } from "./ports/02/services/mirrorExport.ts";
import { exportMirrorNow } from "./ports/02/services/mirrorExportRunner.ts";
import { cancelIdleExport, publishSnapshot, readAppMirrorStatus, scheduleIdleExport } from "./ports/02/cache/snapshotPublisher.ts";
import type { Plugin } from "obsidian";
import {
  KNOWLEDGE_SETTINGS_SECTION,
  KNOWLEDGE_SETTING_PROJECTIONS,
  setAppMirrorTriggers,
  setThemeManagementTrigger,
} from "./settings-section.ts";
import { configureTagNamespaces, parseTagRootsInput } from "./ports/02/core/tagNamespace.ts";
import type { SettingsSection } from "../../core/settings/types.ts";
import { MODULE_LABEL, MODULE_ORDER, type ModuleContext, type WorkbenchModule } from "../../core/modules/contract.ts";
import { createLegacyKnowledgeHost, CALLOUT_STYLE_ID } from "./host.ts";
import type { KnowledgeServices } from "./public.ts";
import { registerKnowledgeCommands, runAddBlock, runCreateHighlightAlias } from "./commands.ts";
import { appendIdeaWithPort, projectNameOf } from "./ports/02/components/writing-desk/longform/capture.ts";
import { loadLongformState } from "./ports/02/components/writing-desk/longform/store.ts";
import { promptTextModal } from "./ports/02/utils/promptModal.ts";
import { registerMarkdownProcessors } from "./ports/02/components/MarkdownProcessors.ts";
import { updateCalloutStyles } from "./ports/02/services/CalloutStyles.ts";
import { applyCardSkins, removeCardSkins } from "./ports/02/services/cardSkinStyles.ts";
import { getReferenceCounts } from "./ports/02/services/referenceService.ts";
import { LighthouseSidebarViewWrapper } from "./ports/02/views/LighthouseSidebarView/index.tsx";
import { FriendViewWrapper } from "./ports/02/views/FriendView/index.tsx";
import { StatsViewWrapper } from "./ports/02/views/StatsView/index.tsx";
import { StarMapViewWrapper } from "./ports/02/views/StarMapView/index.tsx";
import { RecycleBinViewWrapper } from "./ports/02/views/RecycleBinView/index.tsx";
import { FlomoViewWrapper } from "./ports/02/views/FlomoView/index.tsx";
import { HighlightBlocksView } from "./ports/02/views/HighlightBlocksView/index.tsx";
import { SidebarViewWrapper } from "./ports/02/views/SidebarView/index.tsx";
import { ReferenceManagerViewWrapper } from "./ports/02/views/ReferenceManagerView/index.tsx";
import { MemoryEcoViewWrapper } from "./ports/02/views/MemoryEcoView/index.tsx";
import { GrowthTrajectoryViewWrapper } from "./ports/02/views/GrowthTrajectoryView/index.tsx";
import { FieldManorViewWrapper } from "./ports/02/views/FieldManorView/index.tsx";
import { MineViewWrapper } from "./ports/02/views/MineView/index.tsx";
import { WritingDeskViewWrapper } from "./ports/02/views/WritingDeskView/index.tsx";
import { OrganizeDeskViewWrapper } from "./ports/02/views/OrganizeDeskView/index.tsx";
import { BrowseViewWrapper } from "./ports/02/views/BrowseView/index.tsx";
import { HealthCenterViewWrapper } from "./ports/02/views/HealthCenterView/index.tsx";

let disposers: Array<() => void> = [];

/** 当前这次 onload 造出来的宿主，卸载时要按它收尾（onunload 拿不到 onload 的局部变量） */
let activeHost: ReturnType<typeof createLegacyKnowledgeHost> | null = null;

/** M3-88：启动后 30s 的那次「先合并再导快照」，卸载时必须能取消（否则关掉插件还会写一次盘） */
let startupExportTimer: ReturnType<typeof setTimeout> | null = null;
/** 引用计数全库扫描延后到启动后空闲执行（2026-12-21 · C-01） */
let recountTimer: ReturnType<typeof setTimeout> | null = null;

/** 知识模块注册的 React 视图类型（收到 changeBus 广播时统一调用 refresh 重取最新 blocks） */
const KNOWLEDGE_REACT_VIEW_TYPES = new Set<string>([
  'lighthouse-sidebar-view', 'friend-view', 'stats-view', 'star-map-view', 'recycle-bin-view',
  'flomo-view', 'memoria-view', 'highlight-blocks-view', 'highlight-blocks-sidebar-view',
  'reference-manager-view', 'memory-eco-view', 'growth-trajectory-view', 'field-manor-view',
  'mine-view', 'writing-desk-view', 'organize-desk-view', 'browse-view', 'health-center-view',
]);

/**
 * M3-88 · 把内核设置桶的两个「对外通道」开关投影进 02 的 settings。
 *
 * 02 的搬迁件只认 `plugin.settings.xxx`（`mirrorExport.ts` 判开关、`snapshotPublisher` 读
 * `snapshotIdleMinutes`），所以这里做**读时投影**而不是去改搬迁件：
 *   · 权威值 = 内核 `modules.knowledge.mirror-export` / `snapshot-offline-auto-export`
 *   · `host.settings` 里的同名字段 = 本次 onload 的副本，设置变化时由 `onSettingsChanged` 再投影一次
 */
function projectChannelSettings(
  ctx: ModuleContext,
  host: ReturnType<typeof createLegacyKnowledgeHost>,
): void {
  try {
    host.settings.mirrorExportEnabled = ctx.settings.get<boolean>("mirror-export") === true;
    host.settings.snapshotAutoExport = ctx.settings.get<boolean>("snapshot-offline-auto-export") !== false;
  } catch (e) {
    ctx.log(`对外通道开关投影失败（镜像按关闭、离线包按开启继续）：${e instanceof Error ? e.message : String(e)}`);
  }
  // 2026-12-27：其余常用设置项按投影表覆盖到 02 运行时 settings；只在用户显式保存过时覆盖，
  // 未显式保存时保留旧 pluginSettings 桶里的值，避免把旧库已有配置冲成默认。
  for (const [key, spec] of Object.entries(KNOWLEDGE_SETTING_PROJECTIONS)) {
    try {
      if (ctx.settings.has && !ctx.settings.has(key)) continue;
      const raw = ctx.settings.get<unknown>(key);
      const value =
        spec.kind === "list"
          ? Array.isArray(raw)
            ? raw.map((x) => String(x))
            : parseTagRootsInput(String(raw ?? ""))
          : spec.kind === "number"
            ? Number(raw)
            : spec.kind === "boolean"
              ? raw === true
              : String(raw ?? "");
      if (spec.kind === "number" && !Number.isFinite(value)) continue;
      (host.settings as unknown as Record<string, unknown>)[spec.field] = value;
    } catch (e) {
      ctx.log(`设置项 ${key} 投影失败（沿用旧值）：${e instanceof Error ? e.message : String(e)}`);
    }
  }
  // 延迟导出分钟数限制在 1–120（防旧数据 / 手工改 data.json 写入 0 或超大值导致永不导出 / 长时间不导出）
  const idle = Number((host.settings as unknown as Record<string, unknown>).snapshotIdleMinutes);
  (host.settings as unknown as Record<string, unknown>).snapshotIdleMinutes =
    !Number.isFinite(idle) || idle < 1 ? 10 : Math.min(120, Math.round(idle));
}

/** 设置页「打开主题管理」按钮 + 模态内调整设置时回写内核设置桶。 */
function bindSettingsIntegration(ctx: ModuleContext, host: ReturnType<typeof createLegacyKnowledgeHost>): void {
  // 溪流与地层模态内的「每轮抽取数」步进器：同步写内核 modules.knowledge.stream-count，
  // 否则设置页还会显示旧值；写入后由模态自己 saveSettings() 落盘 02 状态桶。
  (host as unknown as { saveProjectedSetting?: (key: string, value: unknown) => Promise<void> }).saveProjectedSetting =
    async (key: string, value: unknown) => {
      try {
        await ctx.settings.set(key, value);
      } catch (e) {
        ctx.log(`设置项 ${key} 回写失败（仅本次会话生效）：${e instanceof Error ? e.message : String(e)}`);
      }
    };
  setThemeManagementTrigger(() => {
    const host = activeHost;
    if (!host) return;
    void import("./modals/inbox-modal.tsx")
      .then((m) => {
        m.openThemeManagementModal({
          app: host.app,
          blocks: host.blocks,
          settings: host.settings,
          createTheme: (name, color, templateId) => host.createTheme(name, color, templateId),
          updateThemeColor: (name, color) => host.updateThemeColor(name, color),
          updateThemeSkin: (name, scope, skinId) => host.updateThemeSkin(name, scope, skinId),
          updateGlobalSkin: (scope, skinId) => host.updateGlobalSkin(scope, skinId),
          renameTheme: (oldName, newName) => host.renameTheme(oldName, newName),
          deleteTheme: (name) => host.deleteTheme(name),
        });
      })
      .catch((e) => ctxLogThemeOpenError(e));
  });
  // 2026-12-27 v0.9.1 · 设置页「高亮块 App」区两个按钮：立即导出 / 查看镜像状态
  setAppMirrorTriggers({
    exportNow: async () => {
      const host = activeHost;
      if (!host) {
        new Notice("插件还在加载，请稍后再点「立即导出 App 镜像」");
        return;
      }
      await host.exportSnapshot();
    },
    checkStatus: async () => {
      const host = activeHost;
      if (!host) {
        new Notice("插件还在加载，请稍后再查看 App 镜像状态");
        return;
      }
      await showAppMirrorStatus(host);
    },
  });
}

/** 设置页「查看状态」：只读 snapshot.meta.json（缺失时退回解析 snapshot.json），不写盘。 */
async function showAppMirrorStatus(host: ReturnType<typeof createLegacyKnowledgeHost>): Promise<void> {
  try {
    const st = await readAppMirrorStatus(host as unknown as Plugin);
    if (!st.snapshotExists && !st.metaExists) {
      new Notice("还没有导出过 App 镜像：点「立即导出 App 镜像」生成「高亮块镜像/snapshot.json」。");
      return;
    }
    const sizeMb = st.bytes > 0 ? `${(st.bytes / 1048576).toFixed(2)} MB` : "体积未知";
    const ageMs = st.generatedAt ? Math.max(0, Date.now() - st.generatedAt) : 0;
    const ageTxt = !st.generatedAt
      ? "生成时间未知"
      : ageMs < 60_000
        ? "刚刚生成"
        : ageMs < 3_600_000
          ? `${Math.max(1, Math.round(ageMs / 60_000))} 分钟前生成`
          : ageMs < 86_400_000
            ? `${Math.round(ageMs / 3_600_000)} 小时前生成`
            : `${Math.round(ageMs / 86_400_000)} 天前生成`;
    const parts = [`${st.blockCount} 块`, `${st.docCount} 篇`, sizeMb];
    if (st.includeDocs === true) parts.push("含精简正文");
    else if (st.includeDocs === false) parts.push("未含精简正文");
    parts.push(ageTxt);
    if (st.pluginVersion) parts.push(`插件 v${st.pluginVersion}`);
    if (st.libraryIncluded === true) {
      const mods = [`全库 ${st.libraryDocs} 篇`];
      if (st.favoriteCount) mods.push(`喜欢 ${st.favoriteCount}`);
      if (st.outlineCount) mods.push(`大纲 ${st.outlineCount}`);
      if (st.reverseCreation) mods.push("创作摘要");
      if (st.pluginUsage) mods.push("插件使用概况");
      parts.push(mods.join(" / "));
    } else if (st.libraryIncluded === false) {
      parts.push("旧版镜像未含全库与收藏（重新导出即可补齐）");
    }
    if (st.warningCount > 0) parts.push(`${st.warningCount} 条导出提示`);
    new Notice(`App 镜像：${parts.join(" · ")}。导出后到 App 点「刷新 / 重新扫描」读取。`, 8000);
  } catch (e) {
    new Notice("查看 App 镜像状态失败，详见运行日志");
    console.error("[工作台] 查看 App 镜像状态失败：", e);
  }
}

function ctxLogThemeOpenError(e: unknown): void {
  console.error("[工作台] 打开主题管理面板失败：", e);
  new Notice("主题管理面板打开失败，详见控制台");
}

/**
 * 02 的卸载收尾（`main.tsx:4367-4424` 那一段的合一版）。
 *
 * 顺序照 legacy：先停统计、再关缓存、再强制落盘、最后摘样式/版式/镜像/皮肤。
 * 每一步单独 try —— legacy 的原注释写得很清楚：`shutdown` 一旦抛错，后面几项会被整段
 * 跳过，热重载后旧实例残留、新实例注册不上。所以这里**任何一步失败都不许中断后面的**。
 */
async function teardownLegacyServices(host: ReturnType<typeof createLegacyKnowledgeHost> | null): Promise<void> {
  // 1. 停留时长统计：结算并落盘后停止监听
  try {
    getDwellService()?.stop();
  } catch {
    /* 退出阶段忽略 */
  }
  // 2. 关闭缓存系统（周期惰性同步的 flushAll 在这里落盘）
  try {
    await getCacheManager()?.shutdown();
  } catch {
    /* 退出阶段忽略 */
  }
  // 3. 记忆森林/小镇居民：补上 BATCH_SAVE_DELAY(3s) 防抖窗口外的丢失（崩溃/强退最多丢 3s）
  if (host) {
    try {
      await forceSave(host.app as never);
    } catch {
      /* 退出阶段忽略 */
    }
  }
  // 4. 移除动态主题样式（含生态视图与 callout 元样式两组注入）
  try {
    getStyleManager()?.removeStyles({ includeInjected: true });
  } catch {
    /* 退出阶段忽略 */
  }
  // 4b. 合一自造的 callout 主题样式节点（`<style id="hb-callout-theme-style">`）。
  // legacy 没有这个 id（它的主题样式走 styleManager 的 `highlight-blocks-dynamic-styles`），
  // 所以 styleManager.removeStyles 的 includeInjected 清单里不含它 —— 不显式摘就会留到重启。
  try {
    document.getElementById(CALLOUT_STYLE_ID)?.remove();
  } catch {
    /* 无 DOM 环境（单测）忽略 */
  }
  // 5. 移除卡片版式样式与 body 作用域 class/data 属性
  try {
    removeCardLayout();
  } catch {
    /* 退出阶段忽略 */
  }
  // 6. 镜像：清掉还没触发的 2s 去抖，禁用后不再写镜像目录
  if (host) {
    try {
      cancelScheduledMirror(host);
    } catch {
      /* 退出阶段忽略 */
    }
  }
  // 6b. 离线包（M3-88）：取消 10 分钟空闲导出与启动后 30s 的首导。
  // 不清的话，禁用插件后计时器仍会到点写一次 `.hb-mirror/`（用户以为已经关了）。
  try {
    cancelIdleExport();
  } catch {
    /* 退出阶段忽略 */
  }
  if (startupExportTimer !== null) {
    try {
      clearTimeout(startupExportTimer);
    } catch {
      /* 退出阶段忽略 */
    }
    startupExportTimer = null;
  }
  if (recountTimer !== null) {
    try {
      clearTimeout(recountTimer);
    } catch {
      /* 退出阶段忽略 */
    }
    recountTimer = null;
  }
  // 7. 卡片皮肤（M3-56 就接了，位置照 legacy 放在最后）
  try {
    removeCardSkins();
  } catch {
    /* 无 DOM 环境（单测/冒烟）本来就什么都没挂，忽略 */
  }
}

export function createKnowledgeModule(services: KnowledgeServices): WorkbenchModule {
  return {
    id: "knowledge",
    label: MODULE_LABEL.knowledge,
    order: MODULE_ORDER.knowledge,
    /**
     * M3-88：02 的第一个统一设置区（只两项，都是**已经有写盘动作、却一直没有入口**的开关）。
     * 声明放在 `settings-section.ts`，避免单测为了数设置项把 20 个 React 视图拖进进程。
     */
    settingsSection(): SettingsSection {
      // 主题管理按钮的 action 通过 setThemeManagementTrigger 注入（单测只读声明、不触发模态）
      return KNOWLEDGE_SETTINGS_SECTION;
    },
    /**
     * M3-88：设置项落地。`core/settings` 只落盘，真正的副作用在这里：
     *   · 打开镜像 → 立刻写一次 `.hb-mirror`（否则用户要等下次编辑才见到目录）；
     *   · 关掉离线包自动导出 → 取消已排队的空闲导出。
     * 文案照 legacy `settings/SettingTab.tsx:668-679`，分片数与体积现算。
     */
    async onSettingsChanged(key: string, value: unknown): Promise<void> {
      const host = activeHost;
      if (!host) return;

      const projection = KNOWLEDGE_SETTING_PROJECTIONS[key];
      if (projection) {
        let next =
          projection.kind === "list"
            ? Array.isArray(value)
              ? value.map((x) => String(x))
              : parseTagRootsInput(String(value ?? ""))
            : projection.kind === "number"
              ? Number(value)
              : projection.kind === "boolean"
                ? value === true
                : String(value ?? "");
        if (projection.kind === "number" && !Number.isFinite(next)) return;
        if (projection.field === "snapshotIdleMinutes") next = Math.min(120, Math.max(1, Math.round(next as number)));
        (host.settings as unknown as Record<string, unknown>)[projection.field] = next;
        if (projection.field === "tagNamespaceRoots") {
          // 展示层配置立即生效，并刷新所有已打开的知识花园视图（React 卡片 / 标签树 / 学院）
          try {
            configureTagNamespaces(next);
          } catch {
            /* 配置应用失败时保持旧前缀，不阻塞保存；后续打开视图会重新按配置应用 */
          }
        }
        await host.saveSettings();
        if (projection.field === "archiveRetentionDays") {
          try {
            const keep = Number(next);
            if (Number.isFinite(keep) && keep > 0) {
              getDwellService()?.setRetentionDays(keep);
              getMemoryService()?.setRetentionDays?.(keep);
            }
          } catch {
            /* 统计服务未初始化时忽略 */
          }
        }
        if (
          projection.field === "showSidebar" ||
          projection.field === "viewMode" ||
          projection.field === "showRelativeTime" ||
          projection.field === "defaultSort" ||
          projection.field === "frontlineAutoOpen" ||
          projection.field === "enableIncrementalScan" ||
          projection.field === "recycleCleanupDays" ||
          projection.field === "tagNamespaceRoots"
        ) {
          try {
            await host.updateViews();
          } catch {
            /* 视图刷新失败不影响设置已保存 */
          }
        }
        // v0.9.1 · App 镜像「是否导出精简正文」切换后，自动导出开着就立刻按新口径重导一次，
        // 避免 App 要等下一次编辑 / 重启 30 秒才看到文档页变化。
        if (projection.field === "snapshotIncludeDocs" && host.settings.snapshotAutoExport !== false) {
          try {
            await publishSnapshot(host as unknown as Plugin, { includeDocs: next === true });
            new Notice(
              next === true
                ? "已按新设置重新导出 App 镜像：包含文档精简正文"
                : "已按新设置重新导出 App 镜像：仅块与上下文，不含精简正文",
            );
          } catch (e) {
            console.error("[工作台] 切换精简正文后重导 App 镜像失败：", e);
            new Notice("设置已保存，但 App 镜像重导失败；可点「立即导出 App 镜像」重试");
          }
        }
        return;
      }

      if (key === "mirror-export") {
        const on = value === true;
        host.settings.mirrorExportEnabled = on;
        await host.saveSettings();
        if (!on) {
          new Notice("旧版外部索引已关闭（已生成的 .hb-mirror 保留，可手动删除）");
          return;
        }
        // `exportMirrorNow` 内部再判一次开关并取 adapter；拿不到就返回 null（不抛）
        const res = await exportMirrorNow(host as unknown as Plugin);
        if (res && !res.skipped) {
          new Notice(
            `旧版外部索引已开启：.hb-mirror 已写入 ${res.writtenShards} 个分片（约 ${Math.round(res.bytes / 1024)}KB）；高亮块 App 不读这份索引`,
          );
        } else if (res?.reason === "empty") {
          new Notice("旧版外部索引已开启：库里还没有高亮块，暂时没有可写的内容");
        } else {
          new Notice("旧版外部索引已开启：下次块数据保存时写入 .hb-mirror");
        }
        return;
      }

      if (key === "snapshot-offline-auto-export") {
        host.settings.snapshotAutoExport = value !== false;
        await host.saveSettings();
        if (value === false) {
          cancelIdleExport();
          new Notice("App 镜像自动导出已关闭（仍可点「立即导出 App 镜像」或运行命令「导出 · 离线阅读包」）");
        } else {
          // 打开即补一次，不必等 30s 首导或下一次编辑
          void publishSnapshot(host as unknown as Plugin).catch(() => {
            /* 静默：导出失败下一次会补 */
          });
        }
      }
    },
    async onload(ctx: ModuleContext): Promise<void> {
      disposers = [];

      // 02 搬迁件的宿主：`app` 是装配根造的白名单门面，`settings`/`blocks` 先只读（见 host.ts）
      const host = createLegacyKnowledgeHost(ctx, services);
      activeHost = host;
      bindSettingsIntegration(ctx, host);

      // 2026-12-30：changeBus 原先只有 emit、没有任何订阅方 —— 打开中的 React 视图拿到的是
      // 挂载时的 plugin.blocks 快照；后台重扫/编辑/同步计划引用后，界面仍显示旧数据甚至空态，
      // 用户体感就是「要点一次重载才出来」。这里统一让知识类视图（含大河田野）重渲染拿最新 blocks。
      try {
        const offHighlightChange = onHighlightChange(() => {
          try {
            services.appPort.workspace.iterateAllLeaves((leaf: unknown) => {
              const view = (leaf as { view?: { getViewType?: () => string; refresh?: () => unknown } } | null)?.view;
              if (!view || typeof view.refresh !== 'function') return;
              const type = typeof view.getViewType === 'function' ? view.getViewType() : '';
              if (KNOWLEDGE_REACT_VIEW_TYPES.has(type)) {
                try { void view.refresh(); } catch (e) { ctx.log(`视图刷新失败（${type}）：${e instanceof Error ? e.message : String(e)}`); }
              }
            });
          } catch (e) {
            ctx.log(`变更广播刷新视图失败：${e instanceof Error ? e.message : String(e)}`);
          }
        });
        disposers.push(offHighlightChange);
      } catch (e) {
        ctx.log(`变更订阅挂载失败：${e instanceof Error ? e.message : String(e)}`);
      }

      // M3-88：先把两个对外通道开关投影进 host.settings，**早于 loadBlocks** ——
      // `saveBlockData` 内部会 `scheduleMirrorExport(plugin, blocks)`，开关晚一步就白挂一次。
      projectChannelSettings(ctx, host);
      // 启动即把命名空间前缀推给展示层：未显式保存过设置项时沿用旧 pluginSettings 里的数组
      try {
        configureTagNamespaces(host.settings.tagNamespaceRoots);
      } catch (e) {
        ctx.log(`标签命名空间前缀初始化失败（按默认「高亮块」展示）：${e instanceof Error ? e.message : String(e)}`);
      }

      // 2026-12-17 · 深度融合：把「实际使用情况」的两条采集链路接活。
      // 合一后既没人调 initMemoryService（collect/review/export 等事件全是空转的 ?.append），
      // 也没人调 initDwellService（视图停留 0 记录）→ 使用概况只能永远空态。
      // 两条链路都只写插件自己的 data/ 逐日聚合文件（各 180 天保留窗口），不新建其他缓存。
      try {
        const relDir = `${services.appPort.vault.configDir}/plugins/${services.manifest.id}`;
        initMemoryService(host.app as never, relDir);
        const dwell = initDwellService(host.app as never, relDir);
        const keep = Number((host.settings as { archiveRetentionDays?: number }).archiveRetentionDays);
        if (Number.isFinite(keep) && keep > 0) {
          dwell.setRetentionDays(keep);
          getMemoryService()?.setRetentionDays?.(keep);
        }
      } catch (e) {
        ctx.log(`使用概况采集启动失败（日历使用概况可能为空）：${e instanceof Error ? e.message : String(e)}`);
      }

      // M3-61：把运行期面交回装配根 —— 01 仍按旧插件习惯点查
      // `app.plugins.plugins['obsidian-highlight-blocks'].blocks`，别名层靠这份对象读到真数据。
      try {
        services.onRuntime?.(host);
      } catch (e) {
        ctx.log(`运行期面交接失败（01 的"已安装"判断会退回未装）：${e instanceof Error ? e.message : String(e)}`);
      }

      // M3-52 / A2-1：文档内渲染管线 + callout 皮肤。
      //
      // 这两步的顺序有讲究：**先注样式、再挂后处理器**。post processor 里会立刻读
      // `--hb-skin-*` / `--hb-theme-color` 这组变量画卡片，样式晚到一帧就会先闪一遍裸 callout。
      //
      // 皮肤是「变量定义」（ports/02/core/cardSkins.ts，M3-2x 就搬进来了），
      // CalloutStyles 是「变量消费」（把 `--callout-padding` / `--hb-skin-*` 写进动态 <style>）。
      // 之前只有前者没有后者，等于**有壳无骨**：cardSkins 462 行没有一个消费方。
      try {
        updateCalloutStyles(host.settings.themes ?? [], CALLOUT_STYLE_ID);
      } catch (e) {
        ctx.log(`callout 皮肤注入失败（按原生外观继续）：${e instanceof Error ? e.message : String(e)}`);
      }

      // M3-56：卡片皮肤注入。**必须排在 updateCalloutStyles 之后**（照 legacy main.tsx:1407-1418
      // 的顺序：先更新 callout 消费规则，再按 settings 生成 `--hb-skin-*` 定义 + body 作用域 class）。
      // 之前只有 core/cardSkins.ts 的生成器、没有这个注入器 → 设置里 22 个皮肤切换零效果：
      // body 上既没有 `hb-skin-view` / `hb-skin-doc` 基类，也没有 `-N` 变体。
      try {
        applyCardSkins(host.settings);
      } catch (e) {
        ctx.log(`卡片皮肤注入失败（按原生卡片外观继续）：${e instanceof Error ? e.message : String(e)}`);
      }

      // 渲染管线：复制键 / 更多菜单 / 创建时间+字数条 / 被引用角标 / 点击委派侧栏，
      // 并顺手把内联元数据 token（`[title:: …]`）从正文删掉——不挂这条，文档里就是裸 callout。
      // 缺 editorPort（单测/冒烟）时 host 只记日志、不假装注册。
      registerMarkdownProcessors(host as never);

      // 引用计数：必须在 `loadBlocks()` **之后**算——之前 host.blocks 还是空数组，
      // 算出来全是 0，角标一个都不会出现（"看起来挂上了"的典型假成功）。
      // legacy 在扫描/写面后都会重算并派发 `highlight-blocks:refcounts-updated`；
      // 本批只在载入后算一次，写面后的重算随 deleteBlock/updateBlockInFile 再补。
      const recount = (): void => {
        try {
          const counts = getReferenceCounts(services.appPort as never, host.blocks);
          for (const block of host.blocks) {
            block.referenceCount = counts[block.id] || 0;
          }
          services.appPort.workspace.trigger("highlight-blocks:refcounts-updated");
        } catch (e) {
          ctx.log(`引用计数扫描失败（角标按 0 显示）：${e instanceof Error ? e.message : String(e)}`);
        }
      };

      // 只订阅自己关心的。高亮块将来要响应文件变动重扫，本批先留空订阅占位。
      disposers.push(ctx.events.on("highlight-changed", () => {}));

      // M3-67：切 leaf 时清「多段选择」起点（legacy installMultiSelectAutoReset 的行为）。
      // legacy 用 plugin.registerEvent 自动卸载；合一没有插件实例，改为自己 on + offref 进 disposers。
      // 模块用惰性 import 拿一次函数引用，事件回调里不重复走 import。
      let resetMultiSelectMark: (() => void) | null = null;
      void import("./ports/02/multiSelect.ts")
        .then((m) => {
          resetMultiSelectMark = m.resetMultiSelectMark;
        })
        .catch((e) => ctx.log(`多段选择复位未装上：${e instanceof Error ? e.message : String(e)}`));
      const leafRef = services.appPort.workspace.on("active-leaf-change", () => resetMultiSelectMark?.());
      disposers.push(() => services.appPort.workspace.offref(leafRef));

      // M3-24：onload 阶段先把 blocks 载入（缓存优先，空则全量扫描），
      // 让灯塔检索这类只读视图一打开就有数据。缓存命中只读盘（快）；首开全量扫描会慢一次，
      // 但测试库体量小、可接受，大库的增量/后台扫描留后续批次。
      // 载入失败不拖垮整模块：记日志、视图仍以空态打开，比「模块都起不来」强。
      try {
        await host.loadBlocks();
      } catch (e) {
        ctx.log(`blocks 载入失败（视图以空态打开）：${e instanceof Error ? e.message : String(e)}`);
      }

      // 引用计数扫描会遍历全库 metadataCache + 链接/块，放启动后空闲执行，不阻塞 onload；
      // 先按 0 展示，扫描完成事件触发各视图重取。
      if (recountTimer) clearTimeout(recountTimer);
      recountTimer = setTimeout(() => {
        recountTimer = null;
        recount();
      }, 1500);

      /**
       * M3-88：离线包（.hb-mirror）自动导出，legacy `main.tsx:935-954` 的合一版。
       *
       * ① 启动 30s 后：先 `mergeAppUsage()`（**不受自动导出开关影响**，旧注释写明"用户关了导出，
       *    写回仍应生效"），再在 `snapshotAutoExport` 开时 `publishSnapshot()`；
       * ② 编辑后延迟导出：vault `modify` → `scheduleIdleExport`（内部读 `snapshotIdleMinutes`，默认 10 分钟）。
       *
       * 与旧实现的一处**有意差异**：旧代码把 modify 订阅整个包在「启动时开关开」的条件里，
       * 用户中途打开开关要重启才接上订阅；这里常挂、在事件里判开关 —— 开关改完立刻生效。
       */
      const idleRef = services.appPort.vault.on("modify", () => {
        if (host.settings.snapshotAutoExport === false) return;
        scheduleIdleExport(host as unknown as Plugin);
      });
      disposers.push(() => services.appPort.vault.offref(idleRef));

      // 文档改动 → 600ms 合并后增量重扫命中的 md（不整库扫）：
      // 用户在笔记里手写 / 手删 `#计划引用`、引用目标注释或改高亮块正文，大河田野与其他视图
      // 不用等手动「刷新」就能看到；同步里只对变化的块写一次 dynamic-data.json。
      let vaultModifyTimer: ReturnType<typeof setTimeout> | null = null;
      const pendingModifiedPaths = new Set<string>();
      const modifyRef = services.appPort.vault.on("modify", (file: unknown) => {
        const p = (file as { path?: string } | null)?.path;
        if (!p || !/\.md$/i.test(p)) return;
        pendingModifiedPaths.add(p);
        if (vaultModifyTimer) clearTimeout(vaultModifyTimer);
        vaultModifyTimer = setTimeout(() => {
          vaultModifyTimer = null;
          const batch = Array.from(pendingModifiedPaths);
          pendingModifiedPaths.clear();
          if (batch.length > 0) void host.refreshFiles(batch);
        }, 600);
      });
      disposers.push(() => {
        if (vaultModifyTimer) {
          clearTimeout(vaultModifyTimer);
          vaultModifyTimer = null;
        }
        pendingModifiedPaths.clear();
        services.appPort.vault.offref(modifyRef);
      });

      startupExportTimer = setTimeout(() => {
        startupExportTimer = null;
        void (async () => {
          try {
            await host.mergeAppUsage();
          } catch (e) {
            ctx.log(`启动合并 App 使用事件失败（不影响导出）：${e instanceof Error ? e.message : String(e)}`);
          }
          if (host.settings.snapshotAutoExport === false) return;
          void publishSnapshot(host as unknown as Plugin).catch(() => {
            /* 静默：保存笔记永远优先于导出 */
          });
        })();
      }, 30000);

      // M3-23：灯塔检索（02 第一个 React 视图，闭包 36 文件）。
      // 它只吃 `plugin.app`（传进 LighthouseModal，但模态内部没解引用）、`plugin.blocks`
      // 与 `plugin.sidebarView` / `plugin.openSidebar`（跳块联动）；跳块目标「高亮侧栏」未搬，
      // 所以 sidebarView 恒 null、openSidebar 只走 navigate.openView（未注册就记日志）。
      ctx.views.register(
        "lighthouse-sidebar-view",
        (leaf) => new LighthouseSidebarViewWrapper(leaf as WorkspaceLeaf, host as never),
        "灯塔检索",
      );

      // M3-25：笔记管家（friend-view，02 第二个 React 视图，闭包 48 文件）。
      // 它是只读 + 独立文件存储（friend-data.json 走 adapter，不碰 data.json、不写用户笔记），
      // 所以复用 M3-24 的 blocks 加载链 + 现有门面即可，无需扩宿主成员。
      // plugin.activateMemoryEcoView/activateMineView 是 `?.` 软调用（跳记忆森林/矿脉），
      // 目标视图未搬，恒走 undefined 降级不崩；friend-data.json 落到新插件目录、旧好友数据不继承，记缺口。
      ctx.views.register(
        "friend-view",
        (leaf) => new FriendViewWrapper(leaf as WorkspaceLeaf, host as never),
        "笔记管家",
      );

      // M3-26：统计视图（stats-view，02 第三个 React 视图，闭包 46 文件）。
      // 只吃 plugin.blocks（M3-24 就绪）+ plugin.settings.themes（DEFAULT_SETTINGS 已有，空数组）
      // + plugin.openFileAtLine（点统计结果跳转，host 里降级走 navigate.openAt，只读导航）。
      ctx.views.register(
        "stats-view",
        (leaf) => new StatsViewWrapper(leaf as WorkspaceLeaf, host as never),
        "统计视图",
      );

      // M3-27：星图（star-map-view，02 第四个 React 视图，闭包 34 文件）。
      // 纯读：只吃 plugin.blocks（M3-24 就绪）+ plugin.openFileAtLine（M3-26 就绪），
      // 写面 0（全目录复查 vault./adapter./workspace./editor 均无调用），无需扩 host / 门面。
      ctx.views.register(
        "star-map-view",
        (leaf) => new StarMapViewWrapper(leaf as WorkspaceLeaf, host as never),
        "星图",
      );

      // M3-28：回收站（recycle-bin-view，02 第五个 React 视图，闭包 55 文件）。
      // 主界面只读（读墓碑列表展示）；「移入回收站」走 plugin.deleteBlock?.（软调用，host 已接
      // BlockService 真写面），「恢复」走 recycleBinStore → vault.process。这是写面窄面立项后的
      // 第一个写面视图：门面已开 vault.process + workspace.openLinkText。
      ctx.views.register(
        "recycle-bin-view",
        (leaf) => new RecycleBinViewWrapper(leaf as WorkspaceLeaf, host as never),
        "回收站",
      );

      // M3-30：闪念（flomo-view，02 第六个 React 视图，闭包 84 文件/新搬 34）。
      // 无批量操作、无 Compose 直接渲染；写面只在缓存元数据（收藏/评分/复制次数/最近访问 →
      // getCacheManager().updateBlockMeta 写 dynamic-data.json，M3-24 缓存链已就绪），不碰用户笔记。
      // showEditModal / showDailyInspiration / showRandomRoamModal / openQuickCapture /
      // promptDailyReviewIfNeeded 全是 `?.` 软调用，host 未接 → 降级不崩。
      // 通道缺陷：io.ts 的 `import type { PastureData } from './model'` 不追 → 手工补搬 model.ts。
      ctx.views.register(
        "flomo-view",
        (leaf) => new FlomoViewWrapper(leaf as WorkspaceLeaf, host as never),
        "闪念",
      );

      // M3-31：今日工作台（highlight-blocks-view，02 第七个 React 视图，闭包 54 文件/新搬 4）。
      // 与 FlomoView 同构：写面全走 BlockService 缓存元数据（复制/收藏/评分/最近访问），不碰笔记。
      // 闭包新搬仅 4（组件件已随 FlomoView 批落地）；样式「未写盘」＝规则已在共享件里，无需单独 CSS。
      ctx.views.register(
        "highlight-blocks-view",
        (leaf) => new HighlightBlocksView(leaf as WorkspaceLeaf, host as never),
        "今日工作台",
      );

      // M3-31：高亮侧栏（highlight-blocks-sidebar-view，02 第八个 React 视图，闭包 88 文件/新搬 34）。
      // 写面：BlockService 缓存元数据 + field-manor/io 的 addBlockToField（插件缓存目录，M3-30 已搬）。
      // 硬调用 plugin.activateMemoryEcoView()（无 `?.`）→ host 已加（降级走 navigate.openView）。
      // 门面扩三个只读能力：workspace.getActiveFile / workspace.offref / vault.cachedRead（侧栏跟随活动文档）。
      // 通道宿主层 shim：FunctionHubModal 只吃 COMMAND_CATALOG 纯数据，但整份 registerCommands.ts 会把
      // './main'（FORBIDDEN）+ multiSelect + formatAudit 拖进来 → 手写 registerCommands.ts shim（只留纯数据），
      // 删孤儿 multiSelect.ts，REPO.shims 加 registerCommands.ts。
      ctx.views.register(
        "highlight-blocks-sidebar-view",
        (leaf) => new SidebarViewWrapper(leaf as WorkspaceLeaf, host as never),
        "高亮侧栏",
      );

      // M3-32：引用视图（reference-manager-view，02 第九个 React 视图，闭包 93 文件/新搬 12）。
      // 写面全走 BlockService 缓存元数据（copyContent/toggleFavorite/setRating/updateMeta →
      // dynamic-data.json，M3-24 缓存链就绪），不碰笔记；loadPasture（工坊联动）走 field-manor/io（M3-30 已搬）。
      // showEditModal / locateBlockToSidebar / pendingReferenceFocus 全是 `?.` 软调用，host 未接 → 降级不崩。
      ctx.views.register(
        "reference-manager-view",
        (leaf) => new ReferenceManagerViewWrapper(leaf as WorkspaceLeaf, host as never),
        "引用视图",
      );

      // M3-32：记忆森林（memory-eco-view，02 第十个 React 视图，闭包 92 文件/新搬 36）。
      // 写面轻：视图目录写面 0；组件只吃 plugin.settings（复习数据读写，当前走 host.saveSettings 空写、
      // 属 settings 持久化未决的既有缺口）；forestBackup（vault.createFolder/modify/create/delete）只在
      // SettingTab 设置面板里动态 import、不在本视图闭包，故不进件。
      // 它是 SidebarView「打开记忆森林」按钮（activateMemoryEcoView）的跳转目标，本批搬入后该按钮真可用。
      ctx.views.register(
        "memory-eco-view",
        (leaf) => new MemoryEcoViewWrapper(leaf as WorkspaceLeaf, host as never),
        "记忆森林",
      );

      // M3-33：时光档案（growth-trajectory-view，02 第十一个 React 视图，闭包 44 文件/新搬 13）。
      // 写面：年度回顾导出走 vault.append / vault.create（M3-33 门面写面第二档已开）；
      // 有活动文档时动态 import WritingDeskView.appendDraft 追加草稿——通道不追动态 import，
      // WritingDeskView 未搬 → 该分支运行时降级（try/catch 弹「导出失败」），不崩。
      ctx.views.register(
        "growth-trajectory-view",
        (leaf) => new GrowthTrajectoryViewWrapper(leaf as WorkspaceLeaf, host as never),
        "时光档案",
      );

      // M3-34：大河田野（field-manor-view，02 第十二个 React 视图，闭包 70 文件/新搬 28）。
      // 写面 vault.process/modify/create/createFolder 全走 M3-33 门面写面第二档（已开）；
      // plugin.deleteBlock 走 host（M3-28 已接）；onEdit 走 showEditModal?. 软调用 → host 未接降级。
      ctx.views.register(
        "field-manor-view",
        (leaf) => new FieldManorViewWrapper(leaf as WorkspaceLeaf, host as never),
        "大河田野",
      );

      // 2026-12-22：原「闪念灵感」并入 flomo-view 单入口（写闪念 + 回顾合一）。
      // 注册保留并重定向到合并视图，旧 workspace.json 仍能正常打开且能力不丢。
      ctx.views.register(
        "memoria-view",
        (leaf) => new FlomoViewWrapper(leaf as WorkspaceLeaf, host as never),
        "闪念",
      );

      // M3-35：矿脉（mine-view，02 第十四个 React 视图，闭包 67 文件/新搬 19）。
      // 关键：index.tsx 用 this.app（ItemView 注入的真 App）而非 plugin.app，getLeaf/openFile/editor
      // 绕过门面直接可用（原仓设计，逐字节保留）；saveSettings 走 plugin.saveData 空写（settings 持久化
      // 未决缺口）；AddBlockModal 的 createTheme/updateThemeColor/updateThemeSkin 点击触发（host 未接，降级崩）。
      ctx.views.register(
        "mine-view",
        (leaf) => new MineViewWrapper(leaf as WorkspaceLeaf, host as never),
        "矿脉",
      );

      // M3-36：写作台（writing-desk-view，02 第十五个 React 视图）。
      // 写面 vault.process/createFolder 走门面（已开）；editor 写面 workspace.getActiveViewOfType
      // 本批门面开（透传真 workspace）；M3-33 的 appendDraft shim 桩被原字节覆盖（PORT_SHIMS 已移除）。
      ctx.views.register(
        "writing-desk-view",
        (leaf) => new WritingDeskViewWrapper(leaf as WorkspaceLeaf, host as never),
        "写作台",
      );

      // V6.B：整理台（organize-desk-view，独立视图）—— 原写作与整理台的整理模式迁入 + 收件箱 / 近 7 天新块监管
      ctx.views.register(
        "organize-desk-view",
        (leaf) => new OrganizeDeskViewWrapper(leaf as WorkspaceLeaf, host as never),
        "整理台",
      );

      // M3-37：浏览（browse-view，02 第十六个 React 视图）。
      // 视图自身评分/收藏/复制走内部自建 BlockService；批量操作（加删改标签/设标题/评分/收藏/状态/删除）
      // 走 host 批量写面——本批 host 接 updateBlockInFile/handleRate/toggleFavorite/setCardStatus
      // 四方法（委托已接的 BlockService / 直接写 dynamic-data.json），deleteBlock 早前已接。
      ctx.views.register(
        "browse-view",
        (leaf) => new BrowseViewWrapper(leaf as WorkspaceLeaf, host as never),
        "浏览",
      );

      // M3-38：小镇居民（health-center-view，02 最后一个 React 视图，17/17）。
      // 硬调用仅 editBlock（4 处编辑入口）——host 已降级为「定位到块所在笔记」，不弹结构化编辑框；
      // createTheme 是 try/catch 软调用安全降级；hcLoad/hcSave 写 data.json 顶层 healthCenter 键，
      // 按用户拍板测试库阶段暂不管持久化（会话内生效）。editBlock 结构化编辑 + 主题管理记缺口。
      ctx.views.register(
        "health-center-view",
        (leaf) => new HealthCenterViewWrapper(leaf as WorkspaceLeaf, host as never),
        "小镇居民",
      );

      // M3-60 · B1：命令注册。此前 02 的命令目录 `COMMAND_CATALOG` 恒为空 ——
      // 不是"少了 50 条"，是**一条都没注册**：shim 把 registerHighlightBlockCommands 整个删了，
      // 而插件类在合一后也不存在，所以只能重写一份入口表（commands.ts）。
      //
      // 只注册"确实打得开"的：17 条视图跳转 + 4 条动作。接不了的 29 条**故意不注册**，
      // 缺口记 docs/81 —— 注册一个点了没反应的命令，比没有这一项更糟。
      // 缺 editorPort（单测/冒烟）时如实记日志，不假装注册。
      if (services.editor?.registerCommand) {
        const deps = {
          openView: (type: string, opts?: { tab?: string }) => void ctx.navigate.openView(type, opts),
          host,
          notice: (message: string, durationMs?: number) => new Notice(message, durationMs),
        };
        const registered = registerKnowledgeCommands(
          (command) => services.editor?.registerCommand?.(command),
          deps,
        );
        // 兼容旧名：命令面板同时保留「创建高亮块」这条稳定别名（与目录名同行为）。
        services.editor.registerCommand({
          id: "workbench-create-highlight",
          name: "创建高亮块",
          callback: () => runCreateHighlightAlias(deps),
        });
        services.editor.registerCommand({
          id: "workbench-citation-manager",
          name: "计划引用管理…",
          callback: () => {
            const activeFile = services.appPort.workspace.getActiveFile?.() as { path?: string } | null;
            const activeEditor = (services.appPort.workspace as unknown as { activeEditor?: { editor?: unknown } })?.activeEditor;
            host.openCitationManagerModal({
              filePath: activeFile?.path,
              editor: activeEditor?.editor,
            });
          },
        });
        // P0 补口（2026-12-15，用户报「创建高亮块完全没有任何作用」）：legacy 的肌肉记忆
        // 入口是**编辑器右键**「创建高亮块」，合一后全仓没有一条 editor-menu 注册——右键
        // 菜单里根本没这一项，看起来就是"功能不存在了"。这里补上：选中文本时出菜单项，
        // 点击直接弹创建框（与命令面板同一实现 runAddBlock，右键 pane 的 editor 直传，
        // 不依赖活动视图）。没选文本不出，避免菜单噪音。
        const menuRef = services.appPort.workspace.on("editor-menu", (...args: unknown[]) => {
          const menu = args[0] as {
            addItem(
              cb: (item: {
                setTitle(t: string): unknown;
                setIcon(i: string): unknown;
                onClick(fn: () => void): unknown;
              }) => unknown,
            ): unknown;
          };
          const editor = args[1] as { getSelection?: () => string; getCursor?: () => { line: number; ch: number } } | undefined;
          // 入口永远在，且**没选文字也能建**：runAddBlock 内部会把光标所在段落整段选上
          // （用户口径：默认以光标在的段落创建，跟 legacy 手感一致）。
          menu.addItem((item) => {
            item.setTitle("创建高亮块");
            item.setIcon("highlighter");
            item.onClick(() => {
              void runAddBlock(deps, editor);
            });
          });
          menu.addItem((item) => {
            item.setTitle("计划引用管理…");
            item.setIcon("pin");
            item.onClick(() => {
              const activeFile = services.appPort.workspace.getActiveFile?.() as { path?: string } | null;
              let lineNumber: number | undefined;
              try { lineNumber = editor?.getCursor?.()?.line; } catch { lineNumber = undefined; }
              host.openCitationManagerModal({
                filePath: activeFile?.path,
                lineNumber,
                editor,
              });
            });
          });
        });
        disposers.push(() => services.appPort.workspace.offref(menuRef));

        // ── 长文写作 · 随时捕获（2026-12-18 第二批收口）──────────────────
        // 用户口径：「想到什么先记下来」不能只在写作台里才能做。两条入口：
        //   1. 命令面板「写作台：记一条想法到当前作品」（弹输入框）
        //   2. 编辑器右键选区「存为当前作品的想法」（选中文本直接入收件箱，带来源笔记）
        // 两条都写同一份 `_想法.md` 契约（longform/capture.ts），与工作台内输入框格式一致。
        let lastProjectPath = "";
        void loadLongformState(host).then((st) => {
          lastProjectPath = st.lastProjectPath;
        });
        const captureIdea = async (preset?: string, source?: string) => {
          if (!lastProjectPath) {
            new Notice("还没有当前长文作品：先打开写作台 → 长文写作，选一部作品再记想法");
            return;
          }
          let text = (preset ?? "").trim();
          if (!text) {
            const input = await promptTextModal(services.appPort as never, {
              title: "记一条想法",
              hint: `写进《${projectNameOf(lastProjectPath)}》的想法收件箱，之后在写作台里归位到某一章`,
              placeholder: "想到什么就记什么，稍后再整理",
              requireValue: true,
            });
            if (input == null) return;
            text = input.trim();
          }
          if (!text) return;
          try {
            const res = await appendIdeaWithPort(
              services.appPort as never,
              lastProjectPath,
              text,
              source ? `[[${source}]]` : undefined,
            );
            new Notice(res.message);
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            new Notice(`记想法失败：${msg}`);
          }
        };
        services.editor.registerCommand({
          id: "workbench-writing-capture-idea",
          name: "写作台：记一条想法到当前作品",
          callback: () => void captureIdea(),
        });
        // 右键项：有选区时用选中文本，无选区时弹输入框（与命令同一实现）
        const ideaMenuRef = services.appPort.workspace.on("editor-menu", (...args: unknown[]) => {
          const menu = args[0] as {
            addItem(
              cb: (item: {
                setTitle(t: string): unknown;
                setIcon(i: string): unknown;
                onClick(fn: () => void): unknown;
              }) => unknown,
            ): unknown;
          };
          const editor = args[1] as { getSelection?: () => string } | undefined;
          const name = lastProjectPath ? projectNameOf(lastProjectPath) : "";
          menu.addItem((item) => {
            item.setTitle(name ? `存为《${name}》的想法` : "存为长文作品的想法");
            item.setIcon("lightbulb");
            item.onClick(() => {
              const selection = (editor?.getSelection?.() ?? "").trim();
              const activeFile = services.appPort.workspace.getActiveFile();
              void captureIdea(selection, activeFile?.basename);
            });
          });
        });
        disposers.push(() => services.appPort.workspace.offref(ideaMenuRef));
        // 不写死条数：注册条数由命令表决定，写死会在每批加命令时漂移（曾是「动作 4」，早已过时）
        ctx.log(`命令就位 · 02 注册 ${registered + 2} 条（含旧名别名 + 长文想法捕获）`);
      } else {
        ctx.log("命令未注册 · 缺 editorPort.registerCommand（单测/冒烟环境属正常）");
      }

      ctx.log("模块壳就位 · 02 搬迁件 17/17（全部）");
    },
    onunload(): Promise<void> {
      // 每个订阅单独摘：冒烟实测过「某个 unsub 抛错（替身缺 offref）→ 后面整段收尾被跳过」，
      // 正是 legacy 在 cacheManager.shutdown 那里踩过的同一个坑。一个摘不掉不许拖累其余。
      for (const off of disposers) {
        try {
          off();
        } catch {
          /* 退出阶段忽略 */
        }
      }
      disposers = [];
      const host = activeHost;
      activeHost = null;
      // M3-74：服务级收尾（缓存 shutdown / 强制落盘 / 样式与版式摘除 / 镜像去抖取消 / 皮肤）。
      // 此前只摘了卡片皮肤，其余几项留给「进程被 Obsidian 关掉」兜底 —— 热重载（禁用→启用）
      // 时就会踩：旧的 cacheManager 还没关，新的又 init 一遍，两边同时写同一份缓存。
      return teardownLegacyServices(host);
    },
  };
}
