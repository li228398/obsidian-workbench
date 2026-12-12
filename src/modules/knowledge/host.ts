// 02 高亮块 · 装配层（M3-23 / M3-24）
//
// 分层同 01：ports/02 是冻结镜像（逐字节搬 + shim 顶 views/index.tsx），
// 这里造一个「长得像旧 IHighlightBlocksPlugin」的对象喂给视图。
// 先只读后写（docs/45 §二.C）：
//   - settings 先用内存默认值（02 旧 data.json 尚未迁进内核 SettingsStore，迁移器没接）；
//   - blocks 由 loadBlocks() 真加载：读独立缓存（blocks-cache.json / 分片）→ 空则全量扫描 → 写回缓存；
//   - loadData/saveData 给空实现，写路径（保存搜索等）只在当前会话内存生效、不落盘，
//     避免与内核 SettingsStore 的整份 data.json 写打架 —— 这条缺口单独记账。
// 后续视图搬进来，成员按真实调用点往这里加（和 01 的 host 一样逐批扩）。

import type { App, Plugin } from "obsidian";
import type { ModuleContext } from "../../core/modules/contract.ts";
import type { KnowledgeAppPort, KnowledgeManifest } from "./public.ts";
import {
  DEFAULT_SETTINGS,
  getBlocksFromCache,
  initializeCache,
  saveAllBlocksToCache,
  scanAllFiles,
} from "./ports/02/core/storage.ts";
import type { HighlightBlock, PluginSettings } from "./ports/02/types.ts";

/** 02 搬迁视图真实调用的宿主面（M3-23 灯塔检索 36 文件实测，先量后加） */
export interface LegacyKnowledgeHost {
  readonly app: KnowledgeAppPort;
  settings: PluginSettings;
  blocks: HighlightBlock[];
  dataVersion: number;
  loadData(): Promise<Record<string, unknown>>;
  saveData(data: unknown): Promise<void>;
  readonly manifest: KnowledgeManifest;
  /** 高亮侧栏视图实例；未搬，恒 null（灯塔检索跳块时按「侧栏未就绪」走降级） */
  sidebarView: unknown;
  /** 打开高亮侧栏；目标视图未注册，openView 只记日志不假装打开 */
  openSidebar(): void;
  /**
   * 加载高亮块数据（M3-24）：缓存优先（读插件目录下的 blocks-cache.json / 分片），
   * 空则全量扫描 + 写回缓存。onload 里 await 它，视图打开就有数据。
   */
  loadBlocks(): Promise<void>;
  /**
   * 打开笔记并定位到行（StatsView 点统计结果跳转）；只读导航。
   * 旧实现 main.tsx:2804 还做块存活校验（anchorGuard）与引用位置实时解析，这里不搬——
   * 块若已删，Obsidian 正常打开文件只是不精确定位，不崩；记缺口。
   */
  openFileAtLine(filePath: string, lineNumber?: number, blockId?: string): Promise<void>;
}

export function createLegacyKnowledgeHost(
  ctx: ModuleContext,
  services: { appPort: KnowledgeAppPort; manifest: KnowledgeManifest },
): LegacyKnowledgeHost {
  const host: LegacyKnowledgeHost = {
    app: services.appPort,
    settings: { ...DEFAULT_SETTINGS, savedSearches: [] },
    blocks: [],
    dataVersion: 0,
    // 02 的 data.json 迁入内核 SettingsStore 前，读写都留空：读当作「还没有数据」，
    // 写只记一行日志（当前会话内 settings 对象的改动仍会生效，重开丢失）。
    loadData: async () => ({}),
    saveData: async () => {
      console.warn("[workbench:knowledge] 02 设置写路径未接入内核，本次保存仅内存生效");
    },
    manifest: services.manifest,
    sidebarView: null,
    openSidebar: () => {
      void ctx.navigate.openView("highlight-blocks-sidebar-view");
    },
    loadBlocks: async () => {
      // 缓存优先：CacheManager 用独立缓存文件，不碰 data.json，所以这步不依赖 settings 迁移。
      const manager = initializeCache(host as unknown as Plugin);
      await manager.initialize();
      let blocks = await getBlocksFromCache();
      if (blocks.length === 0) {
        // 无缓存（首开 / 缓存被清）→ 全量扫描。scan-records 走 data.json 的增量路径没接，
        // 这里退成全量（scanAllFiles 只吃读面），扫完写回缓存，下次启动就有缓存可读。
        blocks = await scanAllFiles(host.app as unknown as App, {});
        if (blocks.length > 0) {
          await saveAllBlocksToCache(blocks);
        }
      }
      host.blocks = blocks;
      host.dataVersion += 1;
      ctx.log(`02 blocks 就绪 ${blocks.length} 块（缓存优先 / 空则全量扫描）`);
    },
    openFileAtLine: async (filePath, lineNumber) => {
      await ctx.navigate.openAt(filePath, lineNumber ?? 0);
    },
  };
  return host;
}
