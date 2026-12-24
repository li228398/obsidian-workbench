// M0-2 视图 id 兼容表 · 由 scripts/view-ids.mjs 从 legacy 源码抽出，勿手改。
// 硬约束：这些 id 是用户 workspace.json 里存的字符串，一个都不许改、不许删。

export type WorkbenchModule = "changelog" | "outline" | "knowledge";

export interface LegacyViewId {
  /** 旧插件注册的视图 type，必须原样继续注册 */
  readonly id: string;
  readonly module: WorkbenchModule;
  /** 视图自己的中文名（源码 getDisplayText 的字面量，空串表示未声明） */
  readonly label: string;
  /** 旧代码里的常量名，迁移时按它对上号 */
  readonly constName: string;
  readonly source: string;
}

export const LEGACY_VIEW_IDS: readonly LegacyViewId[] = [
  { id: "vault-changelog-ai-search", module: "changelog", label: "高级搜索", constName: "AI_SEARCH_VIEW_TYPE", source: "src/views/ai-search-view.ts" },
  { id: "vault-changelog-bookshelf", module: "changelog", label: "仓库书架", constName: "BOOKSHELF_VIEW_TYPE", source: "src/views/bookshelf-view.ts" },
  { id: "vault-changelog-calendar", module: "changelog", label: "变动日历", constName: "CALENDAR_VIEW_TYPE", source: "src/views/calendar-view.ts" },
  { id: "vault-changelog-capture-inbox", module: "changelog", label: "收件箱 · 待分流", constName: "CAPTURE_INBOX_VIEW_TYPE", source: "src/views/capture-inbox-view.ts" },
  { id: "vault-changelog-card-workspace", module: "changelog", label: "卡片工作台", constName: "CARD_WORKSPACE_VIEW_TYPE", source: "src/views/card-workspace-view.ts" },
  { id: "vault-changelog-channel", module: "changelog", label: "频道", constName: "CHANNEL_VIEW_TYPE", source: "src/views/channel-view.ts" },
  { id: "vault-changelog-dashboard", module: "changelog", label: "指挥中心", constName: "DASHBOARD_VIEW_TYPE", source: "src/views/changelog-dashboard-view.ts" },
  { id: "vault-changelog-doc-dup", module: "changelog", label: "重复片段", constName: "DOC_DUP_VIEW_TYPE", source: "src/views/doc-dup-view.ts" },
  { id: "vault-changelog-explorer", module: "changelog", label: "变动浏览器", constName: "EXPLORER_VIEW_TYPE", source: "src/views/changelog-explorer-view.ts" },
  { id: "vault-changelog-home", module: "changelog", label: "首页", constName: "HOME_VIEW_TYPE", source: "src/views/home/home-view.ts" },
  { id: "vault-changelog-incomplete-notes", module: "changelog", label: "未完成笔记", constName: "INCOMPLETE_VIEW_TYPE", source: "src/views/incomplete-notes-view.ts" },
  { id: "vault-changelog-knowledge-map", module: "changelog", label: "知识地图", constName: "KNOWLEDGE_MAP_VIEW_TYPE", source: "src/views/knowledge-map-view.ts" },
  { id: "vault-changelog-outline-by-date", module: "changelog", label: "时间跨文档大纲", constName: "OUTLINE_BY_DATE_VIEW_TYPE", source: "src/views/outline-by-date-view.ts" },
  { id: "vault-changelog-panel", module: "changelog", label: "变动面板", constName: "PANEL_VIEW_TYPE", source: "src/views/changelog-panel-view.ts" },
  { id: "vault-changelog-property-tree", module: "changelog", label: "属性浏览器", constName: "PROPERTY_TREE_VIEW_TYPE", source: "src/views/property-tree-view.ts" },
  { id: "vault-changelog-reading-calendar", module: "changelog", label: "读书日历", constName: "READING_CALENDAR_VIEW_TYPE", source: "src/views/reading-calendar-view.ts" },
  { id: "vault-changelog-reading-profile", module: "changelog", label: "阅读画像", constName: "READING_PROFILE_VIEW_TYPE", source: "src/views/reading-profile-view.ts" },
  { id: "vault-changelog-staging", module: "changelog", label: "增量导出 · 暂存区", constName: "STAGING_VIEW_TYPE", source: "src/views/staging-view.ts" },
  { id: "vault-changelog-sync-refs", module: "changelog", label: "同步块管理", constName: "SYNC_REFS_VIEW_TYPE", source: "src/views/sync-refs-view.ts" },
  { id: "vault-changelog-tag-tree", module: "changelog", label: "标签树浏览器", constName: "TAG_TREE_VIEW_TYPE", source: "src/views/tag-tree-view.ts" },
  { id: "vault-changelog-task-center", module: "changelog", label: "任务中枢", constName: "TASK_CENTER_VIEW_TYPE", source: "src/views/task-center-view.ts" },
  { id: "vault-changelog-underlines", module: "changelog", label: "文档标记", constName: "UNDERLINE_VIEW_TYPE", source: "src/views/underline-view.ts" },
    { id: "browse-view", module: "knowledge", label: "浏览", constName: "BROWSE_VIEW_TYPE", source: "src/views/index.tsx" },
  { id: "field-manor-view", module: "knowledge", label: "大河田野", constName: "FIELD_MANOR_VIEW_TYPE", source: "src/views/index.tsx" },
  { id: "flomo-view", module: "knowledge", label: "闪念", constName: "FLOMO_VIEW_TYPE", source: "src/views/index.tsx" },
  { id: "friend-view", module: "knowledge", label: "message-circle", constName: "FRIEND_VIEW_TYPE", source: "src/views/index.tsx" },
  { id: "growth-trajectory-view", module: "knowledge", label: "时光档案", constName: "GROWTH_TRAJECTORY_VIEW_TYPE", source: "src/views/index.tsx" },
  { id: "health-center-view", module: "knowledge", label: "小镇居民", constName: "HEALTH_CENTER_VIEW_TYPE", source: "src/views/index.tsx" },
  { id: "highlight-blocks-sidebar-view", module: "knowledge", label: "Highlight Sidebar", constName: "HIGHLIGHT_BLOCKS_SIDEBAR_VIEW_TYPE", source: "src/views/index.tsx" },
  { id: "highlight-blocks-view", module: "knowledge", label: "今日工作台", constName: "HIGHLIGHT_BLOCKS_VIEW_TYPE", source: "src/views/index.tsx" },
  { id: "lighthouse-sidebar-view", module: "knowledge", label: "灯塔检索", constName: "LIGHTHOUSE_SIDEBAR_VIEW_TYPE", source: "src/views/index.tsx" },
  { id: "memoria-view", module: "knowledge", label: "闪念灵感", constName: "MEMORIA_VIEW_TYPE", source: "src/views/index.tsx" },
  { id: "memory-eco-view", module: "knowledge", label: "记忆森林", constName: "MEMORY_ECO_VIEW_TYPE", source: "src/views/index.tsx" },
  { id: "mine-view", module: "knowledge", label: "矿脉", constName: "MINE_VIEW_TYPE", source: "src/views/index.tsx" },
  { id: "recycle-bin-view", module: "knowledge", label: "回收站", constName: "RECYCLE_BIN_VIEW_TYPE", source: "src/views/index.tsx" },
  { id: "reference-manager-view", module: "knowledge", label: "引用视图", constName: "REFERENCE_MANAGER_VIEW_TYPE", source: "src/views/index.tsx" },
  { id: "star-map-view", module: "knowledge", label: "星图", constName: "STAR_MAP_VIEW_TYPE", source: "src/views/index.tsx" },
  { id: "stats-view", module: "knowledge", label: "统计视图", constName: "STATS_VIEW_TYPE", source: "src/views/index.tsx" },
  { id: "writing-desk-view", module: "knowledge", label: "写作台", constName: "WRITING_DESK_VIEW_TYPE", source: "src/views/index.tsx" },
  { id: "organize-desk-view", module: "knowledge", label: "整理台", constName: "ORGANIZE_DESK_VIEW_TYPE", source: "src/views/index.tsx" },
  { id: "author-summary-view", module: "outline", label: "作者汇总", constName: "AUTHOR_VIEW_TYPE", source: "src/author-utils.ts" },
  { id: "book-entry-view", module: "outline", label: "短书籍", constName: "BOOK_ENTRY_VIEW_TYPE", source: "src/book-entry-view.ts" },
  { id: "duplicate-task-board", module: "outline", label: "重复标题任务", constName: "TASK_VIEW_TYPE", source: "src/task-view.ts" },
  { id: "folder-outline-view", module: "outline", label: "书籍大纲", constName: "FOLDER_OUTLINE_VIEW_TYPE", source: "src/folder-outline-view.ts" },
  { id: "heading-bookmarks-view", module: "outline", label: "大纲收藏", constName: "BOOKMARK_VIEW_TYPE", source: "src/bookmark-view.ts" },
  { id: "heading-dup-browser", module: "outline", label: "重复大纲", constName: "DUP_BROWSER_VIEW_TYPE", source: "src/duplicate-browser-view.ts" },
  { id: "heading-word-count", module: "outline", label: "大纲字数", constName: "WORD_COUNT_VIEW_TYPE", source: "src/word-count-view.ts" },
  { id: "link-checkup-view", module: "outline", label: "链接体检", constName: "LINK_CHECKUP_VIEW_TYPE", source: "src/link-checkup-view.ts" },
  { id: "link-health-view", module: "outline", label: "标题链接健康度", constName: "LINK_HEALTH_VIEW_TYPE", source: "src/link-health-view.ts" },
  { id: "meaningless-link-view", module: "outline", label: "无意义链接体检", constName: "MEANINGLESS_LINK_VIEW_TYPE", source: "src/meaningless-link-view.ts" },
  { id: "outline-board-view", module: "outline", label: "大纲看板", constName: "OUTLINE_BOARD_VIEW_TYPE", source: "src/outline-board-view.ts" },
  { id: "outline-health-center-view", module: "outline", label: "体检中心", constName: "HEALTH_CENTER_VIEW_TYPE", source: "src/health-center-view.ts" },
];

export const LEGACY_VIEW_ID_SET: ReadonlySet<string> = new Set(LEGACY_VIEW_IDS.map((v) => v.id));

export function isLegacyViewId(id: string): boolean {
  return LEGACY_VIEW_ID_SET.has(id);
}

export function viewsOfModule(module: WorkbenchModule): readonly LegacyViewId[] {
  return LEGACY_VIEW_IDS.filter((v) => v.module === module);
}
