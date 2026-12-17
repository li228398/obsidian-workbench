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
        id: "track",
        label: "追踪",
        views: [
          { id: "vault-changelog-dashboard", label: "仓库仪表盘", icon: "layout-grid", side: "main", desc: "全库变动总览、幅度分布、导出历史时间轴。" },
          { id: "vault-changelog-calendar", label: "变动日历", icon: "calendar-range", side: "main", desc: "按月热力、日/年视图切换的变动日历。" },
          { id: "vault-changelog-explorer", label: "变动浏览器", icon: "list-tree", side: "left", desc: "按文件/文件夹浏览每日变动。" },
          { id: "workbench-changelog-continuous-scroll", label: "变动长卷", icon: "scroll-text", side: "main", desc: "按目录与文件连续阅读本月变动，正文改动内联。" },
          { id: "workbench-changelog-chronicle", label: "编年史", icon: "history", side: "main", desc: "知识生长史：史记时间轴、改动集中度与新鲜度。" },
          { id: "workbench-changelog-search-console", label: "检索台", icon: "search", side: "main", desc: "统一检索正文/标题/大纲/标签，可保存检索式视图配方。" },
          { id: "vault-changelog-panel", label: "变动面板", icon: "scroll-text", side: "right", desc: "当日变动速览与快捷操作。" },
          { id: "vault-changelog-ai-search", label: "高级搜索", icon: "search", side: "main", desc: "全库正文检索，点结果跳到命中处。" },
          { id: "vault-changelog-doc-dup", label: "重复片段", icon: "copy", side: "right", desc: "本文档与跨文档的重复片段，可去重、引用化。" },
          { id: "vault-changelog-property-tree", label: "属性浏览器", icon: "table-properties", side: "left", desc: "全库属性 → 值 → 文件三级树，只读。" },
          { id: "vault-changelog-knowledge-map", label: "知识地图", icon: "map", side: "main", desc: "以关键词标签层级聚合全库知识。" },
          { id: "vault-changelog-outline-by-date", label: "时间跨文档大纲", icon: "calendar-days", side: "right", desc: "选中某天，展示那一天的跨文件大纲树。" },
          { id: "vault-changelog-sync-refs", label: "同步块管理", icon: "link", side: "main", desc: "全库同步块全景与断链扫描。" },
        ],
      },
      {
        id: "read",
        label: "阅读",
        views: [
          { id: "vault-changelog-bookshelf", label: "仓库书架", icon: "books", side: "main", desc: "按阅读状态/优先级整理笔记。" },
          { id: "vault-changelog-reading-profile", label: "阅读画像", icon: "book-open", side: "main", desc: "阅读统计卡，状态与书架联动。" },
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
          { id: "vault-changelog-capture-inbox", label: "收件箱 · 待分流", icon: "inbox", side: "main", desc: "扁平列出待分流笔记，可批量分流。" },
          { id: "vault-changelog-task-center", label: "全局中枢", icon: "check-square", side: "main", desc: "全局待办聚合，可勾选回写笔记。" },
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
          { id: "folder-outline-view", label: "书籍大纲", icon: "book-open", side: "right", desc: "按文件夹聚合的书籍大纲。" },
          { id: "heading-word-count", label: "大纲字数统计", icon: "hash", side: "right", desc: "按标题切段的字数统计。" },
          { id: "outline-board-view", label: "大纲看板（全库）", icon: "layout-grid", side: "main", desc: "全库标题一屏总览。" },
        ],
      },
      {
        id: "dup",
        label: "查重",
        views: [
          { id: "heading-dup-browser", label: "重复大纲浏览器", icon: "copy", side: "right", desc: "重复标题聚类与批量处理。" },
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
          { id: "author-summary-view", label: "作者汇总", icon: "user", side: "right", desc: "按作者聚合书籍。" },
          { id: "book-entry-view", label: "短书籍", icon: "book", side: "right", desc: "短篇书籍的条目视图。" },
        ],
      },
      {
        id: "task",
        label: "任务",
        views: [
          { id: "duplicate-task-board", label: "重复标题任务", icon: "check-square", side: "main", desc: "重复标题的处理任务板。" },
        ],
      },
      {
        id: "health",
        label: "体检",
        views: [
          { id: "link-checkup-view", label: "链接体检", icon: "link-2", side: "right", desc: "链接可用性与修复建议。" },
          { id: "link-health-view", label: "标题链接健康度", icon: "link", side: "right", desc: "标题被引用/被链接的健康度。" },
          { id: "meaningless-link-view", label: "无意义链接体检", icon: "unlink", side: "right", desc: "只增噪不出信息的链接。" },
          { id: "outline-health-center-view", label: "体检中心", icon: "activity", side: "main", desc: "大纲与链接质量总览。" },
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
          { id: "highlight-blocks-view", label: "今日工作台", icon: "highlighter", side: "main", desc: "今天该做什么 / 全部模块入口。" },
          { id: "browse-view", label: "浏览", icon: "folder-open", side: "main", desc: "全部高亮块列表。" },
        ],
      },
      {
        id: "write",
        label: "写作与灵感",
        views: [
          { id: "writing-desk-view", label: "写作台", icon: "pen-tool", side: "main", desc: "引用与写作并置的工作台。" },
          { id: "memoria-view", label: "闪念灵感", icon: "lightbulb", side: "main", desc: "写闪念年记的创作入口。" },
          { id: "flomo-view", label: "Flomo 回顾", icon: "pen-line", side: "main", desc: "只读回顾与漫游。" },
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
          { id: "growth-trajectory-view", label: "时光档案", icon: "trending-up", side: "main", desc: "积累与使用节奏。" },
          { id: "star-map-view", label: "星图", icon: "sparkles", side: "main", desc: "主题标签关系图谱。" },
        ],
      },
      {
        id: "care",
        label: "巡检与回收",
        views: [
          { id: "health-center-view", label: "小镇居民", icon: "home", side: "main", desc: "健康巡检与体检。" },
          { id: "recycle-bin-view", label: "回收站", icon: "trash-2", side: "main", desc: "容量预算与找回删除的块。" },
        ],
      },
      {
        id: "side",
        label: "侧栏与陪伴",
        views: [
          { id: "highlight-blocks-sidebar-view", label: "高亮侧栏", icon: "panel-right", side: "right", desc: "当前文档高亮块的侧栏形态。" },
          { id: "lighthouse-sidebar-view", label: "灯塔检索", icon: "lighthouse", side: "left", desc: "侧栏检索入口。" },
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
export const REMOVED_NAV_VIEWS: readonly string[] = ["mine-view", "friend-view"];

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
