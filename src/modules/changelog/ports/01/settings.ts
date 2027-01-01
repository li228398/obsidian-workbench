// 01 的设置替身（M3-4 建，M3-8 从"纯类型 shim"升级为"手写真模块"）
//
// 规矩没变：真 settings.ts 是 **255KB** 的设置系统（含整套设置页、迁移、控件），绝不搬进来。
// 所以这里只有三样东西：
//   1. 搬迁件**真的引用到**的类型（有新的就加一条，不许写 `[key: string]: any` 顶上）；
//   2. 搬迁件**当值用**的那一小撮默认值（只能逐字抄旧 `DEFAULT_SETTINGS` 对应字段）；
//   3. 搬迁件从 `../settings` 引用的**纯工具函数**（如 M3-18 的 `formatBytes`）——
//      它不 import 任何东西、不含设置逻辑，照抄旧实现，不在这里另起一套。
//
// 为什么 M3-8 必须动：`incomplete-notes-view.ts` / `capture-inbox-view.ts` 里写的是
// `this.plugin.settings.incompleteNotes ?? DEFAULT_SETTINGS.incompleteNotes` —— 这是**真值用法**，
// 纯类型 shim 编译不过（TS2305），运行期 import 也会落空。三种做法里：
//   · 把这几个视图改成从别处取默认值 → 要动搬迁件正文，破"逐字节一致"；
//   · 把 `DEFAULT_SETTINGS` 整个搬进来 → 等于搬 255KB 设置系统，破更大的规矩；
//   · 只抄被引用的那一个字段的字面量 → 现在这条。
// 所以本文件在 `ports.test.ts` 里从 `SHIMS` 移到 `HANDWRITTEN`：不再是"只许声明类型"，
// 但换来一条更硬的约束 —— **只许抄默认值，不许出现任何设置逻辑**，且超过 40KB 就报红。

/** 阅读计划（01 书架/任务中心都读它，字段顺序与旧 settings.ts 一致） */
export interface ReadingPlan {
  id: string;
  name: string;
  deadline: string;
  targetCount: number;
  createdAt: string;
  baselineRead: number;
  recordedRead: number;
  checkins: string[];
}

/**
 * 未完成笔记的**自定义分组**（不是 Obsidian 文件夹）：一组匹配规则，命中的笔记归入该组。
 * 逐字段抄自旧 settings.ts:70。
 */
export interface NoteGroup {
  id: string;
  name: string;
  /** 组头强调色（CSS 颜色串；缺省走主题强调色） */
  color?: string;
  /** 标签规则（不含 #）。**支持含子标签**：#a/b 也算命中 #a（与标签树口径一致） */
  tags?: string[];
  /** 文件夹规则（相对 vault 根，含其子路径） */
  folders?: string[];
  /** 关键词规则（文件名或路径包含） */
  keywords?: string[];
  /** 排序（升序）。匹配也按此顺序取首个命中 —— 一篇只归一组，保证总数守恒 */
  order: number;
}

/** 未完成笔记视图的配置（逐字段抄自旧 settings.ts:112） */export interface IncompleteNotesSettings {
  /** 单篇目标字数（默认 20000），低于此值的笔记视为「未完成」 */
  targetWords: number;
  /** 仅监测的文件夹（白名单，相对 vault 根）；非空时范围外笔记不进入统计、列表与文件树徽标，也不计入已排除 */
  includeFolders: string[];
  /** 排除的文件夹（相对 vault 根），其下笔记不计入达标考核 */
  excludeFolders: string[];
  /** 排除的标签（不含 #） */
  excludeTags: string[];
  /** 本地手动忽略的笔记路径 */
  ignoredPaths: string[];
  /** @deprecated 2026-11-01 起并入 headerCollapsed，读取时仍作兜底 */
  cardsCollapsed?: boolean;
  /** 头部卡是否收起 */
  headerCollapsed?: boolean;
}

/**
 * 高级搜索（M3-13 加）。这四个是 `ai-search-view.ts` 从 `../settings` 里**真值 + 类型**一起拿的：
 *   `import { HISTORY_MAX, type CopyFormat, type CopyScope, type SavedSearch } from "../settings"`。
 * 值只有一个常量（`HISTORY_MAX = 12`，抄旧 settings.ts:872），类型只声明形状、不抄逻辑。
 * 三个被引用的子类型用 `import type` 从各自的真实归属文件取（编译期擦掉，不进包、不违规）。
 */
import type { MatchMode } from "./core/search-scan";
import type { ExprLevel } from "./core/search-expr";
import type { FilterChip } from "./core/search-filter";
import type { ClassifyRule } from "./core/auto-classify";
import type { NumberingConfig } from "./core/auto-number";

/** 搜索历史最多留几条（旧 settings.ts:872） */
export const HISTORY_MAX = 12;

/** 「复制全部」的格式：wiki 链接 / 纯路径 / markdown 链接 */
export type CopyFormat = "wiki" | "path" | "md";

/** 「复制全部」的范围：all = 全部命中；visible = 当前已显示 */
export type CopyScope = "all" | "visible";

/** 收藏的搜索式（逐字段抄旧 settings.ts:902） */
export interface SavedSearch {
  id: string;
  name: string;
  query: string;
  mode: MatchMode;
  chips: FilterChip[];
  /** 布尔分组：任一包含（OR）关键词 */
  any?: string[];
  /** 布尔分组：排除（NOT）关键词 */
  none?: string[];
  /** 布尔构建器的表达式树（新格式；旧数据无此字段时由 any/none 还原） */
  expr?: ExprLevel;
  /** 全段匹配：要求每个窗口都满足条件，而非"存在某个窗口满足" */
  fullScope?: boolean;
}

/** 收藏的单条结果（旧 settings.ts:917） */
export interface FavoriteNote {
  path: string;
  addedAt: string;
}

/** 一条搜索历史（旧 settings.ts:874） */
export interface SearchHistoryItem {
  text: string;
  /** 置顶：始终排在前面，不被新搜索挤下去 */
  pinned?: boolean;
}

/** 一条待查片段（旧主类 `addSavedPhrase` 写入的结构） */
export interface SavedPhrase {
  id: string;
  text: string;
  createdAt: string;
  sourcePath?: string;
  note?: string;
}

/**
 * 卡片工作台左侧导航的分区表（M3-16）。**真值**、视图直接 `map` 它渲染，
 * 逐字抄自旧 `settings.ts:1075`（含 2026-11-05 补的那条「文件列表」——
 * 它原先不在表里，导致设置页关不掉、折叠全部也折不掉）。
 */
export const CW_NAV_SECTIONS: Array<{ id: string; label: string }> = [
  { id: "reading", label: "在读" },
  { id: "folder", label: "文件夹" },
  { id: "tag", label: "标签" },
  { id: "property", label: "属性" },
  { id: "plugin-links", label: "三插件联动" },
  { id: "task", label: "有未完成任务" },
  { id: "recent", label: "最近编辑" },
  { id: "usage", label: "工作轨迹" },
  { id: "fav", label: "收藏" },
  { id: "box", label: "卡片盒" },
  { id: "links", label: "双链" },
  { id: "files", label: "文件列表" },
];

/**
 * 卡片盒（保存的筛选视角）。旧 `settings.ts:1096` 原注释：
 * "用宽松字符串类型，避免 settings 反向依赖 card-source（保持依赖单向）"——这里照抄。
 */
export interface CardBoxSettings {
  id: string;
  name: string;
  source: { kind: string; value?: string; includeSubs?: boolean };
  sortField: string;
  sortDir: string;
  groupDim: string;
  /** 手动加入（即使不在范围内也显示） */
  added: string[];
  /** 手动移出（即使范围内也不显示） */
  removed: string[];
}

/**
 * 后端策略（旧 `settings.ts:2`，逐字一致）。
 *
 * M3-77 补：`backends/detect.ts` 的 `resolveBackendType(strategy, gitAvailable, isDesktop)`
 * 吃这个类型。`auto` = 有 git 用 git，否则快照；`git` / `snapshot` = 强制。
 */
export type BackendStrategy = "auto" | "git" | "snapshot";

/**
 * 快照后端读到的那部分设置（M3-77）。
 *
 * **不是**旧 `VaultChangelogSettings` 的全量：旧接口 925 行里绝大多数是设置页 UI 的字段，
 * 合一里没有设置页（还没搬），抄全量等于为了编译通过造一堆没人写的键。
 * 这里只声明 `backends/*.ts` 真的读到的 16 个键，字段名与类型逐字照抄旧 `settings.ts:184` 起的
 * `VaultChangelogSettings`。**后端要新键时，编译器会当场报错**，而不是读到 undefined 后
 * 在某处静默走降级分支（这类"不报错只是不干活"最难查）。
 */
export interface VaultChangelogSettings {
  /** 自动回收冗余基线快照（旧默认 true） */
  autoPruneBaselines: boolean;
  /** 首次建基线的方式：扫描全库 / 跳过 */
  baselineMode: "scan" | "skip";
  /** 快照 gzip 压缩（旧默认 true；关掉体积翻几倍） */
  compressSnapshots: boolean;
  /** 单日快照条数软上限 */
  dailySoftCap: number;
  /** 这些标签的笔记不纳入快照 */
  excludedTags: string[];
  /** 导出批次写进正文的字段名 */
  exportBatchFieldName: string;
  /** 不纳入快照的文件夹 */
  ignoreFolders: string[];
  /** 单文件保留快照上限 */
  maxSnapshots: number;
  /** 月度基线保留月数 */
  monthlyFloorMonths: number;
  /** 剪枝：改动行数超过它就保留（不剪） */
  pruneSignificantLines: number;
  /** 智能剪枝（改动大就留、改一行就并） */
  pruneSmart: boolean;
  /** 最近 N 天全留 */
  recentKeepDays: number;
  /** 快照目录体积上限（MB） */
  snapshotStorageCapMB: number;
  /** 给新建文件打时间戳标记 */
  stampNewFileMarker: boolean;
  /** 快照存储目录（合一路径：插件目录 `cache/changelog/`） */
  storageDir: string;
  /** 纳入跟踪的扩展名（旧默认 ["md"]；`schedule()` 里没有 `?.`，缺了会 TypeError） */
  trackExtensions: string[];
  /**
   * 大纲自动收录开关（legacy `settings.ts:285`，M3-80 补）。
   *
   * `ui/format-normalize-modal.ts` 写 `this.plugin.settings.outlineCaptureEnabled`，
   * 而 `core/normalize-transaction.ts` 的 `withCaptureFrozen(settings, …)` 要求入参带这个键 ——
   * 新仓此前没有该字段，类型上两个对象"没有共同属性"（TS2559）。
   * 旧默认值 `true`（`settings.ts:1157`）；合一里自动收录运行时未接，这里只作为类型与默认值口径。
   */
  outlineCaptureEnabled: boolean;
}

/**
 * 搬迁件用到的默认值。**只放被 `??` 兜底的那几个字段**（值逐字抄自旧 settings.ts:1259）。
 * 缺字段是故意的：谁要新字段，编译器会当场报错，而不是悄悄拿到一个错的默认值。
 */
export const DEFAULT_SETTINGS: {
  incompleteNotes: IncompleteNotesSettings;
} = {
  incompleteNotes: {
    targetWords: 20000,
    includeFolders: [],
    excludeFolders: [],
    excludeTags: [],
    ignoredPaths: [],
    cardsCollapsed: false,
    headerCollapsed: false,
  },
};

/**
 * 增量导出·暂存区视图配置（M3-17B 加，逐字段抄旧 `settings.ts` 的 `StagingSettings`）。
 *
 * 写成可选是**照原样**：旧 settings 里这两个字段本来就带 `?`，视图里也都是 `?.` 取值。
 * 但类型不能省 —— 省掉就落到索引签名的 `any` 上，`dates.forEach((d, i) => …)` 两个参数
 * 各掉一个 TS7006（本批实测 3 处）。
 */
export interface StagingSettings {
  /** 概览区六张统计卡是否收起（缺省 false = 展开） */
  summaryCollapsed?: boolean;
  /** 用户备注的重要日期列表 */
  importantDates?: ImportantDate[];
}

/**
 * 重要日期（M3-17B 加）：暂存区导出筛选与「重要日期」弹窗共用。
 * 逐字段抄自旧 `settings.ts:137`，**只声明形状、不抄任何筛选逻辑**。
 */
export interface ImportantDate {
  /** 稳定 id（用于颜色分配与去重） */
  id: string;
  /** 备注名（如「项目X启动」），可空 */
  label: string;
  /** 起：YYYY-MM-DD（含当天） */
  start: string;
  /** 止：YYYY-MM-DD；缺省 = 该日期起之后全部命中 */
  end?: string;
}

/**
 * 自动整理配置（M3-17B 加）：`ui/capture-rules-modal.ts` 从 `../settings` 取它。
 * 逐字段抄自旧 `settings.ts:58`；两个子类型分别来自 auto-classify / auto-number（已搬的真文件），
 * 所以用 `import type` 指过去，不在本文件重抄第二份。
 */
export interface AutoOrganizeSettings {
  /** 分类规则（数组顺序即优先级，先命中先移动） */
  rules: ClassifyRule[];
  numbering: NumberingConfig;
  /** 单次最多改动多少个条目（安全上限） */
  maxMoves: number;
}

/**
 * 字节数转可读串（M3-18 加）：仪表盘 `changelog-dashboard-view.ts` 写 `import { formatBytes } from "../settings"`，
 * 而旧 `formatBytes` 恰好定义在旧 `settings.ts:6027`（不是 utils）。逐字抄旧实现。
 * 纯函数、无依赖，符合手写件"不 import 运行期模块"的约束。
 */
export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const kb = n / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(2)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}

// ---------------------------------------------------------------------------
// M3-54 追加：智能自动补全 + 排版整理 两组设置（照旧 settings.ts:664-858 / 922-1056 抄）
//
// 为什么它们必须在这里：`ui/completion-suggest.ts` 与 `commands/linter.ts` 都写
// `import … from "../settings"`，缺任何一项当场 TS2305；而 `normalize*` 是**运行期真用**的
// （旧 data.json 没有该字段时按默认补齐，缺了就是 undefined 一路传下去）。
// 仍然是老规矩：只抄**默认值 + 纯归一化函数**，不抄设置页/迁移/控件。
// ---------------------------------------------------------------------------

/** 智能自动补全的「范围」：勾选即启用，未勾选的 provider 不注册、不建索引。 */
export type CompletionScopeId =
  | "currentFile"
  | "vault"
  | "dictionary"
  | "semantic"
  | "frontmatterKey"
  | "frontmatterValue"
  | "tag"
  | "searchTerm"
  | "blockRef";

/** 范围清单（设置页据此渲染多选；ready=false 表示 provider 尚未落地；icon 用于候选左侧图标）。 */
export const COMPLETION_SCOPES: {
  id: CompletionScopeId;
  label: string;
  desc: string;
  /** 候选左侧图标（Lucide 名，与 Obsidian 内置图标同源） */
  icon: string;
  ready: boolean;
}[] = [
  {
    id: "currentFile",
    label: "当前文档",
    desc: "正在编辑的这篇里的词与小节标题",
    icon: "file-text",
    ready: true,
  },
  {
    id: "vault",
    label: "全库",
    desc: "全库笔记的词（含文件名与标题）；首次会后台建一次索引，之后按改动增量更新",
    icon: "library",
    ready: true,
  },
  {
    id: "dictionary",
    label: "自定义词典",
    desc: "你指定的词典文件（可含 显示=>插入、别名、$END$ 光标位）；内置词典开箱可用",
    icon: "book-open",
    ready: true,
  },
  {
    id: "semantic",
    label: "语义实体（插件数据）",
    desc: "最近改动 / 在读 / 收藏 / 待查片段 / 重要日期 —— Various Complements 给不出",
    icon: "sparkles",
    ready: true,
  },
  {
    id: "frontmatterKey",
    label: "frontmatter 键",
    desc: "全库出现过的键名（不只当前文件）",
    icon: "braces",
    ready: true,
  },
  {
    id: "frontmatterValue",
    label: "frontmatter 值",
    desc: "该键在全库的高频取值",
    icon: "type",
    ready: true,
  },
  { id: "tag", label: "标签", desc: "全库标签（含子标签）", icon: "hash", ready: true },
  {
    id: "searchTerm",
    label: "搜索词",
    desc: "搜索历史与保存的检索式（仅搜索框内）—— 需接管 Obsidian 搜索框，暂不落地",
    icon: "search",
    ready: false,
  },
  {
    id: "blockRef",
    label: "行内块引用",
    desc: "打 @ 搜全库块并插入 [[文件#^锚点]]，正文里直接铺开引用内容（不撑成块级嵌入）",
    icon: "link",
    ready: true,
  },
];

/** 范围 → 图标（候选列表左侧那枚，用来一眼区分来源）。 */
export const COMPLETION_SCOPE_ICONS: Record<CompletionScopeId, string> = Object.fromEntries(
  COMPLETION_SCOPES.map((s) => [s.id, s.icon]),
) as Record<CompletionScopeId, string>;

export interface CompletionSettings {
  /** 总开关 */
  enabled: boolean;
  /** 启用的范围 */
  scopes: CompletionScopeId[];
  autoTrigger: boolean;
  delayMs: number;
  /** 最少几个字才触发（中文默认 2） */
  minChars: number;
  /** 输入法组字期间不弹（中文刚需） */
  suppressDuringIme: boolean;
  suppressInCodeBlock: boolean;
  suppressInMath: boolean;
  /** 行首命中这些前缀则不弹（| 分隔） */
  suppressLinePrefixes: string;
  /** 整行命中这些正则则不弹（每行一条） */
  suppressLinePatterns: string;
  maxSuggestions: number;
  fuzzy: boolean;
  minScore: number;
  /** 各范围权重 0~1（用于排序第 5 维） */
  scopeWeights: Record<CompletionScopeId, number>;
  /** 排序六维权重（文本匹配 / 语义 / 历史 / 新鲜度 / 范围 / 先验） */
  rankWeights: { match: number; semantic: number; history: number; freshness: number; scope: number; prior: number };
  /** 文本匹配三项子权重（前缀命中 / bigram 覆盖 / 位置靠前） */
  matchWeights: { prefix: number; coverage: number; position: number };
  /** 语义补全的显式触发前缀（默认 /）；留空表示不用前缀触发 */
  semanticPrefix: string;
  /** 语义实体是否也参与普通输入的自动补全（默认否 —— 避免无差别打扰） */
  semanticAutoTrigger: boolean;
  /** 词典文件路径（每行一条，相对 vault 根） */
  dictionaryPaths: string;
  /** 内置词典（callout 片段 / frontmatter 模板…），保证开箱就有用 */
  builtinDictionary: boolean;
  /** 词典列分隔符（默认 |） */
  dictionaryColDelim: string;
  /** 显示文本 → 插入文本 的分隔符（默认 =>） */
  dictionaryInsertDelim: string;
  /** 插入后光标落点的占位符（默认 $END$） */
  dictionaryCaretSymbol: string;
  /** 块引用的显式触发前缀（默认 @）；留空表示不用前缀触发 */
  blockRefPrefix: string;
  /** 是否把 ![[文件#^锚点]] 在编辑器里渲染成引用正文（关掉则保持原生链接样式） */
  blockRefRender: boolean;
  /** 检测到 Various Complements 时自动让位（通用词范围不抢它的触发） */
  yieldToVariousComplements: boolean;
  forceOverride: boolean;
  disableOnMobile: boolean;
}

export const DEFAULT_COMPLETION: CompletionSettings = {
  enabled: true,
  // 已落地：当前文档 + 全库 + 词典 + 语义 + frontmatter 键值 + 标签 + 块引用
  scopes: [
    "currentFile",
    "vault",
    "dictionary",
    "semantic",
    "frontmatterKey",
    "frontmatterValue",
    "tag",
    "blockRef",
  ],
  autoTrigger: true,
  delayMs: 120,
  minChars: 1,
  suppressDuringIme: true,
  suppressInCodeBlock: true,
  suppressInMath: true,
  // `#` 必须留着：否则在「## 小节标题」里打字也会被弹补全
  suppressLinePrefixes: ">|-|+|#",
  suppressLinePatterns: "^---$|^\\|",
  maxSuggestions: 8,
  fuzzy: true,
  minScore: 0.35,
  scopeWeights: {
    currentFile: 1,
    semantic: 0.85,
    frontmatterKey: 0.9,
    frontmatterValue: 0.9,
    searchTerm: 0.8,
    dictionary: 0.7,
    tag: 0.6,
    vault: 0.5,
    blockRef: 0.9,
  },
  rankWeights: { match: 0.4, semantic: 0.2, history: 0.2, freshness: 0.1, scope: 0.1, prior: 0.05 },
  matchWeights: { prefix: 0.5, coverage: 0.3, position: 0.2 },
  semanticPrefix: "/",
  semanticAutoTrigger: false,
  blockRefPrefix: "@",
  blockRefRender: true,
  dictionaryPaths: "",
  builtinDictionary: true,
  dictionaryColDelim: "|",
  dictionaryInsertDelim: "=>",
  dictionaryCaretSymbol: "$END$",
  yieldToVariousComplements: true,
  forceOverride: false,
  // 默认在手机端也启用（弹窗已限宽）；如不想要可在设置里打开「手机上禁用」。
  disableOnMobile: false,
};

/** 兼容：旧 data.json 没有 completion 字段时按默认补齐（不报错、不丢用户已配项）。 */
export function normalizeCompletion(raw: unknown): CompletionSettings {
  const r = (raw ?? {}) as Partial<CompletionSettings>;
  const scopes = Array.isArray(r.scopes) ? r.scopes : DEFAULT_COMPLETION.scopes;
  return {
    ...DEFAULT_COMPLETION,
    ...r,
    scopes: scopes.filter((s): s is CompletionScopeId =>
      COMPLETION_SCOPES.some((x) => x.id === s),
    ),
    scopeWeights: { ...DEFAULT_COMPLETION.scopeWeights, ...(r.scopeWeights ?? {}) },
    rankWeights: { ...DEFAULT_COMPLETION.rankWeights, ...(r.rankWeights ?? {}) },
    matchWeights: { ...DEFAULT_COMPLETION.matchWeights, ...(r.matchWeights ?? {}) },
  };
}

/** 修改时间属性的书写格式（`core/linter.ts` 的 `LintDateFormat`）。 */
export type LintDateFormatSetting = "minute" | "datetime" | "date" | "iso";

/** 「补充属性」一条：排版整理时自动补进 frontmatter 的自定义属性（可为空值）。 */
export interface LintExtraPropSetting {
  /** 属性名（frontmatter 顶层键）。 */
  key: string;
  /** 默认值；允许空串（写成 `键:`）。 */
  value: string;
  /** 已有该键时是否覆盖；false = 只补缺失（默认）。 */
  overwrite: boolean;
}

/**
 * 轻量排版整理（Linter）配置：空行规范化 + 写入修改时间属性，每条规则独立开关。
 * 与「笔记体检」的分工：体检修 PDF 复制带来的乱格式（空格 / 断行），
 * 这里修结构层面的排版（属性块与标题之间、标题与正文之间、连续空行、文末换行）。
 */
export interface LinterSettings {
  /** 总开关：关掉后不再自动整理（手动命令仍可跑）。默认关 —— 装上就改文件太危险。 */
  enabled: boolean;
  /**
   * 自动整理的触发时机：`"save"` 每次保存；`"exit"` 离开且这篇被编辑过时整篇整理。
   * 默认 `"exit"`：没改过的笔记不动，不打断打字手感。
   * ⚠️ 旧数据（没有 autoMode 字段）**一律落到 "exit"**，不再按 autoOnSave 反推。
   */
  autoMode: "save" | "exit";
  /** @deprecated 仅用于旧数据兼容，已被 autoMode 取代。 */
  autoOnSave: boolean;
  /** 把文件修改时间写进 frontmatter 属性。 */
  writeModified: boolean;
  /** 把文件创建时间写进 frontmatter 属性（仅缺时补，不覆盖既有值）。 */
  writeCreated: boolean;
  /** 修改时间写入的属性名（默认 `modified`；与官方 Linter 同时装时建议错开）。 */
  propName: string;
  /** 创建时间写入的属性名（默认 `created`）。 */
  createdPropName: string;
  /** 时间书写格式，默认 `minute` = `YYYY-MM-DD HH:mm`。 */
  dateFormat: LintDateFormatSetting;
  /** 属性块（`---`）与正文 / 标题之间补一个空行。 */
  blankAfterFrontmatter: boolean;
  /** 正文结尾与下一个标题之间补一个空行。 */
  blankBeforeHeading: boolean;
  /** 标题与正文之间补一个空行。 */
  blankAfterHeading: boolean;
  /** 连续空行压成一个（跳过代码围栏）。 */
  collapseBlankLines: boolean;
  /** 文末恰好一个换行（缺了补、多了删）。 */
  trailingNewline: boolean;
  /** 删除行尾多余空格（保留 Markdown「行尾两空格 = 硬换行」的写法）。 */
  trimTrailingSpaces: boolean;
  /** 行内连续多个半角空格压成一个（保留行首缩进与行尾空白）。 */
  collapseSpaces: boolean;
  /** 额外补充的自定义属性（如 阅读状态；可空值）。默认空。 */
  extraProps: LintExtraPropSetting[];
  /** 忽略的文件夹（含子路径），点选添加。 */
  ignoreFolders: string[];
  /** 同时继承全局「忽略的文件夹」（追踪与后端分区里的那份）。 */
  inheritGlobalIgnore: boolean;
}

export const DEFAULT_LINT_SETTINGS: LinterSettings = {
  enabled: false,
  autoMode: "exit",
  autoOnSave: true,
  writeModified: true,
  writeCreated: true,
  propName: "修改",
  createdPropName: "创建",
  dateFormat: "minute",
  blankAfterFrontmatter: true,
  blankBeforeHeading: true,
  blankAfterHeading: true,
  collapseBlankLines: true,
  trailingNewline: true,
  trimTrailingSpaces: true,
  collapseSpaces: true,
  extraProps: [],
  ignoreFolders: [],
  inheritGlobalIgnore: true,
};

/** 排版整理设置兜底：旧数据 / 半截数据逐字段补默认，保证每条规则都读得到布尔值。 */
export function normalizeLinterSettings(raw: unknown): LinterSettings {
  const s = (raw && typeof raw === "object" ? raw : {}) as Partial<LinterSettings>;
  const bool = (v: unknown, d: boolean): boolean => (typeof v === "boolean" ? v : d);
  const name = String(s.propName ?? DEFAULT_LINT_SETTINGS.propName).trim();
  const folders = Array.isArray(s.ignoreFolders)
    ? s.ignoreFolders.map((f) => String(f ?? "").trim()).filter(Boolean)
    : [];
  const fmt = s.dateFormat;
  // 旧数据没有 autoMode：一律按新默认 "exit"（「退出笔记时整理」），
  // 绝不把用户显式关掉的「保存后整理」又打开（旧逻辑反推 autoOnSave=false → "save" 的 bug）。
  const autoMode: "save" | "exit" =
    s.autoMode === "save" || s.autoMode === "exit" ? s.autoMode : DEFAULT_LINT_SETTINGS.autoMode;
  return {
    enabled: bool(s.enabled, DEFAULT_LINT_SETTINGS.enabled),
    autoMode,
    autoOnSave: bool(s.autoOnSave, DEFAULT_LINT_SETTINGS.autoOnSave),
    writeModified: bool(s.writeModified, DEFAULT_LINT_SETTINGS.writeModified),
    writeCreated: bool(s.writeCreated, DEFAULT_LINT_SETTINGS.writeCreated),
    propName: name || DEFAULT_LINT_SETTINGS.propName,
    createdPropName:
      String(s.createdPropName ?? DEFAULT_LINT_SETTINGS.createdPropName).trim() ||
      DEFAULT_LINT_SETTINGS.createdPropName,
    dateFormat:
      fmt === "minute" || fmt === "datetime" || fmt === "date" || fmt === "iso"
        ? fmt
        : DEFAULT_LINT_SETTINGS.dateFormat,
    blankAfterFrontmatter: bool(s.blankAfterFrontmatter, DEFAULT_LINT_SETTINGS.blankAfterFrontmatter),
    blankBeforeHeading: bool(s.blankBeforeHeading, DEFAULT_LINT_SETTINGS.blankBeforeHeading),
    blankAfterHeading: bool(s.blankAfterHeading, DEFAULT_LINT_SETTINGS.blankAfterHeading),
    collapseBlankLines: bool(s.collapseBlankLines, DEFAULT_LINT_SETTINGS.collapseBlankLines),
    trailingNewline: bool(s.trailingNewline, DEFAULT_LINT_SETTINGS.trailingNewline),
    trimTrailingSpaces: bool(s.trimTrailingSpaces, DEFAULT_LINT_SETTINGS.trimTrailingSpaces),
    collapseSpaces: bool(s.collapseSpaces, DEFAULT_LINT_SETTINGS.collapseSpaces),
    extraProps: Array.isArray(s.extraProps)
      ? s.extraProps
          .map((p) => ({
            key: String(p?.key ?? "").trim(),
            value: String(p?.value ?? ""),
            overwrite: p?.overwrite === true,
          }))
          .filter((p) => p.key.length > 0)
      : [],
    ignoreFolders: folders,
    inheritGlobalIgnore: bool(s.inheritGlobalIgnore, DEFAULT_LINT_SETTINGS.inheritGlobalIgnore),
  };
}

/**
 * 正文划线样式（M3-55 加，字段与默认值逐字抄旧 `settings.ts:431-435 / 1213-1215`）。
 *
 * 三键决定「阅读 / 实时预览里的 `<u>`」和「文档标记」视图正文怎么画：
 *   · `underlineStyle`     line 下划线 / dashed 虚线 / marker 荧光底；
 *   · `underlineFontSize`  视图正文三档字号（12 / 13 / 15px）；
 *   · `underlineClampRows` 视图正文默认展开几行（2 / 3 / 5）。
 *
 * 生效方式不是直接改样式，而是 `applyUnderlineStyle()` 把档位打到 `body`
 * （`vc-ul-style-*` / `vc-ul-rows-*` 类 + `--vc-ul-font` 变量），CSS 据此切档 ——
 * 与 legacy `main.ts:2601` 同一条通路，别在视图里另写一份。
 */
export const UNDERLINE_STYLES = ["line", "dashed", "marker"] as const;
export type UnderlineStyle = (typeof UNDERLINE_STYLES)[number];
export const UNDERLINE_FONT_SIZES = ["small", "normal", "large"] as const;
export type UnderlineFontSize = (typeof UNDERLINE_FONT_SIZES)[number];
export const UNDERLINE_CLAMP_ROWS = [2, 3, 5] as const;
export type UnderlineClampRows = (typeof UNDERLINE_CLAMP_ROWS)[number];

export interface UnderlineSettings {
  underlineStyle?: UnderlineStyle;
  underlineFontSize?: UnderlineFontSize;
  underlineClampRows?: number;
}

/** 旧默认：line / normal / 2（`settings.ts:1213-1215`） */
export const DEFAULT_UNDERLINE: Required<UnderlineSettings> = {
  underlineStyle: "line",
  underlineFontSize: "normal",
  underlineClampRows: 2,
};

/**
 * 归一化：旧 data.json 里这三键可能是缺的、也可能是飘的字符串
 * （`underlineClampRows` 旧设置页只写 3/5，其余一律 2，见 `settings.ts:4240`）。
 * 返回的是**已收窄**的三档字面量，调用方不必再断言。
 */
export function normalizeUnderlineSettings(raw: unknown): {
  underlineStyle: UnderlineStyle;
  underlineFontSize: UnderlineFontSize;
  underlineClampRows: UnderlineClampRows;
} {
  const s = (raw && typeof raw === "object" ? raw : {}) as UnderlineSettings;
  const rows = Number(s.underlineClampRows);
  return {
    underlineStyle: (UNDERLINE_STYLES as readonly string[]).includes(String(s.underlineStyle))
      ? (s.underlineStyle as UnderlineStyle)
      : DEFAULT_UNDERLINE.underlineStyle,
    underlineFontSize: (UNDERLINE_FONT_SIZES as readonly string[]).includes(String(s.underlineFontSize))
      ? (s.underlineFontSize as UnderlineFontSize)
      : DEFAULT_UNDERLINE.underlineFontSize,
    underlineClampRows: rows === 3 ? 3 : rows === 5 ? 5 : 2,
  };
}

/**
 * 编辑器右侧「变更总览条」的设置面（M3-85 加，旧 `settings.ts:364-399 / 1185-1198`）。
 *
 * 九个键都是**平铺在主 settings 上**的老写法，`ChangeRulerManager` 直接读
 * `plugin.settings.changeRulerXxx`（见 `change-ruler.ts:1640-1709`），
 * 不要在这里改成嵌套对象 —— 搬迁件是逐字节一致的，改了就读不到。
 *
 * 类型名字必须显式写出：`host.settings` 带索引签名，不写清会被吞成 `unknown`，
 * 读 `.changeRulerSide` 之类会报 TS18046（M3-81/M3-83 已踩两次）。
 */
export interface ChangeRulerSettingsFields {
  editorChangeRuler?: boolean;
  changeRulerSide?: "left" | "right";
  changeRulerPrecise?: boolean;
  changeRulerMergeGap?: 0 | 1 | 2;
  changeRulerHideNativeScrollbar?: boolean;
  changeRulerMinimap?: boolean;
  changeRulerMinimapWidth?: number;
  changeRulerNavBar?: "off" | "auto" | "always";
  /** 基线档（`core/stable-baseline.ts` 读；缺省 lastStable） */
  changeRulerBaseline?: "lastStable" | "prevStable" | "monthFirst";
  /** 搜索命中蓝点开关（`change-ruler.ts:1755` 用 `!== false`，所以缺省语义是开） */
  changeRulerMarkSearch?: boolean;
  /** 章节色带开关（缺省语义开，用户显式关才隐藏） */
  changeRulerSections?: boolean;
  /** 待办 / TODO 标记开关（缺省关） */
  changeRulerMarkTodo?: boolean;
  /** 数据而非配置：`{ "笔记路径": [{line,text}] }`，由总览条自己写并 saveSettings */
  changeRulerBookmarks?: Record<string, { line: number; text: string }[]>;
  /** 旧迁移标记：把「右边」迁到「左边」只做一次，迁过就不再覆盖用户选择 */
  changeRulerSideMigrated?: boolean;
}

/** 旧默认（`settings.ts:1185-1198`）：总览条关、条在左、精确关、合并间距 1、小地图关 64px、导航条 auto */
export const DEFAULT_CHANGE_RULER: Required<Omit<ChangeRulerSettingsFields, "changeRulerSideMigrated">> = {
  editorChangeRuler: false,
  changeRulerSide: "left",
  changeRulerPrecise: false,
  changeRulerMergeGap: 1,
  changeRulerHideNativeScrollbar: false,
  changeRulerMinimap: false,
  changeRulerMinimapWidth: 64,
  changeRulerNavBar: "auto",
  changeRulerBaseline: "lastStable",
  changeRulerMarkSearch: true,
  changeRulerSections: true,
  changeRulerMarkTodo: false,
  changeRulerBookmarks: {},
};

/**
 * 块操作（Notion 式块手柄）的设置面（M3-86 加，旧 `settings.ts:625-661 / 1309-1319`）。
 *
 * 同样是**平铺在主 settings 上**：`ui/block-actions.ts` 直接读
 * `plugin.settings.blockOpsEnabled`（`!== true` 才算关）、`blockOpsConfirmDelete`
 * （`!== false` 才算开）、`blockOpsSelectLimit`；`ui/block-handle.ts` 不读 settings，
 * 七项全由装配处通过回调传给它（见 `main.ts:595-628`）。
 *
 * 旧默认里 **总开关是 false**（"v1 默认关"），别好心改成 true —— 装上就先铺一屏手柄太吵。
 */
export interface BlockOpsSettingsFields {
  blockOpsEnabled?: boolean;
  blockOpsConfirmDelete?: boolean;
  blockOpsDesktopStyle?: "row" | "gutter";
  blockOpsMobileHandles?: "all" | "current" | "off";
  blockOpsHandleTrigger?: "release" | "press";
  blockOpsHandleTap?: "open" | "cursor";
  blockOpsMobileBand?: boolean;
  blockOpsSelectLimit?: number;
  blockOpsGuideSeen?: boolean;
  blockOpsFocusTint?: boolean;
  blockOpsFocusBar?: boolean;
  blockOpsFocusStyle?: "both" | "bar" | "off";
}

/** 旧默认（`settings.ts:1309-1319`）。本批只消费前八项；focus 三键留给「块聚焦」那一批。 */
export const DEFAULT_BLOCK_OPS: Required<
  Omit<
    BlockOpsSettingsFields,
    "blockOpsFocusTint" | "blockOpsFocusBar" | "blockOpsFocusStyle" | "blockOpsMobileBand"
  >
> = {
  blockOpsEnabled: false,
  blockOpsConfirmDelete: true,
  blockOpsDesktopStyle: "row",
  blockOpsMobileHandles: "all",
  blockOpsHandleTrigger: "release",
  blockOpsHandleTap: "open",
  blockOpsSelectLimit: 200,
  blockOpsGuideSeen: false,
};
