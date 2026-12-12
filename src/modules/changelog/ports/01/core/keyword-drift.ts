// 手写**类型** shim（M3-5）：`ui/components.ts` 写 `import type { KeywordDrift } from "../core/keyword-drift"`。
//
// 真 `keyword-drift.ts`（3.4KB）里除了两个接口，还有一个**运行期函数** `buildKeywordDrift()`
// —— 那是"关键词漂移"（本月 vs 上月标签分布）的计算，属于浏览器/仪表盘的数据层，本轮阅读日历用不到。
// 只留接口；等哪个搬迁件真要算漂移，就把真文件搬进来（届时删掉本 shim），别在这里补实现。

/** 关键词漂移结果（与旧 keyword-drift.ts 一致） */
export interface KeywordDrift {
  /** 上升最多的关键词与百分点 */
  up: { key: string; pp: number } | null;
  /** 回落最多的关键词与百分点 */
  down: { key: string; pp: number } | null;
  /** 本月关键词去重数 */
  keywordCount: number;
}
