// 功能菜单目录（2026-12-14 批一反馈二）
// 「功能菜单（全部视图与模态入口）」的「功能」段数据源：只收命令型条目，
// 打开一律走命令面板同款 executeCommandById；命令没注册的在菜单里标「待接入」并禁用——
// 不做假入口（与视图导航同一条底线）。id 与 legacy FunctionMenuModal/MODAL_CATALOG 一字不差。

export type FunctionGroup =
  | "整理"
  | "重组"
  | "时间与历史"
  | "导出与查重"
  | "报告与分析"
  | "阅读"
  | "诊断与维护"
  | "帮助与引导";

export interface FunctionEntry {
  /** 菜单内唯一 id（沿用 legacy MODAL_CATALOG 的 id）。 */
  readonly id: string;
  readonly name: string;
  readonly icon: string;
  readonly group: FunctionGroup;
  readonly desc: string;
  /** 插件内命令 id（不带插件前缀；运行时拼 manifest.id）。 */
  readonly commandId: string;
  /** 仅当存在活动 Markdown 编辑器时可用（否则提示先打开笔记，而不是静默无反应）。 */
  readonly requiresEditor?: boolean;
}

export const FUNCTION_GROUPS: readonly FunctionGroup[] = [
  "整理",
  "重组",
  "时间与历史",
  "导出与查重",
  "报告与分析",
  "阅读",
  "诊断与维护",
  "帮助与引导",
];

export const FUNCTION_CATALOG: readonly FunctionEntry[] = [
  // ── 帮助与引导 ────────────────────────────────────
  { id: "welcome-guide", name: "新手引导（快速上手）", icon: "graduation-cap", group: "帮助与引导", desc: "四个入口速览：功能菜单 / 视图切换条 / 命令面板 / 统一设置。首次安装会自动弹一次。", commandId: "workbench-welcome-guide" },
  // ── 整理 ──────────────────────────────────────────
  { id: "auto-organize", name: "自动分类与编号", icon: "list-tree", group: "整理", desc: "按规则把笔记移动到目标文件夹并重排编号。", commandId: "open-organize" },
  { id: "note-flow", name: "文档整理卡（总结 / 关键词 / 评分 / 重命名）", icon: "file-pen", group: "整理", desc: "在文档首写入内容总结与行内关键词，维护评分/整理次数/已读/整理时间，并按 2.14盛世(A)3万,2 重命名。", commandId: "workbench-note-flow" },
  { id: "bulk-props-file", name: "批量属性/标签·当前笔记", icon: "tags", group: "整理", desc: "给当前打开的笔记批量加属性或标签。", commandId: "bulk-props-current-file" },
  { id: "bulk-props-folder", name: "批量属性/标签·当前文件夹", icon: "folder", group: "整理", desc: "给当前笔记所在文件夹批量加属性或标签。", commandId: "bulk-props-current-folder" },
  { id: "note-health", name: "笔记体检（格式校正 + 元数据）", icon: "stethoscope", group: "整理", desc: "扫描并修复被写坏的属性与 PDF 复制带来的乱格式，支持预览与自动备份。", commandId: "note-health" },
  { id: "repair-frontmatter", name: "Frontmatter 体检与修复", icon: "file-check", group: "整理", desc: "只修属性：本地化长日期规范化，清掉非法 YAML 的 {} 根节点行。", commandId: "repair-frontmatter" },
  { id: "linter", name: "排版整理（空行 / 修改时间属性）", icon: "sparkles", group: "整理", desc: "自动规范空行并把修改时间写进属性，规则可独立开关。", commandId: "open-linter" },
  // ── 重组 ──────────────────────────────────────────
  { id: "note-refactor", name: "笔记重构：拆分/合并/移动", icon: "git-branch", group: "重组", desc: "按大纲拆分、移动或合并笔记，自动留「来源/拆分至/移动至」痕迹。", commandId: "split-merge-note", requiresEditor: true },
  { id: "clean-backups", name: "清理冗余备份", icon: "eraser", group: "重组", desc: "清理重组 / 恢复 / 时间旅行产生的冗余自动备份。", commandId: "clean-redundant-backups" },
  // ── 时间与历史 ────────────────────────────────────
  { id: "time-travel", name: "时间旅行", icon: "history", group: "时间与历史", desc: "预览/导出/还原整库到某日状态。", commandId: "open-time-travel" },
  { id: "file-history", name: "文件版本历史", icon: "file-clock", group: "时间与历史", desc: "查看当前文件的历次版本与 Diff。", commandId: "open-file-history" },
  { id: "changelog-log", name: "变动日志", icon: "scroll-text", group: "时间与历史", desc: "每日变动记录明细。", commandId: "open-changelog-log" },
  { id: "repo-diff", name: "仓库变动对比", icon: "git-compare", group: "时间与历史", desc: "对比两个快照 / 时间点的仓库差异。", commandId: "open-repo-diff" },
  // ── 导出与查重 ────────────────────────────────────
  { id: "export-zip", name: "导出变动文档（ZIP）", icon: "package", group: "导出与查重", desc: "按日期区间导出变动文档为 ZIP。", commandId: "export-changelog-zip" },
  { id: "export-staging", name: "增量导出（暂存区）", icon: "download", group: "导出与查重", desc: "把选定变更导出到暂存区。", commandId: "export-incremental-staging" },
  { id: "detect-duplicates", name: "检测重复/相似文件", icon: "copy-check", group: "导出与查重", desc: "扫描库内重复或高度相似笔记。", commandId: "detect-duplicate-files" },
  { id: "check-stale", name: "检查陈旧笔记", icon: "archive", group: "导出与查重", desc: "找出长期未变动的笔记。", commandId: "check-stale-notes" },
  // ── 报告与分析 ────────────────────────────────────
  { id: "daily-report", name: "变动日报", icon: "newspaper", group: "报告与分析", desc: "生成本日变动小结。", commandId: "open-daily-report" },
  { id: "period-report", name: "变动旬报", icon: "bar-chart", group: "报告与分析", desc: "生成上/中/下旬变动小结。", commandId: "open-period-report" },
  { id: "audit-log", name: "操作审计日志", icon: "shield-check", group: "报告与分析", desc: "查看写入类操作的审计账本。", commandId: "open-audit-log" },
  // P4-3：日志入口统一——旧 01「错误与运行日志」与合一「运行日志面板」两条并成一条，指向 core 统一日志面板
  { id: "error-log", name: "错误与运行日志", icon: "terminal", group: "报告与分析", desc: "查看插件运行与错误日志（级别 / 日期范围 / 复制）。", commandId: "workbench-open-log" },
  // ── 阅读 ──────────────────────────────────────────
  { id: "quick-outline-search", name: "快速搜索大纲（全库即时）", icon: "list-tree", group: "阅读", desc: "输入即筛全库 H1~H6 标题，↑↓ 选择、Enter 跳转；也可搜文件名片段找该文件下的大纲。", commandId: "quick-outline-search" },
  { id: "mark-progress", name: "标记阅读进度", icon: "book-marked", group: "阅读", desc: "在光标处插入阅读进度标记。", commandId: "mark-reading-progress", requiresEditor: true },
  { id: "jump-last-read", name: "跳到上次阅读位置", icon: "bookmark", group: "阅读", desc: "跳转到上次标记的阅读位置。", commandId: "jump-to-last-read", requiresEditor: true },
  { id: "batch-reading-status", name: "批量切换阅读状态", icon: "book-copy", group: "阅读", desc: "把所选范围的笔记统一设为在读/已读/未读。", commandId: "batch-switch-reading-status" },
  { id: "random-note", name: "随机漫游（笔记）", icon: "shuffle", group: "阅读", desc: "从全库 Markdown 笔记里随机打开一篇，换换思路。", commandId: "workbench-random-note" },
  // ── 诊断与维护（合一插件新收口）─────────────────────
  { id: "full-diagnostic", name: "全量体检（逐个打开视图）", icon: "activity", group: "诊断与维护", desc: "逐个打开全部视图做体检并出报告，约 1 分钟。", commandId: "workbench-full-diagnostic" },
  { id: "self-check", name: "状态自检", icon: "list-checks", group: "诊断与维护", desc: "模块 / 视图 / 设置区 / 事件订阅 一处自检。", commandId: "workbench-self-check" },
  { id: "switcher-diagnostic", name: "切换条体检", icon: "wrench", group: "诊断与维护", desc: "样式实测 + 缺条逐叶明细，报告可一键复制。", commandId: "diagnose-view-switcher" },
  { id: "probe-layout", name: "布局自检（线框标注）", icon: "ruler", group: "诊断与维护", desc: "线框标注当前视图并记录实测几何值，可把问题转成验收标记。", commandId: "workbench-probe-layout" },
  { id: "review-marker", name: "验收标记（点击元素记录问题）", icon: "flag", group: "诊断与维护", desc: "点击界面元素标记问题并导出报告；可单独开启在干净页面使用。", commandId: "workbench-review-marker" },
  { id: "clear-cache", name: "清缓存", icon: "trash", group: "诊断与维护", desc: "只清可重建索引，保留用户数据。", commandId: "workbench-clear-cache" },
  { id: "archive-legacy-root", name: "归档旧版缓存目录", icon: "archive", group: "诊断与维护", desc: "把库根 .repo-dashboard 整体移到插件 legacy-archive/，可手工删除。", commandId: "workbench-archive-legacy-root" },
  { id: "delete-legacy-root", name: "删除旧版缓存目录", icon: "trash-2", group: "诊断与维护", desc: "永久删除库根 .repo-dashboard（含 exports，需二次确认）。", commandId: "workbench-delete-legacy-root" },
];
