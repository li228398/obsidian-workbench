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

/** 一条文件变动（与旧 models.ts 的 FileChange 逐字段一致，注释语义原样保留） */
export interface FileChange {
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
