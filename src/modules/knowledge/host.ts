// 02 高亮块 · 装配层（M3-23 / M3-24）
//
// 分层同 01：ports/02 是冻结镜像（逐字节搬 + shim 顶 views/index.tsx），
// 这里造一个「长得像旧 IHighlightBlocksPlugin」的对象喂给视图。
// 先只读后写（docs/45 §二.C）：
//   - settings 先用内存默认值（02 旧 data.json 尚未迁进内核 SettingsStore，迁移器没接）；
//   - blocks 由 loadBlocks() 真加载：读独立缓存（blocks-cache.json / 分片）→ 空则全量扫描 → 写回缓存；
//   - loadData/saveData（P0 起）走 `host-data.ts`：settings 仍进统一设置库，
//     其余顶层数据键（index / scan-records / data / memory-eco / pasture / healthCenter）
//     落 `<插件目录>/cache/knowledge/legacy-data/` 的独立文件，不再整份丢给 data.json。
// 后续视图搬进来，成员按真实调用点往这里加（和 01 的 host 一样逐批扩）。

import { Notice, Modal, Platform, TFile, normalizePath, type App, type Plugin } from "obsidian";
import type { ModuleContext } from "../../core/modules/contract.ts";
import { CacheStore } from "../../core/cache/store.ts";
import { KnowledgeLegacyDataStore } from "./host-data.ts";
import { createCaptureBridge, type CaptureBridge } from "./host-capture.ts";
import { createWritingHistoryBridge } from "./host-writing-history.ts";
import type { WritingHistoryBridgeLike } from "./ports/02/types.ts";
import type { KnowledgeAppPort, KnowledgeEditorPort, KnowledgeManifest, KnowledgeServices } from "./public.ts";
import { createRenderHostMembers, type RenderHostMembers } from "./host-render.ts";
import {
  DEFAULT_SETTINGS,
  fixDefectiveCallouts,
  getBlocksFromCache,
  getCacheManager,
  initializeCache,
  saveAllBlocksToCache,
  scanAllFiles,
  scanModifiedFiles,
  toExistingBlockData,
  scanSingleFile,
} from "./ports/02/core/storage.ts";
import { stripLegacyDynamicMetadata, type LegacyMetaHit } from "./ports/02/core/legacyMetadataCleaner.ts";
import { normalizeHighlightBlock, safeTags } from "./ports/02/core/schemaGuards.ts";
import { hasOwnedAnchor } from "./ports/02/core/anchorGuard.ts";
import { buildAnchorIndex, findCalloutRangeInFile } from "./ports/02/services/scanService.ts";
import {
  auditAllFormatIssues,
  fixAnchorSpacing as fixAnchorSpacingText,
  summarizeFormatAudit,
} from "./ports/02/services/formatAudit.ts";
import { withFileWriteLock } from "./ports/02/core/fileLock.ts";
// M3-70：收件箱。`INBOX_THEME` 是「收件箱」这个真实主题名的唯一权威（inboxService.ts:17），
// `themeNameToCalloutSuffix` 负责主题名 → callout 后缀的统一清洗（空名写回不带后缀的
// `> [!highlight]`，绝不产出畸形的 `> [!highlight-]`）。
import { INBOX_THEME } from "./ports/02/core/inboxService.ts";
import { themeNameToCalloutSuffix } from "./ports/02/utils/helpers.ts";
import {
  CARD_STATUS_META,
  type CardStatus,
  type HighlightBlock,
  type PluginSettings,
} from "./ports/02/types.ts";
import { BlockService, type BlockServiceContext } from "./ports/02/services/BlockService.ts";
import { setRelatedBlocksPlugin } from "./ports/02/components/showRelatedBlocksModal.tsx";
import { showEditBlockModal } from "./ports/02/components/showEditModal.tsx";
import { generateFarewellMessage } from "./ports/02/services/blockText.ts";
import {
  initAnalyticsStorage,
  removeBlockData,
  setPlugin,
  setAnalyticsFileWriter,
} from "./ports/02/core/memory/analyticsStorage.ts";
// M3-56：主题控制与卡片皮肤注入。两者是同一套外观链路的两端——
// ThemeController 改 settings（主题 / 皮肤 id）并落盘，cardSkinStyles 把 settings 翻译成
// <style> 文本 + body 作用域 class。缺任一件都会表现为「点了没反应」。
import { applyCardSkins as applyCardSkinsTo } from "./ports/02/services/cardSkinStyles.ts";
import { updateCalloutStyles as updateCalloutStylesTo } from "./ports/02/services/CalloutStyles.ts";
import {
  createTheme,
  updateThemeColor,
  updateThemeSkin,
  updateGlobalSkin,
  renameTheme,
  deleteTheme,
  switchCurrentFileTheme,
} from "./ports/02/services/ThemeController.ts";
import { emitHighlightChange } from "./ports/02/services/changeBus.ts";
import {
  extractCitationTargets,
  extractMarkDate,
  extractMarkNote,
  hasPlanTagInContent,
  normalizeTagName,
  planTagInBlock,
  splitTrailingBlockId,
  stripCitationMarkup,
  upsertCitationMarkup,
} from "./ports/02/services/citationService.ts";
import {
  findParagraphAtLine,
  newParagraphAnchorId,
  scanParagraphMarksInContent,
} from "./ports/02/services/paragraphMarks.ts";
import { makeKey } from "./ports/02/services/usageLogService.ts";
/** 只取类型：`usageIngestService` 本体走动态 import（它在服务层，且只在命令触发时用到） */
import type { IngestSummary } from "./ports/02/services/usageIngestService.ts";
import { KNOWLEDGE_COMMANDS } from "./commands.ts";
import type { Root } from "react-dom/client";
import { QuickCaptureModal } from "./ports/02/components/QuickCaptureModal.tsx";
import { getRuntimeLog } from "../../core/log/runtime-log.ts";

/**
 * 02 主题样式的注入元素 id（`<style id="...">`）。
 *
 * 这个字符串原本有两份字面量：`host.updateCalloutStyles()` 换主题时覆盖注入、`index.ts`
 * 的 onload 首次注入。M3-66 抽成一处 —— 自检的「CSS 注入覆盖」要按这个 id 找元素，
 * 两处一漂移，自检就会误报「未找到样式注入元素（calloutStyleId）」。
 */
export const CALLOUT_STYLE_ID = "hb-callout-theme-style";

// C-07：块快照版本化（视图/服务用 version 做 memo 键，避免每次刷新都全量重算）
let latestBlocksHost: LegacyKnowledgeHost | null = null

export interface CitationSaveInput {
  kind: "highlight" | "paragraph" | "paragraph-new";
  id?: string;
  filePath: string;
  lineNumber?: number;
  planned: boolean;
  date?: string;
  note?: string;
  target?: string;
}

export interface CitationManagerOpenOptions {
  blockId?: string;
  filePath?: string;
  lineNumber?: number;
  editor?: unknown;
}

const paragraphMarksByPath = new Map<string, HighlightBlock[]>();

function flattenParagraphMarks(): HighlightBlock[] {
  const out: HighlightBlock[] = [];
  for (const list of paragraphMarksByPath.values()) out.push(...list);
  return out.sort((a, b) => String(a.filePath).localeCompare(String(b.filePath)) || Number(a.lineNumber || 0) - Number(b.lineNumber || 0));
}

/** 扫描指定/带标签文件的普通段落计划引用标记（只读文件，不写盘）。 */
async function rescanParagraphMarks(app: App, paths?: string[]): Promise<HighlightBlock[]> {
  const files: TFile[] = [];
  const wanted = new Set<string>();
  if (paths && paths.length) {
    for (const raw of paths) {
      const p = normalizePath(String(raw || ""));
      if (!p) continue;
      wanted.add(p);
      const af = app.vault.getAbstractFileByPath(p);
      if (af instanceof TFile && af.extension === "md") files.push(af);
    }
  } else {
    for (const af of app.vault.getMarkdownFiles()) {
      try {
        const cache = app.metadataCache.getFileCache(af) as unknown as { tags?: Array<{ tag?: string }> } | null;
        const hasTag = (cache?.tags || []).some((t) => normalizeTagName(t?.tag || "") === "计划引用");
        if (hasTag || paragraphMarksByPath.has(af.path)) files.push(af);
      } catch {
        /* 单个文件元数据异常不拦扫描 */
      }
    }
  }
  const setOf = new Set<HighlightBlock>();
  const limit = 6;
  for (let i = 0; i < files.length; i += limit) {
    const batch = files.slice(i, i + limit);
    const parsed = await Promise.all(
      batch.map(async (file) => {
        try {
          const text = await app.vault.cachedRead(file);
          return { path: normalizePath(file.path), marks: scanParagraphMarksInContent(text, normalizePath(file.path), file.name) };
        } catch {
          return { path: normalizePath(file.path), marks: [] as HighlightBlock[] };
        }
      }),
    );
    for (const item of parsed) {
      if (item.marks.length) paragraphMarksByPath.set(item.path, item.marks);
      else paragraphMarksByPath.delete(item.path);
    }
  }
  for (const p of wanted) if (!files.some((f) => normalizePath(f.path) === p)) paragraphMarksByPath.delete(p);
  void setOf;
  return flattenParagraphMarks();
}

/**
 * 把正文里的 `#计划引用` 标签反向同步到动态数据 planToCite（唯一真相源）。
 * - 标签在、标记无 → 打开；标签删、标记在 → 关闭（手删标签也能取消计划引用）；
 * - 只对真正变化的块批量写一次 dynamic-data.json，不逐块落盘；
 * - 返回发生变化的块 id 集合，供单文件刷新判断是否需要广播。
 */
async function syncCitationFlagsFromBlocks(blocks: HighlightBlock[]): Promise<Set<string>> {
  const changed = new Set<string>();
  const updates: Array<{ blockId: string; meta: { planToCite: boolean } }> = [];
  const manager = getCacheManager();
  for (const b of blocks) {
    if (!b?.id) continue;
    const next = planTagInBlock(b);
    if (b.planToCite !== next) b.planToCite = next;
    if (!manager) continue;
    const cur = !!manager.getBlockMeta(b.id)?.planToCite;
    if (cur !== next) {
      changed.add(b.id);
      updates.push({ blockId: b.id, meta: { planToCite: next } });
    }
  }
  if (manager && updates.length > 0) {
    await manager.updateBlockMetaBatch(updates);
  }
  return changed;
}
let blocksSnapshotVersion = 0

/** 取当前块快照：{ version, blocks }。version 在 blocks 数组被替换/刷新时递增。 */
export function getBlocksSnapshot(): { version: number; blocks: HighlightBlock[] } {
  return {
    version: blocksSnapshotVersion,
    blocks: latestBlocksHost?.blocks ?? [],
  }
}

/** 手动递增版本（写面改块后调用；host 的 dataVersion 同步递增）。 */
export function bumpBlocksSnapshotVersion(): number {
  blocksSnapshotVersion += 1
  return blocksSnapshotVersion
}

/** 02 搬迁视图真实调用的宿主面（M3-23 灯塔检索 36 文件实测，先量后加） */
export interface LegacyKnowledgeHost extends RenderHostMembers {
  readonly app: KnowledgeAppPort;
  settings: PluginSettings;
  blocks: HighlightBlock[];
  dataVersion: number;
  loadData(): Promise<Record<string, unknown>>;
  saveData(data: unknown): Promise<void>;
  /** 软调用（TopographyModal 等 `plugin.saveSettings?.()`）——与 saveData 同源，直接写内核 state 桶 */
  saveSettings(): Promise<void>;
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
   * 按路径增量重扫单个/多个文档（vault modify 后调用）。
   * 只重扫命中的 md，不整库全量；同时把正文手写的 `#计划引用` 反向同步到 planToCite。
   */
  refreshFiles(paths: string[]): Promise<void>;
  /**
   * 打开笔记并定位到行（StatsView 点统计结果跳转）；只读导航。
   * 旧实现 main.tsx:2804 还做块存活校验（anchorGuard）与引用位置实时解析，这里不搬——
   * 块若已删，Obsidian 正常打开文件只是不精确定位，不崩；记缺口。
   */
  openFileAtLine(filePath: string, lineNumber?: number, blockId?: string): Promise<void>;
  /**
   * 删除高亮块（软删除：移入回收站，可回退）。M3-28 起接真写面——
   * 委托 BlockService.deleteBlock，走 vault.process + H4 锚点校验闸门。
   */
  deleteBlock(blockId: string): Promise<void>;
  /**
   * 批量编辑 / 静态字段写回（BrowseView 批量加删改标签、设标题、改主题共用）。
   * 硬调用（batchOrganizeService 无守卫），M3-37 接——委托 BlockService.updateBlockInFile
   * （与 BlockService 下沉后的权威实现同一份，走 vault.process + 锚点校验）。
   */
  updateBlockInFile(
    blockId: string, content: string, tags: string[],
    note?: string, theme?: string, title?: string, existingBlock?: HighlightBlock,
    opts?: { silent?: boolean },
  ): Promise<void>;
  /** 批量设评分（写 dynamic-data.json）；委托 BlockService.setRating（夹取 [0,5]） */
  handleRate(blockId: string, rating: number): Promise<void>;
  /** 批量收藏（写 dynamic-data.json）；委托 BlockService.toggleFavorite（收藏与星标互斥） */
  toggleFavorite(blockId: string): Promise<void>;
  /** 批量设卡片状态（写 dynamic-data.json，不碰 markdown）；cardStatus 非 BlockService 静态键，直接写缓存 */
  setCardStatus(blockId: string, status: CardStatus | undefined): Promise<void>;
  /**
   * 打开块编辑模态（小镇居民 4 处硬调用）。合一未传真 App + EditBlockModal / 主题管理未搬，
   * 降级为「定位到块所在笔记」——用户直接在笔记里编辑 callout，不崩但不弹结构化编辑框；记缺口。
   */
  editBlock(blockId: string): Promise<void>;
  /** 从当前 blocks 提取全部标签（纯读，去重排序，`#` 前缀） */
  getAllTags(): string[];
  /** 主题列表（settings.themes 的 name/color 映射，供 BlockService 编辑块候选） */
  getAllThemes(): { name: string; color: string }[];
  /**
   * 打开记忆森林视图（SidebarView「打开记忆森林」按钮硬调用，无 `?.`）。
   * 目标视图 memory-eco-view 未搬，走 navigate.openView 降级（未注册只记日志不崩）。
   */
  activateMemoryEcoView(): void;
  // ---- 主题与卡片皮肤域（M3-56）----
  // 这七个方法的调用方全在已搬的 React 侧：ShellHeader 的头部菜单调 updateGlobalSkin /
  // updateThemeSkin，ThemeManagementPanel / ThemeDetailPanel 调 createTheme / updateThemeColor /
  // renameTheme / deleteTheme / switchCurrentFileTheme。之前 host 上没有任何一个，
  // 视图里全是 `plugin.xxx?.()` 软调用 → 点了静默无反应（连报错都没有）。
  /** 重新注入卡片皮肤 CSS + 更新 body 上的 hb-skin-view/doc 作用域 class */
  applyCardSkins(): void;
  /** 重建文档内 callout 的消费规则（CalloutStyles 生成的 <style>） */
  updateCalloutStyles(): void;
  /**
   * 视图刷新。旧实现遍历 8 个视图实例逐个 refresh + pending 补刷；
   * 合一的 React 视图靠 changeBus 自订阅，这里只广播 `refresh` + 递增 dataVersion
   * （FieldManorView 等以 dataVersion 为 useEffect 依赖）。
   */
  updateViews(force?: boolean): Promise<void>;
  createTheme(name: string, color: string, templateId?: number): Promise<{ success: boolean; message: string }>;
  updateThemeColor(name: string, color: string): Promise<{ success: boolean; message: string }>;
  updateThemeSkin(name: string, scope: "view" | "doc", skinId: number | null): Promise<void>;
  updateGlobalSkin(scope: "view" | "doc", skinId: number | null): Promise<void>;
  renameTheme(oldName: string, newName: string): Promise<{ success: boolean; message: string }>;
  deleteTheme(name: string): Promise<{ success: boolean; message: string }>;
  switchCurrentFileTheme(oldTheme: string, newTheme: string): Promise<{ success: boolean; message: string }>;
  // ---- 采集入口（M3-57）----
  /**
   * 快速采集 / 快速记闪念（`entryGroups.ts:44` 功能中心「快速采集」项调 `p.openQuickCapture?.()`）。
   * 之前 host 上没有这个方法 → 软调用静默跳过，点了没反应且不报错。
   */
  openQuickCapture(target?: "inbox" | "memoria"): void;
  /**
   * 视图跳转（`activateFieldManorView` / `activateMineView`）：大河田野、矿脉里的"去另一视图"按钮。
   * 两个都是 `plugin.xxx?.()` 软调用，缺了静默跳过。
   */
  activateWritingDeskView(): void;
  /** V6.B：打开「整理台」独立视图 */
  activateOrganizeDeskView(): void;
  /** V6.1：打开「反向创作」视图（集市 / 资源页直达） */
  activateReverseCreationView(): void;
  activateFieldManorView(): void;
  activateMineView(): void;
  /** 2026-12-17：时光档案精简并入变动日历「使用概况」，旧入口统一落到变动日历。 */
  activateGrowthTrajectoryView?(): void;
  /** 取 BlockService 实例（部分组件拿它直接读写缓存元数据，不是视图跳转） */
  getBlockService(): BlockService;
  /**
   * 导出面板（M3-62）。三个入口都在调它：命令面板 `highlight-blocks-export`、功能中枢
   * 「导出高亮块」卡片（`entryGroups.ts:72`）、浏览视图导出按钮（`FileBrowseView.tsx:799`）——
   * 后两个是 `p.showExportModal?.()` 软调用，host 上没这个方法就静默跳过、点了没反应。
   * 不传 blocks 时导出全部。
   */
  showExportModal(blocks?: readonly HighlightBlock[]): void;
  // ---- 维护域（M3-63）----
  // 这四条的软调用方都在已搬的 React 侧（设置面板 / 诊断卡片 / 视图空态"点这里重扫"），
  // 之前 host 上一个都没有 → 点了没反应。它们的共同点是**依赖件全是已搬的纯函数**：
  // scanAllFiles / buildAnchorIndex / hasOwnedAnchor / normalizeHighlightBlock /
  // fixDefectiveCallouts / saveAllBlocksToCache，所以本批零新搬文件即可接回。
  /** 刷新当前缓存（`p.refreshViews()` → legacy 的 scanBlocks）：强制全量重扫并落盘 */
  rescanBlocks(mode: "refresh" | "full"): Promise<void>;
  /** 清理幽灵块：源文件已删/锚点已丢的记录从内存与缓存剔除，返回剔除数 */
  pruneGhostBlocks(): Promise<number>;
  /** 修复脏数据：字段类型异常（tags 非数组 / theme 非字符串 / createdAt 非法）就地归一，返回修复数 */
  cleanDirtyBlocks(): Promise<number>;
  /** 补缺陷块锚点（`core/storage.fixDefectiveCallouts`），返回修复数 */
  fixDefectiveCallouts(): Promise<number>;
  // ---- 格式体检 / 采集（M3-64）----
  /** 格式体检（只读）：返回可直接弹 Notice 的报告文案 + 计数；不写库、不改缓存 */
  auditFormatIssues(): Promise<{ files: number; total: number; text: string }>;
  /** 补锚点后的空行：只对「锚点行后紧跟外部内容」补一行，返回真实文件数与插入行数 */
  fixAnchorSpacing(): Promise<{ filesFixed: number; linesFixed: number }>;
  /** 采集 · 追加写作草稿：弹文本输入 → 追加到当前文档草稿区；返回是否写入 */
  insertDraftIdea(): Promise<boolean>;
  /**
   * 诊断 / 错误日志弹窗（M3-65）。三处入口：命令面板、功能中枢「查看诊断 · 错误日志」、
   * 02 视图头部菜单（`ShellHeader.tsx:110`）——后两处是 `p.showDiagnosticModal?.()` 软调用，
   * host 缺了就静默跳过、点了没反应。
   */
  showDiagnosticModal(): void;
  /** v2.3：镜像附加数据源（原生书签 / 大纲收藏 / 大纲备份状态） */
  __mirrorSources?: KnowledgeServices["mirrorSources"];
  /**
   * 全面自检弹窗（M3-66）。数据源由 host 装配（块 / 主题 / 错误日志 / 样式注入 id 在合一里各有出处），
   * 弹窗只渲染；「修复脏数据」回落到 host.cleanDirtyBlocks。
   */
  showSelfCheckModal(): void;
  /**
   * 多段选择（M3-67）：无起点时标记起点、有起点时完成选择并弹 AddBlockModal。
   * 双快捷键 `Mod+Shift+M` / `Mod+Shift+Enter` 沿用 legacy（V1-D 已把「完成」并进来）。
   */
  markMultiSelectStart(): void;
  /**
   * 战线每日模态（M3-68）：复盘陪伴 + 今日任务 + 自定义任务（推进 / 反推 / 失守）。
   * legacy 还有一个自动入口（`settings.frontlineAutoOpen` 为真时当天首次启动弹一次，
   * `main.tsx:1003-1018`）—— 那个开关目前没有设置面板可点，本批只接命令入口。
   */
  showFrontlineModal(): void;
  /**
   * 主题与标签总览（用户画像）模态（M3-69）。legacy 的 `showTopographyModal`。
   * 除命令面板外，02 头部菜单「我的用户画像」（`ShellHeader.tsx:73`）与功能中枢
   * （`entryGroups.ts:59`）两处 `p.showTopographyModal?.()` 软调用也靠它落地。
   */
  showTopographyModal(): void;
  /**
   * 收件箱模态（M3-70）：集中处理「已创建但还没想好怎么分配」的高亮块。
   * 组件纯受控（10 个副作用全走 props），合一口径全在 `modals/inbox-modal.tsx`。
   * legacy 的 5 个入口（`registerCommands` / `entryGroups` / `ShellHeader` / `TodayWorkbench` /
   * `FrontlineModal`）全是 `p.showInboxModal?.()` 软调用，这里一实现全部落地。
   */
  showInboxModal(): void;
  /**
   * 只改 callout 的主题后缀（M3-70 从 `main.tsx:791` 的方法体搬来）。
   * silent 时不弹 Notice、不重扫 —— 收件箱批量改主题/一键归入会逐块调用，靠调用方统一收尾，
   * 否则 N 个块弹 N 次提示。写回照旧「重读 → 内容变了就放弃」（`withFileWriteLock` 内二次校验）。
   */
  retitleCalloutTheme(blockId: string, newTheme: string, silent?: boolean): Promise<void>;
  /** 一键归入：把无主题的块统一标成真实主题「收件箱」（主题不存在时自动创建） */
  collectInboxBlocks(): Promise<void>;
  /**
   * 刷新 = `blocks` 换新引用 + 广播 `refresh`。legacy `refreshViews()` 的合一等价物：
   * React 侧的 `useMemo` 依赖数组要换引用才重算，只广播不换引用列表不会变。
   */
  refreshViews(): Promise<void>;
  /**
   * 溪流与地层模态（M3-71）：按「流 / 雨」分层的批量翻阅。legacy 的 `showStreamStrataModal`。
   * 组件内部会轮询 `plugin.blocks` 等缓存加载完，所以这里传的是**数组引用**而不是快照。
   */
  showStreamStrataModal(): void;
  /**
   * 只改正文（`main.tsx:3081` 的方法体）。等价于 `updateBlockInFile` 保留 tags/note/theme/title，
   * 单独抽出来是因为 RandomRoam / StreamStrata 的「就地编辑」回调只给 id + content 两个参数。
   */
  saveBlockContent(blockId: string, content: string): Promise<void>;
  /**
   * 计划引用标记（`main.tsx:2934` 方法体 + `syncPlanTag` 30 行）。
   * 双写：`dynamic-data.json` 的 `planToCite` 是唯一真相源，文档侧 `#计划引用` 标签只是呈现层
   * （标记即加、取消即删，同步失败不影响主流程）。
   */
  togglePlanToCite(blockId: string): Promise<void>;
  /** 普通段落里的 `#计划引用` 标记（与高亮块共用大河田野/写作素材，不混进 callout blocks） */
  paragraphMarks: HighlightBlock[];
  /** 增量/全量重扫普通段落标记；不传路径时只扫 metadataCache 中带 `#计划引用` 的文件 */
  refreshParagraphMarks(paths?: string[]): Promise<void>;
  /** 计划引用管理弹窗保存：修改高亮块或普通段落的标签 + 日期/备注/引用目标 */
  saveCitationItem(input: CitationSaveInput): Promise<{ ok: boolean; id?: string; message?: string }>;
  /** 从文档内高亮块更多菜单/编辑器入口打开统一管理弹窗 */
  openCitationManagerModal(opts?: CitationManagerOpenOptions): void;
  /**
   * 主视图切换菜单（M3-72）。legacy 是 `showViewSwitcher(plugin)` —— 读 `plugin.app` 并用
   * `plugin.activateXxx()` 开视图；合一里视图不是主类方法，改由 host 造 14 键 facade 指向
   * `ctx.navigate.openView(type)`。菜单本体（`views/viewSwitcher.ts`）字节复制在仓，一行未改。
   */
  showViewSwitcher(evt?: MouseEvent | { x: number; y: number }): void;
  /**
   * 「聚焦搜索」（M3-72，legacy `registerCommands.ts:328`）：把已开着的今日工作台标签提到前面。
   * legacy 找不到就**静默什么都不做**，这里保持同样行为（不编一个假提示）。
   */
  focusHighlightView(): void;
  /** 导出离线阅读包（`cache/snapshotPublisher.publishSnapshot`），`snapshotIncludeDocs` 决定是否带全文 */
  exportSnapshot(): Promise<void>;
  /** 导出当前文档全文（`snapshotPublisher.exportCurrentDocFullText`） */
  exportCurrentDocFull(): Promise<void>;
  // ---- 维护面板与收尾模态（M3-73）----
  // 这批把 02 命令面的最后 8 条接回来，共同点是**组件已经在 legacy 里"挂到 body"**，
  // 不是 ItemView：数据维护面板、标签治理面板、使用频次、定位诊断统计都是这种。
  /** 数据维护面板：`ModalControllers.tsx:491` 原样重放（缓存未初始化时提示而不是挂空面板） */
  showDataMaintenancePanel(): void;
  /** 标签治理面板：`ModalControllers.tsx:571`。面板会直接改 `plugin.settings.tagAliases`，所以传 host 本体 */
  showTagManagementPanel(): void;
  /** 使用频次（近 4 周）：`registerCommands.ts` 的 `new UsageLogModal(app, p, allKeys)` */
  showUsageLogModal(): void;
  /** 清理旧动态元数据：先扫描 → 列将删行 → 二次确认 → 逐文件精确删（`registerCommands.ts:512-560`） */
  cleanLegacyMetadata(): Promise<void>;
  /** 定位诊断统计（`main.tsx:4290`）：本会话 posAtDOM 采样计数 + 无法解析块列表（点击跳转） */
  showPosDiagStats(): void;
  /** 迁移旧标签到文档（`main.tsx:301`）：只给「内存有标签、正文还没写」的块补一行 `> #tag` */
  migrateLegacyTags(): Promise<void>;
  /** 一键检查并修复当前文档（`main.tsx:1564`）：统计 → 重校准 → 必要时单文件重扫 → 二次统计 → 开维护面板 */
  checkAndFixCurrentDocument(): Promise<void>;
  // ---- P4 跨端链路（M3-74）----
  /**
   * 合并 App 递交的使用事件（`main.tsx:839`）：读「高亮块镜像/usage/*.json」，把命中次数
   * 写回块的 `usageCount`，再写 ack 与 `usage-conflict/`。失败返回 null（不抛给启动流程）。
   */
  mergeAppUsage(): Promise<IngestSummary | null>;
  /** 命令入口（`main.tsx:854`）：合并 + 提示文案 + 开了 `snapshotAutoExport` 时立刻重发快照 */
  mergeAppUsageFromCommand(): Promise<void>;
  /** V6.B 整理台「收件箱 · 待分流」桥（复用 01 capture-triage 规则引擎与 changelog.* 状态键） */
  captureBridge: CaptureBridge;
  /** V5.0 写作台「修订与交付」历史桥（读 01 快照后端；记里程碑 / 看版本历史） */
  writingHistory: WritingHistoryBridgeLike;
}

export function createLegacyKnowledgeHost(
  ctx: ModuleContext,
  services: {
    appPort: KnowledgeAppPort;
    manifest: KnowledgeManifest;
    editor?: KnowledgeEditorPort;
    mirrorSources?: KnowledgeServices["mirrorSources"];
  },
): LegacyKnowledgeHost {
  // 写面服务实例：host 定义后构造（deleteBlock 经闭包延迟引用，运行时已就绪）
  let blockService!: BlockService;
  // M3-73：两个「挂到 body」的面板各自持有 React 根，重开时先卸载旧的（legacy 同款单例口径）
  let dataMaintenanceRoot: Root | null = null;
  let tagManagementRoot: Root | null = null;
  // 02 设置持久化（M3-39）：整份 PluginSettings 存一个 state 键（state.knowledge.pluginSettings）。
  // 选 state 桶不选 settings 桶：02 有 12 个结构化字段（tagColors/themes/heatmap/glacierSink 等），
  // 内核 settings 桶只支持 8 种标量控件装不下；且 02 设置面板未搬，settingsSection 无消费方。
  //
  // P0（M3-91）：其余六个顶层数据键不再"暂缓"，落 cache/knowledge/legacy-data/ 独立文件。
  // 目录口径与 02 的 `getCacheDirPath()` 一致（插件目录下的 cache/knowledge），
  // 只是在它下面单开 legacy-data/，免得跟块缓存/分片混在一层、清缓存时误删用户数据。
  const savedSettings = ctx.settings.state.get<Partial<PluginSettings>>("pluginSettings", {});
  const pluginDir =
    services.manifest.dir ??
    `${services.appPort.vault.configDir}/plugins/${services.manifest.id}`;
  const legacyData = new KnowledgeLegacyDataStore({
    store: new CacheStore(services.appPort.vault.adapter, `${pluginDir}/cache/knowledge/legacy-data`),
    // 延迟取值：host.settings 在字面量里才建出来，构造时还没轮到它
    readSettings: () => host.settings,
    writeSettings: async (next) => {
      await ctx.settings.state.set("pluginSettings", next);
    },
  });
  // 先建主体、再 `Object.assign` 补「文档内渲染」域（M3-52）：
  // 渲染域的方法要在运行时反查 blocks / settings / editBlock，这些都在同一个 host 上，
  // 写进字面量会变成自引用初始化（TDZ）。与 01 把编辑器通道延后注入同一思路。
  const captureBridge = createCaptureBridge(ctx, services.appPort as never)
  // V5.0：写作台历史桥（延迟解析 01 宿主，changelog 模块先于 knowledge 加载）
  const writingHistory = createWritingHistoryBridge(ctx, services.appPort as never)
  const host: Omit<LegacyKnowledgeHost, keyof RenderHostMembers> = {
    // v2.3：镜像附加数据源（原生书签 / 大纲收藏 / 大纲备份状态），由 snapshotPublisher 读取
    __mirrorSources: services.mirrorSources,
    captureBridge,
    writingHistory,
    app: services.appPort,
    settings: {
      ...DEFAULT_SETTINGS,
      ...savedSettings,
      // themes 是唯一权威源，坏类型回退默认（同 storage.ts loadSettings 的 Array.isArray 保护）
      themes: Array.isArray(savedSettings.themes) ? savedSettings.themes : DEFAULT_SETTINGS.themes,
    },
    blocks: [] as HighlightBlock[],
    paragraphMarks: [] as HighlightBlock[],
    dataVersion: 0,
    // 02 的 data.json 顶层键 → 统一设置库（settings）+ legacy-data 独立文件（其余数据键）。
    // loadData 返回 02 视角的完整顶层视图；saveData 只写变化过的键（见 host-data.ts）。
    loadData: async () => legacyData.loadData(),
    saveData: async (data) => {
      await legacyData.saveData(data);
    },
    saveSettings: async () => {
      await ctx.settings.state.set("pluginSettings", host.settings);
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
      // 补接记忆生态 analytics 的落盘依赖（legacy main.tsx 在缓存初始化后注入，合一漏接，
      // 导致复习/记忆数据只在内存、重启即丢并告警）。fileWriter 走权威独立文件，plugin 供降级与迁移。
      setPlugin(host as unknown as Plugin);
      setAnalyticsFileWriter(manager.getFileWriter());
      // 2026-12-30：把 analytics-data.json 首轮加载纳入启动主链路（带 in-flight Promise 锁）。
      // 此前没人 await 初始化，大河田野首帧 loadPasture 会读到默认 pasture=null → 返回空牧场；
      // 现在 blocks 就绪时牧场/复习等 analytics 状态也已经就绪，首开不再需要手动重载。
      try {
        await initAnalyticsStorage(host.app as unknown as App);
      } catch (e) {
        ctx.log(`analytics 初始化失败（不阻塞 blocks 载入）：${e instanceof Error ? e.message : String(e)}`);
      }
      // 相关高亮块模态依赖此注入（缺则 showRelatedBlocksModal 静默 return、点了没反应）。
      setRelatedBlocksPlugin(host as never);
      let blocks = await getBlocksFromCache();
      if (blocks.length === 0) {
        // 无缓存（首开 / 缓存被清）→ 走增量扫描入口建首份索引：空记录会全量读盘，
        // 同时顺手写入 scan-records（并带出旧 data.json 里的标题/备注），后续「刷新」只读改动文件。
        const baseline = await scanModifiedFiles(host as unknown as Plugin, []);
        blocks = baseline.updated;
        if (blocks.length > 0) {
          await saveAllBlocksToCache(blocks);
        }
      }
      // 文档手写 `#计划引用` 的反向同步：手改标签后即使不执行重扫，打开即生效。
      try {
        await syncCitationFlagsFromBlocks(blocks);
      } catch (e) {
        ctx.log(`计划引用标记同步失败（不阻塞加载）：${e instanceof Error ? e.message : String(e)}`);
      }
      host.blocks = blocks;
      try {
        host.paragraphMarks = await rescanParagraphMarks(host.app as unknown as App);
      } catch (e) {
        ctx.log(`普通段落计划引用扫描失败（不阻塞加载）：${e instanceof Error ? e.message : String(e)}`);
      }
      host.dataVersion += 1;
      ctx.log(`02 blocks 就绪 ${blocks.length} 块（缓存优先 / 空则全量扫描）`);
    },
    refreshParagraphMarks: async (paths) => {
      const app = host.app as unknown as App;
      host.paragraphMarks = await rescanParagraphMarks(app, paths);
      host.dataVersion += 1;
    },
    saveCitationItem: async (input) => {
      const app = host.app as unknown as App;
      const path = normalizePath(String(input?.filePath || ""));
      if (!path) return { ok: false, message: "缺少文件路径" };
      const af = app.vault.getAbstractFileByPath(path);
      if (!(af instanceof TFile) || af.extension !== "md") return { ok: false, message: "找不到对应笔记" };
      const opts = { planned: !!input.planned, date: input.date, note: input.note, target: input.target };
      try {
        let savedId = input.id || "";
        await withFileWriteLock(path, async () => {
          await app.vault.process(af, (src) => {
            const lines = String(src || "").replace(/\r\n?/g, "\n").split("\n");
            if (input.kind === "highlight") {
              const want = String(input.id || "").replace(/^\^/, "");
              const bare = want.startsWith("hl-") ? want : `hl-${want}`;
              let anchorIdx = -1;
              for (let i = 0; i < lines.length; i += 1) {
                const t = lines[i].trim();
                if (!t.startsWith(">")) continue;
                const m = /^>\s*\^([A-Za-z0-9_-]+)\s*$/.exec(t);
                if (!m) continue;
                if (m[1] === want || m[1] === bare || m[1] === `hl-${want}`) { anchorIdx = i; break; }
              }
              if (anchorIdx < 0) return src;
              let cIdx = anchorIdx - 1;
              while (cIdx >= 0 && !lines[cIdx].trim()) cIdx -= 1;
              if (cIdx < 0 || !lines[cIdx].trim().startsWith(">")) return src;
              const m = /^(\s*>\s?)(.*)$/.exec(lines[cIdx]) || ["", "> ", lines[cIdx]];
              const prefix = m[1] || "> ";
              const rewritten = upsertCitationMarkup(m[2] || "", opts);
              lines[cIdx] = prefix + rewritten;
              savedId = bare;
            } else {
              let start = -1;
              let end = -1;
              const tokenWanted = String(input.id || "").replace(/^\^/, "");
              if (tokenWanted && !tokenWanted.startsWith("p-")) {
                for (let i = 0; i < lines.length; i += 1) {
                  const m = /^\s*>\s*\^/.test(lines[i]) ? null : /\^([A-Za-z0-9_-]+)\s*$/.exec(lines[i]);
                  if (m && m[1] === tokenWanted) {
                    const range = findParagraphAtLine(lines.join("\n"), i);
                    if (range) { start = range.start; end = range.end; break; }
                  }
                }
              }
              if (start < 0) {
                const range = findParagraphAtLine(lines.join("\n"), Number(input.lineNumber) || 0);
                if (range) { start = range.start; end = range.end; }
              }
              if (start < 0 && input.id && host.paragraphMarks.some((b) => b.id === input.id)) {
                // 行号漂移时按锚点再兜底一遍（段尾锚点可能在内联字段之前被编辑器拆行）
                const token = String(input.id).replace(/^\^/, "");
                for (let i = 0; i < lines.length; i += 1) {
                  if (lines[i].includes(`^${token}`)) {
                    const range = findParagraphAtLine(lines.join("\n"), i);
                    if (range) { start = range.start; end = range.end; break; }
                  }
                }
              }
              if (start < 0) return src;
              const raw = lines.slice(start, end + 1).join("\n");
              const oldSplit = splitTrailingBlockId(raw);
              let next = upsertCitationMarkup(raw, opts);
              if (input.planned && !oldSplit.token) {
                const fresh = newParagraphAnchorId();
                next = next ? `${next} ^${fresh}` : `^${fresh}`;
                savedId = fresh;
              } else if (oldSplit.token) {
                savedId = oldSplit.token;
              }
              const nextLines = next.split("\n");
              lines.splice(start, end - start + 1, ...nextLines);
              // 同一段无标记且取消计划时保留原锚点（不主动破坏已有块链接）
            }
            return lines.join("\n");
          });
        });
        await host.refreshFiles([path]);
        return { ok: true, id: savedId, message: input.planned ? "已保存计划引用" : "已取消计划引用" };
      } catch (e) {
        return { ok: false, message: e instanceof Error ? e.message : String(e) };
      }
    },
    openCitationManagerModal: (opts) => {
      void import("./ports/02/components/CitationManagerModal.ts").then((m) => {
        m.openCitationManagerModal(host as never, opts);
      }).catch((e) => {
        ctx.log(`计划引用管理弹窗打开失败：${e instanceof Error ? e.message : String(e)}`);
        new Notice("计划引用管理弹窗打开失败");
      });
    },
    refreshFiles: async (paths) => {
      const app = host.app as unknown as App;
      const seen = new Set<string>();
      for (const p of paths || []) {
        const normalized = normalizePath(String(p || ""));
        if (!normalized || seen.has(normalized)) continue;
        seen.add(normalized);
        const file = app.vault.getAbstractFileByPath(normalized);
        if (file instanceof TFile && file.extension === "md") {
          try {
            await refreshSingleFile(host as unknown as LegacyKnowledgeHost, file);
          } catch (e) {
            ctx.log(`单文件增量刷新失败（${normalized}）：${e instanceof Error ? e.message : String(e)}`);
          }
        }
      }
      try {
        host.paragraphMarks = await rescanParagraphMarks(app, Array.from(seen));
        if (seen.size > 0) host.dataVersion += 1;
      } catch (e) {
        ctx.log(`段落计划引用增量刷新失败：${e instanceof Error ? e.message : String(e)}`);
      }
    },
    openFileAtLine: async (filePath, lineNumber) => {
      await ctx.navigate.openAt(filePath, lineNumber ?? 0);
    },
    deleteBlock: (blockId) => blockService.deleteBlock(blockId),
    updateBlockInFile: (blockId, content, tags, note, theme, title, existingBlock, opts) =>
      blockService.updateBlockInFile(blockId, content, tags, note, theme, title, existingBlock, opts),
    handleRate: (blockId, rating) => blockService.setRating(blockId, rating),
    toggleFavorite: (blockId) => blockService.toggleFavorite(blockId),
    setCardStatus: async (blockId, status) => {
      const block = host.blocks.find((b) => b.id === blockId);
      if (!block) return;
      if (status === undefined) {
        delete (block as { cardStatus?: CardStatus }).cardStatus;
        getCacheManager()?.updateBlockMeta(blockId, { cardStatus: undefined });
      } else {
        (block as { cardStatus?: CardStatus }).cardStatus = status;
        getCacheManager()?.updateBlockMeta(blockId, { cardStatus: status });
      }
      const label = status ? CARD_STATUS_META[status].label : "未设置（按主题派生）";
      new Notice(`状态已设为「${label}」`);
      host.dataVersion += 1;
    },
    editBlock: async (blockId) => {
      const block = host.blocks.find((b) => b.id === blockId);
      if (!block?.filePath) return;
      // 2026-12-24：以前这里只提示并跳回笔记；现在调起真正的 02 编辑弹窗，
      // 小镇居民/卡片工作台等所有「编辑高亮块」入口统一走这一处，保存回写 vault。
      showEditBlockModal(host as unknown as Parameters<typeof showEditBlockModal>[0], block);
    },
    getAllTags: () => {
      const tags = new Set<string>();
      for (const block of host.blocks) {
        for (const tag of block.tags ?? []) {
          tags.add(tag.startsWith("#") ? tag : `#${tag}`);
        }
      }
      return Array.from(tags).sort();
    },
    getAllThemes: () =>
      (host.settings.themes ?? []).map((t) => ({ name: t.name, color: t.color })),
    activateMemoryEcoView: () => {
      void ctx.navigate.openView("memory-eco-view");
    },

    // ---- 主题与卡片皮肤域（M3-56）----
    // 全部延迟引用 host（函数体在调用时才求值），写进字面量不会形成 TDZ 自引用。
    applyCardSkins: () => {
      applyCardSkinsTo(host.settings);
    },
    updateCalloutStyles: () => {
      // 与 onload 首次注入同一个 style id：换主题时是「覆盖同一份」而不是越注越多。
      updateCalloutStylesTo(host.settings.themes ?? [], CALLOUT_STYLE_ID);
    },
    updateViews: async () => {
      emitHighlightChange({ kind: "refresh", blockIds: [], source: "host.updateViews" });
      host.dataVersion += 1;
    },
    createTheme: (name, color, templateId) => createTheme(host, name, color, templateId),
    updateThemeColor: (name, color) => updateThemeColor(host, name, color),
    updateThemeSkin: (name, scope, skinId) => updateThemeSkin(host, name, scope, skinId),
    updateGlobalSkin: (scope, skinId) => updateGlobalSkin(host, scope, skinId),
    renameTheme: (oldName, newName) => renameTheme(host, oldName, newName),
    deleteTheme: (name) => deleteTheme(host, name),
    switchCurrentFileTheme: (oldTheme, newTheme) => switchCurrentFileTheme(host, oldTheme, newTheme),

    // ---- 采集入口（M3-57）----
    // 构造签名照 legacy `main.tsx:3287`：模态只吃 app / target / memoriaFolder，
    // 写面走 panelsShared 的 captureBlock / appendFlashNote（门面已开 vault 写面第二档）。
    openQuickCapture: (target = "inbox") => {
      const memoriaFolder = (host.settings?.memoriaFolder || "闪念") as string;
      const modal = new QuickCaptureModal(host.app as unknown as App, target, memoriaFolder);
      modal.open();
    },
    // ---- 跳转与服务获取（M3-57）----
    activateWritingDeskView: () => {
      void ctx.navigate.openView("writing-desk-view");
    },
    /** V6.B：整理台（独立视图，原整理模式 + 收件箱） */
    activateOrganizeDeskView: () => {
      void ctx.navigate.openView("organize-desk-view");
    },
    /** V6.1：集市 / 资源页「去反向创作」直达（短篇与组合片段创作，01 原生视图） */
    activateReverseCreationView: () => {
      void ctx.navigate.openView("workbench-knowledge-reverse-creation");
    },
    activateFieldManorView: () => {
      void ctx.navigate.openView("field-manor-view");
    },
    activateMineView: () => {
      void ctx.navigate.openView("mine-view");
    },
    // 2026-12-17：原「时光档案」入口（功能中心 / 溪流面板）统一指到变动日历（含使用概况模式）
    activateGrowthTrajectoryView: () => {
      void ctx.navigate.openView("vault-changelog-calendar");
    },
    getBlockService: () => blockService,
    // ---- 导出面板（M3-62）----
    // 动态 import：ExportModal 是 React 组件，静态 import 会把整棵 React 树拖进单测与命令表加载路径。
    showExportModal: (blocks) => {
      void import("./export-modal.tsx")
        .then((m) => {
          m.showKnowledgeExportModal(blocks ?? host.blocks);
        })
        .catch((e) => {
          ctx.log(`导出面板打开失败：${e instanceof Error ? e.message : String(e)}`);
        });
    },
    // ---- 维护域（M3-63）----
    // 四条都是「把已搬的纯函数按 legacy 的顺序串起来」，不新增依赖件。
    rescanBlocks: async (mode) => {
      const app = host.app as unknown as App;
      const baseline = host.blocks;
      // 重扫必须带入现有块的用户元数据（标题/备注/评分等只存插件数据，不带会被兜底标题覆盖）
      const existingData = toExistingBlockData(baseline);
      if (mode === "full") host.blocks = [];
      try {
        let fresh: HighlightBlock[];
        if (mode !== "full" && host.settings?.enableIncrementalScan !== false) {
          // 日常「刷新」：mtime 未变的文件不读盘，只重扫改动文件；首轮无 scan-records 时自动退化为一次全量
          const inc = await scanModifiedFiles(host as unknown as Plugin, baseline);
          fresh = inc.updated;
        } else {
          // 完整重扫：逐篇读 markdown，并刷新全量 scan-records 供后续增量使用
          fresh = await scanAllFiles(app, existingData, host as unknown as Plugin);
        }
        host.blocks = fresh;
        // 重扫后同样反向同步 `#计划引用`，并取回「静态块 + 动态元数据」合并态：
        // 此前 host.blocks 直接换成扫描原始块，planToCite / 收藏 / 评分等动态字段会被冲掉。
        await syncCitationFlagsFromBlocks(fresh).catch((e) => {
          ctx.log(`重扫后计划引用标记同步失败：${e instanceof Error ? e.message : String(e)}`);
        });
        await saveAllBlocksToCache(fresh);
        host.blocks = getCacheManager()?.getMergedBlocks?.() ?? fresh;
        host.dataVersion += 1;
        emitHighlightChange({ kind: "refresh", blockIds: [], source: `host.rescanBlocks:${mode}` });
        new Notice(
          mode === "full" ? `已重新扫描全库：${fresh.length} 个高亮块` : `缓存已刷新：${fresh.length} 个高亮块`,
        );
        ctx.log(`02 rescanBlocks(${mode}) → ${fresh.length} 块`);
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        ctx.log(`重扫失败：${msg}`);
        new Notice(`重扫失败：${msg}`);
      }
    },
    pruneGhostBlocks: async () => {
      if (host.blocks.length === 0) return 0;
      const groups = new Map<string, HighlightBlock[]>();
      for (const b of host.blocks) {
        if (!b.filePath) continue;
        const arr = groups.get(b.filePath);
        if (arr) arr.push(b);
        else groups.set(b.filePath, [b]);
      }
      // 一次全库扫描建表：filePath 失效的块查这张表兜底，避免逐块读全库
      const anchorIndex = await buildAnchorIndex(host.app as unknown as App);
      const vault = (host.app as unknown as App).vault;
      const ghostIds = new Set<string>();
      for (const [filePath, list] of groups) {
        const file = vault.getAbstractFileByPath(filePath);
        if (!(file instanceof TFile)) {
          for (const b of list) if (!anchorIndex.has(b.id)) ghostIds.add(b.id);
          continue;
        }
        let content = "";
        try {
          content = await vault.cachedRead(file);
        } catch {
          continue; // 读失败（文件锁定等瞬态）：保守跳过，不误删
        }
        const lines = content.split("\n");
        for (const b of list) {
          // RH1：锚点必须在自己的 callout 里才算存活（只看 ^id 是否出现，孤儿锚点永远清不掉）
          if (!hasOwnedAnchor(lines, b.id) && !anchorIndex.has(b.id)) ghostIds.add(b.id);
        }
      }
      if (ghostIds.size === 0) return 0;
      host.blocks = host.blocks.filter((b) => !ghostIds.has(b.id));
      const manager = getCacheManager();
      for (const id of ghostIds) {
        await manager?.deleteCachedBlock(id);
        removeBlockData(id);
      }
      await saveAllBlocksToCache(host.blocks);
      host.dataVersion += 1;
      emitHighlightChange({ kind: "refresh", blockIds: [], source: "host.pruneGhostBlocks" });
      ctx.log(`存活校验剔除 ${ghostIds.size} 个幽灵块`);
      return ghostIds.size;
    },
    cleanDirtyBlocks: async () => {
      if (!Array.isArray(host.blocks)) return 0;
      const bad = host.blocks.filter((b) => {
        const raw = b as unknown as Record<string, unknown>;
        const badTags = raw.tags != null && !Array.isArray(raw.tags);
        const badTheme = raw.theme != null && typeof raw.theme !== "string";
        const c = raw.createdAt;
        let badCreated = false;
        if (c != null) {
          const n = typeof c === "number" ? c : Number(c);
          if (!Number.isFinite(n)) badCreated = true;
          else {
            const ms = n < 1e12 ? n * 1000 : n;
            const y = new Date(ms).getFullYear();
            if (y < 2000 || y > 2100) badCreated = true;
          }
        }
        return badTags || badTheme || badCreated;
      });
      if (bad.length === 0) return 0;
      host.blocks = host.blocks.map((b) => normalizeHighlightBlock(b as Partial<HighlightBlock>));
      try {
        await saveAllBlocksToCache(host.blocks);
      } catch (e) {
        ctx.log(`脏数据落盘失败：${e instanceof Error ? e.message : String(e)}`);
      }
      host.dataVersion += 1;
      emitHighlightChange({ kind: "refresh", blockIds: [], source: "host.cleanDirtyBlocks" });
      return bad.length;
    },
    fixDefectiveCallouts: async () => {
      const res = await fixDefectiveCallouts(host.app as unknown as App);
      if (res.errors.length) ctx.log(`补缺陷块锚点 ${res.errors.length} 处报错：${res.errors.slice(0, 3).join(" / ")}`);
      if (res.fixed > 0) {
        host.dataVersion += 1;
        emitHighlightChange({ kind: "refresh", blockIds: [], source: "host.fixDefectiveCallouts" });
      }
      return res.fixed;
    },
    // ---- 格式体检 / 采集（M3-64）----
    auditFormatIssues: async () => {
      const results = await auditAllFormatIssues(host.app as unknown as App);
      const total = results.reduce((n, r) => n + r.issues.length, 0);
      return { files: results.length, total, text: summarizeFormatAudit(results) };
    },
    fixAnchorSpacing: async () => {
      const app = host.app as unknown as App;
      let filesFixed = 0;
      let linesFixed = 0;
      for (const file of app.vault.getMarkdownFiles()) {
        let before = "";
        try {
          before = await app.vault.read(file);
        } catch {
          continue;
        }
        if (!before.includes("^hl-")) continue;
        if (fixAnchorSpacingText(before).fixed === 0) continue;
        // 二次校验放在 process 回调里（基于最新内容重算），并用写锁串行化——
        // 这个动作会改用户的笔记，读-改-写必须防并发覆盖。
        await withFileWriteLock(file.path, async () => {
          await app.vault.process(file, (data: string) => {
            const res = fixAnchorSpacingText(data);
            if (res.fixed > 0) linesFixed += res.fixed;
            return res.fixed > 0 ? res.content : data;
          });
        });
        filesFixed += 1;
      }
      if (linesFixed > 0) {
        host.dataVersion += 1;
        emitHighlightChange({ kind: "refresh", blockIds: [], source: "host.fixAnchorSpacing" });
      }
      ctx.log(`补锚点后空行：${filesFixed} 篇 / ${linesFixed} 处`);
      return { filesFixed, linesFixed };
    },
    insertDraftIdea: async () => {
      const app = host.app as unknown as App;
      const file = app.workspace.getActiveFile();
      if (!(file instanceof TFile)) {
        new Notice("请先打开一个 Markdown 文档");
        return false;
      }
      // 动态 import：promptModal 拉 obsidian 的 Modal，appendDraft 在视图文件里
      // （静态 import 会把整棵写作台视图拖进命令表加载路径，M3-56 同款坑）。
      const [{ promptTextModal }, { appendDraft }] = await Promise.all([
        import("./ports/02/utils/promptModal.ts"),
        import("./ports/02/views/WritingDeskView/writingDeskUtils.ts"),
      ]);
      const text = await promptTextModal(app, {
        title: "追加写作草稿想法",
        hint: "将自动带时间戳追加到当前文档的「写作构想与草稿」区。",
        placeholder: "写一条想法…",
        okLabel: "追加",
      });
      if (text === null || !text.trim()) {
        new Notice("已取消");
        return false;
      }
      await appendDraft(app, file, text.trim());
      new Notice("已追加到写作草稿区");
      return true;
    },
    // ---- 诊断弹窗（M3-65）----
    // 裸 DOM Modal，不是 React 组件，所以静态 import 也不会拖组件树；
    // 但它只在点命令时用一次，仍走动态 import 保持一致（加载路径不背常量）。
    showDiagnosticModal: () => {
      void import("./modals/diagnostic-modal.ts")
        .then((m) => {
          m.openDiagnosticModal({
            // KnowledgeManifest 只有 id / dir（version 在 manifest.json 里，不在门面上），
            // 报告头会显示版本为「-」，属已知差异，记在 docs/86
            manifest: { id: services.manifest.id, version: services.manifest.version },
            blocks: host.blocks,
            app: host.app,
          });
        })
        .catch((e) => {
          ctx.log(`诊断弹窗打开失败：${e instanceof Error ? e.message : String(e)}`);
          new Notice("诊断弹窗打开失败，详见运行日志");
        });
    },
    // ---- 全面自检弹窗（M3-66）----
    showSelfCheckModal: () => {
      void import("./modals/selfcheck-modal.ts")
        .then((m) => {
          // 02 块存储的真实位置是「插件目录 / cache/knowledge」（权威定义在
          // `ports/02/cache/fileUtils.ts` 的 `getCacheDirPath()`）。但那是 AtomicFileWriter 的
          // 私有方法，ports 是冻结镜像不能加公开访问器 —— 这里按同一口径复述一次路径，
          // 供自检的「块存储分片 / 迁移状态」两项去找 block-store/ 与 blocks.json。
          // 传空会让这两项误报「未找到分片目录（可能仍用旧单体）」，那是假警。
          const cacheRoot = `${host.app.vault.configDir}/plugins/${services.manifest.id}/cache/knowledge`;
          const logs = getRuntimeLog()?.getAll() ?? [];
          m.openSelfCheckModal({
            // selfCheck 只读 manifest.version / manifest.dir 两个字段；version 在 KnowledgeManifest
            // 门面上没有（与 M3-65 诊断弹窗同一差异），不传则报告里显示「?」，不编造版本号。
            target: {
              app: host.app,
              blocks: host.blocks,
              manifest: { id: services.manifest.id, dir: cacheRoot },
              settings: host.settings,
              // 日志已统一到内核 runtime log（02 的 diagnosticStore 不在合一里），
              // 按 selfCheck 认的 { type, level } 两个字段映射过去
              errorLog: logs.map((e) => ({ type: e.level, level: e.level })),
              calloutStyleId: CALLOUT_STYLE_ID,
            } as never,
            fixDirty: () => host.cleanDirtyBlocks(),
            noteHealth: () => {
              void import("./ports/02/services/memoryService.ts")
                .then((mm) => mm.getMemoryService()?.append("health", undefined, "运行了一次健康自检"))
                .catch(() => {
                  /* 留痕失败不影响自检结果 */
                });
            },
          });
        })
        .catch((e) => {
          ctx.log(`自检弹窗打开失败：${e instanceof Error ? e.message : String(e)}`);
          new Notice("自检弹窗打开失败，详见运行日志");
        });
    },
    // ---- 多段选择（M3-67）----
    // legacy 的 multiSelect 是模块级纯函数（状态也存模块级），所以这里只是转发；
    // 宿主整体传进去，因为完成选择时要 `new AddBlockModal(host, ...)`（要 blocks/settings/主题方法）。
    markMultiSelectStart: () => {
      void import("./ports/02/multiSelect.ts")
        .then((m) => m.markSelectionStart(host as never))
        .catch((e) => {
          ctx.log(`多段选择失败：${e instanceof Error ? e.message : String(e)}`);
          new Notice("多段选择失败，详见运行日志");
        });
    },
    // ---- 战线模态（M3-68）----
    // 组件（`components/frontline/FrontlineModal.tsx`）与服务（`services/frontlineService.ts`）
    // 都是字节复制，一行未改。两处「合一口径」在壳里：`plugin` 换成跳转表、`isMobile` 不传。
    //
    // 服务是**首次打开时**initialized（legacy 在 onload 里 init，为了当天自动弹窗读
    // lastShownDate；自动弹窗开关还没有 UI，所以这里没必要占启动时间）。
    showFrontlineModal: () => {
      void import("./ports/02/services/frontlineService.ts")
        .then(async (svc) => {
          if (!svc.getFrontlineService()) {
            // legacy 把 `this.manifest.dir!`（桌面端是**绝对路径**）交给 vault.adapter，
            // 而 adapter 以 vault 根为工作目录 —— 实机只会拼成 `<vault>/C:/…` 这种垃圾树
            // （memoryService 为此专门写了 toVaultRelative）。合一里直接给 vault 相对路径。
            const cacheRel = `${host.app.vault.configDir}/plugins/${services.manifest.id}/cache/knowledge`;
            svc.initFrontlineService(host.app as unknown as App, cacheRel);
          }
          const m = await import("./modals/frontline-modal.tsx");
          m.openFrontlineModal({
            app: host.app,
            blocks: host.blocks,
            quickTargets: {
              // 唯一有落点的一个：闪念视图 M3-30 已接回
              activateFlomoView: () => {
                void ctx.navigate.openView("flomo-view");
              },
              // 下面三个新仓**只有调用方、没有实现**（实查：showRandomRoamModal /
              // showInboxModal / showTopographyModal 在 ports 里全是 `p.xxx?.()`）。
              // 故意不填：组件的 typeof 守卫会让它们「点了只关面板」，不做假按钮。
              // 补齐点分别是 RandomRoamModal / InboxModal / TopographyModal 三批。
            },
          });
        })
        .catch((e) => {
          ctx.log(`战线面板打开失败：${e instanceof Error ? e.message : String(e)}`);
          new Notice("战线面板打开失败，详见运行日志");
        });
    },
    // ---- 主题与标签总览（用户画像）模态（M3-69）----
    // 组件字节复制（645 行，SHA 9F5C3327AF0A）。它只要 5 个 plugin 成员，4 个在 host 上现成，
    // 第 5 个 `closeModal` 由壳提供。settings 必须传引用：组件会 `settings.topoPinned = next`
    // 再调 saveSettings，拷一份就等于「置顶点了、关掉就没了」。
    showTopographyModal: () => {
      void import("./modals/topography-modal.tsx")
        .then((m) => {
          m.openTopographyModal({
            app: host.app,
            blocks: host.blocks,
            settings: host.settings as unknown as Record<string, unknown>,
            saveSettings: () => host.saveSettings(),
            updateViews: () => host.updateViews(),
          });
        })
        .catch((e) => {
          ctx.log(`用户画像面板打开失败：${e instanceof Error ? e.message : String(e)}`);
          new Notice("用户画像面板打开失败，详见运行日志");
        });
    },
    // ---- 收件箱（M3-70）----
    // 组件是 4 件字节复制（inbox/）+ ProgressBar，纯受控：10 个副作用全走 props，
    // 所以合一口径全在壳（`modals/inbox-modal.tsx`）里。这里只补它调用的两个写面方法。
    showInboxModal: () => {
      void import("./modals/inbox-modal.tsx")
        .then((m) => {
          m.openInboxModal({
            app: host.app,
            blocks: host.blocks,
            settings: host.settings,
            saveSettings: () => host.saveSettings(),
            refreshViews: () => host.refreshViews(),
            retitleCalloutTheme: (blockId, theme, silent) => host.retitleCalloutTheme(blockId, theme, silent),
            updateBlockInFile: (blockId, content, tags, note, theme, title, existingBlock) =>
              host.updateBlockInFile(blockId, content, tags, note, theme, title, existingBlock),
            openFileAtLine: (filePath, lineNumber, blockId) => host.openFileAtLine(filePath, lineNumber, blockId),
            editBlock: (blockId) => host.editBlock(blockId),
            collectInboxBlocks: () => host.collectInboxBlocks(),
            // 主题管理子模态：7 个方法 M3-56 已接，直接透传
            createTheme: (name, color, templateId) => host.createTheme(name, color, templateId),
            updateThemeColor: (name, color) => host.updateThemeColor(name, color),
            updateThemeSkin: (name, scope, skinId) =>
              host.updateThemeSkin(name, scope as "view" | "doc", skinId == null ? null : Number(skinId)),
            updateGlobalSkin: (scope, skinId) =>
              host.updateGlobalSkin(scope as "view" | "doc", skinId == null ? null : Number(skinId)),
            renameTheme: (oldName, newName) => host.renameTheme(oldName, newName),
            deleteTheme: (name) => host.deleteTheme(name),
          });
        })
        .catch((e) => {
          ctx.log(`收件箱打开失败：${e instanceof Error ? e.message : String(e)}`);
          new Notice("收件箱打开失败，详见运行日志");
        });
    },
    // 方法体来自 `legacy/02-高亮块/src/main.tsx:791`（45 行）。只换三处宿主口径：
    //   `this.blocks` → `host.blocks`、`this.app` → `host.app as unknown as App`、
    //   `recordDiagnostic` / `setSafeTimeout` / `scanBlocks` → `ctx.log` / `setTimeout` / `rescanBlocks`。
    // 其余逐字保留，特别是「改前先读、`withFileWriteLock` 内再读一次比对，内容变了就放弃」——
    // 这条是防「用户在编辑区改了同一行、插件拿旧 content 覆盖回去」的唯一闸门。
    retitleCalloutTheme: async (blockId, newTheme, silent = false) => {
      try {
        const block = host.blocks.find((b) => b.id === blockId);
        if (!block) return;
        const app = host.app as unknown as App;
        const file = app.vault.getAbstractFileByPath(block.filePath) as TFile | null;
        if (!file) {
          new Notice("找不到源文件");
          return;
        }
        const content = await app.vault.read(file);
        const lines = content.split("\n");
        const range = findCalloutRangeInFile(lines, blockId);
        const calloutStart = range.calloutStart;
        if (calloutStart < 0) {
          new Notice("找不到 callout 起始位置");
          return;
        }
        const firstLine = lines[calloutStart];
        const re = /^(\s*>?\s*\[!highlight)(?:-[^\]]+)?(\])/;
        const suffix = themeNameToCalloutSuffix(newTheme);
        const newFirst = firstLine.replace(re, (_m: string, g1: string, g2: string) =>
          (suffix ? `${g1}-${suffix}` : g1) + g2,
        );
        if (newFirst === firstLine) return;
        lines[calloutStart] = newFirst;
        const nextContent = lines.join("\n");
        let skipped = false;
        await withFileWriteLock(file.path, async () => {
          const current = await app.vault.read(file);
          if (current !== content) {
            skipped = true;
            return;
          }
          await app.vault.modify(file, nextContent);
        });
        if (skipped) {
          if (!silent) new Notice("文件已被修改，已跳过主题切换，请重试");
          return;
        }
        block.theme = newTheme;
        if (!silent) {
          new Notice(`已切换主题：${newTheme}`);
          setTimeout(() => void host.rescanBlocks("refresh"), 300);
        }
      } catch (e) {
        ctx.log(`[retitleCalloutTheme] 失败：${e instanceof Error ? e.message : String(e)}`);
        new Notice("切换主题失败，请检查控制台");
      }
    },
    // 方法体来自 `legacy/02-高亮块/src/main.tsx:4031`（40 行）。
    // `this.refreshViews()` → `host.refreshViews()`；其余判定（哪些算「未分配」）一字未动。
    collectInboxBlocks: async () => {
      const isUnassigned = (b: HighlightBlock) => {
        const t = b?.theme == null ? "" : String(b.theme).trim();
        return t === "" || t === "未分类";
      };
      const targets = (host.blocks || []).filter(isUnassigned);
      if (targets.length === 0) {
        new Notice("没有待分配的高亮块，收件箱是空的");
        return;
      }
      // 保证「收件箱」是真实主题（可被分配、改色、删除），而非视图里的虚拟兜底
      if (!(host.settings.themes || []).some((t) => t?.name === INBOX_THEME)) {
        await createTheme(host as never, INBOX_THEME, "#6366f1");
      }
      let ok = 0;
      for (const b of targets) {
        try {
          await host.retitleCalloutTheme(b.id, INBOX_THEME, true);
          ok += 1;
        } catch (e) {
          ctx.log(`[collectInboxBlocks] 失败：${e instanceof Error ? e.message : String(e)}`);
        }
      }
      await host.refreshViews();
      new Notice(`已把 ${ok} 个高亮块归入「${INBOX_THEME}」`);
    },
    refreshViews: async () => {
      // 换新引用是必须的：React 侧 useMemo 依赖 `blocks`，原地改属性不会重算（legacy 原注释）
      host.blocks = [...host.blocks];
      host.dataVersion += 1;
      await host.updateViews();
    },
    // ---- 溪流与地层（M3-71）----
    // 两件组件都是字节复制（RandomRoamModal 324 行 / StreamStrataModal 512 行），
    // 依赖（HighlightBlockCard / streamSampler / memoryService / analyticsStorage）全在仓。
    // StreamStrataModal 只碰 plugin 的 3 个成员：blocks（轮询等缓存加载）、
    // settings.streamHistoryLimit、showTimeArchiveModal —— 前两个 host 现成，第三个见壳。
    showStreamStrataModal: () => {
      void import("./modals/stream-strata-modal.tsx")
        .then((m) => {
          m.openStreamStrataModal({
            app: host.app,
            blocks: host.blocks,
            settings: host.settings,
            saveSettings: () => host.saveSettings(),
            refreshViews: () => host.refreshViews(),
            openFileAtLine: (filePath, lineNumber, blockId) => host.openFileAtLine(filePath, lineNumber, blockId),
            toggleFavorite: (blockId) => host.toggleFavorite(blockId),
            togglePlanToCite: (blockId) => host.togglePlanToCite(blockId),
            handleRate: (blockId, rating) => host.handleRate(blockId, rating),
            saveBlockContent: (blockId, content) => host.saveBlockContent(blockId, content),
            editBlock: (blockId) => host.editBlock(blockId),
            openFlomoAndFocus: (blockId) => {
              // legacy `activateFlomoViewAndFocus(blockId)`：切到闪念视图并定位该块。
              // 合一的 openView 不带参数，所以退化为「打开闪念视图」（定位靠视图自己的入口）——如实记缺口。
              void ctx.navigate.openView("flomo-view");
              ctx.log(`溪流面板「在闪念中打开」：已切到闪念视图（未传 blockId=${blockId}，openView 无参数通道）`);
            },
            // legacy 是弹「时光档案」模态；2026-12-17 起时光档案精简并入变动日历「使用概况」，统一落到变动日历
            openTimeArchive: () => {
              void ctx.navigate.openView("vault-changelog-calendar");
            },
          });
        })
        .catch((e) => {
          ctx.log(`溪流面板打开失败：${e instanceof Error ? e.message : String(e)}`);
          new Notice("溪流面板打开失败，详见运行日志");
        });
    },
    saveBlockContent: async (blockId, content) => {
      const block = host.blocks.find((b) => b.id === blockId);
      if (!block) return;
      await host.updateBlockInFile(blockId, content, block.tags || [], block.note, block.theme, block.title, block);
      new Notice("已保存正文");
    },
    togglePlanToCite: async (blockId) => {
      const block = host.blocks.find((b) => b.id === blockId);
      if (!block) return;
      const next = !block.planToCite;
      // 先写文档标签，再写动态标记：标签是用户可见的真相，写失败时下面仍保留标记兜底；
      // 顺序反过来会在 modify 事件抢跑时被「无标签 → 清标记」误撤回。
      await syncPlanTagToFile(block, next).catch((e) => {
        ctx.log(`计划引用标签同步失败：${e instanceof Error ? e.message : String(e)}`);
      });
      block.planToCite = next;
      await getCacheManager()?.updateBlockMeta(blockId, { planToCite: next } as never);
      new Notice(next ? "已加入计划引用" : "已取消计划引用");
      await host.refreshViews();
    },
    // ---- 主视图切换菜单（M3-72）----
    // 菜单本体 `views/viewSwitcher.ts` 早已在仓（字节复制 6197 字节，一行未改）。
    // 它只要两样：`plugin.app`（判断当前视图打勾）与 14 个 `activateXxx()`。
    // 合一里视图不是主类方法 → 按 TAB_VIEWS 清单生成同名 facade，全部指向 `ctx.navigate.openView`。
    // 动态 import：`viewSwitcher` 会 import `./index`（shim 是 .tsx），静态引入会让单测加载链崩。
    showViewSwitcher: (evt) => {
      void import("./ports/02/views/viewSwitcher.ts")
        .then(({ showViewSwitcher, TAB_VIEWS }) => {
          const facade: Record<string, unknown> = { app: host.app };
          for (const v of TAB_VIEWS) {
            facade[v.method] = () => ctx.navigate.openView(v.type);
          }
          showViewSwitcher(facade as never, evt);
        })
        .catch((e) => {
          ctx.log(`主视图切换菜单失败：${e instanceof Error ? e.message : String(e)}`);
          new Notice("主视图切换菜单打开失败，详见运行日志");
        });
    },
    // legacy `registerCommands.ts:328`：找到今日工作台标签就提到前面，找不到**静默**。
    // 合一保持原样（不补假提示），视图 type 与 legacy 常量同名，所以过滤条件不变。
    focusHighlightView: () => {
      const app = host.app as unknown as App;
      const leaf = app.workspace.getLeavesOfType?.("highlight-blocks-view")?.[0];
      if (leaf) void app.workspace.revealLeaf?.(leaf);
    },
    // ---- 两条导出（M3-72）：方法体是 legacy registerCommands.ts:18-45 的两支 wrapper ----
    // 只搬 wrapper 的提示文案，导出本体在 `cache/snapshotPublisher.ts`（字节复制 22959 字节）。
    exportSnapshot: async () => {
      const includeDocs =
        (host.settings as unknown as Record<string, unknown>)?.snapshotIncludeDocs !== false;
      try {
        const { publishSnapshot } = await import("./ports/02/cache/snapshotPublisher.ts");
        const r = await publishSnapshot(host as unknown as Plugin, { includeDocs });
        if (!r.ok) {
          new Notice(`App 镜像导出失败：${r.error || "未知原因"}`);
          return;
        }
        if (r.noData) {
          new Notice("当前没有可用的高亮块数据（插件可能仍在扫描中），已保留上一份 App 镜像");
          return;
        }
        const size = (r.bytes / 1048576).toFixed(2);
        new Notice(
          r.skipped
            ? `App 镜像已是最新（${r.blockCount} 块 / ${r.docCount} 篇，内容没变不重写）`
            : `已导出 App 镜像：${r.blockCount} 块 / ${r.docCount} 篇 / ${size}MB / ${r.ms}ms · 高亮块镜像/snapshot.json`,
        );
      } catch (e) {
        ctx.log(`App 镜像导出抛错：${e instanceof Error ? e.message : String(e)}`);
        new Notice("App 镜像导出失败，详见运行日志");
      }
    },
    exportCurrentDocFull: async () => {
      try {
        const { exportCurrentDocFullText } = await import("./ports/02/cache/snapshotPublisher.ts");
        const r = await exportCurrentDocFullText(host as unknown as Plugin);
        if (!r.ok) {
          new Notice(`导出全文失败：${r.error || "未知原因"}`);
          return;
        }
        new Notice(`已导出全文：${r.path}（${r.chars} 字）`);
      } catch (e) {
        ctx.log(`导出全文抛错：${e instanceof Error ? e.message : String(e)}`);
        new Notice("导出全文失败，详见运行日志");
      }
    },
    // ---- 维护面板 / 收尾模态（M3-73）----
    // 面板类不是 Modal 子类，legacy 直接 `ReactDOM.createRoot` 挂到 body 的容器上；
    // 这里保持同一挂载方式（容器 id 也照抄），这样样式与「点关闭 = 卸载 + 删容器」的语义不变。
    showDataMaintenancePanel: () => {
      const cacheManager = getCacheManager();
      if (!cacheManager) {
        new Notice("缓存系统未就绪，请稍后再试");
        return;
      }
      const active = (host.app as unknown as App).workspace.getActiveFile();
      const currentFile = active ? { path: active.path, name: active.name } : null;

      if (dataMaintenanceRoot) {
        dataMaintenanceRoot.unmount();
        dataMaintenanceRoot = null;
      }
      const existing = document.getElementById("hb-data-maintenance-container");
      if (existing) existing.remove();

      const container = document.createElement("div");
      container.id = "hb-data-maintenance-container";
      document.body.appendChild(container);

      void Promise.all([
        import("react"),
        import("react-dom/client"),
        import("./ports/02/components/DataMaintenanceModal.tsx"),
        import("./ports/02/components/ErrorBoundary.tsx"),
      ])
        .then(([React, ReactDOM, modalMod, ebMod]) => {
          const root = ReactDOM.createRoot(container);
          dataMaintenanceRoot = root;
          const close = () => {
            root.unmount();
            dataMaintenanceRoot = null;
            container.remove();
          };
          root.render(
            React.createElement(
              ebMod.ErrorBoundary,
              { fallback: "数据维护面板加载出错" },
              React.createElement(modalMod.DataMaintenanceModal, {
                app: host.app as unknown as App,
                cacheManager,
                currentFile,
                onFixCurrentFile: () => {
                  void host.checkAndFixCurrentDocument();
                },
                onAfterFix: () => {
                  void host.loadBlocks();
                },
                onRunMaintenance: (key: string) => {
                  switch (key) {
                    case "selfcheck":
                      host.showSelfCheckModal();
                      break;
                    case "diagnostics":
                      host.showDiagnosticModal();
                      break;
                    case "cleanDirty":
                      void host
                        .cleanDirtyBlocks()
                        .then((n) => new Notice(n > 0 ? `已修复 ${n} 处脏数据` : "未发现脏数据"))
                        .catch((err) =>
                          new Notice(`修复脏数据失败：${err instanceof Error ? err.message : String(err)}`),
                        );
                      break;
                    case "pruneGhosts":
                      void host
                        .pruneGhostBlocks()
                        .then((n) => new Notice(n > 0 ? `已清理 ${n} 个幽灵块` : "未发现幽灵块，缓存健康"))
                        .catch((err) =>
                          new Notice(`清理幽灵块失败：${err instanceof Error ? err.message : String(err)}`),
                        );
                      break;
                    case "cleanMeta":
                      void host.cleanLegacyMetadata();
                      break;
                    case "posDiag":
                      host.showPosDiagStats();
                      break;
                  }
                },
                onClose: close,
              }),
            ) as never,
          );
        })
        .catch((e) => {
          ctx.log(`数据维护面板打开失败：${e instanceof Error ? e.message : String(e)}`);
          container.remove();
          new Notice("数据维护面板加载失败，详见运行日志");
        });
    },
    showTagManagementPanel: () => {
      const containerId = "hb-tag-management-container";
      if (tagManagementRoot) {
        tagManagementRoot.unmount();
        tagManagementRoot = null;
      }
      const existing = document.getElementById(containerId);
      if (existing) existing.remove();

      const container = document.createElement("div");
      container.id = containerId;
      document.body.appendChild(container);

      void Promise.all([
        import("react"),
        import("react-dom/client"),
        import("./ports/02/components/TagManagementPanel.tsx"),
        import("./ports/02/components/ErrorBoundary.tsx"),
      ])
        .then(([React, ReactDOM, panelMod, ebMod]) => {
          const root = ReactDOM.createRoot(container);
          tagManagementRoot = root;
          const close = () => {
            root.unmount();
            tagManagementRoot = null;
            container.remove();
          };
          root.render(
            React.createElement(
              ebMod.ErrorBoundary,
              { fallback: "标签治理面板加载出错" },
              React.createElement(panelMod.TagManagementPanel, {
                app: host.app as unknown as App,
                // 面板会直接写 `plugin.settings.tagAliases` 再 `saveSettings(plugin, settings)`，
                // 所以这里传 host 本体：settings 是同一引用，赋值立刻生效。
                plugin: host,
                blocks: host.blocks,
                tagColors: host.settings.tagColors || {},
                isMobile: Platform.isMobile,
                onClose: close,
              } as never),
            ) as never,
          );
        })
        .catch((e) => {
          ctx.log(`标签治理面板打开失败：${e instanceof Error ? e.message : String(e)}`);
          container.remove();
          new Notice("标签治理面板加载失败，详见运行日志");
        });
    },
    /**
     * 使用频次。allKeys 的视图部分由命令表里 `kind:"view"` 的条目反推（命令表已覆盖全部
     * 17 个视图入口），不再手抄一份视图 id —— 两处清单会漂移，而漂移的结果是「从没点过」误报。
     */
    showUsageLogModal: () => {
      const viewKeys = Array.from(
        new Set(
          KNOWLEDGE_COMMANDS.filter((s) => s.target.kind === "view").map(
            (s) => (s.target as { view: string }).view,
          ),
        ),
      ).map((v) => makeKey("view", v));
      const cmdKeys = KNOWLEDGE_COMMANDS.map((s) => makeKey("cmd", s.id));
      const allKeys = [...viewKeys, ...cmdKeys];
      void import("./ports/02/components/UsageLogModal.tsx")
        .then((m) => {
          // 只读 `app` 与 `manifest`（usageLogPath 用），传 host 本体即可
          new m.UsageLogModal(host.app as unknown as App, host, allKeys).open();
        })
        .catch((e) => {
          ctx.log(`使用频次面板打开失败：${e instanceof Error ? e.message : String(e)}`);
          new Notice("使用频次面板加载失败，详见运行日志");
        });
    },
    /**
     * 清理旧动态元数据（`registerCommands.ts:512-560` 原样重放）：
     * 先扫描 → 列出将删的行 → `window.confirm` 二次确认 → 逐文件带写锁精确删，
     * 写前重读比对基线（确认框期间用户可能正在编辑）。
     */
    cleanLegacyMetadata: async () => {
      const app = host.app as unknown as App;
      const files = app.vault.getMarkdownFiles();
      const targets: Array<{ file: TFile; hits: LegacyMetaHit[]; cleaned: string; original: string }> = [];
      let totalHits = 0;
      for (const file of files) {
        if (!(file instanceof TFile)) continue;
        let content: string;
        try {
          content = await app.vault.read(file);
        } catch {
          continue;
        }
        const { cleaned, hits } = stripLegacyDynamicMetadata(content);
        if (hits.length === 0) continue;
        // 清理后整篇为空 → 不写（绝不能把用户的笔记清成空文件）
        if (cleaned.trim() === "") continue;
        targets.push({ file, hits, cleaned, original: content });
        totalHits += hits.length;
      }
      if (targets.length === 0) {
        new Notice("未发现旧版动态元数据，无需清理");
        return;
      }
      const preview = targets
        .slice(0, 8)
        .map((t) => `${t.file.path}：${t.hits[0].line.trim()}`)
        .join("\n");
      const ok = window.confirm(
        `将清理 ${targets.length} 个文件中的 ${totalHits} 行旧版动态元数据。\n\n` +
          "只删除形如 [copied:: 3] 的整行（插件旧版写入的机器值），" +
          "不会动你手写的其它行，也不会碰引用块里的 [xxx:: ...]。\n\n" +
          `将被删除的行（最多列 8 条）：\n${preview}\n\n确认继续？`,
      );
      if (!ok) {
        new Notice("已取消清理");
        return;
      }
      let cleanedCount = 0;
      let skipped = 0;
      for (const t of targets) {
        try {
          await withFileWriteLock(t.file.path, async () => {
            const now = await app.vault.read(t.file);
            if (now !== t.original) {
              skipped += 1;
              return;
            }
            await app.vault.modify(t.file, t.cleaned);
            cleanedCount += 1;
          });
        } catch (e) {
          ctx.log(`清理旧元数据失败（${t.file.path}）：${e instanceof Error ? e.message : String(e)}`);
        }
      }
      new Notice(
        `已清理 ${cleanedCount} 个文件中的旧动态元数据（共 ${totalHits} 行）` +
          (skipped ? ` · ${skipped} 个文件在确认期间被修改，已跳过` : ""),
        8000,
      );
    },
    /** 定位诊断统计（`main.tsx:4290`）：只读计数 + 失败明细点行跳文档 */
    showPosDiagStats: () => {
      // 字面量阶段 host 的类型是 Omit<…, keyof RenderHostMembers>（渲染域由 Object.assign 补齐），
      // 这里要读 posDiag 计数/明细，必须先宽化成完整门面。
      const rh = host as unknown as LegacyKnowledgeHost;
      const d = rh.getPosDiagSnapshot();
      const lines: string[] = [];
      lines.push("=== 定位诊断统计 (P0) ===");
      const comparable = d.total - d.mcNull - d.mcNoBlocks - d.mcMiss;
      lines.push(`采样样本(本会话 posAtDOM 成功解析的 callout): ${d.total}`);
      lines.push(`可对比(在 metadataCache.blocks 中找到该锚点): ${comparable}`);
      lines.push(`锚点行不一致(posAtDOM≠metadataCache): ${d.mismatch}`);
      lines.push(`metadataCache 缓存缺失(已解析id不在blocks中): ${d.mcMiss}`);
      lines.push(`textContent(400字符)兜底命中(posAtDOM 完全失败): ${d.textFallback}`);
      lines.push(`解析失败(posAtDOM窗口与textContent均无锚点): ${d.fail}`);
      lines.push(`metadataCache 缓存未就绪(getFileCache=null): ${d.mcNull}`);
      lines.push(`文件无 blocks 属性: ${d.mcNoBlocks}`);
      let verdict: string;
      if (d.total === 0) {
        verdict = "⚠️ 本会话尚未采集样本：请打开/滚动过含高亮块的文档后重试。";
      } else if (d.mcNull > 0) {
        verdict = `🟠 ${d.mcNull} 次 metadataCache 未就绪(getFileCache=null)，属时序问题，需等 resolved 或 await 单文件重扫后再取。可对比 ${comparable} 次。`;
      } else if (d.mcMiss > 0 || d.mcNoBlocks > 0) {
        verdict = `🔴 ${d.mcMiss + d.mcNoBlocks} 次锚点未进 metadataCache.blocks（id键缺失/无blocks）。需确认块锚点为何未被索引。可对比 ${comparable} 次。`;
      } else if (d.fail > 0) {
        verdict = `🔴 出现 ${d.fail} 次解析彻底失败（posAtDOM窗口+textContent均无锚点）→ 即大库"id缺失"根因。`;
      } else if (d.mismatch === 0 && d.textFallback === 0) {
        verdict = `✅ ${comparable} 次对比 posAtDOM 与 metadataCache.blocks 完全一致，当前定位稳定。`;
      } else if (d.mismatch > 0) {
        verdict = `🔴 已出现 ${d.mismatch} 次锚点行偏差，posAtDOM 估算不可靠。`;
      } else {
        verdict = `🟠 已 ${d.textFallback} 次命中脆弱兜底路径(textContent)。`;
      }
      lines.push("");
      lines.push(verdict);
      const report = lines.join("\n");

      const modal = new Modal(host.app as unknown as App);
      modal.titleEl.setText("定位诊断统计 (P0)");
      const pre = modal.contentEl.createEl("pre", { text: report });
      pre.style.cssText =
        "white-space:pre-wrap;word-break:break-word;max-height:60vh;overflow:auto;font-size:13px;background:var(--background-secondary);padding:8px;border-radius:6px;";
      const errors = rh.getPosDiagErrors();
      if (errors.length > 0) {
        const errWrap = modal.contentEl.createDiv();
        errWrap.style.cssText = "margin-top:12px;";
        const h = errWrap.createEl("div", { text: `无法解析的高亮块（${errors.length} 个，点击定位）` });
        h.style.cssText = "font-weight:600;margin-bottom:6px;color:var(--text-error);";
        errors
          .slice()
          .reverse()
          .forEach((it) => {
            const row = errWrap.createDiv();
            row.style.cssText =
              "display:flex;gap:6px;align-items:baseline;padding:4px 6px;margin-bottom:4px;border:1px solid var(--background-modifier-border);border-radius:6px;cursor:pointer;background:var(--background-secondary);";
            const loc = it.line != null ? "行 " + (it.line + 1) : "行未知";
            const fname = (it.file || "").split("/").pop();
            const a = row.createEl("span", { text: fname + " · " + loc });
            a.style.cssText =
              "flex:0 0 auto;color:var(--text-accent);font-weight:600;white-space:nowrap;";
            const b = row.createEl("span", { text: it.text ? "「" + it.text + "」" : "（无文本内容）" });
            b.style.cssText =
              "flex:1 1 auto;color:var(--text-muted);font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;";
            row.addEventListener("click", () => {
              void host.openFileAtLine(it.file, it.line != null ? it.line : undefined);
              modal.close();
            });
            row.addEventListener("mouseenter", () => {
              row.style.background = "var(--background-modifier-hover)";
            });
            row.addEventListener("mouseleave", () => {
              row.style.background = "var(--wb-c-surface)";
            });
          });
      }
      modal.open();
    },
    /**
     * 迁移旧标签（`main.tsx:301`）：只在 callout 末尾 `^id` 行前补一行 `> #tag1 #tag2`。
     * 文档写入后 vault 的 modify 事件会触发重扫，原生标签自动回填 block.tags，无需手动持久化。
     */
    migrateLegacyTags: async () => {
      const app = host.app as unknown as App;
      let migrated = 0;
      let skipped = 0;
      for (const block of host.blocks) {
        if (safeTags(block).length === 0) continue;
        const file = app.vault.getAbstractFileByPath(block.filePath);
        if (!(file instanceof TFile)) {
          skipped += 1;
          continue;
        }
        let fileContent: string;
        try {
          fileContent = await app.vault.read(file);
        } catch {
          skipped += 1;
          continue;
        }
        const lines = fileContent.split("\n");
        const idLine = lines.findIndex((l) => l.trim() === `^${block.id}`);
        if (idLine < 0) {
          skipped += 1;
          continue;
        }
        const calloutText = lines.slice(0, idLine).join("\n");
        const existing = new Set(
          (calloutText.match(/#[^\s#]+/g) || []).map((t) => t.slice(1).toLowerCase()),
        );
        const missing = safeTags(block).filter((t) => !existing.has(t.toLowerCase()));
        if (missing.length === 0) continue;
        const tagLine = "> " + missing.map((t) => "#" + t).join(" ");
        const newLines = [...lines.slice(0, idLine), tagLine, ...lines.slice(idLine)];
        try {
          await withFileWriteLock(file.path, async () => {
            await app.vault.modify(file, newLines.join("\n"));
          });
          migrated += 1;
        } catch {
          skipped += 1;
        }
      }
      await host.refreshViews();
      new Notice(
        `已迁移 ${migrated} 个高亮块的标签到文档${skipped ? `（${skipped} 个跳过）` : ""}`,
      );
    },
    /** 一键检查并修复当前文档（`main.tsx:1564` 原样重放，DOM 统计两份口径都在） */
    checkAndFixCurrentDocument: async () => {
      const rh = host as unknown as LegacyKnowledgeHost;
      const app = host.app as unknown as App;
      const file = app.workspace.getActiveFile();
      if (!file || file.extension !== "md") {
        new Notice("当前没有打开的 Markdown 笔记");
        return;
      }
      const normalizedPath = normalizePath(file.path);
      const collect = (): HTMLElement[] =>
        (Array.from(document.querySelectorAll('.callout[data-callout^="highlight-"]')) as HTMLElement[]).filter(
          (c) => {
            const f = rh.resolveFileFromCalloutEl(c);
            return f && normalizePath(f.path) === normalizedPath;
          },
        );
      const stat = (list: HTMLElement[]) => {
        let missing = 0;
        let mismatch = 0;
        for (const c of list) {
          if (!c.dataset.blockId) {
            missing += 1;
            continue;
          }
          try {
            const realId = rh.resolveCalloutBlockId(c).id;
            if (realId && c.dataset.blockId !== realId) mismatch += 1;
          } catch (e) {
            ctx.log(`[checkAndFix] 校验 blockId 失败：${e instanceof Error ? e.message : String(e)}`);
          }
        }
        return { missing, mismatch };
      };

      const docCallouts = collect();
      const total = docCallouts.length;
      const before = stat(docCallouts);
      const cacheCount = host.blocks.filter((b) => b.filePath === normalizedPath).length;
      let scanCount = 0;
      try {
        const scanned = await scanSingleFile(host as unknown as Plugin, file);
        scanCount = scanned.length;
      } catch (e) {
        ctx.log(`[checkAndFix] 扫描失败：${e instanceof Error ? e.message : String(e)}`);
      }
      let fixed = 0;
      try {
        fixed = await rh.recalibrateRenderedCallouts(normalizedPath);
      } catch (e) {
        ctx.log(`[checkAndFix] 重校准失败：${e instanceof Error ? e.message : String(e)}`);
      }
      let refreshed = false;
      if (before.missing > 0 || before.mismatch > 0 || scanCount !== cacheCount) {
        try {
          await refreshSingleFile(rh, file);
          refreshed = true;
        } catch (e) {
          ctx.log(`[checkAndFix] 单文件重扫失败：${e instanceof Error ? e.message : String(e)}`);
        }
      }
      const after = stat(collect());
      const summary = [
        `《${file.name}》高亮块检查`,
        `DOM 高亮块：${total} 个`,
        `缺失 blockId：${before.missing} → ${after.missing} 个`,
        `blockId 错位：${before.mismatch} → ${after.mismatch} 个`,
        `缓存/扫描：${cacheCount} / ${scanCount}`,
        `即时修复：${fixed} 个`,
        refreshed ? "已刷新文件缓存" : "缓存无需刷新",
      ].join("\n");
      new Notice(summary, 8000);
      ctx.log(`02 当前文档检查/修复：\n${summary}`);
      host.showDataMaintenancePanel();
    },
    /**
     * P4 跨端链路（`main.tsx:839-851`）：合并 App 递交的使用事件。
     *
     * App 把 `hlb-usage-*.json` 投进「高亮块镜像/usage/」，这里读它、把命中次数加到块的
     * `usageCount`，再写 ack（已收）与 `usage-conflict/`（被拒）。**只合并**，快照由调用方
     * 按开关决定（避免并发双写）。
     */
    mergeAppUsage: async (): Promise<IngestSummary | null> => {
      try {
        const deletedIds = new Set<string>(
          (getCacheManager()?.getDeletedBlocks() || [])
            .map((r) => String((r as { id?: unknown })?.id ?? ""))
            .filter(Boolean),
        );
        const { scanAndIngestAppUsage } = await import(
          "./ports/02/services/usageIngestService.ts"
        );
        return await scanAndIngestAppUsage(host as unknown as Plugin, { deletedIds });
      } catch (e) {
        ctx.log(
          `[mergeAppUsage] 合并 App 使用事件失败：${e instanceof Error ? e.message : String(e)}`,
        );
        return null;
      }
    },
    /**
     * 命令入口（`main.tsx:854-866`）：合并完立刻重发快照，让 App 下一份镜像就能看到新的
     * 使用次数。合并出 0 条就不发（`accepted > 0` 才发，同 legacy）。
     */
    mergeAppUsageFromCommand: async (): Promise<void> => {
      const s = await host.mergeAppUsage();
      if (!s) {
        new Notice("没有可合并的使用记录，或镜像目录还没建");
        return;
      }
      new Notice(
        `已合并 ${s.applied} 份 · 新增 ${s.accepted} 次使用` +
          (s.skipped ? ` · ${s.skipped} 份已收过` : "") +
          (s.conflicts ? ` · ${s.conflicts} 条冲突见 usage-conflict/` : "") +
          (s.rejected ? ` · ${s.rejected} 份格式不对` : ""),
      );
      if (s.accepted > 0 && host.settings?.snapshotAutoExport !== false) {
        const { publishSnapshot } = await import("./ports/02/cache/snapshotPublisher.ts");
        void publishSnapshot(host as unknown as Plugin).catch(() => {
          /* 静默：快照失败不影响合并结果，下一次导出会补 */
        });
      }
    },
  } ;

  /**
   * legacy `main.tsx:1660 #refreshFile`：只重扫一个文件，按 diff 合并进 blocks。
   *
   * 三处如实差异（都不影响块数据本身）：
   * ① legacy 用 `updateFileMetadata` 把内容/标签/主题写回 callout 的 JSON 元数据 —— 该写面合一来未接，只记日志；
   * ② legacy 走 `dirtyFilePaths + scheduleCacheSave` 节流写，合一没有增量脏路径，改整份落盘（与 rescanBlocks 同）；
   * ③ legacy 定向补刷 `sidebarView`，合一的侧栏视图靠 changeBus 自订阅，广播即可。
   * 「四类真实变化都没有就直接返回」这条早退原样保留 —— 它是统计视图不闪的根因。
   */
  async function refreshSingleFile(h: LegacyKnowledgeHost, file: TFile): Promise<void> {
    if (file.extension !== "md") return;
    const fileBlocks = h.blocks.filter((b) => b.filePath === normalizePath(file.path));
    // 带入旧块元数据，避免单文件重扫把用户标题/备注冲成兜底值
    const newBlocks = await scanSingleFile(
      h as unknown as Plugin,
      file,
      toExistingBlockData(fileBlocks),
    );
    // 手写 / 手删 `#计划引用` 在此反向同步到 planToCite（批量落盘一次），并让纯标签变化也触发刷新
    const citationChangedIds = await syncCitationFlagsFromBlocks(newBlocks).catch((e) => {
      ctx.log(`[refreshFile] 计划引用标记同步失败：${e instanceof Error ? e.message : String(e)}`);
      return new Set<string>();
    });
    const normalizedFilePath = normalizePath(file.path);
    const fileBlockIds = new Set(fileBlocks.map((b) => b.id));
    const newBlockIds = new Set(newBlocks.map((b) => b.id));

    const removedBlocks = fileBlocks.filter((b) => !newBlockIds.has(b.id));
    const addedBlocks = newBlocks.filter((b) => !fileBlockIds.has(b.id));
    const updatedBlocks = newBlocks.filter((b) => fileBlockIds.has(b.id));

    const blocksToUpdate: Array<{ old: HighlightBlock; new: HighlightBlock }> = [];
    for (const nb of updatedBlocks) {
      const ob = fileBlocks.find((b) => b.id === nb.id);
      if (!ob) continue;
      const changed =
        ob.content !== nb.content ||
        JSON.stringify(ob.tags) !== JSON.stringify(nb.tags) ||
        ob.theme !== nb.theme ||
        ob.title !== nb.title ||
        !!ob.planToCite !== !!nb.planToCite;
      if (changed) blocksToUpdate.push({ old: ob, new: nb });
    }

    if (
      removedBlocks.length === 0 &&
      addedBlocks.length === 0 &&
      blocksToUpdate.length === 0 &&
      citationChangedIds.size === 0
    ) return;

    const now = Date.now();
    const updatedBlockIds = new Set(blocksToUpdate.map((b) => b.new.id));
    h.blocks = h.blocks
      .filter((b) => !removedBlocks.some((r) => r.id === b.id))
      .map((b) => {
        const updated = updatedBlocks.find((u) => u.id === b.id);
        if (updated) {
          const oldBlock = fileBlocks.find((o) => o.id === b.id);
          const shouldUpdateTime = updatedBlockIds.has(b.id);
          return {
            ...oldBlock,
            content: updated.content,
            tags: updated.tags,
            theme: updated.theme,
            title: updated.title,
            planToCite: updated.planToCite,
            updatedAt: shouldUpdateTime ? now : oldBlock?.updatedAt || b.updatedAt,
          };
        }
        return b;
      })
      .concat(addedBlocks) as HighlightBlock[];

    if (blocksToUpdate.length > 0) {
      ctx.log(
        `[refreshFile] 元数据写回未接：${blocksToUpdate.length} 个块的 JSON 元数据跳过（正文已是最新，合一下次全量扫描会重建）`,
      );
    }

    h.dataVersion += 1;
    // 分片模式只重写该文件分片；单体模式内部自动退回整量写单体
    await saveAllBlocksToCache(h.blocks, new Set([normalizedFilePath]));
    emitHighlightChange({ kind: "refresh", blockIds: [], source: "host.refreshSingleFile" });
    await h.updateViews();

    try {
      await h.recalibrateRenderedCallouts(normalizedFilePath);
    } catch (e) {
      ctx.log(`[refreshFile] 重校准失败：${e instanceof Error ? e.message : String(e)}`);
    }
  }

  // 计划引用的文档侧标签同步（`main.tsx:3006` 的私有方法体）。
  // 写锁是必须的：勾选/取消会改正文，与编辑器自动保存并发时 process 的读-改-写会互相覆盖，
  // 表现为「标签写了又没」。
  async function syncPlanTagToFile(block: HighlightBlock, on: boolean): Promise<void> {
    if (!block.filePath) return;
    const app = host.app as unknown as App;
    const file = app.vault.getAbstractFileByPath(block.filePath);
    if (!(file instanceof TFile)) return;
    const rawId = block.id.startsWith("hl-") ? block.id.slice(3) : block.id;
    const PLAN_TAG = "计划引用";
    await withFileWriteLock(file.path, () =>
      app.vault.process(file, (data: string) => {
        const lines = data.split("\n");
        for (let i = 0; i < lines.length; i += 1) {
          if (lines[i].trim().startsWith(`> ^hl-${rawId}`)) {
            const cIdx = i - 1;
            if (cIdx >= 0) {
              if (on) {
                if (!lines[cIdx].includes(`#${PLAN_TAG}`)) {
                  lines[cIdx] = `${lines[cIdx].replace(/\s+$/, "")} #${PLAN_TAG}`;
                }
              } else {
                lines[cIdx] = lines[cIdx]
                  .replace(`#${PLAN_TAG}`, "")
                  .replace(/\s+/g, " ")
                  .trim();
              }
            }
            break;
          }
        }
        return lines.join("\n");
      }),
    );
  }

  // ---- 文档内渲染域（M3-52 / A2-1）----
  // 18 个成员全是 `components/MarkdownProcessors.ts` 里 `plugin.xxx` 的落点：
  // 位置解析（源文件=真相）、元数据小条、引用角标、DOM 反查、拆 callout 保留正文、
  // C-07：包装 blocks 访问器——任何 host.blocks = ... 赋值都会递增版本号，供快照 memo 失效
  let hostBlocksRef = host.blocks
  try {
    Object.defineProperty(host, "blocks", {
      enumerable: true,
      configurable: true,
      get: () => hostBlocksRef,
      set: (v: HighlightBlock[]) => {
        hostBlocksRef = v
        blocksSnapshotVersion += 1
      },
    })
  } catch {
    /* 冻结对象等极端情况忽略：版本仍可由 bumpBlocksSnapshotVersion 手动推进 */
  }
  latestBlocksHost = host as unknown as LegacyKnowledgeHost

  // 以及菜单里的「定位到侧栏 / 在引用视图查看 / 编辑 / 主题模板」。
  Object.assign(
    host,
    createRenderHostMembers({
      app: services.appPort,
      getBlocks: () => host.blocks,
      getSettings: () => host.settings,
      log: (message) => ctx.log(message),
      reloadBlocks: () => host.loadBlocks(),
      openView: (viewId) => {
        void ctx.navigate.openView(viewId);
      },
      editBlock: (blockId) => host.editBlock(blockId),
      getEditorPort: () => services.editor ?? null,
      // M3-73：主题模板选择器（文档内「更多操作 → 设置主题模板」）的写面，全部转 host 既有实现
      createTheme: (name, color, templateId) => host.createTheme(name, color, templateId),
      updateThemeColor: (name, color) => host.updateThemeColor(name, color),
      updateThemeSkin: (name, scope, skinId) => host.updateThemeSkin(name, scope, skinId),
      retitleCalloutTheme: (blockId, theme, silent) => host.retitleCalloutTheme(blockId, theme, silent),
      refreshViews: () => host.refreshViews(),
    }),
  );

  // 写面服务（M3-28）：BlockService 是 02 编辑/删除高亮块的唯一权威实现。
  // ctx 里写面相关成员按「有据降级」补齐：refreshViews 合一无集中刷新通道 → 记日志跳过；
  // runExclusiveData 在 settings 持久化未接前直接执行 mutator（data.json 锁暂缺，记缺口）；
  // removeBlockData / generateFarewellMessage 复用已搬的纯函数。
  blockService = new BlockService({
    app: services.appPort as unknown as App,
    blocks: host.blocks,
    onBlocksChanged: (blocks) => {
      host.blocks = blocks;
      host.dataVersion += 1;
    },
    onSaveData: () => host.saveData(host.settings),
    getAllTags: () => host.getAllTags(),
    getAllThemes: () => host.getAllThemes(),
    starMaxCount: host.settings.starMaxCount,
    refreshViews: async () => {
      ctx.log("02 refreshViews：合一无集中刷新通道，跳过（写面后视图各自 re-render）");
    },
    runExclusiveData: async (_io, mutator) => {
      await mutator({});
    },
    removeBlockData: (id) => removeBlockData(id),
    generateFarewellMessage: (block) => generateFarewellMessage(block),
  });

  return host as LegacyKnowledgeHost;
}
