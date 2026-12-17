// 01（更好的仓库）的命令表（M3-75 起）。
//
// 与 02 的 `knowledge/commands.ts` 同一套做法：表只描述「命令 id / 文案 / 落到哪里」，
// 真正注册由 `index.ts` 拿 `editorPort.registerCommand` 过一遍。好处是"注册了几条"可数、
// 可断言、可对账 —— 02 侧 50 条就是这么守住"不注册假命令"的。
//
// 两条纪律：
//   1. **命令名照抄 legacy 原文**（含「更好的仓库：」前缀）。02 的文案本来就没有插件前缀
//      （旧名册是「整理 · 合并 App 使用记录」这种），所以两边各自与原插件一字不差，
//      不为"跨模块整齐"去改用户已经记住、可能还绑着快捷键的搜索关键词。
//   2. **落点默认交给导航索引**（`core/views/nav.ts` 的 side）。只有旧插件里"同一个 view type
//      有两种落点"的那两条，才在这里显式写 `side` 覆盖 —— 口径仍是一处定义，例外标在原地。

/** 视图落点；与 `nav.ts` 的 side 同值域 */
export type ViewSide = "main" | "left" | "right";

/** 打开之后还要做的事（不是纯跳转的少数几条） */
export type AfterOpen =
  /** 跨文档重复：开完把二级页签切到「手动基准」（legacy 用 60ms 定时器等视图建好） */
  | "doc-dup-baselines"
  /** 重复片段：编辑器内高亮默认关时，明说"为什么正文里没颜色" */
  | "doc-dup-highlight-hint";

export interface ChangelogViewCommandSpec {
  /** 沿用 legacy id（不含插件前缀） */
  id: string;
  /** 沿用 legacy 文案 */
  name: string;
  /** 已注册的视图 id */
  view: string;
  /** 覆盖导航索引的默认落点（只给"一视图两落点"用） */
  side?: ViewSide;
  /** 融合外壳视图（治理中心 / 书籍中心）直达页签；支持 "模式:子页签" 写法 */
  tab?: string;
  /** 打开后追加动作 */
  after?: AfterOpen;
}

/**
 * 本表 = legacy `commands/register.ts` 的**全部视图打开类命令**（22 条）。
 * 顺序按 legacy 文件顺序，便于逐条对数。
 */
export const CHANGELOG_VIEW_COMMANDS: ChangelogViewCommandSpec[] = [
  // legacy `register.ts:118`
  { id: "open-home", name: "更好的仓库：打开首页", view: "vault-changelog-home" },
  // `:123`
  { id: "open-changelog-panel", name: "更好的仓库：打开变动面板（右侧栏）", view: "vault-changelog-panel" },
  // `:128`
  {
    id: "open-changelog-dashboard",
    name: "更好的仓库：打开 仓库仪表盘 看板",
    view: "vault-changelog-dashboard",
  },
  // `:133`
  {
    id: "open-changelog-explorer",
    name: "更好的仓库：打开变动浏览器（左侧栏）",
    view: "vault-changelog-explorer",
  },
  // `:138`
  { id: "open-bookshelf", name: "更好的仓库：打开仓库书架（整理视图）", view: "vault-changelog-bookshelf" },
  // 阅读画像已并入书架（完读度卡内入口），不再占主区导航/命令位
  // `:148`
  {
    id: "open-reading-calendar",
    name: "更好的仓库：打开读书日历（左侧栏）",
    view: "vault-changelog-reading-calendar",
  },
  // `:153`
  {
    id: "open-tag-tree",
    name: "更好的仓库：打开标签树浏览器（左侧栏）",
    view: "vault-changelog-tag-tree",
  },
  // `:158`
  { id: "open-calendar", name: "更好的仓库：打开日历视图（月/年热力视图）", view: "vault-changelog-calendar" },
  // `:163`
  {
    id: "open-incomplete-notes",
    name: "更好的仓库：打开未完成笔记（右侧栏）",
    view: "vault-changelog-incomplete-notes",
  },
  // `:168`
  {
    id: "open-staging-view",
    name: "更好的仓库：打开 增量导出 · 暂存区 视图",
    view: "vault-changelog-staging",
  },
  // 收件箱已并进全局中枢入口（自动归档/分流规则），不再占主区导航/命令位
  // `:178`
  {
    id: "open-task-center",
    name: "更好的仓库：打开全局中枢（全局待办 + 三插件概览）",
    view: "vault-changelog-task-center",
  },
  // `:224`
  {
    id: "open-sync-refs",
    name: "更好的仓库：打开同步块管理（全库块引用 · 断链扫描）",
    view: "vault-changelog-sync-refs",
  },
  // 知识地图已降级为频道「主题总览 / 子主题」分析层，不再占独立导航与命令位。
  // `:234`
  {
    id: "open-channel-view",
    name: "更好的仓库：打开频道（选一个主题一条条刷）",
    view: "vault-changelog-channel",
  },
  // `:249`：不是纯跳转 —— 开完要切到「手动基准」页签（旧实现 setTimeout 60ms）
  {
    id: "open-cross-doc",
    name: "更好的仓库：跨文档重复 · 手动基准（在「治理中心 › 重复片段」里管理）",
    view: "workbench-outline-governance",
    tab: "dup:fragments",
    after: "doc-dup-baselines",
  },
  // `:262`
  {
    id: "open-outline-by-date",
    name: "更好的仓库：打开时间跨文档大纲（右侧栏 · 按日期聚合的跨文件大纲）",
    view: "vault-changelog-outline-by-date",
  },
  // `:293`：卡片工作台有两种落点，这一条是左侧栏形态
  {
    id: "open-card-workspace",
    name: "更好的仓库：打开卡片工作台（左侧栏）",
    view: "vault-changelog-card-workspace",
    side: "left",
  },
  // `:298`：同一视图的主区形态
  {
    id: "open-card-workspace-main",
    name: "更好的仓库：打开卡片工作台（主区大面板）",
    view: "vault-changelog-card-workspace",
    side: "main",
  },
  // `:364`
  {
    id: "open-advanced-search",
    name: "更好的仓库：打开高级搜索（正文 / 同段 / 同行 + 复制）",
    // 融合 6（2026-12-17）：仓库搜索与高亮灯塔合成高级搜索中心（默认落仓库搜索页签）
    view: "workbench-changelog-advanced-search",
  },
  // `:390`：开完若「编辑器内高亮」是关的，要说清为什么正文里没颜色
  {
    id: "open-doc-dup",
    name: "更好的仓库：重复片段（治理中心 › 重复片段，可去重与引用化）",
    view: "workbench-outline-governance",
    tab: "dup:fragments",
    after: "doc-dup-highlight-hint",
  },
];

/** 注册侧依赖：模块拿不到 app，所以"打开视图"和"读设置"都由装配层给 */
export interface ChangelogCommandDeps {
  openView(view: string, opts?: { side?: ViewSide; tab?: string }): Promise<void>;
  /** 「重复片段」的二级页签切换（视图方法探测：有 openBaselines 才切） */
  openDocDupBaselines?(): void;
  /** 编辑器内高亮是否开着（读 01 的 `settings.docDupHighlight`） */
  isDocDupHighlightOn?(): boolean;
  notice(message: string): void;
}

/**
 * `Plugin.addCommand` 的最小签名（模块不 import obsidian 的 Plugin）。
 * `editorCallback` 与 `callback` 二选一：前者由 Obsidian 在触发时把 editor 传进来，
 * 也是"没有活动编辑器就不出现在面板里"的唯一办法（旧插件的编辑器命令都靠这个）。
 */
export type RegisterCommandFn = (command: {
  id: string;
  name: string;
  callback?: () => unknown;
  editorCallback?: (editor: unknown) => void;
}) => void;

/**
 * 注册全部视图打开类命令。
 *
 * @returns 实际注册条数（单测/冒烟据此对账；少于表长说明表里有条目被跳过）
 */
export function registerChangelogViewCommands(
  register: RegisterCommandFn,
  deps: ChangelogCommandDeps,
): number {
  let count = 0;
  for (const spec of CHANGELOG_VIEW_COMMANDS) {
    register({
      id: spec.id,
      name: spec.name,
      callback: () => runViewCommand(spec, deps),
    });
    count += 1;
  }
  return count;
}

/** 单条命令的执行：打开 → （可选）后置动作。与 legacy 的 promise 链同序 */
export function runViewCommand(spec: ChangelogViewCommandSpec, deps: ChangelogCommandDeps): void {
  void deps
    .openView(
      spec.view,
      spec.side || spec.tab ? { ...(spec.side ? { side: spec.side } : {}), ...(spec.tab ? { tab: spec.tab } : {}) } : undefined,
    )
    .then(() => {
      if (spec.after === "doc-dup-baselines") {
        // legacy 用 `setTimeout(…, 60)` 等 leaf 建好再取视图实例；这里 openView 已 await 到
        // `setViewState` 完成，但仍留一帧 —— 页签切换发生在视图 onOpen 里，早一帧会取不到方法。
        // 用全局 `setTimeout` 而非 `window.setTimeout`：一种是浏览器/桌面都有，另一种在纯 node
        // （单测）里没有 `window`，会静默落进下面的 catch，把"切页签"整个吃掉。
        setTimeout(() => deps.openDocDupBaselines?.(), 60);
        return;
      }
      if (spec.after === "doc-dup-highlight-hint" && deps.isDocDupHighlightOn?.() === false) {
        deps.notice(
          "「重复片段」已开在右侧栏。编辑器内的底色高亮默认关闭 —— 点视图右上「高亮：关」或执行命令「开 / 关 编辑器内重复片段高亮」即可开启。",
        );
      }
    })
    .catch(() => {
      /* 与 legacy 一致：打开失败不弹错（视图未注册时 openView 自己会记日志） */
    });
}
