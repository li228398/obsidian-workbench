// 02（知识花园）设置区（2026-12-27 补全）
//
// 合并版早期只迁了两个「对外通道」开关，旧版高亮块设置页里的显示 / 扫描 / 回顾 / 溪流 /
// 回收站 / 田野工坊等常用项全部缺席，设置页因此显得像被删空。这里按「仍在运行时被读取」
// 的字段补回常用项；纯旧版装饰/已废弃项不搬。
//
// 权威值仍在内核设置桶（`modules.knowledge.<key>`）；`host.settings` 是 onload 时投影、
// 变更时回写的副本（02 搬迁件只认 `plugin.settings.xxx`）。投影表 `KNOWLEDGE_SETTING_PROJECTIONS`
// 由 `knowledge/index.ts` 使用，键名与 02 字段一一对应，改键名必须同步改投影表。

import { MODULE_ORDER } from "../../core/modules/contract.ts";
import type { SettingsSection } from "../../core/settings/types.ts";

/** 设置键 → 02 `host.settings` 字段名；`kind` 仅用于 reset/导入时的值整形。 */
export interface KnowledgeSettingProjection {
  readonly field: string;
  readonly kind: "boolean" | "number" | "string" | "list";
}

export const KNOWLEDGE_SETTING_PROJECTIONS: Record<string, KnowledgeSettingProjection> = {
  "show-sidebar": { field: "showSidebar", kind: "boolean" },
  "default-view-mode": { field: "viewMode", kind: "string" },
  "show-relative-time": { field: "showRelativeTime", kind: "boolean" },
  "default-sort": { field: "defaultSort", kind: "string" },
  "frontline-auto-open": { field: "frontlineAutoOpen", kind: "boolean" },
  "stream-count": { field: "streamCount", kind: "number" },
  "stream-history-limit": { field: "streamHistoryLimit", kind: "number" },
  "incremental-scan": { field: "enableIncrementalScan", kind: "boolean" },
  "scan-interval": { field: "scanInterval", kind: "number" },
  "scan-records-limit": { field: "scanRecordsLimit", kind: "number" },
  "archive-retention-days": { field: "archiveRetentionDays", kind: "number" },
  "daily-review-enabled": { field: "enableDailyReview", kind: "boolean" },
  "daily-review-count": { field: "dailyReviewCount", kind: "number" },
  "fsrs-request-retention": { field: "fsrsRequestRetention", kind: "number" },
  "review-recall-first": { field: "reviewRecallFirst", kind: "boolean" },
  "use-vault-all-tags": { field: "useVaultAllTags", kind: "boolean" },
  "star-max-count": { field: "starMaxCount", kind: "number" },
  "recycle-cleanup-days": { field: "recycleCleanupDays", kind: "number" },
  "memoria-folder": { field: "memoriaFolder", kind: "string" },
  "memoria-soft-delete": { field: "memoriaSoftDelete", kind: "boolean" },
  "field-manor-card-density": { field: "fieldManorCardDensity", kind: "string" },
  "field-manor-long-card-mode": { field: "fieldManorLongCardMode", kind: "string" },
  "workshop-folder": { field: "workshopFolder", kind: "string" },
  "tag-namespace-roots": { field: "tagNamespaceRoots", kind: "list" },
  "lighthouse-top-n": { field: "lighthouseTopN", kind: "number" },
  "lighthouse-dimension": { field: "lighthouseDimension", kind: "string" },
};

/** 由模块壳注入：点「打开主题与样式管理」时真正去打开主题管理模态。 */
let triggerThemeManagement: () => void = () => {
  /* 模块未加载（如单测）时静默；模块 onload 会调用 setThemeManagementTrigger 覆盖 */
};

export function setThemeManagementTrigger(fn: () => void): void {
  triggerThemeManagement = fn;
}

export const KNOWLEDGE_SETTINGS_SECTION: SettingsSection = {
  id: "knowledge",
  title: "知识花园（02）",
  desc:
    "高亮块的主题与样式、视图显示、扫描、回顾、溪流与地层、闪念与工坊都在这里；" +
    "「主题与样式管理」中，视图内高亮块（浏览/闪念/引用右栏的 React 卡片）与文档内高亮块（笔记里的 callout）的皮肤是两套独立设置，互不影响。",
  order: MODULE_ORDER.knowledge,
  items: [
    {
      key: "theme-management",
      label: "主题与样式管理",
      kind: "button",
      group: "外观与主题",
      buttonText: "打开主题管理",
      desc:
        "打开主题管理面板：新增 / 重命名 / 改色 / 删除主题；视图内皮肤（原生 / 极简 / 手札 / 夜航 / 摘录等 8 项）与文档内皮肤（默认主题色 / 摘录）分开选择，互不混用。",
      action: () => triggerThemeManagement(),
    },
    {
      key: "show-sidebar",
      label: "显示侧边栏",
      kind: "toggle",
      group: "视图与显示",
      desc: "在高亮块视图里保留左侧筛选/主题侧栏；关闭后主区更宽。",
      default: true,
    },
    {
      key: "default-view-mode",
      label: "默认视图模式",
      kind: "dropdown",
      group: "视图与显示",
      desc: "打开知识花园时默认进入的主视图。",
      default: "flomo",
      options: [
        { value: "flomo", label: "闪念流" },
        { value: "browse", label: "浏览" },
        { value: "report", label: "统计报告" },
        { value: "cardReview", label: "卡片复习" },
        { value: "health", label: "健康中心" },
        { value: "referenceManager", label: "引用管理" },
      ],
    },
    {
      key: "show-relative-time",
      label: "显示相对时间",
      kind: "toggle",
      group: "视图与显示",
      desc: "卡片上把时间显示为「3 小时前 / 昨天」这类相对说法。",
      default: true,
    },
    {
      key: "default-sort",
      label: "默认排序",
      kind: "dropdown",
      group: "视图与显示",
      desc: "浏览列表 / 卡片列表默认的排序字段。",
      default: "createdAt",
      options: [
        { value: "createdAt", label: "创建时间" },
        { value: "updatedAt", label: "更新时间" },
        { value: "copiedCount", label: "复制次数" },
        { value: "fileName", label: "文件名" },
      ],
    },
    {
      key: "frontline-auto-open",
      label: "打开时自动弹出战线",
      kind: "toggle",
      group: "视图与显示",
      desc: "进入知识花园视图时自动检查并打开「战线」每日面板。",
      default: false,
    },
    {
      key: "tag-namespace-roots",
      label: "标签命名空间前缀",
      kind: "text",
      group: "标签与命名空间",
      desc: "只影响展示、不改写库内原始标签：去掉这些一级前缀后，卡片/标签树/学院/社区高频标签/星图都从真实领域开始（如「高亮块/编程/前端」→「编程/前端」）。多个前缀用逗号分隔，默认「高亮块」；留空表示不剥前缀。",
      default: "高亮块",
      placeholder: "高亮块",
    },
    {
      key: "stream-count",
      label: "溪流 / 降水每次抽取数",
      kind: "number",
      group: "溪流与地层",
      desc: "每轮从高亮块里抽取的卡片数量（1–50）；在溪流与地层模态里也能直接增减。",
      default: 10,
      min: 1,
      max: 50,
      step: 1,
    },
    {
      key: "stream-history-limit",
      label: "大海漫游历史保留条数",
      kind: "number",
      group: "溪流与地层",
      desc: "「大海」里保留的最近漫游记录数量，超出后淘汰最旧记录。",
      default: 20,
      min: 5,
      max: 100,
      step: 1,
    },
    {
      key: "incremental-scan",
      label: "增量扫描",
      kind: "toggle",
      group: "扫描与缓存",
      desc: "只重扫修改过的文件；关闭后每次刷新都全库扫描（大库更慢）。",
      default: true,
    },
    {
      key: "scan-interval",
      label: "自动扫描间隔（毫秒）",
      kind: "number",
      group: "扫描与缓存",
      desc: "定时检查库内文件变动的间隔；修改后下次启动生效。",
      default: 30000,
      min: 5000,
      max: 600000,
      step: 1000,
    },
    {
      key: "scan-records-limit",
      label: "扫描记录上限",
      kind: "number",
      group: "扫描与缓存",
      desc: "增量扫描缓存保留的文件修改记录条数。",
      default: 2000,
      min: 100,
      max: 20000,
      step: 100,
    },
    {
      key: "archive-retention-days",
      label: "使用概况保留天数",
      kind: "number",
      group: "扫描与缓存",
      desc: "停留时长与使用分析的逐日归档保留天数（默认 180 天）。",
      default: 180,
      min: 30,
      max: 720,
      step: 1,
    },
    {
      key: "daily-review-enabled",
      label: "每日回顾",
      kind: "toggle",
      group: "回顾与学习",
      desc: "每天推荐少量高亮块回顾；关闭后不自动生成每日回顾。",
      default: true,
    },
    {
      key: "daily-review-count",
      label: "每日回顾数量",
      kind: "number",
      group: "回顾与学习",
      desc: "每日回顾推荐的卡片条数。",
      default: 3,
      min: 1,
      max: 20,
      step: 1,
    },
    {
      key: "fsrs-request-retention",
      label: "FSRS 目标记忆保持率",
      kind: "slider",
      group: "回顾与学习",
      desc: "越高复习越频繁；常用 0.85–0.95。",
      default: 0.9,
      min: 0.7,
      max: 0.97,
      step: 0.01,
      format: (v) => `${Math.round(v * 100)}%`,
    },
    {
      key: "review-recall-first",
      label: "回忆优先复习",
      kind: "toggle",
      group: "回顾与学习",
      desc: "记忆生态 / 复习时先遮住内容，回忆后再揭晓。",
      default: false,
    },
    {
      key: "use-vault-all-tags",
      label: "标签候选使用全库标签",
      kind: "toggle",
      group: "回顾与学习",
      desc: "编辑高亮块时从整个库的标签里补全，而不是只看高亮块已有标签。",
      default: false,
    },
    {
      key: "star-max-count",
      label: "星标数量上限",
      kind: "number",
      group: "回顾与学习",
      desc: "同时保留的星标高亮块最大数量。",
      default: 100,
      min: 10,
      max: 1000,
      step: 10,
    },
    {
      key: "recycle-cleanup-days",
      label: "回收站自动清理",
      kind: "dropdown",
      group: "回收站与闪念",
      desc: "自动清理超过指定天数的回收站条目；0 = 不自动清理。",
      default: "0",
      options: [
        { value: "0", label: "不自动清理" },
        { value: "30", label: "30 天" },
        { value: "60", label: "60 天" },
        { value: "90", label: "90 天" },
        { value: "180", label: "180 天" },
        { value: "365", label: "365 天" },
      ],
    },
    {
      key: "memoria-folder",
      label: "闪念文件夹",
      kind: "text",
      group: "回收站与闪念",
      desc: "闪念笔记默认写入的库内文件夹路径。",
      default: "闪念",
      placeholder: "闪念",
    },
    {
      key: "memoria-soft-delete",
      label: "闪念软删除",
      kind: "toggle",
      group: "回收站与闪念",
      desc: "删除闪念时先移入回收站而不是直接删文件。",
      default: true,
    },
    {
      key: "field-manor-card-density",
      label: "田野卡片密度",
      kind: "dropdown",
      group: "田野与工坊",
      desc: "田野牧场 / 小镇居民卡片的默认排布密度。",
      default: "cozy",
      options: [
        { value: "compact", label: "紧凑" },
        { value: "cozy", label: "舒适" },
        { value: "comfortable", label: "宽松" },
      ],
    },
    {
      key: "field-manor-long-card-mode",
      label: "田野长卡片",
      kind: "dropdown",
      group: "田野与工坊",
      desc: "长内容卡片默认完全展开，还是超过阈值折叠。",
      default: "expand",
      options: [
        { value: "expand", label: "完全展开" },
        { value: "collapse-long", label: "超长折叠" },
      ],
    },
    {
      key: "workshop-folder",
      label: "工坊文章库路径",
      kind: "text",
      group: "田野与工坊",
      desc: "写作台拼接/系列文章默认落盘的库内文件夹。",
      default: "田野牧场/文章库",
      placeholder: "田野牧场/文章库",
    },
    {
      key: "lighthouse-top-n",
      label: "灯塔检索结果上限",
      kind: "number",
      group: "灯塔检索",
      desc: "单次检索最多返回的条数，大库建议保持 50–200。",
      default: 50,
      min: 10,
      max: 500,
      step: 10,
    },
    {
      key: "lighthouse-dimension",
      label: "灯塔时间维度",
      kind: "dropdown",
      group: "灯塔检索",
      desc: "按创建时间还是最后编辑时间组织语义检索结果。",
      default: "created",
      options: [
        { value: "created", label: "创建时间" },
        { value: "edited", label: "编辑时间" },
      ],
    },
    {
      key: "mirror-export",
      label: "外部只读镜像（.hb-mirror）",
      kind: "toggle",
      group: "对外通道",
      desc:
        "把高亮块的标题 / 标签 / 主题 / 位置 / 时间投影到库根 .hb-mirror\\，供手机端或外部工具读取。" +
        "镜像只读、不含笔记原文与批注；内容没变不重写，改动只重写受影响的分片。打开后立即写一次。",
      default: false,
    },
    {
      key: "snapshot-offline-auto-export",
      label: "离线包自动导出",
      kind: "toggle",
      group: "对外通道",
      desc:
        "启动 30 秒后导出一份；之后每次编辑，等 10 分钟没有新改动再导一次。" +
        "关掉后只能用命令手动导出（离线包命令仍在）。",
      default: true,
    },
  ],
};