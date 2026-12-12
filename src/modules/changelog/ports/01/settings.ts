// 01 的设置替身（M3-4 建，M3-8 从"纯类型 shim"升级为"手写真模块"）
//
// 规矩没变：真 settings.ts 是 **255KB** 的设置系统（含整套设置页、迁移、控件），绝不搬进来。
// 所以这里只有两样东西：
//   1. 搬迁件**真的引用到**的类型（有新的就加一条，不许写 `[key: string]: any` 顶上）；
//   2. 搬迁件**当值用**的那一小撮默认值（只能逐字抄旧 `DEFAULT_SETTINGS` 对应字段）。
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

/** 未完成笔记视图的配置（逐字段抄自旧 settings.ts:112） */
export interface IncompleteNotesSettings {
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
