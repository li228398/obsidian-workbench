// 视图导航表（M1-3）
// 一处定义"三个模块 → 二级组 → 视图"的层级；加视图就是这里加一行，不改代码。
// 数据全部取自旧插件自己的目录（01 的 views/catalog.ts、02 的 viewSwitcher.TAB_VIEWS、03 的 view-catalog.ts），
// 不是新造的品味；分组名如需调整，改这张表即可，不牵动任何实现。

import { LEGACY_VIEW_IDS } from "./view-ids.ts";
import { isValidNewViewId } from "./registrar.ts";
import type { ModuleId } from "../modules/contract.ts";

export interface NavView {
  readonly id: string;
  readonly label: string;
  readonly icon: string;
  readonly desc?: string;
  /** 旧插件的打开位置：main 主区 / left 左侧栏 / right 右侧栏 */
  readonly side: "main" | "left" | "right";
}

export interface NavGroup {
  readonly id: string;
  readonly label: string;
  readonly views: readonly NavView[];
}

export interface NavModule {
  readonly id: ModuleId;
  readonly label: string;
  readonly groups: readonly NavGroup[];
}

export const NAV: readonly NavModule[] = [
  {
    id: "changelog",
    label: "仓库变动",
    groups: [
      {
        id: "home",
        label: "首页",
        views: [
          { id: "vault-changelog-home", label: "首页", icon: "house", side: "main", desc: "开机落点：搜索、脉搏、最近文件、快捷入口。" },
        ],
      },
      {
        id: "track-insight",
        label: "洞察",
        views: [
          { id: "vault-changelog-dashboard", label: "仓库仪表盘", icon: "layout-grid", side: "main", desc: "全库变动总览、幅度分布、导出历史时间轴。" },
          { id: "vault-changelog-calendar", label: "日历视图", icon: "calendar-range", side: "main", desc: "月/年/回廊三档变动日历，外加「使用概况」看全插件热/冷功能。" },
          { id: "workbench-changelog-continuous-scroll", label: "变动长卷", icon: "scroll-text", side: "main", desc: "按目录与文件连续阅读本月变动，正文改动内联。" },
          { id: "workbench-changelog-chronicle", label: "编年史", icon: "history", side: "main", desc: "知识生长史：史记时间轴、改动集中度与新鲜度。" },
          { id: "vault-changelog-outline-by-date", label: "时间跨文档大纲", icon: "list-tree", side: "right", desc: "按时间回看跨文件大纲树，可切全库/本文档与日/周/月。" },
        ],
      },
      {
        id: "track-search",
        label: "检索",
        views: [
          { id: "workbench-changelog-search-console", label: "检索台", icon: "search", side: "main", desc: "按标签/标题/大纲/属性筛文件并保存为复用配方；默认不扫正文，与全库搜索分工。" },
          { id: "workbench-changelog-advanced-search", label: "高级搜索", icon: "search", side: "main", desc: "全库搜索（笔记 + 高亮块，可按需展开高级语法）与灯塔聚焦（高亮块检索）两模式合一。" },
          { id: "vault-changelog-property-tree", label: "属性浏览器", icon: "table-properties", side: "left", desc: "全库属性 → 值 → 文件三级树，只读。" },
        ],
      },
      {
        id: "track-maintain",
        label: "维护",
        views: [
          { id: "vault-changelog-explorer", label: "变动浏览器", icon: "list-tree", side: "left", desc: "按文件/文件夹浏览每日变动。" },
          { id: "vault-changelog-panel", label: "变动面板", icon: "scroll-text", side: "right", desc: "当日变动速览与快捷操作。" },
          { id: "vault-changelog-sync-refs", label: "同步块管理", icon: "link", side: "main", desc: "全库同步块全景与断链扫描。" },
        ],
      },
      {
        id: "read",
        label: "阅读",
        views: [
          { id: "workbench-changelog-annual-book", label: "年度之书", icon: "book-open", side: "main", desc: "年度主册 + 主题季 + 回声墙三合一：按修改时间给这一年装订成册。" },
          { id: "vault-changelog-bookshelf", label: "仓库书架", icon: "books", side: "main", desc: "按阅读状态/优先级整理笔记，顶栏含阅读完成度与画像入口。" },
          { id: "vault-changelog-reading-calendar", label: "读书日历", icon: "calendar-clock", side: "left", desc: "读书进度与完成度月历。" },
          { id: "vault-changelog-channel", label: "频道", icon: "rss", side: "main", desc: "左频道 + 右文档流，一条条刷。" },
        ],
      },
      {
        id: "tidy",
        label: "整理",
        views: [
          { id: "vault-changelog-tag-tree", label: "标签树", icon: "tags", side: "left", desc: "按标签层级浏览笔记。" },
          { id: "vault-changelog-incomplete-notes", label: "未完成笔记", icon: "clipboard-list", side: "right", desc: "距目标字数差距、继续创作。" },
          { id: "vault-changelog-staging", label: "增量导出 · 暂存区", icon: "layers", side: "right", desc: "自上次导出以来的增量与一键导出。" },
          { id: "vault-changelog-task-center", label: "任务中枢", icon: "check-square", side: "main", desc: "全局待办、收件箱分流入口与重复标题待处理，可勾选回写笔记。" },
          { id: "vault-changelog-underlines", label: "文档划线", icon: "underline", side: "right", desc: "当前文档里的划线段落。" },
          // 2026-12-14 用户拍板：卡片工作台默认落点 = 左侧边栏（M3-75 曾裁 main，被此裁决取代）；
          // 旧命令 open-card-workspace 的 side:"left" 显式覆盖与默认一致，不再是特例。
          { id: "vault-changelog-card-workspace", label: "卡片工作台", icon: "layout-panel-left", side: "left", desc: "左导航树 + 右卡片流。" },
        ],
      },
    ],
  },
  {
    id: "outline",
    label: "大纲与质量",
    groups: [
      {
        id: "outline",
        label: "大纲",
        views: [
          { id: "outline-board-view", label: "大纲看板（全库）", icon: "layout-grid", side: "main", desc: "全库标题一屏总览（含全库字数概览）。" },
          { id: "workbench-outline-structure", label: "大纲结构工作台", icon: "list-tree", side: "right", desc: "跟随当前文档：大纲编号、每节字数、拖拽排序、批量升降级与简单拆分/移动。" },
        ],
      },
      {
        id: "bookmark",
        label: "收藏",
        views: [
          { id: "heading-bookmarks-view", label: "大纲收藏面板", icon: "bookmark", side: "right", desc: "按书签跳转的标题收藏。" },
        ],
      },
      {
        id: "book",
        label: "书籍",
        views: [
          { id: "workbench-outline-books-center", label: "书籍文章中心", icon: "library-big", side: "right", desc: "书籍大纲 / 作者汇总 / 短书籍，三页签合一。" },
        ],
      },
      {
        id: "governance",
        label: "体检",
        views: [
          { id: "workbench-outline-governance", label: "体检中心", icon: "shield-check", side: "main", desc: "结构质量体检：质量体检（体检总览 + 链接体检）/ 重复治理（重复大纲 + 重复片段）/ 回收站；知识库健康总览请看「小镇居民」。" },
        ],
      },
    ],
  },
  {
    id: "knowledge",
    label: "知识花园",
    groups: [
      {
        id: "today",
        label: "今日与浏览",
        views: [
          // 2026-12-18：今日工作台并入任务中枢（vault-changelog-task-center）
          { id: "browse-view", label: "浏览", icon: "folder-open", side: "main", desc: "全部高亮块列表。" },
        ],
      },
      {
        id: "write",
        label: "写作与灵感",
        views: [
          { id: "writing-desk-view", label: "写作台", icon: "pen-tool", side: "main", desc: "长篇创作：作品 / 章节进度与下一步；可一键打开左侧栏精简版。" },
          { id: "organize-desk-view", label: "整理台", icon: "layers", side: "main", desc: "收件箱规则分流 + 近 7 天新块监管 + A/B/C/D 整理记录与大纲收集。" },
          { id: "workbench-knowledge-reverse-creation", label: "反向创作", icon: "sparkles", side: "main", desc: "素材块块级收纳 + Diff 去重 + 产出模板，沉淀可复用块资产。" },
          { id: "flomo-view", label: "闪念", icon: "pen-line", side: "main", desc: "写闪念、看回顾与高亮块（原「闪念灵感」已并入本入口）。" },
          { id: "reference-manager-view", label: "引用管理", icon: "link", side: "main", desc: "引用关系与失效修复。" },
        ],
      },
      {
        id: "review",
        label: "复习与积累",
        views: [
          { id: "memory-eco-view", label: "复习", icon: "tree-pine", side: "main", desc: "FSRS 复习卡片。" },
          { id: "field-manor-view", label: "大河田野", icon: "wheat", side: "main", desc: "游戏化创造。" },
        ],
      },
      {
        id: "growth",
        label: "成长与统计",
        views: [
          { id: "stats-view", label: "统计报告", icon: "bar-chart", side: "main", desc: "数量 / 主题 / 标签统计。" },
          { id: "star-map-view", label: "星图", icon: "sparkles", side: "main", desc: "主题标签关系图谱。" },
        ],
      },
      {
        id: "care",
        label: "巡检与回收",
        views: [
          { id: "health-center-view", label: "小镇居民", icon: "home", side: "main", desc: "知识库健康总览：游戏化巡检与体检；大纲 / 链接 / 重复等结构质量请去「体检中心」。" },
        ],
      },
      {
        id: "side",
        label: "侧栏与陪伴",
        views: [
          { id: "highlight-blocks-sidebar-view", label: "高亮侧栏", icon: "panel-right", side: "right", desc: "当前文档高亮块的侧栏形态。" },
        ],
      },
    ],
  },
];

export interface NavCoverage {
  readonly total: number;
  readonly inNav: number;
  /** 51 个视图里没被导航收录的 */
  readonly missing: string[];
  /** 收敛下线、不再出现在导航里的旧 id（注册仍保留，兼容老 workspace） */
  readonly removed: string[];
  /** 导航里重复出现的 */
  readonly duplicated: string[];
  /** 导航里出现但既不是 51 个老 id、也不是合法的 workbench-<模块>-<功能> 新 id */
  readonly unknown: string[];
}

/** 视图收敛下线名单（P1-2）：只从导航与命令入口移除，视图注册保留以兼容用户已有 workspace.json。 */
export const REMOVED_NAV_VIEWS: readonly string[] = [
  "mine-view",
  "friend-view",
  "vault-changelog-reading-profile",
  "vault-changelog-capture-inbox",
  "duplicate-task-board",
  "vault-changelog-knowledge-map",
  // 2026-12-17 深度融合：时光档案精简并入变动日历「使用概况」模式（保留注册兼容老布局）
  "growth-trajectory-view",
  // 2026-12-17 深度融合：书籍大纲 / 作者汇总 / 短书籍 → 书籍中心（workbench-outline-books-center，三页签）
  "folder-outline-view",
  "author-summary-view",
  "book-entry-view",
  // 2026-12-17 深度融合：治理中心（质量体检 / 重复治理 / 回收站 三模式，7 旧视图内嵌）
  "link-checkup-view",
  "link-health-view",
  "meaningless-link-view",
  "outline-health-center-view",
  "heading-dup-browser",
  // 2026-12-17：全库字数统计并入大纲看板「全库字数概览」卡，旧视图重定向到大纲看板
  "heading-word-count",
  "vault-changelog-doc-dup",
  "recycle-bin-view",
  // 2026-12-17 深度融合：高级搜索中心（仓库搜索 + 高亮灯塔两页签）
  "vault-changelog-ai-search",
  "lighthouse-sidebar-view",
  // 2026-12-18：知识类「今日工作台」并入任务中枢（全局待办 + 今日该做什么）
  "highlight-blocks-view",
  // 2026-12-22：原「闪念灵感」并入 flomo-view 单入口（写闪念 + 回顾合一，注册重定向到合并视图）
  "memoria-view",
];

/** 覆盖率自检：三份清单必须严丝合缝，一条对不上就报出来 */
export function navCoverage(): NavCoverage {
  const legacy = LEGACY_VIEW_IDS.map((v) => v.id);
  const legacySet = new Set(legacy);
  const removedSet = new Set(REMOVED_NAV_VIEWS);
  const seen = new Set<string>();
  const duplicated: string[] = [];
  const unknown: string[] = [];
  for (const module of NAV) {
    for (const group of module.groups) {
      for (const view of group.views) {
        if (seen.has(view.id)) duplicated.push(view.id);
        seen.add(view.id);
        if (!legacySet.has(view.id) && !isValidNewViewId(view.id)) unknown.push(view.id);
      }
    }
  }
  return {
    total: legacy.length,
    inNav: seen.size,
    missing: legacy.filter((id) => !seen.has(id) && !removedSet.has(id)),
    removed: legacy.filter((id) => removedSet.has(id) && !seen.has(id)),
    duplicated,
    unknown,
  };
}

/** 导航里所有视图条目拍平，供"按 id 查展示名"用 */
export function navIndex(): Map<string, { module: ModuleId; group: string; view: NavView }> {
  const map = new Map<string, { module: ModuleId; group: string; view: NavView }>();
  for (const module of NAV) {
    for (const group of module.groups) {
      for (const view of group.views) map.set(view.id, { module: module.id, group: group.label, view });
    }
  }
  return map;
}
