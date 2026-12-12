// 02 高亮块 · 装配层（M3-23）
//
// 分层同 01：ports/02 是冻结镜像（逐字节搬 + shim 顶 views/index.tsx），
// 这里造一个「长得像旧 IHighlightBlocksPlugin」的对象喂给视图。
// 先只读后写（docs/45 §二.C）：
//   - settings 先用内存默认值（02 旧 data.json 尚未迁进内核 SettingsStore，迁移器没接）；
//   - blocks 先给空缓存（全量扫描 / 缓存加载是数据层批次，不是本批）；
//   - loadData/saveData 给空实现，写路径（保存搜索等）只在当前会话内存生效、不落盘，
//     避免与内核 SettingsStore 的整份 data.json 写打架 —— 这条缺口单独记账。
// 后续视图搬进来，成员按真实调用点往这里加（和 01 的 host 一样逐批扩）。

import type { ModuleContext } from "../../core/modules/contract.ts";
import type { KnowledgeAppPort, KnowledgeManifest } from "./public.ts";
import { DEFAULT_SETTINGS } from "./ports/02/core/storage.ts";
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
  };
  return host;
}
