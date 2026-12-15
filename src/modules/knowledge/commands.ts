// 02 的命令表（M3-60 · B1，M3-62 起增补）
//
// 背景：legacy 的 50 条命令全写在 `registerCommands.ts` 里，每条 callback 都是 `p.xxx()` ——
// 而 `p` 是 `HighlightBlocksPlugin` 类实例，合一后**这个类根本不存在**。所以这里不是"搬文件"，
// 是**重写一份入口表**：每条命令只映射到"新仓确实已经有了的能力"。
//
// 硬纪律（用户红线）：**不做假命令**。点了没反应的菜单项，比没有这一项更糟。
// 所以本表只列「视图已注册」或「服务已接好」的条目，接不了的一律不注册，
// 缺口如实记在 docs/81 §3 / docs/83，而不是先注册一个空壳骗过冒烟。
//
// 命令 id 沿用 legacy（`highlight-blocks-*`），这样用户原来的快捷键/肌肉记忆不用重学；
// 实际全 id 会带新插件前缀 `obsidian-workbench:`，这一点在 docs/81 里写明。
//
// 本文件顶层**只允许** import 类型、纯数据和 obsidian 的类（MarkdownView）：
// 具体模态用动态 import 拉，否则单测加载这条链时会连带把 React 组件树拖进来（M3-56 同款坑）。

import { MarkdownView } from "obsidian";

/** 视图跳转类：直接用新仓已注册的 view type */
interface ViewCommand {
  kind: "view";
  /** 02 的 view type（`ctx.views.register` 的 key） */
  view: string;
}

/** 动作类：走 host 上已接好的方法，或用动态 import 拉的模态 */
interface ActionCommand {
  kind: "action";
  action:
    | "add-block"
    | "quick-capture-inbox"
    | "quick-capture-memoria"
    | "reply-draft"
    | "export"
    | "refresh"
    | "rescan"
    | "prune-ghosts"
    | "clean-dirty"
    | "fix-defective"
    | "format-audit"
    | "fix-anchor-spacing"
    | "insert-draft-idea"
    | "diagnostics"
    | "selfcheck"
    | "mark-start"
    | "open-frontline"
    | "open-topography"
    | "open-inbox"
    | "collect-inbox"
    | "open-stream-strata"
    | "open-view-switcher"
    | "focus-search"
    | "export-snapshot"
    | "export-doc-full"
    | "check-and-fix-current"
    | "pos-diag"
    | "migrate-tags"
    | "data-maintenance"
    | "tag-management"
    | "clean-metadata"
    | "show-usage"
    | "merge-app-usage";
}

export interface KnowledgeCommandSpec {
  /** 沿用 legacy id（不含插件前缀） */
  id: string;
  /** 沿用 legacy 文案，动作写在前面（「打开 · xxx」），命令面板里按动作聚类 */
  name: string;
  hotkeys?: { modifiers: string[]; key: string }[];
  /** 命令面板里按分组排序用；与 COMMAND_GROUP_DICT 的「打开/切换/采集/复习/整理/维护」同口径 */
  group: "打开" | "切换" | "采集" | "复习" | "整理" | "维护";
  target: ViewCommand | ActionCommand;
}

/**
 * 本批注册的命令。顺序即命令面板里的分组顺序。
 *
 * 覆盖 17 条视图跳转 + 10 条动作 = 27 条；legacy 的其余 23 条（实测 50 条 id，不是 48：
 * 盘点脚本按 `reg({...})` 一种写法抽，漏了 'highlight-blocks-open-mine' / '-friend' 两条）
 * 按族记在 docs/84，等它们依赖的服务搬进来再开（不是漏了，是**故意不注册**）。
 */
export const KNOWLEDGE_COMMANDS: KnowledgeCommandSpec[] = [
  // ---- 打开：主视图族 ----
  {
    id: "highlight-blocks-open",
    name: "打开 · 今日工作台",
    group: "打开",
    hotkeys: [{ modifiers: ["Mod", "Shift"], key: "h" }],
    target: { kind: "view", view: "highlight-blocks-view" },
  },
  {
    id: "highlight-blocks-open-writing-desk",
    name: "打开 · 写作台",
    group: "打开",
    target: { kind: "view", view: "writing-desk-view" },
  },
  {
    id: "field-manor-open",
    name: "打开 · 大河田野",
    group: "打开",
    hotkeys: [{ modifiers: ["Mod", "Shift"], key: "f" }],
    target: { kind: "view", view: "field-manor-view" },
  },
  {
    id: "highlight-blocks-open-memoria",
    name: "打开 · 闪念灵感",
    group: "打开",
    target: { kind: "view", view: "memoria-view" },
  },
  {
    id: "highlight-blocks-open-recycle-bin",
    name: "打开 · 回收站",
    group: "打开",
    target: { kind: "view", view: "recycle-bin-view" },
  },
  {
    id: "highlight-blocks-open-growth-trajectory",
    name: "打开 · 时光档案",
    group: "打开",
    target: { kind: "view", view: "growth-trajectory-view" },
  },
  {
    id: "highlight-blocks-open-browse",
    name: "打开 · 浏览视图",
    group: "打开",
    target: { kind: "view", view: "browse-view" },
  },
  {
    id: "highlight-blocks-open-reference",
    name: "打开 · 引用管理",
    group: "打开",
    target: { kind: "view", view: "reference-manager-view" },
  },
  {
    id: "highlight-blocks-open-health-center",
    name: "打开 · 小镇居民",
    group: "打开",
    target: { kind: "view", view: "health-center-view" },
  },
  {
    id: "highlight-blocks-open-friend",
    name: "打开 · 笔记管家",
    group: "打开",
    target: { kind: "view", view: "friend-view" },
  },
  {
    id: "highlight-blocks-open-mine",
    // 文案照 legacy 原文（老用户按记忆找得到）；分组仍归「打开」——它是视图命令直接开面板
    name: "复习 · 矿脉（值得摘的段落）",
    group: "打开",
    target: { kind: "view", view: "mine-view" },
  },

  // ---- 复习 ----
  {
    id: "memory-eco-open",
    name: "复习 · 记忆生态（FSRS）",
    group: "复习",
    target: { kind: "view", view: "memory-eco-view" },
  },
  {
    id: "highlight-blocks-open-review",
    name: "复习 · 今日回顾（Flomo）",
    group: "复习",
    target: { kind: "view", view: "flomo-view" },
  },
  {
    id: "highlight-blocks-open-starmap",
    name: "复习 · 星图",
    group: "复习",
    target: { kind: "view", view: "star-map-view" },
  },
  {
    id: "highlight-blocks-open-stats",
    name: "打开 · 统计报告",
    group: "打开",
    target: { kind: "view", view: "stats-view" },
  },

  // ---- 切换：两个侧栏 ----
  {
    id: "highlight-blocks-toggle-sidebar",
    name: "切换 · 侧边栏",
    group: "切换",
    hotkeys: [{ modifiers: ["Mod", "Shift"], key: "s" }],
    target: { kind: "view", view: "highlight-blocks-sidebar-view" },
  },
  {
    id: "highlight-blocks-toggle-lighthouse",
    name: "切换 · 灯塔侧栏",
    group: "切换",
    target: { kind: "view", view: "lighthouse-sidebar-view" },
  },
  {
    // legacy `registerCommands.ts:243-246`（`切换 · 主视图`；名册 group 组织）
    id: "highlight-blocks-open-view-switcher",
    name: "切换 · 主视图",
    group: "切换",
    target: { kind: "action", action: "open-view-switcher" },
  },

  // ---- 采集 ----
  {
    id: "highlight-blocks-add",
    name: "采集 · 新建高亮块",
    group: "采集",
    hotkeys: [{ modifiers: ["Mod", "Shift"], key: "b" }],
    target: { kind: "action", action: "add-block" },
  },
  {
    id: "highlight-blocks-quick-capture",
    name: "采集 · 快速采集到收件箱",
    group: "采集",
    target: { kind: "action", action: "quick-capture-inbox" },
  },
  {
    id: "highlight-blocks-quick-note",
    name: "采集 · 快速记闪念",
    group: "采集",
    target: { kind: "action", action: "quick-capture-memoria" },
  },
  {
    id: "highlight-blocks-insert-draft-idea",
    name: "采集 · 追加写作草稿",
    group: "采集",
    target: { kind: "action", action: "insert-draft-idea" },
  },
  {
    // legacy `registerCommands.ts:328-336`（`采集 · 聚焦搜索`；名册 group 检索）
    // 行为原文就是「有 leaf 就 reveal，没有就什么都不做」——不补假提示
    id: "highlight-blocks-focus-search",
    name: "采集 · 聚焦搜索",
    group: "采集",
    target: { kind: "action", action: "focus-search" },
  },

  // ---- 整理 ----
  {
    id: "highlight-blocks-open-reply-draft",
    name: "整理 · 回复草稿",
    group: "整理",
    target: { kind: "action", action: "reply-draft" },
  },

  // ---- 维护 ----
  {
    id: "highlight-blocks-refresh",
    name: "维护 · 刷新当前缓存",
    group: "维护",
    hotkeys: [{ modifiers: ["Mod", "Shift"], key: "R" }],
    target: { kind: "action", action: "refresh" },
  },
  {
    id: "highlight-blocks-rescan-all",
    name: "维护 · 重新扫描全库",
    group: "维护",
    target: { kind: "action", action: "rescan" },
  },
  {
    id: "highlight-blocks-cleanup-ghosts",
    name: "维护 · 清理幽灵块",
    group: "维护",
    target: { kind: "action", action: "prune-ghosts" },
  },
  {
    id: "highlight-blocks-clean-dirty",
    name: "维护 · 修复脏数据",
    group: "维护",
    target: { kind: "action", action: "clean-dirty" },
  },
  {
    id: "highlight-blocks-fix-defective",
    name: "维护 · 补缺陷块锚点",
    group: "维护",
    target: { kind: "action", action: "fix-defective" },
  },
  {
    id: "highlight-blocks-format-audit",
    name: "维护 · 格式体检（只读）",
    group: "维护",
    target: { kind: "action", action: "format-audit" },
  },
  {
    id: "highlight-blocks-fix-anchor-spacing",
    name: "维护 · 补锚点后的空行",
    group: "维护",
    target: { kind: "action", action: "fix-anchor-spacing" },
  },
  {
    id: "highlight-blocks-diagnostics",
    name: "维护 · 诊断与错误日志",
    group: "维护",
    target: { kind: "action", action: "diagnostics" },
  },
  {
    id: "highlight-blocks-selfcheck",
    name: "维护 · 全面自检",
    group: "维护",
    target: { kind: "action", action: "selfcheck" },
  },
  {
    // legacy V1-D：原独立的「完成多段选择并创建」(Mod+Shift+Enter) 已并入本命令，
    // markSelectionStart 本来就有「已有起点 → 走完成流程」的智能切换。两条快捷键都挂过来，
    // 老肌肉记忆不用重学。
    id: "highlight-blocks-mark-start",
    name: "采集 · 多段选择（标记 / 完成）",
    group: "采集",
    hotkeys: [
      { modifiers: ["Mod", "Shift"], key: "m" },
      { modifiers: ["Mod", "Shift"], key: "Enter" },
    ],
    target: { kind: "action", action: "mark-start" },
  },
  {
    id: "highlight-blocks-export",
    name: "导出 · 高亮块",
    group: "维护",
    target: { kind: "action", action: "export" },
  },
  {
    // legacy `registerCommands.ts:468-471`（`导出 · 离线阅读包`）
    id: "highlight-blocks-export-snapshot",
    name: "导出 · 离线阅读包",
    group: "维护",
    target: { kind: "action", action: "export-snapshot" },
  },
  {
    // legacy `registerCommands.ts:474-477`（`导出 · 当前全文`）
    id: "highlight-blocks-export-doc-full",
    name: "导出 · 当前全文",
    group: "维护",
    target: { kind: "action", action: "export-doc-full" },
  },
  {
    // legacy `registerCommands.ts:431`（`复习 · 今日战线`，无快捷键）
    id: "highlight-blocks-open-frontline",
    name: "复习 · 今日战线",
    group: "复习",
    target: { kind: "action", action: "open-frontline" },
  },
  {
    // legacy `registerCommands.ts:374`（`打开 · 我的用户画像`，无快捷键）
    id: "highlight-blocks-open-topography",
    name: "打开 · 我的用户画像",
    group: "打开",
    target: { kind: "action", action: "open-topography" },
  },
  {
    // legacy `registerCommands.ts:425-429`（`采集 · 收件箱`）。legacy 名册的 group 是另一套
    // 六组（采集/组织/检索/复习/维护/整理），新仓 command group 只用于面板排序，按文案动作归「采集」。
    id: "highlight-blocks-open-inbox",
    name: "采集 · 收件箱",
    group: "采集",
    target: { kind: "action", action: "open-inbox" },
  },
  {
    // legacy `registerCommands.ts:437-441`（`整理 · 未分配归入收件箱`）。
    // 这是同一面板的另一半：收件箱底部「一键归入」按钮与这条命令共用 host.collectInboxBlocks，
    // 分开做会剩半个按钮，所以同批接。
    id: "highlight-blocks-collect-inbox",
    name: "整理 · 未分配归入收件箱",
    group: "整理",
    target: { kind: "action", action: "collect-inbox" },
  },
  {
    // legacy `registerCommands.ts:365-368`（`复习 · 溪流与地层`，无快捷键；名册 group 检索）
    id: "highlight-blocks-open-stream-strata",
    name: "复习 · 溪流与地层",
    group: "复习",
    target: { kind: "action", action: "open-stream-strata" },
  },
  // ---- M3-73：02 命令面收尾 7 条（名册里剩 merge-app-usage，依赖 mergeAppUsage 主类方法，留 M3-74）----
  {
    // legacy `registerCommands.ts:298`（`整理 · 检查并修复当前文档`）
    id: "highlight-blocks-check-and-fix-current",
    name: "整理 · 检查并修复当前文档",
    group: "整理",
    target: { kind: "action", action: "check-and-fix-current" },
  },
  {
    // legacy `registerCommands.ts:645`（`维护 · 定位诊断统计`）
    id: "highlight-blocks-pos-diag",
    name: "维护 · 定位诊断统计",
    group: "维护",
    target: { kind: "action", action: "pos-diag" },
  },
  {
    // legacy `registerCommands.ts:651`（`整理 · 迁移旧标签到文档`）
    id: "highlight-blocks-migrate-tags",
    name: "整理 · 迁移旧标签到文档",
    group: "整理",
    target: { kind: "action", action: "migrate-tags" },
  },
  {
    // legacy `registerCommands.ts:481`（`整理 · 数据维护`，MODAL_COMMAND_IDS 里也登记了）
    id: "highlight-blocks-data-maintenance",
    name: "整理 · 数据维护",
    group: "整理",
    target: { kind: "action", action: "data-maintenance" },
  },
  {
    // legacy `registerCommands.ts:487`（`整理 · 标签治理`）
    id: "highlight-blocks-tag-management",
    name: "整理 · 标签治理",
    group: "整理",
    target: { kind: "action", action: "tag-management" },
  },
  {
    // legacy `registerCommands.ts:502`（`维护 · 清理旧动态元数据`）
    id: "highlight-blocks-clean-metadata",
    name: "维护 · 清理旧动态元数据",
    group: "维护",
    target: { kind: "action", action: "clean-metadata" },
  },
  {
    // legacy `registerCommands.ts:694`（`维护 · 使用频次`）
    id: "highlight-blocks-show-usage",
    name: "维护 · 使用频次",
    group: "维护",
    target: { kind: "action", action: "show-usage" },
  },
  {
    // legacy `registerCommands.ts:291`（`整理 · 合并 App 使用记录`）——02 名册最后一条。
    // 与上面「使用频次」是两件事：这条读 App 投递的 usage 文件并合并，那条只看本地计数。
    id: "highlight-blocks-merge-app-usage",
    name: "整理 · 合并 App 使用记录",
    group: "整理",
    target: { kind: "action", action: "merge-app-usage" },
  },
];

/** 注册侧要的东西：装配根给的 `Plugin.addCommand` 门面 + 少量运行时依赖 */
export interface KnowledgeCommandDeps {
  /** 打开某个视图（模块拿的是 navigate 窄面） */
  openView(type: string): void;
  /** 02 的宿主机（`openQuickCapture` / `showExportModal` / 维护域方法 / `app` / `blocks` 都在上面） */
  host: {
    openQuickCapture(target?: "inbox" | "memoria"): void;
    /** M3-62：导出面板。缺了它三个入口都会静默跳过（软调用），所以这里也按可选写 */
    showExportModal?(blocks?: readonly unknown[]): void;
    // M3-63 维护域四条（同样按可选写：缺了要给提示，不许静默）
    rescanBlocks?(mode: "refresh" | "full"): Promise<void>;
    pruneGhostBlocks?(): Promise<number>;
    cleanDirtyBlocks?(): Promise<number>;
    fixDefectiveCallouts?(): Promise<number>;
    // M3-64 格式体检 / 采集
    auditFormatIssues?(): Promise<{ files: number; total: number; text: string }>;
    fixAnchorSpacing?(): Promise<{ filesFixed: number; linesFixed: number }>;
    insertDraftIdea?(): Promise<boolean>;
    showDiagnosticModal?(): void;
    /** M3-66：全面自检弹窗（同 diagnostics，缺了要提示而不是静默） */
    showSelfCheckModal?(): void;
    /** M3-67：多段选择（标记起点 / 完成选择，智能切换）。内部会真选文本并弹 AddBlockModal */
    markMultiSelectStart?(): void;
    /** M3-68：战线每日模态（服务首开时才 init，缺了要提示而不是静默） */
    showFrontlineModal?(): void;
    /** M3-69：用户画像模态（settings 传引用，置顶写入才留得住） */
    showTopographyModal?(): void;
    /** M3-70：收件箱模态（组件纯受控，10 个副作用全在壳里） */
    showInboxModal?(): void;
    /** M3-70：一键归入收件箱（无主题的块统一标成真实主题「收件箱」） */
    collectInboxBlocks?(): Promise<void>;
    /** M3-71：溪流与地层模态（内部轮询 blocks，等缓存加载完） */
    showStreamStrataModal?(): void;
    /** M3-72：主视图切换菜单（14 个 activate 方法由 host 造 facade 指向 openView） */
    showViewSwitcher?(): void;
    /** M3-72：聚焦搜索（把已开的今日工作台提到前面；legacy 找不到时静默） */
    focusHighlightView?(): void;
    /** M3-72：导出离线阅读包（真写「高亮块镜像」目录，冒烟不实跑） */
    exportSnapshot?(): Promise<void>;
    // M3-72：导出当前文档全文（同上，真写盘）
    exportCurrentDocFull?(): Promise<void>;
    // ---- M3-73：02 命令面收尾 7 条 ----
    /** 一键检查并修复当前文档（DOM 统计 → 重校准 → 必要时单文件重扫 → 开维护面板） */
    checkAndFixCurrentDocument?(): Promise<void>;
    /** 定位诊断统计（本会话采样计数 + 无法解析块列表） */
    showPosDiagStats?(): void;
    /** 迁移旧标签到文档（只给「内存有标签、正文没写」的块补 `> #tag` 行） */
    migrateLegacyTags?(): Promise<void>;
    /** 数据维护面板（挂 body，含修复当前文件 / 自检 / 清理脏数据 / 幽灵块 / 元数据 / 定位诊断） */
    showDataMaintenancePanel?(): void;
    /** 标签治理面板（重命名 / 合并 / 删除 / 别名，直接改 settings.tagAliases） */
    showTagManagementPanel?(): void;
    /** 清理旧动态元数据（扫描 → 列行 → 二次确认 → 逐文件带锁删） */
    cleanLegacyMetadata?(): Promise<void>;
    /** 使用频次（近 4 周，只记入口 id 与时间戳） */
    showUsageLogModal?(): void;
    /** M3-74：合并 App 递交的使用记录（读镜像 usage/，写回次数 + ack/conflict，再按开关发快照） */
    mergeAppUsageFromCommand?(): Promise<void>;
    app: unknown;
    blocks: unknown;
  };
  /** 弹一条提示（不做假命令，但"这里还差什么"要能说清） */
  /** 第二个参数是停留毫秒数（多行报告用，legacy 格式体检给 12s，2s 看不完） */
  notice(message: string, durationMs?: number): void;
}

/** `Plugin.addCommand` 的最小签名（模块不 import obsidian 的 Plugin） */
export type RegisterCommandFn = (command: {
  id: string;
  name: string;
  hotkeys?: { modifiers: string[]; key: string }[];
  callback: () => unknown;
}) => void;

/**
 * 注册全部命令。
 *
 * @returns 实际注册条数（冒烟与单测据此对账；少于表长就说明有分支被静默跳过）
 */
export function registerKnowledgeCommands(
  register: RegisterCommandFn,
  deps: KnowledgeCommandDeps,
): number {
  let count = 0;
  for (const spec of KNOWLEDGE_COMMANDS) {
    register({
      id: spec.id,
      name: spec.name,
      hotkeys: spec.hotkeys,
      callback: () => runCommand(spec, deps),
    });
    count += 1;
  }
  return count;
}

/**
 * 旧名兼容入口：legacy 命令叫「创建高亮块」，合一后的目录名是「采集 · 新建高亮块」。
 * 老用户的肌肉记忆与本地快捷键都按旧名找，命令面板再加一条同行为的稳定别名。
 */
export function runCreateHighlightAlias(deps: KnowledgeCommandDeps): void {
  void runAddBlock(deps);
}

/** 执行一条命令。全部走 `void`：命令面板不等 Promise，异常各自吞掉并提示 */
export function runCommand(spec: KnowledgeCommandSpec, deps: KnowledgeCommandDeps): void {
  const target = spec.target;
  if (target.kind === "view") {
    deps.openView(target.view);
    return;
  }
  switch (target.action) {
    case "quick-capture-inbox":
      deps.host.openQuickCapture("inbox");
      return;
    case "quick-capture-memoria":
      deps.host.openQuickCapture("memoria");
      return;
    case "add-block":
      void runAddBlock(deps);
      return;
    case "reply-draft":
      void runReplyDraft(deps);
      return;
    case "export":
      // M3-62：host 上没有就如实说，不静默（软调用最容易变成"点了没反应也不报错"）
      if (typeof deps.host.showExportModal === "function") deps.host.showExportModal();
      else deps.notice("导出面板未接线（缺 host.showExportModal）");
      return;
    case "refresh":
      void runMaintenance(deps, "refresh");
      return;
    case "rescan":
      void runMaintenance(deps, "rescan");
      return;
    case "prune-ghosts":
      void runMaintenance(deps, "prune-ghosts");
      return;
    case "clean-dirty":
      void runMaintenance(deps, "clean-dirty");
      return;
    case "fix-defective":
      void runMaintenance(deps, "fix-defective");
      return;
    case "format-audit":
      void runMaintenance(deps, "format-audit");
      return;
    case "fix-anchor-spacing":
      void runMaintenance(deps, "fix-anchor-spacing");
      return;
    case "diagnostics":
      if (typeof deps.host.showDiagnosticModal === "function") deps.host.showDiagnosticModal();
      else deps.notice("诊断弹窗未接线（缺 host.showDiagnosticModal）");
      return;
    case "selfcheck":
      if (typeof deps.host.showSelfCheckModal === "function") deps.host.showSelfCheckModal();
      else deps.notice("自检弹窗未接线（缺 host.showSelfCheckModal）");
      return;
    case "mark-start":
      if (typeof deps.host.markMultiSelectStart === "function") deps.host.markMultiSelectStart();
      else deps.notice("多段选择未接线（缺 host.markMultiSelectStart）");
      return;
    case "open-frontline":
      // legacy 是 `p.showFrontlineModal()`（硬调用）；合一里 host 与命令表分处两文件，
      // 按本表既有口径写成可选 + 明示缺什么，不做静默失败。
      if (typeof deps.host.showFrontlineModal === "function") deps.host.showFrontlineModal();
      else deps.notice("战线面板未接线（缺 host.showFrontlineModal）");
      return;
    case "open-topography":
      if (typeof deps.host.showTopographyModal === "function") deps.host.showTopographyModal();
      else deps.notice("用户画像面板未接线（缺 host.showTopographyModal）");
      return;
    case "open-inbox":
      if (typeof deps.host.showInboxModal === "function") deps.host.showInboxModal();
      else deps.notice("收件箱未接线（缺 host.showInboxModal）");
      return;
    case "collect-inbox":
      // legacy 是 `void p.collectInboxBlocks()`：失败由方法体自己 Notice，这里只管调用
      if (typeof deps.host.collectInboxBlocks === "function") void deps.host.collectInboxBlocks();
      else deps.notice("一键归入未接线（缺 host.collectInboxBlocks）");
      return;
    case "open-stream-strata":
      if (typeof deps.host.showStreamStrataModal === "function") deps.host.showStreamStrataModal();
      else deps.notice("溪流面板未接线（缺 host.showStreamStrataModal）");
      return;
    case "open-view-switcher":
      if (typeof deps.host.showViewSwitcher === "function") deps.host.showViewSwitcher();
      else deps.notice("主视图切换菜单未接线（缺 host.showViewSwitcher）");
      return;
    case "focus-search":
      // legacy 找不到今日工作台 leaf 时静默：这里保持原文，不补「没找到」的假提示
      if (typeof deps.host.focusHighlightView === "function") deps.host.focusHighlightView();
      else deps.notice("聚焦搜索未接线（缺 host.focusHighlightView）");
      return;
    case "export-snapshot":
      if (typeof deps.host.exportSnapshot === "function") void deps.host.exportSnapshot();
      else deps.notice("离线包导出未接线（缺 host.exportSnapshot）");
      return;
    case "export-doc-full":
      if (typeof deps.host.exportCurrentDocFull === "function") void deps.host.exportCurrentDocFull();
      else deps.notice("导出全文未接线（缺 host.exportCurrentDocFull）");
      return;
    case "insert-draft-idea":
      void (async () => {
        if (typeof deps.host.insertDraftIdea !== "function") {
          deps.notice("追加写作草稿未接线（缺 host.insertDraftIdea）");
          return;
        }
        try {
          await deps.host.insertDraftIdea();
        } catch (e) {
          deps.notice(`追加草稿失败：${e instanceof Error ? e.message : String(e)}`);
        }
      })();
      return;
    // ---- M3-73：收尾 7 条。全部按「可选 + 明示缺什么」写，静默失败在这批里最危险 ----
    case "check-and-fix-current":
      if (typeof deps.host.checkAndFixCurrentDocument === "function") {
        void deps.host.checkAndFixCurrentDocument().catch((e: unknown) => {
          deps.notice(`检查修复失败：${e instanceof Error ? e.message : String(e)}`);
        });
      } else deps.notice("检查并修复未接线（缺 host.checkAndFixCurrentDocument）");
      return;
    case "pos-diag":
      if (typeof deps.host.showPosDiagStats === "function") deps.host.showPosDiagStats();
      else deps.notice("定位诊断统计未接线（缺 host.showPosDiagStats）");
      return;
    case "migrate-tags":
      if (typeof deps.host.migrateLegacyTags === "function") {
        void deps.host.migrateLegacyTags().catch((e: unknown) => {
          deps.notice(`迁移旧标签失败：${e instanceof Error ? e.message : String(e)}`);
        });
      } else deps.notice("迁移旧标签未接线（缺 host.migrateLegacyTags）");
      return;
    case "data-maintenance":
      if (typeof deps.host.showDataMaintenancePanel === "function") deps.host.showDataMaintenancePanel();
      else deps.notice("数据维护面板未接线（缺 host.showDataMaintenancePanel）");
      return;
    case "tag-management":
      if (typeof deps.host.showTagManagementPanel === "function") deps.host.showTagManagementPanel();
      else deps.notice("标签治理面板未接线（缺 host.showTagManagementPanel）");
      return;
    case "clean-metadata":
      if (typeof deps.host.cleanLegacyMetadata === "function") {
        void deps.host.cleanLegacyMetadata().catch((e: unknown) => {
          deps.notice(`清理旧元数据失败：${e instanceof Error ? e.message : String(e)}`);
        });
      } else deps.notice("清理旧动态元数据未接线（缺 host.cleanLegacyMetadata）");
      return;
    case "show-usage":
      if (typeof deps.host.showUsageLogModal === "function") deps.host.showUsageLogModal();
      else deps.notice("使用频次面板未接线（缺 host.showUsageLogModal）");
      return;
    case "merge-app-usage":
      if (typeof deps.host.mergeAppUsageFromCommand === "function") {
        void deps.host.mergeAppUsageFromCommand().catch((e: unknown) => {
          deps.notice(`合并使用记录失败：${e instanceof Error ? e.message : String(e)}`);
        });
      } else deps.notice("合并使用记录未接线（缺 host.mergeAppUsageFromCommand）");
      return;
  }
}

/**
 * 没选中任何文本时，把光标所在**段落**（连续的正文行，空行分段）整段选上。
 *
 * 用户口径（2026-12-15）：「没有选中文本时默认以光标在的段落选中创建高亮块」——
 * legacy 一直是这个手感，合一后丢了，于是右键点了要么没反应要么只包住一个空选区。
 * 只做"扩选区"，不碰任何写盘逻辑；有选区就一律不动（用户自己选的范围优先）。
 */
function ensureParagraphSelection(editor: unknown): void {
  const ed = editor as {
    getCursor?: (which?: "from" | "to") => { line: number; ch: number } | null;
    getValue?: () => string;
    offsetToPos?: (offset: number) => unknown;
    setSelection?: (anchor: unknown, head: unknown) => void;
  } | null;
  if (!ed?.getCursor || !ed.getValue || !ed.offsetToPos || !ed.setSelection) return;
  const from = ed.getCursor("from");
  const to = ed.getCursor("to");
  if (!from || !to) return;
  // 有选区（哪怕只选了一个字）就不动：别覆盖用户的选择
  if (from.line !== to.line || from.ch !== to.ch) return;
  const lines = ed.getValue().split("\n");
  const ln = from.line;
  if (ln < 0 || ln >= lines.length) return;
  if (!lines[ln]?.trim()) return; // 光标停在空行：没有"段落"可扩，保持原样
  let start = ln;
  let end = ln;
  while (start > 0 && lines[start - 1].trim()) start--;
  while (end < lines.length - 1 && lines[end + 1].trim()) end++;
  let startOffset = 0;
  for (let i = 0; i < start; i++) startOffset += lines[i].length + 1;
  const endOffset = startOffset + lines.slice(start, end + 1).join("\n").length;
  ed.setSelection(ed.offsetToPos(startOffset), ed.offsetToPos(endOffset));
}

/**
 * 新建高亮块：legacy 是 `new AddBlockModal(plugin, editor)`，没有活动编辑器就提示。
 * 模态用动态 import —— 这条链会拖进 React，静态 import 会让本文件的单测整块加载不了。
 * `editorOverride`：编辑器右键等入口直接把右键的那个 editor 传进来（右键的 pane 未必是
 * 活动视图，走 getActiveViewOfType 会拿到隔壁编辑器）。
 */
export async function runAddBlock(deps: KnowledgeCommandDeps, editorOverride?: unknown): Promise<void> {
  const app = deps.host.app as {
    workspace?: { getActiveViewOfType?: (type: unknown) => unknown };
  };
  // 用真 MarkdownView 类去问：门面签名就是 `getActiveViewOfType<T>(type: new (...) => T)`，
  // 传 undefined 在真 App 上会直接抛（这里不靠"碰巧能用"）。
  const view = app?.workspace?.getActiveViewOfType?.(MarkdownView) as { editor?: unknown } | null;
  const editor = editorOverride ?? view?.editor;
  if (!editor) {
    deps.notice("请先打开一个 Markdown 文件");
    return;
  }
  // 光标停在段落里、什么都没选 → 按段落整段选中（选中态可见，用户能确认包住的是哪一段）
  try {
    ensureParagraphSelection(editor);
  } catch {
    /* 编辑器实现差异：扩选区失败不影响后面正常建块 */
  }
  try {
    const { AddBlockModal } = await import("./ports/02/components/AddBlockModal.tsx");
    new AddBlockModal(deps.host as never, editor as never).open();
  } catch (e) {
    deps.notice(`新建高亮块失败：${e instanceof Error ? e.message : String(e)}`);
  }
}

/** 回复草稿：素材篮 → 纯文本草稿，入口内部自己处理空素材 */
async function runReplyDraft(deps: KnowledgeCommandDeps): Promise<void> {
  try {
    const { openReplyDraftModal } = await import("./ports/02/components/ReplyDraftModal.tsx");
    const blocks = Array.isArray(deps.host.blocks) ? deps.host.blocks : [];
    openReplyDraftModal(deps.host.app as never, deps.host as never, blocks as never);
  } catch (e) {
    deps.notice(`回复草稿打不开：${e instanceof Error ? e.message : String(e)}`);
  }
}

// M3-63 维护域四条。文案沿用 legacy（清理幽灵块 / 修复脏数据 有明确的"0 条"分支），
// host 缺方法时一律提示，不静默——这四条都是「点了会动数据」的动作，静默最危险。
type MaintenanceKind =
  | "refresh"
  | "rescan"
  | "prune-ghosts"
  | "clean-dirty"
  | "fix-defective"
  | "format-audit"
  | "fix-anchor-spacing";

async function runMaintenance(deps: KnowledgeCommandDeps, kind: MaintenanceKind): Promise<void> {
  const host = deps.host;
  try {
    if (kind === "format-audit") {
      if (typeof host.auditFormatIssues !== "function") {
        deps.notice("格式体检未接线（缺 host.auditFormatIssues）");
        return;
      }
      const res = await host.auditFormatIssues();
      // legacy 用 12s 长提示：报告是多行文本，2s 根本看不完
      deps.notice(res.text, 12000);
      return;
    }
    if (kind === "fix-anchor-spacing") {
      if (typeof host.fixAnchorSpacing !== "function") {
        deps.notice("补锚点空行未接线（缺 host.fixAnchorSpacing）");
        return;
      }
      const res = await host.fixAnchorSpacing();
      deps.notice(
        res.linesFixed > 0
          ? `已在 ${res.filesFixed} 篇文档补了 ${res.linesFixed} 处锚点后空行`
          : "未发现「锚点后紧跟内容」的文档",
      );
      return;
    }
    if (kind === "refresh" || kind === "rescan") {
      if (typeof host.rescanBlocks !== "function") {
        deps.notice("重扫未接线（缺 host.rescanBlocks）");
        return;
      }
      await host.rescanBlocks(kind === "rescan" ? "full" : "refresh");
      return;
    }
    if (kind === "prune-ghosts") {
      if (typeof host.pruneGhostBlocks !== "function") {
        deps.notice("清理幽灵块未接线（缺 host.pruneGhostBlocks）");
        return;
      }
      const n = await host.pruneGhostBlocks();
      deps.notice(n > 0 ? `已清理 ${n} 个幽灵块` : "未发现幽灵块，缓存健康");
      return;
    }
    if (kind === "clean-dirty") {
      if (typeof host.cleanDirtyBlocks !== "function") {
        deps.notice("修复脏数据未接线（缺 host.cleanDirtyBlocks）");
        return;
      }
      const n = await host.cleanDirtyBlocks();
      deps.notice(n > 0 ? `已修复 ${n} 个脏数据块` : "未发现需要修复的脏数据");
      return;
    }
    if (typeof host.fixDefectiveCallouts !== "function") {
      deps.notice("补缺陷块锚点未接线（缺 host.fixDefectiveCallouts）");
      return;
    }
    const fixed = await host.fixDefectiveCallouts();
    deps.notice(fixed > 0 ? `已补 ${fixed} 个缺陷块的锚点` : "未发现缺陷块");
  } catch (e) {
    deps.notice(`维护动作失败：${e instanceof Error ? e.message : String(e)}`);
  }
}
