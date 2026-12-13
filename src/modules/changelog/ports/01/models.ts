// 手写**类型** shim（M3-4）：01 的 ui/change-trend.ts 与 ui/hub-overview.ts 写
// `import type { FileChange } from "../models"`。
//
// 为什么不是把旧 `src/models.ts`（8.2KB / 210 行）整份搬过来：
//   · 它不是「纯类型文件」—— 里面还引用了 `./utils/period`、`./backends/snapshot-index`、
//     `./core/doc-neighborhood-build` 的类型，整份搬会把三个尚未搬迁的子系统拖进闭包并炸 TS2307；
//   · 而当前搬迁件从它这里只要 `FileChange`。
// 所以按「只声明被引用到的类型」的老口径（同 ./main.ts、./settings.ts）抄真实字段，一个字段都不改。
// 将来某视图再要 ChangeStatus / FileChangeGroup 之类，往这里加，别整份搬。

/** 变动种类（与旧 models.ts 一致） */
export type ChangeStatus = "added" | "modified" | "deleted" | "renamed";

/** 后端种类（旧 models.ts） */
export type BackendType = "git" | "snapshot";

/** 一天的汇总（旧 models.ts 的 DayEntry，热力图/按日日志用） */
export interface DayEntry {
  date: string; // YYYY-MM-DD
  totalChanges: number; // added + modified + deleted + renamed（含未提交 WORKING）
  added: number;
  modified: number;
  deleted: number;
  renamed: number;
}

/** 一条文件变动（与旧 models.ts 的 FileChange 逐字段一致，注释语义原样保留） */export interface FileChange {
  path: string; // 相对 vault 根
  status: ChangeStatus;
  addedLines: number;
  removedLines: number;
  /** 该次变动的相对字数净变化：新增=+全文数；删除=-全文数；修改=本版字数-上版字数。 */
  netWords?: number;
  /** 该次变动时文件的当前总字数（最新版本字数），供浏览器按文件夹聚合，避免逐文件取历史。 */
  words?: number;
  timestamp: string; // ISO 8601
  ref: string; // commit hash（Git）| 快照 id（Snapshot）| "WORKING"（未提交工作区变更）
  author?: string; // 仅 GitBackend 有
  /**
   * 上一版本的 ISO 时间戳（本次变动的对比基线）。
   * undefined = 无上一版本（该文件在此次变动时才首次创建）。
   * 由后端在取数时顺带产出，供 UI 显示「基线日期」而无需逐文件再查历史。
   */
  prevTimestamp?: string;
  /**
   * 当天该文件除内容变动外，还发生过「重命名 / 移动」（合并到同一行时保留此标记）。
   * 仅用于在同一行额外显示「⇄ 改名」小标记，不改变主胶囊（主胶囊仍反映内容级变动）。
   */
  renamed?: boolean;
  /**
   * 该次变动对应的单调递增版本号（第几次改动），由后端在取数时顺带产出。
   * 快照后端直接取版本索引；git 后端按提交序反查。无版本元数据时为 undefined（UI 不显示）。
   */
  versionNo?: number;
}

/**
 * 一个文件的版本（旧 models.ts 的 FileVersion，逐字段一致）。
 * `ui/version-sparkline.ts` 与 `ui/file-history-modal.ts` 要它。
 */
export interface FileVersion {
  ref: string; // 同上；WORKING 视为当前工作区
  /** 单调递增版本号（第几次改动）：快照后端持久化于索引，git 后端按提交序生成；旧数据/未升级为 undefined。 */
  versionNo?: number;
  timestamp: string;
  addedLines: number;
  removedLines: number;
  words: number; // 该版本字数
  message?: string; // GitBackend: commit message；SnapshotBackend: 手动标签
  author?: string; // 仅 GitBackend 有
  /** 内容是否仍可读取；false=blob 已被冗余基线回收（仅存元数据）。undefined 视为 true。 */
  hasContent?: boolean;
}

/** 单文件版本链（旧 models.ts 的 FileHistory） */
export interface FileHistory {
  path: string;
  currentStatus: ChangeStatus;
  versions: FileVersion[];
}

/**
 * 后端条目（旧 `backends/snapshot-index.ts` 的 `IndexFileEntry`，只抄书架与高频榜真读到的字段）。
 * 书架拿 `deleted` 判断"绝版"、`versions.length` 算编辑次数。
 */
export interface SnapshotIndexEntry {
  path: string; // 相对 vault 根
  createdAt: string;
  currentStatus: ChangeStatus;
  deleted: boolean;
  renamedTo?: string;
  versions: unknown[];
  recovered?: boolean;
  maxVersionNo?: number;
}

/**
 * 连续写作天数（旧 models.ts 的 StreakInfo，逐字段一致）。
 * 面板「今日小结」的连更提醒用它。
 */
export interface StreakInfo {
  /** 截至今天连续写作天数。 */
  current: number;
  /** 历史最长连续天数。 */
  best: number;
  /** 有写作活动的天数。 */
  activeDays: number;
}

/** 陈旧笔记条目（旧 models.ts:106，逐字段一致） */
export interface StaleNote {
  path: string;
  /** 最后变动 ISO 时间。 */
  lastChange: string;
  /** 距今天数。 */
  daysSince: number;
  /** 该文件当前字数。 */
  words: number;
}

/** 陈旧笔记扫描结果（旧 models.ts:117，逐字段一致） */
export interface StaleResult {
  thresholdDays: number;
  notes: StaleNote[];
}

/**
 * 变更数据源（旧 models.ts 的 `ChangeSource`，**只声明本仓搬迁件真的调用到的成员**）。
 *
 * 它是 git 后端 / 快照后端共同实现的接口，整份抄会顺带把 `Period`、`VaultStateAtDate`、
 * `StaleResult`、`StreakInfo`、`CochangeIndex` 五个还没搬的类型的依赖一起拉进来。
 * 现在用到的是：版本链（file-history-modal）、取全文、恢复/忽略版本、快照前后安全网、
 * 以及书架专用的 `getAllEntries`。将来某视图要 `getMonthEntries` / `queryChanges` 之类，往这里加，
 * 加的时候**照旧写成可选**（`?`）：本仓当前根本没有 changeSource 实例，任何"必然存在"的签名都是假的。
 *
 * 注意：本仓**故意不提供** changeSource（git/快照后端未搬），所以这个类型目前只用于标注与降级分支；
 * 搬迁件里所有取数点都写了 `src?.xxx`，没后端就走"无版本数据"的降级路径。
 */
export interface ChangeSource {
  readonly type: BackendType;
  /** 某月每天的 DayEntry（热力图 + 统计卡 + 日报表） */
  getMonthEntries(month: string): Promise<DayEntry[]>;
  /**
   * 统一周期查询（month/week/range 一个入参）。`Period` 用内联 import 指向**已搬真文件**
   * `utils/period.ts`（M3-9 随面板搬进来），不往文件头拖。
   * 注意路径是 `./utils/period`：本文件就在 `ports/01/` 根上，别按 ui/ 里的相对位置写 `../utils`。
   */
  queryChanges(
    period: import("./utils/period").Period,
    opts?: { statuses?: ChangeStatus[] },
  ): Promise<FileChange[]>;
  /** 文件变更列表，按天 / 按状态过滤 */
  getFileChanges(opts: {
    month: string;
    day?: string;
    statuses?: ChangeStatus[];
  }): Promise<FileChange[]>;
  getFileHistory(path: string): Promise<FileHistory>;
  getFileContent(ref: string, path: string): Promise<string>;
  restoreVersion(ref: string, path: string): Promise<void>;
  snapshotCurrent?(path: string): Promise<void>;
  ignoreVersion?(ref: string, path: string): Promise<void>;
  getAllEntries?(): Promise<SnapshotIndexEntry[]>;
  getWorkingCount?(): Promise<number>;
  /** 未提交文件预览（仪表盘「发布到 Git」的暂存清单；无则空数组） */
  getWorkingFiles?(): Promise<FileChange[]>;
  /** 提交工作区变更到 git（仅 GitBackend 桌面端；SnapshotBackend 可不实现） */
  commit?(message: string): Promise<void>;
  /** 将工作区变更推送到远端（仅 GitBackend） */
  push?(): Promise<void>;
  /** 扫描超过阈值天数未变动的笔记 */
  getStaleNotes?(thresholdDays: number): Promise<StaleResult>;
  getStreak?(): Promise<StreakInfo>;
  /** 提交共变索引（标签树的「同批变更」小节用；快照后端没有 commit 概念，故可选） */
  getCochangeIndex?(opts?: {
    months?: number;
    maxFilesPerCommit?: number;
    minShared?: number;
  }): Promise<import("./core/doc-neighborhood-build").CochangeIndex | null>;
  /**
   * 「时间旅行」：某日整库状态（legacy `models.ts:187`，M3-79 补）。
   *
   * 快照后端的实现叫 `getVaultStateAtDate`，旧主类在装配时把两者接成同一个：
   * 这里保持旧接口的可选签名，`time-travel-modal` 用的就是 `src.getVaultStateAt?.(date)`。
   */
  getVaultStateAt?(date: string): Promise<VaultStateAtDate>;
}

/**
 * 时间旅行：某日期结束时单个文件的状态（旧 `models.ts:83`，逐字段一致）。
 *
 * M3-77 补：`SnapshotBackend` 的 `getVaultStateAtDate` 返回它。此前新仓没有这个类型，
 * 是因为快照后端没搬、没人需要它；现在后端搬进来了，缺了它编译就过不去。
 */
export interface VaultFileState {
  path: string;
  /** 该日末态（用于颜色/图标） */
  status: ChangeStatus;
  /** 可取历史内容的版本引用；不存在（当日之后才创建或当日已删除）则为 undefined */
  ref?: string;
  /** 该日该文件是否已存在（false=当日之后才创建，或当日末态为删除） */
  existedAtDate: boolean;
  /**
   * 该版本内容是否仍可读取。false=blob 已被冗余基线回收（仅存元数据），
   * 还原/导出/预览必须跳过，否则会把真实文件写成空内容；undefined 视为 true。
   */
  hasContent?: boolean;
}

/** 时间旅行：某日期整个库的文件状态快照（旧 `models.ts:100`） */
export interface VaultStateAtDate {
  date: string;
  states: VaultFileState[];
}
