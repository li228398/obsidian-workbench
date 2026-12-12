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
 * 搬迁件用到的默认值。**只放被 `??` 兜底的那几个字段**（值逐字抄自旧 settings.ts:1259）。
 * 缺字段是故意的：谁要新字段，编译器会当场报错，而不是悄悄拿到一个错的默认值。
 */
export const DEFAULT_SETTINGS: {
  incompleteNotes: IncompleteNotesSettings;
} = {
  incompleteNotes: {
    targetWords: 20000,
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
