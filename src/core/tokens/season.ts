// 豆包工作 · 五季主题辅助：给视图根节点挂 data-season 属性
// 令牌真源在 tokens.css（scripts/generate-tokens.mjs 生成），组件只消费 --wb-c-*。
// 五季 = 春夏长夏秋冬（古人五时：长夏是 7-8 月季夏伏天，单独一套盛夏海岸主题）。
//
// P0-1 / 风格统一（2026-12-19）：从"按月份旋转"改为"按一级模块固定季节"。
// 口径（四季视觉方向 §一 风格分配 · 用户拍板"更好的仓库三个其它两个各一个"）：
//   更好的仓库 changelog → 春/夏/长夏（按视图使用密度/内容分：阅读走春、数据走夏、时间日历走长夏）
//   高亮块   knowledge   → 秋（暖纸书签，全模块统一）
//   超级大纲 outline     → 冬（冷蓝结构，全模块统一）
//   模态/工具层           → 日报 daily（正交，不在此派发；模态另有 data-surface="daily"）
// 每个视图固定吃一套季节、不再随月份漂移；home=夏、卡片工作台=春 是既定视觉，映射里对齐不改。

export type SeasonKey = "spring" | "summer" | "changxia" | "autumn" | "winter";

/** 1-2、12 月为冬；3-5 春；6 夏；7-8 长夏；9-11 秋。非法月份回退到 winter。 */
export function seasonOfMonth(month: number): SeasonKey {
  if (!Number.isFinite(month) || month < 1 || month > 12) return "winter";
  if (month >= 3 && month <= 5) return "spring";
  if (month === 6) return "summer";
  if (month === 7 || month === 8) return "changxia";
  if (month >= 9 && month <= 11) return "autumn";
  return "winter";
}

export function seasonOfDate(date: Date = new Date()): SeasonKey {
  return seasonOfMonth(date.getMonth() + 1);
}

// —— 更好的仓库（changelog）内部：春=阅读/浏览、夏=数据/全局、长夏=时间/日历/搜索 ——
// 显式逐视图表（比按 id 前缀猜可靠；未列出的 changelog 视图走 CHANGELOG_DEFAULT）。
const CHANGELOG_SEASON: Record<string, SeasonKey> = {
  // 春 · 日常阅读/浏览/轻
  "vault-changelog-bookshelf": "spring",
  "vault-changelog-capture-inbox": "spring",
  "vault-changelog-card-workspace": "spring", // 既定：卡片工作台只做春皮 .vc-cw[data-season="spring"]
  "vault-changelog-channel": "spring",
  "vault-changelog-incomplete-notes": "spring",
  "vault-changelog-reading-profile": "spring",
  "vault-changelog-underlines": "spring",
  // 夏 · 数据/仪表盘/全局（含既定的 home=夏）
  "vault-changelog-dashboard": "summer",
  "vault-changelog-doc-dup": "summer",
  "vault-changelog-explorer": "summer",
  "vault-changelog-home": "summer", // 既定：首页暖沙纸面走夏
  "vault-changelog-knowledge-map": "summer",
  "vault-changelog-panel": "summer",
  "vault-changelog-property-tree": "summer",
  "vault-changelog-staging": "summer",
  "vault-changelog-sync-refs": "summer",
  "vault-changelog-tag-tree": "summer",
  "vault-changelog-task-center": "summer",
  // 长夏 · 时间/日历/搜索
  "vault-changelog-ai-search": "changxia",
  "vault-changelog-calendar": "changxia",
  "vault-changelog-outline-by-date": "changxia",
  "vault-changelog-reading-calendar": "changxia",
};
const CHANGELOG_DEFAULT: SeasonKey = "spring";

/** 视图 id → 所属一级模块（就地轻量判别；outline 先判避免 outline-health-center 被 knowledge 的 health-center 抢走）。 */
function moduleOfView(viewId: string): "changelog" | "knowledge" | "outline" {
  if (viewId in CHANGELOG_SEASON) return "changelog";
  if (
    viewId.startsWith("outline-") ||
    viewId.includes("book-entry") ||
    viewId.includes("author-summary") ||
    viewId.includes("bookmark") ||
    viewId.includes("heading-") ||
    viewId.includes("link-") ||
    viewId.includes("meaningless") ||
    viewId.includes("duplicate-task") ||
    viewId.includes("folder-outline") ||
    viewId.includes("word-count") ||
    viewId.includes("books-center") ||
    viewId.includes("governance")
  )
    return "outline";
  if (
    viewId.includes("knowledge") ||
    viewId.includes("flomo") ||
    viewId.includes("memoria") ||
    viewId.includes("memory-eco") ||
    viewId.includes("highlight") ||
    viewId.includes("recycle") ||
    viewId.includes("star-map") ||
    viewId.includes("writing-desk") ||
viewId.includes("organize-desk") ||
    viewId.includes("field-manor") ||
    viewId.includes("lighthouse") ||
    viewId.includes("browse-view") ||
    viewId.includes("friend-view") ||
    viewId.includes("mine-view") ||
    viewId.includes("stats-view") ||
    viewId.includes("growth-trajectory") ||
    viewId.includes("health-center-view") ||
    viewId.includes("reference-manager") ||
    viewId.includes("reverse-creation")
  )
    return "knowledge";
  return "changelog";
}

/**
 * 风格统一：给定视图 id 返回它固定吃的一套季节（不随月份漂移）。
 * knowledge→秋、outline→冬、changelog→春/夏/长夏（见 CHANGELOG_SEASON）。
 * 完全认不出的视图才回退到月份季节（保守，避免给陌生视图乱贴季）。
 */
export function seasonForView(viewId: string): SeasonKey {
  if (viewId in CHANGELOG_SEASON) return CHANGELOG_SEASON[viewId];
  switch (moduleOfView(viewId)) {
    case "knowledge":
      return "autumn";
    case "outline":
      return "winter";
    case "changelog":
    default:
      return CHANGELOG_DEFAULT;
  }
}

/** 给任意视图根挂上季节属性，返回挂上的 key（便于调试/测试）。 */
export function markSeason(root: HTMLElement, date: Date = new Date()): SeasonKey {
  const key = seasonOfDate(date);
  root.dataset.season = key;
  return key;
}

/** 风格统一入口：按视图 id 挂固定季节（取代 markSeason 的按月派发）。 */
export function markSeasonForView(root: HTMLElement, viewId: string): SeasonKey {
  const key = seasonForView(viewId);
  root.dataset.season = key;
  return key;
}