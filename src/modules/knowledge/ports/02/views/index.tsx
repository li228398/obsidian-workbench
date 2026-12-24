// shim：顶掉 legacy 02 的 views/index.tsx（口径见 docs/45-M3-21-02开工方案.md §二.B）
// 合一仓的视图注册走 ViewRegistry + factory，不需要 02 原 main.tsx 那套 re-export 聚合，
// 所以这里砍掉「re-export 17 个视图壳类」，只留视图壳类真正 import 的常量 / 类型 / 工具，
// 从而切断「单视图 → ../index → 全家 340 文件」的双向耦合传染。
import { Platform } from "obsidian";
export type { IHighlightBlocksPlugin } from "../types";

export const HIGHLIGHT_BLOCKS_VIEW_TYPE = "highlight-blocks-view";
export const HIGHLIGHT_BLOCKS_SIDEBAR_VIEW_TYPE = "highlight-blocks-sidebar-view";
export const MEMORY_ECO_VIEW_TYPE = "memory-eco-view";
export const FIELD_MANOR_VIEW_TYPE = "field-manor-view";
export const WRITING_DESK_VIEW_TYPE = "writing-desk-view";
export const ORGANIZE_DESK_VIEW_TYPE = "organize-desk-view";
export const MEMORIA_VIEW_TYPE = "memoria-view";
export const FLOMO_VIEW_TYPE = "flomo-view";
export const REFERENCE_MANAGER_VIEW_TYPE = "reference-manager-view";
export const BROWSE_VIEW_TYPE = "browse-view";
export const HEALTH_CENTER_VIEW_TYPE = "health-center-view";
export const STATS_VIEW_TYPE = "stats-view";
export const STAR_MAP_VIEW_TYPE = "star-map-view";
export const MINE_VIEW_TYPE = "mine-view";
export const GROWTH_TRAJECTORY_VIEW_TYPE = "growth-trajectory-view";
export const LIGHTHOUSE_SIDEBAR_VIEW_TYPE = "lighthouse-sidebar-view";
export const FRIEND_VIEW_TYPE = "friend-view";
export const RECYCLE_BIN_VIEW_TYPE = "recycle-bin-view";

export const VIEW_CATALOG: string[] = [];
export function registerViewType(type: string): void {
  if (!type) return;
  if (!VIEW_CATALOG.includes(type)) VIEW_CATALOG.push(type);
}

export function isMobile(): boolean {
  return Platform.isMobile;
}
